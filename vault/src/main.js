// CARD VAULT 入口：舞台、轮播展厅、聚焦模式、输入路由
// 两种用法：
//   1) 独立页面（vault/index.html）：模块末尾发现页面自带 #boot[data-boot="vault"] 就直接启动；
//   2) 嵌在牌局页里：宿主 import 本模块后调用 createVaultApp({ root, host, ... })，
//      root 是子页的 ShadowRoot，host 是宿主元素（输入事件挂在它上面，子页不可见时收不到输入）。
//      启动拆成两段：
//        loadLight()   数据 + 编号图标 + 离屏渲染器 + 卡面资源 + 收藏页缩略图 —— 卡包按钮一点即开；
//        loadGallery() 展厅舞台 / 830 张卡牌 / 3D 模型 / 后期 / 帧循环 —— 点「卡牌藏馆」或空闲时再加载。
//      两段都只跑一次，结果常驻内存；失败会清掉缓存的 Promise，下次点击重试。
import { setCardViewing } from '../../src/lib/sfx.js';
import { bgm } from '../../src/lib/bgm.js?v=43';
import { initDevMode } from '../../src/lib/devmode.js?v=2';
import * as THREE from 'three';
import { buildCards, typeInfo, defaultRank, rankList, variantTotal } from './data.js?v=2';
import { CardAssets, CardView, SETTING_DEFS } from './card.js?v=54';
import { loadRankIcons } from './frames.js?v=44';
import { BG_VERT, BG_FRAG } from './shaders.js?v=7';
import { PhoneFrames } from '../../mobile/frame-budget.js';
import { PhonePrints } from './phone-prints.js?v=47';
import { CrystalHud } from './crystal-hud.js';
import { UI } from './ui.js?v=54';
import { syncAlbum, unlockAlbum } from '../../src/lib/album.js?v=52';
import { Binder, createOffRenderer } from './binder.js?v=54';
import { clamp, lerp, damp, smoothDamp, smoothstep, wrapDiff, mod, ease, Tweens, loadStore, saveStore, mixHex } from './util.js?v=43';
import { CAPTURE_KEY, PACK_KEY, loadPack, loadCaptures, appendPackCard } from '../../src/lib/collection.js';
import { TRAINER_KEY } from '../../src/lib/trainer.js';

import { createRenderQuality, touchRenderer } from '../../src/lib/render-quality.js?v=52';
import { GalleryWindow, reachable, windowIndices } from './readiness.js?v=54';

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const FOV = 30;
const TAN = Math.tan((FOV * Math.PI) / 360);
const GALLERY_HINT = '滚轮切换卡牌 · 点击卡牌进入聚焦';
const FOCUS_HINT = '按住左键拖拽转动 · 点击卡牌翻面 · 点击空白处返回';

class App {
  constructor(opts = {}) {
    // root：独立页面是 document，嵌入时是子页的 ShadowRoot（所有 DOM 查找都限定在它里面）
    this.root = opts.root || document;
    // 输入事件挂在 host 上：独立页面是 window，嵌入时是宿主元素（子页隐藏时收不到任何输入）
    this.host = opts.host || window;
    // 嵌入时由宿主决定加载界面何时收起、帧循环何时启动
    this.manual = !!opts.manual;
    this.onNavigate = opts.onNavigate || ((mode) => {
      location.href = mode === 'dex' ? '../dex/index.html' : '../index.html';
    });
    this.$ = (id) => this.root.querySelector(`#${id}`);
    this.canvas = this.$('stage');
    this.bootEl = this.$('boot');
    this.boot = this.bootEl ? this.bootEl.__pkBoot : null;
    this.ui = new UI(this);
    this.crystalHud = new CrystalHud(this);
    this.tweens = new Tweens();
    this.params = opts.params || new URLSearchParams(location.search);
    this.store = loadStore();
    this.lightReady = false;
    this.galleryReady = false;
    this.lightPromise = null;
    this.galleryPromise = null;
    this.active = false;
    this.raf = 0;

    this.settings = {};
    this.values = {};
    const saved = this.store.settings || {};
    for (const d of SETTING_DEFS) {
      const s = saved[d.key];
      const min = d.min ?? 0;
      this.settings[d.key] = {
        // raw 参数（图层缩放 / 深度）没有开关，始终生效
        on: d.raw ? true : (s ? s.on !== false : true),
        value: s && typeof s.value === 'number' ? clamp(s.value, min, d.max) : d.def,
      };
      this.values[d.key] = this.settings[d.key].on ? this.settings[d.key].value : 0;
    }
    // 面板编辑的是草稿；只有点击「保存参数」后草稿才会写进 settings 并生效 / 持久化
    this.draft = {};
    for (const d of SETTING_DEFS) this.draft[d.key] = { ...this.settings[d.key] };
    this.dirty = false;
    this.rarityOverride = this.store.rarityOverride || {};
    // 展厅里每只宝可梦当前显示的斗地主编号：键为 `${id}:${稀有度}`
    this.rankOverride = this.store.rankOverride || {};
    // 卡包记录落盘（cardvault.pack.v1）：切到图鉴 / 刷新网页都保留，更新也保持存档。
    // this.packItems 只存「开包得到的卡」；收复的宝可梦每次启动从牌局记录里重新叠加，不会重复计数。
    // 注意别叫 this.pack —— 那是开包场景（PackScene）的实例
    this.packItems = [];
    this.owned = {};
    this.collection = [];
    this._lastAcquireT = 0;
    this.binderOpen = false;
    this.panelOpen = this.store.panelOpen !== false;
    // 收复得到的卡牌默认以 3D 完整视差呈现
    this.mode3d = this.store.mode3d === undefined ? true : !!this.store.mode3d;

    this.mode = 'gallery';
    // 聚焦模式参数面板里临时切换的「✦ 闪光」预览开关：仅在聚焦页生效，退出聚焦自动还原，展厅主页绝不显示闪卡
    this.focusShiny = false;
    this.pos = 0;
    this.posVel = 0;
    this.target = 0;
    this.lastInput = 0;
    this.wheelAcc = 0;
    this.wheelAt = 0;
    this.focus = 0;
    this.panelShift = 0;
    this.index = -1;
    this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    // 拖拽时写入目标角度，松开后目标归零 → 卡牌立刻回正
    this.rot = { yaw: 0, pitch: 0, tyaw: 0, tpitch: 0, base: 0, baseTarget: 0 };
    this.drag = null;
    this.time = 0;
    this.last = performance.now();
    this.lightDir = new THREE.Vector3(-0.45, 0.55, 0.7).normalize();
    this.env = { time: 0, camera: null, lightDir: this.lightDir, values: this.values };
    this.bgA = new THREE.Color(0.1, 0.1, 0.14);
    this.bgB = new THREE.Color(0.06, 0.06, 0.1);
    this.bgTargetA = new THREE.Color();
    this.bgTargetB = new THREE.Color();
    this.raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this.pack = null;
    this.model3d = null;
    this.binder = new Binder(this);
    this.galleryWindow = new GalleryWindow(this);
    this.quality = createRenderQuality('vault');
    this.quality.mount(this.root.querySelector('.top-actions'), this.$('btnReturnGame'));
    this.openId = 0;
    this.opening = false;
    this.isMobile = touchRenderer;
    this.phone = !!globalThis.__PK_MOBILE_LANDSCAPE;
    this.frameBudget = this.phone ? new PhoneFrames() : null;
    this.inspectBudget = this.phone ? new PhoneFrames() : null;
    this.pixelRatio = this.phone ? this.phoneRatio() : this.quality.ratio(innerWidth, innerHeight);
    if (this.params.has('lowq')) this.pixelRatio = 1;
    this.fixedRot = this.params.has('yaw') || this.params.has('pitch');
    this.frame = this.frame.bind(this);
    this.bindNav();
    initDevMode();
    window.addEventListener('poke:collection', () => this.syncFromStore());
    window.addEventListener('storage', (ev) => {
      if (!ev.key || [PACK_KEY, CAPTURE_KEY, TRAINER_KEY].includes(ev.key)) this.syncFromStore();
    });
  }

  rarityOf(card) {
    const o = this.rarityOverride[card.id];
    // 大体型 / 小体型神兽没有 N、R：存下来的旧值也要按可用档过滤
    if (o !== undefined && card.rarities.includes(o)) return o;
    return card.rarity;
  }

