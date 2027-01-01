// 图鉴 / 卡牌藏馆：嵌在牌局页里的两个子应用
// - 不再跳转网页：两个子页各自装进一个 Shadow DOM（样式隔离），整屏盖在牌局之上
// - 首次打开牌局不加载它们；牌局空闲时在后台按 卡包（轻量段）→ 图鉴 → 展厅 的顺序预加载
// - 点按钮时如果已经加载好：加载界面快速重播一遍（进度条走满）后直接进入，不再下载
// - 资源加载后常驻内存；子页不可见时停掉帧循环，输入事件也收不到（挂在宿主元素上）

// 已经加载过再打开时，进度条重播的时长（毫秒）
import { shouldRedeal } from './round-state.js';
import { sfx, setCardViewing } from '../lib/sfx.js';
import { bgm } from '../lib/bgm.js?v=43';
const REPLAY_MS = globalThis.__PK_MOBILE_LANDSCAPE ? 0 : 280;
// 后台预加载各阶段要求的「多久没有操作」（毫秒）：越重的阶段越要多等一会儿。
// 卡包（轻量段）不在表里：牌局一能玩就开始在后台加载，点「卡包」总是一步打开。
const IDLE_MS = { dex: 6000, gallery: 12000 };

// 等浏览器把刚才的 DOM 变化画出来（两帧就够）。标签页在后台时 rAF 不触发，给一个超时兜底。
const painted = () => Promise.race([
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  new Promise((resolve) => setTimeout(resolve, 150)),
]);

const PAGE_DEFS = {
  dex: {
    hostId: 'dexApp',
    html: '../../dex/index.html?v=49',
    module: '../../dex/src/main.js?v=49',
    factory: 'createDexApp',
    // 图鉴页的资源地址按「页面所在目录」写的（../）；嵌在牌局页里时改成站点根
    opts: () => ({
      prefix: '',
      dataUrl: new URL('../../assets/data/pokedex.json', import.meta.url).href,
    }),
  },
  vault: {
    hostId: 'vaultApp',
    html: '../../vault/index.html?v=50',
    module: '../../vault/src/main.js?v=50',
    factory: 'createVaultApp',
    opts: () => ({}),
  },
};

// 把子页自己的样式表改成 Shadow DOM 里可用的写法：
//   html / body / :root → :host（body.is-ready → :host(.is-ready)）；
//   url() 的相对地址 → 绝对地址（样式是内联注入的，基准不再是样式表文件）。
// 独立页面用的还是原文件，这里只处理注入到 ShadowRoot 的那份。
export function scopeCss(text, baseUrl) {
  let out = text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => {
    if (/^(data:|https?:|\/\/|#)/i.test(u)) return m;
    try { return `url("${new URL(u, baseUrl).href}")`; } catch { return m; }
  });
  out = out.replace(/(^|[\s,}>])(?:html|body)((?:[:.][\w-]+(?:\([^()]*\))?)*)/g, (m, pre, rest) => `${pre}:host(${rest})`);
  out = out.replace(/:root\b/g, ':host');
  if (typeof window !== 'undefined' && window.__PK_MOBILE_LANDSCAPE) {
    out = out.replace(/(-?(?:\d+\.?\d*|\.\d+))(?:d|s|l)?(vw|vh|vmin|vmax)\b/gi, (_, n, u) => `calc(${n} * var(--ml-${u.toLowerCase()}))`);
  }
  return out;
}

class Page {
  constructor(name, def, pages) {
    this.name = name;
    this.def = def;
    this.pages = pages;
    this.el = document.getElementById(def.hostId);
    if (typeof window !== 'undefined' && window.__PK_MOBILE_LANDSCAPE) this.el.classList.add('ml-land');
    if (globalThis.__PK_IOS) this.el.classList.add('ml-ios');
    // 让宿主元素能拿到键盘焦点：键盘事件要经过它才到得了子页
    this.el.tabIndex = -1;
    this.shadow = null;
    this.boot = null;
    this.app = null;
    this.mountPromise = null;
    this.appPromise = null;
  }

  get mounted() { return !!this.shadow; }

  // 挂载：取回子页的 HTML 与样式表，装进 Shadow DOM，接管它自己的加载界面。只做一次。
  mount() {
    if (!this.mountPromise) {
      this.mountPromise = this._mount().catch((err) => {
        this.mountPromise = null; // 失败不缓存：下次点击重试
        throw err;
      });
    }
    return this.mountPromise;
  }

