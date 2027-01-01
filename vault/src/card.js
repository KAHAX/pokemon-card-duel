// 卡牌视图：网格、材质、纹理调度
import * as THREE from 'three';
import { buildCharArtAsync, makeCharTextures, loadImage, ART_SIZE } from '../../src/lib/art.js?v=54';
import { buildFrameBase, makeFrameTextures, buildCardBack, drawCardTextLayers, makeTextTexture, JOKER_BOX, FRAME_W, FRAME_H } from './frames.js?v=44';
import { defaultRank } from './data.js?v=2';
import { CARD_VERT, CARD_FRAG } from './cardgl.js?v=54';
import { lerp, clamp } from './util.js?v=43';

export const CARD_W = 2.5;
export const CARD_H = 3.5;

// 文字层纹理键：卡牌 id + 稀有度 + 斗地主编号 + 闪光标记（闪光仅存在于大王/小王 UR）
export const textKey = (id, rarity, rank, shiny = false) => (rarity === 3 && shiny ? `${id}:${rarity}:${rank}:S` : `${id}:${rarity}:${rank}`);

// 各稀有度下角色在卡面上的可用区域：[中心 x, 中心 y, 最大半宽, 最大半高]（卡面单位）。
// 实际大小按立绘包围盒的长宽比等比适配，保证角色完整落在区域内（描边不会顶到卡框）。
export const CHAR_LAYOUT = [
  [0, 0.515, 1.00, 0.76],
  [0, 0.328, 1.06, 0.98],
  [0, 0.205, 1.16, 1.15],
  [0, 0.205, 1.18, 1.17],
];

// 各稀有度下角色的可用范围（卡面单位）：[下沿, 上沿]。
// 普通 / 稀有卡：立绘窗口就是卡框上开的那块洞，角色不能越出去（越出去会压到卡框）。
// 全幅卡（SR / UR）：文字层画在角色之上，所以角色可以一直铺到招式文字的位置，
// 只避开顶部的名称牌（上沿 y≈1.38）。范围放宽后高个子角色（莱希拉姆、仙子伊布）才不会显得小。
const SAFE_BAND = [
  [-0.28, 1.31],
  [-0.68, 1.34],
  [-0.95, 1.36],
  [-0.95, 1.36],
];
const SAFE_HALF_W = 1.12; // 角色不越过卡面左右边缘（留一圈边，箔面才露得出来）

// 3D 模式下「卡内空间」的窗口：[中心 x, 中心 y, 半宽, 半高]（卡面单位）。
// 比立绘窗口略收一圈，避免 3D 模型压住窗口描边。
export const PORTAL_LAYOUT = [
  [0, 0.516, 1.040, 0.772],
  [0, 0.328, 1.064, 0.992],
  [0, 0.0, 1.150, 1.650],
  [0, 0.0, 1.150, 1.650],
];

export const SETTING_DEFS = [
  { key: 'holo', label: '全息镭射', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'foil', label: '动态烫金', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'iridescence', label: '虹彩折射', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'flow', label: '轮廓流光', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'emboss', label: '浮雕压纹', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'gloss', label: '局部亮膜', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'diamond', label: '碎钻闪箔', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'brushed', label: '金属拉丝', group: 'craft', def: 1.0, max: 1.6 },
  { key: 'parallax', label: '视差深度', group: 'space', def: 1.0, max: 1.6 },
  { key: 'outline', label: '黑色描边', group: 'space', def: 1.0, max: 1.8 },
  { key: 'goldLine', label: '炫彩金描边', group: 'space', def: 1.0, max: 1.8 },
  { key: 'iridLine', label: '炫彩外圈', group: 'space', def: 1.0, max: 1.8 },
  { key: 'glow', label: '描边辉光', group: 'space', def: 1.0, max: 1.8 },
  { key: 'reflect', label: '反射强度', group: 'light', def: 1.0, max: 1.6 },
  { key: 'toon', label: '立绘风格化', group: 'light', def: 1.0, max: 1.5 },
  // 视差图层参数：每层的缩放与深度都可以独立调整（raw = 没有开关，数值直接生效）
  { key: 'fgScale', label: '前景层 缩放', group: 'layer', def: 1.26, min: 0.6, max: 2.0, raw: true },
  { key: 'fgDepth', label: '前景层 深度', group: 'layer', def: 0.30, min: -0.6, max: 0.8, raw: true },
  { key: 'fixScale', label: '固定层 缩放', group: 'layer', def: 1.00, min: 0.6, max: 2.0, raw: true },
  { key: 'fixDepth', label: '固定层 深度', group: 'layer', def: 0.00, min: -0.6, max: 0.8, raw: true },
  { key: 'bgScale', label: '背景层 缩放', group: 'layer', def: 0.50, min: 0.3, max: 1.2, raw: true },
  { key: 'bgDepth', label: '背景层 深度', group: 'layer', def: -0.25, min: -0.8, max: 0.6, raw: true },
];

