// 开包场景：环形卡包 → 单独观察 → 横向滑动撕开封口 → 逐张展示 8 张卡牌 → 汇总
import { sfx } from '../../src/lib/sfx.js';
import { loadCrystal, spendCrystalOrb, hasCrystalOrb, ORB_THRESHOLD } from '../../src/lib/crystal.js';
import { mountCrystalOrb } from '../../src/lib/crystal-orb.js?v=43';
import * as THREE from 'three';
import {
  PACK_VERT, PACK_FRAG, BURST_VERT, BURST_FRAG, SPARK_VERT, SPARK_FRAG,
  UR_NOVA_VERT, UR_NOVA_FRAG, UR_ORBIT_FRAG, UR_VORTEX_VERT, UR_VORTEX_FRAG,
  PACK_BEAM_VERT, PACK_BEAM_FRAG, PACK_STAR_VERT, PACK_STAR_FRAG,
  SHINY_RING_VERT, SHINY_RING_FRAG,
} from './shaders.js?v=7';
import { drawPackArt, drawPackBackArt } from './frames.js?v=44';
import { loadImage } from './art.js?v=44';
import { CardView } from './card.js?v=44';
import { rollPack, PACK_FEATURED, RARITY } from './data.js?v=2';
import { rarityBadgeSvg } from './ui.js?v=44';
import { clamp, lerp, damp, wrapDiff, mod, ease, hexToRgb, smoothstep } from './util.js?v=43';

const PACK_W = 2.0;
const PACK_H = 3.0;
const TEAR_V = 0.868;
const TEAR_BAND = 0.05;     // 只有按在虚线这条带里才允许划开（uv.y 单位，卡包高 3.0 → 约 0.15 世界单位）
const PACK_T = 0.34;        // 枕形中央厚度（卡包宽 2.0 → 约 17%，转起来能看出鼓包）
const EDGE_T = 0.006;       // 压边处的最小厚度：两片不能完全共面，否则深度测试打平、正面会被背面盖掉
const CRIMP = 0.088;        // 上下封口带宽度（uv.y）
const CRIMP_RAMP = 0.13;    // 封口带 → 袋身的鼓起过渡
const FLOOR_Y = -2.2;
const TAN = Math.tan((30 * Math.PI) / 360);
const RING_R = 4.3;
const RING_Z = 0.6;
const PACK_COUNT = 8;
const STAGE = { x: 0, y: -0.05, z: 2.4, s: 0.76 };
// 登场（入场动作）时长：之前要 1.1~2.1s 才落定，切一张像等一次加载；
// 压到 0.46~0.95s，落定后由玩家点击切下一张，干脆利落
const REVEAL_DUR = [0.46, 0.54, 0.72, 1.05];
const AUTO_DUR = [0.34, 0.38, 0.5, 1.05]; // 「展开全部」自动模式下的入场时长（最高稀有度 UR 保持完整震撼演出）
const FIRE_AT = 0.62;       // 入场进度到这里触发登场光效
const SLIDE_FRAC = 0.45;    // 第一张登场动画里「从包口滑出」占的比例

const _inv = new THREE.Matrix4();
const _mirror = new THREE.Matrix4().set(1, 0, 0, 0, 0, -1, 0, 2 * FLOOR_Y, 0, 0, 1, 0, 0, 0, 0, 1);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _size = new THREE.Vector2();

let bodyGeo = null;
let stripGeo = null;

const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// 枕形厚度分布：横向是超椭圆截面（两侧压边薄、中间鼓），
// 纵向在上下封口带压平、袋身鼓起。撕口（0.868）落在鼓起过渡的尾巴上，撕下来的那条是薄薄的一片。
function pillow(u, v) {
  const x = Math.abs(u * 2 - 1);
  const fx = Math.pow(Math.max(0, 1 - Math.pow(x, 2.2)), 1 / 2.2);
  const fy = sstep(CRIMP, CRIMP + CRIMP_RAMP, v) * (1 - sstep(1 - CRIMP - CRIMP_RAMP, 1 - CRIMP, v));
  return fx * fy;
}

// 解析法线：袋身和撕下来的那条用同一个函数算，接缝处法线完全一致，
// 不会出现「包装被切开」的那道明暗断线。
function pillowNormal(u, v, sign, out, o) {
  const e = 1e-4;
  const u0 = Math.max(0, u - e);
  const u1 = Math.min(1, u + e);
  const v0 = Math.max(0, v - e);
  const v1 = Math.min(1, v + e);
  const dPdu = (pillow(u1, v) - pillow(u0, v)) / (u1 - u0);
  const dPdv = (pillow(u, v1) - pillow(u, v0)) / (v1 - v0);
  const T = PACK_T * 0.5;
  const nx = -sign * dPdu * T * PACK_H;
  const ny = -sign * dPdv * T * PACK_W;
  const nz = PACK_W * PACK_H;
  const len = Math.hypot(nx, ny, nz) || 1;
  out[o] = nx / len;
  out[o + 1] = ny / len;
  out[o + 2] = nz / len;
}