  // 斗地主编号：每只宝可梦在每个稀有度下各自记一个当前编号，默认取第一个
  rankOf(card, rarity = this.rarityOf(card)) {
    return this.rankOverride[`${card.id}:${rarity}`] ?? defaultRank(card, rarity);
  }

  // 这一张卡（宝可梦 + 稀有度 + 编号 + 闪光标记）持有几张
  ownedCount(card, rarity, rank, shiny = false) {
    const k = rarity === 3 && shiny ? `${card.id}:${rarity}:${rank}:S` : `${card.id}:${rarity}:${rank}`;
    return this.owned[k] || 0;
  }

  // ---------- 启动（两段） ----------
  // 读落盘的卡包 + 牌局收复记录，叠成 owned / collection（收复的宝可梦还会带上稀有度 / 编号覆盖）。
  // 启动时跑一次；嵌在牌局页里时每次打开再跑一次（牌局里可能刚收复了宝可梦、或被对手抢走了卡）。
  loadCollection() {
    this.packItems = loadPack();
    this.owned = {};
    this.collection = [];
    this._lastAcquireT = 0;
    // 先把开包得到的卡入账，再叠加牌局收复的宝可梦
    for (const e of this.packItems) {
      const card = this.cards.find((c) => c.id === Number(e.id));
      if (!card) continue;
      const rarity = Number.isFinite(Number(e.r)) ? Number(e.r) : card.rarity;
      const rank = e.rank ?? defaultRank(card, rarity);
      const shiny = rarity === 3 && !!e.shiny;
      const key = shiny ? `${card.id}:${rarity}:${rank}:S` : `${card.id}:${rarity}:${rank}`;
      this.owned[key] = (this.owned[key] || 0) + 1;
      const t = Number(e.t) || 0;
      this.collection.push({ id: card.id, r: rarity, rank, shiny, t, uid: e.uid, locked: e.locked === true });
      this._lastAcquireT = Math.max(this._lastAcquireT, t);
    }
    // 读入牌局收复的宝可梦：每只都成为一张 UR（传说）卡牌（收复闪光宝可梦即为闪光 UR）
    this.captured = loadCaptures();
    const capturedSorted = this.captured.slice().sort((a, b) => (b.t || 0) - (a.t || 0));
    this.capturedSorted = capturedSorted;
    // 从旧到新写入覆盖：同一只宝可梦被多次收复时，以最近一次的编号为准
    const capturedAsc = capturedSorted.slice().reverse();
    for (const cap of capturedAsc) {
      const card = this.cards.find((c) => c.id === Number(cap.id));
      if (!card) continue;
      const rarity = 3;
      const rank = (cap.rank === '月' || cap.rank === '日') ? cap.rank : '日';
      const shiny = !!cap.shiny;
      this.rarityOverride[card.id] = rarity;
      this.rankOverride[`${card.id}:${rarity}`] = rank;
      const key = shiny ? `${card.id}:${rarity}:${rank}:S` : `${card.id}:${rarity}:${rank}`;
      this.owned[key] = (this.owned[key] || 0) + 1;
      const t = Number(cap.t) || Date.now();
      this.collection.push({ id: card.id, r: rarity, rank, shiny, t, captured: true, uid: cap.uid, locked: cap.locked === true });
      this._lastAcquireT = Math.max(this._lastAcquireT, t);
    }
    this.updateOwned();
  }

  // 宿主每次打开时调用：藏馆常驻内存，牌局里刚收复 / 被抢走的卡要重新对一遍落盘的记录
  syncFromStore() {
    if (!this.cards) return;
    // 稀有度 / 编号覆盖牌局页也会改（收复后同步成 UR），从落盘的偏好里重新读
    const store = loadStore();
    this.rarityOverride = store.rarityOverride || {};
    this.rankOverride = store.rankOverride || {};
    this.loadCollection();
    // 展厅里的卡牌视图按新的稀有度 / 编号重画（展厅主页始终不显示闪卡）
    if (this.views) {
      for (let i = 0; i < this.views.length; i++) {
        const card = this.cards[i];
        const rarity = this.rarityOf(card);
        const rank = this.rankOf(card, rarity);
        const v = this.views[i];
        const wantShiny = this.mode === 'focus' && i === this.index && rarity === 3 && this.focusShiny;
        if (v.rarity !== rarity || v.rank !== rank || v.shiny !== wantShiny) {
          v.setRarity(rarity, false, rank, wantShiny);
        }
      }
    }
    if (this.galleryReady && this.index >= 0) this.applyIndex(this.index, true);
    if (this.binderOpen && !this.opening) this.binder.render();
  }

  // 轻量段：数据、收藏记录、卡面资源、收藏页缩略图。卡包按钮只需要这一段。
  loadLight() {
    if (!this.lightPromise) {
      this.lightPromise = this._loadLight().catch((err) => {
        this.lightPromise = null; // 失败不缓存：下次点击重试
        throw err;
      });
    }
    return this.lightPromise;
  }

  async _loadLight() {
    const { ui } = this;
    try {
      ui.progress(0.12, '读取图鉴数据…');
      const res = await fetch('/assets/data/pokedex.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const dex = await res.json();
      this.cards = buildCards(dex);
      syncAlbum(this.cards);
      // 卡池总数：每只宝可梦 × 可用稀有度 × 该稀有度的编号数
      this.variantTotal = variantTotal(this.cards);
      const N = this.cards.length;
      this.loadCollection();
      // 默认首页展示最近收复的宝可梦；没有收复记录时展示水晶灯火灵（No.609）UR 卡
      const capturedSorted = this.capturedSorted;
      const defaultIdx = this.cards.findIndex((c) => c.id === 609);
      const latestCapturedIdx = capturedSorted.length
        ? this.cards.findIndex((c) => c.id === Number(capturedSorted[0].id))
        : -1;
      const iParam = parseInt(this.params.get('i'), 10);
      const start = this.params.has('i') && Number.isFinite(iParam)
        ? clamp(iParam, 0, N - 1)
        : (latestCapturedIdx >= 0 ? latestCapturedIdx : (defaultIdx >= 0 ? defaultIdx : 0));
      this.startIndex = start;
      this.pos = start;
      this.target = start;
      if (this.params.has('r') && !this.params.has('i')) {
        const r = clamp(parseInt(this.params.get('r'), 10) || 0, 0, 3);
        for (const c of this.cards) if (c.rarities.includes(r)) this.rarityOverride[c.id] = r;
      }

      ui.progress(0.32, '整理卡牌…');
      // 「日」「月」编号图标要在任何卡面文字绘制之前就绪
      await loadRankIcons();
      // 离屏渲染器：收藏页的缩略图 / 放大层用（展厅自己的渲染器等 loadGallery() 再建）
      this.offRenderer = globalThis.__PK_MOBILE_LANDSCAPE ? null : createOffRenderer();
      this.assets = new CardAssets(this.offRenderer, this.phone ? 11 : 24);
      if (globalThis.__PK_MOBILE_LANDSCAPE) await this.assets.initPhoneFrames();
      else this.assets.initFrames();
      this.updateOwned();
      this.lightReady = true;
      ui.progress(0.4, '冲印卡牌…');
      // 收藏页缩略图在后台预热，不阻塞：卡包按钮不等它；点开时已经出好的直接用，没出完的接着出
      if (!this.phone && !this.opening) this.binder.prewarm().catch((err) => console.warn('[card-vault] 缩略图预热失败', err));
    } catch (err) {
      console.error(err);
      ui.bootError(`启动失败：${err.message}`);
      throw err;
    }
  }

  // 展厅段：舞台、830 张卡牌、3D 模型、后期、事件与帧循环
  loadGallery() {
    if (!this.galleryPromise) {
      this.galleryPromise = this._loadGallery().catch((err) => {
        this.galleryPromise = null; // 失败不缓存：下次点击重试
        throw err;
      });
    }
    return this.galleryPromise;
  }

  async _loadGallery() {
    const { ui } = this;
    try {
      const stages = () => Promise.all([import('./post.js?v=52'), import('./model3d.js?v=54')]);
      const [, modules] = await Promise.all([this.loadLight(), stages()]);
      const start = this.startIndex;
      ui.progress(0.46, '搭建舞台…');
      // 后期 / 3D 模型 / 开包场景都是大块头：到这里才按需加载
      const [{ PostFX }, { ModelStage }] = modules;
      const near = [];
      // Overlap the first window with shader compilation. A capture deep
      // link should prioritise that exact card, not the default selection.
      const requested = this.cards.findIndex(c => c.id === Number(this.openIntent?.id));
      const centerIndex = requested < 0 ? start : requested;
      if (!this.openIntent?.pack && (this.opening || (!this.phone && !navigator.connection?.saveData))) {
        const focused = requested >= 0 || this.openIntent?.focus;
        const radius = focused ? 1 : this.isMobile ? 3 : 6;
        windowIndices(centerIndex, this.cards.length, radius).forEach((i, k) => {
          this.assets.ensureArt(this.cards[i], k).catch(() => {});
        });
      }
      if (this.phone) {
        // Start the worker and rasterize the first label before any GPU upload.
        // Otherwise the first text canvas can block on pending shader work.
        const center = this.cards[centerIndex], r = this.rarityOf(center);
        this.assets.ensureArt(center, 0).catch(() => {});
        this.assets.ensureText(center, r, 0, this.rankOf(center, r));
      }
      this.initStage(PostFX);
      this.model3d = new ModelStage(this);
      this.views = this.cards.map((card, i) => {
        const v = new CardView(this.assets);
        v.mesh.userData.index = i;
        const rarity = this.rarityOf(card);
        v.setCard(card, rarity, this.rankOf(card, rarity), true);
        v.addTo(this.scene);
        v.setVisible(false);
        return v;
      });

      ui.progress(0.52, '准备卡牌材质…');
      // Precompile one representative card, not every entry in the catalogue.
      const v = this.views[start];
      const target = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.post.scene);
      try {
        if (this.phone && !this.renderer.extensions.has('KHR_parallel_shader_compile')) {
          this.renderer.compile(v.holder, this.camera, this.scene);
        } else {
          near.push(this.renderer.compileAsync(v.holder, this.camera, this.scene));
          if (this.phone) near.push(this.post.primePhone(this.bg.material));
          else near.push(this.renderer.compileAsync(v.mirrorHolder, this.camera, this.scene));
        }
      } finally {
        this.renderer.setRenderTarget(target);
      }
      await Promise.all(near);
      ui.progress(0.58, '准备卡面…');
      ui.syncSettings(this.draft);
      ui.syncParamState(false);
      ui.sync3d(this.mode3d);
      this.bindEvents();
      this.applyIndex(start, true);
      this.updateOwned();
      this.galleryReady = true;
      ui.setReady();
    } catch (err) {
      console.error(err);
      ui.bootError(`启动失败：${err.message}`);
      throw err;
    }
  }

