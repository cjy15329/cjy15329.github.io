import { createServer } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChatRoom } from '../../workbench-src/server/chatroom/chat.mjs';

const host = '127.0.0.1';
const port = 48127;
const base = 'http://' + host + ':' + port + '/roomchat/';
const code = 'simulator-room';
const name = '我';
const identityKey = 'simulator-owner';
const dataDir = await mkdtemp(join(tmpdir(), 'workbench-ios-test-'));
const room = createChatRoom({
  dataDir, basePath: '/roomchat', roomCode: code,
  memberKeys: { [name]: identityKey, '测试助理': 'simulator-assistant' },
});

const server = createServer((req, res) => {
  if (!req.url?.startsWith('/roomchat/')) {
    res.writeHead(404).end();
    return;
  }
  req.url = req.url.slice('/roomchat'.length);
  room(req, res);
});

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, host, resolve);
});

const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Workbench test (iPhone)' };
async function post(path, body, token) {
  const response = await fetch(new URL(path, base), {
    method: 'POST', headers: token ? { ...headers, Authorization: 'Bearer ' + token } : headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(path + ' returned ' + response.status + ': ' + await response.text());
  return response.json();
}

const { token } = await post('api/join', { code });
await post('api/identity', { name: '测试助理', identityKey: 'simulator-assistant' }, token);
const photo = await post('api/upload', {
  name: 'fixture.png', type: 'image/png',
  dataBase64: (await readFile(new URL('../WorkbenchApp/Assets.xcassets/AppIcon.appiconset/Workbench.png', import.meta.url))).toString('base64'),
}, token);
await post('api/messages', { clientId: 'fixture-message', dmTo: '', sid: 1, text: '原生聊天验证', attachments: [photo.id] }, token);
console.log('Workbench test server is ready');
