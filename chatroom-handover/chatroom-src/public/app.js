'use strict';
const $=id=>document.getElementById(id);
const E=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const emoji=['👌','👍','💚','✨','🎉','❤️','😂','👀','🙌','🤔','🔥','✅','👏'];
const store={get(k,d){try{return JSON.parse(localStorage.getItem('muse.'+k))??d}catch{return d}},set(k,v){try{localStorage.setItem('muse.'+k,JSON.stringify(v))}catch{}}};
let token=store.get('token',''),me='',demo=false,people=[],tasks=[],pins={},statuses={},cursor=0,room='',filter='all',failures=0,epoch=0,gsessions={current:1,list:[]},viewSid=null,hiddenConvs=[];
let divider,showCount=120,forceMention=false,mentionIndex=0,soundContext,toastTimer,readTimer,lastTyping=0,recording;
const messages=new Map(),pending=new Map(),drafts=new Map(), arts=new Set(['muse','nova','orbit','me']);
const settings=store.get('settings',{theme:'light',background:'green',size:'normal',accent:'green',sound:true,soundAll:false,keywords:'',answerMode:'chart',soundStyle:'chime'});
/* 本机记录显示天数：只存这台设备的 localStorage，不同步服务器、不影响其他设备；0=全部显示。 */
let retentionDays=Number(store.get('retentionDays',0))||0;
let deviceRetention=0; // 服务器按设备强制保留天数（>0 时本机设置不生效）
const withinRetention=m=>!retentionDays||m.time>=Date.now()-retentionDays*86400000;
const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const clockFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const clockSecFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const dateKey=t=>dateFormat.format(t),clock=t=>clockFormat.format(t),clockSec=t=>clockSecFormat.format(t);
function dateLabel(t){const d=dateKey(t);return d===dateKey(Date.now())?'今天':d===dateKey(Date.now()-86400000)?'昨天':Number(d.slice(5,7))+'月'+Number(d.slice(8))+'日'}
const previewTime=t=>dateLabel(t)==='今天'?clock(t):dateLabel(t)==='昨天'?'昨天 '+clock(t):dateLabel(t);
const ib=(act,g,label)=>'<button type="button" class="iconbtn" data-do="'+act+'" title="'+E(label)+'" aria-label="'+E(label)+'">'+icon(g)+'</button>';
const bt=(act,g,label,data='')=>'<button type="button" class="soft" data-do="'+act+'" '+data+'>'+icon(g,17)+E(label)+'</button>';
const getPerson=n=>people.find(p=>p.name===n);
const codexTopic=()=>gsessions.list.find(s=>s.kind==='codex');
const sharedTopic=()=>gsessions.list.find(s=>s.kind==='shared');
const deviceId=(()=>{let id=store.get('deviceId','');if(!id){id='dev-'+Date.now().toString(36)+Math.random().toString(36).slice(2,10);store.set('deviceId',id)}return id})();
const names=()=>people.filter(p=>p.name!==me&&(!room&&viewSid!=null&&viewSid===codexTopic()?.id?(codexTopic().members||[]).includes(p.name):!room&&viewSid!=null&&viewSid===sharedTopic()?.id?true:!room?p.name!=='Codex':true));
const other=m=>m.dmTo?(m.author===me?m.dmTo:m.author):'';
const channel=to=>to?'dm:'+JSON.stringify([me,to].sort()):'group';
const allMessages=()=>[...messages.values()].sort((a,b)=>a.id-b.id);
const inboxMessages=to=>allMessages().filter(m=>other(m)===to&&withinRetention(m));
const streamTotal=()=>{const all=allMessages().filter(m=>other(m)===room);if(room)return all.length;const sid=viewSid??gsessions.current;return all.filter(m=>(m.sid||1)===sid).length};
const streamMessages=()=>{const all=inboxMessages(room);if(room)return all;const sid=viewSid??gsessions.current;return all.filter(m=>(m.sid||1)===sid)};
const unseen=to=>inboxMessages(to).filter(m=>m.author!==me&&!m.recalled&&!m.reads.includes(me));
const messageById=id=>messages.get(Number(id));
const mobileViewport=matchMedia('(max-width: 720px), (max-width: 920px) and (max-height: 500px) and (pointer: coarse)');
const shownRoom=()=>!document.body.classList.contains('listMode')||!mobileViewport.matches;
const mobileHistoryId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const labelRoom=to=>to==='__codex__'?'Codex 群':to==='__shared__'?'共享聊天室':to||'工作室群聊';
const guessType=a=>a.type?.split('/')[0]||'file';
const preview=m=>m?.recalled?'消息已撤回':m?.text?.replace(/\s+/g,' ')||(m?.poll?'[投票] '+m.poll.question:'')||m?.attachments?.map(a=>({image:'[图片]',video:'[视频]',audio:'[语音]'}[guessType(a)]||'[文件]')).join(' ')||'还没有消息';
function draftState(to=room,sid=viewSid??gsessions.current){
  const key=chatTools.scope(to,sid);
  if(!drafts.has(key))drafts.set(key,{text:chatTools.draftText(to,sid),files:[],reply:null,edit:null,busy:false});
  return drafts.get(key);
}
function avatar(n,size=42,online=false){
  const p=getPerson(n),hues=[145,245,24,7,180,320],s=store.get('avatar:'+n,0),h=hues[(s+[...n].reduce((a,c)=>a+c.codePointAt(0),0))%6];
  return '<span class="avatar'+(p?.online&&online?' online':'')+'" style="--av:'+size+'px;background:hsl('+h+' 42% 82%);color:#233b30" title="'+E(n)+'">'+(p&&arts.has(p.avatar)&&!s?'<img src="art/'+p.avatar+'.svg" alt="">':E([...n][0]||'?'))+'</span>';
}
const roomAvatar=(to,size=42)=>to&&to!=='__codex__'&&to!=='__shared__'?avatar(to,size,true):'<span class="avatar groupAv" style="--av:'+size+'px">'+icon('group',Math.round(size*.55))+'</span>';
function memberRow(p,act='profile'){
  const last=p.online?'在线':p.last?'上次 '+previewTime(p.last):'离线';
  return '<button class="memberRow" data-do="'+act+'" data-name="'+E(p.name)+'">'+avatar(p.name,35,true)+'<span><b>'+E(p.name)+(p.name===me?'（我）':'')+'</b><small>'+E(p.role)+'</small></span><span class="presence">'+last+'</span></button>';
}
function toast(text){$('toast').textContent=text;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').textContent='',3300)}
async function copyText(t){if(!t)return false;try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(t);return true}}catch{}try{const ta=document.createElement('textarea');ta.value=t;ta.setAttribute('readonly','');ta.style.cssText='position:fixed;top:0;left:0;opacity:0';document.body.appendChild(ta);ta.focus();ta.select();ta.setSelectionRange(0,t.length);const ok=document.execCommand('copy');ta.remove();return !!ok}catch{return false}}
async function api(path,body,method='POST',timeout=12000,authorization=token){
  const headers={...(authorization?{Authorization:'Bearer '+authorization}:{}),'X-Device-Id':deviceId};
  if(body!==undefined)headers['Content-Type']='application/json';
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
  try{const res=await fetch('api/'+path,{method:body===undefined?'GET':method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal});const data=await res.json();
    if(!res.ok)throw Object.assign(Error(data.error||'请求失败'),{status:res.status});return data
  }finally{clearTimeout(timer)}
}
function applySettings(){
  document.body.classList.toggle('dark',settings.theme==='dark');document.body.classList.toggle('compact',!!settings.compact);
  const body=document.body.style,mode=settings.theme==='dark'?1:0;
  body.setProperty('--size',({small:'14px',normal:'15px',large:'18px'})[settings.size]||'15px');body.setProperty('--curve',settings.square?'5px':'15px');
  const paper=({sand:['#faf4e7','#2d281f'],sea:['#e7f2f3','#142d35'],rose:['#f9eef1','#332329']})[settings.background],accent=({blue:['#275d90','#9bbde5'],violet:['#674b90','#c9a8ef']})[settings.accent];
  if(paper)body.setProperty('--paper',paper[mode]);else body.removeProperty('--paper');
  if(accent)body.setProperty('--accent',accent[mode]);else body.removeProperty('--accent');
updateAnswerModeBtn();
}
/* 回答模式：默认图表；点输入框旁的按钮切换为文字。模式随消息以（图）/（文）标记发出，AI 两边都能看到。 */
const answerMode=()=>settings.answerMode==='text'?'text':'chart';
function updateAnswerModeBtn(){
const b=document.querySelector('[data-do="answerMode"]');if(!b)return;
const chart=answerMode()==='chart';
b.classList.toggle('active',chart);
b.setAttribute('aria-pressed',String(chart));
b.title=chart?'AI 回答模式：图表（点按切为文字）':'AI 回答模式：文字（点按切为图表）';
b.setAttribute('aria-label',b.title);
b.innerHTML=icon(chart?'chart':'list',17)+'<span>'+(chart?'图表':'文字')+'</span>';
}
/* 提示音风格（页面在前台时）：chime 清脆双音 / classic 经典单音 / soft 柔和三音 / bell 铃声。
后台手机推送的声音由手机系统决定，网页无法自定义。 */
function playAlertSound(style){
try{
soundContext??=new (window.AudioContext||window.webkitAudioContext)();
if(soundContext.state==='suspended')soundContext.resume().catch(()=>{});
const notes={chime:[[880,0],[1318,.12]],classic:[[640,0]],soft:[[523,0],[659,.14],[784,.28]],bell:[[1568,0],[1568,.22]]}[style||settings.soundStyle]||[[880,0],[1318,.12]];
for(const [freq,delay] of notes){
const o=soundContext.createOscillator(),g=soundContext.createGain(),t=soundContext.currentTime+delay;
o.type='sine';o.frequency.value=freq;o.connect(g);g.connect(soundContext.destination);
g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.09,t+.02);
g.gain.exponentialRampToValueAtTime(.0001,t+.28);o.start(t);o.stop(t+.3);
}
if(navigator.vibrate)navigator.vibrate([60,40,60]);
}catch{}
}
function showList(fromHistory=false){
  chatTools.rememberPosition();
  document.body.classList.add('listMode');
  forceMention=false;renderSuggestions();renderList();
  if(!fromHistory&&mobileViewport.matches&&history.state?.museChat===mobileHistoryId&&history.state.screen==='chat')history.back();
}
function openRoom(to,options={}){
  if(to&&!getPerson(to))return;
  if(!options.initial)chatTools.rememberPosition();
  room=to;viewSid=!to&&options.sid!=null&&options.sid!==gsessions.current?options.sid:null;
  showCount=120;forceMention=false;unreadMarker();
  document.body.classList.toggle('listMode',Boolean(options.inbox));
  if(mobileViewport.matches&&!options.inbox&&history.state?.museChat===mobileHistoryId&&history.state.screen==='inbox'){
    history.pushState({museChat:mobileHistoryId,screen:'chat'},'');
  }
  if(!options.inbox&&chatTools.preferences(to).unread)chatTools.setPreference('unread',false,to);
  closeSheet();refreshDraft();renderHead();renderList();renderSide(true);
  streamSignature='';renderStream(true,options.locate);
  if(options.locate)locate(options.locate);
  else if(!options.inbox)chatTools.restorePosition();
  heartbeat();scheduleRead();
}
function switchTopic(id,options={}){
  const sid=Number(id??gsessions.current);
  if(!gsessions.list.some(topic=>topic.id===sid))return toast('这个话题已不存在');
  openRoom('',{...options,sid});
}
function refreshDraft(){$('draft').value=draftState().text;resizeEditor();renderComposer();renderSuggestions()}
function unreadMarker(){divider=streamMessages().find(m=>m.author!==me&&!m.recalled&&!m.reads.includes(me))?.id}
function renderHead(){
  $('roomIcon').innerHTML=roomAvatar(room);
  const topic=gsessions.list.find(s=>s.id===(viewSid??gsessions.current));
  $('roomTitle').textContent=!room&&topic?.kind==='codex'?'Codex 群':!room&&topic?.kind==='shared'?'共享聊天室':labelRoom(room);
  $('roomSub').innerHTML=room?icon('lock',12)+' 仅会话双方可见':topic?.kind==='codex'?'你 + Muse·主 + Codex · '+people.filter(p=>(topic.members||[]).includes(p.name)&&p.online).length+' 位在线':topic?.kind==='shared'?'所有设备 · 传文件/文字/图片 · '+people.filter(p=>p.online).length+' 位在线':E(topic?.title||'群话题')+' · '+people.filter(p=>p.name!=='Codex'&&p.online).length+' 位在线';
  const m=messageById(pins[room?channel(room):'group:'+(viewSid??gsessions.current)]??pins[channel(room)]);
  $('pin').innerHTML=m&&(!m.recalled)&&(room||(m.sid||1)===(viewSid??gsessions.current))?'<button class="pinBar" data-do="locate" data-id="'+m.id+'">'+icon('pin',15)+'<b>置顶消息</b><span>'+E(preview(m))+'</span>'+icon('right',14)+'</button>':'';
  $('account').innerHTML=avatar(me,34);
}
let listSignature='',sideSignature='',streamSignature='';
function renderList(force=false){
  const q=$('chatFilter').value.trim().toLowerCase();
  const summaries=new Map();
  const cx=codexTopic();
  for(const message of messages.values()){
    if(!withinRetention(message))continue;
    let to=other(message);if(!to&&cx&&(message.sid||1)===cx.id)to='__codex__';if(!to&&sharedTopic()&&(message.sid||1)===sharedTopic().id)to='__shared__';
    const summary=summaries.get(to)||{last:null,n:0};
    if(!summary.last||message.id>summary.last.id)summary.last=message;
    if(message.author!==me&&!message.recalled&&!message.reads.includes(me))summary.n++;
    summaries.set(to,summary);
  }
  const rows=['',...(cx&&(cx.members||[]).includes(me)?['__codex__']:[]),...(sharedTopic()?['__shared__']:[]),...people.filter(p=>p.name!==me&&!hiddenConvs.includes(p.name)).map(p=>p.name).sort((a,b)=>(summaries.get(b)?.last?.time||0)-(summaries.get(a)?.last?.time||0))];
  const data=rows.map(to=>{
    const pref=chatTools.preferences(to);
    const draft=chatTools.draftText(to==='__codex__'||to==='__shared__'?'':to,to==='__codex__'?cx?.id:to==='__shared__'?sharedTopic()?.id:gsessions.current).trim();
    return {to,last:null,n:0,...summaries.get(to),online:getPerson(to)?.online,pref,draft};
  });
  const sig=JSON.stringify([q,filter,hiddenConvs,data.map(d=>[d.to,d.last?.id,d.last?.version,d.last?.recalled,d.n,d.online,d.pref,d.draft])]);
  if(!force&&sig===listSignature){
    // 数据没变、只是切换了当前会话：只切换选中样式，不重建整个列表 DOM（防卡顿/闪烁）
    for(const el of $('conversations').querySelectorAll('.chatrow')){
      const to=el.dataset.to;
      el.classList.toggle('active',to==='__codex__'?!room&&viewSid===cx?.id:to==='__shared__'?!room&&viewSid===sharedTopic()?.id:room===to&&!(to===''&&(viewSid===cx?.id||viewSid===sharedTopic()?.id)));
    }
    const back=document.querySelector('.mobileBack'),elsewhere=data.filter(d=>d.to!==room).reduce((n,d)=>n+(d.n||Number(Boolean(d.pref.unread))),0);
    if(back){if(elsewhere)back.dataset.unread=elsewhere;else delete back.dataset.unread}
    return;
  }
  listSignature=sig;
  $('tabs').innerHTML=[['all','全部'],['unread','未读'],['group','群聊'],['dm','私聊']].map(([k,v])=>'<button data-do="tab" data-name="'+k+'" class="'+(filter===k?'active':'')+'" aria-pressed="'+(filter===k)+'">'+v+'</button>').join('');
  const visible=data.filter(({to,last,n,pref,draft})=>!(filter==='group'&&to&&to!=='__codex__'&&to!=='__shared__'||filter==='dm'&&(!to||to==='__codex__'||to==='__shared__')||filter==='unread'&&!n&&!pref.unread)
    && (!q||[labelRoom(to),preview(last),draft].some(value=>value.toLowerCase().includes(q))));
  const row=({to,last,n,pref,draft})=>'<button data-to="'+E(to)+'" class="chatrow'+((to==='__codex__'?!room&&viewSid===cx?.id:to==='__shared__'?!room&&viewSid===sharedTopic()?.id:room===to&&!(to===''&&(viewSid===cx?.id||viewSid===sharedTopic()?.id)))?' active':'')+'" '+(to==='__codex__'?'data-do="gtopic" data-id="'+cx.id+'"':to==='__shared__'?'data-do="gtopic" data-id="'+sharedTopic().id+'"':'data-do="room" data-name="'+E(to)+'"')+'>'+roomAvatar(to)
    +'<span class="rowmain"><span class="rowtop"><strong>'+E(labelRoom(to))+'</strong>'
    +(last?'<time>'+previewTime(last.time)+'</time>':'')+'</span><span class="previewtext">'
    +(draft?'<span class="chat-draft">草稿</span> '+E(draft):E(preview(last)))+'</span></span>'
    +(pref.mute?'<span class="chat-preference" aria-label="已静音">'+icon('bell',13)+'</span>':'')
    +(n?'<span class="count" aria-label="'+n+' 条未读">'+n+'</span>':pref.unread?'<span class="count" aria-label="标为未读">•</span>':'')+'</button>';
  const stars=visible.filter(d=>d.pref.star),rest=visible.filter(d=>!d.pref.star);
  const section=(title,items)=>items.length?'<div class="sectionlabel">'+title+'</div>'+items.map(row).join(''):'';
  const html=section('常用会话',stars)+section('最近会话',rest);
  $('conversations').innerHTML=html||'<p class="empty">没有匹配的会话</p>';
  const badge=({n,pref})=>n||Number(Boolean(pref.unread));
  const total=data.reduce((n,d)=>n+badge(d),0);
  const back=document.querySelector('.mobileBack'),elsewhere=data.filter(d=>d.to!==room).reduce((n,d)=>n+badge(d),0);
  if(elsewhere)back.dataset.unread=elsewhere;else delete back.dataset.unread;
  document.title=(total?'('+total+') ':'')+'Muse Chat · 协作聊天室';
  $('navtop').innerHTML=[['back','chat','会话'],['tasks','tasks','任务'],['files','folder','文件'],['stats','chart','统计']].map(([act,g,label])=>'<button class="navbtn '+(act==='back'?'active':'')+'" data-do="'+act+'">'+icon(g)+'<small>'+label+(act==='back'&&total?' '+total:'')+'</small></button>').join('');
}