  async _mount() {
    if (!window.PKBoot) throw new Error('加载界面脚本（assets/boot/boot.js）没有加载');
    const pageUrl = new URL(this.def.html, import.meta.url).href;
    const res = await fetch(pageUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const shadow = this.el.shadowRoot || this.el.attachShadow({ mode: 'open' });
    if (shadow.childNodes.length) shadow.replaceChildren();
    // Keep the cascade order even when fetching a phone page in parallel.
    const links = [...doc.querySelectorAll('link[rel="stylesheet"]')];
    const readStyle = async link => {
      const url = new URL(link.getAttribute('href'), pageUrl).href;
      const result = await fetch(url);
      if (!result.ok) throw new Error('HTTP ' + result.status + ': ' + url);
      return [url, await result.text()];
    };
    const sheets = await Promise.all(links.map(readStyle));
    for (const style of doc.querySelectorAll('style')) sheets.push([pageUrl, style.textContent]);
    for (const [url, css] of sheets) {
      const el = document.createElement('style');
      el.textContent = scopeCss(css, url);
      shadow.appendChild(el);
    }
    // body 里的节点（跳过脚本 / 样式 / 外链）搬进 Shadow DOM
    const frag = document.createDocumentFragment();
    for (const node of [...doc.body.childNodes]) {
      if (node.nodeType === Node.ELEMENT_NODE && /^(SCRIPT|STYLE|LINK)$/.test(node.tagName)) continue;
      frag.appendChild(document.importNode(node, true));
    }
    shadow.appendChild(frag);
    this.boot = window.PKBoot.create(shadow, shadow.querySelector('#boot'));
    this.shadow = shadow;
  }

  // 创建子应用：import 子页模块（它不会自己启动），调用工厂。只做一次。
  ensureApp() {
    if (!this.appPromise) {
      this.appPromise = (async () => {
        const moduleURL = new URL(this.def.module, import.meta.url).href;
        const loadPage = this.mount();
        const [, mod] = await Promise.all([loadPage, import(moduleURL)]);
        const app = mod[this.def.factory]({
          root: this.shadow,
          host: this.el,
          manual: true,
          onNavigate: (mode) => this.pages.navigate(mode),
          ...this.def.opts(),
        });
        this.app = app;
        return app;
      })().catch((err) => {
        this.appPromise = null; // 失败不缓存：下次点击重试
        throw err;
      });
    }
    return this.appPromise;
  }

  // 这次打开需要的资源是不是已经在内存里（是的话走「快速重播加载界面」）
  isReady() {
    const app = this.app;
    if (!app) return false;
    return app.loaded;
  }
}

export class Pages {
  constructor(game) {
    this.game = game;
    this.layer = document.getElementById('pageLayer');
    this.loading = document.getElementById('pageLoading');
    this.loadingText = document.getElementById('pageLoadingText');
    this.pages = {};
    for (const [name, def] of Object.entries(PAGE_DEFS)) this.pages[name] = new Page(name, def, this);
    this.current = null;
    this.token = 0;
    this.gameReadyAt = 0;
    this.lastInput = performance.now();
    this.preloading = null;
    this.timer = 0;
    this.started = { light: false, dex: false, gallery: false };
    // 任何操作都算「不空闲」
    const mark = () => { this.lastInput = performance.now(); };
    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      window.addEventListener(type, mark, { capture: true, passive: true });
    }
  }

  // ================================================================== 打开 / 关闭
  async open(name, opts = {}) {
    const page = this.pages[name];
    if (!page) return;
    const token = ++this.token;
    const game = this.game;
    this.current = name;
    game.pageMode = name;
    const returnLabel = game.lobby ? '返回主页' : '返回牌局';
    if (game.lobby) game.lobby.root.inert = true;
    game.paused = true;
    if (globalThis.__PK_MOBILE_LANDSCAPE) {
      if (!document.body.classList.contains('subpage-open')) game.scene?.post?.suspendPhone();
      document.body.classList.add('subpage-open');
    }
    setCardViewing(name === 'vault');
    const nextScene = name === 'dex' ? 'dex' : (opts.binder || opts.album ? 'binder' : 'vault');
    bgm.setScene(nextScene);
    bgm.setTrack(name === 'dex' ? 'dex' : 'vault');
    this.layer.classList.remove('hidden');
    this.layer.setAttribute('aria-hidden', 'false');
    this.loadingText.textContent = name === 'dex' ? '正在打开宝可梦图鉴…' : (opts.album ? '正在打开收藏图册…' : opts.binder ? '正在打开卡包…' : '正在打开卡牌藏馆…');
    this.loading.classList.remove('ready');
    this.loading.querySelector('.load-actions')?.remove();
    this.loading.classList.toggle('vault-wait', name === 'vault');
    try {
      const app = await page.ensureApp();
      if (token !== this.token) return;
      // 只显示这一个子页，其余的收起来（帧循环也停掉）
      for (const p of Object.values(this.pages)) {
        if (p === page || p.el.hidden) continue;
        p.el.hidden = true;
        if (p.app) p.app.hide();
      }
      app.returnLabel = returnLabel;
      for (const button of page.shadow.querySelectorAll('#toGame,#btnReturnGame,#binderReturnGame,.vault-recovery button:last-child')) {
        button.setAttribute('aria-label', returnLabel);
        const label = button.querySelector('.to-cards-text') || button;
        for (const n of label.childNodes) if (n.nodeType === 3 && n.textContent.trim().startsWith('返回')) n.textContent = returnLabel;
      }
      page.el.hidden = false;
      this.loading.classList.add('ready'); // 接下来由子页自己的加载界面接手
      if (name === 'vault') {
        // Even a hot renderer may still need a different card, model or binder.
        // Only the vault's completed first frame can release its loading screen.
        if (!await app.open(opts) || token !== this.token) return;
        page.el.focus({ preventScroll: true });
      } else if (page.isReady()) {
        // 资源已经在内存里：加载界面立刻亮出来（进度条从 0 开始），画面在它后面摆好，再快速走满
        // 先让浏览器把加载界面画出来，再去渲染第一帧：show() 是同步渲染，慢了的话加载界面正好盖住这一帧，
        // 不会先露出界面再闪一下加载条
        const replay = REPLAY_MS ? page.boot.replay(REPLAY_MS) : Promise.resolve();
        await painted();
        await app.open(opts);
        if (token !== this.token) return;
        app.show();
        page.el.focus({ preventScroll: true });
        await replay;
      } else {
        // 还没加载（或后台正在加载）：加载界面显示真实进度，等的是同一个 Promise
        page.boot.show();
        await app.open(opts);
        if (token !== this.token) return;
        app.show();
        page.el.focus({ preventScroll: true });
        page.boot.hide();
      }
      if (token === this.token && name === 'dex') sfx('materialize',1.04);
    } catch (err) {
      if (token !== this.token) return;
      sfx('invalid');
      console.error('[pages] 打开失败', name, err);
      this.loading.classList.remove('ready', 'vault-wait');
      this.loadingText.textContent = '加载未完成，请检查网络';
      const actions = document.createElement('div');
      actions.className = 'load-actions';
      for (const [label, fn] of [['重试', () => this.open(name, opts)], [returnLabel, () => this.close()]]) {
        const button = document.createElement('button');
        button.className = 'btn';
        button.textContent = label;
        button.onclick = fn;
        actions.append(button);
      }
      this.loading.append(actions);
    }
  }

