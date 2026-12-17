'use strict';

const workspaceTools = (() => {
  const currentTopic = () => viewSid ?? gsessions.current;
  const topicLabel = id => gsessions.list.find(topic => topic.id === id)?.title || '工作室群聊';
  const activeScope = () => room ? labelRoom(room) : topicLabel(currentTopic());
  const messageScope = message => message.dmTo ? '私聊 · ' + other(message) : '群聊 · ' + topicLabel(message.sid || 1);
  const messagePreview = message => message.poll?.question || preview(message);
  const records = (key, fallback = []) => {
    const value = store.get(key + ':' + me, fallback);
    return Array.isArray(value) ? value : fallback;
  };
  const saveRecords = (key, value) => store.set(key + ':' + me, value);
  const savedIds = () => records('savedMessages');
  const isSaved = id => !!me && savedIds().includes(Number(id));
  const canForward = message => !!(message && !message.system && !message.temp && !message.recalled &&
    message.text?.trim() && (!message.dmTo || message.author === me));
  const messageAttributes = id => 'data-id="' + E(id) + '"';
  const rowAction = (action, glyph, label, id) => '<button type="button" class="soft ws-row-action" data-do="' +
    action + '" ' + messageAttributes(id) + '>' + icon(glyph, 17) + E(label) + '</button>';
  const voting = new Set();

  function savedPanel() {
    const rows = savedIds().map(id => {
      const message = messageById(id);
      if (!message || message.recalled) {
        return '<div class="ws-row"><p class="ws-row-main fine">原消息已撤回或清理</p>' +
          rowAction('wsRemoveSaved', 'x', '取消收藏', id) + '</div>';
      }
      return '<div class="ws-row"><button type="button" class="result ws-row-main" data-do="locate" ' +
        messageAttributes(message.id) + '><b>' + E(messagePreview(message).slice(0, 170)) + '</b><small>' +
        E(message.author + ' · ' + messageScope(message) + ' · ' + previewTime(message.time)) +
        '</small></button>' + rowAction('wsRemoveSaved', 'x', '取消收藏', id) + '</div>';
    });
    sheet('收藏的消息', '<p class="help">收藏保存在这台设备上，只有当前身份可见。</p>' +
      (rows.join('') || '<p class="empty">在消息菜单里点「收藏」，可以随时回来找。</p>'));
  }

  function toggleSaved(id) {
    const message = messageById(id);
    if (!me || !message || message.recalled || message.system || message.temp) return;
    const saved = isSaved(id);
    saveRecords('savedMessages', saved ? savedIds().filter(value => value !== message.id) :
      [message.id, ...savedIds()].slice(0, 500));
    closeSheet();
    renderStream();
    toast(saved ? '已取消收藏' : '已收藏消息');
  }

  function removeSaved(id) {
    saveRecords('savedMessages', savedIds().filter(value => value !== Number(id)));
    renderStream();
    savedPanel();
  }

  function searchTypeMatches(message, kind) {
    if (!kind) return true;
    if (kind === 'poll') return !!message.poll;
    if (kind === 'text') return !!message.text?.trim() && !message.poll && !message.system;
    if (kind === 'link') return /https?:\/\/\S+/i.test(message.text || '');
    if (kind === 'attachment') return !!message.attachments?.length;
    if (kind === 'document') return message.attachments?.some(file => !['image', 'video', 'audio'].includes(guessType(file)));
    return message.attachments?.some(file => guessType(file) === kind);
  }

  function searchSnippet(text, term) {
    const index = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
    if (index < 0) return E(text.slice(0, 160)) + (text.length > 160 ? '…' : '');
    const start = Math.max(0, index - 45);
    const end = Math.min(text.length, index + term.length + 100);
    return (start ? '…' : '') + E(text.slice(start, index)) + '<mark>' +
      E(text.slice(index, index + term.length)) + '</mark>' +
      E(text.slice(index + term.length, end)) + (end < text.length ? '…' : '');
  }

  function searchPanel() {
    const to = room;
    const sid = currentTopic();
    const isActive = message => to ? other(message) === to : !message.dmTo && (message.sid || 1) === sid;
    sheet('搜索消息', '<form id="wsSearchForm" class="form">' +
      field('关键词', 'query', 'search', '', 'placeholder="搜消息、附件名或投票" maxlength="120" autocomplete="off"') +
      '<div class="ws-filter-grid">' +
      select('范围', 'scope', [['current', '当前会话'], ['all', '全部可见会话']], 'current') +
      select('类型', 'type', [['', '全部类型'], ['text', '文字'], ['image', '图片'], ['video', '视频'],
        ['audio', '语音'], ['document', '文档'], ['attachment', '全部附件'], ['link', '链接'], ['poll', '投票']], '') +
      select('发送者', 'sender', [['', '所有人'], ...people.map(person => person.name)], '') +
      field('日期', 'date', 'date') + '</div></form><p class="help" id="wsSearchCount" aria-live="polite"></p>' +
      '<div id="wsSearchResults"></div>');
    const form = $('wsSearchForm');
    function updateResults() {
      const values = Object.fromEntries(new FormData(form));
      const query = values.query.trim();
      const hits = allMessages().slice().reverse().flatMap(message => {
        if (message.recalled || values.scope === 'current' && !isActive(message) ||
          values.sender && message.author !== values.sender || values.date && dateKey(message.time) !== values.date ||
          !searchTypeMatches(message, values.type)) return [];
        const snippet = [messagePreview(message), ...(message.attachments || []).map(item => item.name),
          ...(message.poll?.options || [])].find(part => !query || part?.toLowerCase().includes(query.toLowerCase()));
        return snippet === undefined ? [] : [{message, snippet}];
      });
      $('wsSearchCount').textContent = hits.length + ' 条结果' + (hits.length > 80 ? ' · 显示最近 80 条' : '');
      $('wsSearchResults').innerHTML = hits.slice(0, 80).map(({message, snippet}) =>
        '<button type="button" class="result" data-do="locate" ' + messageAttributes(message.id) + '><small>' +
        E(message.author + ' · ' + messageScope(message) + ' · ' + previewTime(message.time)) + '</small>' +
        searchSnippet(snippet, query) + '</button>').join('') ||
        '<p class="empty">没有匹配的消息。试试调整范围或筛选条件。</p>';
    }
    form.addEventListener('input', updateResults);
    form.addEventListener('submit', event => {
      event.preventDefault();
      updateResults();
    });
    updateResults();
    if (matchMedia('(pointer:fine)').matches) form.elements.query.focus();
  }

  function renameTopic(id) {
    const topic = gsessions.list.find(entry => entry.id === Number(id));
    if (me !== '我' || !topic) return;
    const current = epoch;
    sheet('重命名群会话', '<form id="wsRenameForm" class="form">' +
      field('话题名称', 'title', 'text', topic.title, 'required maxlength="40" autocomplete="off"') + errorBox +
      '<button class="primary" type="submit">保存名称</button></form>');
    formAction('wsRenameForm', async values => {
      const title = values.title.trim();
      if (!title) throw Error('请输入话题名称');
      const result = await api('gsession/rename', {id:topic.id, title});
      if (current !== epoch) return;
      gsessions = result.gsessions;
      streamSignature = '';
      renderHead();
      renderList();
      renderStream();
      gsessionsPanel();
      toast('话题名称已更新');
    });
  }

  function pollMarkup(message) {
    const ballot = message.poll;
    if (message.recalled || !Array.isArray(ballot?.options)) return '';
    const votes = ballot.votes || {};
    const counted = Array(ballot.options.length).fill(0);
    for (const vote of Object.values(votes)) {
      if (Number.isInteger(vote) && vote >= 0 && vote < counted.length) counted[vote]++;
    }
    const total = counted.reduce((sum, value) => sum + value, 0);
    const selected = Object.hasOwn(votes, me) ? votes[me] : null;
    const buttons = ballot.options.map((option, index) => {
      const percentage = total ? Math.round(counted[index] * 100 / total) : 0;
      return '<button type="button" class="ws-poll-option" data-do="wsVote" ' + messageAttributes(message.id) +
        ' data-option="' + index + '" aria-pressed="' + (selected === index) + '" style="--ws-vote-pct:' + percentage +
        '%"><span>' + E(option) + '</span><small>' + counted[index] + ' 票 · ' + percentage + '%</small></button>';
    });
    return '<article class="ws-poll" aria-label="单选投票"><span class="ws-poll-caption">单选投票</span>' +
      '<strong class="ws-poll-heading">' + E(ballot.question) + '</strong><div class="ws-poll-options">' +
      buttons.join('') + '</div><span class="ws-poll-caption">' + total + ' 人已投票' +
      (selected !== null ? ' · 再点所选项可取消' : '') + '</span></article>';
  }

  function forwardMarkup(message) {
    return message.forward?.author ?
      '<small class="ws-forward-label">' + icon('arrow', 14) + ' 转发自 ' + E(message.forward.author) + '</small>' : '';
  }

  function acceptMessage(message, current, scroll) {
    if (current !== epoch) return false;
    const previous = messageById(message.id);
    if (!previous || previous.version <= message.version) messages.set(message.id, message);
    renderHead();
    renderList();
    renderSide();
    renderStream(scroll && other(message) === room && (!!room || (message.sid || 1) === currentTopic()));
    scheduleRead();
    return true;
  }

  function getRequestId() {
    let lastPayload = '';
    let id;
    return payload => {
      const key = JSON.stringify(payload);
      if (key !== lastPayload) {
        lastPayload = key;
        id = newId();
      }
      return id;
    };
  }

  function pollField(number) {
    return field('选项 ' + number, 'option' + number, 'text', '', 'maxlength="80"' + (number < 3 ? ' required' : ''));
  }

  function pollPanel() {
    if (!me) return;
    const current = epoch;
    const target = room ? {dmTo:room} : {sid:currentTopic()};
    const requestId = getRequestId();
    sheet('发起投票', '<p class="help">发送到「' + E(activeScope()) + '」。每人选一项，可改票。</p>' +
      '<form id="wsPollForm" class="form">' +
      field('问题', 'question', 'text', '', 'required maxlength="160" placeholder="例如：这周优先处理哪项？"') +
      '<div id="wsPollFields" class="ws-poll-fields">' + pollField(1) + pollField(2) + '</div>' +
      '<div class="actions">' + bt('wsPollAdd', 'plus', '添加选项') + '</div>' + errorBox +
      '<button class="primary" type="submit">发起投票</button></form>');
    formAction('wsPollForm', async values => {
      const question = values.question.trim();
      const options = Object.entries(values).filter(([key]) => key.startsWith('option'))
        .map(([, value]) => value.trim()).filter(Boolean);
      if (!question || options.length < 2) throw Error('请输入问题和至少两个选项');
      if (new Set(options.map(option => option.toLowerCase())).size !== options.length) throw Error('请填写不同的选项');
      const payload = {...target, text:'', poll:{question, options}};
      const message = await api('messages', {...payload, clientId:requestId(payload)});
      if (acceptMessage(message, current, true)) {
        closeSheet();
        toast('投票已发布');
      }
    });
  }

  function addPollField(button) {
    const fields = $('wsPollFields');
    if (!fields || fields.childElementCount >= 6) return;
    fields.insertAdjacentHTML('beforeend', pollField(fields.childElementCount + 1));
    button.disabled = fields.childElementCount >= 6;
    fields.lastElementChild.querySelector('input').focus();
  }

  async function vote(id, index, button) {
    const message = messageById(id);
    if (!message?.poll || message.recalled || button.disabled || voting.has(id)) return;
    const current = epoch;
    const votes = message.poll.votes || {};
    const myVote = Object.hasOwn(votes, me) ? votes[me] : null;
    const controls = [...button.closest('.ws-poll-options').querySelectorAll('button')];
    voting.add(id);
    controls.forEach(control => control.disabled = true);
    try {
      const updated = await api('messages/' + id + '/vote', {option:myVote === index ? null : index});
      const restoreFocus = document.activeElement === button || document.activeElement === document.body;
      if (acceptMessage(updated, current, false) && restoreFocus) {
        $('stream').querySelector('[data-mid="' + id + '"] [data-option="' + index + '"]')?.focus({preventScroll:true});
      }
    } finally {
      voting.delete(id);
      controls.forEach(control => control.disabled = false);
    }
  }

  function forwardPanel(id) {
    const source = messageById(id);
    if (!canForward(source)) return toast('此消息不能转发');
    const current = epoch;
    const requestId = getRequestId();
    const groupTargets = [...gsessions.list].reverse().map(topic => ['topic:' + topic.id,
      (topic.id === gsessions.current ? '当前群话题 · ' : '历史群话题 · ') + topic.title]);
    const recipients = [...groupTargets, ...names().map(person => ['dm:' + person.name, '私聊 · ' + person.name])];
    sheet('转发消息', '<p class="help">将转发文字和原作者署名。</p><blockquote class="ws-forward-preview">' +
      E(source.text.slice(0, 220)) + (source.text.length > 220 ? '…' : '') + '</blockquote>' +
      '<form id="wsForwardForm" class="form">' +
      select('发送到', 'destination', [['', '选择会话'], ...recipients], '') + errorBox +
      '<button class="primary" type="submit">确认转发</button></form>');
    formAction('wsForwardForm', async ({destination}) => {
      if (!recipients.some(([key]) => key === destination)) throw Error('请选择要转发到的会话');
      const target = destination.startsWith('dm:') ? {dmTo:destination.slice(3)} : {sid:Number(destination.slice(6))};
      const message = await api('messages/' + source.id + '/forward', {...target, clientId:requestId(target)});
      if (acceptMessage(message, current, true)) {
        closeSheet();
        toast('消息已转发');
      }
    });
  }

  const sampleSnippets = [
    {id:'received', label:'确认收到', text:'收到，我先核对要求，处理完会在这里同步。'},
    {id:'waiting', label:'等待补充', text:'还缺一项信息，请补充后我继续。'},
    {id:'review', label:'请帮审查', text:'已经提交，请帮我核对以下内容：\n'}
  ];
  const snippets = () => records('replySnippets', sampleSnippets);

  function snippetsPanel() {
    const rows = snippets().map(item =>
      '<div class="ws-row"><button type="button" class="result ws-row-main" data-do="wsSnippetInsert" ' +
      messageAttributes(item.id) + '><b>' + E(item.label) + '</b><small>' + E(item.text.slice(0, 160)) +
      '</small></button>' + rowAction('wsSnippetEdit', 'edit', '编辑', item.id) + '</div>');
    sheet('快捷回复', '<p class="help">点一条短语插入草稿，发送前可继续编辑。</p><div class="actions">' +
      bt('wsSnippetAdd', 'plus', '新建短语') + '</div>' +
      (rows.join('') || '<p class="empty">还没有快捷回复。</p>'));
  }

  function snippetEditor(id) {
    const item = id && snippets().find(entry => entry.id === id);
    if (id && !item) return;
    if (!item && snippets().length >= 30) return toast('当前设备最多保存 30 条短语');
    const member = me;
    sheet(item ? '编辑短语' : '新建短语', '<form id="wsSnippetForm" class="form">' +
      field('名称', 'label', 'text', item?.label || '', 'required maxlength="28"') +
      '<label class="field">回复内容<textarea name="text" required maxlength="1000" rows="4">' +
      E(item?.text || '') + '</textarea></label>' + errorBox +
      '<div class="actions"><button class="primary" type="submit">保存短语</button>' +
      (item ? bt('wsSnippetDelete', 'trash', '删除', messageAttributes(item.id)) : '') +
      bt('wsSnippets', 'back', '返回') + '</div></form>');
    formAction('wsSnippetForm', values => {
      const label = values.label.trim();
      if (!label || !values.text.trim()) throw Error('请填写短语名称和内容');
      if (me !== member) return;
      const saved = {id:item?.id || newId(), label, text:values.text};
      saveRecords('replySnippets', item ? snippets().map(entry => entry.id === item.id ? saved : entry) :
        [saved, ...snippets()].slice(0, 30));
      snippetsPanel();
      toast('快捷回复已保存');
    });
  }

  function insertSnippet(id) {
    const item = snippets().find(entry => entry.id === id);
    if (!item) return;
    if (!shownRoom()) openRoom(room);
    closeSheet();
    insertText(item.text);
  }

  function markdown(text) {
    return String(text).replace(/[\\\x60*_[\]{}()<>&!#~|+\-.]/g, '\\$&');
  }

  function exportCurrent() {
    if (!me) return;
    const title = activeScope();
    const output = ['# ' + markdown(title), '', '导出日期：' + dateKey(Date.now()), ''];
    for (const message of streamMessages()) {
      if (message.recalled) continue;
      output.push('## ' + dateKey(message.time) + ' ' + clock(message.time) + ' · ' + markdown(message.author), '');
      if (message.forward?.author) output.push('转发自 ' + markdown(message.forward.author), '');
      if (message.text) output.push(...message.text.split(/\r?\n/).map(line => '> ' + markdown(line)), '');
      if (message.poll) {
        output.push('投票：' + markdown(message.poll.question), '');
        const votes = Object.values(message.poll.votes || {});
        message.poll.options.forEach((option, index) =>
          output.push('- ' + markdown(option) + '（' + votes.filter(vote => vote === index).length + ' 票）'));
        output.push('');
      }
      for (const file of message.attachments || []) output.push('附件：' + markdown(file.name), '');
    }
    const url = URL.createObjectURL(new Blob([output.join('\n')], {type:'text/markdown;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    const filename = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 45);
    link.download = 'MuseChat-' + (filename || '会话') + '-' + dateKey(Date.now()) + '.md';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    closeSheet();
    toast('已导出当前会话');
  }

  async function handle(action, button) {
    const {id, option} = button.dataset;
    switch (action) {
      case 'wsSaved': savedPanel(); break;
      case 'wsSave': toggleSaved(id); break;
      case 'wsRemoveSaved': removeSaved(id); break;
      case 'wsRename': renameTopic(id); break;
      case 'wsPoll': pollPanel(); break;
      case 'wsPollAdd': addPollField(button); break;
      case 'wsVote': await vote(Number(id), Number(option), button); break;
      case 'wsForward': forwardPanel(id); break;
      case 'wsSnippets': snippetsPanel(); break;
      case 'wsSnippetAdd': snippetEditor(); break;
      case 'wsSnippetEdit': snippetEditor(id); break;
      case 'wsSnippetInsert': insertSnippet(id); break;
      case 'wsSnippetDelete':
        if (!id) break;
        saveRecords('replySnippets', snippets().filter(entry => entry.id !== id));
        snippetsPanel();
        toast('快捷回复已删除');
        break;
      case 'wsExport': exportCurrent(); break;
    }
  }

  return {canForward, forwardMarkup, handle, isSaved, pollMarkup, searchPanel};
})();
