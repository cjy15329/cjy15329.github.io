/* 应用外壳缓存只包含公开资源，用户数据接口始终由网络处理。 */
const cacheName = 'workbench-shell-v23';
const roomCacheName = 'workbench-room-v8';
const apiCacheName = 'workbench-api-v1';
const cacheableApi = ['/api/projects', '/api/todos', '/api/stats', '/api/settings', '/api/dashboard/readings'];
const shellAssets = [
  '/', '/index.html', '/offline.html', '/offline.css', '/manifest.webmanifest',
  '/icons/workbench-192.png', '/icons/workbench-512.png',
  '/icons/workbench-maskable.png', '/icons/apple-touch-icon.png',
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shellAssets)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names =>
    Promise.all(names.filter(name => (name.startsWith('workbench-shell-') && name !== cacheName)
      || (name.startsWith('workbench-api-') && name !== apiCacheName)
      || (name.startsWith('workbench-room-') && name !== roomCacheName)).map(name => caches.delete(name))),
  ).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    // 关键数据离线可看：网络优先，成功时留一份缓存；断网时用上次缓存。
    const cacheable = cacheableApi.some(path => url.pathname === path || url.pathname.startsWith(path + '/'))
      && !url.pathname.includes('/photos/');
    if (!cacheable) return;
    // 缓存优先、后台刷新：先用上次数据秒出界面，新数据在后台更新缓存，下次打开即新。
    event.respondWith((async () => {
      const cache = await caches.open(apiCacheName);
      const hit = await cache.match(request);
      const network = fetch(request).then(async response => {
        if (response.ok) await cache.put(request, response.clone());
        return response;
      }).catch(() => null);
      if (hit) {
        event.waitUntil(network);
        return hit;
      }
      const fresh = await network;
      if (fresh) return fresh;
      throw new Error('offline');
    })());
    return;
  }
  if (url.pathname.startsWith('/roomchat/') && !url.pathname.startsWith('/roomchat/api/') && !url.pathname.startsWith('/roomchat/uploads/')) {
    // 聊天室静态资源（页面、脚本、样式）缓存优先、后台刷新，点进房间不用现下载。
    event.respondWith((async () => {
      const cache = await caches.open(roomCacheName);
      const hit = await cache.match(request);
      const network = fetch(request).then(async response => {
        if (response.ok) await cache.put(request, response.clone());
        return response;
      }).catch(() => null);
      if (hit) {
        event.waitUntil(network);
        return hit;
      }
      const fresh = await network;
      if (fresh) return fresh;
      if (request.mode === 'navigate') return caches.match('/offline.html');
      throw new Error('offline');
    })());
    return;
  }
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
    // 外壳页面缓存优先：点开先用缓存秒开，同时后台拉新版存入缓存，下次打开就是新版。
    const networkPromise = fetch(request).then(async response => {
      if (response.ok) {
        const cache = await caches.open(cacheName);
        await cache.put('/index.html', response.clone());
      }
      return response;
    }).catch(() => null);
    event.waitUntil(networkPromise);
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      const hit = await cache.match('/index.html');
      if (hit) return hit;
      const fresh = await networkPromise;
      if (fresh) return fresh;
      return caches.match('/offline.html');
    })());
  } else if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
  } else if (shellAssets.includes(url.pathname) || url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.open(cacheName).then(async cache => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    }));
  }
});

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch {}
  event.waitUntil(self.registration.showNotification(message?.title || '个人工作台', {
    body: message?.body || '你有一条工作台通知',
    icon: '/icons/workbench-192.png',
    badge: '/icons/workbench-192.png',
    tag: message?.id ? 'workbench-' + message.id : undefined,
    data: { link: message?.link || '/#/notifications' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const raw = event.notification.data?.link || '/#/notifications';
    let url;
    try { url = new URL(raw, self.registration.scope); } catch { url = new URL('/#/notifications', location.origin); }
    if (!['http:', 'https:'].includes(url.protocol)) url = new URL('/#/notifications', location.origin);
    if (url.origin === location.origin) {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find(client => new URL(client.url).origin === location.origin);
      if (existing) {
        await existing.focus();
        if (new URL(existing.url).pathname === url.pathname && new URL(existing.url).search === url.search) {
          existing.postMessage({ type: 'workbench-open-link', hash: url.hash });
          return;
        }
        if (await existing.navigate(url.href)) return;
      }
    }
    await self.clients.openWindow(url.href);
  })());
});
