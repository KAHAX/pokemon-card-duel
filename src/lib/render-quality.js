// Share the user's selection, but keep separate frame histories for the table,
// dex, capture and vault. A slow scene must not lower the others indefinitely.
const KEY = 'poke_render_quality_v1';
const modes = ['low', 'medium', 'high', 'ultra'];
const labels = Object.freeze({ auto: '自动', low: '流畅', medium: '均衡', high: '高画质', ultra: '最高画质' });
const valid = value => value === 'auto' || modes.includes(value);
const phone = !!globalThis.__PK_MOBILE_LANDSCAPE;
// A 720p laptop is still a desktop. Never disable the whole lighting pipeline
// because the browser window happens to be short.
export const touchRenderer = phone || !!globalThis.matchMedia?.('(pointer: coarse)').matches;
let preference = 'auto';
try {
  const saved = localStorage.getItem(KEY);
  if (valid(saved)) preference = saved;
} catch { /* Private browsing: keep this session in memory. */ }
globalThis.addEventListener?.('storage', e => {
  if (e.key === KEY || e.key === null) preference = valid(e.newValue) ? e.newValue : 'auto';
});

function initialLevel() {
  const { hardwareConcurrency: cores = 6, deviceMemory: ram = 8 } = navigator;
  if (cores <= 2 || ram <= 2) return 0;
  if (cores <= 4 || ram <= 4 || phone) return 1;
  return 2;
}

export function createRenderQuality(scene) {
  let mode = preference;
  let level = mode === 'auto' ? initialLevel() : modes.indexOf(mode);
  let slow = 0, fast = 0, elapsed = 0, frames = 0, cooldown = 1.5, longFrame = false;
  let refresh = () => {};
  function change(next, wait) {
    level = next;
    elapsed = frames = slow = fast = 0;
    cooldown = wait;
    refresh();
    return true;
  }
  return {
    // Paused scenes can still edit settings. Keep the selection separate from the last rendered frame.
    get preference() { return preference; },
    labels,
    get mode() { return mode; },
    get level() { return level; },
    select(value) {
      if (!valid(value)) return;
      preference = value;
      try { localStorage.setItem(KEY, value); } catch { /* session only */ }
    },
    // Sample only rendered frames. Discard visibility transitions, constrain
    // outliers, and require much longer stability for an upward step.
    sample(dt) {
      if (preference !== mode) {
        mode = preference;
        return change(mode === 'auto' ? initialLevel() : modes.indexOf(mode), 2);
      }
      if (phone || mode !== 'auto' || !(dt > 0) || document.hidden) return false;
      if (dt > .5 && !longFrame) {
        longFrame = true;
        elapsed = frames = slow = fast = 0;
        return false;
      }
      longFrame = dt > .5;
      if (cooldown > 0) { cooldown -= Math.min(.2, dt); return false; }
      elapsed += Math.min(.1, dt);
      frames++;
      if (elapsed < 1) return false;
      const mean = elapsed / frames;
      elapsed = frames = 0;
      slow = mean > .023 ? slow + 1 : 0;
      fast = mean < .0185 ? fast + 1 : 0;
      if (level && (slow >= 2 || mean > .043)) return change(level - 1, 1.2);
      // Auto targets native pixels. Supersampling remains an explicit opt-in.
      if (level < 2 && fast >= 9) return change(level + 1, 1.2);
      return false;
    },
    ratio(w, h, phoneRatio) {
      // Automatic phone mode keeps the per-scene budgets and separate text
      // overlays. A fixed preset changes only 3D sampling, never CSS dimensions.
      const pixels = Math.max(1, w * h);
      if (phone && phoneRatio > 0) {
        if (mode === 'auto') return phoneRatio;
        const table = scene === 'table';
        const max = table ? [.8, 1, 1.16, 1.45] : [.94, 1.2, 1.55, 2];
        return Math.min(max[level], Math.sqrt((table ? 1.35e6 : 2.5e6) / pixels));
      }
      const dpr = globalThis.devicePixelRatio || 1;
      const limit = [.8, 1, 1.65, 2][level];
      const budget = [1.1e6, 2.1e6, 4.2e6, 8.4e6][level];
      return Math.min(level === 3 ? Math.max(dpr, 1.25) : dpr, limit, Math.sqrt(budget / pixels));
    },
    mount(parent, before = null) {
      if (!parent || parent.querySelector('.quality-toggle')) return;
      refresh = mountMenu(parent, before, this, scene);
      refresh();
    }
  };
}

