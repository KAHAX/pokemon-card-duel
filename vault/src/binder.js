// 「卡包」收藏页：从卡包开出来的卡牌阵列（排序 / 数量角标 / 放大展示）
// 卡面统一用主界面的 CardView 着色器离屏渲染：阵列是正视静态图，放大层是实时可交互卡牌（视差 + 动效）
import { retryAsset } from './readiness.js';
import * as THREE from 'three';
import { CardAssets, CardView } from './card.js?v=49';
import { RARITY, defaultRank } from './data.js?v=2';
import { strengthOf, isDivine } from '../../src/lib/strength.js';
import { loadTrainer, lockLimit } from '../../src/lib/trainer.js';
import { cardVariants, markAlbumSeen, syncAlbum, variantKey } from '../../src/lib/album.js?v=51';
import { countLocked, setCardLock } from '../../src/lib/collection.js';
import { sfx } from '../../src/lib/sfx.js';
import { clamp } from './util.js?v=43';

const BINDER_STACK_KEY = 'cardvault.binder.stacks.v1';
const RANK_ORDER = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', '月', '日'];

// 卡牌稀有度主层级：闪光大王(42) > 闪光小王(41) > UR 大王(32) > UR 小王(31) > SR(20) > R(10) > N(0)
function cardRarityTier(rarity, rank, shiny = false) {
  if (rarity === 3) {
    if (shiny) return rank === '日' ? 42 : 41;
    return rank === '日' ? 32 : 31;
  }
  if (rarity === 2) return 20;
  if (rarity === 1) return 10;
  return 0;
}

// 牌面编号权重：大王 > 小王 > 2 > A > K > Q > J > 10..3
function cardRankWeight(rank) {
  const idx = RANK_ORDER.indexOf(String(rank));
  return idx >= 0 ? idx : 0;
}

// 宝可梦本身稀有度评分：神兽/幻兽最高，其次按实力星级，再按种族值总和（BST）
function pokemonRarityScore(card) {
  if (!card) return 0;
  const divine = isDivine(card) ? 1 : 0;
  const stars = strengthOf(card).stars || 1;
  const st = card.stats || {};
  const bst = (st.hp || 0) + (st.atk || 0) + (st.def || 0) + (st.spa || 0) + (st.spd || 0) + (st.spe || 0);
  return divine * 100000 + stars * 10000 + bst;
}

// 完整稀有度排序：
// 1. 卡牌稀有度（闪光大王 > 闪光小王 > 大王 > 小王 > SR > R > N）
// 2. 相同卡牌稀有度时按宝可梦稀有度（神兽 > 高星级 > 高种族值）
// 3. 同一宝可梦同档位按牌面编号（2 > A > K > Q > J / 10..3）
export function compareByRarity(a, b) {
  return (cardRarityTier(b.rarity, b.rank, b.shiny) - cardRarityTier(a.rarity, a.rank, a.shiny))
    || (pokemonRarityScore(b.card) - pokemonRarityScore(a.card))
    || (cardRankWeight(b.rank) - cardRankWeight(a.rank))
    || (a.card.id - b.card.id)
    || (a.t - b.t)
    || (a.seq - b.seq);
}

function loadStackedIds() {
  try {
    const arr = JSON.parse(localStorage.getItem(BINDER_STACK_KEY) || '[]');
    if (Array.isArray(arr)) return new Set(arr.map(Number).filter(Number.isFinite));
  } catch { /* ignore */ }
  return new Set();
}

function saveStackedIds(set) {
  try {
    localStorage.setItem(BINDER_STACK_KEY, JSON.stringify([...set]));
  } catch { /* ignore */ }
}

const IS_MOBILE = typeof window !== 'undefined' && (
  window.matchMedia?.('(pointer: coarse)').matches ||
  Math.min(window.innerWidth, window.innerHeight) <= 768
);
const CARD_RATIO = 2.5 / 3.5; // 卡面宽高比
const THUMB_W = globalThis.__PK_MOBILE_LANDSCAPE ? 300 : IS_MOBILE ? 240 : 440;
const THUMB_H = Math.round(THUMB_W / CARD_RATIO); // 桌面 616 / 手机 420
const VIEW_W = globalThis.__PK_MOBILE_LANDSCAPE ? 800 : IS_MOBILE ? 480 : 760;
const VIEW_H = Math.round(VIEW_W / CARD_RATIO); // 桌面 1064 / 手机 1120
const CAM_DIST = 7.26; // 30° 视角下卡面约占画面 90%，四周留一点描边辉光的余量

// 离屏 WebGL 渲染器：静态缩略图与放大层共用一个上下文（透明底、保留绘制缓冲以便导出图片）。
// App 在轻量段建好它（卡面资源要用它的各向异性上限），收藏页直接复用。
export function createOffRenderer() {
  const canvas = document.createElement('canvas');
  const gl = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  gl.setPixelRatio(1);
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.NoToneMapping;
  gl.setClearColor(0x000000, 0);
  return gl;
}

