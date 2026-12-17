import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { openDatabase } from '../server/database.js';
import { createPush } from '../server/push.js';
import { createNotifications } from '../server/notifications.js';
import { isQuiet, shanghaiMinute } from '../server/shanghai.js';

export async function checkV2Push(dataDir) {
  const db = openDatabase({ dataDir, seed:false });
  let server;
  try {
    const delivered = [];
    const now = Date.now();
    const dnd = {enabled:true,start:shanghaiMinute(now-600_000),end:shanghaiMinute(now+600_000)};
    let settings = { quietHours:{...dnd,enabled:false}, notificationPopups:{agent:true} };
    let expired = false;
    const push = createPush({
      db, getSettings:() => settings,
      send: async (subscription,payload,options) => {
        assert.match(options.vapidDetails.publicKey,/^[A-Za-z0-9_-]+$/);
        if (expired) throw Object.assign(new Error('过期测试设备'), {statusCode:410});
        delivered.push([subscription,JSON.parse(payload)]);
      },
    });
    const notices = createNotifications(db, () => ({}), {getSettings:() => settings,onCreated:push.enqueue});
    const app = express();
    app.use(express.json());
    app.use('/push',push.router);
    app.use('/notifications',notices.router);
    app.use((error,_req,res,_next) => res.status(error.status || 500).json({error:error.message}));
    server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (path,method='GET',body) => fetch(origin+path,{
      method, headers:{'Content-Type':'application/json'}, body:body ? JSON.stringify(body) : undefined,
      signal:AbortSignal.timeout(8000),
    });
    const {publicKey} = await (await request('/push/key')).json();
    const ec = createECDH('prime256v1');
    const keys = { p256dh:ec.generateKeys('base64url'), auth:randomBytes(16).toString('base64url') };
    const endpoint = 'https://fcm.googleapis.com/fcm/send/workbench-test-device';
    assert.equal((await request('/push/subscriptions','POST',{endpoint:'https://127.0.0.1/device',keys})).status,400);
    assert.equal((await request('/push/subscriptions','POST',{endpoint,keys})).status,201);
    assert.equal((await (await request('/push/subscriptions/status','POST',{endpoint})).json()).subscribed,true);
    const item = {title:'设备推送',body:'后台任务',category:'agent',link:'#/agent'};
    notices.notify({...item,key:'send-once'});
    await push.idle();
    assert.equal(delivered.length,1);
    assert.equal(delivered[0][0].endpoint,endpoint);
    assert.equal(delivered[0][1].link,item.link);
    assert.equal(publicKey,JSON.parse(db.prepare("SELECT value FROM settings WHERE key='webPushVapid'").get().value).publicKey);

    assert.equal(isQuiet({quietHours:{enabled:true,start:'23:30',end:'08:10'}},Date.parse('2026-12-03T23:45+08:00')),true);
    assert.equal(isQuiet({quietHours:{enabled:true,start:'23:30',end:'08:10'}},Date.parse('2026-12-04T07:10+08:00')),true);
    assert.equal(isQuiet({quietHours:{enabled:true,start:'23:30',end:'08:10'}},Date.parse('2026-12-04T08:10+08:00')),false);
    settings = {...settings,quietHours:dnd};
    assert.equal(notices.notify({...item,key:'quiet-test'}).silent,1);
    await push.idle();
    assert.equal(delivered.length,1);
    assert.equal((await (await request('/notifications/unread')).json()).unread,2);
    settings = {...settings,quietHours:{...dnd,enabled:false},notificationPopups:{agent:false}};
    assert.equal(notices.notify({...item,key:'category-muted'}).silent,1);
    await request('/notifications/read-all','PATCH');
    await request('/notifications/read','DELETE');
    assert.equal(notices.notify({...item,key:'send-once'}),null);
    assert.equal((await (await request('/notifications')).json()).items.length,0);
    settings.notificationPopups.agent = true;
    expired = true;
    notices.notify(item);
    await push.idle();
    assert.equal((await (await request('/push/subscriptions/status','POST',{endpoint})).json()).subscribed,false);
    assert.equal((await request('/push/subscriptions','POST',{endpoint,keys})).status,201);
    assert.equal((await request('/push/subscriptions','DELETE',{endpoint})).status,204);
    console.log('✓ Web Push 注册、退订、VAPID、通知链路和失效清理（模拟推送服务）；跨日免打扰、分类静默、清理去重');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    db.close();
  }
}
