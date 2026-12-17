import LiquidGlass from '@sasivisvan/glass-morphism';

const mayMove = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
const limited = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2;
document.documentElement.classList.toggle('low-effects', limited);
const active = () => mayMove.matches && !limited;

function follow(element, paint, reset) {
  let frame = 0;
  let position;
  function move(event) {
    if (!active() || event.pointerType === 'touch') return;
    position = { x: event.clientX, y: event.clientY };
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (position.x - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (position.y - rect.top) / rect.height));
      paint(x, y);
    });
  }
  function leave() {
    cancelAnimationFrame(frame);
    frame = 0;
    reset();
  }
  element.addEventListener('pointermove', move, { passive: true });
  element.addEventListener('pointerleave', leave);
  return () => {
    leave();
    element.removeEventListener('pointermove', move);
    element.removeEventListener('pointerleave', leave);
  };
}

const cleanup = new WeakMap();
export const glass = {
  mounted(element) {
    if (!element.hasAttribute('data-tilt')) return;
    // 只保留光晕跟随鼠标（--mx/--my），卡片本体不再倾斜摇晃。
    cleanup.set(element, follow(element, (x, y) => {
      element.style.setProperty('--mx', `${x * 100}%`);
      element.style.setProperty('--my', `${y * 100}%`);
    }, () => {}));
  },
  unmounted(element) {
    cleanup.get(element)?.();
    cleanup.delete(element);
  },
};

// 小控件按挂载状态接入库的 SVG 位移滤镜，卡片仍使用原有材质层。
export function mountRefraction(root) {
  if (!root || limited || !LiquidGlass.supported) return;
  const controls = new Map();
  let frame = 0;
  const selector = [
    '.side-menu [aria-current="page"]', '.bottom-nav', '.primary',
    '.toast-item', '.filter[aria-pressed="true"]', '.project-tabs [aria-pressed="true"]',
  ].join(',');
  function scan() {
    frame = 0;
    const visible = new Set(Array.from(root.querySelectorAll(selector)).filter(el => el.getClientRects().length));
    for (const [el, handle] of controls) {
      if (visible.has(el)) continue;
      handle.destroy();
      controls.delete(el);
    }
    for (const el of visible) {
      if (controls.has(el)) continue;
      controls.set(el, LiquidGlass.attach(el, {
        preset:'regular', bezel:9, thickness:12, strength:.72, specular:.5, blur:3, saturate:1.2,
      }));
    }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(scan); };
  const observer = new MutationObserver(schedule);
  observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-selected','aria-current','aria-pressed','open']});
  window.addEventListener('resize', schedule, {passive:true});
  schedule();
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    cancelAnimationFrame(frame);
    for (const handle of controls.values()) handle.destroy();
  };
}

// 用事件委托接入之后渲染的所有主按钮。
let current;
let release;
document.addEventListener('pointerover', (event) => {
  const element = event.target.closest?.('.primary');
  if (!element || element === current || !active()) return;
  release?.();
  current = element;
  release = follow(element, (x, y) => {
    element.style.setProperty('--mag-x', `${(x - 0.5) * 8}px`);
    element.style.setProperty('--mag-y', `${(y - 0.5) * 6}px`);
  }, () => {
    element.style.removeProperty('--mag-x');
    element.style.removeProperty('--mag-y');
  });
}, { passive: true });

document.addEventListener('pointerdown', (event) => {
  const element = event.target.closest?.('.primary');
  if (!element || element.disabled || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  requestAnimationFrame(() => {
    if (!element.isConnected) return;
    const rect = element.getBoundingClientRect();
    const ripple = document.createElement('span');
    ripple.className = 'button-ripple';
    ripple.style.left = `${event.clientX - rect.left}px`;
    ripple.style.top = `${event.clientY - rect.top}px`;
    ripple.style.setProperty('--size', `${Math.max(rect.width, rect.height) * 2}px`);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    setTimeout(() => ripple.remove(), 650);
    element.append(ripple);
  });
}, { passive: true });