export class Binder {
  constructor(app) {
    this.app = app;
    // 所有 DOM 查找都限定在子页自己的 root 里（独立页面是 document，嵌入时是 ShadowRoot）
    const $ = (id) => app.root.querySelector(`#${id}`);
    this.root = $('binder');
    this.root.inert = true;
    this.view = $('binderView');
    this.view.tabIndex = -1;
    this.viewCardEl = this.view.querySelector('.binder-view-card');
    this.grid = $('binderGrid');
    this.empty = $('binderEmpty');
    this.countEl = $('binderCount');
    this.totalEl = $('binderTotal');
    this.viewImg = $('binderViewImg');
    this.viewMeta = $('binderViewMeta');
    this.viewHint = $('binderViewHint');
    this.lockCount = $('binderLockCount');
    this.lockNotice = $('binderLockNotice');
    this.lockSummary = $('binderLockSummary');
    this.lockAdd = $('binderLockAdd');
    this.lockRemove = $('binderLockRemove');
    this.btnPrev = $('binderPrev');
    this.btnNext = $('binderNext');
    this.sortBtns = [...app.root.querySelectorAll('.binder-sort')];
    this.main = $('binderMain');
    this.heldButton = $('binderHeld');
    this.onlyHeld = false;
    // 默认沿用旧背包的稀有度、宝可梦实力、牌面编号顺序。
    this.sortMode = 'rarity';
    this.sortDir = 1;
    this.stackedIds = loadStackedIds();
    this.viewOpen = false;
    this.viewStack = null;
    this.viewStackIdx = 0;
    this._wheelAt = 0;
    this._clickTimer = 0;
    this._lastClickKey = null;
    this._lastClickAt = 0;
    this.viewToken = 0;
    this.genToken = 0;
    this.tileData = new Map();
    this.thumbs = new Map(); // `${id}:${rarity}` → dataURL（透明底 PNG/WebP）
    this.cardById = new Map();
    // 离屏 WebGL：静态缩略图与放大层各用一套视图/纹理
    this.gl = null;
    this.glScene = null;
    this.glCam = null;
    this.cardView = null;
    this.glEnv = null;
    this.glFailed = false;
    this._outCv = null;
    this._outCtx = null;
    this.liveAssets = null;
    this.liveScene = null;
    this.liveView = null;
    // 放大层的实时交互状态
    this.liveOn = false;
    this._liveRaf = 0;
    this._liveLast = 0;
    this._viewTime = 0;
    this._yaw = 0;
    this._pitch = 0;
    this._yawT = 0;
    this._pitchT = 0;
    this._liveLoop = this._liveLoop.bind(this);
    this._onViewMove = this._onViewMove.bind(this);
    this._onViewWheel = this._onViewWheel.bind(this);
    this._onViewKey = this._onViewKey.bind(this);
    this._bind();
  }

  _bind() {
    this.heldButton.addEventListener('click', () => {
      this.onlyHeld = !this.onlyHeld;
      this.main.scrollTop = 0;
      this.render();
    });
    for (const b of this.sortBtns) {
      b.addEventListener('click', () => {
        const mode = b.dataset.sort;
        if (this.sortMode === mode) this.sortDir *= -1;
        else {
          this.sortMode = mode;
          this.sortDir = 1;
        }
        this.main.scrollTop = 0;
        this.render();
      });
    }
    this.app.root.querySelector('#binderClose').addEventListener('click', () => this.app.closeBinder());
    // 单击放大查看（延迟 220ms 判别双击），双击将同一只宝可梦的所有卡牌稀有度折叠/展开
    this.lockAdd.addEventListener('click', () => this._changeLock(this.viewItem, true));
    this.lockRemove.addEventListener('click', () => this._changeLock(this.viewItem, false));
    this.grid.addEventListener('click', (e) => {
      const lock = e.target.closest('.binder-lock');
      if (lock) {
        clearTimeout(this._clickTimer);
        this._clickTimer = 0;
        this._lastClickKey = null;
        const item = this.tileData.get(lock.dataset.key);
        if (!item?.entries.length) return;
        if (item.stacked || item.entries.length > 1) this.openView(item);
        else this._changeLock(item, !item.entries[0].locked);
        return;
      }
      const tile = e.target.closest('.binder-tile');
      if (!tile) return;
      const key = tile.dataset.key;
      const data = this.tileData.get(key);
      if (!data) return;
      if (!data.img.getAttribute('src')) {
        this._fillThumbs([data], this.genToken).catch(() => {});
        return;
      }
      const now = performance.now();
      if (this._lastClickKey === key && now - this._lastClickAt <= 260) {
        clearTimeout(this._clickTimer);
        this._clickTimer = 0;
        this._lastClickKey = null;
        this._lastClickAt = 0;
        this.toggleStack(data.card.id);
        return;
      }
      this._lastClickKey = key;
      this._lastClickAt = now;
      clearTimeout(this._clickTimer);
      this._clickTimer = setTimeout(() => {
        this._clickTimer = 0;
        this._lastClickKey = null;
        this.openView(data);
      }, 220);
    });
    // 兼容原生 dblclick 事件（若快捷触发仍走同一防重逻辑）
    this.grid.addEventListener('dblclick', (e) => {
      const tile = e.target.closest('.binder-tile');
      if (!tile) return;
      const data = this.tileData.get(tile.dataset.key);
      if (!data) return;
      if (this._clickTimer) {
        clearTimeout(this._clickTimer);
        this._clickTimer = 0;
        this._lastClickKey = null;
        this.toggleStack(data.card.id);
      }
    });
    this.view.addEventListener('pointermove', this._onViewMove);
    this.view.addEventListener('pointerleave', () => {
      this._yawT = 0;
      this._pitchT = 0;
    });
    this.view.addEventListener('wheel', this._onViewWheel, { passive: false });
    window.addEventListener('keydown', this._onViewKey);
    if (this.btnPrev) {
      this.btnPrev.addEventListener('click', (e) => {
        e.stopPropagation();
        this.stepStack(-1);
      });
    }
    if (this.btnNext) {
      this.btnNext.addEventListener('click', (e) => {
        e.stopPropagation();
        this.stepStack(1);
      });
    }
    this.view.addEventListener('click', (e) => {
      if (e.target.closest?.('.bv-nav, .binder-protection')) return;
      this.closeView();
    });
  }

