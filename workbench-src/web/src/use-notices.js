import { ref } from 'vue';
import { api } from './lib.js';
import { pushSubscribed, registerWorker } from './pwa.js';

const duration = 7000;
export function useNotices(unread, settings) {
  const toasts = ref([]);
  const waiting = new Map();

  function dismiss(id) {
    clearTimeout(waiting.get(id)?.timer);
    waiting.delete(id);
    toasts.value = toasts.value.filter(item => item.id !== id);
  }
  function resume(id) {
    const state = waiting.get(id);
    if (!state || state.timer) return;
    state.since = performance.now();
    state.timer = setTimeout(() => dismiss(id), state.left);
  }
  function pause(id) {
    const state = waiting.get(id);
    if (!state?.timer) return;
    clearTimeout(state.timer);
    state.timer = null;
    state.left = Math.max(0, state.left - (performance.now() - state.since));
  }
  function clear() { for (const id of waiting.keys()) dismiss(id); }

  function quietNow(category) {
    const policy = settings.value?.quietHours;
    if (settings.value?.notificationPopups?.[category] === false) return true;
    if (!policy?.enabled || policy.start === policy.end) return false;
    const time = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format();
    return policy.start < policy.end ? time >= policy.start && time < policy.end : time >= policy.start || time < policy.end;
  }

  async function systemNotification(item) {
    if (pushSubscribed.value || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const tag = 'workbench-' + item.id;
      const serviceWorker = await registerWorker();
      if (!document.hidden || quietNow(item.category)) return;
      if (serviceWorker) await serviceWorker.showNotification(item.title, { body:item.body, tag, data:{link:item.link} });
      else {
        const notice = new Notification(item.title, { body:item.body, tag });
        notice.onclick = () => { window.focus(); location.hash = item.link?.startsWith('#/') ? item.link : '#/notifications'; notice.close(); };
      }
    } catch {}
  }

  function show(item, local = false) {
    if (!local && (item.silent || quietNow(item.category))) return;
    if (toasts.value.some(toast => toast.id === item.id)) return;
    if (!local) systemNotification(item);
    const aggregate = toasts.value.find(toast => toast.id === 'overflow');
    if (aggregate) return;
    if (toasts.value.length >= 4) {
      clear();
      item = { id:'overflow', category:'system', link:'#/notifications' };
    }
    toasts.value = [...toasts.value, item];
    waiting.set(item.id, { left:duration, timer:null, since:0 });
    resume(item.id);
  }
  async function visit(item) {
    if (Number.isInteger(item.id)) {
      try { await api('/api/notifications/' + item.id + '/read', { method:'PATCH' }); }
      catch { return; }
    }
    dismiss(item.id);
    const destination = item.link || '#/notifications';
    if (destination.startsWith('#/')) location.hash = destination;
    else location.href = destination;
  }
  return { toasts, show, pause, resume, clear, dismiss, visit, aggregateTitle: () => `还有 ${unread.value} 条未读通知` };
}
