/* 手机端默认强制横屏（采用桌面端同款宽屏 UI，桌面网页端直接跳过、零影响）。
   - 触屏手机（pointer: coarse 或 Mobile UA 且短边 ≤ 768）：
     1) 竖持手机时自动将整页以等比缩放 + 顺时针旋转 90° 铺满屏幕，打开即横屏；
     2) 物理横持手机时取消旋转，仅按同比例铺满屏幕；
     3) 同步映射 innerWidth/innerHeight、Pointer/Mouse/Touch 坐标与 getBoundingClientRect，
        保证 3D WebGL 舞台、手牌扇面、射线拾取、卡牌拖拽与全部弹窗交互精准无偏差；
     4) 首次点击时尝试调用原生 screen.orientation.lock('landscape')（支持的安卓浏览器自动锁定横屏）。 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.__PK_MOBILE_LANDSCAPE) return;

  const uaMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  const coarse = !!window.matchMedia?.('(pointer: coarse)').matches;
  const realShort = Math.min(window.innerWidth, window.innerHeight);
  const standalone = navigator.standalone || window.matchMedia?.('(display-mode: standalone)').matches;
  const native = location.hostname === 'appassets.androidplatform.net' &&
    /PokeDuelOffline\//.test(navigator.userAgent || '');
  const isMobile = native || ((coarse || uaMobile) && realShort <= 768) || standalone && (coarse || uaMobile);
  if (!isMobile) return; // 桌面网页端零干预

  window.__PK_MOBILE_LANDSCAPE = true;
  window.__PK_NATIVE = native;

  // Some iOS versions reopen the saved URL instead of the manifest's start_url.
  if (!native && standalone && location.pathname === '/' && !navigator.serviceWorker?.controller &&
      !new URLSearchParams(location.search).has('online')) {
    location.replace('/install/?launch=1');
    return;
  }
  document.addEventListener('DOMContentLoaded', () => {
    const rules = document.querySelector('#modalRules .rules-body');
    if (native || !rules) return;
    const section = document.createElement('section');
    const link = document.createElement('a');
    link.href = '/install/?manage=1';
    link.style.cssText = 'display:inline-block;padding:6px 0;color:#ffdc96;text-underline-offset:4px';
    link.textContent = '离线资源 · 下载与更新';
    const hint = document.createElement('small');
    hint.textContent = '打开资源页会离开本局';
    hint.style.cssText = 'margin-left:12px;opacity:.7';
    section.append(link, hint);
    rules.prepend(section);
  }, { once: true });

  // DOM portraits use smaller variants. Fall back only once per failed URL.
  window.addEventListener('error', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.isConnected) return;
    const url = img.getAttribute('src') || '';
    const match = url.match(/\/mobile\/(art|thumbs)\/(\d+)\.webp$/);
    if (!match) return;
    img.onerror = null;
    img.src = match[1] === 'thumbs'
      ? '/mobile/art/' + match[2] + '.webp' : '/assets/official/' + match[2] + '.png';
  }, true);

  // 手机端自适应全屏横屏（不再强锁 16:9 留黑边，彻底消除边缘重绘闪烁；桌面网页端零干预）：
  // 基准逻辑高度 540px，宽度按手机实际横屏宽高比铺满全屏（16:9→960×540，20:9→1200×540）。
  const BASE_H = 540;
  const MIN_W = 960;

  const descW = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const descH = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  const rawW = () => (descW && descW.get ? descW.get.call(window) : document.documentElement.clientWidth);
  const rawH = () => (descH && descH.get ? descH.get.call(window) : document.documentElement.clientHeight);

  const st = {
    realW: rawW(),
    realH: rawH(),
    rot90: false,
    lw: MIN_W,
    lh: BASE_H,
    scale: 1,
  };

  // The landscape layout is scaled in CSS. Match the physical pixels of that
  // layout, not CSS pixels or the raw DPR, with a cap for high-density phones.
  window.__PK_PHONE_RATIO = (limit, pixels) => {
    const nativeScale = st.scale * (window.devicePixelRatio || 1);
    const budget = Math.sqrt(pixels / (st.lw * st.lh));
    return Math.min(limit, Math.max(1, nativeScale), budget);
  };

  function compute() {
    const rw = Math.max(1, rawW());
    const rh = Math.max(1, rawH());
    const rot90 = rh > rw;
    const landW = rot90 ? rh : rw;
    const landH = rot90 ? rw : rh;
    // 按手机横屏实际比例自适应满屏铺开，高度基准 540px、宽度不低于 960px
    const lh = Math.max(BASE_H, Math.round((MIN_W * landH) / landW));
    const lw = Math.round((lh * landW) / landH);
    const scale = landH / lh;
    st.realW = rw;
    st.realH = rh;
    st.rot90 = rot90;
    st.lw = lw;
    st.lh = lh;
    st.scale = scale;
  }

  function applyLayout() {
    compute();
    const html = document.documentElement;
    html.classList.add('ml-land');
    if (document.body) document.body.classList.add('ml-land');
    html.style.position = 'fixed';
    html.style.left = '50%';
    html.style.top = '50%';
    html.style.width = st.lw + 'px';
    html.style.height = st.lh + 'px';
    html.style.margin = '0';
    html.style.padding = '0';
    html.style.overflow = 'hidden';
    html.style.background = '#050508';
    html.style.boxShadow = 'none';
    html.style.transformOrigin = 'center center';
    html.style.transform = st.rot90
      ? `translate(-50%, -50%) rotate(90deg) scale(${st.scale})`
      : `translate(-50%, -50%) scale(${st.scale})`;
    // 向 CSS 提供横屏逻辑视口单位，替代竖持时仍按物理竖屏计算的 vw/vh/vmin/vmax
    html.style.setProperty('--ml-vw', (st.lw / 100).toFixed(4) + 'px');
    html.style.setProperty('--ml-vh', (st.lh / 100).toFixed(4) + 'px');
    html.style.setProperty('--ml-vmin', (Math.min(st.lw, st.lh) / 100).toFixed(4) + 'px');
    html.style.setProperty('--ml-vmax', (Math.max(st.lw, st.lh) / 100).toFixed(4) + 'px');
  }

  // 将同源样式表中的 vw/vh/vmin/vmax 重写为横屏逻辑视口变量（仅在手机端执行，不影响桌面网页端）
  const VP_RE = /(-?(?:\d+\.?\d*|\.\d+))(?:d|s|l)?(vw|vh|vmin|vmax)\b/gi;
  const patchedSheets = new WeakSet();

  function rewriteViewportUnits(val) {
    if (!val) return null;
    VP_RE.lastIndex = 0;
    if (!VP_RE.test(val)) return null;
    VP_RE.lastIndex = 0;
    return val.replace(VP_RE, (_, n, u) => `calc(${n} * var(--ml-${u.toLowerCase()}))`);
  }

  function patchStyleDecl(style) {
    if (!style) return;
    const updates = [];
    for (let i = 0; i < style.length; i++) {
      const prop = style[i];
      const val = style.getPropertyValue(prop);
      const next = rewriteViewportUnits(val);
      if (next !== null) updates.push([prop, next, style.getPropertyPriority(prop)]);
    }
    for (const [prop, next, prio] of updates) {
      try { style.setProperty(prop, next, prio); } catch {}
    }
  }

  function walkRules(ruleList) {
    if (!ruleList) return;
    for (let i = 0; i < ruleList.length; i++) {
      const rule = ruleList[i];
      if (rule.style) patchStyleDecl(rule.style);
      if (rule.cssRules && rule.cssRules.length) walkRules(rule.cssRules);
    }
  }

  function patchAllSheets() {
    const sheets = document.styleSheets;
    if (!sheets) return;
    for (let i = 0; i < sheets.length; i++) {
      const sheet = sheets[i];
      if (patchedSheets.has(sheet)) continue;
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      if (!rules) continue;
      walkRules(rules);
      patchedSheets.add(sheet);
    }
  }

  compute();

  // 虚拟视口尺寸，让 Three.js / 手牌扇面 / 气泡定位全部以横屏逻辑尺寸计算
  try {
    Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => st.lw });
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => st.lh });
  } catch {}

  // 物理屏幕坐标 → 横屏逻辑坐标
  function mapXY(px, py) {
    const cx = st.realW * 0.5;
    const cy = st.realH * 0.5;
    if (st.rot90) {
      return {
        x: (py - cy) / st.scale + st.lw * 0.5,
        y: (cx - px) / st.scale + st.lh * 0.5,
      };
    }
    return {
      x: (px - cx) / st.scale + st.lw * 0.5,
      y: (py - cy) / st.scale + st.lh * 0.5,
    };
  }

  function patchEventCoord(Proto) {
    if (!Proto) return;
    const dx = Object.getOwnPropertyDescriptor(Proto, 'clientX');
    const dy = Object.getOwnPropertyDescriptor(Proto, 'clientY');
    if (dx && dx.get && dy && dy.get) {
      Object.defineProperty(Proto, 'clientX', {
        configurable: true,
        get() { return mapXY(dx.get.call(this), dy.get.call(this)).x; },
      });
      Object.defineProperty(Proto, 'clientY', {
        configurable: true,
        get() { return mapXY(dx.get.call(this), dy.get.call(this)).y; },
      });
    }
  }
  patchEventCoord(window.MouseEvent && window.MouseEvent.prototype);
  patchEventCoord(window.PointerEvent && window.PointerEvent.prototype);
  patchEventCoord(window.Touch && window.Touch.prototype);

  // 将旋转/缩放后的物理 DOMRect 还原为横屏逻辑坐标系下的 DOMRect
  const origRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    const r = origRect.call(this);
    const cx = st.realW * 0.5;
    const cy = st.realH * 0.5;
    let x, y, w, h;
    if (st.rot90) {
      const l = (r.top - cy) / st.scale + st.lw * 0.5;
      const ri = (r.bottom - cy) / st.scale + st.lw * 0.5;
      const t = (cx - r.right) / st.scale + st.lh * 0.5;
      const b = (cx - r.left) / st.scale + st.lh * 0.5;
      x = Math.min(l, ri);
      y = Math.min(t, b);
      w = Math.abs(ri - l);
      h = Math.abs(b - t);
    } else {
      x = (r.left - cx) / st.scale + st.lw * 0.5;
      y = (r.top - cy) / st.scale + st.lh * 0.5;
      w = r.width / st.scale;
      h = r.height / st.scale;
    }
    return typeof DOMRect === 'function'
      ? new DOMRect(x, y, w, h)
      : { x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h };
  };

  applyLayout();
  patchAllSheets();
  document.addEventListener('DOMContentLoaded', () => {
    if (document.body) document.body.classList.add('ml-land');
    patchAllSheets();
  });
  window.addEventListener('load', patchAllSheets);
  if (typeof MutationObserver === 'function' && document.head) {
    new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeName === 'LINK') n.addEventListener('load', patchAllSheets, { once: true });
          if (n.nodeName === 'STYLE') patchAllSheets();
        }
      }
    }).observe(document.head, { childList: true });
  }
  window.addEventListener('resize', applyLayout, true);
  window.addEventListener('orientationchange', () => setTimeout(applyLayout, 60), true);

  // 首次交互时尝试原生横屏锁定（静默失败，不影响不支持该 API 的浏览器）
  const tryLock = () => {
    try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch {}
  };
  window.addEventListener('pointerdown', tryLock, { once: true, passive: true });
})();