  _updateQuota() {
    const trainer = loadTrainer();
    const quota = countLocked(this.app.collection) + ' / ' + lockLimit(trainer.level);
    this.lockCount.textContent = trainer.title + '  ·  已锁定 ' + quota;
    return quota;
  }

  _updateLockIcon(tile) {
    const btn = tile.lockButton;
    if (!btn) return;
    const all = tile.stack ? tile.stack.flatMap(v => v.entries) : tile.entries;
    const n = countLocked(all);
    const grouped = all.length > 1;
    const label = grouped ? '管理保护 · 已锁 ' + n + ' / ' + all.length : n ? '解锁' : '锁定保护';
    btn.classList.toggle('is-locked', n > 0);
    btn.title = tile.card.name + ' · ' + label;
    btn.setAttribute('aria-label', btn.title);
    if (!grouped) btn.setAttribute('aria-pressed', String(n > 0));
    btn.lastElementChild.textContent = grouped && n ? String(n) : '';
  }

  _updateViewLock() {
    const item = this.viewItem;
    if (!item.entries.length) {
      this.lockAdd.hidden = this.lockRemove.hidden = true;
      this.lockSummary.textContent = item.lit ? '已点亮 · 当前未持有' : '尚未获得这款卡牌';
      return;
    }
    const n = countLocked(item.entries);
    const group = item.entries.length > 1;
    this.lockSummary.textContent = (item.rarity < 2 ? '此稀有度不会被夺走' : '锁定后输牌不丢失') +
      (group ? ' · 本款已锁 ' + n + '/' + item.entries.length : '') + ' · 总计 ' + this._updateQuota();
    this.lockAdd.hidden = n === item.entries.length;
    this.lockRemove.hidden = n === 0;
    this.lockAdd.textContent = group ? '锁定一张' : '锁定此卡';
    this.lockRemove.textContent = group ? '解锁一张' : '解除锁定';
  }

  _changeLock(item, lock) {
    const copy = item?.entries.find(e => (e.locked === true) !== lock);
    if (!copy) return;
    const limit = lockLimit(loadTrainer().level);
    const result = setCardLock(copy, lock, limit);
    let text;
    if (result === 'ok') {
      this._updateLockIcon(this.viewOpen ? this.viewTile : item);
      if (this.viewOpen) this._updateViewLock();
      text = (lock ? '已锁定' : '已解锁') + '「' + item.card.name + '」 · ' + this._updateQuota();
    } else if (result === 'full') {
      text = '当前最多锁定 ' + limit + ' 张，请先解锁其他卡牌';
    } else if (result === 'stale') {
      this.closeView();
      this.app.syncFromStore();
      text = '背包已更新，请重新选择';
    } else {
      text = '本地存储不可用，未能保存锁定状态';
    }
    clearTimeout(this.lockTimer);
    this.lockNotice.textContent = text;
    this.lockNotice.classList.add('show');
    this.lockTimer = setTimeout(() => this.lockNotice.classList.remove('show'), 1750);
  }

  toggleStack(cardId) {
    const id = Number(cardId);
    if (!Number.isFinite(id)) return;
    // 检查该宝可梦是否至少拥有 2 张卡（或 2 个不同稀有度/编号）
    const matches = this.app.collection.filter((e) => Number(e.id) === id);
    if (new Set(matches.map(e => variantKey(e))).size < 2 && !this.stackedIds.has(id)) {
      sfx('off');
      return;
    }
    if (this.stackedIds.has(id)) {
      this.stackedIds.delete(id);
      sfx('fan', 1.06);
    } else {
      this.stackedIds.add(id);
      sfx('collect', 1.05);
    }
    saveStackedIds(this.stackedIds);
    this.render();
  }

  open(progress) {
    this.closeView();
    this.onlyHeld = false;
    this.main.scrollTop = 0;
    this.root.classList.add('show');
    this.root.inert = false;
    this.root.setAttribute('aria-hidden', 'false');
    return this.render(progress);
  }

  close() {
    this.phoneObserver?.disconnect();
    this.freshObserver?.disconnect();
    this.resumeThumbs = null;
    this.closeView();
    this.root.classList.remove('show');
    this.root.inert = true;
    clearTimeout(this._clickTimer);
    this.lockNotice.classList.remove('show');
    this.root.setAttribute('aria-hidden', 'true');
    this.genToken++;
    this.grid.replaceChildren();
    this.tileData.clear();
    this.freshObserver = this.phoneObserver = null;
  }

  // Esc：先关闭放大展示，再关闭收藏页
  back() {
    if (this.viewOpen) this.closeView();
    else this.app.closeBinder();
  }

  // 工艺参数保存后清空缩略图缓存，下次渲染用新参数重新出图
  invalidate() {
    this.thumbs.clear();
    this.genToken++;
  }

  _ensureCards() {
    if (this.cardById.size) return;
    for (const c of this.app.cards) this.cardById.set(c.id, c);
  }