  start() {
    return this.open({ focus: this.params.has('focus'), binder: this.params.has('binder') || this.params.has('album') });
  }

  // Shared by direct URLs, the game, dex, binder and return from a pack.
  async open(opts = {}) {
    const id = ++this.openId;
    this.openIntent = opts;
    this.directJump = false;
    const current = () => this.openId === id;
    const warm = this.galleryReady || (opts.binder && this.lightReady);
    this.opening = true;
    this.galleryWindow.reset();
    this.drag = null;
    const recovery = this.bootEl.querySelector('.vault-recovery');
    recovery.hidden = true;
    this.boot.show();
    this.quality.sample(0);
    this.ui.progress(this.lightReady ? .4 : .04, '正在整理卡牌…');
    try {
      await nextFrame();
      if (!current()) return false;
      await (opts.binder ? this.loadLight() : this.loadGallery());
      if (!current()) return false;
      if (this.binderOpen) {
        this.binderOpen = false;
        this.binder.close();
        this.ui.setBinder(false);
      }
      if (this.mode === 'pack') {
        this.pack.exit();
        this.mode = 'gallery';
        this.ui.setMode('gallery', this.panelOpen);
        this.ui.setHint(GALLERY_HINT);
      }
      if (this.mode === 'focus' && (opts.id != null || opts.gallery || opts.binder)) this.exitFocus();
      if (this.manual) this.syncFromStore();
      this.assets.beginFrame();
      this.ui.progress(.6, '正在准备卡牌…');
      if (opts.binder) {
        this.binderOpen = true;
        this.ui.setBinder(true);
        await this.binder.open(p => {
          if (current()) this.ui.progress(.60 + p * .34);
        });
      } else if (opts.pack) {
        this.resize();
        await this.enterPack();
      } else {
        const target = opts.id == null ? -1 : this.cards.findIndex(c => c.id === Number(opts.id));
        const index = target >= 0 ? target : mod(Math.round(this.target), this.cards.length);
        this.pos = this.target = index;
        this.posVel = this.wheelAcc = 0;
        this.applyIndex(index, true);
        if (target >= 0 || opts.focus) this.enterFocus();
        this.focus = this.mode === 'focus' ? 1 : 0;
        this.panelShift = this.focus && this.panelOpen ? 1 : 0;
        this.rot.yaw = this.rot.pitch = this.rot.tyaw = this.rot.tpitch = this.rot.base = this.rot.baseTarget = 0;
        this.resize();
        const plan = this.galleryWindow.plan(index, this.radius(), !!this.focus && this.mode3d);
        this.ui.progress(.61, plan.model ? '加载立绘与 3D 模型…' : '冲印展厅卡牌…');
        const prepared = this.galleryWindow.prepare(plan, p => {
          if (current()) this.ui.progress(.61 + p * .31);
        });
        this.galleryWindow.prefetch();
        await prepared;
        if (!current()) return false;
        for (const i of plan.indices) {
          const v = this.views[i];
          v.setRarity(v.rarity, true, v.rank, v.shiny);
          v.flash = 0;
          v.readyFade = 1;
        }
      }
      if (!current()) return false;
      this.ui.progress(.96, '渲染首帧…');
      await nextFrame();
      if (!current()) return false;
      if (!this.binderOpen) {
        this.draw(0, 0);
        if (this.mode !== 'pack' && !this.views[this.index].ready) throw new Error('立绘未就绪');
        if (this.renderer.getContext().isContextLost()) throw new Error('图形上下文丢失');
        if (this.mode === 'focus' && this.mode3d &&
            (!this.model3d.ready || this.model3d.view !== this.views[this.index])) throw new Error('模型挂载未完成');
      }
      this.ui.progress(1, '就绪');
      await nextFrame();
      if (!current()) return false;
      this.opening = false;
      if (!this.active) this.show();
      else {
        setCardViewing(this.mode !== 'pack');
        this.syncBgm();
        this.startLoop();
      }
      if (warm) this.boot.hide(true);
      else this.ui.bootDone();
      return true;
    } catch (err) {
      if (!current()) return false;
      console.warn('[card-vault] 加载未完成', err);
      this.ui.type(this.ui.el.bootText, '加载失败，请重试', 10);
      recovery.hidden = false;
      const [retry, back] = recovery.querySelectorAll('button');
      retry.onclick = () => this.open(opts);
      back.onclick = () => this.onNavigate('game');
      return false;
    }
  }

  radius() {
    return this.mode === 'focus' && this.focus === 1 ? 0 : this.isMobile ? 3 : 6;
  }