const UNIFORM = {
  holo: 'uHolo',
  foil: 'uFoil',
  iridescence: 'uIridescence',
  flow: 'uFlow',
  emboss: 'uEmboss',
  gloss: 'uGloss',
  diamond: 'uDiamond',
  brushed: 'uBrushed',
  parallax: 'uParallax',
  outline: 'uOutline',
  goldLine: 'uGoldLine',
  iridLine: 'uIridLine',
  glow: 'uGlow',
  reflect: 'uReflect',
  toon: 'uToon',
};

const _inv = new THREE.Matrix4();
const _invH = new THREE.Matrix4();
const _camH = new THREE.Vector3();
const _mirror = new THREE.Matrix4();
let sharedGeometry = null;

// 大小王徽记在卡面 UV 里的矩形：[左下角 u, 左下角 v, 宽, 高]（画布顶边 = v 1）
const JOKER_RECT = new THREE.Vector4(
  JOKER_BOX[0] / FRAME_W,
  1 - (JOKER_BOX[1] + JOKER_BOX[3]) / FRAME_H,
  JOKER_BOX[2] / FRAME_W,
  JOKER_BOX[3] / FRAME_H,
);

// 没有大小王徽记时的占位遮罩：1×1 纯黑（着色器读到 0 就什么都不做）
const BLANK_MASK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
BLANK_MASK.needsUpdate = true;

function cardGeometry() {
  if (!sharedGeometry) sharedGeometry = new THREE.PlaneGeometry(CARD_W, CARD_H, 1, 1);
  return sharedGeometry;
}

// pass 0 = 卡面主体；pass 1 = 文字层与表面反光（预乘 alpha，叠在 3D 模型之上）
function makeMaterial(pass, mirror) {
  const uniforms = {
    tChar: { value: null },
    tSdf: { value: null },
    tFrame: { value: null },
    tMask: { value: null },
    tText: { value: null },
    tTextMask: { value: BLANK_MASK },
    tBack: { value: null },
    tBackMask: { value: null },
    uCamLocal: { value: new THREE.Vector3(0, 0, 8) },
    uLightLocal: { value: new THREE.Vector3(-0.4, 0.5, 0.75).normalize() },
    uTime: { value: 0 },
    uColA: { value: new THREE.Color(0.5, 0.5, 0.5) },
    uColB: { value: new THREE.Color(0.3, 0.3, 0.3) },
    uCharRect: { value: new THREE.Vector4(0, 0.5, 0.8, 0.8) },
    uRarity: { value: 0 },
    uSeed: { value: 0 },
    uDim: { value: 1 },
    uFade: { value: 0 },
    uFlash: { value: 0 },
    uMirrorK: { value: 1 },
    uMode: { value: 0 },
    uCharFade: { value: 1 },
    uJokerFilm: { value: 0 },
    uShinyCard: { value: 0 },
    // 视差图层：x = 缩放（以 UV 中心为基准），y = 深度
    uLayerFg: { value: new THREE.Vector2(1.26, 0.30) },
    uLayerFix: { value: new THREE.Vector2(1.00, 0.00) },
    uLayerBg: { value: new THREE.Vector2(0.50, -0.25) },
    // 大小王徽记的位置：着色器用它算徽记内部的局部坐标（金属 / 纹理 / 亮膜都按它来）
    uJokerRect: { value: JOKER_RECT },
  };
  for (const k of Object.values(UNIFORM)) uniforms[k] = { value: 1 };
  return new THREE.ShaderMaterial({
    vertexShader: CARD_VERT,
    fragmentShader: CARD_FRAG,
    // These variants never switch passes. Let the compiler discard unused branches.
    defines: { CARD_PASS: pass, CARD_MIRROR: mirror ? 1 : 0, MOBILE_TEXT: globalThis.__PK_MOBILE_LANDSCAPE ? 1 : false },
    // 双面透明材质分两次绘制会反转背面的绕序，让 gl_FrontFacing 两次都为真。
    // 每层都是平面，单次双面绘制才能让卡背和正面文字层正确区分朝向。
    forceSinglePass: true,
    uniforms,
    transparent: true,
    depthWrite: false,
    // 不测深度：卡牌之间靠 renderOrder 排序（谁都不写深度），唯一会写深度的是 3D 模型。
    // 模型为了撑满卡面会探出卡面一点点，文字层若测深度就会被模型挡住（名称牌被头部盖掉）。
    depthTest: false,
    side: THREE.DoubleSide,
    premultipliedAlpha: pass === 1,
  });
}

