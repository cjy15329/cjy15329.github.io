'use strict';

const chatTools = (() => {
  const positions = new Map();
  const maxQueued = 30;
  const scope = (to = room, sid = viewSid ?? gsessions.current) =>
    to ? 'dm:' + to : 'topic:' + sid;
  const identityKey = key => 'mobile:' + me + ':' + key;
  const local = (key, fallback) => store.get(identityKey(key), fallback);
  const save = (key, value) => store.set(identityKey(key), value);
  let outbox = [];
  // An identity switch starts a separate worker even if another request is still settling.
  let activeWorker = null;

  function draftText(to = room, sid = viewSid ?? gsessions.current) {
    if (!me) return '';
    const key = scope(to, sid);
    if (drafts.has(key)) {
      const draft = drafts.get(key);
      return draft.edit ? draft.beforeEdit?.text || '' : draft.text;
    }
    const value = local('draft:' + key, null);
    if (typeof value === 'string') return value;
    if (to) return store.get('draft:' + me + ':' + to, '');
    if (sid !== gsessions.current || local('groupDraftMigrated', false)) return '';
    const legacy = store.get('draft:' + me + ':', '');
    save('draft:' + key, legacy);
    save('groupDraftMigrated', true);
    return legacy;
  }

  function storeDraft(key, text) {
    if (me) save('draft:' + key, text);
  }

  function preferences(to = room) {
    const list = local('rooms', {});
    return Object.hasOwn(list, scope(to, 0)) ? list[scope(to, 0)] : {};
  }

  function setPreference(name, value, to = room) {
    const key = scope(to, 0);
    save('rooms', {...local('rooms', {}), [key]: {...preferences(to), [name]: value}});
    renderList(true);
    renderHead();
  }

  function rememberPosition() {
    const pane = $('stream');
    if (!me || !shownRoom() || pane.clientHeight === 0) return;
    const id = scope();
    if (pane.scrollHeight - pane.scrollTop - pane.clientHeight < 48) {
      positions.delete(id);
      return;
    }
    const top = pane.getBoundingClientRect().top;
    const first = [...pane.querySelectorAll('[data-mid]')].find(node =>
      /^\d+$/.test(node.dataset.mid) && node.getBoundingClientRect().bottom > top + 2);
    if (first) positions.set(id, {id: Number(first.dataset.mid), offset: first.getBoundingClientRect().top - top});
  }

  function restorePosition() {
    const position = positions.get(scope());
    if (!position || !streamMessages().some(message => message.id === position.id)) return;
    const pane = $('stream');
    renderStream(false, position.id);
    const anchor = pane.querySelector('[data-mid="' + position.id + '"]');
    if (anchor) pane.scrollTop += anchor.getBoundingClientRect().top - pane.getBoundingClientRect().top - position.offset;
  }

  function persistOutbox() {
    save('outbox', outbox);
  }

  function putPending(entry) {
    pending.set(entry.clientId, {
      id: 'tmp-' + entry.clientId, temp: true, clientId: entry.clientId,
      text: entry.text, attachments: entry.files, replyToId: entry.replyToId,
      author: me, time: entry.time, dmTo: entry.to, sid: entry.sid,
      reactions: {}, reads: [], outboxStatus: entry.status
    });
  }

  function resetAccount() {
    positions.clear();
    outbox = local('outbox', []).filter(entry => entry && typeof entry.clientId === 'string'
      && typeof entry.text === 'string' && Array.isArray(entry.files));
    for (const entry of outbox) {
      if (entry.status === 'sending') entry.status = 'queued';
      putPending(entry);
    }
    activeWorker = null;
  }

  function enqueue({clientId, text, files, to, sid, replyToId}) {
    if (outbox.length >= maxQueued) {
      toast('发送箱已满，请先处理未发送的消息');
      return false;
    }
    const entry = {clientId, text, files, to, sid, replyToId, time: Date.now(), status: 'queued', attempts: 0};
    outbox.push(entry);
    persistOutbox();
    putPending(entry);
    if (!navigator.onLine || failures > 0) toast('已放入发送箱，恢复连接后补发');
    return true;
  }

  function removeEntry(clientId) {
    outbox = outbox.filter(entry => entry.clientId !== clientId);
    pending.delete(clientId);
    persistOutbox();
  }

  function reconcile(incoming) {
    for (const message of incoming) {
      if (message.author === me && message.clientId && pending.has(message.clientId)) removeEntry(message.clientId);
    }
  }

  function updateOutboxUI() {
    renderHead();
    renderStream();
    renderComposer();
    showJump();
  }

  async function flush() {
    if (!me || !navigator.onLine || activeWorker === epoch
      || !outbox.some(entry => entry.status === 'queued' && (entry.nextAttempt || 0) <= Date.now())) return;
    const generation = epoch;
    activeWorker = generation;
    try {
      for (const entry of [...outbox]) {
        if (generation !== epoch) return;
        if (entry.status !== 'queued' || (entry.nextAttempt || 0) > Date.now() || !pending.has(entry.clientId)) continue;
        entry.status = 'sending';
        putPending(entry);
        persistOutbox();
        updateOutboxUI();
        try {
          const message = await api('messages', {
            text: entry.text, attachments: entry.files.map(file => file.id),
            dmTo: entry.to, sid: entry.sid, replyToId: entry.replyToId, clientId: entry.clientId
          });
          if (generation !== epoch) return;
          removeEntry(entry.clientId);
          messages.set(message.id, message);
          renderList();
          renderSide();
        } catch (error) {
          if (generation !== epoch) return;
          if (!pending.has(entry.clientId)) continue;
          entry.attempts = (entry.attempts || 0) + 1;
          const validationError = error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 429;
          entry.status = validationError ? 'failed' : 'queued';
          entry.error = validationError ? error.message : '';
          entry.nextAttempt = Date.now() + Math.min(30000, 1500 * 2 ** Math.min(entry.attempts, 5));
          putPending(entry);
          persistOutbox();
          if (!validationError) break;
        }
      }
    } finally {
      if (activeWorker === generation) activeWorker = null;
      if (generation === epoch) {
        updateOutboxUI();
        scheduleRead();
      }
    }
  }

  function outboxPanel() {
    sheet('发送箱', outbox.length ? '<p class="help">连接恢复后会补发排队内容。失败项可以重试或移除。</p>'
      + outbox.map(entry => {
        const id = 'data-name="' + E(entry.clientId) + '"';
        const groupTitle = gsessions.list.find(topic => topic.id === entry.sid)?.title || labelRoom('');
        const destination = entry.to ? labelRoom(entry.to) : groupTitle;
        const state = entry.status === 'sending' ? '发送中' : entry.status === 'failed' ? entry.error || '发送失败' : '等待连接';
        return '<div class="result outbox-row"><b>' + E(destination) + '</b><small>' + E(state) + '</small><p>'
          + E(entry.text || entry.files.map(file => file.name).join('、')) + '</p>'
          + (entry.status === 'sending' ? '' : '<div class="actions">'
          + bt('chatRetry', 'send', '重试', id) + bt('chatDiscardAsk', 'trash', '移除', id) + '</div>') + '</div>';
      }).join('') : '<p class="empty">消息已全部发出。</p>');
  }

  function mentionPanel() {
    const mentions = allMessages().filter(m => m.author !== me && !m.recalled && !m.system && mentionsMe(m.text)).reverse();
    sheet('提及我的消息', mentions.length ? mentions.slice(0, 100).map(m => {
      const title = other(m) || gsessions.list.find(topic => topic.id === (m.sid || 1))?.title || labelRoom('');
      return '<button class="result" data-do="locate" data-id="' + m.id + '"><small>' + E(title)
        + ' · ' + E(m.author) + ' · ' + E(previewTime(m.time))
        + (m.reads.includes(me) ? '' : ' · 未读') + '</small>' + E(preview(m).slice(0, 180)) + '</button>';
    }).join('') : '<p class="empty">还没有收到提及。</p>');
  }

  function conversationPanel() {
    const pref = preferences();
    sheet('会话工具', '<div class="menuGrid muse-chip-grid">'
      + (!room ? bt('gsessions', 'list', '群话题') : '')
      + bt('details', 'info', '会话详情')
      + bt('wsSaved', 'pin', '收藏消息')
      + bt('chatMentions', 'at', '提及我的消息')
      + bt('chatStar', 'star', pref.star ? '取消常用会话' : '设为常用会话')
      + bt('chatMute', 'bell', pref.mute ? '恢复会话提醒' : '静音此会话')
      + bt('chatMarkUnread', 'chat', '标为未读')
      + bt('wsExport', 'download', '导出本会话')
      + (room && me === '我' ? bt('delConvAsk', 'trash', '删除会话', 'data-name="' + E(room) + '"') : '')
      + '</div>');
  }

  function composerPanel() {
    sheet('发送工具', '<div class="menuGrid muse-chip-grid">'
      + bt('wsSnippets', 'spark', '快捷回复')
      + bt('wsPoll', 'chart', '发起投票')
      + bt('chatPreview', 'info', '发送前预览')
      + bt('chatOutbox', 'send', '发送箱' + (outbox.length ? ' · ' + outbox.length : ''))
      + '</div>');
  }

  function draftPreview() {
    const value = $('draft').value;
    const files = draftState().files;
    sheet('发送前预览', value.trim() || files.length
      ? '<div class="compose-preview bubble">' + rich(value) + '</div>'
        + (files.length ? '<p class="help">附件 · ' + E(files.map(file => file.name).join('、')) + '</p>' : '')
        + '<div class="actions">' + bt('chatBackToDraft','edit','继续编辑') + '</div>'
      : '<p class="empty">先输入消息或添加附件，再预览发送效果。</p>');
  }

  function exportedLink(id) {
    const url = new URL('/', location.origin);
    url.searchParams.set('message', id);
    return url.href;
  }

  async function actions(event) {
    const target = event.target.closest('[data-do^="chat"]');
    if (!target || !me) return;
    const {do: action, name, id} = target.dataset;
    try {
      switch (action) {
        case 'chatConversation': conversationPanel(); break;
        case 'chatComposer': composerPanel(); break;
        case 'chatMentions': mentionPanel(); break;
        case 'chatStar': setPreference('star', !preferences().star); conversationPanel(); break;
        case 'chatMute': setPreference('mute', !preferences().mute); conversationPanel(); break;
        case 'chatMarkUnread':
          setPreference('unread', true);
          closeSheet();
          showList();
          toast('已标为未读，下次打开会话时清除');
          break;
        case 'chatCopyLink':
          if (messageById(id) && !messageById(id).recalled) {
            closeSheet();
            toast(await copyText(exportedLink(id)) ? '消息链接已复制' : '无法复制链接');
          }
          break;
        case 'chatCopyCode': {
          const code = target.closest('.copyable-code')?.querySelector('code')?.textContent;
          toast(await copyText(code) ? '代码已复制' : '无法复制代码');
          break;
        }
        case 'chatPreview': draftPreview(); break;
        case 'chatBackToDraft': closeSheet(); $('draft').focus(); break;
        case 'chatOutbox': outboxPanel(); break;
        case 'chatRetry': {
          const entry = outbox.find(item => item.clientId === name && item.status !== 'sending');
          if (!entry) break;
          Object.assign(entry, {status: 'queued', nextAttempt: 0, error: ''});
          putPending(entry);
          persistOutbox();
          closeSheet();
          updateOutboxUI();
          void flush();
          break;
        }
        case 'chatDiscardAsk':
          ask('移除待发送消息', '从本机发送箱移除这条消息。若此前已送达，服务器上的消息仍保留。', 'chatDiscard', 'data-name="' + E(name) + '"');
          break;
        case 'chatDiscard':
          if (outbox.some(entry => entry.clientId === name && entry.status !== 'sending')) removeEntry(name);
          updateOutboxUI();
          outboxPanel();
          break;
      }
    } catch (error) {
      toast(error.message || '操作失败');
    }
  }

  function listen() {
    document.addEventListener('click', actions);
    window.addEventListener('online', () => { void poll(); void flush(); });
    $('draft').addEventListener('paste', event => {
      const files = event.clipboardData?.files;
      if (!me || !files?.length) return;
      if (!event.clipboardData.getData('text/plain')) event.preventDefault();
      void uploadFiles(files);
    });
    const area = document.querySelector('.conversation');
    area.addEventListener('dragover', event => {
      if (!me || !event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      area.classList.add('dropActive');
    });
    area.addEventListener('dragleave', event => {
      if (!event.relatedTarget || !area.contains(event.relatedTarget)) area.classList.remove('dropActive');
    });
    area.addEventListener('drop', event => {
      area.classList.remove('dropActive');
      if (!me || !event.dataTransfer.files.length) return;
      event.preventDefault();
      void uploadFiles(event.dataTransfer.files);
    });
  }

  return {
    scope, draftText, storeDraft, preferences, setPreference,
    rememberPosition, restorePosition, resetAccount, enqueue, reconcile, flush, listen,
    queueLength: () => outbox.length
  };
})();