// 一片卡包 = 正面一片 + 背面一片，四周在压边处合拢。
// 顶点属性 sheet = +1 / -1 告诉片元着色器这是哪一片。
function buildPackGeometry(v0, v1, nx, ny) {
  const cols = nx + 1;
  const rows = ny + 1;
  const n = cols * rows;
  const pos = new Float32Array(n * 2 * 3);
  const nrm = new Float32Array(n * 2 * 3);
  const uv = new Float32Array(n * 2 * 2);
  const sheet = new Float32Array(n * 2);
  for (let s = 0; s < 2; s++) {
    const sign = s === 0 ? 1 : -1;
    for (let j = 0; j < rows; j++) {
      const v = v0 + ((v1 - v0) * j) / ny;
      for (let i = 0; i < cols; i++) {
        const u = i / nx;
        const k = s * n + j * cols + i;
        pos[k * 3] = (u - 0.5) * PACK_W;
        pos[k * 3 + 1] = (v - 0.5) * PACK_H;
        pos[k * 3 + 2] = sign * (EDGE_T + pillow(u, v) * PACK_T * 0.5);
        pillowNormal(u, v, sign, nrm, k * 3);
        uv[k * 2] = u;
        uv[k * 2 + 1] = v;
        sheet[k] = sign;
      }
    }
  }
  const idx = [];
  for (let s = 0; s < 2; s++) {
    const off = s * n;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = off + j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (s === 0) idx.push(a, b, d, a, d, c);   // 正面：逆时针，朝 +z
        else idx.push(a, d, b, a, c, d);          // 背面：绕序反向，朝 -z
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('sheet', new THREE.BufferAttribute(sheet, 1));
  g.setIndex(idx);
  return g;
}

function geometries() {
  if (bodyGeo) return;
  // 袋身只到撕口为止；撕口以上单独一片，撕开时整条掀走。细分给足，鼓包才够圆润
  bodyGeo = buildPackGeometry(0, TEAR_V, 72, 56);
  stripGeo = buildPackGeometry(TEAR_V, 1, 72, 12);
}

function packMaterial(tex, backTex, { mirror = false, strip = false } = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: PACK_VERT,
    fragmentShader: PACK_FRAG,
    uniforms: {
      tPack: { value: tex },
      tPackBack: { value: backTex },
      uCamLocal: { value: new THREE.Vector3(0, 0, 8) },
      uLightLocal: { value: new THREE.Vector3(-0.4, 0.5, 0.75).normalize() },
      uColA: { value: new THREE.Color() },
      uGlowCol: { value: new THREE.Color() },
      uTime: { value: 0 },
      uDim: { value: 1 },
      uFade: { value: 1 },
      uOpen: { value: 0 },
      uCut: { value: 0 },
      uAway: { value: 0 },
      uStrip: { value: strip ? 1 : 0 },
      uSeed: { value: 0 },
      uGlow: { value: 1 },
      uMirror: { value: mirror ? 1 : 0 },
      uHint: { value: 0 },
      uUrPack: { value: 0 },
    },
    transparent: true,
    // 真实几何有前后两片：写深度才能在任何角度都正确遮挡（正面盖住背面、包内壁露出）
    depthTest: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
}

function makeNode(card, tex, backTex, index) {
  geometries();
  const group = new THREE.Group();
  const tilt = new THREE.Group();
  group.add(tilt);
  const body = new THREE.Mesh(bodyGeo, packMaterial(tex, backTex));
  const strip = new THREE.Mesh(stripGeo, packMaterial(tex, backTex, { strip: true }));
  body.renderOrder = 0;
  strip.renderOrder = 1;
  body.userData.pack = index;
  strip.userData.pack = index;
  tilt.add(body, strip);

  const mirrorHolder = new THREE.Group();
  mirrorHolder.matrixAutoUpdate = false;
  const mBody = new THREE.Mesh(bodyGeo, packMaterial(tex, backTex, { mirror: true }));
  const mStrip = new THREE.Mesh(stripGeo, packMaterial(tex, backTex, { mirror: true, strip: true }));
  mBody.renderOrder = -2;
  mStrip.renderOrder = -1;
  mirrorHolder.add(mBody, mStrip);

  const col = new THREE.Color(card.color);
  const mats = [body.material, strip.material];
  const mMats = [mBody.material, mStrip.material];
  for (const m of [...mats, ...mMats]) {
    m.uniforms.uColA.value.copy(col);
    m.uniforms.uGlowCol.value.copy(col);
    m.uniforms.uSeed.value = index * 1.7 + 0.3;
  }
  return {
    card, index, group, tilt, body, strip, mirrorHolder, mats, mMats,
    dim: 1, fade: 1, fresh: true,
    px: 0, py: 0, pz: 0, pry: 0, ps: 1,
  };
}

export class PackScene {
  constructor(app) {
    this.app = app;
    this.glow = 1;
    this.bgDim = 1;
    this.state = 'idle';
    this.built = false;
    this.group = new THREE.Group();
    this.group.visible = false;
    this.nodes = [];
    this.ringPos = 0;
    this.ringTarget = 0;
    this.lastInput = 0;
    this.sel = 0;
    this.inspect = 0;
    this.cut = 0;
    this.away = 0;
    this.open = 0;
    this.revealK = 0;
    this.slideK = 0;
    this.tearHold = false;
    this.fallHold = -1;        // 调试 / 截图用：>= 0 时把「卡包掉走」钉在指定进度
    this.packFade = 1;
    this.drag = null;
    this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    this.cards = [];
    this.rarities = []; // 与 this.cards 一一对应的稀有度
    this.ranks = []; // 与 this.cards 一一对应的斗地主编号
    this.shinies = []; // 与 this.cards 一一对应的闪光标记（仅大王/小王 UR 可为 true）
    this.cursor = 0;
    this.slotViews = [];
    this.stage = null;
    this.anims = new Map();
    this.burst = null;
    this.sparks = null;
    this.burst2 = null;
    this.sparks2 = null;
    this.burstT = -1;
    this.sparkT = -1;
    this.burstT2 = -1;
    this.sparkT2 = -1;
    this.fxDur = 1.35;
    this.fxDur2 = 1.35;
    // UR 最高稀有度专属超新星神光幕 + 双重 3D 星轨环 + 520 细星尘 + 闪光专属星环 + 镜头震荡
    this.urNova = null;
    this.urOrbit1 = null;
    this.urOrbit2 = null;
    this.urVortex = null;
    this.shinyRing = null;
    this.shinyRingT = -1;
    this.urFxT = -1;
    this.urFxDur = 2.65;
    this.urShake = 0;
    // 抽到最高稀有度 UR 时暂停自动展开并单独居中展示（淡出两侧卡，等待玩家点击卡牌后再继续）
    this.urHold = false;
    this.urSoloDim = 0;
    // 含最高稀有度 UR（大小王）/ 闪光大王小王的卡包切开专属演出
    this.packHasUr = false;
    this.packHasShiny = false;
    this._pendingDraws = null;
    this._forceNextDraws = null;
    this.packBeam = null;
    this.packStars = null;
    this.packUrFxT = -1;
    this.packUrFxDur = 2.45;
    this.packBeamPower = 0;
    // 抽卡界面 3D 炫彩水晶球 HUD
    this._orbRenderer = null;
    this._orbToastTimer = 0;
    this._orbFxTimer = 0;
    this._onCrystalEv = () => this._syncCrystalHud();
    window.addEventListener('poke:crystal', this._onCrystalEv);
    window.addEventListener('storage', (ev) => {
      if (ev.key === 'poke_duel_crystal_v1') this._syncCrystalHud();
    });
    this.camZ = 9.6;
    this.glowBoost = 0;
    this.bloomK = 0;
    // 入场：卡包围成小圈，快速旋转并放大到最终环形
    this.introT = 1;
    this.introActive = false;
    this.introHold = false;
    this.introDur = 1.0;
    this.introTotal = 1.0;
    this.introSpin = 2.4;
    this.ringStart = 0;
    // 汇总页收纳：点击卡牌 → 向画面中心下方聚拢
    this.collectT = -1;
    this.collectHold = false;
    this.collectFrom = [];
    this.collected = false;
    // 撕口「挣扎」抖动
    this.wobbleT = -1;
    this.wobbleDur = 1.18;
    this.wobbleHold = false;
    // 「展开全部」自动展示
    this.auto = false;
    this.revealBtn = false;
    // 调试：把选中的卡包翻到背面看
    this.flipSel = false;
    this._buildPromise = null;
    this._sessionToken = 0;
  }

  // ---------- 生命周期 ----------
  async enter() {
    const { app } = this;
    const token = ++this._sessionToken;
    this.drag = null;
    if (!this._orbRenderer) {
      const cvs = app.$('packOrbCanvas');
      if (cvs) this._orbRenderer = mountCrystalOrb(cvs, { size: 96 });
    }
    this._orbRenderer?.setPaused(false);
    this._syncCrystalHud();
    this._setUrOverlay(false);
    if (!this.built) {
      if (!this._buildPromise) {
        this._buildPromise = this._build().catch((err) => {
          this._buildPromise = null;
          throw err;
        });
      }
      await this._buildPromise;
    }
    if (token !== this._sessionToken || app.mode !== 'pack' || this.state !== 'idle') return;
    if (!this.nodes.length) return;
    this.group.visible = true;
    app.scene.add(this.group);
    for (const v of app.views) v.setVisible(false);
    this._reset();
    this.drag = null;
    this.state = 'ring';
    this.ringTarget = Math.round(this.ringPos);
    app.ui.packSummary(false);
    app.ui.packBadge(null);
    app.ui.packRevealAll(false);
    this._setUrOverlay(false);
    this._syncCrystalHud();
    app.ui.packHint('拖拽或滚轮旋转卡包 · <b>点击卡包</b>单独观察');
    this._startIntro();
    const curNode = this.nodes[mod(Math.round(this.ringTarget), this.nodes.length)];
    if (curNode) this._syncBg(curNode.card);
  }

  // 入场：卡包保持围成一圈 —— 一开始半径很小、彼此靠得近，然后快速旋转着放大到最终环形
  _startIntro() {
    sfx('packSpin');
    this.introDur = 1.0;
    this.introTotal = 1.0;
    this.introSpin = 2.4;
    this.introT = 0;
    this.introActive = true;
    this.introHold = false;
    this.ringStart = this.ringTarget - this.introSpin;
    this.ringPos = this.ringStart;
  }

  exit() {
    const { app } = this;
    this._sessionToken++;
    this.drag = null;
    app.tweens.cancelAll();
    this.state = 'idle';
    this.group.visible = false;
    this.stage = null;
    this.anims.clear();
    this._hideFx();
    this._orbRenderer?.setPaused(true);
    for (const v of this.slotViews) v.setVisible(false);
    for (const v of app.views) {
      if (!v.card) continue;
      v.setVisible(false);
      v.setRarity(app.rarityOf(v.card), true, app.rankOf(v.card));
      v.holder.rotation.set(0, 0, 0);
      v.tilt.rotation.set(0, 0, 0);
    }
    app.ui.packHint('');
    app.ui.packBadge(null);
    app.ui.packSummary(false);
    app.ui.packRevealAll(false);
    if (app.post) {
      app.post.uniforms.uBloom.value = 0.24;
      app.post.uniforms.uHalo.value = 0.13;
    }
    this.introActive = false;
    this.introT = 1;
    this.wobbleT = -1;
    this.packHasUr = false;
    this.packHasShiny = false;
    this._pendingDraws = null;
    this.auto = false;
    this.revealBtn = false;
    this.collectT = -1;
    this.collectHold = false;
    this.collectFrom = [];
    this.collected = false;
    this.glow = 1;
    this.bgDim = 1;
  }

  // 再开一包：回到环形卡包
  restart() {
    if (this.state === 'idle' || !this.nodes.length) return;
    const { app } = this;
    this._sessionToken++;
    this.drag = null;
    app.tweens.cancelAll();
    this.stage = null;
    this.anims.clear();
    this._hideFx();
    this._orbRenderer?.setPaused(false);
    for (const v of this.slotViews) v.setVisible(false);
    this._reset();
    this.state = 'ring';
    this.ringTarget = Math.round(this.ringPos);
    app.ui.packSummary(false);
    app.ui.packBadge(null);
    app.ui.packRevealAll(false);
    this._setUrOverlay(false);
    this._syncCrystalHud();
    app.ui.packHint('拖拽或滚轮旋转卡包 · <b>点击卡包</b>单独观察');
    this._startIntro();
    const curNode = this.nodes[mod(Math.round(this.ringTarget), this.nodes.length)];
    if (curNode) this._syncBg(curNode.card);
  }

  async _build() {
    const { app } = this;
    app.ui.packHint('正在准备卡包…');
    const featured = PACK_FEATURED.map((id) => app.cards.find((c) => c.id === id)).filter(Boolean);
    const list = featured.length >= PACK_COUNT ? featured.slice(0, PACK_COUNT) : app.cards.slice(0, PACK_COUNT);
    const imgs = await Promise.all(list.map((c) => loadImage(c.image).catch(() => null)));
    for (const [i, card] of list.entries()) {
      if (globalThis.__PK_MOBILE_LANDSCAPE && i > 0) await new Promise(r => setTimeout(r, 0));
      const mkTex = (cv) => {
        if (globalThis.__PK_MOBILE_LANDSCAPE) {
          const small = document.createElement('canvas');
          small.width = 320;
          small.height = 480;
          small.getContext('2d').drawImage(cv, 0, 0, 320, 480);
          cv.width = cv.height = 1;
          cv = small;
        }
        const t = new THREE.CanvasTexture(cv);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = app.assets.maxAniso;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.needsUpdate = true;
        return t;
      };
      const tex = mkTex(drawPackArt(card, imgs[i]));
      const backTex = mkTex(drawPackBackArt(card));
      const node = makeNode(card, tex, backTex, i);
      this.nodes.push(node);
      this.group.add(node.group);
      this.group.add(node.mirrorHolder);
    }

    // 登场光效：两组（主光 + 传说卡的延迟回波）
    this.burst = this._makeBurstMesh(-1); // 画在卡牌后面：光束从卡牌背后放射出来
    this.burst2 = this._makeBurstMesh(-1);
    this.sparks = this._makeSparkPoints(260, 7);
    this.sparks2 = this._makeSparkPoints(220, 8);
    this.built = true;
  }

  _makeBurstMesh(order) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: BURST_VERT,
      fragmentShader: BURST_FRAG,
      uniforms: {
        uT: { value: 0 },
        uColA: { value: new THREE.Color() },
        uColB: { value: new THREE.Color() },
        uSeed: { value: 0 },
        uPower: { value: 1 },
        uTime: { value: 0 },
        uLevel: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    // 18×18：比原来大一倍，着色器里 p 同步乘 2，世界尺寸不变。
    // 目的只有一个 —— 光效有足够的地方自然淡出，不会被四边形边界切成一条直线
    const m = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), mat);
    m.renderOrder = order;
    m.visible = false;
    m.frustumCulled = false;
    this.group.add(m);
    return m;
  }

  _makeSparkPoints(count, order) {
    const dir = new Float32Array(count * 3);
    const rnd = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const el = (Math.random() - 0.35) * 1.5;
      dir[i * 3] = Math.cos(a) * Math.cos(el);
      dir[i * 3 + 1] = Math.sin(el);
      dir[i * 3 + 2] = Math.sin(a) * Math.cos(el) * 0.5;
      rnd[i * 4] = Math.random();
      rnd[i * 4 + 1] = Math.random();
      rnd[i * 4 + 2] = Math.random();
      rnd[i * 4 + 3] = Math.random();
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    sg.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
    sg.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 4));
    const mat = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      uniforms: {
        uT: { value: 0 },
        uSize: { value: 0.06 },
        uScale: { value: 1600 },
        uColA: { value: new THREE.Color() },
        uColB: { value: new THREE.Color() },
        uHue: { value: 0 },
        uUp: { value: 0 },
        uLevel: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(sg, mat);
    pts.renderOrder = order;
    pts.visible = false;
    pts.frustumCulled = false;
    this.group.add(pts);
    return pts;
  }

  // 构建 UR 最高稀有度专属 3D 超新星特效组（神光幕 + 双重星轨环 + 360 螺旋星辉）
  _ensureUrFx() {
    if (this.urNova) return;
    // 1) 超新星神光幕与三重彩虹冲击波
    const novaMat = new THREE.ShaderMaterial({
      vertexShader: UR_NOVA_VERT,
      fragmentShader: UR_NOVA_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uT: { value: 0 },
        uAmbient: { value: 0 },
        uShinyMode: { value: 0 },
        uColA: { value: new THREE.Color('#ffd866') },
        uColB: { value: new THREE.Color('#ff66d8') },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.urNova = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 9.6), novaMat);
    this.urNova.renderOrder = 24;
    this.urNova.visible = false;
    this.urNova.frustumCulled = false;
    this.group.add(this.urNova);

    // 2) 两道 3D 立体倾斜反向旋转的七彩圣金星轨环
    const makeOrbit = (rIn, rOut, order) => {
      const g = new THREE.RingGeometry(rIn, rOut, 72, 1, 0, Math.PI * 2);
      const pos = g.attributes.position;
      const uv = g.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        const r = Math.hypot(x, y);
        const ang = Math.atan2(y, x);
        uv.setXY(i, (ang + Math.PI) / (Math.PI * 2), clamp((r - rIn) / Math.max(1e-4, rOut - rIn)));
      }
      uv.needsUpdate = true;
      const m = new THREE.ShaderMaterial({
        vertexShader: UR_NOVA_VERT,
        fragmentShader: UR_ORBIT_FRAG,
        uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uShinyMode: { value: 0 } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.renderOrder = order;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    this.urOrbit1 = makeOrbit(1.72, 2.02, 26);
    this.urOrbit2 = makeOrbit(2.14, 2.38, 27);

    // 3) 520 枚高精度极细非规律单次迸发星尘粒子（有机多速簇状炸裂，自然飘散熄灭，绝不重复爆炸）
    const count = 520;
    const origins = new Float32Array(count * 3);
    const vels = new Float32Array(count * 4);
    const seeds = new Float32Array(count * 4);
    // 生成几个随机有机喷射主方向簇，让爆炸呈现真实的烟花/星爆非均匀层次感
    const clusters = Array.from({ length: 7 }, () => {
      const a = Math.random() * Math.PI * 2;
      return { ang: a, spread: 0.25 + Math.random() * 0.45, boost: 1.15 + Math.random() * 0.85 };
    });
    for (let i = 0; i < count; i++) {
      // 起点微散落在卡面边缘附近，避免从数学单点挤出
      const oa = Math.random() * Math.PI * 2;
      const orad = Math.pow(Math.random(), 0.7) * 0.72;
      origins[i * 3 + 0] = Math.cos(oa) * orad * 0.82;
      origins[i * 3 + 1] = Math.sin(oa) * orad * 1.12;
      origins[i * 3 + 2] = (Math.random() - 0.5) * 0.24;

      // 65% 随机全向四散 + 35% 归入随机方向簇，形成有机不规律星爆
      let ang = Math.random() * Math.PI * 2;
      let speedMul = 1.0;
      if (Math.random() < 0.35) {
        const cl = clusters[Math.floor(Math.random() * clusters.length)];
        ang = cl.ang + (Math.random() - 0.5) * 2.0 * cl.spread;
        speedMul = cl.boost;
      }
      // 幂律速度分布：有高速飞溅细星、也有慢速萦绕微尘
      const speed = (1.35 + Math.pow(Math.random(), 1.65) * 7.8) * speedMul;
      const elev = (Math.random() - 0.46) * 0.92;
      vels[i * 4 + 0] = Math.cos(ang) * speed * (0.85 + Math.random() * 0.35);
      vels[i * 4 + 1] = (Math.sin(ang) * 0.92 + elev * 0.55) * speed;
      vels[i * 4 + 2] = (Math.random() - 0.45) * speed * 0.42;
      vels[i * 4 + 3] = 1.55 + Math.random() * 2.45; // 各自独立的空气阻力

      seeds[i * 4 + 0] = Math.random() * 0.085;        // 微小随机错峰起爆
      seeds[i * 4 + 1] = Math.random();                // 尺寸权重（80% 极细微尘 + 20% 纤细星芒）
      seeds[i * 4 + 2] = 0.55 + Math.random() * 0.46;  // 各自独立寿命，自然错落消散
      seeds[i * 4 + 3] = Math.random();                // 色相与湍流相位
    }
    const vg = new THREE.BufferGeometry();
    vg.setAttribute('position', new THREE.BufferAttribute(origins, 3));
    vg.setAttribute('aVel', new THREE.BufferAttribute(vels, 4));
    vg.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    const vMat = new THREE.ShaderMaterial({
      vertexShader: UR_VORTEX_VERT,
      fragmentShader: UR_VORTEX_FRAG,
      uniforms: { uT: { value: 0 }, uTime: { value: 0 }, uScale: { value: 1400 }, uShinyMode: { value: 0 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.urVortex = new THREE.Points(vg, vMat);
    this.urVortex.renderOrder = 35;
    this.urVortex.visible = false;
    this.urVortex.frustumCulled = false;
    this.group.add(this.urVortex);

    // 4) 闪光大王/小王专属：经典宝可梦「闪光星环」前景双波扩散特效（清晰锐利的四角钻星环）
    const srMat = new THREE.ShaderMaterial({
      vertexShader: SHINY_RING_VERT,
      fragmentShader: SHINY_RING_FRAG,
      uniforms: { uT: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shinyRing = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 5.6), srMat);
    this.shinyRing.renderOrder = 36;
    this.shinyRing.visible = false;
    this.shinyRing.frustumCulled = false;
    this.group.add(this.shinyRing);
  }

  _fireUrSupernova(card, pos, shiny = false, rank = '日') {
    this._ensureUrFx();
    const isShiny = !!shiny;
    this.urFxT = 0;
    this.urShake = isShiny ? 1.15 : 1.0;
    this.urNova.position.set(pos.x, pos.y, pos.z - 0.55);
    this.urNova.material.uniforms.uColA.value.set(isShiny ? '#9ef8ff' : (card.color || '#ffd866'));
    this.urNova.material.uniforms.uColB.value.set(isShiny ? '#ff9cf6' : (card.color2 || '#ff66d8'));
    this.urNova.material.uniforms.uT.value = 0;
    this.urNova.material.uniforms.uShinyMode.value = isShiny ? 1 : 0;
    this.urNova.visible = true;

    this.urOrbit1.position.set(pos.x, pos.y, pos.z - 0.18);
    this.urOrbit1.rotation.set(0.72, 0.35, 0);
    this.urOrbit1.material.uniforms.uShinyMode.value = isShiny ? 1 : 0;
    this.urOrbit1.visible = true;
    this.urOrbit2.position.set(pos.x, pos.y, pos.z - 0.18);
    this.urOrbit2.rotation.set(-0.66, -0.42, 0.9);
    this.urOrbit2.material.uniforms.uShinyMode.value = isShiny ? 1 : 0;
    this.urOrbit2.visible = true;

    this.urVortex.position.set(pos.x, pos.y, pos.z - 0.10);
    this.urVortex.material.uniforms.uT.value = 0;
    this.urVortex.visible = true;

    if (this.shinyRing) {
      if (isShiny) {
        this.shinyRingT = 0;
        this.shinyRing.position.set(pos.x, pos.y, pos.z + 0.16);
        this.shinyRing.material.uniforms.uT.value = 0;
        this.shinyRing.visible = true;
      } else {
        this.shinyRingT = -1;
        this.shinyRing.visible = false;
      }
    }
    this._setUrOverlay(true, isShiny, rank);
  }

  // 构建含最高稀有度 UR（大小王）卡包切开时的专属包口圣光柱 + 五角星/四角星/极细粒子喷泉
  _ensureUrPackFx() {
    if (this.packBeam && this.packStars) return;
    // 1) 包口向上扇形冲天的圣金七彩神光幕（纯径向/扇形 SDF，在四边形内部自然归零）
    const beamMat = new THREE.ShaderMaterial({
      vertexShader: PACK_BEAM_VERT,
      fragmentShader: PACK_BEAM_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPower: { value: 0 },
        uPulse: { value: 0 },
        uShinyMode: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.packBeam = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 11.0), beamMat);
    // 放在卡包背面图层，让圣光从撕开的袋口背后与上方冲天涌出，不泛白遮挡卡包封面
    this.packBeam.renderOrder = -1;
    this.packBeam.visible = false;
    this.packBeam.frustumCulled = false;
    this.group.add(this.packBeam);

    // 2) 440 枚高精闪耀五角星、四角星芒与极细虹彩星尘（从撕开的包口呈有机扇形喷泉迸发）
    const count = 440;
    const origins = new Float32Array(count * 3);
    const vels = new Float32Array(count * 4);
    const seeds = new Float32Array(count * 4);
    const kinds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      // 起点沿撕开的水平包口缝隙分布
      const sx = (Math.random() - 0.5) * 1.72;
      origins[i * 3 + 0] = sx;
      origins[i * 3 + 1] = (Math.random() - 0.35) * 0.14;
      origins[i * 3 + 2] = (Math.random() - 0.4) * 0.24;

      // 两波高潮喷涌（刚撕开瞬间 + 封口弹出剧烈摇晃高潮）+ 期间持续星辉喷洒
      const rWave = Math.random();
      let delay;
      if (rWave < 0.48) delay = Math.random() * 0.12;             // 第一波：撕开瞬间喷涌
      else if (rWave < 0.80) delay = 0.22 + Math.random() * 0.20; // 第二波：剧烈摇晃/封口飞出爆发
      else delay = Math.random() * 0.40;                          // 期间持续细碎星辰溢出

      // 向上及向两侧广阔扇形冲天喷射，让五角星与细星尘迸发到卡包上方与左右暗夜背景中
      const fanAng = Math.PI * (0.04 + Math.random() * 0.92);
      const speed = 2.6 + Math.pow(Math.random(), 1.25) * 8.2;
      vels[i * 4 + 0] = Math.cos(fanAng) * speed * (0.95 + Math.random() * 0.45) + sx * 1.1;
      vels[i * 4 + 1] = Math.sin(fanAng) * speed * (0.82 + Math.random() * 0.38) + 0.55;
      vels[i * 4 + 2] = (Math.random() - 0.28) * speed * 0.45;
      vels[i * 4 + 3] = 1.15 + Math.random() * 1.75; // 各自独立阻尼

      seeds[i * 4 + 0] = delay;
      seeds[i * 4 + 1] = Math.random();                // 尺寸权重
      seeds[i * 4 + 2] = 0.48 + Math.random() * 0.42;  // 各自独立寿命
      seeds[i * 4 + 3] = Math.random();                // 色相与旋转相位
      kinds[i] = Math.random();                        // 18% 五角星 + 16% 四角星芒 + 66% 极细星尘
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(origins, 3));
    sg.setAttribute('aVel', new THREE.BufferAttribute(vels, 4));
    sg.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    sg.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    const sMat = new THREE.ShaderMaterial({
      vertexShader: PACK_STAR_VERT,
      fragmentShader: PACK_STAR_FRAG,
      uniforms: { uT: { value: 0 }, uTime: { value: 0 }, uScale: { value: 1400 }, uShinyMode: { value: 0 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.packStars = new THREE.Points(sg, sMat);
    this.packStars.renderOrder = 9;
    this.packStars.visible = false;
    this.packStars.frustumCulled = false;
    this.group.add(this.packStars);
  }

  _fireUrPackTearFx(pos, shiny = false) {
    this._ensureUrPackFx();
    const isShiny = !!shiny;
    this.packUrFxT = 0;
    this.packBeamPower = isShiny ? 1.15 : 0.96;
    this.packBeam.position.set(pos.x, pos.y + 1.48, pos.z - 0.14);
    this.packBeam.material.uniforms.uPower.value = isShiny ? 1.05 : 0.88;
    this.packBeam.material.uniforms.uPulse.value = 1.0;
    this.packBeam.material.uniforms.uShinyMode.value = isShiny ? 1 : 0;
    this.packBeam.visible = true;

    this.packStars.position.set(pos.x, pos.y, pos.z + 0.14);
    this.packStars.material.uniforms.uT.value = 0;
    this.packStars.material.uniforms.uShinyMode.value = isShiny ? 1 : 0;
    this.packStars.visible = true;
  }

  _setUrOverlay(show, shiny = false, rank = '日') {
    const el = this.app.$('packUrOverlay');
    if (!el) return;
    el.classList.toggle('show', !!show);
    el.classList.toggle('is-shiny', !!show && !!shiny);
    const kicker = el.querySelector('.pub-kicker');
    const title = el.querySelector('.pub-title');
    if (kicker) kicker.textContent = shiny ? '✦ SHINY MIRACLE · 闪光奇迹 ✦' : 'ULTRA RARE · LEGENDARY PULL';
    if (title) title.textContent = shiny
      ? (rank === '日' ? '✦ 闪光大王 · SHINY UR ✦' : '✦ 闪光小王 · SHINY UR ✦')
      : '✦ UR · 传说降临 ✦';
  }

  _syncCrystalHud(fxMode = null) {
    const { app } = this;
    const st = loadCrystal();
    const hud = app.$('packOrbHud');
    const countEl = app.$('packOrbCount');
    const numEl = app.$('packOrbNumText');
    const ptsEl = app.$('packOrbPts');
    const ringEl = app.$('packOrbRing');
    if (countEl) countEl.textContent = st.infinite ? '∞' : String(st.orbs);
    if (numEl) numEl.textContent = st.infinite ? '×∞' : `×${st.orbs}`;
    if (ptsEl) ptsEl.textContent = st.infinite
      ? '开发者模式 · 无限水晶球（零消耗）'
      : `积分 ${st.points} / ${ORB_THRESHOLD} · 每包消耗 1 颗`;
    if (ringEl) {
      const C = 153.94;
      ringEl.style.strokeDashoffset = (C * (1 - st.progress)).toFixed(2);
    }
    const active = hasCrystalOrb(st);
    this._orbRenderer?.setActive?.(active);
    if (hud) {
      hud.classList.toggle('has-orbs', active);
      hud.classList.toggle('is-empty', !active);
      if (fxMode === 'shake' || fxMode === 'spend') {
        hud.classList.remove('is-shake', 'is-spend');
        void hud.offsetWidth;
        hud.classList.add(fxMode === 'shake' ? 'is-shake' : 'is-spend');
        clearTimeout(this._orbFxTimer);
        this._orbFxTimer = setTimeout(() => hud.classList.remove('is-shake', 'is-spend'), 900);
      }
    }
    if (fxMode === 'spend') this._orbRenderer?.triggerPulse?.(1.35);
    return st;
  }

  _showOrbToast(msg) {
    const el = this.app.$('packOrbToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._orbToastTimer);
    this._orbToastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  _warnNoOrb() {
    sfx('off');
    this._syncCrystalHud('shake');
    this._showOrbToast('水晶球不足！去牌局收服宝可梦累积 10000 积分可获得 1 颗水晶球');
  }

  _reset() {
    this.cut = 0;
    this.away = 0;
    this.open = 0;
    this.inspect = 0;
    this.revealK = 0;
    this.slideK = 0;
    this.tearHold = false;
    this.fallHold = -1;        // 调试 / 截图用：>= 0 时把「卡包掉走」钉在指定进度
    this.packFade = 1;
    this.glowBoost = 0;
    this.bloomK = 0;
    this.drag = null;
    this.auto = false;
    this.revealBtn = false;
    this.introActive = false;
    this.introT = 1;
    this.introHold = false;
    this.wobbleT = -1;
    this.wobbleHold = false;
    this.packHasUr = false;
    this.packHasShiny = false;
    this._pendingDraws = null;
    this.collectT = -1;
    this.collectHold = false;
    this.collectFrom = [];
    this.collected = false;
    this.flipSel = false;
    for (const node of this.nodes) {
      node.fresh = true;
      node.strip.visible = true;
      node.fade = 1;
      node.dim = 1;
      node.group.rotation.set(0, 0, 0);
    }
  }

  _hideFx() {
    this.burstT = -1;
    this.sparkT = -1;
    this.burstT2 = -1;
    this.sparkT2 = -1;
    this.urFxT = -1;
    this.shinyRingT = -1;
    this.urShake = 0;
    this.urHold = false;
    this.urSoloDim = 0;
    this.packUrFxT = -1;
    this.packBeamPower = 0;
    if (this.burst) this.burst.visible = false;
    if (this.sparks) this.sparks.visible = false;
    if (this.burst2) this.burst2.visible = false;
    if (this.sparks2) this.sparks2.visible = false;
    if (this.urNova) this.urNova.visible = false;
    if (this.urOrbit1) this.urOrbit1.visible = false;
    if (this.urOrbit2) this.urOrbit2.visible = false;
    if (this.urVortex) this.urVortex.visible = false;
    if (this.shinyRing) this.shinyRing.visible = false;
    if (this.packBeam) this.packBeam.visible = false;
    if (this.packStars) this.packStars.visible = false;
    this._setUrOverlay(false);
  }

  _syncBg(card) {
    const { app } = this;
    app.bgTargetA.set(card.color);
    app.bgTargetB.set(card.color2);
  }

  // ---------- 输入 ----------
  _pick(x, y) {
    const { app } = this;
    app._ndc.set((x / window.innerWidth) * 2 - 1, -((y / window.innerHeight) * 2 - 1));
    app.raycaster.setFromCamera(app._ndc, app.camera);
    // 袋身只到撕口为止，封口那一条是单独的网格：两块都要参与拾取
    const meshes = [];
    for (const n of this.nodes) {
      if (n.fade <= 0.3) continue;
      meshes.push(n.body);
      if (n.strip.visible) meshes.push(n.strip);
    }
    const hits = app.raycaster.intersectObjects(meshes, false);
    this._hitV = hits.length && hits[0].uv ? hits[0].uv.y : -1;
    return hits.length ? hits[0].object.userData.pack : -1;
  }

  _project(x, y, z) {
    _v.set(x, y, z).project(this.app.camera);
    return { x: (_v.x * 0.5 + 0.5) * window.innerWidth, y: (-_v.y * 0.5 + 0.5) * window.innerHeight };
  }

  onPointerDown(e) {
    if (this.state === 'idle' || this.state === 'loading') return;
    const hit = this._pick(e.clientX, e.clientY);
    // 只有按在虚线（撕口线）上才允许划开：按下点必须落在撕口带内
    const onLine = hit >= 0 && Math.abs(this._hitV - TEAR_V) < TEAR_BAND;
    this.drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: 0,
      t0: performance.now(),
      onPack: hit >= 0,
      onLine,
      hit,
    };
    try { this.app.canvas.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  }

  onPointerMove(e) {
    this.pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    this.pointer.ty = -((e.clientY / window.innerHeight) * 2 - 1);
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    if (this.state === 'ring') {
      if (d.moved > 6) {
        if (this.introActive) {
          // 玩家在入场旋转期间主动拖拽：立刻接管环位，不再与入场动画打架
          this.introActive = false;
          this.introT = 1;
          this.ringTarget = this.ringPos;
        }
        this.ringTarget -= dx / 250;
        this.lastInput = performance.now();
      }
    } else if (this.state === 'inspect' && d.onLine) {
      // 从虚线处横向划开前先校验水晶球余额：为 0 且非无限模式时阻止切割并提示水晶球不足
      if (!hasCrystalOrb()) {
        this.cut = 0;
        if (!d.warnedNoOrb && d.moved > 10) {
          d.warnedNoOrb = true;
          this._warnNoOrb();
        }
        return;
      }
      // 从虚线处横向划开 → 切开进度跟随指针在封口处的位置
      const node = this.nodes[this.sel];
      if (!node) return;
      const half = PACK_W * 0.5 * node.ps;
      const y = node.py + (TEAR_V - 0.5) * PACK_H * node.ps;
      const left = this._project(-half, y, node.pz);
      const right = this._project(half, y, node.pz);
      this.cut = clamp((e.clientX - left.x) / Math.max(1, right.x - left.x));
      if (dx && this.cut > 0 && this.cut < 1) sfx('cut',.75+.6*this.cut);
      if (this.cut > 0.02) this.app.ui.packHint('');
    }
  }

  onPointerUp(e, cancelled = false) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    try { this.app.canvas.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
    if (cancelled) {
      if (this.state === 'inspect' && this.cut > 0) this._springBack();
      return;
    }
    const now = performance.now();
    const isClick = d.moved <= 10 && now - d.t0 < 1200;
    const { app } = this;
    const N = this.nodes.length;
    if (!N) return;

    if (this.state === 'ring') {
      if (!isClick) return;
      const front = mod(Math.round(this.ringTarget), N);
      if (d.hit === front) this._inspect();
      else if (d.hit >= 0) {
        if (this.introActive) {
          this.introActive = false;
          this.introT = 1;
        }
        this.ringTarget = Math.round(this.ringTarget) + wrapDiff(d.hit - front, N);
        this.lastInput = now;
      }
    } else if (this.state === 'inspect') {
      if (isClick) {
        if (!d.onPack) this._backToRing();
        return;
      }
      if (d.onLine) {
        if (!hasCrystalOrb()) {
          if (!d.warnedNoOrb) this._warnNoOrb();
          if (this.cut > 0) this._springBack();
          return;
        }
        if (this.cut >= 0.5) this._tear();
        else this._springBack();
      }
    } else if (this.state === 'reveal') {
      if (isClick) {
        // 最高稀有度 UR 单独展示阶段：防止爆炸瞬间误触跳过，且要求点击卡牌区域后再继续
        if (this.urHold) {
          const st = this.stage;
          if (!st || st.t < st.dur * 0.68) return;
          if (this._hitStageCard(e.clientX, e.clientY)) this.advance();
          return;
        }
        this.advance();
      }
    } else if (this.state === 'summary') {
      // 汇总页点击（卡牌或画面）：把卡牌向中心下方聚拢收纳
      if (isClick) this.collect();
    }
  }

  onWheel(e) {
    if (this.state !== 'ring') return;
    if (this.introActive) {
      this.introActive = false;
      this.introT = 1;
      this.ringTarget = this.ringPos;
    }
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 33;
    else if (e.deltaMode === 2) dy *= 400;
    this.ringTarget += clamp(dy / 120, -3, 3) * 0.5;
    this.lastInput = performance.now();
  }

  // 判定点击是否命中当前舞台中央的展示卡牌（射线检测 + 屏幕中央卡面兜底）
  _hitStageCard(x, y) {
    const st = this.stage;
    if (!st || !st.view) return true;
    const { app } = this;
    const nx = (x / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = -((y / Math.max(1, window.innerHeight)) * 2 - 1);
    app._ndc.set(nx, ny);
    app.raycaster.setFromCamera(app._ndc, app.camera);
    const hits = app.raycaster.intersectObject(st.view.mesh, false);
    if (hits.length > 0) return true;
    // 兜底：卡牌正中附近点击一律识别为点中卡牌
    return Math.abs(nx) <= 0.28 && Math.abs(ny) <= 0.48;
  }

  // 空格 / 回车 / 点击：推进到下一张（一次点击就切一张，不等入场动画播完）
  advance() {
    if (this.state !== 'reveal' || !this.stage) return;
    if (this.urHold && this.stage.t < this.stage.dur * 0.68) return;
    sfx('flip',1.14);
    const { app } = this;
    const st = this.stage;
    const view = st.view;
    // 入场动作还没播完就被切走：只保留最轻的光效反馈，不再等它落定
    if (!st.fired) {
      sfx('fan',1.1);
      st.fired = true;
      if (st.rarity >= 2) this.glowBoost = Math.max(this.glowBoost, st.rarity === 3 ? 0.6 : 0.35);
    }
    this.urHold = false;
    this.urFxT = -1;
    if (this.urNova) this.urNova.visible = false;
    if (this.urOrbit1) this.urOrbit1.visible = false;
    if (this.urOrbit2) this.urOrbit2.visible = false;
    if (this.urVortex) this.urVortex.visible = false;
    view.mesh.material.depthTest = false;
    view.overlay.material.depthTest = false;
    view.mesh.renderOrder = 20;
    view.overlay.renderOrder = 21;
    view.mirror.renderOrder = 2;
    this._animate(view, this._slot(this.cursor, this.cards.length, false), this.auto ? 0.3 : 0.4, ease.outCubic);
    this.stage = null;
    app.ui.packBadge(null);
    this._setUrOverlay(false);
    this.cursor++;
    if (this.cursor >= this.cards.length) this._finish();
    else this._deal();
  }

  // 「展开全部」：自动快速逐张展示剩下的卡牌；遇到最高稀有度 UR 自动停住并进入超强特效单独展示
  revealAll() {
    if (this.state !== 'reveal') return;
    const { app } = this;
    this.auto = true;
    this.revealBtn = false;
    app.ui.packRevealAll(false);
    const st = this.stage;
    if (st && st.rarity === 3) {
      this.urHold = true;
      app.ui.packHint('');
      const cta = app.$('packUrCta');
      if (cta) cta.textContent = '✦ 点击卡牌继续展开 ✦';
      return;
    }
    app.ui.packHint('自动展开中 · 抽到 UR 传说将自动暂停特写');
    if (st) {
      const d = AUTO_DUR[st.rarity];
      if (st.dur > d) {
        const k = clamp(st.t / st.dur);
        st.dur = d;
        st.t = Math.min(d, k * d);
      }
    }
  }

  // ---------- 状态切换 ----------
  _inspect() {
    const { app } = this;
    // 入场还没播完就点进来：先把散开动画收尾，免得两个位移动画打架
    this.introActive = false;
    this.introT = 1;
    this.introHold = false;
    this.ringPos = this.ringTarget;
    for (const node of this.nodes) node.fresh = true;
    this.state = 'inspect';
    sfx('focus',.88);
    this.cut = 0;
    const st = this._syncCrystalHud();
    if (st.infinite) {
      app.ui.packHint('在<b>虚线</b>处横向划开封口（无限水晶球 · 零消耗）· 点击空白处返回');
    } else if (st.orbs > 0) {
      app.ui.packHint(`在<b>虚线</b>处横向划开封口（消耗 1 颗水晶球 · 剩余 ${st.orbs} 颗）· 点击空白处返回`);
    } else {
      app.ui.packHint('<b>水晶球不足</b>（剩余 0 颗）· 划开封口需消耗 1 颗水晶球 · 点击空白处返回');
    }
  }

  _backToRing() {
    sfx('back');
    const { app } = this;
    this.state = 'ring';
    this._springBack();
    app.ui.packHint('拖拽或滚轮旋转卡包 · <b>点击卡包</b>单独观察');
  }

  _springBack() {
    const { app } = this;
    const from = this.cut;
    if (from > 0) sfx('off');
    app.ui.packHint('在<b>虚线</b>处横向划开封口 · 点击空白处返回');
    app.tweens.add({
      duration: 0.35,
      easing: ease.outCubic,
      update: (k) => { if (this.state === 'inspect') this.cut = lerp(from, 0, k); },
    });
  }

  // 调试 / 截图用：把撕开动画钉在某个进度（0~1），不走补间
  holdTear(k) {
    this.tearHold = true;
    this.state = 'tearing';
    this.cut = 1;
    this.open = 1;
    this.wobbleT = -1;
    this.wobbleHold = false;
    this.away = k;
  }

  _tear() {
    // 切割开启卡包时消耗 1 颗水晶球；余额不足则拦截并提示
    const spent = spendCrystalOrb();
    if (!spent.ok) {
      this._warnNoOrb();
      this._springBack();
      return;
    }
    this._syncCrystalHud('spend');
    sfx('tear');
    const { app } = this;
    const token = this._sessionToken;
    this.drag = null;
    this.state = 'tearing';
    this.tearHold = false;
    this.auto = false;
    app.ui.packRevealAll(false);
    app.ui.packHint('');
    // 提前抽取本包 8 张卡：区分「含闪光大小王」与「含普通大小王」，切开瞬间触发不同层级的预兆演出
    const preDraws = Array.isArray(this._forceNextDraws) && this._forceNextDraws.length
      ? this._forceNextDraws
      : rollPack(app.cards);
    this._forceNextDraws = null;
    this._pendingDraws = preDraws;
    // The draw is fixed as soon as the seal breaks. Let the art worker use
    // the tear animation to prepare these exact cards, including duplicates.
    if (app.phone) for (const draw of preDraws) app.assets.ensureArt(draw.card, 0).catch(() => {});
    const hasShiny = preDraws.some((d) => d.rarity === 3 && d.shiny);
    const hasUr = hasShiny || preDraws.some((d) => d.rarity === 3);
    this.packHasShiny = hasShiny;
    this.packHasUr = hasUr;
    const node = this.nodes[this.sel];
    if (!node) { this._startReveal(token); return; }
    const [r, g, b] = hexToRgb(node.card.color);
    const mouth = () => this._mouthPos(node);
    const urGoldCard = { color: '#ffd85c', color2: '#ff66d8' };
    const shinyPrismCard = { color: '#9cf8ff', color2: '#ff96f6' };
    app.tweens.to(this, 'cut', 1, 0.22, ease.outCubic).then((ok) => {
      if (ok === false || token !== this._sessionToken || this.state !== 'tearing' || this.tearHold) return false;
      this.open = 1;
      if (hasShiny) {
        // 含闪光大/小王：更加明亮炫彩的珍珠极光白彩闪 + 璀璨七彩极光光柱 + 耀眼钻石星辰爆发 + 高频闪光音效！
        app.ui.flashRare(0.28, '255,255,255', '128,248,255', 860, 2);
        sfx('surge', 1.32);
        sfx('shine', 1.62);
        this.glowBoost = 1.35;
        this.bloomK = 0.80;
        this.urShake = 0.86;
        this._fireUrPackTearFx(mouth(), true);
        this._fireFx(shinyPrismCard, mouth(), 0.58, {
          sparks: false, level: 1, up: 3.4, size: 0.68, dur: 1.28, hue: 0.45,
        }, 0);
        this.wobbleT = 0;
        this.wobbleHold = false;
        this.wobbleDur = 1.66;
        return app.tweens.to(this, 'away', 1, 0.84, ease.outCubic);
      }
      if (hasUr) {
        // 含普通大小王 UR：包口炸裂圣金七彩神光柱 + 五角星/四角星/极细粒子喷泉 + 剧烈三段递增摇晃
        app.ui.flashRare(0.28, '255,206,72', '255,96,216', 780, 1);
        sfx('surge', 1.18);
        sfx('shine', 1.28);
        this.glowBoost = 1.25;
        this.bloomK = 0.76;
        this.urShake = 0.68;
        this._fireUrPackTearFx(mouth(), false);
        this._fireFx(urGoldCard, mouth(), 0.58, {
          sparks: false, level: 1, up: 3.0, size: 0.62, dur: 1.18, hue: 0.25,
        }, 0);
        this.wobbleT = 0;
        this.wobbleHold = false;
        this.wobbleDur = 1.54;
        return app.tweens.to(this, 'away', 1, 0.78, ease.outCubic);
      }
      app.ui.flash(0.3, `${r},${g},${b}`, 560);
      sfx('surge');
      // 撕口一开，包装里的光就涌出来（彩色、往上喷）
      this._fireFx(node.card, mouth(), 0.62, {
        sparks: true, level: 0.35, up: 2.4, size: 0.46, dur: 0.95, hue: 0.15,
      }, 0);
      // 卡包开始「挣扎」：摇两下，越摇越厉害
      this.wobbleT = 0;
      this.wobbleHold = false;
      this.wobbleDur = 1.18;
      // 整条封口从左端卷起、翻到竖直后向上飘走
      return app.tweens.to(this, 'away', 1, 0.62, ease.outCubic);
    }).then((ok) => {
      if (ok === false || token !== this._sessionToken || this.state !== 'tearing' || this.tearHold) return false;
      node.strip.visible = false;
      if (hasShiny) {
        // 含闪光卡：封口弹飞瞬间二次珍珠极光炫彩爆发 + 清脆高频双星铃！
        sfx('packPop', 1.32);
        sfx('shine', 1.84);
        this.urShake = 1.22;
        this.glowBoost = 1.85;
        this.bloomK = 1.05;
        this.packBeamPower = 1.42;
        this._fireFx(shinyPrismCard, mouth(), 0.80, {
          sparks: false, level: 1, size: 0.86, dur: 1.08, hue: 0.78,
        }, 1);
        app.ui.flashRare(0.38, '255,255,255', '255,148,244', 760, 2);
        return app.tweens.wait(0.40);
      }
      if (hasUr) {
        // 封口弹飞瞬间二次爆发：包口强耀圣光 + 镜头震荡，紧接着大卡呼之欲出
        sfx('packPop', 1.2);
        sfx('shine', 1.48);
        this.urShake = 1.02;
        this.glowBoost = 1.45;
        this.bloomK = 0.88;
        this.packBeamPower = 1.22;
        this._fireFx(urGoldCard, mouth(), 0.66, {
          sparks: false, level: 1, size: 0.72, dur: 0.96, hue: 0.62,
        }, 1);
        app.ui.flashRare(0.24, '255,216,96', '110,224,255', 620, 1);
        return app.tweens.wait(0.36);
      }
      // 憋一下，再「蹦」地一抖，光再爆一次
      sfx('packPop');
      this._fireFx(node.card, mouth(), 0.5, {
        sparks: false, level: 0.5, size: 0.56, dur: 0.8, hue: 0.5,
      }, 1);
      app.ui.flash(0.22, `${r},${g},${b}`, 420);
      return app.tweens.wait(0.2);
    }).then((ok) => {
      if (ok === false || token !== this._sessionToken || this.state !== 'tearing' || this.tearHold) return;
      this._startReveal(token);
    });
  }

  // 撕口中心的世界位置（用于撕开时的冒光 / 粒子）
  _mouthPos(node) {
    return {
      x: node.px,
      y: node.py + (TEAR_V - 0.5) * PACK_H * node.ps + 0.04,
      z: node.pz + 0.22,
    };
  }

  async _startReveal(token = this._sessionToken) {
    const { app } = this;
    this.state = 'loading';
    // 每一张都是「宝可梦 + 稀有度 + 编号」各自独立的一张卡（复用撕开阶段已预抽出的本包结果）
    const draws = this._pendingDraws || rollPack(app.cards);
    this._pendingDraws = null;
    this.cards = draws.map((d) => d.card);
    this.rarities = draws.map((d) => d.rarity);
    this.ranks = draws.map((d) => d.rank);
    this.shinies = draws.map((d) => !!(d.rarity === 3 && d.shiny));
    this.cursor = 0;
    // 每个卡位用独立的卡牌视图（同一包内允许出现重复卡）
    while (this.slotViews.length < this.cards.length) {
      const v = new CardView(app.assets);
      v.addTo(app.scene);
      v.setVisible(false);
      this.slotViews.push(v);
    }
    for (const v of this.slotViews) {
      v.setVisible(false);
      v.ready = false;
      v.readyFade = 0;
    }
    try {
      await Promise.race([
        Promise.all(this.cards.map((c) => app.assets.ensureArt(c, 0).catch(() => null))),
        new Promise((resolve) => setTimeout(resolve, 6000)),
      ]);
    } catch { /* 某张立绘失败时仍然继续，卡牌会保持隐藏 */ }
    if (token !== this._sessionToken || this.state !== 'loading') return;
    // 先把 8 张卡的文字层备好、把贴图全部送上显存：切卡时不再「卡一下」
    if (app.phone) {
      // Upload the first face, then work one card ahead while it is displayed.
      this._warmTextures(0);
      this.warmedIndex = 0;
    } else {
      this.cards.forEach((c, i) => app.assets.ensureText(c, this.rarities[i], 0, this.ranks[i], this.shinies[i]));
      this._warmTextures();
    }
    this.state = 'reveal';
    this.auto = false;
    this.revealBtn = false;
    app.ui.packRevealAll(false);
    this._deal();
  }

  // 预热：把这一包卡牌要用到的贴图提前交给 GPU 上传
  _warmTextures(index = null) {
    const { app } = this;
    const r = app.renderer;
    if (!r || typeof r.initTexture !== 'function') return;
    const seen = new Set();
    const warm = (tex) => {
      if (!tex || seen.has(tex)) return;
      seen.add(tex);
      try { r.initTexture(tex); } catch { /* 忽略 */ }
    };
    const end = index === null ? this.cards.length : index + 1;
    for (let i = index ?? 0; i < end; i++) {
      const c = this.cards[i];
      if (index !== null) app.assets.ensureText(c, this.rarities[i], 0, this.ranks[i], this.shinies[i]);
      const art = app.assets.getArt(c.id);
      if (art) {
        warm(art.color);
        warm(art.sdf);
      }
      const text = app.assets.getText(c.id, this.rarities[i], this.ranks[i], this.shinies[i]);
      if (text) {
        warm(text.tex);
        if (index !== null) warm(text.mask);
      }
      const fr = app.assets.getFrame(this.rarities[i], this.shinies[i]);
      if (fr) {
        warm(fr.color);
        warm(fr.mask);
      }
    }
    const back = app.assets.getBack();
    if (back) {
      warm(back.color);
      warm(back.mask);
    }
  }

  _deal() {
    const stagePose = this._stagePose();
    const { app } = this;
    const card = this.cards[this.cursor];
    const view = this.slotViews[this.cursor];
    const rarity = this.rarities[this.cursor];
    const rank = this.ranks[this.cursor];
    const shiny = !!(rarity === 3 && this.shinies[this.cursor]);
    view.setCard(card, rarity, rank, false, shiny);
    view.setRarity(rarity, true, rank, shiny);
    // 抽卡展开界面：普通 UR 大小王开启专属反光膜流光；闪光 UR 由 uShinyCard 驱动高亮全光谱炫彩珍珠反光
    view.jokerFilm = (rarity === 3 && !shiny) ? (rank === '日' ? 2 : 1) : 0;
    view.activate(0);
    // 贴图已经提前上过显存：直接以完整形态进场，不再淡入（视差图案第一帧就是完整的）
    if (app.assets.getArt(card.id)) {
      view.ready = true;
      view.readyFade = 1;
      view._applyTextures();
    }
    view.setVisible(true);
    // 逐张展示阶段不显示倒影：倒影只留给汇总页（由 _finish 打开并淡入）
    view.mirrorOn = false;
    view.mirrorK = 0;
    view.mesh.material.depthTest = false;
    view.overlay.material.depthTest = false;
    view.mesh.renderOrder = 30;
    view.overlay.renderOrder = 31;
    view.mirror.renderOrder = 3;
    this.anims.delete(view);
    const isUr = rarity === 3;
    this.urHold = isUr;
    const baseDur = (this.auto && !isUr) ? AUTO_DUR[rarity] : REVEAL_DUR[rarity];
    const dur = this.cursor === 0 ? Math.max(baseDur, 0.95) : baseDur;
    const dir = this.cursor % 2 === 0 ? 1 : -1;
    this.stage = {
      view, card, rarity, rank, shiny, t: 0, dur, fired: false, first: this.cursor === 0, dir,
      echo: false, echoAt: 0,
    };
    // 先把卡牌摆到入场起点：即使是在帧内自动切到下一张，也不会闪回上一张的位置
    if (this.cursor === 0) {
      const node = this.nodes[this.sel];
      const mouthY = node.py + (TEAR_V - 0.5) * PACK_H * node.ps;
      this._applyPose(view, {
        x: 0, y: mouthY - 0.95 * node.ps, z: node.pz - 0.06, s: 0.42 * node.ps, ry: 0, dim: 1,
      });
    } else {
      this._applyPose(view, {
        x: stagePose.x + dir * (0.95 * (stagePose.s / STAGE.s)), y: stagePose.y + 0.55, z: stagePose.z - 1.15, s: 0.62 * (stagePose.s / STAGE.s), ry: -dir * 0.72, dim: 1,
      });
    }
    const isNew = app.addOwned(card, rarity, rank, shiny);
    const info = RARITY[rarity];
    const badgeText = shiny
      ? `✦ SHINY UR · ${rank === '日' ? '闪光大王' : '闪光小王'}`
      : `${info.key} · ${info.name}`;
    app.ui.packBadge(rarityBadgeSvg(rarity, shiny), badgeText, isNew);
    if (isUr) {
      app.ui.packHint('');
      const cta = app.$('packUrCta');
      if (cta) cta.textContent = this.auto ? '✦ 点击卡牌继续展开 ✦' : '✦ 点击卡牌继续 ✦';
      this.revealBtn = false;
      app.ui.packRevealAll(false);
    } else {
      app.ui.packHint(this.auto
        ? `自动展开中 · <b>${this.cursor + 1}</b> / ${this.cards.length}`
        : `第 <b>${this.cursor + 1}</b> / ${this.cards.length} 张 · 点击或按空格继续`);
      if (this.auto) {
        this.revealBtn = false;
        app.ui.packRevealAll(false);
      }
    }
    this._syncBg(card);
  }

  _finish() {
    const { app } = this;
    this.state = 'summary';
    sfx('on');
    this.auto = false;
    this.revealBtn = false;
    this.urHold = false;
    this.shinyRingT = -1;
    if (this.shinyRing) this.shinyRing.visible = false;
    this._setUrOverlay(false);
    this.collectT = -1;
    this.collectHold = false;
    this.collectFrom = [];
    this.collected = false;
    app.ui.packHint('');
    app.ui.packBadge(null);
    app.ui.packRevealAll(false);
    // 汇总页才打开倒影：从 0 淡入，不会在卡牌飞向队列的那一下突然冒出来
    for (const v of this.slotViews) {
      v.mirrorOn = true;
      v.mirrorK = 0;
    }
    this.cards.forEach((c, i) => {
      this._animate(this.slotViews[i], this._slot(i, this.cards.length, true), 0.9, ease.inOutCubic, i * 0.045);
    });
    app.ui.packSummary(true);
  }

  // 汇总页：点击卡牌 → 全部卡牌错峰飞向画面中心下方、缩小收拢（表示已获得）
  collect() {
    if (this.state !== 'summary' || this.collected || this.collectT >= 0) return;
    this.collectT = 0;
    this.collectHold = false;
    this.collectFrom = this.slotViews.map((v) => this._poseOf(v));
    sfx('collect');
    this.anims.clear();
    this.app.ui.packSummarySub('collecting');
  }

  // 调试 / 截图用：把收纳动画钉在某个进度（0~1）
  holdCollect(k) {
    if (this.state !== 'summary') return;
    if (this.collectT < 0 && !this.collected) {
      this.collectFrom = this.slotViews.map((v) => this._poseOf(v));
      this.anims.clear();
    }
    const total = 0.72 + Math.max(0, this.slotViews.length - 1) * 0.035;
    this.collectT = clamp(k) * total;
    this.collectHold = true;
    this.app.ui.packSummarySub('collecting');
  }

  _fireFx(card, pos, power, opts = {}, slot = 0) {
    const { sparks = true, level = 0, up = 0, size = 1, dur = 1.35, hue = 0 } = opts;
    const b = slot === 0 ? this.burst : this.burst2;
    if (!b) return;
    const u = b.material.uniforms;
    u.uColA.value.set(card.color);
    u.uColB.value.set(card.color2);
    u.uSeed.value = (card.seed + slot * 17.3 + hue * 7.0) % 97;
    u.uPower.value = power;
    u.uLevel.value = level;
    u.uT.value = 0;
    b.position.set(pos.x, pos.y, pos.z);
    b.rotation.z = card.seed * 0.37 + slot * 1.9 + hue * 2.0;
    b.scale.setScalar(size);
    b.visible = true;
    if (slot === 0) {
      this.burstT = 0;
      this.fxDur = dur;
    } else {
      this.burstT2 = 0;
      this.fxDur2 = dur;
    }
    if (!sparks) return;
    const s = slot === 0 ? this.sparks : this.sparks2;
    if (!s) return;
    const su = s.material.uniforms;
    su.uColA.value.set(card.color);
    su.uColB.value.set(card.color2);
    su.uT.value = 0;
    su.uLevel.value = level;
    su.uUp.value = up;
    su.uHue.value = (card.seed * 0.13 + hue + slot * 0.37) % 1;
    s.position.set(pos.x, pos.y, pos.z);
    s.rotation.y = slot * 1.3;
    s.visible = true;
    if (slot === 0) this.sparkT = 0;
    else this.sparkT2 = 0;
  }

  // ---------- 摆位 ----------
  // Work in projected fractions, then map back at each card's real depth.
  _stagePose() {
    const aspect = this.app.camera.aspect;
    if (aspect >= 1) return STAGE;
    const height = 2 * TAN * (this.camZ - STAGE.z);
    const s = height * Math.min(.51 * aspect, .397, (.30 - 23 / this.app._h) / .70) / 2.5;
    return { ...STAGE, s, y: height * .012 };
  }

  _slot(i, n, summary) {
    const { app } = this;
    const camZ = this.camZ;
    const aspect = app.camera.aspect;
    if (aspect < 1) {
      const z = summary ? -.6 : -1.6;
      const H = 2 * TAN * (camZ - z), W = H * aspect;
      const half = Math.ceil(n / 2);
      if (summary) {
        const pitch = Math.min(W * .94 / half, H * .216, H * Math.max(.124, (.425 - 105/app._h) / 1.37));
        const s = pitch * .915 / 2.5;
        const x = (i % half - (half-1)/2) * pitch;
        const y = H * .045 + (i < half ? 1 : -1) * pitch * .725;
        return { x, y, z, s, ry: 0, dim: 1 };
      }
      // Reserve the back button at the top, including on small 3:4 displays.
      const room = H * (.96 - Math.min(.44, 268 / app._h));
      const width = Math.min(W * .172, H * .119, room / (1.4 + 1.56*(half-1)));
      const pitch = Math.min(H * .184, width * 1.56);
      const x = (i < half ? -1 : 1) * (W * .466 - width / 2);
      const y = H * .012 + ((half-1)/2 - i % half) * pitch;
      return { x, y, z, s: width / 2.5, ry: 0, dim: .85 };
    }
    if (summary) {
      const z = -0.6;
      const visHalf = (camZ - z) * TAN * aspect;
      const sp = (visHalf * 2 * 0.94) / n;
      const s = Math.min(0.5, (sp - 0.1) / 2.5);
      return { x: (i - (n - 1) / 2) * sp, y: 0.15, z, s, ry: 0, dim: 1 };
    }
    // 展示中的卡牌排在舞台两侧，各一列
    const z = -1.6;
    const depth = camZ - z;
    const stageHalfTan = (1.25 * STAGE.s) / (camZ - STAGE.z);
    const visHalfW = depth * TAN * aspect;
    const visHalfH = depth * TAN;
    const half = n / 2;
    const s = Math.max(0.2, Math.min(0.36, (visHalfH * 2 * 0.9) / half / 3.5 - 0.03));
    const pitch = 3.5 * s + 0.1;
    const side = i < half ? -1 : 1;
    const k = i < half ? i : i - half;
    // 贴着屏幕两侧摆放，中间留给舞台卡牌与稀有度徽记
    const x = Math.max((stageHalfTan + 0.06) * depth + 1.25 * s, visHalfW - 1.25 * s - 0.15);
    return { x: side * x, y: (half - 1) / 2 * pitch - k * pitch + 0.1, z, s, ry: 0, dim: 0.85 };
  }

  _poseOf(view) {
    const h = view.holder;
    return { x: h.position.x, y: h.position.y, z: h.position.z, s: h.scale.x, ry: h.rotation.y, dim: view.dim };
  }

  _animate(view, to, dur, easing = ease.inOutCubic, delay = 0) {
    this.anims.set(view, { from: this._poseOf(view), to, t: -delay, dur, easing });
  }

  _applyPose(view, p) {
    if (this.app.camera.aspect < 1 && this.state === 'reveal') {
      // Include the near edge of a tilted card during the sweep out of the foil.
      const H = (this.camZ - p.z - 1.25*p.s*Math.abs(Math.sin(p.ry))) * 2*TAN;
      const boundX = Math.max(0, H*this.app.camera.aspect*.48 - 1.25*p.s);
      p.x = clamp(p.x, -boundX, boundX);
      p.y = Math.min(p.y, H*.40 - p.s*1.75);
    }
    view.holder.position.set(p.x, p.y, p.z);
    view.holder.scale.setScalar(p.s);
    view.holder.rotation.set(0, p.ry, 0);
    view.dim = p.dim;
    view.fade = clamp(p.dim * 5, 0, 1);
    view.packY = p.y;
  }

  // 调试 / 截图用：把入场动画钉在某个进度（0~1）
  holdIntro(k) {
    this.introActive = true;
    this.introHold = true;
    this.introT = clamp(k);
  }

  // 调试 / 截图用：把撕口「挣扎」抖动钉在某个进度（0~1）
  holdWobble(k) {
    this.wobbleT = clamp(k) * this.wobbleDur;
    this.wobbleHold = true;
  }

  // 调试 / 截图用：让所有过渡立即到位。t 可选，指定登场动画停在哪个进度（0~1）。
  snap(t) {
    this.introActive = false;
    this.introT = 1;
    this.introHold = false;
    this.ringTarget = Math.round(this.ringTarget);
    this.ringPos = this.ringTarget;
    this.inspect = this.state !== 'ring' ? 1 : 0;
    this.wobbleT = -1;
    this.wobbleHold = false;
    this.auto = false;
    const st = this.stage;
    if (st) st.t = t === undefined ? st.dur : t * st.dur;
    const sliding = this.state === 'reveal' && st && st.first && st.t < st.dur * SLIDE_FRAC;
    const packGone = this.state === 'summary'
      || (this.state === 'reveal' && (!st || !st.first || st.t >= st.dur * SLIDE_FRAC));
    this.slideK = sliding ? 1 : 0;
    this.revealK = packGone ? 1 : 0;
    if (!packGone) this.packFade = 1;
    if (this.fallHold >= 0) { this.revealK = this.fallHold; this.packFade = 1; }
    this.camZ = this._targetCamZ();
    this.pointer.x = this.pointer.tx;
    this.pointer.y = this.pointer.ty;
    for (const node of this.nodes) node.fresh = true;
    for (const a of this.anims.values()) a.t = a.dur + 1;
    this.revealBtn = this.state === 'reveal' && !!st && !this.auto && !(st.first && st.t < st.dur * SLIDE_FRAC);
    this.app.ui.packRevealAll(this.revealBtn);
  }

  _targetCamZ() {
    const { app } = this;
    let z = app.camZ.gallery - 0.5 * this.inspect;
    if (this.state === 'reveal') z -= this.urHold ? 0.52 : 0.4;
    else if (this.state === 'summary') z -= 0.6;
    return z;
  }

  // ---------- 每帧 ----------
  update(dt, time) {
    if (this.app.phone && this.state === 'reveal' && this.stage?.t > .07 &&
        this.cursor + 1 < this.cards.length && this.warmedIndex < this.cursor + 1) {
      this.warmedIndex = this.cursor + 1;
      this._warmTextures(this.warmedIndex);
    }
    const { app } = this;
    if (this.state === 'idle' || !this.nodes.length) return;
    const env = app.env;
    const N = this.nodes.length;
    const now = performance.now();
    const p = this.pointer;
    p.x = damp(p.x, p.tx, 6, dt);
    p.y = damp(p.y, p.ty, 6, dt);

    // 入场：小半径的卡包圈快速旋转着展开到最终半径（角速度先快后慢）
    if (this.introActive) {
      if (!this.introHold) {
        this.introT += dt / this.introTotal;
        if (this.introT >= 1) {
          this.introT = 1;
          this.introActive = false;
          sfx('settle');
          this.ringPos = this.ringTarget;
        }
      }
      const eA = ease.outCubic(clamp(this.introT));
      this.ringPos = this.ringTarget - this.introSpin * (1 - eA);
      const curI = mod(Math.round(this.ringTarget), N);
      if (curI !== this.sel) {
        this.sel = curI;
        const curNode = this.nodes[curI];
        if (curNode) this._syncBg(curNode.card);
      }
    } else if (this.state === 'ring') {
      // 环形旋转与吸附
      if (now - this.lastInput > 150) {
        const s = Math.round(this.ringTarget);
        if (s !== this.ringTarget) {
          this.ringTarget = damp(this.ringTarget, s, 12, dt);
          if (Math.abs(s - this.ringTarget) < 0.002) this.ringTarget = s;
        }
      }
      this.ringPos = damp(this.ringPos, this.ringTarget, 9, dt);
      const cur = mod(Math.round(this.ringPos), N);
      if (cur !== this.sel) {
        this.sel = cur;
        sfx('dial',.8 + .05*(cur%5));
        const curNode = this.nodes[cur];
        if (curNode) this._syncBg(curNode.card);
      }
    }
    // 撕口「挣扎」计时
    if (this.wobbleT >= 0 && !this.wobbleHold) {
      const before = this.wobbleT / this.wobbleDur;
      this.wobbleT += dt;
      const cuePts = this.packHasUr ? [.08, .21, .36, .52, .68, .85] : [.11, .29, .59, .84];
      for (const t of cuePts) {
        if (before < t && this.wobbleT >= this.wobbleDur * t) sfx('foil', 0.82 + t * (this.packHasUr ? 0.58 : 0.44));
      }
      if (this.wobbleT >= this.wobbleDur) this.wobbleT = -1;
    }
    // 只有环形状态才把卡包摆成一圈；其余状态都只留选中的那一个
    const inspecting = this.state !== 'ring';
    this.inspect = damp(this.inspect, inspecting ? 1 : 0, 7, dt);
    const f = ease.inOutCubic(clamp(this.inspect));
    // 第一张卡从包口滑出时，卡包要留在原地并下沉让位；卡牌离开之后才退场
    const st0 = this.stage;
    const sliding = this.state === 'reveal' && st0 && st0.first && st0.t < st0.dur * SLIDE_FRAC;
    this.slideK = damp(this.slideK, sliding ? 1 : 0, 9, dt);
    const sk = ease.inOutCubic(clamp(this.slideK));
    const packGone = this.state === 'summary'
      || (this.state === 'reveal' && (!st0 || !st0.first || st0.t >= st0.dur * SLIDE_FRAC));
    this.revealK = this.fallHold >= 0 ? this.fallHold : damp(this.revealK, packGone ? 1 : 0, 6, dt);
    // 拆封之后卡包往下掉走；淡出放慢，让「掉走」看得见，而不是凭空消失
    this.packFade = this.fallHold >= 0 ? 1 : damp(this.packFade, packGone ? 0 : 1, packGone ? 1.3 : 5, dt);
    const rk = ease.inOutCubic(clamp(this.revealK));

    this.camZ = damp(this.camZ, this._targetCamZ(), 5, dt);
    const stagePose = this._stagePose();
    // Reproject parked and flying cards on resize, including a turn to landscape.
    const changed = (this.layoutAspect < 1 || app.camera.aspect < 1) &&
      (this.layoutAspect !== app.camera.aspect || this.layoutHeight !== app._h);
    this.layoutHeight = app._h;
    this.layoutAspect = app.camera.aspect;
    if ((changed || this.layoutAspect < 1) && (this.state === 'reveal' || this.state === 'summary') && this.collectT < 0) {
      for (let i = 0; i < this.cursor; i++) {
        const v = this.slotViews[i];
        if (!v.holder.visible) continue;
        const pose = this._slot(i, this.cards.length, this.state === 'summary');
        const flight = this.anims.get(v);
        if (flight && !changed) flight.to = pose;
        else {
          this.anims.delete(v);
          this._applyPose(v, pose);
        }
      }
    }
    app.camera.position.set(0, 0, this.camZ);
    if (this.urShake > 0.004) {
      this.urShake = Math.max(0, this.urShake - dt * 2.2);
      const amp = this.urShake * this.urShake * 0.14;
      app.camera.position.x += Math.sin(time * 62.0) * amp;
      app.camera.position.y += Math.cos(time * 54.0) * amp * 0.8;
      app.camera.position.z -= this.urShake * 0.28;
    }
    app.camera.updateMatrixWorld();

    // 卡包姿态
    const step = (Math.PI * 2) / N;
    // 入场：圆半径从很短展开到最终 RING_R，同时整体从 0.72 放大到 1（圆心固定）
    const introEase = ease.outCubic(clamp(this.introT));
    const ringR = this.introActive ? lerp(1.9, RING_R, introEase) : RING_R;
    const introScale = this.introActive ? lerp(0.72, 1, introEase) : 1;
    for (const node of this.nodes) {
      const a = wrapDiff(node.index - this.ringPos, N) * step;
      const isSel = node.index === this.sel;
      const ringDim = lerp(0.3, 1, (Math.cos(a) + 1) / 2);
      let tx = Math.sin(a) * ringR;
      let ty = Math.sin(time * 0.8 + node.index * 0.9) * 0.05;
      let tz = Math.cos(a) * ringR + (RING_Z - RING_R);
      let tr = a;
      let ts = introScale;
      let td = ringDim;
      if (isSel) {
        tx = lerp(tx, 0, f);
        ty = lerp(ty, -0.2, f);
        tz = lerp(tz, 1.2, f);
        tr = lerp(tr, 0, f);
        ts = lerp(ts, 1.15, f);
        td = lerp(ringDim, 1, f);
        // 卡牌从包口滑出时，卡包已经明显在下沉（底边仍在地面之上，倒影不会翻到地面以上）
        ty = lerp(ty, -0.9, sk);
        tz = lerp(tz, 0.9, sk);
        ts = lerp(ts, 1.0, sk);
        // 卡牌离开之后卡包加速往下掉走，一直掉出画面
        const drop = rk * rk;
        ty = lerp(ty, -7.2, drop);
        tz = lerp(tz, 0.7, rk);
        ts = lerp(ts, 1.0, rk);
        td = lerp(td, 0.6, rk);
      } else {
        td = lerp(ringDim, 0, f);
        tz -= 2.2 * f;
      }
      // 调试：把选中的卡包翻到背面
      if (isSel && this.flipSel) tr = Math.PI;
      const k = (node.fresh || this.introActive) ? 1 : 1 - Math.exp(-10 * dt);
      node.fresh = false;
      node.px += (tx - node.px) * k;
      node.py += (ty - node.py) * k;
      node.pz += (tz - node.pz) * k;
      node.pry += (tr - node.pry) * k;
      node.ps += (ts - node.ps) * k;
      node.dim = damp(node.dim, td, 9, dt);
      node.fade = this.packFade * clamp(node.dim * 4, 0, 1);

      // 撕口打开后的「挣扎」：普通包轻摇两下；含最高稀有度 UR（大小王）时三段递增剧烈震颤、蓄能膨胀！
      let shakeZ = 0;
      let shakeX = 0;
      let shakeY = 0;
      let shakePitch = 0;
      let popS = 1;
      let mouthPulse = 0;
      if (isSel && this.wobbleT >= 0) {
        const w = clamp(this.wobbleT / this.wobbleDur);
        if (this.packHasUr) {
          const p1 = Math.sin(Math.PI * clamp(w / 0.30));
          const p2 = Math.sin(Math.PI * clamp((w - 0.28) / 0.34));
          const p3 = Math.sin(Math.PI * clamp((w - 0.58) / 0.42));
          const env = p1 * 0.78 + p2 * 1.12 + p3 * 1.48;
          shakeZ = Math.sin(w * 74.0) * 0.31 * env + Math.sin(w * 116.0) * 0.08 * env;
          shakeX = Math.sin(w * 56.0 + 1.1) * 0.135 * env;
          shakeY = Math.abs(Math.sin(w * 64.0)) * 0.145 * env;
          shakePitch = Math.sin(w * 82.0 + 0.6) * 0.14 * env;
          popS = 1 + 0.095 * env * (0.45 + 0.55 * Math.sin(w * 78.0));
          mouthPulse = env * 1.45;
          if (!this.wobbleHold) {
            this.urShake = Math.max(this.urShake, clamp(env * 0.38, 0, 0.68));
          }
        } else {
          const p1 = Math.sin(Math.PI * clamp(w / 0.42));
          const p2 = Math.sin(Math.PI * clamp((w - 0.5) / 0.5));
          const env = p1 * 0.6 + p2;
          shakeZ = Math.sin(w * 52.0) * 0.19 * env;
          shakeX = Math.sin(w * 38.0 + 1.1) * 0.075 * env;
          shakeY = Math.abs(Math.sin(w * 46.0)) * 0.085 * env;
          popS = 1 + 0.065 * env * Math.sin(w * 61.0);
          mouthPulse = env;
        }
      }

      node.group.position.set(node.px + shakeX * 0.6, node.py + shakeY, node.pz);
      node.group.rotation.set(shakePitch, node.pry, shakeZ);
      node.group.scale.setScalar(node.ps * popS);
      node.tilt.rotation.set(-p.y * 0.14 * f, p.x * 0.22 * f, shakeX);
      // 含 UR 时让包口圣光柱实时贴合剧烈摇晃的包口位置
      if (isSel && this.packBeam && this.packBeam.visible) {
        const my = node.py + shakeY + (TEAR_V - 0.5) * PACK_H * node.ps * popS + 0.04;
        this.packBeam.position.set(node.px + shakeX * 0.6, my + 1.48, node.pz - 0.08);
        this.packBeam.rotation.z = shakeZ * 0.45;
        this.packBeam.material.uniforms.uPulse.value = clamp(mouthPulse, 0, 2.0);
      }
      const visible = node.fade > 0.004;
      node.group.visible = visible;
      node.mirrorHolder.visible = visible;

      // 材质
      node.tilt.updateWorldMatrix(true, false);
      _inv.copy(node.tilt.matrixWorld).invert();
      _v.copy(env.camera.position).applyMatrix4(_inv);
      _v2.copy(env.lightDir).transformDirection(_inv);
      // 撕口虚线：单独观察时高亮闪烁；环形里选中的那个也隐约可见
      const hint = isSel
        ? (this.state === 'inspect'
          ? 0.8 + 0.2 * Math.sin(time * 3.6)
          : (this.state === 'ring' ? 0.36 : 0))
        : 0;
      const cut = isSel ? this.cut : 0;
      const away = isSel ? this.away : 0;
      const open = isSel ? this.open * (1 + 0.9 * mouthPulse) : 0;
      const urPackK = (isSel && this.packHasUr && (this.state === 'tearing' || this.state === 'loading' || sliding))
        ? (this.packHasShiny ? 2 : 1)
        : 0;
      for (const m of node.mats) this._setUniforms(m, _v, _v2, time, node, hint, cut, away, open, urPackK);
      if (visible) {
        node.mirrorHolder.matrix.multiplyMatrices(_mirror, node.tilt.matrixWorld);
        node.mirrorHolder.matrixWorldNeedsUpdate = true;
        node.mirrorHolder.updateMatrixWorld(true);
        _inv.copy(node.mirrorHolder.matrixWorld).invert();
        _v.copy(env.camera.position).applyMatrix4(_inv);
        _v2.copy(env.lightDir).transformDirection(_inv);
        for (const m of node.mMats) this._setUniforms(m, _v, _v2, time, node, 0, cut, away, open, urPackK);
      }
    }

    // 卡牌
    let st = this.stage;
    if (st) {
      st.t += dt;
      const kk = clamp(st.t / st.dur);
      if (st.first) {
        // 第一张：先从包口向上滑出，再移到舞台中央
        const node = this.nodes[this.sel];
        const mouthY = node.py + (TEAR_V - 0.5) * PACK_H * node.ps;
        const a = ease.outCubic(clamp(kk / SLIDE_FRAC));
        const b = ease.inOutCubic(clamp((kk - SLIDE_FRAC) / (1 - SLIDE_FRAC)));
        const inside = mouthY - 0.95 * node.ps;
        const out = mouthY + 0.35 * node.ps;
        this._applyPose(st.view, {
          x: lerp(0, stagePose.x, b),
          y: lerp(lerp(inside, out, a), stagePose.y, b),
          z: lerp(node.pz - 0.06, stagePose.z, b),
          s: lerp(lerp(0.42, 0.55, a) * node.ps, stagePose.s, b),
          ry: 0,
          dim: 1,
        });
        // 还在包里的时候要测深度：卡包正面那一片会把它挡住，看起来就是从包口钻出来的
        const inPack = kk < SLIDE_FRAC;
        st.view.mesh.material.depthTest = inPack;
        st.view.overlay.material.depthTest = inPack;
      } else {
        // 其余卡牌：从侧后方带着翻面角度甩进来，落定时轻微过冲；UR 传说卡单独展示略微放大居中
        const es = ease.outCubic(kk);
        const eo = ease.outBack(kk);
        const d = st.dir;
        const heroS = st.rarity === 3 ? stagePose.s * 1.01 : stagePose.s;
        this._applyPose(st.view, {
          x: lerp(stagePose.x + d * (0.95 * (stagePose.s / STAGE.s)), stagePose.x, es),
          y: lerp(stagePose.y + 0.55, stagePose.y, es) + Math.sin(kk * Math.PI) * 0.08,
          z: lerp(stagePose.z - 1.15, stagePose.z, es),
          s: lerp(0.62 * (stagePose.s / STAGE.s), heroS, eo),
          ry: lerp(-d * 0.72, 0, es),
          dim: 1,
        });
      }
      if (!st.fired && kk >= FIRE_AT) {
        sfx('reveal'+st.rarity);
        st.fired = true;
        if (st.rarity >= 2) {
          const ur = st.rarity === 3;
          const isShiny = ur && !!st.shiny;
          const [r, g, b] = hexToRgb(st.card.color);
          const [r2, g2, b2] = hexToRgb(st.card.color2);
          app.ui.flashRare(
            isShiny ? 0.68 : (ur ? 0.58 : 0.38),
            isShiny ? '255,255,255' : `${r},${g},${b}`,
            isShiny ? '128,248,255' : `${r2},${g2},${b2}`,
            isShiny ? 1420 : (ur ? 1280 : 740),
            isShiny ? 2 : (ur ? 1 : 0)
          );
          const fxCard = isShiny ? { color: '#9cf8ff', color2: '#ff96f6' } : st.card;
          this._fireFx(fxCard, { x: stagePose.x, y: stagePose.y, z: stagePose.z - 0.45 }, isShiny ? 1.24 : (ur ? 1.12 : 0.7), {
            // UR 大小王改用专属 520 枚高精度极细非规律单次星尘迸发，避免叠入粗糙大颗通用火星
            sparks: !ur, level: ur ? 1 : 0, up: ur ? 1.2 : 0.5, size: isShiny ? 1.56 : (ur ? 1.42 : 1.0), dur: ur ? 1.85 : 1.25, hue: isShiny ? 0.35 : 0,
          }, 0);
          if (ur) {
            st.echo = false;
            st.echoAt = st.t + (isShiny ? 0.14 : 0.16);
            st.echo2 = false;
            st.echo2At = st.t + (isShiny ? 0.32 : 0.38);
            // 触发 UR 超新星神光幕 + 双星轨 + 520 细星尘；闪光卡额外触发经典宝可梦「闪光星环」前景双波闪耀！
            this._fireUrSupernova(st.card, { x: stagePose.x, y: stagePose.y, z: stagePose.z }, isShiny, st.rank);
            if (isShiny) sfx('shine', 1.62);
            this.urShake = isShiny ? 1.48 : 1.35;
          }
          this.glowBoost = isShiny ? 2.35 : (ur ? 2.05 : 0.8);
          this.bloomK = isShiny ? 1.45 : (ur ? 1.35 : 0.55);
        } else if (st.rarity === 1) {
          this.glowBoost = 0.3;
        }
      }
      // 传说卡音效层次：闪光卡使用更清脆高频的双重星铃和弦，绝不重复引爆粒子
      if (st.rarity === 3 && st.fired && !st.echo && st.t >= st.echoAt) {
        st.echo = true;
        sfx('shine', st.shiny ? 1.74 : 1.24);
      }
      if (st.rarity === 3 && st.fired && !st.echo2 && st.t >= st.echo2At) {
        st.echo2 = true;
        sfx('shine', st.shiny ? 1.98 : 1.48);
      }
      // 「展开全部」：普通/R/SR 播完自动翻下一张；抽到最高稀有度 UR（urHold）时自动暂停，等待点击卡牌继续！
      if (this.auto && !this.urHold && st.t >= st.dur + 0.1) {
        this.advance();
        st = this.stage;
      }
    }
    // 「展开全部」按钮：第一张从包口完全滑出之后再出现；UR 单独展示期与自动展开期隐藏
    {
      const showBtn = this.state === 'reveal' && !this.auto && !this.urHold && !!st
        && !(st.first && st.t < st.dur * SLIDE_FRAC);
      if (showBtn !== this.revealBtn) {
        this.revealBtn = showBtn;
        app.ui.packRevealAll(showBtn);
      }
    }
    for (const [view, a] of this.anims) {
      a.t += dt;
      if (a.t < 0) continue;
      const kk = a.easing(a.dur <= 0 ? 1 : clamp(a.t / a.dur));
      this._applyPose(view, {
        x: lerp(a.from.x, a.to.x, kk),
        y: lerp(a.from.y, a.to.y, kk),
        z: lerp(a.from.z, a.to.z, kk),
        s: lerp(a.from.s, a.to.s, kk),
        ry: lerp(a.from.ry, a.to.ry, kk),
        dim: lerp(a.from.dim, a.to.dim, kk),
      });
      if (a.t >= a.dur) this.anims.delete(view);
    }
    // 汇总页收纳计时
    let collectTotal = 0;
    if (this.collectT >= 0) {
      collectTotal = 0.72 + Math.max(0, this.slotViews.length - 1) * 0.035;
      if (!this.collectHold) {
        this.collectT += dt;
        if (this.collectT >= collectTotal + 0.05) {
          for (const v of this.slotViews) v.setVisible(false);
          this.collectT = -1;
          this.collected = true;
          sfx('clasp');
          app.ui.packSummarySub(true);
        }
      }
    }
    // UR 单独展示期间平滑淡出两侧已展示的旧卡，让最高稀有度卡牌独占舞台中央；点击继续后恢复
    this.urSoloDim = damp(this.urSoloDim, this.urHold ? 1 : 0, 6.2, dt);
    for (let vi = 0; vi < this.slotViews.length; vi++) {
      const view = this.slotViews[vi];
      if (!view.holder.visible) continue;
      const onStage = st && st.view === view;
      const idle = onStage && st.t >= st.dur;
      if (this.state === 'reveal' && !onStage) {
        view.fade = (1 - this.urSoloDim) * clamp(view.dim * 5, 0, 1);
      }
      if (this.collectT >= 0 && this.collectFrom[vi]) {
        // 向画面中心下方聚拢、缩小并淡出
        const from = this.collectFrom[vi];
        const k = clamp((this.collectT - vi * 0.035) / 0.72);
        const e = ease.inOutCubic(k);
        const eS = ease.inCubic(k);
        this._applyPose(view, {
          x: lerp(from.x, 0, e),
          y: lerp(from.y, -1.0, eS) + Math.sin(k * Math.PI) * 0.18,
          z: lerp(from.z, 1.85, e),
          s: lerp(from.s, 0.04, eS),
          ry: lerp(from.ry, (vi % 2 ? 1 : -1) * 0.45, e),
          dim: 1 - smoothstep(0.58, 1, k),
        });
        view.tilt.rotation.set(Math.sin(k * 6.0 + vi) * 0.12, Math.sin(k * Math.PI) * 0.3, 0);
      } else {
        // 落定之后跟着指针/呼吸轻轻摆动：平面视差会跟着倾斜流动，切换时也有「实体卡」的感觉
        view.tilt.rotation.set(
          idle ? Math.sin(time * 0.9) * 0.05 + p.y * 0.09 : 0,
          idle ? Math.sin(time * 0.7) * 0.1 + p.x * 0.2 : 0,
          0,
        );
        if (this.state === 'summary') {
          view.holder.position.y = (view.packY ?? view.holder.position.y) + Math.sin(time * 1.1 + view.card.index) * 0.03;
        }
      }
      // 汇总页的倒影淡入（逐张展示阶段 mirrorOn 为 false，不会长出来）
      if (view.mirrorOn && view.mirrorK < 1) view.mirrorK = Math.min(1, view.mirrorK + dt / 0.5);
      // 倒影的「地面」贴在卡牌下沿稍下方：这样开包界面的卡牌倒影才落在画面内
      view.floorY = view.holder.position.y - 1.75 * view.holder.scale.y - 0.08;
      view.update(dt, env);
    }

    // 光效
    if (this.burstT >= 0) {
      this.burstT += dt;
      const u = this.burst.material.uniforms;
      u.uT.value = this.burstT / this.fxDur;
      u.uTime.value = time;
      if (u.uT.value >= 1) {
        this.burst.visible = false;
        this.burstT = -1;
      }
    }
    if (this.burstT2 >= 0) {
      this.burstT2 += dt;
      const u = this.burst2.material.uniforms;
      u.uT.value = this.burstT2 / this.fxDur2;
      u.uTime.value = time;
      if (u.uT.value >= 1) {
        this.burst2.visible = false;
        this.burstT2 = -1;
      }
    }
    if (this.sparkT >= 0 || this.sparkT2 >= 0) {
      app.renderer.getDrawingBufferSize(_size);
      const sc = (app.phone ? app.post._H : _size.y) / (2 * TAN);
      if (this.sparkT >= 0) {
        this.sparkT += dt;
        const u = this.sparks.material.uniforms;
        u.uT.value = this.sparkT / 1.9;
        u.uScale.value = sc;
        if (u.uT.value >= 1) {
          this.sparks.visible = false;
          this.sparkT = -1;
        }
      }
      if (this.sparkT2 >= 0) {
        this.sparkT2 += dt;
        const u = this.sparks2.material.uniforms;
        u.uT.value = this.sparkT2 / 1.9;
        u.uScale.value = sc;
        if (u.uT.value >= 1) {
          this.sparks2.visible = false;
          this.sparkT2 = -1;
        }
      }
    }

    // 含最高稀有度 UR（大小王）卡包切开时的包口圣光柱 + 五角星/细粒子喷泉推进（单次喷发，绝不循环重复）
    if (this.packUrFxT >= 0) {
      this.packUrFxT += dt;
      const pT = this.packUrFxT / this.packUrFxDur;
      if (this.packBeam && this.packBeam.visible) {
        const keepBeam = this.state === 'tearing' || this.state === 'loading' || sliding;
        const targetPow = keepBeam ? this.packBeamPower : 0;
        const curPow = this.packBeam.material.uniforms.uPower.value;
        const nextPow = damp(curPow, targetPow, keepBeam ? 8 : 5.5, dt);
        this.packBeamPower = Math.max(0.85, this.packBeamPower - dt * 0.35);
        this.packBeam.material.uniforms.uTime.value = time;
        this.packBeam.material.uniforms.uPower.value = nextPow;
        if (!keepBeam && nextPow < 0.01) this.packBeam.visible = false;
      }
      if (this.packStars && this.packStars.visible) {
        if (pT >= 1.15) {
          this.packStars.visible = false;
        } else {
          app.renderer.getDrawingBufferSize(_size);
          const sc = (app.phone ? app.post._H : _size.y) / (2 * TAN);
          this.packStars.material.uniforms.uT.value = pT;
          this.packStars.material.uniforms.uTime.value = time;
          this.packStars.material.uniforms.uScale.value = sc;
        }
      }
      if ((!this.packBeam || !this.packBeam.visible) && (!this.packStars || !this.packStars.visible)) {
        this.packUrFxT = -1;
      }
    }

    // UR 最高稀有度特效推进：
    // - 粒子（urVortex）与冲击波仅在刚开出瞬间单次迸发、自然飘散熄灭（绝不重复爆炸！）
    // - 单独展示（urHold）静置期仅保留背后温和旋转的神光幕与双 3D 星轨环衬托卡牌
    if (this.urFxT >= 0 && this.urNova) {
      this.urFxT += dt;
      const rawT = this.urFxT / this.urFxDur;
      const uT = clamp(rawT);
      this.urNova.material.uniforms.uTime.value = time;
      this.urNova.material.uniforms.uT.value = uT;
      this.urNova.material.uniforms.uAmbient.value = this.urHold ? smoothstep(0.10, 0.45, uT) * 0.78 : 0;

      const burstEnv = smoothstep(0, 0.08, uT) * (1 - smoothstep(0.62, 1.0, uT));
      const orbitEnv = this.urHold ? Math.max(burstEnv, smoothstep(0.08, 0.35, uT) * 0.84) : burstEnv;
      if (this.urOrbit1 && this.urOrbit2) {
        this.urOrbit1.material.uniforms.uTime.value = time;
        this.urOrbit1.material.uniforms.uAlpha.value = orbitEnv * 0.94;
        this.urOrbit1.rotation.z += dt * (rawT < 0.5 ? 2.2 : 1.05);
        this.urOrbit1.scale.setScalar(rawT >= 0.45 ? (1.16 + 0.025 * Math.sin(time * 2.0)) : (0.62 + ease.outCubic(clamp(rawT * 2.3)) * 0.56));
        this.urOrbit2.material.uniforms.uTime.value = time;
        this.urOrbit2.material.uniforms.uAlpha.value = orbitEnv * 0.82;
        this.urOrbit2.rotation.z -= dt * (rawT < 0.5 ? 1.8 : 0.85);
        this.urOrbit2.scale.setScalar(rawT >= 0.45 ? (1.18 + 0.025 * Math.cos(time * 1.7)) : (0.58 + ease.outCubic(clamp(rawT * 2.1)) * 0.62));
      }
      // 520 枚极细星尘粒子只单次迸发（约 2.35s 完整自然飘散并自动隐藏，不再反复迸出）
      if (this.urVortex && this.urVortex.visible) {
        const pT = this.urFxT / 2.35;
        if (pT >= 1.12) {
          this.urVortex.visible = false;
        } else {
          app.renderer.getDrawingBufferSize(_size);
          const sc = (app.phone ? app.post._H : _size.y) / (2 * TAN);
          this.urVortex.material.uniforms.uT.value = pT;
          this.urVortex.material.uniforms.uTime.value = time;
          this.urVortex.material.uniforms.uScale.value = sc;
        }
      }
      if (this.shinyRing && this.shinyRing.visible && this.shinyRingT >= 0) {
        this.shinyRingT += dt;
        const srT = this.shinyRingT / 1.55;
        if (srT >= 1.0) {
          this.shinyRing.visible = false;
          this.shinyRingT = -1;
        } else {
          this.shinyRing.material.uniforms.uT.value = srT;
          this.shinyRing.material.uniforms.uTime.value = time;
        }
      }
      if (!this.urHold && rawT >= 1) {
        this.urFxT = -1;
        this.shinyRingT = -1;
        this.urNova.visible = false;
        if (this.urOrbit1) this.urOrbit1.visible = false;
        if (this.urOrbit2) this.urOrbit2.visible = false;
        if (this.urVortex) this.urVortex.visible = false;
        if (this.shinyRing) this.shinyRing.visible = false;
      }
    }

    this.glowBoost = Math.max(0, this.glowBoost - dt * 0.85);
    this.bloomK = Math.max(0, this.bloomK - dt * 1.5);
    this.glow = damp(this.glow, 1 + this.glowBoost, 6, dt);
    if (app.post) {
      // 稀有卡登场时后期辉光跟着提亮：彩色光效会溢出一圈彩色光晕
      const bk = ease.outCubic(clamp(this.bloomK));
      app.post.uniforms.uBloom.value = 0.24 + 0.10 * bk;
      app.post.uniforms.uHalo.value = 0.13 + 0.07 * bk;
    }
    this.bgDim = damp(this.bgDim, this.state === 'reveal' ? 0.82 : 1, 4, dt);
  }

  _setUniforms(m, cam, light, time, node, hint, cut, away, open, urPack = 0) {
    const u = m.uniforms;
    u.uCamLocal.value.copy(cam);
    u.uLightLocal.value.copy(light);
    u.uTime.value = time;
    u.uDim.value = node.dim;
    u.uFade.value = node.fade;
    u.uCut.value = cut;
    u.uAway.value = away;
    u.uOpen.value = open;
    u.uGlow.value = 0.8 + 0.5 * Math.sin(time * 4.0);
    u.uHint.value = hint;
    if (u.uUrPack) u.uUrPack.value = urPack;
  }
}