// 纹理调度：按需生成、LRU 回收
// Canvas data is shared between the gallery, capture reward and binder.
// Three.js tracks the GPU resources separately for each renderer.
let phoneFrames;

export class CardAssets {
  constructor(renderer, limit = 24) {
    this.maxAniso = globalThis.__PK_MOBILE_LANDSCAPE ? 2 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.limit = limit;
    this.frames = [];
    this.back = null;
    this.art = new Map(); // id → { color, sdf, fit }
    this.text = new Map(); // `${id}:${rarity}:${rank}` → texture
    this.pending = new Map();
    this.queue = [];
    // Keep the GPU working set small. On larger desktops retain CPU buffers
    // from recent evictions so reversing a long scroll needs no SDF rebuild.
    const phone = !!globalThis.__PK_MOBILE_LANDSCAPE;
    const cores = navigator.hardwareConcurrency || 4;
    const ram = navigator.deviceMemory || 4;
    const background = limit >= 20 && !phone && typeof Worker !== 'undefined';
    const threads = !background || cores <= 2 || ram <= 2 ? 1 : cores >= 8 && ram >= 8 ? 3 : 2;
    this.lanes = Array.from({length:threads}, (_, i) => i);
    this.pumpScheduled = false;
    this.spare = new Map();
    this.spareLimit = background && ram >= 8 ? 27 : 0;
    this.tick = 0;
    this.reserved = new Set(); // 当前目标窗口可能还在加载，不能被后台缩略图挤掉
    this.protect = new Set(); // 本帧正在显示的纹理键，回收时跳过
  }

