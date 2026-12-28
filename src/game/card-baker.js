// 把卡包界面的卡牌着色器烘焙成静态平面贴图。
// 牌局阶段只使用这些平面贴图：没有倾角、没有视差位移；
// 收复后的 UR 卡则在专门的「收复展示台 / 卡牌藏馆」里使用完整的视差 + 3D 内嵌模型。
import * as THREE from 'three';
import { CardAssets, CardView } from '../lib/card.js?v=46';
import { SETTING_DEFS } from '../lib/card.js?v=46';
import { loadRankIcons } from '../lib/frames.js?v=44';

const IS_MOBILE = typeof window !== 'undefined' && (
  window.matchMedia?.('(pointer: coarse)').matches ||
  Math.min(window.innerWidth, window.innerHeight) <= 768
);
export const CARD_ASPECT = 2.5 / 3.5;
const TEX_W = IS_MOBILE ? 320 : 520;
const TEX_H = IS_MOBILE ? 448 : 728;
const CAM_DIST = 7.26;

// 与参考站一致的卡包工艺默认值，但视差关闭：游戏阶段不出现任何视差
export const FLAT_VALUES = (() => {
  const v = {};
  for (const d of SETTING_DEFS) v[d.key] = d.raw ? d.def : d.def;
  v.parallax = 0;
  v.fgScale = 1.0; v.fgDepth = 0;
  v.fixScale = 1.0; v.fixDepth = 0;
  v.bgScale = 0.5; v.bgDepth = 0;
  return v;
})();

// 完整视差参数：收复展示台与藏馆使用
export const FULL_VALUES = (() => {
  const v = {};
  for (const d of SETTING_DEFS) v[d.key] = d.def;
  return v;
})();

function make2D(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// The deck is fixed for a given set of face definitions. Store the finished transparent PNGs
// only. No match state, collection data or live card settings enter this cache.
function deckEntry(canvas, blob) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = IS_MOBILE ? 2 : 8;
  return { canvas, texture, dataUrl: URL.createObjectURL(blob) };
}

async function encodeFace(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob =>
    blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png'));
}

export async function loadDeck(defs, progress) {
  if (globalThis.__PK_MOBILE_LANDSCAPE) {
    try {
      const { phoneDeck } = await import('../../mobile/runtime.js?v=44');
      return await phoneDeck(defs, progress, THREE);
    } catch (e) {
      console.warn('[deck] 手机牌面不可用，改用本地生成', e);
    }
  }
  const keys = [...defs.map(d => d.key), 'back'];
  // Only use art revisions and face identities for this cache. Never require
  // the old player-data version key, even on a brand-new installation.
  const stamp = 'flat-v3/' + TEX_W + '/' + defs.map(d =>
    d.card.id + '.' + d.rarity + '.' + encodeURIComponent(d.rank ?? d.key)).join('-');
  let cache;
  const key = k => new URL('./deck/' + encodeURIComponent(k), import.meta.url).href;
  try {
    if (window.caches) {
      cache = await caches.open(IS_MOBILE ? 'duel-flat-deck-mobile-v1' : 'duel-flat-deck-v1');
      const responses = await Promise.all(keys.map(k => cache.match(key(k))));
      if (responses.every(r => r && r.headers.get('X-Deck-Stamp') === stamp)) {
        const entries = await Promise.all(responses.map(async (r,i) => {
          const blob = await r.blob();
          const img = await createImageBitmap(blob);
          const canvas = make2D(TEX_W, TEX_H);
          canvas.getContext('2d').drawImage(img, 0, 0);
          img.close();
          return [keys[i], deckEntry(canvas, blob)];
        }));
        const back = entries.pop()[1];
        return { faces: new Map(entries), back };
      }
    }
  } catch (e) { console.warn('[deck] cache unavailable', e); }
  const baker = new FlatCardBaker();
  const save = (k, blob) => {
    if (cache) cache.put(key(k), new Response(blob, {
      headers: { 'X-Deck-Stamp': stamp, 'Content-Type': 'image/png' },
    })).catch(() => {});
  };
  try {
    const faces = await baker.bakeFaces(defs, progress, save);
    const back = await baker.bakeBack(save);
    return { faces, back, sharedFrames: { frames: baker.assets.frames, back: baker.assets.back } };
  } finally {
    baker.renderer.dispose();
    baker.renderer.forceContextLoss();
  }
}

export class FlatCardBaker {
  constructor() {
    this.canvas = make2D(TEX_W, TEX_H);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(TEX_W, TEX_H, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, TEX_W / TEX_H, 0.1, 100);
    this.camera.position.set(0, 0, CAM_DIST);
    this.camera.lookAt(0, 0, 0);
    this.assets = new CardAssets(this.renderer, 100);
    this.assets.initFrames();
    this.view = new CardView(this.assets);
    this.view.mirrorOn = false;
    this.view.holder.position.set(0, 0, 0);
    this.scene.add(this.view.holder);
    this.lightDir = new THREE.Vector3(-0.36, 0.46, 0.81).normalize();
    this.env = {
      time: 0.35,
      camera: this.camera,
      lightDir: this.lightDir,
      values: { ...FLAT_VALUES },
    };

    this.ready = false;
  }

  async init() {
    if (this.ready) return;
    await Promise.all([loadRankIcons(), this.renderer.compileAsync(this.scene, this.camera)]);
    this.ready = true;
  }

