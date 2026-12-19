'use strict';
const dialog=$('sheet'), sheetBody=$('sheetBody');
function sheet(title,html,{wide=false,locked=false}={}){
  dialog.classList.toggle('wide',wide);dialog.dataset.locked=locked?'yes':'';
  sheetBody.innerHTML='<header class="dialoghead"><h2 id="sheetTitle">'+E(title)+'</h2>'+(locked?'':ib('close','x','关闭'))+'</header><div class="dialogcontent">'+html+'</div>';
  dialog.setAttribute('aria-labelledby','sheetTitle');if(!dialog.open)dialog.showModal()
}
function closeSheet(){if(dialog.open)dialog.close()}
dialog.addEventListener('cancel',e=>{if(dialog.dataset.locked)e.preventDefault()});
dialog.addEventListener('click',e=>{if(e.target!==dialog||dialog.dataset.locked)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeSheet()});
function formAction(id,fn){
  const form=$(id);
  form.addEventListener('submit',async e=>{e.preventDefault();const button=form.querySelector('[type="submit"]'),error=form.querySelector('.formError');if(button.disabled)return;button.disabled=true;if(error){error.textContent='';error.hidden=true}
    try{await fn(Object.fromEntries(new FormData(form)))}catch(ex){if(form.isConnected&&error){error.textContent=ex.message;error.hidden=false}else toast(ex.message)}finally{button.disabled=false}
  });
}
const errorBox='<p class="formError notice" hidden role="alert"></p>';
const field=(label,name,type='text',value='',extra='')=>'<label class="field">'+E(label)+'<input type="'+type+'" name="'+name+'" value="'+E(value)+'" '+extra+'></label>';
const select=(label,name,options,value)=>'<label class="field">'+E(label)+'<select name="'+name+'">'+options.map(item=>{const [key,text]=Array.isArray(item)?item:[item,item];return '<option value="'+E(key)+'" '+(value===key?'selected':'')+'>'+E(text)+'</option>'}).join('')+'</select></label>';
function showJoin(note='',switching=false){
  const nameButtons=['我','Muse·主','Muse·副','Muse·新','Atlas',...Object.keys(store.get('identities',{}))].filter((v,i,a)=>a.indexOf(v)===i);
  sheet(switching?'切换身份':'进入 Muse Chat','<p class="help">向导 · '+(switching?'选一个已保存的身份，或输入新的名字。':demo?'选一个名字加入本地示例房间。':'输入房间口令，再选一个名字或自定义身份。')+'</p><div class="actions">'+nameButtons.map(n=>bt('pickIdentity','user',n,'data-name="'+E(n)+'"')).join('')+'</div><form id="joinForm" class="form">'+(!demo?field('房间口令','code','password','','autocomplete="current-password"'):'')+field('显示名称','name','text',switching?'':demo?'我':'','required maxlength="28" autocomplete="nickname"')+(!demo?field('身份密钥（若管理员已配置）','identityKey','password','','autocomplete="off"'):'')+(note?'<p class="notice">'+E(note)+'</p>':'')+errorBox+'<button type="submit" class="primary">'+icon('arrow',16)+'进入房间</button></form>',{locked:!switching});
  formAction('joinForm',v=>identity(v.name.trim(),v.code||'',v.identityKey||''));
}
function profile(name){
  if(!getPerson(name)){if(!me)showJoin();return}
  const p=getPerson(name),ms=allMessages().filter(m=>m.author===name);
  sheet('成员资料','<div class="hrow">'+avatar(name,55,true)+'<div><h3>'+E(name)+(name===me?'（我）':'')+'</h3><p class="fine">'+E(p.role)+' · '+(p.online?'在线':p.last?'上次 '+previewTime(p.last):'离线')+'</p></div></div><p class="help">可见消息 '+ms.length+' 条'+(p.joined?' · '+dateLabel(p.joined)+'加入':'')+'</p><div class="actions">'+(name===me?bt('swapColor','spark','换头像底色')+bt('switch','logout','切换身份')+bt('settings','gear','设置'):bt('room','chat','打开私聊','data-name="'+E(name)+'"')+(!room?bt('mention','at','在群聊提及','data-name="'+E(name)+'"'):''))+'</div>')
}
function contacts(){sheet('发起私聊',names().map(p=>memberRow(p,'room')).join('')||'<p class="empty">其他成员加入后会显示在这里。</p>')}
function detailsPanel(){const p=room?people.filter(p=>[me,room].includes(p.name)):people;sheet('会话详情','<p class="help">'+E(labelRoom(room))+' · '+(room?'仅会话双方可见':p.length+' 位成员')+'</p><div class="actions">'+bt('tasks','tasks','协作任务')+bt('files','folder','共享文件')+bt('wsSaved','pin','消息收藏')+bt('wsExport','download','导出本会话')+bt('settings','gear','设置')+(room&&me==='我'?bt('delConvAsk','trash','删除会话','data-name="'+E(room)+'"'):'')+'</div>'+p.map(x=>memberRow(x)).join('')+'<div class="statusSheet"><h3>Muse 状态</h3>'+statusRows()+'</div>')}
function reactionPanel(m){
  if(!m||m.system)return;
  if(m.recalled){if(me!=='我')return;sheet('消息操作','<p class="help">这条消息已撤回。</p><div class="menuGrid">'+bt('deleteAsk','trash','删除记录（所有设备同步）','data-id="'+m.id+'"')+'</div>');return}
  const attrs='data-id="'+m.id+'"',options=[['reply','reply','引用回复'],
    ['wsSave','pin',workspaceTools.isSaved(m.id)?'取消收藏':'收藏消息'],
    ['chatCopyLink','link','复制消息链接'],
    ['pin','pin',pins[channel(room)]===m.id?'取消置顶':'置顶消息'],['convert','tasks','转为任务']];
  if(m.text||m.poll?.question)options.splice(2,0,['copy','copy','复制整条'],['selectText','copy','选择文字复制']);
  if(workspaceTools.canForward(m))options.push(['wsForward','arrow','转发消息']);
  if(m.author===me){if(!m.poll&&!m.forward)options.push(['edit','edit','编辑消息']);options.push(['recallAsk','trash','撤回消息'])}
  if(m.author===me||me==='我')options.push(['deleteAsk','trash','删除消息（所有设备同步）']);
  sheet('消息操作','<div class="emotion">'+emoji.map(e=>'<button data-do="reaction" '+attrs+' data-emoji="'+e+'" aria-pressed="'+(m.reactions[e]?.includes(me)||false)+'">'+e+'</button>').join('')+'</div><div class="menuGrid">'+options.map(([action,g,label])=>bt(action,g,label,attrs)).join('')+'</div>')
}
function ask(title,instruction,action,attrs=''){sheet(title,'<p class="help">'+E(instruction)+'</p><div class="actions">'+bt('close','x','取消')+bt(action,'check','确认',attrs)+'</div>')}
function findFile(id){return allMessages().flatMap(m=>m.attachments).find(f=>f.id===id)}
function displayFile(id){
const f=findFile(id);if(!f)return toast('附件已移除');const href=fileHref(f);
if(guessType(f)==='image')return openLightbox(f,href);
sheet(f.name,media(f),{wide:true})
}
/* 图片查看：屏幕正中打开，双指捏合 / 双击 / 滚轮放大，放大后可拖动，点空白或 ✕ 关闭。 */
function openLightbox(f,href){
document.querySelector('.lightboxOverlay')?.remove();
const ov=document.createElement('div');ov.className='lightboxOverlay';ov.setAttribute('role','dialog');ov.setAttribute('aria-label','查看图片 '+f.name);
ov.innerHTML='<div class="lightboxBar"><span>'+E(f.name)+'</span><span class="lightboxBtns">'
+'<button type="button" data-lb="out" aria-label="缩小">−</button>'
+'<button type="button" data-lb="in" aria-label="放大">＋</button>'
+'<a href="'+E(href)+'?download" download="'+E(f.name)+'" aria-label="下载原图">'+icon('download',18)+'</a>'
+'<button type="button" data-lb="close" aria-label="关闭">'+icon('x',18)+'</button></span></div>'
+'<img class="lightboxImg" src="'+E(href)+'" alt="'+E(f.name)+'" draggable="false">'
+'<div class="lightboxHint">双指捏合或双击放大 · 放大后拖动查看 · 点空白关闭</div>';
document.body.append(ov);
const img=ov.querySelector('.lightboxImg');
let scale=1,tx=0,ty=0;const pointers=new Map();let pinchDist=0,pinchScale=1,lastTap=0,moved=false;
const apply=()=>{img.style.transform='translate('+tx+'px,'+ty+'px) scale('+scale+')'};
const setScale=(s,cx=0,cy=0)=>{const next=Math.min(6,Math.max(1,s));if(next===1){tx=0;ty=0}else{tx=cx-(cx-tx)*(next/scale);ty=cy-(cy-ty)*(next/scale)}scale=next;apply()};
const close=()=>{ov.remove();document.removeEventListener('keydown',onKey)};
const onKey=e=>{if(e.key==='Escape')close()};
document.addEventListener('keydown',onKey);
ov.addEventListener('click',e=>{
const act=e.target.closest('[data-lb]')?.dataset.lb;
if(act==='close')return close();
if(act==='in')return setScale(scale*1.4);
if(act==='out')return setScale(scale/1.4);
if(e.target===ov&&!moved)close();
});
ov.addEventListener('wheel',e=>{e.preventDefault();setScale(scale*(e.deltaY<0?1.15:1/1.15),e.clientX-innerWidth/2,e.clientY-innerHeight/2)},{passive:false});
img.addEventListener('pointerdown',e=>{img.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);moved=false;
if(pointers.size===2){const p=[...pointers.values()];pinchDist=Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]);pinchScale=scale}});
img.addEventListener('pointermove',e=>{
if(!pointers.has(e.pointerId))return;const prev=pointers.get(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);
if(pointers.size===2){const p=[...pointers.values()],d=Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]);
if(pinchDist>0)setScale(pinchScale*d/pinchDist,(p[0][0]+p[1][0])/2-innerWidth/2,(p[0][1]+p[1][1])/2-innerHeight/2);moved=true;return}
if(scale>1){tx+=e.clientX-prev[0];ty+=e.clientY-prev[1];if(Math.abs(e.clientX-prev[0])+Math.abs(e.clientY-prev[1])>2)moved=true;apply()}
});
const release=e=>{pointers.delete(e.pointerId);
if(pointers.size===0&&!moved){const now=Date.now();
if(now-lastTap<320){setScale(scale>1?1:2.5,e.clientX-innerWidth/2,e.clientY-innerHeight/2);lastTap=0}else lastTap=now}};
img.addEventListener('pointerup',release);img.addEventListener('pointercancel',release);
}
function filesPanel(){
  const rows=allMessages().filter(withinRetention).slice().reverse().flatMap(m=>m.attachments.map(f=>({m,f})));
  sheet('全部文件',rows.map(({m,f})=>{const img=guessType(f)==='image';return '<button class="fileRow" data-do="media" data-file="'+E(f.id)+'"><span class="fileicon'+(img?' filethumb':'')+'">'+(img?icon('image')+'<img loading="lazy" decoding="async" src="'+E(fileHref(f))+'" alt="'+E(f.name)+'" onerror="this.remove()">':icon('file'))+'</span><span><b>'+E(f.name)+'</b><small>'+E(m.author)+' · '+E(labelRoom(other(m)))+' · '+previewTime(m.time)+'</small></span></button>'}).join('')||'<p class="empty">发送附件后会显示在这里。</p>')
}
function searchPanel(){workspaceTools.searchPanel()}
function statsPanel(){
  const ms=allMessages(),today=ms.filter(m=>dateKey(m.time)===dateKey(Date.now())).length,done=tasks.filter(t=>t.status==='已完成').length,overdue=tasks.filter(t=>t.due&&dateKey(Date.now())>t.due&&t.status!=='已完成').length;
  sheet('工作室统计','<div class="statgrid">'+[[ms.length,'可见消息'],[today,'今日消息'],[done+'/'+tasks.length,'任务完成'],[overdue,'任务逾期']].map(([n,label])=>'<div><b>'+n+'</b>'+label+'</div>').join('')+'</div><div class="help">'+people.map(p=>'<div class="result"><b>'+E(p.name)+'</b><small>'+ms.filter(m=>m.author===p.name).length+' 条可见发言'+(p.joined?' · 首次出现 '+dateLabel(p.joined):'')+'</small></div>').join('')+'</div>')
}