  async initPhoneFrames() {
    if (!phoneFrames) {
      phoneFrames = (async () => {
        const frames = [];
        for (let r = 0; r < 5; r++) {
          frames.push(makeFrameTextures(buildFrameBase(r), 1));
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        return { frames, back: makeFrameTextures(buildCardBack(), 1) };
      })().catch(err => { phoneFrames = null; throw err; });
    }
    this.initFrames(await phoneFrames);
  }

  initFrames(source) {
    if (source && source.frames && source.frames.length >= 4) {
      this.frames = source.frames.slice(0, 4);
      // 若共享源仅含 0..3（如牌局烘焙器），补建 4 号闪光 UR 炫彩亮银卡框
      this.frames.push(source.frames[4] || makeFrameTextures(buildFrameBase(4), this.maxAniso));
      this.back = source.back;
      return;
    }
    // 0=N, 1=R, 2=SR, 3=UR(暗黑鎏金), 4=闪光UR(炫彩亮银)
    for (let r = 0; r < 5; r++) this.frames.push(makeFrameTextures(buildFrameBase(r), this.maxAniso));
    this.back = makeFrameTextures(buildCardBack(), this.maxAniso);
  }

  // Fetches run independently of the worker queue. A slow speculative
  // download must never occupy a worker needed for a new centre card.
  prioritize(cards, order) {
    const near = new Map(order.map((index, i) => [cards[index].id, i]));
    for (const [id, entry] of this.pending) {
      if (near.has(id)) entry.priority = near.get(id);
      else if (!entry.running) {
        this.pending.delete(id);
        entry.resolve(null);
      }
    }
    this.queue = this.queue.filter(e => this.pending.get(e.id) === e);
  }

  _pump() {
    if (this.pumpScheduled || !this.lanes.length || !this.queue.length) return;
    this.pumpScheduled = true;
    setTimeout(() => {
      this.pumpScheduled = false;
      this.queue.sort((a, b) => a.priority - b.priority);
      while (this.lanes.length && this.queue.length) {
        const entry = this.queue.shift();
        const lane = this.lanes.pop();
        entry.running = true;
        this._run(entry, lane).finally(() => {
          this.pending.delete(entry.id);
          this.lanes.push(lane);
          this._pump();
        });
      }
    }, 0);
  }

  _storeArt(id, built) {
    const tex = makeCharTextures(built, this.maxAniso);
    const entry = { ...tex, fit: built.fit, used: this.tick };
    this.art.set(id, entry);
    this._prune();
    return entry;
  }

  async _run(entry, lane) {
    try {
      const built = await buildCharArtAsync(entry.img, lane);
      entry.resolve(this._storeArt(entry.id, built));
    } catch (err) {
      entry.reject(err);
    }
  }

  ensureArt(card, priority = 5) {
    const id = card.id;
    const have = this.getArt(id);
    if (have) return Promise.resolve(have);
    const existing = this.pending.get(id);
    if (existing) {
      existing.priority = Math.min(existing.priority, priority);
      return existing.promise;
    }
    const cached = this.spare.get(id);
    if (cached) {
      this.spare.delete(id);
      return Promise.resolve(this._storeArt(id, cached));
    }
    const entry = { id, priority, running: false };
    entry.promise = new Promise((resolve, reject) => {
      entry.resolve = resolve;
      entry.reject = reject;
    });
    this.pending.set(id, entry);
    loadImage(card.image).then(img => {
      if (this.pending.get(id) !== entry) return;
      entry.img = img;
      this.queue.push(entry);
      this._pump();
    }, err => {
      if (this.pending.get(id) === entry) this.pending.delete(id);
      entry.reject(err);
    });
    return entry.promise;
  }

  ensureText(card, rarity, priority = 5, rank = defaultRank(card, rarity), shiny = false) {
    const isShiny = rarity === 3 && !!shiny;
    const key = textKey(card.id, rarity, rank, isShiny);
    const have = this.text.get(key);
    if (have) {
      have.used = this.tick;
      return have;
    }
    const layers = drawCardTextLayers(card, rarity, rank, isShiny);
    const tex = makeTextTexture(layers.color, this.maxAniso, true);
    // 只有大小王才有徽记遮罩，其余编号不额外占一张贴图
    const mask = layers.mask ? makeTextTexture(layers.mask, this.maxAniso, false) : null;
    const entry = { tex, mask, used: this.tick };
    this.text.set(key, entry);
    this._prune();
    return entry;
  }

  getArt(id) {
    const e = this.art.get(id);
    if (e) e.used = this.tick;
    return e || null;
  }

  getText(id, rarity, rank, shiny = false) {
    const e = this.text.get(textKey(id, rarity, rank, rarity === 3 && !!shiny));
    if (e) e.used = this.tick;
    return e || null;
  }

  // 本帧正在显示的纹理：回收时跳过
  protectArt(id) {
    this.protect.add(`art:${id}`);
  }

  protectText(id, rarity, rank, shiny = false) {
    this.protect.add(`text:${textKey(id, rarity, rank, rarity === 3 && !!shiny)}`);
  }

  getFrame(rarity, shiny = false) {
    if (rarity === 3 && shiny && this.frames[4]) return this.frames[4];
    return this.frames[rarity];
  }

  getBack() {
    return this.back;
  }

  // 回收最久未使用且不在保护集合中的纹理
  _prune() {
    if (this.art.size > this.limit) {
      const list = [...this.art.entries()].sort((a, b) => a[1].used - b[1].used);
      for (const [id, e] of list) {
        if (this.art.size <= this.limit) break;
        if (this.reserved.has(id) || this.protect.has(`art:${id}`)) continue;
        if (this.spareLimit) {
          this.spare.set(id, { size: ART_SIZE, fit: e.fit,
            colorData: e.color.image.data, sdfData: e.sdf.image.data });
          if (this.spare.size > this.spareLimit) this.spare.delete(this.spare.keys().next().value);
        }
        e.color.dispose();
        e.sdf.dispose();
        this.art.delete(id);
      }
    }
    if (this.text.size > this.limit) {
      const list = [...this.text.entries()].sort((a, b) => a[1].used - b[1].used);
      for (const [key, e] of list) {
        if (this.text.size <= this.limit) break;
        if (this.protect.has(`text:${key}`)) continue;
        e.tex.dispose();
        if (e.mask) e.mask.dispose();
        if (globalThis.__PK_MOBILE_LANDSCAPE) {
          for (const t of [e.tex, e.mask]) if (t?.image) t.image.width = t.image.height = 1;
        }
        this.text.delete(key);
      }
    }
  }

  beginFrame() {
    this.tick++;
    this.protect.clear();
  }

  prune() {
    this._prune();
  }
}

const UNIFORM_KEYS = Object.entries(UNIFORM);

export class CardView {
  constructor(assets) {
    this.assets = assets;
    this.holder = new THREE.Group();
    this.tilt = new THREE.Group();
    this.holder.add(this.tilt);
    this.material = makeMaterial(0, false);
    this.overlayMaterial = makeMaterial(1, false);
    this.mesh = new THREE.Mesh(cardGeometry(), this.material);
    this.overlay = new THREE.Mesh(cardGeometry(), this.overlayMaterial);
    this.mesh.frustumCulled = false;
    this.overlay.frustumCulled = false;
    // 默认顺序：倒影 → 卡面 → 文字层（开包界面用）；展厅里由 setOrder 按远近重排
    this.mesh.renderOrder = 1;
    this.overlay.renderOrder = 2;
    this.tilt.add(this.mesh, this.overlay);

    this.mirrorMaterial = makeMaterial(0, true);
    this.layers = [this.material, this.overlayMaterial, this.mirrorMaterial];
    this.mirrorHolder = new THREE.Group();
    this.mirrorHolder.matrixAutoUpdate = false;
    this.mirror = new THREE.Mesh(cardGeometry(), this.mirrorMaterial);
    this.mirror.matrixAutoUpdate = false;
    this.mirror.frustumCulled = false;
    this.mirror.renderOrder = 0;
    this.mirrorHolder.add(this.mirror);
    this.mirrorOn = true;
    this.mirrorK = 1; // 倒影整体强度（0~1）：开包汇总页用它做淡入
    this.floorY = -2.2;

    this.card = null;
    this.rarity = 0; // 目标稀有度（整数）
    this.rank = null; // 斗地主编号（3–10 / J Q K A 2 / 日 / 月）
    this.shiny = false; // 闪光炫彩（仅大王 / 小王 UR 生效）
    this.rarityValue = 0; // 动画中的稀有度
    this.frameRarity = 0;
    this.ready = false;
    this.readyFade = 0;
    this.mode3d = 0; // 0 = 平面视差，1 = 3D 视差（动画值）
    this.colA = new THREE.Color();
    this.colB = new THREE.Color();
    this.dim = 1;
    this.fade = 1;
    this.flash = 0;
    this._token = 0;
  }