  /**
   * 烘焙一张卡面。
   * @param {object} card buildCards 生成的卡牌对象
   * @param {number} rarity 0..3
   * @param {string} rank 斗地主编号（3..10 / J Q K A 2 / 月 / 日）
   * @param {{light?: number}} opt 光照时刻
   */
  async bake(card, rarity = card.rarity, rank, { light = 0.35 } = {}) {
    await this.init();
    const r = rarity;
    const rk = rank || (r === 3 ? '日' : ['3', 'J', '月'][Math.min(r, 2)]);
    // 先确保贴图队列里的必需贴图已就绪
    await this.assets.ensureArt(card, 0);
    await this.assets.ensureText(card, r, 0, rk);
    this.assets.beginFrame();
    this.view.setCard(card, r, rk);
    this.view.setVisible(true);
    this.view.mirrorOn = false;
    this.view.holder.rotation.set(0, 0, 0);
    this.view.holder.position.set(0, 0, 0);
    this.view.holder.scale.setScalar(1.0);
    this.view.dim = 1;
    this.view.fade = 1;
    this.view.flash = 0;
    this.view.mode3d = 0;
    this.view.rarityValue = r;
    this.view.frameRarity = r;
    this.view.ready = true;
    this.view.readyFade = 1;
    this.view.activate(0);
    this.env.time = light;
    this.env.values = { ...FLAT_VALUES };
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    this.view.update(0.016, this.env);
    // 再次应用纹理（确保文字层使用刚生成的纹理）
    this.view._applyTextures();
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    const copy = make2D(TEX_W, TEX_H);
    copy.getContext('2d').drawImage(this.canvas, 0, 0);
    return copy;
  }

  /**
   * 批量烘焙牌面；faceDefs: [{ key, card, rarity, rank }]
   * 返回 Map<key, { canvas, dataUrl, texture }>
   */
  async bakeFaces(faceDefs, onProgress = () => {}, save = () => {}) {
    // Overlap parallel shader compilation with the worker preparing card art.
    const compiling = this.init();
    for (const f of faceDefs) this.assets.ensureArt(f.card, 0).catch(() => {});
    await compiling;
    const out = new Map();
    for (let i = 0; i < faceDefs.length; i++) {
      const f = faceDefs[i];
      onProgress(i, faceDefs.length, f);
      try {
        const canvas = await this.bake(f.card, f.rarity, f.rank);
        const blob = await encodeFace(canvas);
        save(f.key, blob);
        out.set(f.key, deckEntry(canvas, blob));
      } catch (err) {
        console.error('[cards] 牌面烘焙失败', f.key, err);
      }
      onProgress(i + 1, faceDefs.length, f);
      // 让出主线程，启动进度条能刷新
      await new Promise((res) => setTimeout(res, 0));
    }
    return out;
  }

  async bakeBack(save = () => {}) {
    // 直接使用与藏馆共用的牌背原画，绝不通过翻转某张正面来生成牌背。
    const canvas = make2D(TEX_W, TEX_H);
    const ctx = canvas.getContext('2d');
    const r = TEX_W * .042;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.arcTo(TEX_W, 0, TEX_W, TEX_H, r);
    ctx.arcTo(TEX_W, TEX_H, 0, TEX_H, r);
    ctx.arcTo(0, TEX_H, 0, 0, r);
    ctx.arcTo(0, 0, TEX_W, 0, r);
    ctx.clip();
    ctx.drawImage(this.assets.getBack().color.image, 0, 0, TEX_W, TEX_H);
    const sheen = ctx.createLinearGradient(0, 0, TEX_W, TEX_H * .42);
    sheen.addColorStop(.32, 'rgba(255,255,255,0)');
    sheen.addColorStop(.48, 'rgba(255,255,255,.18)');
    sheen.addColorStop(.58, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, TEX_W, TEX_H);
    const blob = await encodeFace(canvas);
    save('back', blob);
    return deckEntry(canvas, blob);
  }
}

// 固定的 15 个牌面：3~10 对应 N/R 卡，J~2 对应 SR 卡，大小王对应 UR 卡。
// 这样每种点数在牌局里都用卡包界面的真实卡面（含该宝可梦的名称、立绘、招式与卡框工艺）。
export const DECK_FACE_DEFS = [
  { key: '3', id: 1, rarity: 0, rank: '3' },
  { key: '4', id: 4, rarity: 0, rank: '4' },
  { key: '5', id: 7, rarity: 0, rank: '5' },
  { key: '6', id: 25, rarity: 0, rank: '6' },
  { key: '7', id: 152, rarity: 1, rank: '7' },
  { key: '8', id: 155, rarity: 1, rank: '8' },
  { key: '9', id: 158, rarity: 1, rank: '9' },
  { key: '10', id: 252, rarity: 1, rank: '10' },
  { key: 'J', id: 448, rarity: 2, rank: 'J' },
  { key: 'Q', id: 282, rarity: 2, rank: 'Q' },
  { key: 'K', id: 6, rarity: 2, rank: 'K' },
  { key: 'A', id: 658, rarity: 2, rank: 'A' },
  { key: '2', id: 143, rarity: 2, rank: '2' },
  { key: '月', id: 151, rarity: 3, rank: '月' },
  { key: '日', id: 249, rarity: 3, rank: '日' },
];

// 把 DECK_FACE_DEFS 里的宝可梦编号解析成 buildCards 生成的卡牌对象
export function resolveFaceDefs(cards) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  return DECK_FACE_DEFS.map((d) => ({ ...d, card: byId.get(d.id) })).filter((d) => d.card);
}