const taskStatuses=['待办','进行中','已完成'];
let taskLayout='list',taskFilter='全部',taskQuery='';
function tasksPanel(){
  sheet('协作任务','<div class="actions">'+bt('taskNew','plus','新建任务')+bt('layout','board',taskLayout==='list'?'看板视图':'列表视图')+'</div><div class="hrow">'+['全部',...taskStatuses].map(s=>'<button class="chip '+(taskFilter===s?'active':'')+'" data-do="taskFilter" data-name="'+s+'">'+s+'</button>').join('')+'</div><p class="help" id="taskProgress"></p><label class="field">搜索任务<input id="taskQuery" value="'+E(taskQuery)+'" placeholder="搜索标题、描述或成员"></label><div id="taskRows"></div>',{wide:true});
  $('taskQuery').oninput=()=>{taskQuery=$('taskQuery').value;drawTasks()};drawTasks();
}
function drawTasks(){
  const done=tasks.filter(t=>t.status==='已完成').length,q=taskQuery.trim().toLowerCase();
  $('taskProgress').textContent='已完成 '+done+' / '+tasks.length+' 项 · 完成率 '+(tasks.length?Math.round(done/tasks.length*100):0)+'%';
  const visible=tasks.filter(t=>(taskFilter==='全部'||taskFilter===t.status)&&[t.title,t.description,t.assignee].some(s=>s.toLowerCase().includes(q)));
  const item=t=>'<button class="result" data-do="task" data-id="'+E(t.id)+'"><b>'+E(t.title)+'</b><small>'+E(t.assignee)+' · '+E(t.status)+' · '+E(t.priority)+'优先级'+(t.due?' · '+t.due:'')+(t.due&&t.due<dateKey(Date.now())&&t.status!=='已完成'?' <span class="danger">已逾期</span>':'')+'</small></button>';
  $('taskRows').innerHTML=(taskLayout==='list'?visible.map(item).join(''):'<div class="boardgrid">'+taskStatuses.filter(s=>taskFilter==='全部'||taskFilter===s).map(s=>'<section class="boardcol"><h3>'+s+'</h3>'+visible.filter(t=>t.status===s).map(item).join('')+'</section>').join('')+'</div>')||'<p class="empty">没有匹配的任务。</p>';
}
function taskEditor(task=null,initial=''){
  const title=task?.title||initial.slice(0,90);
  sheet(task?'任务详情':'新建任务','<form class="form" id="taskForm">'+field('标题','title','text',title,'required maxlength="140"')+'<label class="field">描述<textarea name="description" maxlength="3000">'+E(task?.description||initial)+'</textarea></label><div class="hrow">'+select('指派成员','assignee',people.map(p=>p.name),task?.assignee||me)+select('状态','status',taskStatuses,task?.status||'待办')+select('优先级','priority',['高','中','低'],task?.priority||'中')+'</div>'+field('截止日期','due','date',task?.due||'')+'<div class="hrow">'+[['today','今天'],['tomorrow','明天'],['friday','本周五']].map(([n,l])=>'<button class="chip" type="button" data-do="due" data-name="'+n+'">'+l+'</button>').join('')+'</div>'+errorBox+'<button class="primary" type="submit">'+(task?'保存任务':'创建任务')+'</button></form>'+(task?'<div class="help"><h3>评论</h3>'+task.comments.map(c=>'<div class="result"><small>'+E(c.author)+' · '+previewTime(c.time)+'</small>'+E(c.text)+'</div>').join('')+'</div><form class="form" id="commentForm">'+field('添加评论','text','text','','required maxlength="2000"')+errorBox+'<button class="primary" type="submit">发表评论</button></form>':''));
  formAction('taskForm',async v=>{const t=await api(task?'tasks/'+task.id:'tasks',v,task?'PATCH':'POST');replaceTask(t);await poll();tasksPanel();toast(task?'任务已保存':'任务已创建')});
  if(task)formAction('commentForm',async v=>{const t=await api('tasks/'+task.id+'/comment',v);replaceTask(t);taskEditor(t);toast('评论已发布')});
}
function replaceTask(t){const i=tasks.findIndex(x=>x.id===t.id);if(i<0)tasks.push(t);else tasks[i]=t;renderSide()}
function setDue(type){const now=Date.now(),day=new Date(dateKey(now)+'T00:00:00Z').getUTCDay(),days=type==='today'?0:type==='tomorrow'?1:(5-day+7)%7;$('taskForm').elements.due.value=dateKey(now+days*86400000)}
async function adminPanel(){
  sheet('管理员后台','<p class="help">加载设备列表…</p>');
  let d;try{d=await api('admin/devices')}catch(e){sheet('管理员后台','<p class="notice">'+E(e.message)+'</p>');return}
  const opts=[[null,'跟随默认'],[1,'最近 1 天'],[2,'最近 2 天'],[7,'最近 7 天'],[30,'最近 30 天'],[0,'不限']];
  const rows=d.devices.map(v=>'<div class="result"><b>'+E(v.deviceId)+(v.current?'（本机）':'')+'</b><small>'+E(v.ua||'未知设备')+'</small><small>IP '+E(v.ip||'-')+' · 首次 '+previewTime(v.firstSeen)+' · 最近活跃 '+previewTime(v.lastSeen)+'</small><label class="settingsRow">聊天记录显示时长<select data-device-policy="'+E(v.deviceId)+'">'+opts.map(([val,n])=>'<option value="'+(val===null?'':val)+'" '+((v.days??null)===val?'selected':'')+'>'+n+'</option>').join('')+'</select></label></div>').join('');
  sheet('管理员后台','<p class="help">这里是以「我」身份登录过的每台设备。给设备设显示时长后，服务器只给它下发这段时间内的记录，改本机设置也看不到更早的；「不限」为全部可见，「跟随默认」走原来的电脑端隔离规则。</p>'+(rows||'<p class="empty">还没有设备记录，设备登录后会出现在这里。</p>'),{wide:true});
  for(const sel of document.querySelectorAll('[data-device-policy]'))sel.addEventListener('change',async()=>{try{await api('admin/device-policy',{deviceId:sel.dataset.devicePolicy,days:sel.value===''?null:Number(sel.value)});toast('已保存，该设备刷新后生效')}catch(e){toast(e.message)}});
}
function settingsPanel(){
  const opt=(label,k,values)=>'<label class="settingsRow">'+label+'<select data-setting="'+k+'">'+values.map(([v,n])=>'<option value="'+v+'" '+(settings[k]===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label>';
  const toggle=(label,k)=>'<label class="settingsRow">'+label+'<input type="checkbox" data-setting="'+k+'" '+(settings[k]?'checked':'')+'></label>';
  sheet('设置',(me==='我'?'<label class="settingsRow">电脑端消息隔离<input type="checkbox" id="desktopIsolated" '+(settings.desktopIsolated!==false?'checked':'')+'></label><label class="settingsRow">电脑端保留天数<select id="desktopRetentionDays">'+[[1,'最近 1 天'],[2,'最近 2 天'],[7,'最近 7 天'],[0,'不限']].map(([v,n])=>'<option value="'+v+'" '+((settings.desktopRetentionDays??1)===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label><p class="help">在手机上设置、服务器执行：开启后电脑端登录只看电脑端自己发的消息（和回复它的消息），不看手机/其他设备的记录；共享聊天室所有设备都能看，专门传文件。关掉则电脑端恢复同步全部。</p>':'')+opt('聊天背景','background',[['green','薄荷绿'],['sand','暖纸'],['sea','深海'],['rose','粉色']])+opt('字号','size',[['small','小'],['normal','标准'],['large','大']])+opt('主题色','accent',[['green','森林绿'],['blue','蓝色'],['violet','紫色']])+toggle('直角气泡','square')+toggle('紧凑模式','compact')+'<label class="settingsRow">深色模式<input type="checkbox" data-setting="theme" '+(settings.theme==='dark'?'checked':'')+'></label>'+toggle('@ 与关键词提示音','sound')+toggle('所有新消息提示音','soundAll')+opt('提示音风格','soundStyle',[['chime','清脆双音'],['classic','经典单音'],['soft','柔和三音'],['bell','铃声']])+'<div class="settingsRow">试听提示音<button type="button" class="soft" data-do="soundPreview">播放</button></div>'+toggle('桌面通知','desktop')+toggle('手机推送通知','push')+'<label class="settingsRow">提醒关键词<input data-setting="keywords" value="'+E(settings.keywords||'')+'" placeholder="用逗号分隔"></label><p class="help">手机推送：聊天室有新消息时推送到你的手机；需先在工作台「设置 → 高级设置」里点「启用本设备推送」。注意：页面打开时的提示音可用上面的风格更换；聊天室关着时手机推送的声音由手机系统决定，网页改不了，只能在手机的通知设置里给这个应用换（系统提供入口时）。</p><label class="settingsRow">本机记录显示<select id="retentionDays" '+(deviceRetention>0?'disabled':'')+'>'+[[0,'全部显示'],[1,'最近 1 天'],[2,'最近 2 天'],[7,'最近 7 天'],[30,'最近 30 天']].map(([v,n])=>'<option value="'+v+'" '+(retentionDays===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label><p class="help">'+(deviceRetention>0?'这台设备由服务器强制只保留最近 '+deviceRetention+' 天记录，下面的本机设置不生效；其他设备不受影响。':'只影响这台设备：超过天数的记录在本机隐藏不显示，服务器和其他设备照常保留。')+'点消息里的「删除消息」则是从服务器永久删除，所有设备同步消失。</p>'+'<div class="actions">'+(me==='我'?bt('adminPanel','gear','管理员后台'):'')+bt('export','download','导出聊天记录')+bt('clear','trash','清理当前会话')+bt('switch','logout','切换身份')+'</div>');
  for(const control of sheetBody.querySelectorAll('[data-setting]'))control.addEventListener('change',async()=>{
    const k=control.dataset.setting;
    if(k==='desktop'&&control.checked){try{if(!('Notification'in window)||await Notification.requestPermission()!=='granted'){control.checked=false;toast('浏览器未授予通知权限')}}catch{control.checked=false}}
    settings[k]=k==='theme'?(control.checked?'dark':'light'):control.type==='checkbox'?control.checked:control.value;store.set('settings',settings);applySettings();api('settings',{settings}).catch(()=>{})
  });
  const savePolicy=()=>{settings.desktopIsolated=$('desktopIsolated')?.checked;settings.desktopRetentionDays=Number($('desktopRetentionDays')?.value??1);store.set('settings',settings);api('settings',{settings}).then(()=>toast('电脑端权限已保存')).catch(()=>toast('保存失败'))};$('desktopIsolated')?.addEventListener('change',savePolicy);$('desktopRetentionDays')?.addEventListener('change',savePolicy);$('retentionDays').addEventListener('change',e=>{retentionDays=Number(e.target.value)||0;store.set('retentionDays',retentionDays);streamSignature='';renderList(true);renderSide(true);renderStream(true);toast(retentionDays?'本机仅显示最近 '+retentionDays+' 天记录':'本机显示全部记录')});
}
function exportPanel(){sheet('导出聊天记录','<p class="help">可以导出当前会话，或下载当前身份可见的群聊和私聊。JSON 包含任务与置顶记录。</p><div class="actions">'+bt('wsExport','download','当前会话 Markdown')+[['txt','全部纯文本'],['html','全部网页'],['json','完整备份']].map(([k,l])=>bt('download','download',l,'data-name="'+k+'"')).join('')+'</div>')}
async function download(type){const d=await api('export'),rows=d.messages.map(m=>({label:dateKey(m.time)+' '+clock(m.time)+' '+labelRoom(other(m))+' · '+m.author,text:preview(m)}));
  const text=type==='json'?JSON.stringify(d,null,2):type==='html'?'<!doctype html><meta charset="utf-8"><title>Muse Chat</title><h1>Muse Chat</h1>'+rows.map(r=>'<article><h3>'+E(r.label)+'</h3><p>'+E(r.text)+'</p></article>').join(''):rows.map(r=>r.label+'\n'+r.text).join('\n\n');
  const url=URL.createObjectURL(new Blob([text],{type:type==='html'?'text/html;charset=utf-8':type==='json'?'application/json':'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='MuseChat-'+dateKey(Date.now())+'.'+type;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('已生成导出文件')
}
function clearPanel(){sheet('清理当前会话','<p class="help">'+E(labelRoom(room))+' 的删除内容会对会话参与者消失。这些记录无法恢复。</p><div class="actions">'+[['1h','最近 1 小时'],['1d','最近 1 天'],['all','全部消息']].map(([k,l])=>bt('confirmClear','trash',l,'data-name="'+k+'"')).join('')+'</div>')}
function gsessionsPanel(){
  if(room)return toast('私聊没有群会话');
  const viewing=viewSid??gsessions.current;
  const rows=[...gsessions.list].reverse().map(s=>'<div class="result"><b>'+E(s.title)+(s.kind==='codex'?' · 成员群（你+Muse·主+Codex）':s.id===gsessions.current?' · 当前话题':'')+'</b><small>'+previewTime(s.started)+' 开始 · '+s.count+' 条消息</small><div class="actions">'+(s.id!==viewing?bt('gview','chat',s.kind==='codex'?'进入':'查看','data-id="'+s.id+'"'):'')+(me==='我'&&s.kind!=='codex'?bt('wsRename','edit','重命名','data-id="'+s.id+'"')+bt('gdelAsk','trash','删除','data-id="'+s.id+'"'):'')+'</div></div>').join('');
  sheet('群会话','<p class="help">开启新话题会封存旧消息。封存的话题仍然可以查看和导出。</p>'+(me==='我'?'<div class="actions">'+bt('gstartAsk','plus','开启新会话')+'</div>':'<p class="notice">只有「我」可以管理群会话。</p>')+(rows||'<p class="empty">暂无会话</p>'))
}
function emojisPanel(){sheet('添加表情','<div class="emotion">'+emoji.map(e=>'<button data-do="insertEmoji" data-emoji="'+e+'">'+e+'</button>').join('')+'</div>')}
let bubbleTimer,holdStart,ignoreBubbleUntil=0,tapMessage,tapAt=0,singleTapTimer;
document.addEventListener('pointerdown',e=>{const bubble=e.target.closest('.bubble[data-id]');if(e.pointerType!=='touch'||!bubble||e.target.closest('button,a,video,audio'))return;holdStart=[e.clientX,e.clientY];bubbleTimer=setTimeout(()=>{ignoreBubbleUntil=Date.now()+650;reactionPanel(messageById(bubble.dataset.id))},550)});
document.addEventListener('pointermove',e=>{if(holdStart&&Math.hypot(e.clientX-holdStart[0],e.clientY-holdStart[1])>9)clearTimeout(bubbleTimer)},{passive:true});
for(const ev of ['pointerup','pointercancel'])document.addEventListener(ev,()=>{clearTimeout(bubbleTimer);holdStart=null});
document.addEventListener('contextmenu',e=>{if(String(getSelection()||'').trim())return;const b=e.target.closest('.bubble[data-id]');if(b&&!e.target.closest('button,a,video,audio')){e.preventDefault();clearTimeout(singleTapTimer);reactionPanel(messageById(b.dataset.id))}});
document.addEventListener('keydown',e=>{if(e.key==='/'&&!dialog.open&&!e.target.closest('input,textarea,select')){e.preventDefault();showList();$('chatFilter').focus()}
  if(['Enter',' '].includes(e.key)&&e.target.matches('.bubble[data-id]')){e.preventDefault();reactionPanel(messageById(e.target.dataset.id))}
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-do]');if(!b)return;const {do:action,name,id,file,emoji:em}=b.dataset;
  try{
    switch(action){
      case 'close':closeSheet();break;
      case 'back':showList();break;
      case 'room':openRoom(name);break;
      case 'gtopic':closeSheet();switchTopic(Number(id));break;
      case 'tab':filter=name;renderList();break;
      case 'contacts':contacts();break;
      case 'details':detailsPanel();break;
      case 'profile':profile(name);break;
      case 'author':if(!room&&name!==me)insertMention(name);else profile(name);break;
      case 'mention':closeSheet();insertMention(name);break;
      case 'tag':if(room)return toast('群聊支持 @ 提及成员');forceMention=true;$('draft').focus();renderSuggestions();break;
      case 'locate':locate(id);break;
      case 'older':showCount+=70;renderStream(false,undefined,true);break;
      case 'attach':$('fileInput').click();break;
      case 'removeFile':draftState().files.splice(Number(id),1);renderComposer();break;
      case 'cancelContext':cancelContext();break;
      case 'emojis':emojisPanel();break;
      case 'insertEmoji':closeSheet();insertText(em);break;
      case 'message':
        if(e.target.closest('a,video,audio,button')||Date.now()<ignoreBubbleUntil)return;
        clearTimeout(singleTapTimer);
        if(tapMessage===id&&Date.now()-tapAt<310){tapMessage=null;await mutateMessage(id,{emoji:'👍'},'/react')}
        else {tapMessage=id;tapAt=Date.now();singleTapTimer=setTimeout(()=>reactionPanel(messageById(id)),320)}
        break;
      case 'reaction':await mutateMessage(id,{emoji:em},'/react');closeSheet();break;
      case 'reply':case 'edit':closeSheet();actionContext(messageById(id),action==='edit');break;
      case 'copy':{const m=messageById(id);closeSheet();toast(m&&(await copyText(m.poll?.question||m.text))?'已复制':'复制失败');break}
      case 'selectText':{const m=messageById(id);if(m)sheet('选择文字','<p class="help">长按下面的文字，拖动选区选你要的部分，再点系统菜单的「拷贝」。</p><div class="selectableText">'+E(m.poll?.question||m.text)+'</div>');break}
      case 'copyMsg':{const m=messageById(id);toast(m&&(await copyText(m.text))?'已复制':'复制失败');break}
      case 'gsessions':gsessionsPanel();break;
      case 'gstartAsk':ask('开启新话题','群聊将默认进入新话题。旧话题仍可在话题列表中打开、继续发送消息或管理。','gstart');break;
      case 'gstart':{
        const current=epoch;
        chatTools.rememberPosition();
        const result=await api('gsession/start',{});
        if(current!==epoch)break;
        gsessions=result;switchTopic(result.current,{initial:true});toast('新会话已开启');break;
      }
      case 'gview':closeSheet();switchTopic(Number(id));break;
      case 'gcurrent':switchTopic(gsessions.current);break;
      case 'gdelAsk':{const s=gsessions.list.find(x=>x.id===Number(id));ask('删除会话','将永久删除会话「'+(s?s.title:'')+'」的全部消息，不可恢复。','gdel','data-id="'+id+'"');break}
      case 'gdel':{
        const current=epoch,topicId=Number(id),viewing=viewSid??gsessions.current;
        chatTools.rememberPosition();
        const d=await api('gsession/delete',{id:topicId});
        if(current!==epoch)break;
        gsessions=d.gsessions;switchTopic(viewing===topicId?gsessions.current:viewing,{initial:true});
        await poll();closeSheet();toast('已删除 '+d.removed+' 条消息');break;
      }
      case 'recallAsk':ask('撤回消息','这条消息将显示为「消息已撤回」。','recall','data-id="'+id+'"');break;
      case 'recall':await mutateMessage(id,{},'/recall');closeSheet();break;
      case 'deleteAsk':ask('删除消息','将从服务器永久删除这条消息，所有设备同步消失，不可恢复。','deleteNow','data-id="'+id+'"');break;
      case 'deleteNow':await api('messages/'+id+'/delete',{});messages.delete(Number(id));streamSignature='';renderHead();renderList(true);renderSide(true);renderStream();closeSheet();toast('已删除，所有设备同步');break;
      case 'pin':pins=await api('pin',{id:(pins[room?channel(room):'group:'+(viewSid??gsessions.current)]??pins[channel(room)])===Number(id)?null:Number(id),dmTo:room,sid:room?undefined:viewSid??gsessions.current});renderHead();closeSheet();break;
      case 'media':displayFile(file);break;
case 'answerMode':settings.answerMode=answerMode()==='chart'?'text':'chart';store.set('settings',settings);api('settings',{settings}).catch(()=>{});updateAnswerModeBtn();toast(settings.answerMode==='chart'?'AI 回答模式：图表':'AI 回答模式：文字');break;
case 'soundPreview':playAlertSound();break;
      case 'files':filesPanel();break;
      case 'search':searchPanel();break;
      case 'stats':statsPanel();break;
      case 'tasks':tasksPanel();break;
      case 'task':taskEditor(tasks.find(t=>t.id===id));break;
      case 'taskNew':taskEditor();break;
      case 'convert':{const m=messageById(id);if(m)taskEditor(null,m.poll?.question||m.text||preview(m));break}
      case 'layout':taskLayout=taskLayout==='list'?'board':'list';tasksPanel();break;
      case 'taskFilter':taskFilter=name;tasksPanel();break;
      case 'due':setDue(name);break;
      case 'settings':settingsPanel();break;
      case 'adminPanel':await adminPanel();break;
      case 'delConvAsk':ask('删除会话','将删除你与「'+name+'」的私聊会话：全部消息从服务器永久删除（所有设备同步消失），不可恢复；没有聊天记录也会从列表移除，对方再发消息时会自动回来。','delConv','data-name="'+E(name)+'"');break;
      case 'delConv':{const d=await api('conversation/delete',{dmTo:name});if(Array.isArray(d.hiddenConvs))hiddenConvs=d.hiddenConvs;else if(!hiddenConvs.includes(name))hiddenConvs.push(name);closeSheet();if(room===name)openRoom('',{inbox:mobileViewport.matches});await poll();renderList(true);toast(d.removed?'已删除会话，共 '+d.removed+' 条消息':'已删除会话');break}
      case 'export':exportPanel();break;
      case 'download':await download(name);break;
      case 'clear':clearPanel();break;
      case 'confirmClear':ask('确认清理','将永久删除「'+labelRoom(room)+'」在所选时间内的消息。','clearNow','data-name="'+name+'"');break;
      case 'clearNow':{const d=await api('clear',{range:name,dmTo:room,sid:room?undefined:viewSid??gsessions.current,confirm:true});await poll();closeSheet();toast('已清理 '+d.removed+' 条消息');break}
      case 'switch':showJoin('',true);break;
      case 'pickIdentity':$('joinForm').elements.name.value=name;if(demo||Object.hasOwn(store.get('identities',{}),name))$('joinForm').requestSubmit();else $('joinForm').elements.code.focus();break;
      case 'swapColor':store.set('avatar:'+me,(store.get('avatar:'+me,0)+1)%6);renderHead();renderSide(true);$('stream').replaceChildren();renderStream(true);profile(me);break;
      default:if(action.startsWith('ws'))await workspaceTools.handle(action,b);
    }
  }catch(ex){toast(ex.message||'操作失败')}
});