  // 全部款式只枚举一次。真实副本仍从背包读取，灰卡永不写回持有记录或锁卡池。
  buildTiles() {
    this._ensureCards();
    this.stackedIds = loadStackedIds();
    const { lit, fresh } = syncAlbum(this.app.cards);
    const variants = new Map();
    const add = item => {
      const key = variantKey(item);
      const tile = { ...item, key, seq: variants.size, entries: [], t: 0, count: 0,
        lit: lit.has(key), fresh: fresh.has(key) };
      variants.set(key, tile);
      return tile;
    };
    for (const item of cardVariants(this.app.cards)) add(item);
    const total = variants.size;
    for (const e of this.app.collection) {
      const card = this.cardById.get(Number(e.id));
      if (!card) continue;
      const rarity = e.r ?? card.rarity;
      if (!RARITY[rarity]) continue;
      const item = { card, rarity, rank: e.rank ?? defaultRank(card, rarity), shiny: rarity === 3 && !!e.shiny };
      // 老版本可能存在现已绝版的卡，仍允许查看和管理锁定，不计入当前卡池。
      const key = variantKey(item);
      if (!key) continue;
      const tile = variants.get(key) || add(item);
      tile.entries.push(e);
      tile.lit = true;
      if (!tile.count || e.t < tile.t) tile.t = Number(e.t) || 0;
      tile.count++;
    }
    this.litCount = 0;
    const tiles = [];
    const stacks = new Map();
    for (const tile of variants.values()) {
      if (tile.lit && tile.seq < total) this.litCount++;
      if (!tile.count) {
        if (!this.onlyHeld) tiles.push(tile);
        continue;
      }
      if (!this.stackedIds.has(tile.card.id)) {
        tiles.push(tile);
        continue;
      }
      // 只叠有实物的卡，未获得和已失去的款式仍留在自己的格子。
      const group = stacks.get(tile.card.id) || [];
      group.push(tile);
      stacks.set(tile.card.id, group);
    }
    for (const [id, stack] of stacks) {
      if (stack.length === 1) {
        tiles.push(stack[0]);
        continue;
      }
      stack.sort(compareByRarity);
      tiles.push({ ...stack[0], key: 's' + id, stacked: true, stack, stackVariants: stack.length,
        t: Math.min(...stack.map(t => t.t)), stackTotal: stack.reduce((n, t) => n + t.count, 0) });
    }
    const arr = tiles;
    if (this.sortMode === 'id') {
      // 编号：默认从小到大；同编号按稀有度降序
      arr.sort((a, b) => (a.card.id - b.card.id) || compareByRarity(a, b));
    } else if (this.sortMode === 'rarity') {
      // 稀有度：卡牌稀有度（大王 > 小王 > SR > R > N）→ 宝可梦稀有度（神兽 > 星级 > 种族值）→ 牌面编号
      arr.sort(compareByRarity);
    } else {
      // 正反序都优先展示持有的款式。缺乏获得时间的款式按默认图鉴顺序收尾。
      const dated = arr.filter(t => t.count).sort((a, b) => (a.t - b.t) || compareByRarity(a, b));
      if (this.sortDir < 0) dated.reverse();
      return dated.concat(arr.filter(t => !t.count).sort((a, b) => (a.card.id - b.card.id) || compareByRarity(a, b)));
    }
    if (this.sortDir < 0) arr.reverse();
    return arr;
  }

  render(progress) {
    this.phoneObserver?.disconnect();
    this.freshObserver?.disconnect();
    clearTimeout(this._clickTimer);
    this._lastClickKey = null;
    this.heldButton.setAttribute('aria-pressed', String(this.onlyHeld));
    const tiles = this.buildTiles();
    const fragment = document.createDocumentFragment();
    this.tileData = new Map();
    this._updateQuota();
    this.countEl.textContent = String(this.litCount);
    if (this.totalEl) this.totalEl.textContent = String(this.app.variantTotal || this.app.cards.length);
    for (const b of this.sortBtns) {
      const on = b.dataset.sort === this.sortMode;
      b.classList.toggle('on', on);
      const em = b.querySelector('em');
      if (em) em.textContent = on ? (this.sortDir > 0 ? '↓' : '↑') : '';
    }
    this.empty.classList.toggle('show', tiles.length === 0);
    const token = ++this.genToken;
    for (let idx = 0; idx < tiles.length; idx++) {
      const t = tiles[idx];
      this.tileData.set(t.key, t);
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `binder-tile r${t.rarity}${t.shiny ? ' is-shiny' : ''}${t.stacked ? ' is-stacked' : ''}`;
      el.dataset.key = t.key;
      el.classList.add(t.lit ? 'is-lit' : 'is-missing');
      if (t.lit && !t.count) el.classList.add('is-lost');
      const status = !t.lit ? '未获得' : !t.count ? '已点亮 · 现持有 0 张' : '持有 ×' + (t.stackTotal || t.count);
      el.dataset.print = t.card.name + ' · ' + (t.shiny ? '✦ ' : '') + RARITY[t.rarity].key + ' ' + t.rank;
      const shinyTag = t.shiny ? '✦ 闪光 ' : '';
      el.title = t.stacked
        ? `${shinyTag}${t.card.name}（已折叠 ${t.stackVariants} 种稀有度 · 共 ${t.stackTotal} 张）\n单击打开后滚轮切换稀有度 · 双击展开全部`
        : `${shinyTag}${t.card.name} ${RARITY[t.rarity].key} ${t.rank}\n单击放大查看 · 双击折叠同宝可梦所有稀有度`;
      if (!t.count) el.title = el.dataset.print + ' · ' + status + '\n单击放大查看';
      el.setAttribute('aria-label', el.dataset.print + ' · ' + status);

      // 若为折叠卡叠：在顶卡背后渲染 2~3 层错位露角的阵列卡片背板，直观体现多张卡牌折叠
      if (t.stacked) {
        const layers = Math.min(3, Math.max(2, t.stackVariants > 1 ? t.stackVariants - 1 : 2));
        for (let k = layers; k >= 1; k--) {
          const backCard = t.stack[Math.min(k, t.stack.length - 1)] || t;
          const back = document.createElement('span');
          back.className = `stack-back sb${k} sr${backCard.shiny ? 4 : backCard.rarity}`;
          back.setAttribute('aria-hidden', 'true');
          el.appendChild(back);
        }
        const sBadge = document.createElement('span');
        sBadge.className = 'stack-badge';
        sBadge.textContent = t.stackVariants > 1 ? `⧉ ${t.stackVariants}种 · ×${t.stackTotal}` : `⧉ ×${t.stackTotal}`;
        el.appendChild(sBadge);
      } else if (t.lit) {
        const badge = document.createElement('span');
        badge.className = 'n-count';
        badge.textContent = `×${t.count}`;
        el.appendChild(badge);
      }

      const img = document.createElement('img');
      el.classList.add('is-loading');
      img.alt = t.card.name;
      img.decoding = 'async';
      el.appendChild(img);
      // 只让首屏少量卡牌执行入场动画，避免同时创建数百个合成图层。
      if (idx < 15 && !IS_MOBILE) el.classList.add('tile-enter');
      const slot = document.createElement('div');
      slot.className = 'binder-slot';
      slot.appendChild(el);
      if (t.count) {
        const lock = document.createElement('button');
        lock.type = 'button';
        lock.className = 'binder-lock';
        lock.dataset.key = t.key;
        lock.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="10" width="14" height="11" rx="2.5"/><path class="shackle" d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 15v2"/></svg><span></span>';
        t.lockButton = lock;
        this._updateLockIcon(t);
        slot.appendChild(lock);
      }
      fragment.appendChild(slot);
      t.img = img;
    }
    this.grid.replaceChildren(fragment);
    if (progress) return this._firstScreen(tiles, token, progress);
    this._continueThumbs(tiles, token);
  }

