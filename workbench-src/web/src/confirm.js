import { shallowRef } from 'vue';

export const confirmation = shallowRef(null);
const queue = [];

export function confirmAction(options) {
  return new Promise(resolve => {
    const request = { ...options, resolve };
    if (confirmation.value) queue.push(request);
    else confirmation.value = request;
  });
}

export function finishConfirmation(answer = false) {
  const request = confirmation.value;
  if (!request) return;
  confirmation.value = queue.shift() ?? null;
  request.resolve(answer);
}