function mountMenu(parent, before, quality, scene) {
  const root = parent.getRootNode();
  const container = root === document ? document.body : root;
  const style = document.createElement('style');
  style.textContent = `
    .quality-toggle, .quality-menu button {
      font: 600 12px/1.4 system-ui, sans-serif; letter-spacing: .08em;
      color: #f4f5fa; background: none; border: 0; cursor: pointer;
      touch-action: manipulation;
    }
    .quality-toggle {
      pointer-events: auto; display: inline-flex; align-items: center;
      justify-content: center; gap: 7px; padding: 0 10px; height: 33px; flex: none;
      background: rgba(6,9,17,.65); border: 1px solid #ffffff38; white-space: nowrap;
    }
    .quality-toggle svg { width: 16px; height: 16px; }
    .quality-toggle[aria-expanded=true], .quality-toggle:hover {
      color: #ffdf98; border-color: #ffdf9888;
    }
    .quality-toggle.q-compact { width: 32px; padding: 0; }
    .quality-toggle.q-compact span { display: none; }
    .quality-toggle.q-phone { width: 40px; height: 40px; border-radius: 10px; }
    .quality-toggle.q-dex {
      height: 30px; border-radius: 100px; background: transparent;
      border: none; border-right: 1px solid #ffffff30; border-top-right-radius: 0; border-bottom-right-radius: 0;
    }
    .quality-menu {
      position: fixed; z-index: 120; pointer-events: auto;
      width: min(260px, calc(100% - 28px)); overflow-y: auto; box-sizing: border-box;
      right: var(--pad-x, 16px); padding: 8px; color: #f3f5ff;
      background: rgba(9,13,24,.98); border: 1px solid #a9bedc55;
      border-radius: 12px; box-shadow: 0 14px 40px #0008;
      overscroll-behavior: contain; touch-action: pan-y;
    }
    .quality-menu[hidden] { display: none; }
    .quality-menu strong { display: block; padding: 8px 12px 12px; font-size: 14px; letter-spacing: .1em; }
    .quality-menu button {
      display: flex; align-items: center; justify-content: space-between;
      border-radius: 6px; width: 100%; padding: 11px 12px; font-size: 13px;
    }
    .quality-menu button:hover, .quality-menu button:focus-visible { background: #ffffff12; }
    .quality-menu button[aria-pressed=true] { background: #ffd9931c; color: #ffda91; }
    .quality-menu button[aria-pressed=true]::after { content: '✓'; }
    .quality-menu small { display: block; padding: 10px 12px 6px; color: #c5ccda; font: 12px/1.6 system-ui, sans-serif; }
  `;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'quality-toggle' + (phone ? ' q-phone' : '') + (scene === 'dex' ? ' q-dex' : '');
  toggle.innerHTML = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 5h4m4 0h8M2 10h10m4 0h2M2 15h2m4 0h10"/><circle cx="8" cy="5" r="2"/><circle cx="14" cy="10" r="2"/><circle cx="6" cy="15" r="2"/></svg><span>画质</span>`;
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'quality-menu');
  const panel = document.createElement('section');
  panel.className = 'quality-menu';
  panel.id = 'quality-menu';
  panel.hidden = true;
  panel.setAttribute('aria-label', '画质设置');
  panel.innerHTML = '<strong>画质设置</strong>' +
    Object.entries(labels).map(([value, label]) => `<button type="button" data-quality="${value}">${label}</button>`).join('') +
    '<small></small>';
  parent.insertBefore(toggle, before);
  container.append(style, panel);
  const refresh = () => {
    const mode = preference;
    const label = '画质设置 · ' + labels[mode];
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    for (const b of panel.querySelectorAll('button')) b.setAttribute('aria-pressed', String(mode === b.dataset.quality));
    const current = !phone && quality.mode === mode ? '当前 · ' + labels[modes[quality.level]] + '。' : '';
    panel.querySelector('small').textContent = mode === 'auto'
      ? current + '随设备性能和实时帧率调整。'
      : '已固定画质，牌局、图鉴和藏馆共用。';
  };
  function layout() {
    toggle.classList.toggle('q-compact', phone || innerWidth < (scene === 'table' ? 1150 : 780));
    if (panel.hidden) return;
    const top = Math.round(toggle.getBoundingClientRect().bottom + 10);
    panel.style.top = top + 'px';
    panel.style.maxHeight = 'calc(100% - ' + (top + 12) + 'px)';
  }
  function close() {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
  }
  function outside(e) {
    const path = e.composedPath();
    if (!path.includes(toggle) && !path.includes(panel)) close();
  }
  toggle.addEventListener('click', () => {
    if (!panel.hidden) { close(); return; }
    refresh();
    panel.hidden = false;
    layout();
    toggle.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    panel.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  });
  panel.addEventListener('click', e => {
    if (!e.target.dataset.quality) return;
    quality.select(e.target.dataset.quality);
    refresh();
    close();
    toggle.focus({ preventScroll: true });
  });
  panel.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
  for (const el of [toggle, panel]) el.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { close(); toggle.focus({ preventScroll: true }); }
  });
  window.addEventListener('resize', layout);
  layout();
  return refresh;
}