  async _firstScreen(tiles, token, progress) {
    // Compare client rectangles, including the rotated iOS viewport. Do not
    // block entry on hundreds of rows below the fold.
    const bounds = this.main.getBoundingClientRect();
    const first = [];
    for (const tile of tiles) {
      const r = tile.img.parentElement.parentElement.getBoundingClientRect();
      if (r.bottom > bounds.top && r.top < bounds.bottom &&
          r.right > bounds.left && r.left < bounds.right) first.push(tile);
      else if (first.length) break;
    }
    const current = () => token === this.genToken;
    for (const [i, t] of first.entries()) {
      // 让紧随其后的立绘提前发起下载，仍由 CardAssets 串行建纹理，避免积压整个卡池。
      for (const next of first.slice(i, i + 4)) {
        if (!this.thumbs.has(this._thumbKey(next))) this.app.assets.ensureArt(next.card, 0).catch(() => {});
      }
      await retryAsset(async () => {
        await this._fillThumbs([t], token);
        if (!current() || !t.img.getAttribute('src')) return false;
        if (t.img.decode) await t.img.decode();
        return t.img.naturalWidth > 0;
      }, current);
      if (!current()) return;
      progress((i + 1) / first.length);
    }
    this._continueThumbs(tiles, token);
  }

  // 新卡按原有顺序留在原位。渲染完成且实际滚动到可见区域后再点亮。
  _trackFresh(token) {
    if (typeof IntersectionObserver === 'undefined') return;
    this.freshObserver = new IntersectionObserver(changes => {
      if (token !== this.genToken) return;
      const keys = [];
      for (const change of changes) {
        if (change.intersectionRatio < .4) continue;
        const el = change.target;
        const tile = this.tileData.get(el.dataset.key);
        if (!tile?.fresh) continue;
        this.freshObserver.unobserve(el);
        el.classList.add('first-light', 'is-new');
        el.addEventListener('animationend', ev => {
          if (ev.animationName === 'binder-light') el.classList.remove('first-light');
        }, { once: true });
        tile.fresh = false;
        keys.push(variantKey(tile));
      }
      if (keys.length) markAlbumSeen(keys);
    }, { root: this.main, threshold: .4 });
  }

  _continueThumbs(tiles, token) {
    this._trackFresh(token);
    if (typeof IntersectionObserver !== 'undefined') this._observeThumbs(tiles, token);
    else this._fillThumbs(tiles, token);
  }

  // Generate only the screens worth of cards the user can actually see.
  // This includes the rotated phone layout, where logical and client axes differ.
  _observeThumbs(tiles, token) {
    const entries = new Map(tiles.map(t => [t.img.parentElement, t]));
    const pending = new Set();
    let running = false;
    const drain = async () => {
      if (running || this.viewOpen) return;
      running = true;
      try {
        while (pending.size && token === this.genToken && !this.viewOpen) {
          const tile = pending.values().next().value;
          pending.delete(tile);
          try { await this._fillThumbs([tile], token); } catch { /* 点击重试 */ }
          if (token !== this.genToken) return;
          if (this.viewOpen && tile.near) {
            if (!tile.img.getAttribute('src')) pending.add(tile);
            break;
          }
          if (!tile.near) {
            tile.img.removeAttribute('src');
            tile.img.classList.remove('on');
            continue;
          }
          if (!tile.img.getAttribute('src')) {
            tile.img.parentElement.dataset.print = '加载失败 · 点击重试';
            tile.img.alt = '加载失败 · 点击重试';
            tile.img.classList.add('on');
          }
        }
      } finally { running = false; }
    };
    this.resumeThumbs = drain;
    this.phoneObserver = new IntersectionObserver(changes => {
      if (token !== this.genToken) return;
      for (const change of changes) {
        const tile = entries.get(change.target);
        tile.near = change.isIntersecting;
        if (change.isIntersecting) {
          if (!tile.img.getAttribute('src')) pending.add(tile);
          else if (tile.fresh) this.freshObserver.observe(change.target);
        } else {
          pending.delete(tile);
          tile.img.removeAttribute('src');
          tile.img.parentElement.classList.add('is-loading');
          tile.img.classList.remove('on');
        }
      }
      drain();
    }, { root: this.main, rootMargin: IS_MOBILE ? '180px 0px' : '310px 0px' });
    for (const el of entries.keys()) this.phoneObserver.observe(el);
  }