  addTo(scene) {
    scene.add(this.holder);
    scene.add(this.mirrorHolder);
  }

  removeFrom(scene) {
    scene.remove(this.holder);
    scene.remove(this.mirrorHolder);
  }

  setVisible(v) {
    this.holder.visible = v;
    this.mirrorHolder.visible = v && this.mirrorOn;
    if (!v) {
      // Disposed texels must not stay alive through the other 50 hidden cards.
      for (const mat of this.layers) {
        const u = mat.uniforms;
        u.tChar.value = u.tSdf.value = u.tText.value = null;
        u.tTextMask.value = BLANK_MASK;
      }
    }
  }

  // 展厅里的绘制顺序：越靠前的卡牌越晚画；同一张卡的文字层紧跟在自己的卡面之后，
  // 中间留给 3D 模型
  setOrder(k) {
    this.mesh.renderOrder = 100 - k * 10;
    this.overlay.renderOrder = 105 - k * 10;
    this.mirror.renderOrder = 50 - k * 10;
  }

  setCard(card, rarity = card.rarity, rank = defaultRank(card, rarity), defer = false, shiny = false) {
    const isShiny = rarity === 3 && !!shiny;
    const changed = this.card !== card;
    this.card = card;
    this.rarity = rarity;
    this.rank = rank;
    this.shiny = isShiny;
    if (changed) {
      this.ready = false;
      this.readyFade = 0;
      this.rarityValue = rarity;
      this.frameRarity = rarity;
      this.colA.set(card.color);
      this.colB.set(card.color2);
      if (!defer) {
        this._applyTextures();
        this._request(0);
      }
    } else {
      this.setRarity(rarity, false, rank, isShiny);
    }
  }