  initStage(PostFX) {
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false, // The post-processing scene owns MSAA; the final output is a fullscreen quad.
      alpha: false,
      depth: !this.phone, stencil: !this.phone, // 3D 视差用模板缓冲把模型限制在卡牌窗口里
      powerPreference: 'high-performance',
    });
    if (!this.phone) renderer.setPixelRatio(this.pixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0x050507, 1);
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
    this.camera.position.set(0, 0, 9.6);
    this.env.camera = this.camera;

    const bgMat = new THREE.ShaderMaterial({
      vertexShader: BG_VERT,
      fragmentShader: BG_FRAG,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) },
        uColA: { value: new THREE.Color() },
        uColB: { value: new THREE.Color() },
        uCenter: { value: new THREE.Vector2(0.5, 0.52) },
        uTime: { value: 0 },
        uGlow: { value: 1 },
        uFloor: { value: 1 },
        uDim: { value: 1 },
        uPack: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
    this.bg.frustumCulled = false;
    this.bg.renderOrder = -1000;
    if (!this.phone) this.scene.add(this.bg);
    // 后期：辉光 / Halation / 色散 / 暗角 / 胶片颗粒（场景先画进线性 HDR 缓冲，再合成到画布）
    this.post = new PostFX(renderer);
    if (this.phone) this.printCache = new PhonePrints(renderer);
    this.resize();
  }

  phoneRatio() {
    if (this.params.has('lowq')) return 1;
    return this.quality.ratio(innerWidth, innerHeight, this.autoPhoneRatio());
  }

  autoPhoneRatio() {
    if (this.params.has('lowq')) return 1;
    if (globalThis.__PK_IOS) {
      if (this.mode === 'focus' && this.focus >= .76)
        return globalThis.__PK_PHONE_RATIO([1.72,1.5,1.28][this.inspectBudget.level], 1690000);
      return globalThis.__PK_PHONE_RATIO([1.16,1.04,.94][this.frameBudget.level], 880000);
    }
    // Size the intermediate scene independently of the visible canvas.
    if (this.mode === 'focus' && this.focus >= .76) {
      return globalThis.__PK_PHONE_RATIO([2.2,1.85,1.6][this.inspectBudget.level], 2580000);
    }
    const load = this.frameBudget.level;
    if (load) return globalThis.__PK_PHONE_RATIO(load === 1 ? 1.14 : 1, 820000);
    if (this.mode === 'pack') return globalThis.__PK_PHONE_RATIO(1.42, 1280000);
    return globalThis.__PK_PHONE_RATIO(1.30, 1090000);
  }

  setPhoneOutput(w, h) {
    // The wide gallery previously upscaled the final pass to the full inspection
    // resolution on every frame. Reserve that backing store for a close-up.
    const high = this.mode === 'focus' && this.focus >= .76;
    const scale = this.params.has('lowq') ? 1 : this.quality.mode !== 'auto' ? this.pixelRatio : globalThis.__PK_IOS
      ? globalThis.__PK_PHONE_RATIO(1.72, 1690000) : high
      ? globalThis.__PK_PHONE_RATIO(2.2, 2580000)
      : globalThis.__PK_PHONE_RATIO(1.58, 1440000);
    if (this.canvas.width !== Math.floor(w * scale) || this.canvas.height !== Math.floor(h * scale)
        || this.renderer.getPixelRatio() !== scale) {
      this.renderer.setDrawingBufferSize(w, h, scale);
    }
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.crystalHud.layout();
    // 记下已经适配过的尺寸：frame() 用它判断缓冲区是不是过期了
    if (this._w !== w || this._h !== h) this.endInspection();
    this._w = w;
    this._h = h;
    if (this.phone) {
      this.pixelRatio = this.phoneRatio();
      this.setPhoneOutput(w,h);
    } else {
      this.pixelRatio = this.params.has('lowq') ? 1 : this.quality.ratio(w, h);
      if (this.renderer.getPixelRatio() !== this.pixelRatio || this.canvas.width !== Math.floor(w * this.pixelRatio)
          || this.canvas.height !== Math.floor(h * this.pixelRatio)) this.renderer.setDrawingBufferSize(w, h, this.pixelRatio);
    }
    this.camera.aspect = w / h;
    this.camZ = {
      gallery: Math.max(9.6, 4.6 / this.camera.aspect / (2 * TAN)),
      focus: Math.max(8.4, 3.1 / this.camera.aspect / (2 * TAN)),
    };
    // Portrait: fit to the actual unobstructed viewport, including the HTML controls.
    this.portrait = null;
    if (this.phone && globalThis.__PK_IOS) {
      // Use the visible space between the info column and the craft controls.
      const fit = (left, right) => {
        const pixels = Math.min((w-left-right)*.95/2.5, (h-118)*.96/3.5);
        return { x:(left-right)/(2*w), y:0, z:.9+h/(2*TAN*pixels) };
      };
      this.portrait = {
        free: fit(222,222),
        panel: fit(222, Math.max(290,this.$('panel').offsetWidth)+36),
      };
    } else if (w < h) {
      const side = w >= 680;
      const panel = this.$('panel');
      const right = side ? w - panel.offsetLeft + 12 : 0;
      const top = Math.min(142, h * .17);
      const bottom = Math.min(183, h * .205);
      const fit = (cut, foot) => {
        const width = w - cut;
        const height = h - top - foot;
        const pixels = Math.min(width * .85 / 2.5, height * .92 / 3.5);
        return { x: -cut / (2*w), y: (foot - top) / (2*h), z: .9 + h / (2*TAN*pixels) };
      };
      this.portrait = {
        free: fit(0, bottom),
        panel: fit(right, side ? bottom : panel.offsetHeight + 77),
      };
    }
    this.camera.updateProjectionMatrix();
    this.bg.material.uniforms.uRes.value.set(w, h);
    if (this.post && !this.phone) this.post.setQuality(this.quality.level);
    if (this.post) this.post.setSize(w, h, this.pixelRatio);
  }

  // 顶栏的导航入口：轻量段一结束就绑好（卡牌藏馆视图里「返回牌局」被盖住，但「图鉴」等入口随时可能用到）
  bindNav() {
    const btnReturn = this.$('btnReturnGame');
    if (btnReturn) btnReturn.addEventListener('click', () => this.onNavigate('game'));
    const btnBinderReturn = this.$('binderReturnGame');
    if (btnBinderReturn) btnBinderReturn.addEventListener('click', () => this.onNavigate('game'));
    const btnDex = this.$('btnDex');
    if (btnDex) btnDex.addEventListener('click', (e) => { e.preventDefault(); this.onNavigate('dex'); });
    if (this.ui.el.btnBinder) this.ui.el.btnBinder.addEventListener('click', () => this.openBinder());
  }

  bindEvents() {
    const c = this.canvas;
    const host = this.host;
    window.addEventListener('resize', () => this.resize());
    c.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    c.addEventListener('pointermove', (e) => this.onPointerMove(e));
    c.addEventListener('pointerup', (e) => this.onPointerUp(e));
    c.addEventListener('pointercancel', (e) => this.onPointerUp(e, true));
    c.addEventListener('lostpointercapture', (e) => this.onPointerUp(e, true));
    host.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    host.addEventListener('keydown', (e) => this.onKey(e));
    host.addEventListener('contextmenu', (e) => e.preventDefault());

    const { ui } = this;
    ui.el.btnPanel.addEventListener('click', () => this.togglePanel());
    ui.el.btn3d.addEventListener('click', () => this.toggle3d());
    ui.el.btnReset.addEventListener('click', () => this.resetSettings());
    if (ui.el.btnSaveParams) ui.el.btnSaveParams.addEventListener('click', () => this.saveSettings());
    if (ui.el.btnCollect) {
      ui.el.btnCollect.addEventListener('click', () => {
        if (this.pack && this.pack.state === 'summary') this.pack.collect();
      });
    }
    ui.el.btnBack.addEventListener('click', () => this.goBack());
    ui.el.btnPack.addEventListener('click', () => this.openPack());
    ui.el.btnAgain.addEventListener('click', () => this.pack && this.pack.restart());
    if (ui.el.btnRevealAll) ui.el.btnRevealAll.addEventListener('click', () => this.pack && this.pack.revealAll());
    ui.el.btnDone.addEventListener('click', () => this.goBack());
  }

  // ---------- 状态 ----------
  persist() {
    // 只存界面偏好；卡包记录另存在 cardvault.pack.v1（见 addOwned / boot）
    saveStore({
      settings: this.settings,
      rarityOverride: this.rarityOverride,
      rankOverride: this.rankOverride,
      panelOpen: this.panelOpen,
      mode3d: this.mode3d,
    });
  }

  // 面板里的修改只写入草稿：不点「保存参数」就不会应用到卡牌，也不会持久化
  setSetting(key, patch) {
    Object.assign(this.draft[key], patch);
    this.dirty = true;
    this.ui.syncSettings(this.draft);
    this.ui.syncParamState(true);
  }

  // 保存参数：草稿写入生效设置并持久化
  saveSettings() {
    for (const d of SETTING_DEFS) this.settings[d.key] = { ...this.draft[d.key] };
    this.dirty = false;
    this.ui.syncSettings(this.draft);
    this.ui.syncParamState(false);
    this.persist();
    // 收藏页缩略图按当前工艺参数渲染：保存后清缓存，下次打开重新出图
    this.printCache?.clear();
    if (this.binder) this.binder.invalidate();
  }

  // 放弃未保存的修改：回到上次保存的参数
  discardDraft() {
    if (!this.dirty) return;
    for (const d of SETTING_DEFS) this.draft[d.key] = { ...this.settings[d.key] };
    this.dirty = false;
    this.ui.syncSettings(this.draft);
    this.ui.syncParamState(false);
  }

  // 恢复默认：重置草稿，仍需点击「保存参数」才生效
  resetSettings() {
    for (const d of SETTING_DEFS) this.draft[d.key] = { on: true, value: d.def };
    this.dirty = true;
    this.ui.syncSettings(this.draft);
    this.ui.syncParamState(true);
  }

  setRarityOverride(rarity, shiny = false) {
    const card = this.cards[this.index];
    if (!card) return;
    // 大体型 / 小体型神兽没有这一档
    if (!card.rarities.includes(rarity)) return;
    const isShiny = this.mode === 'focus' && rarity === 3 && !!shiny;
    this.focusShiny = isShiny;
    if (rarity === card.rarity) delete this.rarityOverride[card.id];
    else this.rarityOverride[card.id] = rarity;
    const rank = this.rankOf(card, rarity);
    this.views[card.index].setRarity(rarity, false, rank, isShiny);
    this.ui.syncRarity(rarity, card.rarities, isShiny);
    this.ui.syncRank(rank, rankList(rarity));
    this.ui.setInfo(card, rarity, this.ownedCount(card, rarity, rank, isShiny), isShiny, rank);
    this.persist();
  }

  // 展厅里切换当前稀有度下的斗地主编号
  setRankOverride(rank) {
    const card = this.cards[this.index];
    if (!card) return;
    const rarity = this.rarityOf(card);
    const list = rankList(rarity);
    if (!list.includes(rank)) return;
    const key = `${card.id}:${rarity}`;
    if (rank === list[0]) delete this.rankOverride[key];
    else this.rankOverride[key] = rank;
    const isShiny = this.mode === 'focus' && rarity === 3 && this.focusShiny;
    this.views[card.index].setRarity(rarity, false, rank, isShiny);
    this.ui.syncRank(rank, list);
    this.ui.setInfo(card, rarity, this.ownedCount(card, rarity, rank, isShiny), isShiny, rank);
    this.persist();
  }

  addOwned(card, rarity = card.rarity, rank = defaultRank(card, rarity), shiny = false) {
    const isShiny = rarity === 3 && !!shiny;
    const key = isShiny ? `${card.id}:${rarity}:${rank}:S` : `${card.id}:${rarity}:${rank}`;
    const isNew = !this.owned[key];
    this.owned[key] = (this.owned[key] || 0) + 1;
    // 记下每一张的获得时间（严格递增，快速连开也不会同时间戳）
    const t = Math.max(Date.now(), this._lastAcquireT + 1);
    this._lastAcquireT = t;
    const entry = isShiny ? { id: card.id, r: rarity, rank, shiny: true, t } : { id: card.id, r: rarity, rank, t };
    this.collection.push(entry);
    // 卡包落盘：切到图鉴 / 刷新网页都还在
    this.packItems.push(entry);
    if (!appendPackCard(entry)) this.ui.setHint('本地存储不可用，未能保存新卡牌');
    else Object.defineProperty(entry, 'albumFirst', { value: unlockAlbum(entry) });
    this.persist();
    this.updateOwned();
    return isNew;
  }

  updateOwned() {
    // 收藏按「宝可梦 + 稀有度 + 编号」这一张卡计数
    const count = Object.keys(this.owned).filter((k) => this.owned[k] > 0).length;
    this.ui.setOwned(count, this.variantTotal || this.cards.length);
  }

  goTo(i) {
    const N = this.cards.length;
    const base = Math.round(this.target);
    this.target = base + wrapDiff(mod(i, N) - base, N);
    this.directJump = Math.abs(this.target - this.pos) > 7;
    this.lastInput = performance.now();
  }

  applyIndex(i, force = false) {
    if (i === this.index && !force) return;
    // 切换卡牌或处于展厅主页时重置临时闪光预览，保证主页绝不显示闪卡
    if (this.mode !== 'focus' || i !== this.index) {
      if (this.focusShiny && this.views?.[this.index]?.shiny) {
        const prev = this.cards[this.index];
        if (prev) {
          const pr = this.rarityOf(prev);
          this.views[this.index].setRarity(pr, true, this.rankOf(prev, pr), false);
        }
      }
      this.focusShiny = false;
    }
    this.index = i;
    const card = this.cards[i];
    const rarity = this.rarityOf(card);
    const rank = this.rankOf(card, rarity);
    const isShiny = this.mode === 'focus' && rarity === 3 && this.focusShiny;
    if (this.views?.[i] && this.views[i].shiny !== isShiny) {
      this.views[i].setRarity(rarity, true, rank, isShiny);
    }
    this.ui.setInfo(card, rarity, this.ownedCount(card, rarity, rank, isShiny), isShiny, rank);
    this.ui.syncRarity(rarity, card.rarities, isShiny);
    this.ui.syncRank(rank, rankList(rarity));
    this.bgTargetA.set(card.color);
    this.bgTargetB.set(card.color2);
    this.ui.setAccent(typeInfo(card.types[0].en).color);
    if (force) {
      this.bgA.copy(this.bgTargetA);
      this.bgB.copy(this.bgTargetB);
    }
  }

  enterFocus() {
    if (this.mode !== 'gallery') return;
    this.target = Math.round(this.target);
    this.mode = 'focus';
    this.focusShiny = false;
    const r = this.rot;
    r.yaw = 0;
    r.pitch = 0;
    r.tyaw = 0;
    r.tpitch = 0;
    r.base = 0;
    r.baseTarget = 0;
    this.ui.setMode('focus', this.panelOpen);
    this.ui.setHint(FOCUS_HINT);
    this.ui.sync3d(this.mode3d);
    const card = this.cards?.[this.index];
    if (card) {
      const rarity = this.rarityOf(card);
      this.ui.syncRarity(rarity, card.rarities, false);
    }
  }

  exitFocus() {
    if (this.mode !== 'focus') return;
    this.endInspection();
    this.discardDraft();
    this.mode = 'gallery';
    // 退出聚焦时清除临时闪光预览，保证主页展厅卡牌保持普通原样
    if (this.focusShiny) {
      this.focusShiny = false;
      const card = this.cards?.[this.index];
      if (card) {
        const rarity = this.rarityOf(card);
        const rank = this.rankOf(card, rarity);
        this.views?.[card.index]?.setRarity(rarity, true, rank, false);
        this.ui.syncRarity(rarity, card.rarities, false);
        this.ui.setInfo(card, rarity, this.ownedCount(card, rarity, rank, false), false, rank);
      }
    }
    this.ui.setMode('gallery', this.panelOpen);
    this.ui.setHint(GALLERY_HINT);
  }

  // 「转为 3D」：平面视差 ↔ 3D 视差（卡内 3D 模型）
  toggle3d(force) {
    this.mode3d = force ?? !this.mode3d;
    this.ui.sync3d(this.mode3d);
    this.persist();
  }

  togglePanel(force) {
    const next = force ?? !this.panelOpen;
    if (!next) this.discardDraft();
    this.panelOpen = next;
    this.ui.setMode(this.mode, this.panelOpen);
    this.persist();
  }

  syncBgm() {
    if (!this.active) return;
    const scene = this.binderOpen ? 'binder' : (this.mode === 'pack' ? 'pack' : 'vault');
    bgm.setScene(scene);
    // 卡牌网页（卡牌展厅 / 卡牌藏馆 / 卡包 / 抽卡界面）统一使用同一首 BGM，切视图不断流
    bgm.setTrack('vault');
  }

  openBinder() {
    if (!this.binderOpen && !this.opening) return this.open({ binder: true });
  }

  closeBinder() {
    if (this.binderOpen && !this.opening) return this.open({ gallery: true });
  }

  openPack() {
    if (this.mode !== 'pack' && !this.opening) return this.open({ pack: true });
  }

  async enterPack() {
    if (!this.pack) {
      const { PackScene } = await import('./pack.js?v=54');
      this.pack = new PackScene(this);
    }
    if (this.mode === 'focus') this.exitFocus();
    this.mode = 'pack';
    if (this.phone) this.model3d?.suspendPhone();
    if (this.active) setCardViewing(false);
    this.ui.setMode('pack', this.panelOpen);
    await this.pack.enter();
  }

  goBack() {
    if (this.mode === 'pack') {
      this.open({ gallery: true });
    } else if (this.mode === 'focus') {
      this.exitFocus();
    }
  }

  // ---------- 输入 ----------
  // A two-finger hold magnifies real geometry around the fingers. Only the
  // camera frustum changes: no CSS scaling of the existing WebGL bitmap.
  endInspection() {
    if (!this.inspect) return;
    this.inspect = null;
    this.drag = null;
    this.camera.clearViewOffset();
  }

  inspectMove(e) {
    const g = this.inspect;
    const point = g.a.id === e.pointerId ? g.a : g.b.id === e.pointerId ? g.b : null;
    if (!point) return;
    point.x = e.clientX;
    point.y = e.clientY;
    const distance = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    const scale = clamp(distance / g.distance, 1, 2.4);
    const w = this._w, h = this._h;
    const x = clamp(g.x * scale - (g.a.x + g.b.x) / 2, 0, w * (scale - 1));
    const y = clamp(g.y * scale - (g.a.y + g.b.y) / 2, 0, h * (scale - 1));
    this.camera.setViewOffset(w * scale, h * scale, x, y, w, h);
  }

  onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.mode === 'pack') {
      this.pack.onPointerDown(e);
      return;
    }
    if (this.inspect) return;
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
    if (this.phone && this.mode === 'focus' && e.pointerType === 'touch' &&
        this.drag?.touch && this.drag.id !== e.pointerId) {
      const a = this.drag, b = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.inspect = { a, b, distance: Math.max(12, Math.hypot(b.x-a.x, b.y-a.y)),
        x: (a.x+b.x)/2, y: (a.y+b.y)/2 };
      this.drag = null;
      this.rot.tyaw = this.rot.tpitch = 0;
      return;
    }
    this.drag = {
      touch: e.pointerType === 'touch',
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: 0,
      t0: performance.now(),
      lastMove: performance.now(),
    };
  }

  onPointerMove(e) {
    if (this.inspect) return this.inspectMove(e);
    this.pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    this.pointer.ty = -((e.clientY / window.innerHeight) * 2 - 1);
    if (this.mode === 'pack') {
      this.pack.onPointerMove(e);
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    const now = performance.now();
    d.lastMove = now;
    if (this.mode === 'focus') {
      // 只写目标角度，实际角度由 updateRot 平滑跟随：拖拽跟手，又不会一格一格地抖
      const s = 0.0078;
      const r = this.rot;
      r.tyaw += dx * s;
      r.tpitch = clamp(r.tpitch + dy * s * 0.8, -1.15, 1.15);
    } else if (this.mode === 'gallery') {
      if (d.moved > 8) {
        this.target -= dx / 240;
        this.lastInput = now;
      }
    }
  }

  onPointerUp(e, cancelled = false) {
    if (this.inspect) {
      if (this.inspect.a.id === e.pointerId || this.inspect.b.id === e.pointerId) this.endInspection();
      return;
    }
    if (this.mode === 'pack') {
      this.pack.onPointerUp(e, cancelled);
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
    if (this.mode === 'focus') {
      // 松手立刻回正：目标角度归零；先把角度折回最近的一圈，回正走最短路径
      const r = this.rot;
      r.tyaw = 0;
      r.tpitch = 0;
      r.yaw = wrapDiff(r.yaw, Math.PI * 2);
    }
    if (cancelled) return;
    const now = performance.now();
    if (d.moved <= 6 && now - d.t0 < 1200) this.onClick(e.clientX, e.clientY);
  }

  pickCard(x, y) {
    this._ndc.set((x / window.innerWidth) * 2 - 1, -((y / window.innerHeight) * 2 - 1));
    this.raycaster.setFromCamera(this._ndc, this.camera);
    const meshes = [];
    // 只拾取真正看得见的卡牌：聚焦模式下两侧已淡出的卡牌不应响应点击
    for (const v of this.views) if (v.holder.visible && v.readyFade > 0.5 && v.fade > 0.5) meshes.push(v.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    return hits.length ? hits[0].object.userData.index : -1;
  }

  onClick(x, y) {
    const hit = this.pickCard(x, y);
    if (this.mode === 'gallery') {
      if (hit < 0) return;
      const N = this.cards.length;
      if (hit === mod(Math.round(this.target), N)) this.enterFocus();
      else this.goTo(hit);
    } else if (this.mode === 'focus') {
      if (hit >= 0) {
        this.rot.baseTarget += Math.PI;
      } else {
        this.exitFocus();
      }
    }
  }

  onWheel(e) {
    if (this.opening) return;
    // 鼠标在参数面板上：滚轮滚动面板内容，不切换卡牌。
    // 嵌在 Shadow DOM 里时，事件到宿主这一层已经被重定向成宿主元素，所以取 composedPath 的第一个（真正的目标）。
    const t = (e.composedPath && e.composedPath()[0]) || e.target;
    if (t && typeof t.closest === 'function') {
      // 收藏页：滚轮上下滚动卡牌阵列（不切卡、不滚页面）
      if (this.binderOpen || t.closest('#binder')) {
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 33;
        else if (e.deltaMode === 2) dy *= 400;
        if (this.binder && !this.binder.viewOpen) {
          const main = this.$('binderMain');
          if (main) main.scrollTop += dy;
        }
        e.preventDefault();
        return;
      }
      if (t.closest('#panel')) {
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 33;
        else if (e.deltaMode === 2) dy *= 400;
        this.ui.el.panelBody.scrollTop += dy;
        e.preventDefault();
        return;
      }
    }
    e.preventDefault();
    if (this.mode === 'pack') {
      this.pack.onWheel(e);
      return;
    }
    if (e.ctrlKey) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 33;
    else if (e.deltaMode === 2) dy *= 400;
    // 累积满一格才走一步：鼠标一格换一张，触控板的小增量不会让卡牌乱跳
    const now = performance.now();
    this.directJump = false;
    // Three line units and 100 pixels are both one mouse detent. Preserve
    // coalesced wheel ticks, including when the GPU is rendering a long frame.
    const unit = clamp(dy / (e.deltaMode === 1 ? 99 : 100), -4, 4);
    this.wheelAcc = now - this.wheelAt > 240 || unit * this.wheelAcc < 0 ? unit : this.wheelAcc + unit;
    this.wheelAt = now;
    let steps = 0;
    while (Math.abs(this.wheelAcc) >= 1 && steps < 4) {
      const s = Math.sign(this.wheelAcc);
      this.target += s;
      this.wheelAcc -= s;
      steps++;
    }
    this.lastInput = now;
  }

  onKey(e) {
    if (this.opening) return;
    const k = e.key;
    const N = this.cards.length;
    if (this.binderOpen) {
      if (k === 'Escape') this.binder.back();
      return;
    }
    if (this.mode === 'pack') {
      if (k === 'Escape') this.goBack();
      else if (k === ' ' || k === 'Enter') {
        e.preventDefault();
        if (this.pack.state === 'summary') this.pack.collect();
        else this.pack.advance();
      }
      return;
    }
    const cur = mod(Math.round(this.target), N);
    if (k === 'ArrowDown' || k === 'ArrowRight' || k === 'PageDown') {
      e.preventDefault();
      this.goTo(mod(cur + 1, N));
    } else if (k === 'ArrowUp' || k === 'ArrowLeft' || k === 'PageUp') {
      e.preventDefault();
      this.goTo(mod(cur - 1, N));
    } else if (k === 'Home') this.goTo(0);
    else if (k === 'End') this.goTo(N - 1);
    else if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      if (this.mode === 'gallery') this.enterFocus();
      else this.rot.baseTarget += Math.PI;
    } else if (k === 'Escape') {
      if (this.mode === 'focus') this.exitFocus();
    } else if (k === 'h' || k === 'H') {
      if (this.mode === 'focus') this.togglePanel();
    } else if (k === '3') {
      this.toggle3d();
    } else if (k === 'p' || k === 'P') {
      this.openPack();
    }
  }

  // ---------- 每帧 ----------
  updateRot(dt) {
    const r = this.rot;
    if (this.mode !== 'focus') {
      r.tyaw = 0;
      r.tpitch = 0;
      r.yaw = damp(r.yaw, 0, 9, dt);
      r.pitch = damp(r.pitch, 0, 9, dt);
      r.base = damp(r.base, 0, 9, dt);
      r.baseTarget = 0;
      return;
    }
    if (this.fixedRot) return;
    // 拖拽时紧跟指针；松手后目标已归零 → 立刻回正，没有停顿也没有惯性
    const k = this.drag ? (this.phone ? 96 : 26) : 11;
    r.yaw = damp(r.yaw, r.tyaw, k, dt);
    r.pitch = damp(r.pitch, r.tpitch, k, dt);
    r.base = damp(r.base, r.baseTarget, 6.5, dt);
  }

  updateGallery(dt, destination) {
    const N = this.cards.length;
    const now = performance.now();
    if ((!this.phone || !this.drag) && now - this.lastInput > (this.phone ? 105 : 140)) {
      const s = Math.round(this.target);
      if (s !== this.target) {
        this.target = damp(this.target, s, 14, dt);
        if (Math.abs(s - this.target) < 0.002) this.target = s;
      }
    }
    // 临界阻尼跟随：起步没有速度突变，连续滚动时也不会一顿一顿
    const goal = destination ?? this.target;
    const velocity = this.posVel * (goal - this.pos) > 0 ? this.posVel : 0;
    let [np, nv] = this.phone && this.drag?.moved > 8 ? [goal, 0]
      : smoothDamp(this.pos, goal, velocity, this.phone ? .105 : .135, dt);
    if ((np - goal) * (this.pos - goal) < 0) { np = goal; nv = 0; }
    this.pos = np;
    this.posVel = nv;
    if (destination == null && Math.abs(this.target - this.pos) < 0.0005 && Math.abs(this.posVel) < 0.02) {
      this.pos = this.target;
      this.posVel = 0;
    }
    if (this.pos >= N) {
      this.pos -= N;
      this.target -= N;
    } else if (this.pos < 0) {
      this.pos += N;
      this.target += N;
    }
    this.applyIndex(mod(Math.round(this.pos), N));

    const fTarget = this.mode === 'focus' ? 1 : 0;
    this.focus = damp(this.focus, fTarget, 7.5, dt);
    if (Math.abs(this.focus - fTarget) < 0.001) this.focus = fTarget;
    const f = ease.inOutCubic(clamp(this.focus));
    this.panelShift = damp(this.panelShift, this.mode === 'focus' && this.panelOpen ? 1 : 0, 7, dt);

    const p = this.pointer;
    p.x = damp(p.x, p.tx, 6, dt);
    p.y = damp(p.y, p.ty, 6, dt);
    this.updateRot(dt);
    const r = this.rot;
    const t = this.time;

    const fit = this.portrait;
    const mixPanel = key => lerp(fit.free[key], fit.panel[key], this.panelShift);
    const camZ = lerp(this.camZ.gallery, fit ? mixPanel('z') : this.camZ.focus, f);
    this.camera.position.set(0, 0, camZ);
    this.camera.updateMatrixWorld();
    const dist = camZ - 0.9 * f;
    const visW = 2 * dist * TAN * this.camera.aspect;
    const shiftX = visW * (fit ? mixPanel('x') : -0.105 * this.panelShift) * f;
    const shiftY = fit ? 2 * dist * TAN * mixPanel('y') * f : 0;
    this.focusCenter = fit ? [0.5 + shiftX/visW, 0.52 + shiftY/(2*dist*TAN)] : null;

    const maxVis = f === 1 ? 1 : this.isMobile ? (f > 0.85 ? 1.05 : 2.65) : 6;
    for (let i = 0; i < N; i++) {
      const view = this.views[i];
      const k = wrapDiff(i - this.pos, N);
      const ak = Math.abs(k);
      if (ak >= maxVis || !this.assets.art.has(view.card.id)) {
        if (view.holder.visible) view.setVisible(false);
        continue;
      }
      if (!view.holder.visible) view.readyFade = 1;
      view.setVisible(true);
      view.setOrder(ak);
      // A cached side print is independent of the original art textures.
      // Avoid generating, uploading and pruning them again on every pass.
      if (!this.printCache?.canReuse(view, ak, this)) view.activate(ak);

      const sgn = Math.sign(k);
      // 聚焦姿态按「离中心多近」连续混合：滚动切换时两张卡一进一出，
      // 不会出现「中间一帧谁都不在台上」的空白
      const cw = clamp(1 - ak);
      // 展厅姿态
      const gx = sgn * (ak <= 1 ? lerp(0, 2.05, ak) : 2.05 + (ak - 1) * 1.55);
      const gz = -ak * 1.3;
      const gs = 1 / (1 + 0.38 * Math.pow(ak, 1.1));
      const gry = clamp(-k * 0.36, -1.15, 1.15);
      const gdim = Math.exp(-ak * ak * 0.24);
      // 透明度平滑地收到 0：两侧的卡牌是慢慢淡进暗处，而不是突然消失
      const gfade = 1 - smoothstep(2.4, 6.0, ak);
      // 聚焦姿态：只有靠近中心的那张留在台上
      const fx = lerp(sgn * (3.6 + ak * 1.4), shiftX, cw);
      const fz = lerp(-3.2 - ak, 0.9, cw);
      const fry = lerp(-sgn * 0.9, 0, cw);
      const fdim = cw;

      const bob = Math.sin(t * 0.9 + i * 0.7) * 0.035 * (1 - f);
      view.holder.position.set(lerp(gx, fx, f), bob + shiftY * cw, lerp(gz, fz, f));
      view.holder.scale.setScalar(lerp(gs, 1, f));
      view.holder.rotation.y = lerp(gry, fry, f);
      view.dim = lerp(gdim, fdim, f);
      // 聚焦模式下两侧的卡牌在滑出画面的同时淡出：透明度在 |k| ≥ 1 时收到 0，
      // 中途（|k| ≈ 0.5）保持不透明，只靠压暗退场 —— 切换时不会整体暗一截，
      // 也不会在画面边缘留下一块纯黑的卡牌
      view.fade = lerp(gfade, 1 - smoothstep(0.5, 1.0, ak), f);

      // 3D 视差只在聚焦模式下生效，并且只给最靠近中心的那张卡
      const isMain = i === mod(Math.round(this.pos), N);
      const want3d = this.mode3d && this.mode === 'focus' && isMain;
      const m3 = this.model3d;
      const mounted = want3d && m3?.cached(view.card.id);
      view.mode3d = mounted || m3?.holds(view) ? 1 : 0;

      // 倾斜：展厅中跟随指针轻微摆动；聚焦时由拖拽控制
      const w = Math.exp(-ak * ak * 0.5) * (1 - f);
      const idle = Math.sin(t * 0.5 + i * 1.3) * 0.05;
      let yaw = p.x * 0.4 * w + idle * w;
      let pitch = -p.y * 0.26 * w;
      const fw = f * cw;
      if (fw > 0.001) {
        yaw += (r.base + r.yaw + Math.sin(t * 0.7) * 0.09) * fw;
        pitch += (r.pitch + Math.cos(t * 0.53) * 0.045) * fw;
      }
      view.tilt.rotation.set(pitch, yaw, 0);
      view.floorY = -2.2;
      // 首页（展厅 / 聚焦）不显示卡牌倒影；倒影只在开包界面由 pack 打开
      view.mirrorOn = false;
      if (this.printCache) this.printCache.update(view, ak, this, dt);
      else view.update(dt, this.env);
    }
    this.assets.prune();
  }

  updateBackground(dt) {
    const k = 1 - Math.exp(-dt * 3.2);
    this.bgA.lerp(this.bgTargetA, k);
    this.bgB.lerp(this.bgTargetB, k);
    const u = this.bg.material.uniforms;
    u.uColA.value.copy(this.bgA);
    u.uColB.value.copy(this.bgB);
    u.uTime.value = this.time;
    // 开包界面的舞台背景（uPack 0→1）；展厅里保持原来的背景
    this.packBg = damp(this.packBg ?? 0, this.mode === 'pack' ? 1 : 0, 3.2, dt);
    u.uPack.value = this.packBg;
    if (this.mode === 'pack' && this.pack) {
      u.uGlow.value = this.pack.glow;
      u.uFloor.value = 1;
      u.uDim.value = this.pack.bgDim;
      u.uCenter.value.set(0.5, 0.5);
    } else {
      const f = ease.inOutCubic(clamp(this.focus));
      u.uGlow.value = 1;
      u.uFloor.value = 1 - 0.35 * f;
      u.uDim.value = 1;
      const shift = -0.105 * this.panelShift * f;
      if (this.focusCenter) u.uCenter.value.set(...this.focusCenter);
      else u.uCenter.value.set(0.5 + shift, 0.52);
    }
    this.lightDir.set(-0.45 + 0.22 * Math.sin(this.time * 0.33), 0.55 + 0.14 * Math.cos(this.time * 0.27), 0.7).normalize();
  }

  // 调试 / 截图用：让所有过渡立即到位
  snap() {
    this.target = Math.round(this.target);
    this.pos = this.target;
    this.posVel = 0;
    this.focus = this.mode === 'focus' ? 1 : 0;
    this.panelShift = this.mode === 'focus' && this.panelOpen ? 1 : 0;
    this.pointer.x = this.pointer.tx;
    this.pointer.y = this.pointer.ty;
    for (const v of this.views) {
      v.setRarity(v.rarity, true, this.rankOf(v.card, v.rarity));
      v.readyFade = v.ready ? 1 : 0;
      v.flash = 0;
      v.mode3d = 0;
    }
    const ci = mod(Math.round(this.target), this.cards.length);
    if (this.mode3d && this.views[ci]) {
      this.views[ci].mode3d = 1;
      if (this.model3d) this.model3d.settle();
    }
    for (const d of SETTING_DEFS) {
      const s = this.settings[d.key];
      this.values[d.key] = s.on ? s.value : 0;
    }
    this.bgA.copy(this.bgTargetA);
    this.bgB.copy(this.bgTargetB);
  }

  // 显示：立刻渲染一帧（隐藏期间画布内容可能已经丢了），再接上帧循环
  show() {
    if (this.active) return;
    this.active = true;
    this.crystalHud.updateVisibility();
    setCardViewing(this.mode !== 'pack' || this.binderOpen);
    this.syncBgm();
    this.binder.resume();
    this.startLoop();
  }

  // 隐藏：停掉帧循环，资源留在内存里，下次 show() 直接接着画
  hide() {
    ++this.openId;
    this.opening = false;
    this.galleryWindow.reset();
    if (this.active) setCardViewing(false);
    if (this.phone && this.active && this.galleryReady) {
      this.model3d?.suspendPhone();
      this.printCache?.clear();
      this.post.suspendPhone();
    }
    this.active = false;
    this.crystalHud.updateVisibility();
    this.drag = null;
    if (this.pack) this.pack.drag = null;
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    this.endInspection();
    this.binder.pause();
  }

  startLoop() {
    if (!this.galleryReady || this.raf || this.binderOpen) return;
    this.resize();
    this.last = performance.now();
    this.frame(this.last);
  }

  draw(dt, rawDt, destination) {
    this.time += dt;
    this.env.time = this.time;
    this.tweens.update(dt);
    this.assets.beginFrame();

    for (const d of SETTING_DEFS) {
      const s = this.settings[d.key];
      this.values[d.key] = damp(this.values[d.key], s.on ? s.value : 0, 12, dt);
    }

    if (this.mode === 'pack') this.pack.update(dt, this.time);
    else this.updateGallery(this.phone ? Math.max(dt, Math.min(.10, rawDt)) : dt, destination);
    // Resize before the silhouette pass, otherwise the first focused frame
    // combines a full-resolution card and a mask from the gallery.
    if (this.phone) {
      // Keep the full-size canvas and original art. Time the heavier
      // inspection shader separately from swiping through the gallery.
      if (this.mode !== 'focus') this.frameBudget.sample(rawDt);
      else if (this.focus > .99) this.inspectBudget.sample(rawDt);
      const scale = this.phoneRatio();
      if (Math.abs(this.pixelRatio - scale) > .01) {
        this.pixelRatio = scale;
        this.setPhoneOutput(this._w,this._h);
        this.post.setSize(this._w, this._h, scale);
      }
    }

    // 3D 视差：把模型挂到当前卡牌上（只在聚焦模式下）
    if (this.model3d) {
      const ci = mod(Math.round(this.pos), this.cards.length);
      if (this.mode === 'focus' && this.mode3d && this.model3d.cached(this.cards[ci].id)) {
        this.model3d.attach(this.views[ci], this.cards[ci]);
        this.model3d.update(dt, this.time);
      } else if (this.model3d.view) {
        this.model3d.detach();
      }
    }

    this.updateBackground(dt);
    if (this.phone) {
      this.post.cropCards(this);
      this.post.phoneBackdrop(this.scene, this.bg.material, this.time);
    }
    this.post.render(this.scene, this.camera, this.time);
  }

  frame(now) {
    this.raf = 0;
    if (!this.active) return;
    try {
      if (this.opening || document.hidden || this.binderOpen || (this.phone && !this.frameBudget.due(now))) return;
      // 有些嵌入环境（内置浏览器面板）改变窗口尺寸时不派发 resize 事件：画布缓冲区停在旧尺寸，
      // CSS 却已经铺满新尺寸，卡牌就会被拉伸。每帧对一下窗口尺寸，变了就重新适配。
      if (window.innerWidth !== this._w || window.innerHeight !== this._h) this.resize();
      const rawDt = (now - this.last) / 1000;
      // A delayed Android frame should not make the deal run in slow motion.
      // Cap resume jumps so a single long pause cannot skip a whole card.
      const inPack = this.phone && this.mode === 'pack';
      const dt = Math.min(inPack ? .18 : this.phone ? .125 : .05, Math.max(0, rawDt));
      this.last = now;
      let destination;
      if (this.mode !== 'pack') {
        const gate = this.galleryWindow;
        const n = this.cards.length;
        const delta = this.target - this.pos;
        const direction = Math.abs(delta) > .05 ? Math.sign(delta) : gate.direction;
        const gallery = this.mode === 'gallery' && this.focus === 0;
        const focus3d = this.mode === 'focus' && this.mode3d;
        // A burst of wheel input advances a rolling window, not a string
        // of jumps. Only explicit long-distance navigation skips the path.
        const stride = this.isMobile ? 2 : 3;
        const bounded = gallery && !this.directJump && Math.abs(delta) > stride;
        const goal = bounded ? this.pos + direction * stride : this.target;
        const index = mod(Math.round(goal), n);
        const ready = gate.allow(index, this.radius(), focus3d, direction);
        gate.prefetch();
        if (gallery && !this.directJump) {
          const edge = this.isMobile ? 2.65 : 6;
          const travel = reachable(this.pos, goal, edge, i => this.assets.art.has(this.cards[mod(i,n)].id));
          if (bounded || travel !== goal) destination = travel;
          gate.blocked(Math.abs(travel - this.pos) < .015 && Math.abs(delta) > .015);
        } else {
          gate.blocked(!ready);
          const current = mod(Math.round(this.pos), n);
          if (!ready) {
            // Keep an already complete card live while the next model loads.
            // During a mode change the last full image stays on screen.
            if (this.focus !== 1 || this.mode !== 'focus' ||
                (focus3d && !this.model3d.cached(this.cards[current].id))) return;
            destination = this.pos;
          } else {
            const pathReady = i => {
              const id = this.cards[mod(i, n)].id;
              return this.assets.art.has(id) && (!focus3d || this.model3d.cached(id));
            };
            let jump = this.directJump || Math.abs(delta) > 6;
            for (let i = Math.round(this.pos); !jump && i !== Math.round(this.target); i += Math.sign(delta)) {
              if (!pathReady(i)) jump = true;
            }
            if (jump) { this.pos = this.target; this.posVel = 0; }
            this.directJump = false;
          }
        }
      }
      if (this.quality.sample(rawDt)) this.resize();
      this.draw(dt, rawDt, destination);
      if (this.mode !== 'pack') {
        this.galleryWindow.warmTexture();
        if (this.mode3d && (this.mode === 'focus' || Math.abs(this.target - this.pos) < .01)) {
          this.model3d.warmGPU();
        }
      }
    } catch (err) {
      console.error('[card-vault] 帧循环异常（已自动恢复）', err);
    } finally {
      if (this.active && !this.binderOpen && !this.opening) this.raf = requestAnimationFrame(this.frame);
    }
  }
}

export function createVaultApp(opts = {}) {
  const app = new App(opts);
  window.__vault = app;
  return app;
}

// 独立页面：直接启动
if (document.querySelector('#boot[data-boot="vault"]')) {
  createVaultApp().start();
}
