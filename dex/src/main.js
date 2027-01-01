// 入口：数据加载、滚轮/键盘/触控联动、渲染循环
// 两种用法：
//   1) 独立页面（dex/index.html）：模块末尾发现页面自带 #boot[data-boot="dex"] 就直接启动；
//   2) 嵌在牌局页里：宿主 import 本模块后调用 createDexApp({ root, host, ... })，
//      root 是子页的 ShadowRoot，host 是宿主元素（输入事件挂在它上面，子页不可见时收不到输入），
//      加载完成后由宿主调用 show() / hide() 控制显示与帧循环。
import { sfx } from '../../src/lib/sfx.js';
import { bgm } from '../../src/lib/bgm.js?v=43';
import { initDevMode } from '../../src/lib/devmode.js?v=2';
import { PhoneFrames } from '../../mobile/frame-budget.js';
import { Stage } from './stage.js?v=52';
import { PostFX } from './post.js?v=52';
import { UI } from './ui.js?v=49';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mod = (v, n) => ((v % n) + n) % n;
// 循环域上的最短环差：结果落在 [-n/2, n/2)
const wrapDiff = (d, n) => mod(d + n / 2, n) - n / 2;

export function createDexApp(opts = {}) {
  initDevMode();
  const root = opts.root || document;
  const host = opts.host || window;
  // 资源前缀：独立页在 dex/ 目录下（../ 回到站点根），嵌在牌局页里时就是站点根（空前缀）
  const prefix = opts.prefix ?? '../';
  const dataUrl = opts.dataUrl || `${prefix}assets/data/pokedex.json`;
  const params = opts.params || new URLSearchParams(location.search);
  // 嵌入时由宿主决定加载界面何时收起、帧循环何时启动
  const manual = !!opts.manual;
  const onNavigate = opts.onNavigate || ((mode) => {
    location.href = mode === 'vault' ? '../vault/index.html' : '../index.html';
  });
  const $ = (id) => root.querySelector(`#${id}`);

  const bootEl = $('boot');
  const bootFill = $('bootFill');
  const bootText = $('bootText');
  const boot = bootEl ? bootEl.__pkBoot : null;
  const progress = (p, t) => {
    if (bootFill) bootFill.style.width = `${Math.round(p * 100)}%`;
    if (t && bootText) bootText.textContent = t;
  };

  $('toVault')?.addEventListener('click', (e) => { e.preventDefault(); onNavigate('vault'); });
  $('toGame')?.addEventListener('click', (e) => { e.preventDefault(); onNavigate('game'); });

  let shinyMode = false;
  const btnNormal = $('btnDexNormal');
  const btnShiny = $('btnDexShiny');
  const hostBody = root === document ? document.body : (root.host || document.body);
  const setShinyMode = (on, quiet = false) => {
    const next = !!on;
    if (next === shinyMode && !quiet) return;
    shinyMode = next;
    btnNormal?.classList.toggle('is-on', !shinyMode);
    btnNormal?.setAttribute('aria-pressed', String(!shinyMode));
    btnShiny?.classList.toggle('is-on', shinyMode);
    btnShiny?.setAttribute('aria-pressed', String(shinyMode));
    hostBody?.classList?.toggle('is-shiny', shinyMode);
    if (stage) stage.setShiny(shinyMode);
    if (!quiet) {
      if (shinyMode) {
        sfx('shine', 1.44);
        post?.pulse?.(0.95);
      } else {
        sfx('off');
      }
    }
  };
  btnNormal?.addEventListener('click', () => setShinyMode(false));
  btnShiny?.addEventListener('click', () => setShinyMode(true));

  const canvas = $('stage');
  let stage = null;
  let post = null;
  let ui = null;
  let N = 0;
  let pos = 0;
  let target = 0;
  let lastInput = 0;
  let index = -1;
  let loaded = false;
  let active = false;
  let raf = 0;
  let last = performance.now();
  let pendingSince = 0;
  const phone = globalThis.__PK_MOBILE_LANDSCAPE;
  const budget = phone ? new PhoneFrames() : null;
  const status = phone ? document.createElement('div') : null;
  if (phone) {
    status.setAttribute('role', 'status');
    status.hidden = true;
    status.style.cssText = 'position:absolute;z-index:35;pointer-events:none;left:50%;top:11%;transform:translateX(-50%);font:13px monospace;letter-spacing:.08em;padding:7px 12px;background:#081020df;color:#ffe2a7';
    (root === document ? document.body : root).append(status);
  }

  // 目标模型准备好后才移动展台和切换名称，远距离点选跳过尚未加载的中间展台。
  function moveToModel(now, dt) {
    const next = mod(Math.round(target), N);
    if (!stage.requestPhoneModel(next)) {
      pendingSince ||= now;
      if (now - pendingSince > 220) {
        const text = stage.stages.get(next)?.retryAt ? '加载未完成，正在重试…' : '正在读取 3D 模型…';
        if (status.textContent !== text) status.textContent = text;
        status.hidden = false;
      }
      pos += (Math.round(pos) - pos) * (1 - Math.exp(-dt * 16));
      return;
    }
    pendingSince = 0;
    if (!status.hidden) status.hidden = true;
    if (Math.abs(Math.round(target) - Math.round(pos)) > 1) pos = target;
    else pos += (target - pos) * (1 - Math.exp(-dt * 12));
  }

  // 走最短环路径跳到第 i 只（首尾相接：#50 再往下就是 #1）
  function goTo(i) {
    const base = Math.round(target);
    target = base + wrapDiff(mod(i, N) - base, N);
    lastInput = performance.now();
    if (phone) stage.requestPhoneModel(mod(Math.round(target), N));
  }

  // ---- 滚轮：连续带动模型/信息/圆形阵列，停下后吸附到最近一只 ----
  host.addEventListener('wheel', (e) => {
    if (!loaded) return;
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 33;
    else if (e.deltaMode === 2) dy *= 400;
    target += (dy / 120) * 0.5;
    lastInput = performance.now();
  }, { passive: false });

  host.addEventListener('keydown', (e) => {
    if (!loaded) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowRight' || k === 'PageDown' || k === ' ') {
      e.preventDefault(); goTo(mod(Math.round(target) + 1, N));
    } else if (k === 'ArrowUp' || k === 'ArrowLeft' || k === 'PageUp') {
      e.preventDefault(); goTo(mod(Math.round(target) - 1, N));
    } else if (k === 'Home') { goTo(0); }
    else if (k === 'End') { goTo(N - 1); }
  });

  let touchY = null;
  host.addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
  host.addEventListener('touchmove', (e) => {
    if (!loaded || touchY === null) return;
    const y = e.touches[0].clientY;
    target += (touchY - y) / 260;
    touchY = y;
    lastInput = performance.now();
  }, { passive: true });
  host.addEventListener('touchend', () => { touchY = null; lastInput = performance.now(); });

  let drag = null;
  host.addEventListener('pointermove', (e) => {
    if (!stage) return;
    stage.setPointer((e.clientX / window.innerWidth) * 2 - 1, -((e.clientY / window.innerHeight) * 2 - 1));
    if (!drag || e.pointerId !== drag.id) return;
    // 拖动只更新视角，按下和松开各自负责一次音效。
    stage.dragBy((e.clientX - drag.x) / window.innerWidth, (e.clientY - drag.y) / window.innerHeight);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });

  // ---- 左键按住拖拽：小幅环绕镜头（只对鼠标生效，避免和触屏滚动打架）----
  canvas.addEventListener('pointerdown', (e) => {
    if (!stage || e.pointerType !== 'mouse' || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    stage.setDragging(true);
    sfx('pick',.83);
    canvas.classList.add('is-dragging');
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 捕获失败不影响拖拽 */ }
  });
  const endDrag = (e) => {
    if (!drag || (e && e.pointerId !== undefined && e.pointerId !== drag.id)) return;
    drag = null;
    if (stage) stage.setDragging(false);
    sfx('drop',.83);
    canvas.classList.remove('is-dragging');
  };
  host.addEventListener('pointerup', endDrag);
  host.addEventListener('pointercancel', endDrag);
  // 指针捕获丢了（拖到窗口外松开、切换窗口等）也收尾，避免卡在拖拽状态。
  canvas.addEventListener('lostpointercapture', () => endDrag(null));

  function resize() {
    if (!stage) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    stage.resize(w, h);
    post.setSize(stage.quality.level);
    ui.layout();
  }
  window.addEventListener('resize', resize);

  function frame(now) {
    raf = 0;
    if (!active) return;
    if (globalThis.__PK_MOBILE_LANDSCAPE && (document.hidden || !budget.due(now))) {
      raf = requestAnimationFrame(frame);
      return;
    }
    const elapsed = Math.max(0, (now - last) / 1000);
    const qualityChanged = stage.quality.sample(elapsed);
    if (qualityChanged || (phone && stage.quality.mode === 'auto' && budget.sample(elapsed))) {
      if (phone) stage.phoneLevel = budget.level;
      stage.resize(innerWidth, innerHeight);
      post.setSize(stage.quality.level);
    }
    const dt = Math.min(0.05, elapsed);
    last = now;
    const time = now / 1000;

    // 停下后吸附到最近一只：磁吸式缓动，不是一步跳到位
    if (now - lastInput > 140) {
      const s = Math.round(target);
      if (s !== target) {
        target += (s - target) * (1 - Math.exp(-dt * 14));
        if (Math.abs(s - target) < 0.002) target = s;
      }
    }
    // Keep navigation responsive after a slow texture upload without
    // advancing skeleton animation by a large step.
    if (phone) moveToModel(now, Math.min(.12, elapsed));
    else pos += (target - pos) * (1 - Math.exp(-dt * 9.5));
    if (Math.abs(target - pos) < 0.0005) pos = target;

    // 循环域：位置越界就整体平移一个周期（所有布局都按环差计算，视觉上无跳变）
    if (pos >= N) { pos -= N; target -= N; }
    else if (pos < 0) { pos += N; target += N; }

    const idx = mod(Math.round(pos), N);
    if (idx !== index) {
      if (index >= 0 && active) sfx('dial', .9 + (idx%5)*.045);
      index = idx;
      ui.activate(idx);
      stage.setCurrent(idx);
      post.pulse(0.85);
    }

    stage.update(dt, time, pos);
    ui.updateDeck(pos);
    ui.updateDial(pos, dt);
    stage.renderReflection();
    post.render(dt, time);
    raf = requestAnimationFrame(frame);
  }

  // 显示：立刻渲染一帧（隐藏期间画布内容可能已经丢了），再接上帧循环
  function show() {
    if (active || !loaded) return;
    active = true;
    bgm.setScene('dex');
    bgm.setTrack('dex');
    stage.quality.sample(0);
    resize();
    last = performance.now();
    frame(last);
  }

  // 隐藏：停掉帧循环，资源留在内存里，下次 show() 直接接着画
  function hide() {
    const wasActive = active;
    active = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (phone && wasActive && stage) stage.suspendPhone();
  }

  // 加载：数据 → 舞台 → 界面 → 当前与相邻两只的模型。失败不缓存：下次打开重试
  let readyPromise = null;
  const load = () => {
    if (!readyPromise) {
      readyPromise = (async () => {
        let data;
        try {
          progress(0.15, '正在读取图鉴数据…');
          const res = await fetch(dataUrl);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          data = await res.json();
          // 资源和数据都以站点根为基准（独立页在 dex/ 目录下，嵌在牌局页里时前缀为空）
          for (const d of data) {
            if (d.image && !/^(https?:|\.\.?\/|\/)/.test(d.image)) d.image = `${prefix}${d.image}`;
            if (d.model && !/^(https?:|\.\.?\/|\/)/.test(d.model)) d.model = `${prefix}${d.model}`;
          }
        } catch (err) {
          if (bootText) bootText.textContent = 'DATA MISSING · 无法读取图鉴数据';
          console.error(err);
          throw err;
        }
        if (!Array.isArray(data) || !data.length) {
          if (bootText) bootText.textContent = 'EMPTY DATA';
          throw new Error('EMPTY DATA');
        }

        stage = new Stage(canvas, data);
        stage.quality.mount($('shinySwitch'), btnNormal);
        stage.probe = params.has('probe');
        N = data.length;
        const start = clamp(parseInt(params.get('i') || '0', 10) || 0, 0, N - 1);
        // Prioritize the visible model over the carousel's thumbnail requests.
        if (phone) stage.requestPhoneModel(start);
        post = new PostFX(stage.renderer, stage.scene, stage.camera);
        ui = new UI(data, { onPick: (i) => goTo(i), root });
        pos = start;
        target = start;
        resize();

        progress(0.55, '正在加载模型…');
        try {
          if (phone) {
            stage.requested = start;
            while (!(await stage.ensure(start))?.ready) {
              progress(.65, '3D 模型未加载完成，正在重试…');
              await new Promise(resolve => setTimeout(resolve, 1600));
            }
          } else {
            await stage.ensure(start);
            await Promise.all([stage.ensure(mod(start + 1, N)), stage.ensure(mod(start - 1, N))]);
          }
        } catch (err) {
          console.warn('preload failed', err);
        }
        progress(1, '准备就绪');
        loaded = true;
        window.__DEX_READY = true;
        // 调试入口
        window.__dex = {
          data, stage, ui, post, goTo, N, wrapDiff, mod, setShinyMode,
          get shinyMode() { return shinyMode; },
          get pos() { return pos; }, get index() { return index; },
        };
        return true;
      })().catch((err) => {
        readyPromise = null; // 失败不缓存：下次点击重试
        throw err;
      });
    }
    return readyPromise;
  };
  const ready = load();

  if (!manual) {
    ready.then(() => {
      setTimeout(() => { if (boot) boot.hide(); else if (bootEl) bootEl.classList.add('is-done'); }, 260);
      show();
    }).catch(() => { /* 错误信息已经写在加载界面上 */ });
  }

  return {
    ready,
    // 宿主：打开时等加载完成（已经加载过就直接返回；失败过就重试）
    open: () => load(),
    show,
    hide,
    get loaded() { return loaded; },
  };
}

// 独立页面：直接启动
if (document.querySelector('#boot[data-boot="dex"]')) createDexApp();