  // 轮播中每帧调用：确保纹理就绪（被回收后重新申请），并保护当前纹理不被回收
  activate(priority = 5) {
    if (!this.card) return;
    const { assets, card } = this;
    assets.protectArt(card.id);
    assets.protectText(card.id, this.frameRarity, this.rank, this.shiny);
    if (!assets.getArt(card.id)) {
      this.ready = false;
      this._request(priority);
    } else {
      this.ready = true;
      this._applyTextures();
    }
  }

  setRarity(rarity, instant = false, rank, shiny) {
    // 编号 / 闪光状态跟着稀有度走：换编号或切换闪光也要立刻换文字层与卡框
    const nextShiny = shiny !== undefined ? (rarity === 3 && !!shiny) : (rarity === 3 && this.shiny);
    const rankChanged = rank !== undefined && rank !== this.rank;
    const shinyChanged = nextShiny !== this.shiny;
    if (rank !== undefined) this.rank = rank;
    this.shiny = nextShiny;
    if (rarity === this.rarity && !instant) {
      if (rankChanged || shinyChanged) {
        this._applyTextures();
        if (shinyChanged) this.flash = 1;
      }
      return;
    }
    this.rarity = rarity;
    if (instant) {
      this.rarityValue = rarity;
      this.frameRarity = rarity;
      this._applyTextures();
    } else {
      // 目标稀有度的文字层提前生成，切换在中点进行
      this.assets.ensureText(this.card, rarity, 0, this.rank, this.shiny);
    }
  }

  _request(priority) {
    if (this._pending || (this._retryAfter && performance.now() < this._retryAfter)) return;
    this._pending = true;
    const card = this.card;
    this.assets.ensureArt(card, priority).then(art => {
      this._pending = false;
      if (!art || this.card !== card || (globalThis.__PK_MOBILE_LANDSCAPE && !this.holder.visible)) return;
      this.ready = true;
      this._applyTextures();
    }).catch(() => {
      this._retryAfter = performance.now() + 1600;
      this._pending = false;
    });
  }