  close({ redeal = true } = {}) {
    this.token++;
    const wasOpen = !!this.current;
    for (const p of Object.values(this.pages)) {
      p.el.hidden = true;
      if (p.app) p.app.hide();
    }
    this.current = null;
    if (globalThis.__PK_MOBILE_LANDSCAPE) document.body.classList.remove('subpage-open');
    setCardViewing(false);
    this.layer.classList.add('hidden');
    this.layer.setAttribute('aria-hidden', 'true');
    this.loading.classList.remove('ready');
    if (!wasOpen) return;
    sfx('settle',1.2);
    const game = this.game;
    game.pageMode = null;
    game.paused = false;
    game.clockLast = performance.now();
    if (game.lobby) {
      game.lobby.root.inert = false;
      game.lobby.refresh();
    }
    if (!game.lobby && redeal && shouldRedeal(game)) {
      // 只在真正回到牌桌时开新局。子页面之间的跳转不发牌。
      void game.startRound(false);
    } else {
      game.syncDuelBgm?.();
    }
  }

  // 子页里的「卡牌藏馆 / 图鉴 / 返回牌局」
  navigate(mode) {
    if (mode === 'game') this.close();
    else if (mode === 'dex' || mode === 'vault') this.open(mode);
  }

  // ================================================================== 空闲预加载
  // 牌局启动完成后调用：桌面端按空闲时间在后台预加载；手机端改为点选时按需加载，
  // 避免同时常驻多个 WebGL 上下文与大贴图抢占显存导致对局卡顿或崩溃
  gameReady() {
    this.gameReadyAt = performance.now();
    this.lastInput = this.gameReadyAt;
    if (typeof window !== 'undefined' && window.__PK_MOBILE_LANDSCAPE) return;
    if (!this.timer) this.timer = setInterval(() => this.tickIdle(), 600);
  }

  nextStage() {
    if (!this.started.light) return 'light';
    if (!this.started.dex) return 'dex';
    if (!this.started.gallery) return 'gallery';
    return null;
  }

  tickIdle() {
    if (!this.gameReadyAt || this.current || this.preloading) return;
    // 收复流程（投球 → 冲印 UR 卡）进行中不抢资源
    if (this.game.captureBusy || this.game.pendingCapture) return;
    const stage = this.nextStage();
    if (!stage) {
      clearInterval(this.timer);
      this.timer = 0;
      return;
    }
    // 卡包（轻量段）不等空闲：牌局一能玩就在后台加载，点「卡包」总是一步打开；
    // 图鉴 / 展厅比较重，仍然只在没操作的时候加载
    if (stage !== 'light' && performance.now() - this.lastInput < IDLE_MS[stage]) return;
    this.preload(stage);
  }

  async preload(stage) {
    this.started[stage] = true;
    this.preloading = stage;
    const t0 = performance.now();
    try {
      if (stage === 'light') {
        const app = await this.pages.vault.ensureApp();
        await app.loadLight();
      } else if (stage === 'dex') {
        const app = await this.pages.dex.ensureApp();
        await app.open();
      } else {
        await this.pages.vault.app.loadGallery();
      }
      console.info(`[pages] 后台预加载完成：${stage}（${Math.round(performance.now() - t0)} ms）`);
    } catch (err) {
      // 失败不重试：下次点按钮时再加载一次
      console.warn(`[pages] 后台预加载失败：${stage}`, err);
    } finally {
      this.preloading = null;
    }
  }
}
