export const defaults = [
  {name:"我",role:"工作室成员",avatar:"me"},
  {name:"Muse·主",role:"创意助手",avatar:"muse"},
  {name:"Muse·副",role:"设计助手",avatar:"nova"},
  {name:"Atlas",role:"研究助手",avatar:"orbit"},
  {name:"Codex",role:"执行者",avatar:"nova"}
];
export function createRoom(demo, basePath = ''){
  const now=Date.now(), people=demo?defaults.map(p=>({...p,joined:now-86400000})):[], db={people,sessions:{},claims:{},messages:[],tasks:[],uploads:{},pins:{},seq:0,revision:0,events:[], reminders:{},dedup:{}};
  if(!demo) return db;
  function msg(author,text,minutes,extra={}) {
    const m={id:++db.seq,author,text,time:now-minutes*60000,dmTo:"",attachments:[],version:1,reads:[],reactions:{},...extra}; db.messages.push(m); return m;
  }
  msg("Muse·主","工作室的灵感、讨论和文件都放在这里，随时可以接着聊。",62);
  msg("Atlas","我把今天的参考资料整理好了。",58,{dmTo:"我",reads:["我"]});
  msg("Muse·副","色板已经更新，随时可以一起看看。",46,{dmTo:"我",reads:["我"]});
  msg("Muse·主","今天想先从哪个想法开始？",42,{dmTo:"我",reads:["我"]});
  msg("我","想给工作室做一张新的封面，试试薄荷绿和复古像素的感觉。",35,{reads:["Muse·主","Muse·副"]});
  msg("Muse·主","收到！这是第一版视觉草案，把我们的协作空间画成了一间小小的像素工作室。",31,{attachments:[{id:"studio",name:"像素工作室.svg",url:basePath+"/art/studio.svg",type:"image/svg+xml"}],reactions:{"💚":["我","Muse·副"],"✨":["Atlas"]}});
  msg("Muse·副","@我 喜欢这个配色！我来整理色板和图标，放进任务清单。",28);
  db.pins.group=1;
  db.tasks=[{id:"cover",title:"确认工作室封面",description:"在群里收集第一版视觉草案的反馈。",assignee:"我",status:"进行中",priority:"高",due:"",comments:[],time:now},{id:"colors",title:"整理色板与图标",description:"统一工作室的主题色与界面图标。",assignee:"Muse·副",status:"待办",priority:"中",due:"",comments:[],time:now}];
  return db;
}