function inlineText(text,highlight=''){
  const tokens=/https?:\/\/[^\s<>"，。！？；）]+|\x60[^\x60\n]+\x60|@[^\s@，。！？、：；,.!?]+/g;
  const plain=s=>{if(!highlight)return E(s);const lower=s.toLowerCase(),key=highlight.toLowerCase();let out='',from=0,at;while((at=lower.indexOf(key,from))>=0){out+=E(s.slice(from,at))+'<mark>'+E(s.slice(at,at+key.length))+'</mark>';from=at+key.length}return out+E(s.slice(from))};
  let html='',last=0;
  for(const m of text.matchAll(tokens)){const word=m[0];html+=plain(text.slice(last,m.index));if(word.startsWith('http'))html+='<a href="'+E(word)+'" target="_blank" rel="noopener noreferrer">'+plain(word)+'</a>';else if(word.charCodeAt(0)===96)html+='<code>'+plain(word.slice(1,-1))+'</code>';else html+='<span class="mention">'+plain(word)+'</span>';last=m.index+word.length}
  return html+plain(text.slice(last));
}
function rich(text='',codeTools=false){
  return text.split(/\x60{3}(?:[a-zA-Z0-9_-]*\n)?/).map((v,i)=>{
    if(i%2===0)return inlineText(v);
    const block='<pre><code>'+E(v)+'</code></pre>';
    return codeTools?'<div class="copyable-code">'+block+bt('chatCopyCode','copy','复制代码')+'</div>':block;
  }).join('');
}
const fileHref=a=>/^\/(?:[\w-]+\/)?(?:uploads|art)\//.test(a?.url||'')?a.url:'#';
function media(a){
  const h=E(fileHref(a)),n=E(a.name),t=guessType(a);
  if(t==='image')return '<div class="mediaWrap"><button data-do="media" data-file="'+E(a.id)+'" aria-label="查看图片 '+n+'"><img class="sharedimg" loading="lazy" decoding="async" src="'+h+'" alt="'+n+'"></button><div class="caption">'+icon('image',12)+n+'</div></div>';
  if(t==='video')return '<div class="mediaWrap"><video src="'+h+'#t=0.001" controls playsinline preload="metadata"></video><div class="hrow"><a target="_blank" rel="noopener" href="'+h+'">直接播放</a><a href="'+h+'?download" download="'+n+'">下载视频</a></div></div>';
  if(t==='audio')return '<div class="mediaWrap"><audio src="'+h+'" controls preload="none"></audio>'+(a.transcript?'<div class="transcript">'+icon('file',12)+' 转文字：'+E(a.transcript)+'</div>':'')+'</div>';
  return '<div class="mediaWrap"><a href="'+h+'?download" download="'+n+'">'+icon('file',18)+' '+n+' '+icon('download',15)+'</a></div>';
}
function readMarkup(m){
  if(m.temp)return m.outboxStatus==='sending'?'发送中…':m.outboxStatus==='failed'?'发送失败':'等待发送';
  return m.recalled?'':m.reads.length?'已读 '+m.reads.map(n=>'<span class="readperson">'+avatar(n,23)+'<span class="readname">'+E(n)+'</span></span>').join(''):'未读';
}
function mentionsMe(text){const t=text.match(/@[^\s@，。！？、：；,.!?]+/g)||[];return t.includes('@'+me)||t.includes('@所有人')}
function msgMarkup(m){
  if(m.system)return '<div class="systemLine"><span>'+rich(m.text)+'</span></div>';
  const reply=messageById(m.replyToId),valid=reply&&!reply.recalled;
  const quote=m.replyToId?'<button class="quote" data-do="locate" data-id="'+m.replyToId+'"><b>'+E(valid?reply.author:'原消息不可用')+'</b><br>'+E(valid?preview(reply).slice(0,90):'消息已撤回或清理')+'</button>':'';
  const reactions=Object.entries(m.reactions).filter(([,a])=>a.length).map(([e,a])=>'<button class="reaction '+(a.includes(me)?'on':'')+'" data-do="reaction" data-id="'+m.id+'" data-emoji="'+e+'" aria-pressed="'+a.includes(me)+'">'+e+' '+a.length+'</button>').join('');
  const saved=!m.recalled&&workspaceTools.isSaved(m.id)?'<span class="msgflag">'+icon('pin',13)+' 已收藏</span>':'';
  const edited=m.version>1&&!m.poll?'<time>已编辑 v'+m.version+'</time>':'';
  const body=m.recalled?'消息已撤回':quote+workspaceTools.forwardMarkup(m)+rich(m.text,true)
    +workspaceTools.pollMarkup(m)+m.attachments.map(media).join('');
  return '<button class="avatarButton" data-do="author" data-name="'+E(m.author)+'" aria-label="'+E(m.author)+' 的操作">'+avatar(m.author,32)
    +'</button><div class="msgcol"><div class="msgmeta"><b>'+E(m.author)+'</b>'
    +(getPerson(m.author)?.avatar&&m.author!=='我'&&m.author!==me?'<span class="minitag">AI</span>':'')
    +'<time>'+clockSec(m.time)+'</time>'+edited+saved+'</div><div class="bubble" '
    +(!m.temp&&(!m.recalled||me==='我')?'tabindex="0" data-do="message" data-id="'+m.id+'"':'')+'>'+body
    +'</div><div class="reactions">'+reactions+'</div><div class="readrow">'+readMarkup(m)+'</div>'
    +(m.temp?'<button class="pendingNotice" data-do="chatOutbox">打开发送箱</button>':'')
    +(m.text&&!m.recalled&&!m.temp?'<div class="msgtools"><button class="copybtn" data-do="copyMsg" data-id="'+m.id+'" title="复制这条消息">'+icon('copy',13)+'<span>复制</span></button></div>':'')+'</div>';
}
function renderStream(forceBottom=false,locateId,keepAnchor=false){
  const pane=$('stream'),atBottom=!keepAnchor&&pane.scrollHeight-pane.scrollTop-pane.clientHeight<45;
  const y=pane.getBoundingClientRect().top, top=pane.scrollTop;
  const anchor=[...pane.querySelectorAll('[data-mid]')].find(n=>n.getBoundingClientRect().bottom>y+4);
  const offset=anchor?.getBoundingClientRect().top-y;
  const all=streamMessages(),index=all.findIndex(m=>m.id===Number(locateId));
  if(index>=0)showCount=Math.max(showCount,all.length-index);
  const ms=[...all.slice(-showCount),...[...pending.values()].filter(m=>other(m)===room
    &&(room||m.sid===(viewSid??gsessions.current))&&!all.some(x=>x.clientId===m.clientId))];
  const key=m=>[m.id,m.version,m.recalled,m.reactions,m.poll,m.forward,m.outboxStatus,workspaceTools.isSaved(m.id),
    messageById(m.replyToId)?.version,messageById(m.replyToId)?.recalled,m.replyToId&&!messageById(m.replyToId),me];
  const hiddenCount=retentionDays?streamTotal()-all.length:0;
  const signature=JSON.stringify([room,viewSid,gsessions.current,divider,showCount,all.length,retentionDays,hiddenCount,deviceRetention,ms.map(key)]);
  if(signature===streamSignature&&!forceBottom){updateReadRows();return}streamSignature=signature;
  const byId=new Map([...pane.querySelectorAll('[data-mid]')].map(n=>[n.dataset.mid,n])),wanted=[];
  const node=(cls,html)=>{const n=document.createElement('div');n.className=cls;n.innerHTML=html;return n};
  if(deviceRetention>0)wanted.push(node('dateLine','<span>这台设备由服务器强制只保留最近 '+deviceRetention+' 天记录，更早的已删除不显示（其他设备不受影响）</span>'));
  else if(hiddenCount>0)wanted.push(node('dateLine','<span>本机仅显示最近 '+retentionDays+' 天 · '+hiddenCount+' 条更早记录已隐藏（其他设备不受影响）</span>'));
  if(all.length>showCount)wanted.push(node('dateLine','<button class="soft" data-do="older">加载更早消息</button>'));
  if(!room&&viewSid!=null&&viewSid!==gsessions.current&&!['codex','shared'].includes(gsessions.list.find(x=>x.id===viewSid)?.kind)){const s=gsessions.list.find(x=>x.id===viewSid);wanted.push(node('sessionBar thread-banner','<span>正在查看话题'+(s?'「'+E(s.title)+'」':'')+'</span><button class="soft" data-do="gcurrent">回到当前话题</button>'))}
  let day='';
  for(const m of ms){
    const nextDay=dateKey(m.time);
    if(nextDay!==day){day=nextDay;wanted.push(node('dateLine','<span>'+dateLabel(m.time)+'</span>'))}
    if(m.id===divider)wanted.push(node('unreadLine','以下为新消息'));
    const content=JSON.stringify(key(m));let n=byId.get(String(m.id));
    if(!n||n.dataset.content!==content){n=node(m.system?'systemMessage':'message'+(m.author===me?' own':mentionsMe(m.text)?' mentioned':''),msgMarkup(m));n.dataset.mid=m.id;n.dataset.content=content}
    wanted.push(n);
  }
  if(!ms.length)wanted.push(node('empty','还没有消息，发一条开始聊天。'));
  const keep=new Set(wanted);for(const n of [...pane.children])if(!keep.has(n))n.remove();
  for(const [i,n] of wanted.entries())if(pane.children[i]!==n)pane.insertBefore(n,pane.children[i]||null);
  if(forceBottom||atBottom)pane.scrollTop=pane.scrollHeight;
  else if(anchor){const next=pane.querySelector('[data-mid="'+CSS.escape(anchor.dataset.mid)+'"]');pane.scrollTop=next?top+(next.getBoundingClientRect().top-y-offset):top}
  updateReadRows();showJump();
}
function updateReadRows(){for(const n of $('stream').querySelectorAll('[data-mid]')){const m=messageById(n.dataset.mid),read=n.querySelector('.readrow');if(m&&read){const html=readMarkup(m);if(read.dataset.render!==html){read.dataset.render=html;read.innerHTML=html}}}}
function scheduleRead(){
  clearTimeout(readTimer);readTimer=setTimeout(async()=>{if(!me||!shownRoom()||document.hidden)return;
    const pane=$('stream').getBoundingClientRect(),ids=[...$('stream').querySelectorAll('[data-mid]')].filter(n=>{const r=n.getBoundingClientRect();return r.bottom>pane.top&&r.top<pane.bottom}).map(n=>messageById(n.dataset.mid)).filter(m=>m&&m.author!==me&&!m.recalled&&!m.reads.includes(me)).map(m=>m.id);
    if(!ids.length)return;const current=epoch;
    try{await api('read',{ids});if(current!==epoch)return;for(const id of ids){const m=messageById(id);if(m&&!m.reads.includes(me))m.reads.push(me)}updateReadRows();renderList();showJump()}catch{}
  },420)
}
function locate(id){
  const m=messageById(id);if(!m)return toast('原消息不可见或已清理');
  if(!withinRetention(m))return toast('这条消息早于本机显示范围，可在设置里调大「本机记录显示」天数');
  const to=other(m),sid=to?null:m.sid||1;
  if(to!==room||!shownRoom()||(!to&&sid!==(viewSid??gsessions.current)))return openRoom(to,{locate:id,sid});
  closeSheet();if(!$('stream').querySelector('[data-mid="'+m.id+'"]'))renderStream(false,m.id);
  const n=$('stream').querySelector('[data-mid="'+m.id+'"]');if(!n)return;n.scrollIntoView({block:'center'});n.classList.add('flash');setTimeout(()=>n.classList.remove('flash'),1800);
}
const roomFiles=to=>inboxMessages(to).flatMap(m=>m.attachments).reverse();
function statusRows(){
  const list=people.filter(p=>p.name.includes('Muse')||statuses[p.name]);
  if(!list.length)return '<p class="fine">暂无</p>';
  return list.map(p=>{const s=statuses[p.name];const dot=s?(s.state==='忙碌'?'busy':s.state==='空闲'?'free':'off'):'off';
    const head='<div class="statusHead"><span class="sdot '+dot+'"></span><b>'+E(p.name)+'</b><small>'+(s?E(s.state)+' · '+previewTime(s.updated):'未上报')+'</small></div>';
    if(!s)return '<div class="statusRow">'+head+'</div>';
    return '<div class="statusRow">'+head+(s.current?'<div class="statusCur">'+E(s.current)+'</div>':'')+(s.queue&&s.queue.length?'<div class="statusQ">排队 '+s.queue.length+' 件'+s.queue.map(q=>'<div>· '+E(q)+'</div>').join('')+'</div>':'<div class="statusQ">排队 0 件</div>')+'</div>'}).join('');
}
function renderSide(force=false){const files=roomFiles(room),ct=codexTopic(),p=room?people.filter(p=>[me,room].includes(p.name)):(!room&&viewSid===ct?.id?people.filter(p=>(ct.members||[]).includes(p.name)):!room&&viewSid===sharedTopic()?.id?people:people.filter(p=>p.name!=='Codex'));
  const sig=JSON.stringify([room,p.map(x=>[x.name,x.online]),tasks,files.map(f=>f.id),statuses]);if(!force&&sig===sideSignature)return;sideSignature=sig;
  $('details').innerHTML='<section><div class="sideTitle"><h3>会话详情</h3>'+icon('info',16)+'</div><p class="fine">'+(room?'私聊 · 仅会话双方可见':'工作室群聊 · 团队共享空间')+'</p>'+(room&&me==='我'?'<div class="actions">'+bt('delConvAsk','trash','删除会话','data-name="'+E(room)+'"')+'</div>':'')+'</section><section><div class="sideTitle"><h3>成员</h3><small>'+p.length+'</small></div>'+p.map(x=>memberRow(x)).join('')+'</section><section><div class="sideTitle"><h3>Muse 状态</h3><small>任务与排队</small></div>'+statusRows()+'</section><section><div class="sideTitle"><h3>协作任务</h3><button class="miniLink" data-do="tasks">查看全部</button></div>'+tasks.slice(0,3).map(t=>'<button class="taskMini" data-do="task" data-id="'+E(t.id)+'">'+icon(t.status==='已完成'?'check':'tasks',16)+'<span><b>'+E(t.title)+'</b><small>'+E(t.status)+' · '+E(t.assignee)+'</small></span></button>').join('')+(!tasks.length?'<p class="fine">暂无任务</p>':'')+'</section><section><div class="sideTitle"><h3>共享文件</h3><button class="miniLink" data-do="files">查看全部</button></div>'+(files[0]&&guessType(files[0])==='image'?'<button class="coverMini" data-do="media" data-file="'+E(files[0].id)+'"><img loading="lazy" src="'+E(fileHref(files[0]))+'" alt="'+E(files[0].name)+'"></button>':'<p class="fine">'+files.length+' 个文件</p>')+'</section>';
}
let notifyTimer;
function alertMessage(m){
  if(m.author===me||m.recalled||m.reads.includes(me)||chatTools.preferences(other(m)).mute)return;
  if(m.dmTo!==me&&!mentionsMe(m.text)&&!settings.soundAll&&!(settings.keywords||'').split(/[,，\n]/).some(k=>k.trim()&&m.text.toLowerCase().includes(k.trim().toLowerCase())))return;
 if(settings.sound)playAlertSound();
  if(settings.desktop&&'Notification' in window&&Notification.permission==='granted'&&document.hidden)try{new Notification('Muse Chat · '+m.author,{body:preview(m).slice(0,120)})}catch{}
  if(document.hidden){clearInterval(notifyTimer);let n=0;const title=document.title;notifyTimer=setInterval(()=>{document.title=n++%2?title:'你有一条提及 · Muse Chat';if(n===8){clearInterval(notifyTimer);renderList(true)}},800)}
}
function integrate(update,full=false){
  const oldScope=chatTools.scope();
  const fresh=[];if(full)messages.clear();
  for(const m of update.messages||[]){if(!full&&!messages.has(m.id)&&m.author!==me)fresh.push(m);messages.set(m.id,m)}
  chatTools.reconcile(update.messages||[]);
  for(const r of update.reads||[]){const m=messageById(r.id);if(m)m.reads=r.reads}
  if(update.gsessions){
    const oldTopic=gsessions.current;
    if(!room&&viewSid==null&&update.gsessions.current!==oldTopic)chatTools.rememberPosition();
    gsessions=update.gsessions;
    if(viewSid!=null&&!gsessions.list.some(topic=>topic.id===viewSid))viewSid=null;
  }
  if(update.deviceRetention!=null)deviceRetention=update.deviceRetention;if(Array.isArray(update.hiddenConvs))hiddenConvs=update.hiddenConvs;
  if(update.people)people=update.people;if(update.tasks)tasks=update.tasks;if(update.pins)pins=update.pins;if(update.statuses)statuses=update.statuses;cursor=update.cursor??cursor;
  if(!me)return;
  const topicChanged=oldScope!==chatTools.scope();
  const pane=$('stream');if(full||topicChanged){unreadMarker();streamSignature=''}
  if(topicChanged){showCount=120;forceMention=false;refreshDraft()}
  if(shownRoom()&&!divider&&pane.scrollHeight-pane.scrollTop-pane.clientHeight>45)divider=fresh.find(m=>other(m)===room&&(room||(m.sid||1)===(viewSid??gsessions.current)))?.id;
  renderHead();renderList();renderSide();renderStream(topicChanged);
  if(topicChanged)chatTools.restorePosition();
  saveRoomCache();showJump();scheduleRead();$('typing').textContent=names().filter(p=>room?p.name===room&&p.typing===me:p.typing==='').map(p=>p.name).join('、').replace(/.+/,'$& 正在输入…');fresh.forEach(alertMessage)
}

let roomCacheTimer=0;
function saveRoomCache(){clearTimeout(roomCacheTimer);roomCacheTimer=setTimeout(()=>{try{store.set('roomCache',{token,me,people,pins,gsessions,cursor,hiddenConvs,messages:allMessages().slice(-300)})}catch{}},800)}
function restoreRoomCache(){const c=store.get('roomCache',null);if(!c||!token||c.token!==token||!c.me)return false;
  me=c.me;people=c.people||[];pins=c.pins||{};gsessions=c.gsessions||gsessions;cursor=c.cursor||0;hiddenConvs=Array.isArray(c.hiddenConvs)?c.hiddenConvs:[];
  for(const m of c.messages||[])messages.set(m.id,m);
  document.body.classList.remove('joinMode');openRoom('',{initial:true,inbox:mobileViewport.matches});return true}
let polling=false,lastPresence=0;
function syncLabel(){
  const disconnected=!navigator.onLine||failures>=3;
  $('net').hidden=!disconnected;
  $('syncLabel').textContent=disconnected?'离线 · 正在重连':'已连接';
}
function updatePing(ms){const el=$('ping');if(!el)return;if(ms==null){el.textContent='···';el.className='ping bad';return}const v=Math.max(1,Math.round(ms));el.textContent=v+'ms';el.className='ping '+(v<300?'good':v<900?'mid':'bad')} async function poll(){
  if(!me||polling)return;polling=true;const current=epoch;
  try{const t0=performance.now();let next=await api('messages-after?cursor='+cursor);updatePing(performance.now()-t0);const reset=next.reset;if(reset)next=await api('state');if(current!==epoch)return;
    failures=0;syncLabel();integrate(next,reset);void chatTools.flush();consumeLocateRequest();if(Date.now()-lastPresence>11500)heartbeat()
  }catch(e){
    if(current!==epoch)return;
    updatePing(null);
    if(e.status===401){epoch++;pending.clear();drafts.clear();me='';return showJoin('会话已过期，请重新进入。')}
    failures++;syncLabel();
  }finally{polling=false}
}
function heartbeat(typing=false){if(!me)return;lastPresence=Date.now();api('presence',{typing,dmTo:room}).catch(()=>{})}
// 推送直达：点开聊天室推送时，工作台把目标消息号写进同源 localStorage（muse.locate），这里消费一次并定位高亮。
let locateHandled=0;
function consumeLocateRequest(){
  try{
    const req=JSON.parse(localStorage.getItem('muse.locate')||'null');
    if(!req||!req.id||req.id===locateHandled||Date.now()-(req.at||0)>300000)return;
    if(!me||!messageById(req.id))return;
    locateHandled=req.id;localStorage.removeItem('muse.locate');locate(req.id);
  }catch{}
}
window.addEventListener('storage',e=>{if(e.key==='muse.locate')consumeLocateRequest()});
function showJump(){
  const stream=$('stream');
  const far=stream.scrollHeight-stream.scrollTop-stream.clientHeight>=80;
  const jump=$('jumpNew');
  jump.hidden=!far;
  if(far){
    const unread=streamMessages().filter(m=>m.author!==me&&!m.recalled&&!m.reads.includes(me)).length;
    jump.textContent=unread?'↓ '+unread+' 条未读':'↓ 最新消息';
  }
}


function resizeEditor(){const d=$('draft');d.style.height='auto';d.style.height=Math.min(d.scrollHeight,105)+'px'}
function saveDraft(){
  const d=draftState(),wasEmpty=!d.text.trim();
  d.text=$('draft').value;
  if(!d.edit)chatTools.storeDraft(chatTools.scope(),d.text);
  if(wasEmpty!==!d.text.trim())renderList();
  resizeEditor();renderSuggestions();
  if(Date.now()-lastTyping>1700){lastTyping=Date.now();heartbeat(!!d.text)}
}
function mentionMatch(){const d=$('draft');return /(?:^|[\s，。！？、])@([^\s@，。！？、]*)$/.exec(d.value.slice(0,d.selectionStart))}
function renderSuggestions(){const match=mentionMatch(),q=match?.[1]?.toLowerCase()||'';
  const matches=(match||forceMention)&&!room?names().filter(p=>p.name.toLowerCase().includes(q)):[];
  if(matches.length&&!room&&(q===''||'所有人'.startsWith(q)||q==='all'))matches.unshift({name:'所有人',all:true});
  if(mentionIndex>=matches.length)mentionIndex=0;
  $('suggest').innerHTML=matches.map((p,i)=>'<button type="button" data-do="mention" data-name="'+E(p.name)+'" '+(i===mentionIndex?'style="background:var(--wash)"':'')+'>'+(p.all?'<span class="avatar groupAv" style="--av:29px">'+icon('group',16)+'</span>':avatar(p.name,29))+'<span>'+E(p.name)+'</span>'+(p.all?'<span class="mentionAllTag">通知全部</span>':'')+'</button>').join('')
}
function insertText(v){const d=$('draft');d.setRangeText(v,d.selectionStart,d.selectionEnd,'end');d.focus();saveDraft()}
function insertMention(name){if(room||name===me)return;const d=$('draft'),m=mentionMatch(),end=d.selectionStart;
  d.setRangeText((!m&&end>0&&!/\s/.test(d.value[end-1])?' ':'')+'@'+name+' ',m?end-m[1].length-1:end,m?end:d.selectionEnd,'end');forceMention=false;d.focus();saveDraft()
}
function renderComposer(){
  const d=draftState(),m=d.edit||d.reply;
  $('context').innerHTML=m?'<span>'+(d.edit?'正在编辑':'引用 '+E(m.author))+' · '+E(preview(m).slice(0,65))+'</span>'+ib('cancelContext','x','取消'):'';
  $('uploads').innerHTML=d.files.map((f,i)=>'<span class="previewitem">'+(guessType(f)==='image'?'<img src="'+E(fileHref(f))+'" alt="">':icon('file',15))+E(f.name)+'<button class="iconbtn" data-do="removeFile" data-id="'+i+'" aria-label="移除 '+E(f.name)+'">'+icon('x',14)+'</button></span>').join('')+(d.busy?'<span>上传中 '+d.progress+'%</span>':'');
  $('draft').readOnly=!!d.saving;
  $('send').disabled=!!(d.busy||d.saving);$('send').firstElementChild.textContent=d.saving?'保存中':d.edit?'保存':'发送';
  const tool=$('toolrow').querySelector('.composeMore');
  if(tool){
    const count=chatTools.queueLength();
    if(count)tool.dataset.queue=count;else delete tool.dataset.queue;
    tool.setAttribute('aria-label',count?'上传图片/视频/文件 · '+count+' 条待发送':'上传图片/视频/文件');
  }
}
const newId=()=>crypto.randomUUID?.()||[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');
async function sendMessage(){
  if(!me)return;
  const d=draftState(),text=$('draft').value.trim(),to=room,sid=to?undefined:viewSid??gsessions.current;
  const key=chatTools.scope(),generation=epoch,files=d.files.slice(),replyToId=d.reply?.id;
  if(d.busy||d.saving||(!text&&!files.length))return;
  if(d.edit){
    const edit=d.edit;
    d.saving=true;renderComposer();
    try{
      const updated=await api('messages/'+edit.id,{text,attachments:files.map(file=>file.id)},'PATCH');
      if(generation!==epoch)return;
      messages.set(updated.id,updated);
      const before=d.beforeEdit;
      Object.assign(d,{text:before?.text||'',files:before?.files||[],reply:before?.reply||null,edit:null,beforeEdit:null});
      renderList();renderSide();renderStream();
    }catch(error){if(generation===epoch)toast('无法保存 · '+error.message)}
    finally{if(generation===epoch){d.saving=false;if(key===chatTools.scope())refreshDraft()}}
    return;
  }
  const tagged=text?text+'（'+(answerMode()==='chart'?'图':'文')+'）':text;
 if(!chatTools.enqueue({clientId:newId(),text:tagged,files,to,sid,replyToId}))return;
  Object.assign(d,{text:'',files:[],reply:null});
  chatTools.storeDraft(key,'');
  forceMention=false;
  refreshDraft();
  renderList();
  renderStream(true);
  heartbeat();
  void chatTools.flush();
}
function asJpeg(file){
  if(!file.type.startsWith('image/'))return Promise.resolve(file);
  return new Promise((resolve,reject)=>{const img=new Image(),url=URL.createObjectURL(file);
    img.onload=()=>{URL.revokeObjectURL(url);const ratio=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(img.naturalWidth*ratio));c.height=Math.max(1,Math.round(img.naturalHeight*ratio));const x=c.getContext('2d');
      x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);
      c.toBlob(b=>b?resolve(new File([b],file.name.replace(/\.[^.]+$/,'')+'.jpg',{type:'image/jpeg'})):reject(Error('无法转换图片')),'image/jpeg',.85)
    };
    img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('浏览器无法读取此图片'))};img.src=url
  });
}
const asBase64=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('无法读取附件'));r.readAsDataURL(file)});
async function uploadFiles(input,to=room,current=epoch,sid=viewSid??gsessions.current){
  const key=chatTools.scope(to,sid),d=draftState(to,sid),files=[...input].slice(0,10-d.files.length);
  if(!files.length||d.busy||d.saving)return;
  d.busy=true;d.progress=0;if(key===chatTools.scope())renderComposer();
  for(const [i,original] of files.entries()){
    if(current!==epoch)return;
    try{
      const f=await asJpeg(original);if(f.size>200*1024*1024)throw Error('单个文件上限 200 MB');
      let a;
      if(f.size<=8*1024*1024){
        const body=JSON.stringify({name:f.name,type:f.type,dataBase64:await asBase64(f)});
        if(current!==epoch)return;
        a=await new Promise((resolve,reject)=>{const req=new XMLHttpRequest();req.open('POST','api/upload');req.setRequestHeader('Authorization','Bearer '+token);req.setRequestHeader('Content-Type','application/json');req.timeout=45000;
          req.upload.onprogress=e=>{if(e.lengthComputable){d.progress=Math.min(99,Math.floor((i+e.loaded/e.total)*100/files.length));if(key===chatTools.scope()&&current===epoch)renderComposer()}};
          req.onload=()=>{try{const result=JSON.parse(req.responseText);if(req.status>=200&&req.status<300)resolve(result);else reject(Error(result.error||'上传失败'))}catch{reject(Error('上传失败'))}};
          req.onerror=req.ontimeout=()=>reject(Error('连接中断，附件未上传'));req.send(body)
        });
      }else{
        // 大文件分片上传：每片 4 MB，断一片只重传一片，不用整文件重来。
        const CHUNK=4*1024*1024,start=await api('upload/start',{name:f.name,type:f.type,size:f.size},'POST',30000);
        let sent=0;
        while(sent<f.size){
          if(current!==epoch)return;
          const piece=await asBase64(f.slice(sent,sent+CHUNK));
          const r=await api('upload/chunk',{id:start.id,dataBase64:piece},'POST',90000);
          sent=r.received;
          d.progress=Math.min(99,Math.floor((i+sent/f.size)*100/files.length));if(key===chatTools.scope()&&current===epoch)renderComposer();
        }
        a=await api('upload/finish',{id:start.id},'POST',30000);
      }
      if(current!==epoch)return;d.files.push(a)
    }catch(e){toast(original.name+' · '+e.message)}
  }
  d.busy=false;if(key===chatTools.scope())renderComposer();
}
let micPending=false,wantsHoldStop=false;
async function startRecording(){
  if(recording)return stopRecording();if(micPending)return;
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)return toast('当前浏览器无法录音，可用附件发送音频');
  let stream;const target=room,current=epoch,sid=viewSid??gsessions.current;micPending=true;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:true});if(current!==epoch||wantsHoldStop){stream.getTracks().forEach(t=>t.stop());return}
    const recorder=new MediaRecorder(stream),chunks=[];recording=recorder;const mic=$('toolrow').querySelector('[data-do="record"]');mic.classList.add('recording');toast('正在录音，松手或再点一次停止');
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop());recording=null;mic.classList.remove('recording');const mime=recorder.mimeType.split(';')[0],ext=mime.includes('mp4')?'m4a':mime.includes('ogg')?'ogg':'webm';if(chunks.length&&current===epoch)uploadFiles([new File(chunks,'语音 '+clock(Date.now()).replace(':','-')+'.'+ext,{type:mime})],target,current,sid)};
    recorder.start();
  }catch{stream?.getTracks().forEach(t=>t.stop());toast('无法使用麦克风，请检查权限')}finally{micPending=false}
}
function stopRecording(){if(recording?.state==='recording')recording.stop()}
function actionContext(m,edit){const d=draftState();if(!m||d.saving||d.busy)return;if(edit){if(!d.edit)d.beforeEdit={text:d.text,files:d.files,reply:d.reply};d.edit=m;d.reply=null;d.files=m.attachments.slice();d.text=m.text;$('draft').value=d.text;resizeEditor()}else {d.reply=m}renderComposer();$('draft').focus()}
function cancelContext(){const d=draftState();if(d.saving||d.busy)return;if(d.edit&&d.beforeEdit){Object.assign(d,d.beforeEdit);delete d.beforeEdit;$('draft').value=d.text;resizeEditor()}else d.reply=null;d.edit=null;renderComposer()}
async function mutateMessage(id,body,action){const m=await api('messages/'+id+action,body);messages.set(m.id,m);if(m.recalled&&pins[channel(room)]===m.id)delete pins[channel(room)];renderHead();renderList();renderSide();renderStream();return m}
function viewport(){const vv=window.visualViewport,h=Math.round(vv?.height||innerHeight),s=document.body.style;if(Math.abs((parseInt(s.getPropertyValue('--vh'))||0)-h)>2)s.setProperty('--vh',h+'px');if(vv)s.transform='translateY('+Math.round(vv.offsetTop)+'px)'}
async function useToken(candidate){const state=await api('state',undefined,'GET',12000,candidate);await api('session',{},'POST',12000,candidate);
  epoch++;token=candidate;pending.clear();drafts.clear();cursor=0;me=state.me;demo=state.demo;deviceRetention=state.deviceRetention||0;if(state.settings){Object.assign(settings,state.settings);store.set('settings',settings);applySettings()}failures=0;store.set('token',token);
  const identities=store.get('identities',{});Object.defineProperty(identities,me,{value:token,enumerable:true,configurable:true,writable:true});store.set('identities',identities);
  $('environment').innerHTML='<span class="tinyDot"></span>'+(demo?'本地预览':'协作在线');syncLabel();
  room='';viewSid=null;filter='all';$('chatFilter').value='';chatTools.resetAccount();
  if(mobileViewport.matches)history.replaceState({museChat:mobileHistoryId,screen:'inbox'},'');
  integrate(state,true);
  const messageId=new URLSearchParams(location.search).get('message');
  const linked=/^[1-9]\d*$/.test(messageId||'')?messageById(messageId):null;
  if(linked&&!linked.recalled)openRoom(other(linked),{initial:true,locate:linked.id,sid:linked.sid||1});
  else {
    openRoom('',{initial:true,inbox:mobileViewport.matches});
    if(messageId)toast('这条消息对当前身份不可见或已移除');
  }
  void chatTools.flush();
  return state;
}
async function identity(name,code,identityKey){
  const s=store.get('identities',{});if(Object.hasOwn(s,name)){try{return await useToken(s[name])}catch(e){if(e.status!==401)throw e}}
  const old=token,x=await api('join',{code});
  try{await api('identity',{name,identityKey},'POST',12000,x.token);return await useToken(x.token)}catch(e){if(old)await api('session',{}).catch(()=>{});throw e}
}
async function init(){
  for(const i of document.querySelectorAll('[data-icon]'))i.innerHTML=icon(i.dataset.icon);
  $('toolrow').innerHTML='<div class="toolrow">'+ib('attach','clip','添加附件')+ib('tag','at','提及成员')+ib('emojis','smile','添加表情')+ib('record','mic','录音')
+'<button type="button" class="iconbtn answerModeBtn" data-do="answerMode" aria-pressed="true"></button>'
+'<button type="button" class="iconbtn composeMore" data-do="attach" aria-label="上传图片/视频/文件" title="上传图片/视频/文件（长按打开发送工具）">'+icon('plus')+'</button></div>';
updateAnswerModeBtn();
  chatTools.listen();
  window.addEventListener('popstate',event=>{
    if(!me||!mobileViewport.matches||event.state?.museChat!==mobileHistoryId)return;
    if(event.state.screen==='inbox'){closeSheet();showList(true)}
    else if(event.state.screen==='chat')openRoom(room,{sid:viewSid??gsessions.current});
  });
  mobileViewport.addEventListener('change',event=>{
    if(!me||!event.matches||history.state?.museChat===mobileHistoryId)return;
    history.replaceState({museChat:mobileHistoryId,screen:'inbox'},'');
    if(shownRoom())history.pushState({museChat:mobileHistoryId,screen:'chat'},'');
  });
  applySettings();restoreRoomCache();viewport();window.visualViewport?.addEventListener('resize',viewport);window.addEventListener('resize',viewport);window.visualViewport?.addEventListener('scroll',viewport);setInterval(viewport,500);
  for(const event of ['online','offline'])window.addEventListener(event,syncLabel);
  $('chatFilter').addEventListener('input',()=>renderList());$('draft').addEventListener('input',saveDraft);$('draft').addEventListener('focus',()=>setTimeout(()=>{window.scrollTo(0,0);viewport()},80));$('draft').addEventListener('click',renderSuggestions);
  $('draft').addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229)return;const items=$('suggest').querySelectorAll('button');
    if(items.length&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();mentionIndex=(mentionIndex+(e.key==='ArrowDown'?1:items.length-1))%items.length;renderSuggestions();return}
    if(e.key==='Escape'){forceMention=false;$('suggest').innerHTML='';return}
    if(e.key==='Enter'&&!e.shiftKey&&!matchMedia('(pointer:coarse)').matches){e.preventDefault();if(items.length)items[mentionIndex].click();else sendMessage()}
  });
  $('stream').addEventListener('scroll',()=>{showJump();scheduleRead()},{passive:true});$('fileInput').addEventListener('change',()=>{uploadFiles($('fileInput').files);$('fileInput').value=''});
  {const plus=$('toolrow').querySelector('.composeMore');let pt,long=false;plus.addEventListener('pointerdown',()=>{long=false;pt=setTimeout(()=>{long=true;const h=document.createElement('button');h.dataset.do='chatComposer';h.hidden=true;document.body.append(h);h.click();h.remove()},550)});for(const ev of['pointerup','pointercancel','pointerleave'])plus.addEventListener(ev,()=>clearTimeout(pt));plus.addEventListener('click',e=>{if(long){e.preventDefault();e.stopPropagation();long=false}},true)}
  $('jumpNew').onclick=()=>{$('stream').scrollTop=$('stream').scrollHeight;scheduleRead()};$('stream').addEventListener('click',e=>{const av=e.target.closest('.avatar');if(!av||room||e.target.closest('.avatarButton'))return;const node=e.target.closest('[data-mid]');if(!node)return;const m=messageById(node.dataset.mid);if(!m||m.system||m.author===me)return;const d=$('draft'),tag='@'+m.author;if(!d.value.includes(tag)){d.value=(d.value?d.value.replace(/\s+$/,'')+' ':'')+tag+' ';d.dispatchEvent(new Event('input'))}d.focus()});$('send').onclick=sendMessage;$('account').onclick=()=>profile(me);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){clearInterval(notifyTimer);poll();scheduleRead()}});
  // 下载不跳页：拦下所有带 download 的链接，先把文件取回来，再走系统分享（存照片/文件）或新开页，房间页面始终留着。
  async function downloadFile(href,name){
    try{
      const resp=await fetch(href);
      if(!resp.ok)throw new Error('fetch '+resp.status);
      const blob=await resp.blob();
      const file=new File([blob],name||'file',{type:blob.type||'application/octet-stream'});
      if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file]});return}
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download=name||'file';a.target='_blank';a.rel='noopener';
      document.body.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(error){
      if(error&&error.name==='AbortError')return;
      toast('直接保存失败，改为打开原文件');
      window.open(href,'_blank','noopener');
    }
  }
  document.addEventListener('click',e=>{
    const a=e.target.closest('a[download]');
    if(!a)return;
    e.preventDefault();
    downloadFile(a.href,a.getAttribute('download')||'file');
  });
  document.addEventListener('pointerdown',()=>{try{soundContext??=new (window.AudioContext||window.webkitAudioContext)();soundContext.resume().catch(()=>{})}catch{}},{once:true});
  const mic=$('toolrow').querySelector('[data-do="record"]');let press,hold=false;
  mic.addEventListener('pointerdown',e=>{if(e.button!==0)return;hold=false;wantsHoldStop=false;if(!recording)press=setTimeout(()=>{hold=true;startRecording()},360)});
  const release=()=>{clearTimeout(press);if(hold){wantsHoldStop=true;stopRecording()}};
  mic.addEventListener('pointerup',release);mic.addEventListener('pointercancel',release);
  mic.addEventListener('click',e=>{e.stopPropagation();if(!hold){wantsHoldStop=false;startRecording()}hold=false});
  setInterval(poll,2000);
  try{const health=await api('health');demo=health.demo;if(token){try{await useToken(token);return}catch(e){if(e.status!==401)throw e}}if(demo){await identity('我','','');return}showJoin()}
  catch(e){showJoin('无法连接房间，请重试。')}
}
document.addEventListener('DOMContentLoaded',init);
