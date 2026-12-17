import express from 'express';
import { createAgentService } from './agent-service.js';
import { addEntry, parseEntry } from '../projects/store.js';

export function setupAgent(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      createdAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_note_drafts (
      messageId INTEGER PRIMARY KEY REFERENCES agent_messages(id) ON DELETE CASCADE,
      candidates TEXT NOT NULL,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      projectId INTEGER,
      replyMessageId INTEGER REFERENCES agent_messages(id)
    );
  `);
}

function fail(message, status) {
  throw Object.assign(new Error(message), { status });
}

export function agentRouter({ db, onChange, fetchImpl, env }) {
  const router = express.Router();
  const agent = createAgentService({ db, fetchImpl, env, onWrite: onChange });
  const list = db.prepare('SELECT id, role, content, createdAt FROM agent_messages ORDER BY id');
  const recent = db.prepare('SELECT role, content FROM agent_messages ORDER BY id DESC LIMIT 40');
  const insert = db.prepare('INSERT INTO agent_messages (role, content, createdAt) VALUES (?, ?, ?)');
  const getMessage = db.prepare('SELECT id, role, content, createdAt FROM agent_messages WHERE id=?');
  const getDraft = db.prepare('SELECT * FROM agent_note_drafts WHERE messageId=?');
  const active = db.prepare(`SELECT id, name FROM test_projects WHERE id=? AND status IN ('running','abnormal')
    AND actualStart IS NOT NULL AND actualEnd IS NULL`);
  const insertDraft = db.prepare('INSERT INTO agent_note_drafts (messageId,candidates,type,content) VALUES (?,?,?,?)');
  const resolveDraft = db.prepare('UPDATE agent_note_drafts SET projectId=?, replyMessageId=? WHERE messageId=?');
  function draftView(row) {
    return { candidates: JSON.parse(row.candidates), type: row.type, content: row.content, projectId: row.projectId };
  }
  const saveTurn = db.transaction((message, { reply, draft }) => {
    const createdAt = Date.now();
    const user = { role: 'user', content: message, createdAt };
    const assistant = { role: 'assistant', content: reply, createdAt };
    user.id = Number(insert.run(user.role, user.content, createdAt).lastInsertRowid);
    assistant.id = Number(insert.run(assistant.role, assistant.content, createdAt).lastInsertRowid);
    if (draft) {
      insertDraft.run(assistant.id, JSON.stringify(draft.candidates), draft.type, draft.content);
      assistant.noteDraft = { ...draft, projectId: null };
    }
    return { user, assistant };
  });
  const confirmNote = db.transaction((messageId, projectId) => {
    const draft = getDraft.get(messageId);
    if (!draft) fail('记录草稿不存在', 404);
    if (draft.replyMessageId != null) return { assistant: getMessage.get(draft.replyMessageId), noteDraft: draftView(draft) };
    if (!JSON.parse(draft.candidates).some(project => project.id === projectId)) fail('请从草稿候选中选择试验', 400);
    const project = active.get(projectId);
    if (!project) fail('该试验已结束或不存在，未写入记录', 409);
    addEntry(db, projectId, parseEntry({ type: draft.type, content: draft.content }, 0), []);
    const content = `已写入时间轴。\n\n[查看试验项目](#/projects/${projectId})`;
    const { lastInsertRowid } = insert.run('assistant', content, Date.now());
    resolveDraft.run(projectId, lastInsertRowid, messageId);
    return { assistant: getMessage.get(lastInsertRowid), noteDraft: draftView(getDraft.get(messageId)), created: true };
  });

  router.get('/status', (_request, response) => response.json({ configured: agent.configured }));
  router.get('/memory', (_request, response) => {
    const row = db.prepare("SELECT value FROM settings WHERE key='agentMemory'").get();
    response.json({ memory: row?.value || '' });
  });
  router.put('/memory', (request, response) => {
    const memory = typeof request.body?.memory === 'string' ? request.body.memory.trim().slice(0, 4000) : '';
    db.prepare("INSERT INTO settings(key, value) VALUES ('agentMemory', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(memory);
    response.json({ memory });
  });
  router.get('/history', (_request, response) => response.json(list.all().map(message => {
    if (message.role !== 'assistant') return message;
    const draft = getDraft.get(message.id);
    return draft ? { ...message, noteDraft: draftView(draft) } : message;
  })));
  router.post('/chat', async (request, response) => {
    const message = typeof request.body?.message === 'string' ? request.body.message.trim() : '';
    if (!message || message.length > 4000) {
      throw Object.assign(new Error('请输入 1 至 4000 个字符的消息'), { status: 400 });
    }
    const history = recent.all().reverse();
    const result = await agent.reply({ message, history });
    response.status(201).json(saveTurn(message, result));
  });
  router.post('/notes/:messageId/confirm', (request, response) => {
    if (!agent.configured) fail('智能体尚未连接模型，无法写入记录', 409);
    const { projectId } = request.body ?? {};
    if (!Number.isSafeInteger(projectId) || projectId <= 0) fail('请选择试验项目', 400);
    const { assistant, noteDraft, created } = confirmNote(request.params.messageId, projectId);
    if (created) onChange?.();
    response.json({ assistant, noteDraft });
  });
  return router;
}