  // 预热：不打开收藏页，只把缩略图先渲染进缓存（卡包按钮点开时直接出图）
  async prewarm() {
    const token = ++this.genToken;
    await this._fillThumbs(this.buildTiles().slice(0, 5), token);
  }

  // 宿主隐藏时暂停放大层的实时渲染（画布留在 DOM 里，显示时接着画）
  pause() {
    if (this._liveRaf) { cancelAnimationFrame(this._liveRaf); this._liveRaf = 0; }
  }

  resume() {
    if (this.liveOn && !this._liveRaf) {
      this._liveLast = performance.now();
      this._liveRaf = requestAnimationFrame(this._liveLoop);
    }
  }

  _thumbKey(t) {
    return variantKey(t);
  }

  // 逐张生成缩略图并填入，生成完一张就让出一帧，避免卡顿
  async _fillThumbs(tiles, token) {
    for (const t of tiles) {
      if (token !== this.genToken || (!t.img && (this.app.active || this.app.opening))) return;
      const key = this._thumbKey(t);
      let url = this.thumbs.get(key);
      if (!url) {
        url = await this.renderCard(t.card, t.rarity, t.rank, THUMB_W, THUMB_H, !!t.shiny);
        if (!url) continue;
        if (token !== this.genToken) return;
        this.thumbs.set(key, url);
        if (this.thumbs.size > (IS_MOBILE ? 40 : 75)) this.thumbs.delete(this.thumbs.keys().next().value);
        // 展厅的帧循环没在跑（只加载了轻量段）时，这里自己回收用完的卡面纹理
        if (!this.app.active || this.app.binderOpen || !this.app.galleryReady) {
          this.app.assets.beginFrame();
          this.app.assets.prune();
        }
      }
      if (t.img && t.img.isConnected) {
        t.img.alt = t.card.name;
        t.img.parentElement.classList.remove('is-loading');
        t.img.src = url;
        t.img.classList.add('on');
        if (t.fresh && !this.app.opening) {
          if (this.freshObserver) this.freshObserver.observe(t.img.parentElement);
          else if (typeof IntersectionObserver === 'undefined') {
            t.img.parentElement.classList.add('first-light');
            markAlbumSeen([key]);
            t.fresh = false;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // 按需创建离屏 WebGL 渲染器（静态阵列 + 放大层共用上下文）
  _initGL() {
    if (this.gl) return true;
    if (this.glFailed) return false;
    const assets = this.app.assets;
    if (!assets) return false;
    try {
      const gl = this.app.offRenderer || createOffRenderer();
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(30, CARD_RATIO, 0.1, 100);
      cam.position.set(0, 0, CAM_DIST);
      cam.lookAt(0, 0, 0);
      // 静态阵列：与主界面共用 CardAssets 的纹理（各渲染器各自上传一份）
      const view = new CardView(assets);
      view.mirrorOn = false;
      scene.add(view.holder);
      // 放大层：独立的纹理集（避免被主循环 LRU 回收），供实时动画使用
      const liveAssets = new CardAssets(gl, 6);
      liveAssets.initFrames(assets);
      const liveScene = new THREE.Scene();
      const liveView = new CardView(liveAssets);
      liveView.mirrorOn = false;
      liveScene.add(liveView.holder);
      this.gl = gl;
      this.glScene = scene;
      this.glCam = cam;
      this.cardView = view;
      this.liveAssets = liveAssets;
      this.liveScene = liveScene;
      this.liveView = liveView;
      this.glEnv = { time: 0, camera: cam, lightDir: this.app.lightDir, values: this.app.values };
      this._outCv = document.createElement('canvas');
      this._outCtx = this._outCv.getContext('2d');
      return true;
    } catch (err) {
      this.glFailed = true;
      console.warn('[card-vault] 收藏页离屏渲染初始化失败', err);
      return false;
    }
  }

  // The binder uses its own transparent renderer. Apply exposure to the finished image,
  // never to card artwork, material uniforms or DOM controls.
  _collectionPass() {
    const gl = this.gl;
    if (!this.displayPass) {
      const buffer = new THREE.WebGLRenderTarget(1, 1, {
        samples: IS_MOBILE ? 0 : 4, depthBuffer: false, colorSpace: THREE.SRGBColorSpace,
      });
      const mat = new THREE.ShaderMaterial({
        uniforms: { frame: { value: buffer.texture } },
        vertexShader: `varying vec2 v;
          void main() { v=uv; gl_Position=vec4(position.xy,0.,1.); }`,
        fragmentShader: `varying vec2 v;
          uniform sampler2D frame;
          void main() {
            vec4 c = texture2D(frame, v);
            vec3 rgb = c.rgb / max(.001,c.a);
            float y = dot(rgb,vec3(.2126,.7152,.0722));
            float lift = .59 * smoothstep(.002,.05,y) * (1. - smoothstep(.12,1.,y));
            gl_FragColor = vec4(rgb * (1.+lift), c.a);
            #include <colorspace_fragment>
            gl_FragColor.rgb *= c.a;
          }`,
        depthTest: false, depthWrite: false,
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);
      quad.frustumCulled = false;
      this.displayPass = { buffer, quad, camera:new THREE.Camera() };
    }
    return this.displayPass;
  }

  _renderCollection(scene, camera) {
    const gl = this.gl;
    const fx = this._collectionPass();
    fx.buffer.setSize(gl.domElement.width, gl.domElement.height);
    gl.setRenderTarget(fx.buffer);
    gl.render(scene,camera);
    gl.setRenderTarget(null);
    gl.render(fx.quad,fx.camera);
  }

  // 把视图固定成静止成品状态：不淡入、不闪、平面视差、无倒影
  _prepareView(v, card, rarity, rank, shiny = false) {
    const isShiny = rarity === 3 && !!shiny;
    v.setCard(card, rarity, rank, false, isShiny);
    v.setRarity(rarity, true, rank, isShiny);
    v.jokerFilm = 0;
    v.activate(0);
    v.ready = true;
    v.readyFade = 1;
    v.rarity = rarity;
    v.rarityValue = rarity;
    v.frameRarity = rarity;
    v.shiny = isShiny;
    v.flash = 0;
    v.dim = 1;
    v.fade = 1;
    v.mode3d = 0;
    v.mirrorOn = false;
    v._applyTextures();
    v.holder.visible = true;
    v.holder.position.set(0, 0, 0);
    v.holder.scale.setScalar(1);
    v.tilt.position.set(0, 0, 0);
    v.tilt.scale.setScalar(1);
    v.tilt.rotation.set(0, 0, 0);
  }

  // 用主界面的 CardView 着色器渲染一张正视静态卡（透明底），返回图片 dataURL
  async renderCard(card, rarity, rank, W, H, shiny = false) {
    const isShiny = rarity === 3 && !!shiny;
    if (!this._initGL()) return null;
    const assets = this.app.assets;
    const { gl, glScene, glCam, cardView, glEnv } = this;
    if (!this.programsReady) {
      const target = gl.getRenderTarget();
      gl.setRenderTarget(this._collectionPass().buffer);
      try {
        this.programsReady = globalThis.__PK_MOBILE_LANDSCAPE && !gl.extensions.has('KHR_parallel_shader_compile')
          ? Promise.resolve(gl.compile(glScene, glCam)) : gl.compileAsync(glScene, glCam);
      } finally { gl.setRenderTarget(target); }
    }
    try {
      const [, art] = await Promise.all([this.programsReady, assets.ensureArt(card, 0)]);
      if (!art || !assets.getArt(card.id)) return null;
    } catch {
      return null;
    }
    // 与放大视图共用同一个 WebGL 画布。预取中的缩略图不应改写正在看的牌。
    if (this.viewOpen) return null;
    assets.ensureText(card, rarity, 0, rank, isShiny);
    // 渲染前保护本张卡的纹理，避免主循环 LRU 在这几毫秒里把它回收掉
    assets.protectArt(card.id);
    assets.protectText(card.id, rarity, rank, isShiny);
    this._prepareView(cardView, card, rarity, rank, isShiny);
    glEnv.time = this.app.time || 0;
    glEnv.lightDir = this.app.lightDir;
    glEnv.values = this.app.values;
    cardView.update(0, glEnv);

    if (!globalThis.__PK_MOBILE_LANDSCAPE || gl.domElement.width !== W || gl.domElement.height !== H)
      gl.setSize(W, H, false);
    glCam.aspect = W / H;
    glCam.updateProjectionMatrix();
    this._renderCollection(glScene, glCam);

    // 复制到 2D 画布再导出（保留透明通道）
    if (this._outCv.width !== W || this._outCv.height !== H) {
      this._outCv.width = W;
      this._outCv.height = H;
    }
    const ctx = this._outCtx;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(gl.domElement, 0, 0, W, H);
    let url = null;
    try {
      url = this._outCv.toDataURL('image/webp', 0.94);
    } catch {
      url = null;
    }
    if (!url || !url.startsWith('data:image/webp')) {
      try {
        url = this._outCv.toDataURL('image/png');
      } catch {
        url = null;
      }
    }
    return url;
  }

  // 点击卡牌：弹到画面中心实时展示（若为折叠卡叠，则默认显示最稀有那张并支持鼠标滚轮切换不同稀有度）
  openView(tile) {
    this._stopLive();
    this.viewTile = tile;
    this.viewOpen = true;
    this.viewStack = (tile.stacked && tile.stack && tile.stack.length > 1) ? tile.stack : null;
    this.viewStackIdx = 0;
    const hasStack = !!this.viewStack;
    this.view.classList.toggle('has-stack', hasStack);
    this.view.classList.add('show');
    this.main.inert = true;
    this.view.setAttribute('aria-hidden', 'false');
    this.view.focus({ preventScroll: true });
    this._showViewItem(hasStack ? this.viewStack[0] : tile);
  }

  _showViewItem(item) {
    this.viewItem = item;
    this.viewCardEl.classList.toggle('is-missing', !item.lit);
    this._updateViewLock();
    this._stopLive();
    this.viewCardEl.classList.remove('live');
    const cached = this.thumbs.get(this._thumbKey(item)) || item.img?.getAttribute('src');
    if (cached) this.viewImg.src = cached;
    else this.viewImg.removeAttribute('src');
    this.viewImg.alt = item.card.name;
    const r = RARITY[item.rarity];
    const isShiny = item.rarity === 3 && !!item.shiny;
    const rarityLabel = isShiny ? `✦ 闪光 ${r.key} (${item.rank === '日' ? '大王' : '小王'})` : `${r.key} ${r.name}`;
    const count = item.lit ? ` · 持有 ×${item.count}` : ' · 未获得';
    const stackPill = this.viewStack
      ? `<em class="bv-stack-pill">${this.viewStackIdx + 1} / ${this.viewStack.length}</em>`
      : '';
    this.viewMeta.innerHTML = `<b>${isShiny ? '✦ ' : ''}${item.card.name}</b><span>No.${item.card.setNo} · ${rarityLabel} · 编号 ${item.rank}${count}</span>${stackPill}`;
    if (this.viewHint) {
      this.viewHint.textContent = this.viewStack
        ? `鼠标滚轮或左右箭头切换稀有度（${this.viewStackIdx + 1} / ${this.viewStack.length}）· 移动指针查看视差 · 点击空白处关闭`
        : '移动指针查看视差 · 点击空白处关闭';
    }
    const token = ++this.viewToken;
    this._startLive(item, token);
  }

  stepStack(delta) {
    if (!this.viewOpen || !this.viewStack || this.viewStack.length < 2) return;
    const n = this.viewStack.length;
    this.viewStackIdx = ((this.viewStackIdx + delta) % n + n) % n;
    sfx('dial', 0.92 + (this.viewStackIdx % 5) * 0.05);
    this._showViewItem(this.viewStack[this.viewStackIdx]);
  }

  _onViewWheel(e) {
    if (!this.viewOpen || !this.viewStack || this.viewStack.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    if (now - this._wheelAt < 110) return;
    const dy = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(dy) < 4) return;
    this._wheelAt = now;
    this.stepStack(dy > 0 ? 1 : -1);
  }

  _onViewKey(e) {
    if (!this.app.active || !this.app.binderOpen) return;
    // 直接从主页打开背包时，展厅的键盘事件还未绑定。
    if (e.key === 'Escape' && !this.app.galleryReady && !this.app.opening) {
      this.back();
      return;
    }
    if (!this.viewOpen || !this.viewStack || this.viewStack.length < 2) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      this.stepStack(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.stepStack(-1);
    }
  }

  // 放大层：用独立的实时 CardView 渲染，响应指针倾斜（视差 + 动态光泽）
  async _startLive(tile, token) {
    if (!this._initGL()) return;
    const assets = this.liveAssets;
    try {
      await assets.ensureArt(tile.card, 0);
    } catch {
      return;
    }
    if (!this.viewOpen || token !== this.viewToken) return;
    const isShiny = tile.rarity === 3 && !!tile.shiny;
    assets.ensureText(tile.card, tile.rarity, 0, tile.rank, isShiny);
    assets.beginFrame();
    assets.protectArt(tile.card.id);
    assets.protectText(tile.card.id, tile.rarity, tile.rank, isShiny);
    const v = this.liveView;
    this._prepareView(v, tile.card, tile.rarity, tile.rank, isShiny);
    const { gl, glCam, glEnv } = this;
    gl.setSize(VIEW_W, VIEW_H, false);
    glCam.aspect = VIEW_W / VIEW_H;
    glCam.updateProjectionMatrix();
    const cv = gl.domElement;
    cv.classList.add('binder-live-canvas');
    if (cv.parentNode !== this.viewCardEl) this.viewCardEl.appendChild(cv);
    this._viewTime = 0;
    this._yaw = 0;
    this._pitch = 0;
    this._yawT = 0;
    this._pitchT = 0;
    this._liveLast = performance.now();
    glEnv.time = 0;
    glEnv.lightDir = this.app.lightDir;
    glEnv.values = this.app.values;
    v.update(0, glEnv);
    this._renderCollection(this.liveScene, glCam);
    this.viewCardEl.classList.add('live');
    if (tile.fresh) {
      markAlbumSeen([variantKey(tile)]);
      tile.fresh = false;
    }
    this.liveOn = true;
    this._liveRaf = requestAnimationFrame(this._liveLoop);
  }

  _onViewMove(e) {
    if (!this.viewOpen) return;
    const r = this.viewCardEl.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = clamp((e.clientX - (r.left + r.width / 2)) / (r.width / 2), -1.1, 1.1);
    const ny = clamp((e.clientY - (r.top + r.height / 2)) / (r.height / 2), -1.1, 1.1);
    this._yawT = nx * 0.42;
    // 与主界面展厅一致：指针在上方时卡牌上沿后仰（rotation.x 为负）
    this._pitchT = ny * 0.30;
  }

  _liveLoop(now) {
    if (!this.liveOn) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this._liveLast) / 1000));
    this._liveLast = now;
    this._viewTime += dt;
    const k = 1 - Math.exp(-dt * 7.5);
    this._yaw += (this._yawT - this._yaw) * k;
    this._pitch += (this._pitchT - this._pitch) * k;
    const t = this._viewTime;
    // 静止时的轻微呼吸摆动，配合着色器的流光 / 镭射动效
    const idleY = Math.sin(t * 0.62) * 0.055;
    const idleP = Math.cos(t * 0.47) * 0.032;
    const v = this.liveView;
    v.tilt.rotation.set(this._pitch + idleP, this._yaw + idleY, 0);
    const env = this.glEnv;
    env.time = t;
    env.lightDir = this.app.lightDir;
    env.values = this.app.values;
    v.update(dt, env);
    this._renderCollection(this.liveScene, this.glCam);
    this._liveRaf = requestAnimationFrame(this._liveLoop);
  }

  _stopLive() {
    this.liveOn = false;
    if (this._liveRaf) {
      cancelAnimationFrame(this._liveRaf);
      this._liveRaf = 0;
    }
    this.viewCardEl.classList.remove('live');
    const cv = this.gl && this.gl.domElement;
    if (cv && cv.parentNode === this.viewCardEl) this.viewCardEl.removeChild(cv);
  }

  closeView() {
    if (!this.viewOpen) return;
    this.viewOpen = false;
    this.viewStack = null;
    this.viewStackIdx = 0;
    this.viewToken++;
    this._stopLive();
    this.view.classList.remove('show', 'has-stack');
    this.main.inert = false;
    this.view.setAttribute('aria-hidden', 'true');
    if (this.app.active && this.app.binderOpen) {
      this.viewTile?.img?.parentElement?.focus({ preventScroll: true });
      this.resumeThumbs?.();
    }
    this.viewTile = this.viewItem = null;
  }
}
