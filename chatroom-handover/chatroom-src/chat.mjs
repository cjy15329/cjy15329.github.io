import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID, randomBytes, createHash, timingSafeEqual} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {execFile} from 'node:child_process';
import {createRoom,defaults} from './seed.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)), pub=path.join(root,'public');
// 由工作台以工厂方式创建：options = { dataDir, roomCode, memberKeys, basePath, cookieSecure }
export function createChatRoom(options = {}) {
const basePath=options.basePath||'', roomCode=options.roomCode||'', cookieSecure=!!options.cookieSecure;
const demo=!roomCode;
const data=path.resolve(options.dataDir||path.join(root,'.room-data')), disk=path.join(data,'state.json');
fs.mkdirSync(path.join(data,'files'),{recursive:true});
const db=fs.existsSync(disk)?JSON.parse(fs.readFileSync(disk,'utf8')):createRoom(demo,basePath);
const garbage=new Set(),presence=new Map(),attempts=new Map(),keys=options.memberKeys||{},apiTokens=options.apiTokens||{};
const own=(o,k)=>Object.hasOwn(o,k), hash=v=>createHash('sha256').update(v).digest('hex');
const safeEqual=(a,b)=>timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)));
const day=t=> new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
const roomKey=(me,to)=>to?'dm:'+JSON.stringify([me,to].sort()):'group';
// 按设备强制保留天数（2026-12-11 用户要求）：匹配的设备由服务器只下发最近 N 天记录，滚动保留、超期在该设备上直接不存在，改本机设置也看不到；其他设备不受影响，可在设置里自设显示天数。
const deviceRetentionRules=[{days:2,test:ua=>/Windows/.test(ua)&&/Edg\//.test(ua)}]; // 用户的 Edge 电脑
const deviceRetentionDays=req=>{const ua=String(req.headers['user-agent']||'');const r=deviceRetentionRules.find(r=>r.test(ua));return r?r.days:0};
// 管理员后台设备策略（2026-12-19）：db.devicePolicies[deviceId]={days,ua,ip,firstSeen,lastSeen}，days 0=不限；仅记录以「我」登录的设备。
if(!db.devicePolicies)db.devicePolicies={};
// 删除会话隐藏（2026-12-19）：db.hiddenConvs[me]=[对方名...]，删私聊（含空会话）后列表不再显示；任一方发新私聊消息自动取消隐藏。
if(!db.hiddenConvs)db.hiddenConvs={};
const hiddenFor=me=>Array.isArray(db.hiddenConvs[me])?db.hiddenConvs[me]:[];
let deviceSaveAt=0;
function recordDevice(req,me,deviceId){
  if(me!=='我'||!deviceId)return;
  const now=Date.now(),ua=String(req.headers['user-agent']||'').slice(0,300),ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim().slice(0,64);
  const old=db.devicePolicies[deviceId];
  if(!old){db.devicePolicies[deviceId]={days:null,ua,ip,firstSeen:now,lastSeen:now};save();deviceSaveAt=now;return}
  old.ua=ua;old.ip=ip;old.lastSeen=now;
  if(now-deviceSaveAt>60000){save();deviceSaveAt=now}
}
function fail(status,message){throw Object.assign(Error(message),{status})}
function save(){const tmp=disk+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db),{mode:0o600});fs.renameSync(tmp,disk);for(const id of garbage){try{fs.rmSync(path.join(data,'files',id),{force:true});garbage.delete(id)}catch{}}}
function discardUnused(ids){
  const attached=new Set(db.messages.flatMap(m=>m.attachments.map(a=>a.id)));
  for(const id of new Set(ids))if(!attached.has(id)&&own(db.uploads,id)){delete db.uploads[id];garbage.add(id)}
}
function tick(kind,id){db.events.push({v:++db.revision,kind,id});if(db.events.length>3500)db.events.splice(0,1000)}
// 语音自动转文字：新语音消息入队，后台串行调用本机 whisper 转写，结果写回附件 transcript 并推送更新；转写脚本不存在时静默跳过。
const asrPy='/opt/workbench-v2/tools/asr-venv/bin/python', asrScript='/opt/workbench-v2/tools/transcribe.py';
const asrPending=new Set(); const asrQueue=[]; let asrBusy=false;
function queueTranscription(m){
  for(const a of m.attachments||[]){
    if(a.transcript)continue;
    const key=m.id+':'+a.id;
    if(asrPending.has(key))continue;
    const f=db.uploads[a.id];
    const isAudio=((f?.type||a.type||'').startsWith('audio/'))||/\.(m4a|mp3|wav|webm|ogg|aac|amr|mp4)$/i.test(a.name||'');
    if(!isAudio)continue;
    asrPending.add(key); asrQueue.push({mid:m.id,aid:a.id,key});
  }
  runAsrQueue();
}
function runAsrQueue(){
  if(asrBusy)return;
  const job=asrQueue.shift();
  if(!job)return;
  if(!fs.existsSync(asrScript)||!fs.existsSync(asrPy)){asrPending.delete(job.key);runAsrQueue();return}
  asrBusy=true;
  execFile(asrPy,[asrScript,path.join(data,'files',job.aid)],{timeout:240000,maxBuffer:1048576,env:{...process.env,HF_ENDPOINT:'https://hf-mirror.com'}},(error,stdout)=>{
    asrBusy=false; asrPending.delete(job.key);
    try{
      const text=!error?String(stdout||'').trim():'';
      const m=db.messages.find(x=>x.id===job.mid), a=m?.attachments.find(x=>x.id===job.aid);
      if(m&&a){a.transcript=text?text.slice(0,1200):'（语音太短没听清，请再说一遍）';m.version++;tick('message',m.id);save()}
    }catch{}
    runAsrQueue();
  });
}
// 启动 30 秒后给最近没转写的语音补一轮（上限 20 条，串行慢慢来）。
setTimeout(()=>{let n=0;for(const m of [...db.messages].reverse()){if(n>=20)break;if((m.attachments||[]).some(a=>!a.transcript&&(((db.uploads[a.id]?.type||a.type||'').startsWith('audio/'))||/\.(m4a|mp3|wav|webm|ogg|aac|amr|mp4)$/i.test(a.name||'')))){queueTranscription(m);n++}}},30000);
function person(name){return db.people.find(p=>p.name===name)}
// Codex 群：工作台聊天室内的独立群聊，成员写死三人；服务器按身份过滤，Codex 看不到主群聊，副进不了 Codex 群。
const CODEX_GROUP_MEMBERS=['我','Muse·主','Codex'];
function ginit(){if(!db.gsessions)db.gsessions={seq:1,current:1,list:[{id:1,title:'会话 1',by:'',started:db.messages[0]?.time||Date.now()}]};const g=db.gsessions;if(!g.list.some(s=>s.kind==='codex')){const id=++g.seq;g.list.push({id,title:'Codex 群',by:'我',started:Date.now(),kind:'codex',members:[...CODEX_GROUP_MEMBERS]})}if(!g.list.some(s=>s.kind==='shared')){const id=++g.seq;g.list.push({id,title:'共享聊天室',by:'我',started:Date.now(),kind:'shared'})}return g}
function codexSid(){return ginit().list.find(s=>s.kind==='codex')?.id}
function groupAllowed(sid,me){const s=ginit().list.find(x=>x.id===(sid||1));if(!s)return false;if(s.kind==='shared')return true;if(Array.isArray(s.members))return s.members.includes(me);return me!=='Codex'}
function sharedSid(){return ginit().list.find(s=>s.kind==='shared')?.id}
function deviceKindOf(req){const ua=String(req.headers['user-agent']||'');return /iPhone|iPad|Android|Mobile/i.test(ua)?'mobile':'desktop'}
function desktopPolicy(){const s=db.settings?.['我']||{};return {isolated:s.desktopIsolated!==false,retentionDays:Number(s.desktopRetentionDays??1)||0}}
function allowed(m,me){if(!m)return false;if(m.dmTo)return m.author===me||m.dmTo===me;return groupAllowed(m.sid||1,me)}
function group(me,to){if(to&&(!person(to)||to===me))fail(400,'请选择有效的私聊成员');if(me==='Codex'&&to&&!CODEX_GROUP_MEMBERS.includes(to))fail(403,'只能私聊本群成员');return roomKey(me,to)}
function participants(me){const list=me==='Codex'?db.people.filter(p=>CODEX_GROUP_MEMBERS.includes(p.name)):db.people;return list.map(p=>{const live=presence.get(p.name)||{};return {...p,online:!!live.last&&Date.now()-live.last<35000,last:live.last||p.last||0,typing:(live.until>Date.now()&&(live.to===''||live.to===me))?live.to:null}})}
function gPayload(me){const g=ginit();const list=g.list.filter(s=>groupAllowed(s.id,me));return {current:me==='Codex'?codexSid():g.current,list:list.map(s=>({...s,count:db.messages.filter(m=>!m.dmTo&&(m.sid||1)===s.id).length}))}}
function visibleTasks(me){return me==='Codex'?db.tasks.filter(t=>t.assignee==='Codex'):db.tasks}
function message(author,text,extra={}){const m={id:++db.seq,author,text,dmTo:'',time:Date.now(),version:1,reads:[],reactions:{},attachments:[],...extra};if(!m.dmTo)m.sid=extra.sid??ginit().current;if(m.dmTo){for(const [who,other] of [[m.author,m.dmTo],[m.dmTo,m.author]])if(Array.isArray(db.hiddenConvs[who]))db.hiddenConvs[who]=db.hiddenConvs[who].filter(n=>n!==other)}db.messages.push(m);if(db.messages.length>2000){const old=db.messages.shift();discardUnused(old.attachments.map(a=>a.id));unpin(old.id);tick('reset',0)}tick('message',m.id);if(options.onChatNotify&&!m.system&&m.author!=='我'&&(!m.dmTo||m.dmTo==='我')&&db.settings?.['我']?.push===true){try{options.onChatNotify(m)}catch{}}return m}
function unpin(id){for(const [k,v] of Object.entries(db.pins))if(v===id){delete db.pins[k];tick('pin',0)}}
function scopedPins(me){return Object.fromEntries(Object.entries(db.pins).filter(([,id])=>allowed(db.messages.find(m=>m.id===id),me)))}
function reminders(){const now=new Date(),today=day(now),hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'}).format(now));let changed=false;
  for(const t of db.tasks){if(t.status==='已完成'||t.due!==today||db.reminders[t.id]===today)continue;db.reminders[t.id]=today;message('工作室','@'+t.assignee+' 任务「'+t.title+'」今天到期。',{system:true});changed=true}
  if(hour>=21&&db.reminders.summary!==today){db.reminders.summary=today;const n=db.messages.filter(m=>!m.system&&!m.dmTo&&day(m.time)===today).length,done=db.tasks.filter(t=>t.completed&&day(t.completed)===today).length;message('工作室','今日小结 · 群聊 '+n+' 条消息，完成 '+done+' 项任务。',{system:true});changed=true}
  if(changed)save();
}
function textValue(v,max=12000){if(typeof v!=='string'||v.length>max)fail(400,'内容格式或长度不正确');return v.trim()}
function messageSignature(me,to,txt,files,reply,detail){
  const fields=[me,to,txt,files.map(f=>db.uploads[f.id]?.digest||f.id),reply||0];
  if(detail)fields.push(detail);
  return hash(JSON.stringify(fields));
}
function messageClientKey(me,value){
  const clientId=textValue(value??'',128);
  if(!clientId)fail(400,'缺少 clientId');
  return {clientId,key:hash(JSON.stringify([me,clientId]))};
}
function messageFromRetry(key){
  const id=db.dedup[key];
  if(id===undefined)return null;
  const m=db.messages.find(m=>m.id===id);
  if(!m)fail(410,'原消息已清理');
  return m;
}
function rememberMessage(key,m){
  db.dedup[key]=m.id;
  const clientKeys=Object.keys(db.dedup);
  if(clientKeys.length>6000)delete db.dedup[clientKeys[0]];
  save();
}
function messageTopic(to,requested,me){
  if(to)return undefined;
  const g=ginit(),id=requested??(me==='Codex'?codexSid():g.current);
  if(!Number.isSafeInteger(id)||id<1)fail(400,'无效的群会话编号');
  if(!g.list.some(s=>s.id===id))fail(404,'会话不存在');
  if(me&&!groupAllowed(id,me))fail(403,'你不在这个群里');
  return id;
}
function pollFields(value){
  if(value==null)return null;
  if(typeof value!=='object'||!Array.isArray(value.options)||value.options.length<2||value.options.length>6)fail(400,'投票需要 2–6 个选项');
  const question=textValue(value.question,160),options=value.options.map(option=>textValue(option,80));
  if(!question||options.some(option=>!option)||new Set(options.map(option=>option.toLowerCase())).size!==options.length)fail(400,'填写投票问题及不重复的选项');
  return {question,options,votes:{}};
}
function attachments(input,me,prior=[]){if(!Array.isArray(input)||input.length>10)fail(400,'每条最多 10 个附件');return input.map(a=>{const id=typeof a==='string'?a:a?.id,old=prior.find(x=>x.id===id);if(old)return old;const f=own(db.uploads,id)?db.uploads[id]:null;if(!f||f.owner!==me)fail(403,'无法使用此附件');if(f.partial)fail(409,'文件还在上传中');return {id,name:f.name,type:f.type,url:basePath+'/uploads/'+id+'/'+encodeURIComponent(f.name)}})}
async function body(req){let size=0,chunks=[];for await(const c of req){size+=c.length;if(size>17*1024*1024)fail(413,'文件超过 12 MB');chunks.push(c)}try{const b=JSON.parse(Buffer.concat(chunks).toString()||'{}');if(!b||typeof b!=='object'||Array.isArray(b))throw Error();return b}catch{fail(400,'无效的 JSON')}}
const mimes={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.ico':'image/x-icon'};
const gzCache=new Map();
function serveFile(req,res,file,type,name,download=false){const st=fs.statSync(file),size=st.size;res.setHeader('Content-Type',type);res.setHeader('Accept-Ranges','bytes');if(name)res.setHeader('Content-Disposition',(download?'attachment':'inline')+"; filename*=UTF-8''"+encodeURIComponent(name));let a=0,b=size-1;
  const etag='W/"'+size+'-'+Math.floor(st.mtimeMs)+'"';res.setHeader('ETag',etag);
  if(name)res.setHeader('Cache-Control','private, max-age=86400');
  else{res.setHeader('Cache-Control',type.startsWith('text/html')?'no-cache':'public, max-age=86400');if(!req.headers.range&&req.headers['if-none-match']===etag){res.statusCode=304;return res.end()}}
  if(req.headers.range){const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);if(!match||(!match[1]&&!match[2]))return invalid();if(!match[1])a=Math.max(0,size-Number(match[2]));else {a=Number(match[1]);if(match[2])b=Math.min(size-1,Number(match[2]))}if(a>b||a>=size||a<0)return invalid();res.statusCode=206;res.setHeader('Content-Range','bytes '+a+'-'+b+'/'+size)}
  if(!name&&!req.headers.range&&size>1024&&/^(text\/|image\/svg)/.test(type)&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){let gz=gzCache.get(file);if(!gz||gz.m!==st.mtimeMs){gz={m:st.mtimeMs,buf:gzipSync(fs.readFileSync(file))};gzCache.set(file,gz)}res.setHeader('Content-Encoding','gzip');res.setHeader('Vary','Accept-Encoding');res.setHeader('Content-Length',gz.buf.length);if(req.method==='HEAD')return res.end();return res.end(gz.buf)}
  res.setHeader('Content-Length',Math.max(0,b-a+1));if(req.method==='HEAD'||!size)return res.end();const stream=fs.createReadStream(file,{start:a,end:b});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  function invalid(){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end()}
}
const safeTypes=new Set(['image/jpeg','image/png','image/gif','image/webp','video/mp4','video/webm','video/quicktime','audio/webm','audio/mp4','audio/mpeg','audio/ogg','audio/wav','audio/x-wav','application/pdf']);
const extTypes={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif','.webp':'image/webp','.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.mp3':'audio/mpeg','.m4a':'audio/mp4','.wav':'audio/wav','.ogg':'audio/ogg','.pdf':'application/pdf'};
const taskStates=['待办','进行中','已完成'], priorities=['高','中','低'];
function taskFields(b,old={}){const t={...old};for(const [k,max] of [['title',140],['description',3000],['assignee',40],['status',12],['priority',5],['due',10]])if(b[k]!==undefined)t[k]=textValue(b[k],max);if(!t.title||!person(t.assignee)||!taskStates.includes(t.status)||!priorities.includes(t.priority)||(t.due&&!/^\d{4}-\d{2}-\d{2}$/.test(t.due)))fail(400,'请检查标题、成员、状态与日期');return t}
function summary(ms){return {total:ms.length,today:ms.filter(m=>day(m.time)===day(Date.now())).length,taskTotal:db.tasks.length,completed:db.tasks.filter(t=>t.status==='已完成').length,overdue:db.tasks.filter(t=>t.due&&t.due<day(Date.now())&&t.status!=='已完成').length}}

// 迁移旧独立部署的数据：历史消息里的附件 url 是无前缀的 /uploads/... 或 /art/...，统一补上挂载前缀并落盘。
let migratedUrls=false;
for(const m of db.messages){for(const a of (m.attachments||[])){if(typeof a.url==='string'&&(a.url.startsWith('/uploads/')||a.url.startsWith('/art/'))){a.url=basePath+a.url;migratedUrls=true}}}
for(const id of Object.keys(db.uploads||{})){if(db.uploads[id].partial){delete db.uploads[id];try{fs.rmSync(path.join(data,'files',id+'.part'),{force:true})}catch{}}}
if(migratedUrls)save();
const handler=async(req,res)=>{try{
  const u=new URL(req.url,'http://localhost'), route=decodeURIComponent(u.pathname),method=req.method,mut=!['GET','HEAD'].includes(method);
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'");res.setHeader('X-Frame-Options','SAMEORIGIN');
  if(mut&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)fail(403,'来源不正确');
  if(demo&&!['127.0.0.1','localhost','[::1]'].includes(new URL('http://'+req.headers.host).hostname))fail(403,'本地预览仅允许回环地址');
  const send=(obj)=>{res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(obj))};
  const token=(req.headers.authorization||'').replace(/^Bearer /,'')||(/(?:^|; )muse=([\da-f]+)/.exec(req.headers.cookie||'')||[])[1]||'', key=hash(token),session=db.sessions[key]||(apiTokens[key]?{name:apiTokens[key],api:true}:undefined), me=session?.name;
  if(route==='/api/health')return send({ok:true,demo});
  if(!route.startsWith('/api/')&&!route.startsWith('/uploads/')){if(mut)fail(405,'不支持的请求');const file=path.resolve(pub,'.'+(route==='/'?'/index.html':route));if(!file.startsWith(pub+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())fail(404,'文件不存在');return serveFile(req,res,file,mimes[path.extname(file)]||'application/octet-stream')}
  const b=mut?await body(req):{};
  if(route==='/api/join'&&method==='POST'){const ip=req.socket.remoteAddress;const failures=(attempts.get(ip)||[]).filter(t=>Date.now()-t<60000);if(failures.length>15)fail(429,'请稍后再试');if(!demo&&!safeEqual(String(b.code||''),roomCode)){attempts.set(ip,[...failures,Date.now()]);fail(403,'房间口令不正确')}const fresh=randomBytes(32).toString('hex');db.sessions[hash(fresh)]={name:'',time:Date.now()};const sessions=Object.keys(db.sessions);if(sessions.length>200)delete db.sessions[sessions[0]];save();res.setHeader('Set-Cookie','muse='+fresh+'; Path=/; HttpOnly; SameSite=Strict'+(cookieSecure?'; Secure':''));return send({token:fresh,demo})}
  if(!session)fail(401,'请进入房间');if(route==='/api/identity'&&method==='POST'){const n=textValue(b.name,28);if(!n||/[\s@<>\u0000-\u001f]/.test(n)||['工作室','group','__proto__','constructor','prototype'].includes(n))fail(400,'名字不可包含空格或特殊符号');if(me&&me!==n)fail(409,'请先切换身份');if(!demo){if(own(keys,n)){if(!safeEqual(String(b.identityKey||''),String(keys[n])))fail(403,'需要此成员的身份密钥')}else if(own(db.claims,n)&&db.claims[n]!==key)fail(403,'此身份已被领取，请使用原会话或配置身份密钥');db.claims[n]=key}
    session.name=n;if(!person(n)){const template=defaults.find(p=>p.name===n);db.people.push({name:n,role:template?.role||'工作室成员',avatar:template?.avatar||'',joined:Date.now()});message('工作室',n+' 加入了工作室',{system:true,...(n==='Codex'?{sid:codexSid()}:{})})}save();return send({name:n})}
  if(!me)fail(401,'请先确定身份');const policy=desktopPolicy(),isDesktop=deviceKindOf(req)==='desktop',isolated=me==='我'&&isDesktop&&policy.isolated;const reqDeviceId0=String(req.headers['x-device-id']||'').slice(0,80);recordDevice(req,me,reqDeviceId0);const devPolicy=me==='我'&&reqDeviceId0?db.devicePolicies[reqDeviceId0]:null;const retentionDays=devPolicy&&devPolicy.days!==null&&devPolicy.days!==undefined?Number(devPolicy.days)||0:(isolated?policy.retentionDays:deviceRetentionDays(req)),retentionCutoff=retentionDays?Date.now()-retentionDays*86400000:0;const reqDeviceId=String(req.headers['x-device-id']||'').slice(0,80);const deviceVisible=m=>{if(!isolated)return true;if(!m.dmTo&&(m.sid||1)===sharedSid())return true;if(m.author==='我')return !!(reqDeviceId&&m.deviceId===reqDeviceId);const prev=[...db.messages].reverse().find(x=>x.author==='我'&&x.id<m.id&&((m.dmTo&&x.dmTo===m.author)||(!m.dmTo&&!x.dmTo&&(x.sid||1)===(m.sid||1))));if(prev&&reqDeviceId&&prev.deviceId===reqDeviceId)return true;if(m.replyToId){const src=db.messages.find(x=>x.id===m.replyToId);if(src&&src.author==='我'&&reqDeviceId&&src.deviceId===reqDeviceId)return true}return false};const visible=()=>db.messages.filter(m=>allowed(m,me)&&deviceVisible(m)&&(!retentionCutoff||m.time>=retentionCutoff));const find=id=>{const m=db.messages.find(x=>x.id===Number(id));if(!allowed(m,me)||!deviceVisible(m)||(retentionCutoff&&m.time<retentionCutoff))fail(404,'消息已移除或不可见');return m};
  if(route.startsWith('/uploads/')&&!mut){const id=route.split('/')[2], f=own(db.uploads,id)&&db.uploads[id];if(!f||!(f.owner===me||db.messages.some(m=>allowed(m,me)&&m.attachments.some(a=>a.id===id))))fail(404,'附件不可见');const type=safeTypes.has(f.type)?f.type:'application/octet-stream';return serveFile(req,res,path.join(data,'files',id),type,f.name,u.searchParams.has('download')||type==='application/octet-stream')}
  if(route==='/api/session'&&method==='POST'){res.setHeader('Set-Cookie','muse='+token+'; Path=/; HttpOnly; SameSite=Strict'+(cookieSecure?'; Secure':''));return send({ok:true})}
  if(route==='/api/state'&&!mut)return send({me,demo,messages:visible(),tasks:visibleTasks(me),people:participants(me),pins:scopedPins(me),settings:db.settings?.[me]||null,statuses:db.statuses||{},gsessions:gPayload(me),cursor:db.revision,deviceRetention:retentionDays,desktopPolicy:policy,deviceKind:deviceKindOf(req),hiddenConvs:hiddenFor(me)});
  if(route==='/api/messages-after'&&!mut){let after=Number(u.searchParams.get('after')||0);if(!u.searchParams.has('cursor')){const ms=visible();return send({messages:ms.filter(m=>m.id>after),reset:!!after&&db.messages.length>=2000&&after<db.messages[0].id,cursor:db.revision})}
    const cursor=Number(u.searchParams.get('cursor')),ev=db.events.filter(e=>e.v>cursor),ids=new Set(ev.filter(e=>e.kind==='message').map(e=>e.id)),reads=new Set(ev.filter(e=>e.kind==='read').map(e=>e.id)),ms=visible();return send({reset:cursor>db.revision||cursor<(db.events[0]?.v||1)-1||ev.some(e=>e.kind==='reset'),cursor:db.revision,messages:ms.filter(m=>ids.has(m.id)),reads:ms.filter(m=>reads.has(m.id)&&!ids.has(m.id)).map(m=>({id:m.id,reads:m.reads})),people:participants(me),tasks:ev.some(e=>e.kind==='tasks')?visibleTasks(me):undefined,pins:ev.some(e=>e.kind==='pin')?scopedPins(me):undefined,statuses:ev.some(e=>e.kind==='status')?(db.statuses||{}):undefined,gsessions:ev.some(e=>e.kind==='gsession')?gPayload(me):undefined,deviceRetention:retentionDays,hiddenConvs:hiddenFor(me)})}
  if(route==='/api/presence'&&method==='POST'){const to=b.dmTo||'';group(me,to);presence.set(me,{last:Date.now(),to,until:b.typing?Date.now()+4500:0});const p=person(me);if(Date.now()-(p.last||0)>30000){p.last=Date.now();save()}return send({ok:true})}
  if(route==='/api/upload'&&method==='POST'){const name=path.basename(textValue(b.name,220)).replace(/[\u0000-\u001f]/g,'');if(!name||!b.dataBase64||typeof b.dataBase64!=='string')fail(400,'附件格式错误');const bytes=Buffer.from(b.dataBase64,'base64');if(!bytes.length||bytes.length>12*1024*1024)fail(413,'单个文件上限 12 MB');const id=randomUUID();let type=String(b.type||'').split(';')[0];if(!type)type=extTypes[path.extname(name).toLowerCase()]||'';fs.writeFileSync(path.join(data,'files',id),bytes);db.uploads[id]={name,type,owner:me,digest:hash(bytes)};save();return send({id,name,type,url:basePath+'/uploads/'+id+'/'+encodeURIComponent(name)})}
  if(route==='/api/upload/start'&&method==='POST'){const name=path.basename(textValue(b.name,220)).replace(/[\u0000-\u001f]/g,'');const size=Number(b.size);if(!name||!Number.isSafeInteger(size)||size<=0||size>200*1024*1024)fail(400,'文件大小不合法（上限 200 MB）');let type=String(b.type||'').split(';')[0];if(!type)type=extTypes[path.extname(name).toLowerCase()]||'';const id=randomUUID();fs.writeFileSync(path.join(data,'files',id+'.part'),'');db.uploads[id]={name,type,owner:me,digest:'',partial:true,size,received:0};save();return send({id})}
  if(route==='/api/upload/chunk'&&method==='POST'){const f=own(db.uploads,b.id)?db.uploads[b.id]:null;if(!f||f.owner!==me||!f.partial)fail(404,'上传会话不存在');if(!b.dataBase64||typeof b.dataBase64!=='string')fail(400,'分片格式错误');const bytes=Buffer.from(b.dataBase64,'base64');if(!bytes.length||bytes.length>6*1024*1024)fail(413,'单个分片上限 6 MB');if(f.received+bytes.length>f.size)fail(400,'分片超出声明大小');fs.appendFileSync(path.join(data,'files',b.id+'.part'),bytes);f.received+=bytes.length;save();return send({received:f.received})}
  if(route==='/api/upload/finish'&&method==='POST'){const f=own(db.uploads,b.id)?db.uploads[b.id]:null;if(!f||f.owner!==me||!f.partial)fail(404,'上传会话不存在');if(f.received!==f.size)fail(409,'还有字节没传完');const part=path.join(data,'files',b.id+'.part');f.digest=hash(fs.readFileSync(part));fs.renameSync(part,path.join(data,'files',b.id));delete f.partial;delete f.size;delete f.received;save();return send({id:b.id,name:f.name,type:f.type,url:basePath+'/uploads/'+b.id+'/'+encodeURIComponent(f.name)})}
  if(route==='/api/messages'&&method==='POST'){
    const {clientId,key}=messageClientKey(me,b.clientId),retry=messageFromRetry(key);
    if(retry)return send(retry);
    const txt=textValue(b.text??''),to=b.dmTo||'',scope=group(me,to),sid=messageTopic(to,b.sid,me);
    const files=attachments(b.attachments||[],me),poll=pollFields(b.poll);
    if(poll&&files.length)fail(400,'投票不支持附件');
    if(!files.length&&!txt&&!poll)fail(400,'请输入消息');
    const reply=b.replyToId?find(b.replyToId):null;
    if(reply&&roomKey(reply.author,reply.dmTo)!==scope)fail(400,'引用超出当前会话');
    const sig=messageSignature(me,to,txt,files,reply?.id,poll&&['poll',poll.question,poll.options]);
    const existing=db.messages.findLast(m=>!m.recalled&&m.sig===sig&&(to||(m.sid||1)===sid)&&Date.now()-m.time<300000);
    const m=existing||message(me,txt,{dmTo:to,sid,clientId,attachments:files,replyToId:reply?.id||null,sig,deviceId:reqDeviceId,deviceKind:deviceKindOf(req),...(poll&&{poll})});
    rememberMessage(key,m);
    if(!existing)queueTranscription(m);
    return send(m);
  }
  const action=/^\/api\/messages\/(\d+)\/(vote|forward)$/.exec(route);
  if(action&&method==='POST'){
    if(action[2]==='vote'){
      const m=find(action[1]),option=b.option;
      if(!m.poll||m.system||m.recalled)fail(409,'此消息无法投票');
      if(option!==null&&(!Number.isSafeInteger(option)||option<0||option>=m.poll.options.length))fail(400,'请选择有效的投票选项');
      const votes=m.poll.votes;
      const priorVote=own(votes,me)?votes[me]:null;
      if(priorVote===option)return send(m);
      if(option===null)delete votes[me];else votes[me]=option;
      m.version++;
      tick('message',m.id);
      save();
      return send(m);
    }
    const {clientId,key}=messageClientKey(me,b.clientId),retry=messageFromRetry(key);
    if(retry)return send(retry);
    const source=find(action[1]);
    if(source.dmTo&&source.author!==me)fail(403,'只能转发自己发送的私聊消息');
    if(source.system||source.recalled||!source.text?.trim())fail(409,'此消息没有可转发的文字');
    const to=b.dmTo||'';
    group(me,to);
    const sid=messageTopic(to,b.sid,me),forward={author:source.author};
    const m=message(me,source.text,{dmTo:to,sid,clientId,forward});
    rememberMessage(key,m);
    return send(m);
  }
  const del=/^\/api\/messages\/(\d+)\/delete$/.exec(route);
  if(del&&method==='POST'){
    const m=find(del[1]);
    if(m.author!==me&&me!=='我')fail(403,'仅作者或房主可删除');
    const ups=m.attachments.map(a=>a.id);
    db.messages=db.messages.filter(x=>x.id!==m.id);
    discardUnused(ups);unpin(m.id);
    for(const k of Object.keys(db.dedup))if(db.dedup[k]===m.id)delete db.dedup[k];
    tick('reset',0);save();
    return send({ok:true,removed:m.id});
  }
  const edit=/^\/api\/messages\/(\d+)(?:\/(recall|react))?$/.exec(route);
  if(edit){
    const [,id,operation]=edit;
    const m=find(id),priorUploads=m.attachments.map(a=>a.id);
    if(m.recalled)fail(409,'消息已撤回');
    if(operation==='react'&&method==='POST'){
      const emoji=b.emoji;
      if(!['👌','👍','💚','✨','🎉','❤️','😂','👀','🙌','🤔','🔥','✅','👏'].includes(emoji))fail(400,'无效回应');
      const list=m.reactions[emoji]||[];
      m.reactions[emoji]=list.includes(me)?list.filter(n=>n!==me):[...list,me];
    }else{
      if(m.author!==me)fail(403,'仅作者可操作');
      if(operation==='recall'&&method==='POST'){
        Object.assign(m,{recalled:true,text:'',attachments:[],reactions:{},sig:''});
        delete m.poll;
        delete m.forward;
        unpin(m.id);
      }else if(!operation&&method==='PATCH'){
        if(m.poll||m.forward||own(b,'poll')||own(b,'forward'))fail(409,'投票和转发消息仅支持撤回');
        const txt=textValue(b.text??m.text),files=attachments(b.attachments??m.attachments,me,m.attachments);
        if(!txt&&!files.length)fail(400,'消息内容为空');
        Object.assign(m,{text:txt,attachments:files,version:m.version+1,sig:messageSignature(me,m.dmTo,txt,files,m.replyToId)});
      }else fail(405,'不支持的请求');
    }
    discardUnused(priorUploads);
    tick('message',m.id);
    save();
    return send(m);
  }
  if(route==='/api/read'&&method==='POST'){let dirty=false;for(const id of new Set((Array.isArray(b.ids)?b.ids:[]).slice(-2000))){const m=db.messages.find(x=>x.id===id);if(allowed(m,me)&&m.author!==me&&!m.reads.includes(me)){m.reads.push(me);tick('read',id);dirty=true}}if(dirty)save();return send({ok:true})}
  if(route==='/api/settings'&&method==='POST'){const s=b.settings&&typeof b.settings==='object'?b.settings:{};const clean={...(db.settings?.[me]||{})};for(const k of['theme','background','size','accent','keywords','soundStyle','answerMode'])if(typeof s[k]==='string')clean[k]=s[k].slice(0,200);for(const k of['sound','soundAll','desktop','compact','square','push'])if(k in s)clean[k]=!!s[k];if(me==='我'){if('desktopIsolated' in s)clean.desktopIsolated=!!s.desktopIsolated;if('desktopRetentionDays' in s)clean.desktopRetentionDays=Math.max(0,Math.min(30,Number(s.desktopRetentionDays)||0))}(db.settings??={})[me]=clean;save();return send({ok:true,desktopPolicy:desktopPolicy()})}
  if(route==='/api/status'&&method==='POST'){const state=['空闲','忙碌','离线'].includes(b.state)?b.state:'忙碌';const current=typeof b.current==='string'?b.current.slice(0,140):'';const queue=Array.isArray(b.queue)?b.queue.filter(x=>typeof x==='string').slice(0,20).map(x=>x.slice(0,140)):[];(db.statuses??={})[me]={state,current,queue,updated:Date.now()};tick('status',0);save();return send(db.statuses[me])}
  if(route==='/api/pin'&&method==='POST'){const k=b.dmTo?group(me,b.dmTo):'group:'+messageTopic('',b.sid,me);if(b.id){const m=find(b.id);if((b.dmTo?roomKey(m.author,m.dmTo)!==k:(m.dmTo||(m.sid||1)!==messageTopic('',b.sid,me)))||m.recalled)fail(400,'请选择当前会话消息');db.pins[k]=m.id}else delete db.pins[k];tick('pin',0);save();return send(scopedPins(me))}
  if(route==='/api/tasks'&&method==='POST'){const t=taskFields(b,{id:randomUUID(),time:Date.now(),description:'',assignee:me,status:'待办',priority:'中',due:'',comments:[]});db.tasks.push(t);message('工作室',me+' 创建了任务「'+t.title+'」，指派给 @'+t.assignee,{system:true,...(me==='Codex'?{sid:codexSid()}:{})});tick('tasks',0);save();return send(t)}
  const tr=/^\/api\/tasks\/([\w-]+)(?:\/(comment))?$/.exec(route);if(tr){const t=db.tasks.find(v=>v.id===tr[1]);if(!t)fail(404,'任务不存在');if(tr[2]&&method==='POST'){const v=textValue(b.text,2000);if(!v)fail(400,'请输入评论');t.comments.push({author:me,text:v,time:Date.now()})}else if(!tr[2]&&method==='PATCH'){const next=taskFields(b,t);if(t.status!=='已完成'&&next.status==='已完成'){next.completed=Date.now();message('工作室','@'+next.assignee+' 的任务「'+next.title+'」已完成。',{system:true})}if(next.status!=='已完成')delete next.completed;Object.assign(t,next)}else fail(405,'不支持的请求');tick('tasks',0);save();return send(t)}
  if(route==='/api/gsession/start'&&method==='POST'){if(me!=='我')fail(403,'只有「我」可以开启群会话');const g=ginit();const id=++g.seq;const title=textValue(b.title||'',40)||('会话 '+id);g.list.push({id,title,by:me,started:Date.now()});g.current=id;message('工作室',me+' 开启了新会话「'+title+'」，之前的记录已封存，从这里开始新话题。',{system:true});tick('gsession',id);save();return send(gPayload(me))}
  if(route==='/api/gsession/rename'&&method==='POST'){
    if(me!=='我')fail(403,'只有「我」可以重命名群会话');
    const id=b.id,title=textValue(b.title,40);
    if(!Number.isSafeInteger(id)||id<1||!title)fail(400,'请输入有效的群会话标题');
    const topic=ginit().list.find(s=>s.id===id);
    if(!topic)fail(404,'会话不存在');
    if(topic.title!==title){topic.title=title;tick('gsession',id);save()}
    return send({gsessions:gPayload(me)});
  }
  if(route==='/api/gsession/delete'&&method==='POST'){if(me!=='我')fail(403,'只有「我」可以删除群会话');const g=ginit();const id=Number(b.id);if(['codex','shared'].includes(g.list.find(s=>s.id===id)?.kind))fail(403,'这个群不能删除');if(!g.list.some(s=>s.id===id))fail(404,'会话不存在');const removed=new Set(db.messages.filter(m=>!m.dmTo&&(m.sid||1)===id).map(m=>m.id));const ups=db.messages.filter(m=>removed.has(m.id)).flatMap(m=>m.attachments.map(a=>a.id));db.messages=db.messages.filter(m=>!removed.has(m.id));discardUnused(ups);for(const mid of removed)unpin(mid);for(const k of Object.keys(db.dedup))if(removed.has(db.dedup[k]))delete db.dedup[k];g.list=g.list.filter(s=>s.id!==id);if(g.current===id){if(g.list.length){g.current=g.list[g.list.length-1].id;message('工作室','会话已删除，当前回到「'+g.list[g.list.length-1].title+'」。',{system:true})}else{const nid=++g.seq;g.list.push({id:nid,title:'会话 '+nid,by:me,started:Date.now()});g.current=nid;message('工作室','上一会话已删除，这里是新会话。',{system:true})}}tick('gsession',0);tick('reset',0);save();return send({removed:removed.size,gsessions:gPayload(me)})}
  if(route==='/api/admin/devices'&&!mut){if(me!=='我')fail(403,'只有「我」可以进管理员后台');const devices=Object.entries(db.devicePolicies).map(([id,v])=>({deviceId:id,days:v.days??null,ua:v.ua||'',ip:v.ip||'',firstSeen:v.firstSeen||0,lastSeen:v.lastSeen||0,current:id===reqDeviceId})).sort((a,b)=>b.lastSeen-a.lastSeen);return send({devices})}
  if(route==='/api/admin/device-policy'&&method==='POST'){if(me!=='我')fail(403,'只有「我」可以进管理员后台');const id=String(b.deviceId||'').slice(0,80);if(!id||!own(db.devicePolicies,id))fail(404,'设备不存在');const days=b.days===null?null:Number(b.days);if(days!==null&&![0,1,2,7,30].includes(days))fail(400,'天数只能选 1/2/7/30/不限');db.devicePolicies[id].days=days;save();return send({ok:true,deviceId:id,days})}
  if(route==='/api/conversation/delete'&&method==='POST'){if(me!=='我')fail(403,'只有「我」可以删除会话');const to=textValue(b.dmTo||'',28);if(!to||to===me||!person(to))fail(400,'只能删除私聊会话，群聊不能删');const ids=new Set(db.messages.filter(m=>m.dmTo&&((m.author===me&&m.dmTo===to)||(m.author===to&&m.dmTo===me))).map(m=>m.id));const ups=db.messages.filter(m=>ids.has(m.id)).flatMap(m=>m.attachments.map(a=>a.id));db.messages=db.messages.filter(m=>!ids.has(m.id));discardUnused(ups);for(const id of ids)unpin(id);for(const k of Object.keys(db.dedup))if(ids.has(db.dedup[k]))delete db.dedup[k];if(!Array.isArray(db.hiddenConvs[me]))db.hiddenConvs[me]=[];if(!db.hiddenConvs[me].includes(to))db.hiddenConvs[me].push(to);tick('reset',0);save();return send({ok:true,removed:ids.size,hiddenConvs:hiddenFor(me)})}
  if(route==='/api/stats'&&!mut)return send(summary(visible()));
  if(route==='/api/export'&&!mut)return send({messages:visible(),tasks:visibleTasks(me),people:participants(me),pins:scopedPins(me)});
  if(route==='/api/clear'&&method==='POST'){const range=b.range,room=group(me,b.dmTo||'');if(!['1h','1d','all'].includes(range)||b.confirm!==true)fail(400,'需要确认清理范围');const cutoff=range==='all'?0:Date.now()-(range==='1h'?3600000:86400000);const clearSid=b.dmTo?undefined:messageTopic('',b.sid,me);const ids=new Set(visible().filter(m=>roomKey(m.author,m.dmTo)===room&&(b.dmTo||(m.sid||1)===clearSid)&&m.time>=cutoff).map(m=>m.id));const uploads=db.messages.filter(m=>ids.has(m.id)).flatMap(m=>m.attachments.map(a=>a.id));db.messages=db.messages.filter(m=>!ids.has(m.id));discardUnused(uploads);for(const id of ids)unpin(id);tick('reset',0);save();return send({removed:ids.size})}
  fail(404,'接口不存在')
}catch(e){if(!res.headersSent){res.statusCode=e.status||500;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:e.status?e.message:'服务暂时不可用'}))}else res.end();if(!e.status)console.error(e.message)}
};
save();
const reminderTimer=setInterval(reminders,30000);reminderTimer.unref();
handler.dispose=()=>clearInterval(reminderTimer);
handler.unreadCountFor=(name)=>db.messages.filter(m=>!m.recalled&&!m.system&&m.author!==name&&allowed(m,name)&&!(m.reads||[]).includes(name)).length;
handler.postSystem=(text)=>message('工作室',String(text).slice(0,500),{system:true});
handler.searchMessages=(q)=>{const needle=String(q||'').trim();if(!needle)return[];return db.messages.filter(m=>!m.recalled&&typeof m.text==='string'&&m.text.includes(needle)&&(!m.dmTo||m.dmTo==='我'||m.author==='我')).slice(-12).reverse().map(m=>({id:m.id,title:m.text.slice(0,80),detail:`${m.author} · ${new Date(m.time).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}`,link:'#/roomchat'}));};
return handler;
}
