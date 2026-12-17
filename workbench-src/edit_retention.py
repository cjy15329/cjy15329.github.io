#!/usr/bin/env python3
"""Per-device retention + delete-sync edits for roomchat. Exact replace + assert."""
import pathlib, sys

base = pathlib.Path(__file__).parent

def edit(rel, pairs):
    p = base / rel
    text = p.read_text(encoding='utf-8')
    for old, new in pairs:
        n = text.count(old)
        assert n == 1, f"{rel}: expected 1 match, got {n} for: {old[:80]!r}"
        text = text.replace(old, new)
    p.write_text(text, encoding='utf-8')
    print("edited", rel)

# ---------- panels.js ----------
edit('server/chatroom/public/panels.js', [
    # reaction panel: recalled placeholder (owner) + delete option
    (
        "function reactionPanel(m){\n  if(!m||m.recalled||m.system)return;",
        "function reactionPanel(m){\n  if(!m||m.system)return;\n"
        "  if(m.recalled){if(me!=='我')return;sheet('消息操作','<p class=\"help\">这条消息已撤回。</p><div class=\"menuGrid\">'+bt('deleteAsk','trash','删除记录（所有设备同步）','data-id=\"'+m.id+'\"')+'</div>');return}",
    ),
    (
        "  if(m.author===me){if(!m.poll&&!m.forward)options.push(['edit','edit','编辑消息']);options.push(['recallAsk','trash','撤回消息'])}",
        "  if(m.author===me){if(!m.poll&&!m.forward)options.push(['edit','edit','编辑消息']);options.push(['recallAsk','trash','撤回消息'])}\n"
        "  if(m.author===me||me==='我')options.push(['deleteAsk','trash','删除消息（所有设备同步）']);",
    ),
    # files panel respects retention
    (
        "  const rows=allMessages().slice().reverse().flatMap(m=>m.attachments.map(f=>({m,f})));",
        "  const rows=allMessages().filter(withinRetention).slice().reverse().flatMap(m=>m.attachments.map(f=>({m,f})));",
    ),
    # settings: retention select (per-device, not synced) + help text
    (
        "（系统提供入口时）。</p><div class=\"actions\">'+bt('export','download','导出聊天记录')+bt('clear','trash','清理当前会话')+bt('switch','logout','切换身份')+'</div>');",
        "（系统提供入口时）。</p><label class=\"settingsRow\">本机记录显示<select id=\"retentionDays\">'+[[0,'全部显示'],[1,'最近 1 天'],[2,'最近 2 天'],[7,'最近 7 天'],[30,'最近 30 天']].map(([v,n])=>'<option value=\"'+v+'\" '+(retentionDays===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label><p class=\"help\">只影响这台设备：超过天数的记录在本机隐藏不显示，服务器和其他设备照常保留。点消息里的「删除消息」则是从服务器永久删除，所有设备同步消失。</p><div class=\"actions\">'+bt('export','download','导出聊天记录')+bt('clear','trash','清理当前会话')+bt('switch','logout','切换身份')+'</div>');",
    ),
    (
        "    settings[k]=k==='theme'?(control.checked?'dark':'light'):control.type==='checkbox'?control.checked:control.value;store.set('settings',settings);applySettings();api('settings',{settings}).catch(()=>{})\n  })",
        "    settings[k]=k==='theme'?(control.checked?'dark':'light'):control.type==='checkbox'?control.checked:control.value;store.set('settings',settings);applySettings();api('settings',{settings}).catch(()=>{})\n  });\n"
        "  $('retentionDays').addEventListener('change',e=>{retentionDays=Number(e.target.value)||0;store.set('retentionDays',retentionDays);streamSignature='';renderList(true);renderSide(true);renderStream(true);toast(retentionDays?'本机仅显示最近 '+retentionDays+' 天记录':'本机显示全部记录')});",
    ),
    # delete actions
    (
        "      case 'recall':await mutateMessage(id,{},'/recall');closeSheet();break;",
        "      case 'recall':await mutateMessage(id,{},'/recall');closeSheet();break;\n"
        "      case 'deleteAsk':ask('删除消息','将从服务器永久删除这条消息，所有设备同步消失，不可恢复。','deleteNow','data-id=\"'+id+'\"');break;\n"
        "      case 'deleteNow':await api('messages/'+id+'/delete',{});messages.delete(Number(id));streamSignature='';renderHead();renderList(true);renderSide(true);renderStream();closeSheet();toast('已删除，所有设备同步');break;",
    ),
])

# ---------- chat.mjs: hard-delete endpoint (author or owner), reset event syncs all devices ----------
edit('server/chatroom/chat.mjs', [
    (
        "  const edit=/^\\/api\\/messages\\/(\\d+)(?:\\/(recall|react))?$/.exec(route);",
        "  const del=/^\\/api\\/messages\\/(\\d+)\\/delete$/.exec(route);\n"
        "  if(del&&method==='POST'){\n"
        "    const m=find(del[1]);\n"
        "    if(m.author!==me&&me!=='我')fail(403,'仅作者或房主可删除');\n"
        "    const ups=m.attachments.map(a=>a.id);\n"
        "    db.messages=db.messages.filter(x=>x.id!==m.id);\n"
        "    discardUnused(ups);unpin(m.id);\n"
        "    for(const k of Object.keys(db.dedup))if(db.dedup[k]===m.id)delete db.dedup[k];\n"
        "    tick('reset',0);save();\n"
        "    return send({ok:true,removed:m.id});\n"
        "  }\n"
        "  const edit=/^\\/api\\/messages\\/(\\d+)(?:\\/(recall|react))?$/.exec(route);",
    ),
])

# ---------- index.html cache-bust ----------
edit('server/chatroom/public/index.html', [
    ('app.js?v=20261208-ui1', 'app.js?v=20261211-retention'),
    ('panels.js?v=20261208-imgfix', 'panels.js?v=20261211-retention'),
])

# ---------- sw.js room cache bump ----------
edit('web/public/sw.js', [
    ("const roomCacheName = 'workbench-room-v2';", "const roomCacheName = 'workbench-room-v3';"),
])

print("all edits ok")
