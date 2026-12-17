import { api } from './lib.js';
import { ref } from 'vue';

export const pushSubscribed = ref(false);
export const canPush = Boolean(window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window);
let registrationPromise;
export function registerWorker() {
  if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)) return Promise.resolve(null);
  registrationPromise ??= navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .then(async registration => {
      await navigator.serviceWorker.ready;
      pushSubscribed.value = Boolean(await registration.pushManager?.getSubscription());
      return registration;
    }).catch(() => null);
  return registrationPromise;
}

function keyBytes(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

export async function enablePush(registration, publicKey, previous = null) {
  // 无订阅时直接在用户点击的调用栈中调用，保留 Safari 的用户激活。
  const subscription = previous || await registration.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: keyBytes(publicKey),
  });
  try {
    await api('/api/push/subscriptions', { method: 'POST', body: subscription.toJSON() });
    pushSubscribed.value = true;
    return subscription;
  } catch (error) {
    if (!previous) await subscription.unsubscribe();
    throw error;
  }
}

export async function disablePush(registration) {
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    await api('/api/push/subscriptions', { method: 'DELETE', body: { endpoint: subscription.endpoint } });
    await subscription.unsubscribe();
  }
  pushSubscribed.value = false;
}