  _applyTextures() {
    const isShiny = this.frameRarity === 3 && !!this.shiny;
    const art = this.assets.getArt(this.card.id);
    const frame = this.assets.getFrame(this.frameRarity, isShiny);
    const back = this.assets.getBack();
    const text = this.assets.getText(this.card.id, this.frameRarity, this.rank, isShiny)
      || this.assets.ensureText(this.card, this.frameRarity, 1, this.rank, isShiny);
    for (const mat of this.layers) {
      const u = mat.uniforms;
      u.tChar.value = art ? art.color : null;
      u.tSdf.value = art ? art.sdf : null;
      u.tFrame.value = frame.color;
      u.tMask.value = frame.mask;
      u.tText.value = text ? text.tex : null;
      u.tTextMask.value = text && text.mask ? text.mask : BLANK_MASK;
      u.tBack.value = back ? back.color : null;
      u.tBackMask.value = back ? back.mask : null;
    }
  }

  update(dt, env) {
    if (!this.card) return;
    // 稀有度过渡
    if (Math.abs(this.rarityValue - this.rarity) > 0.001) {
      const dir = Math.sign(this.rarity - this.rarityValue);
      this.rarityValue += dir * Math.min(Math.abs(this.rarity - this.rarityValue), dt * 2.6);
      const mid = this.rarity - dir * 0.5;
      const passed = dir > 0 ? this.rarityValue >= mid : this.rarityValue <= mid;
      if (passed && this.frameRarity !== this.rarity) {
        this.frameRarity = this.rarity;
        this._applyTextures();
        this.flash = Math.max(this.flash, 0.55);
      }
    } else {
      this.rarityValue = this.rarity;
    }
    this.readyFade = this.ready ? Math.min(1, this.readyFade + dt * 3.2) : 0;
    this.flash = Math.max(0, this.flash - dt * 1.6);

    const r = clamp(this.rarityValue, 0, 3);
    const i0 = Math.min(2, Math.floor(r));
    const f = r - i0;
    const a = CHAR_LAYOUT[i0];
    const b = CHAR_LAYOUT[i0 + 1];
    const cx = lerp(a[0], b[0], f);
    const cy = lerp(a[1], b[1], f);
    const maxW = lerp(a[2], b[2], f);
    const maxH = lerp(a[3], b[3], f);
    // 立绘在 512 贴图中的占比（贴图四周留有描边边距），按包围盒长宽比等比适配
    const art = this.assets.getArt(this.card.id);
    const fw = art ? art.fit.w / ART_SIZE : 0.86;
    const fh = art ? art.fit.h / ART_SIZE : 0.86;
    const hs = Math.min(maxW / fw, maxH / fh);

    this.mesh.updateWorldMatrix(true, false);
    _inv.copy(this.mesh.matrixWorld).invert();
    // 相机在「卡牌静止时」局部坐标里的位置。用 holder 而不是 tilt：
    // 倾斜时的视差位移必须保留，不能被布局抵消。
    _invH.copy(this.holder.matrixWorld).invert();
    const camH = _camH.copy(env.camera.position).applyMatrix4(_invH);
    // 前景层的视差会把角色按透视放大（并把中心朝远离相机中心的方向推开）。
    // 先算出角色在卡面上的实际范围，再收进安全带：静止时不压名称牌 / 招式面板，也不越过卡面边缘。
    const dist = Math.max(camH.z, 1);
    const dFg = (env.values.fgDepth ?? 0.30) * env.values.parallax;
    const sFg = Math.max(env.values.fgScale ?? 1.26, 0.2);
    const mX = Math.min((dFg * CARD_W) / (sFg * dist), 0.7);
    const mY = Math.min((dFg * CARD_H) / (sFg * dist), 0.7);
    const bandLo = lerp(SAFE_BAND[i0][0], SAFE_BAND[i0 + 1][0], f);
    const bandHi = lerp(SAFE_BAND[i0][1], SAFE_BAND[i0 + 1][1], f);
    // 保持立绘原始长宽比：视差放大在 x / y 上不一致（卡面不是正方形），这里按比例还原
    let pHh = Math.min((fh * hs) / (1 - mY), (bandHi - bandLo) / 2);
    let pHw = (fw / fh) * pHh;
    const kW = SAFE_HALF_W / pHw;
    if (kW < 1) {
      pHw *= kW;
      pHh *= kW;
    }
    const pCx = clamp((cx - camH.x * mX) / (1 - mX), -SAFE_HALF_W + pHw, SAFE_HALF_W - pHw);
    const pCy = clamp((cy - camH.y * mY) / (1 - mY), bandLo + pHh, bandHi - pHh);
    // 个别宝可梦视差立绘微调缩放（#644 捷克罗姆放大至 1.1 倍）
    const artZoom = this.card.id === 644 ? 1.1 : 1;
    pHw *= artZoom;
    pHh *= artZoom;
    // 反推回图层空间里的窗口（各向异性，正好抵消视差放大的各向异性），交给着色器
    const ux = pCx * (1 - mX) + camH.x * mX;
    const uy = pCy * (1 - mY) + camH.y * mY;
    const hsX = (pHw * (1 - mX)) / fw;
    const hsY = (pHh * (1 - mY)) / fh;
    const charFade = this.readyFade * (1 - this.mode3d);
    for (const mat of this.layers) {
      const u = mat.uniforms;
      u.uTime.value = env.time;
      u.uColA.value.copy(this.colA);
      u.uColB.value.copy(this.colB);
      // 倒影不做视差，直接用角色在卡面上的范围
      if (mat === this.mirrorMaterial) u.uCharRect.value.set(pCx, pCy, pHw / fw, pHh / fh);
      else u.uCharRect.value.set(ux, uy, hsX, hsY);
      u.uRarity.value = r;
      u.uSeed.value = this.card.seed;
      u.uDim.value = this.dim;
      u.uFade.value = this.fade;
      u.uFlash.value = this.flash;
      u.uMode.value = this.mode3d;
      u.uCharFade.value = charFade;
      u.uJokerFilm.value = this.jokerFilm || 0;
      u.uShinyCard.value = (this.frameRarity === 3 && this.shiny) ? 1 : 0;
      for (const [key, name] of UNIFORM_KEYS) u[name].value = env.values[key];
      // 三层视差参数：缩放与深度各自独立，整体视差强度由 uParallax 统一缩放深度
      const v = env.values;
      u.uLayerFg.value.set(v.fgScale ?? 1.26, v.fgDepth ?? 0.30);
      u.uLayerFix.value.set(v.fixScale ?? 1.00, v.fixDepth ?? 0.00);
      u.uLayerBg.value.set(v.bgScale ?? 0.50, v.bgDepth ?? -0.25);
    }
    const u = this.material.uniforms;
    u.uCamLocal.value.copy(env.camera.position).applyMatrix4(_inv);
    u.uLightLocal.value.copy(env.lightDir).transformDirection(_inv);
    // 第二遍（3D 模式的文字层）用的是同一块网格：观察/光照方向保持一致
    if (globalThis.__PK_MOBILE_LANDSCAPE) this.overlay.visible = this.mode3d > .001;
    const uo = this.overlayMaterial.uniforms;
    uo.uCamLocal.value.copy(u.uCamLocal.value);
    uo.uLightLocal.value.copy(u.uLightLocal.value);

    const showMirror = this.mirrorOn && this.fade > 0.01 && this.dim > 0.02;
    this.mirrorHolder.visible = showMirror;
    if (showMirror) {
      // 关于地面 y = floorY 的镜像
      _mirror.set(1, 0, 0, 0, 0, -1, 0, 2 * this.floorY, 0, 0, 1, 0, 0, 0, 0, 1);
      this.mirrorHolder.matrix.multiplyMatrices(_mirror, this.mesh.matrixWorld);
      this.mirrorHolder.matrixWorldNeedsUpdate = true;
      this.mirrorHolder.updateMatrixWorld(true);
      const mu = this.mirrorMaterial.uniforms;
      mu.uMirrorK.value = this.mirrorK;
      _inv.copy(this.mirror.matrixWorld).invert();
      mu.uCamLocal.value.copy(env.camera.position).applyMatrix4(_inv);
      mu.uLightLocal.value.copy(env.lightDir).transformDirection(_inv);
    }
  }

  dispose() {
    this.material.dispose();
    this.overlayMaterial.dispose();
    this.mirrorMaterial.dispose();
  }
}
