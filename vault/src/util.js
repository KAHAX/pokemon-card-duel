// 通用工具：数学、缓动、补间、存储
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const mod = (v, n) => ((v % n) + n) % n;
// 环上的最短差值，落在 [-n/2, n/2)
export const wrapDiff = (d, n) => mod(d + n / 2, n) - n / 2;
// 与帧率无关的指数阻尼
export const damp = (cur, target, lambda, dt) => lerp(cur, target, 1 - Math.exp(-lambda * dt));
// 临界阻尼平滑：起步没有速度突变，比指数阻尼更顺。返回 [新值, 新速度]
export function smoothDamp(cur, target, vel, smoothTime, dt) {
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target;
  const temp = (vel + omega * change) * dt;
  return [target + (change + temp) * exp, (vel - omega * temp) * exp];
}
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export const ease = {
  linear: (t) => t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
  outBack: (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  inCubic: (t) => t * t * t,
};

// 极简补间管理器：每个补间返回一个 Promise，可取消
export class Tweens {
  constructor() {
    this.items = new Set();
  }

  add({ duration = 0.6, delay = 0, easing = ease.outCubic, update, complete }) {
    return new Promise((resolve) => {
      const item = { t: -delay, duration, easing, update, complete, resolve, done: false };
      this.items.add(item);
      item.cancel = () => {
        if (item.done) return;
        item.done = true;
        this.items.delete(item);
        resolve(false);
      };
    });
  }

  // 数值补间的便捷写法
  to(obj, key, target, duration, easing = ease.outCubic, delay = 0) {
    const from = obj[key];
    return this.add({
      duration,
      delay,
      easing,
      update: (k) => { obj[key] = lerp(from, target, k); },
    });
  }

  wait(seconds) {
    return this.add({ duration: seconds, easing: ease.linear, update: () => {} });
  }

  update(dt) {
    for (const item of [...this.items]) {
      if (item.done) continue;
      item.t += dt;
      if (item.t < 0) continue;
      const k = item.duration <= 0 ? 1 : clamp(item.t / item.duration);
      item.update(item.easing(k), k);
      if (k >= 1) {
        item.done = true;
        this.items.delete(item);
        if (item.complete) item.complete();
        item.resolve(true);
      }
    }
  }

  cancelAll() {
    for (const item of [...this.items]) item.cancel();
  }
}

// 可复现的伪随机（mulberry32）
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STORE_KEY = 'cardvault.v1';

export function loadStore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export function saveStore(data) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch {
    /* 隐私模式等场景下忽略 */
  }
}

// 旧模块继续从 util 导入，共用同一套按卡片存储的读写逻辑。
export { CAPTURE_KEY, loadPack, savePack } from '../../src/lib/collection.js';
export const MATCH_KEY = 'pk_ddz_matches_v1';
export const MODE_KEY = 'pk_ddz_mode.v1';
const MATCH_LIMIT = 60;

// ---------- 对局记录 + 难度模式 ----------
// 只记「打完的牌局」：中途重新开局、关页面都不计入。
// count = 打完的总局数（胜率和随缘匹配另按已知胜负统计），list = 最近 MATCH_LIMIT 条，新的在前。
function tallyMatches(list, wins, losses) {
  for (const result of list) {
    if (result.win === true) wins++;
    else if (result.win === false) losses++;
  }
  return { wins, losses, total: wins + losses };
}

function normalizeMatches(data) {
  const list = Array.isArray(data?.list) ? data.list.filter(r => r && typeof r === 'object') : [];
  const n = Number(data?.count);
  const count = Number.isSafeInteger(Math.floor(n)) ? Math.max(list.length, Math.floor(n)) : list.length;

  // 只累计移出列表的已知结果。旧存档里早已丢失的胜负无法从总局数推断。
  let { archivedWins = 0, archivedLosses = 0 } = data || {};
  if (!Number.isSafeInteger(archivedWins) || archivedWins < 0 ||
      !Number.isSafeInteger(archivedLosses) || archivedLosses < 0 ||
      archivedWins + archivedLosses > count - list.length) {
    archivedWins = archivedLosses = 0;
  }
  if (list.length > MATCH_LIMIT) {
    const older = tallyMatches(list.splice(MATCH_LIMIT), archivedWins, archivedLosses);
    archivedWins = older.wins;
    archivedLosses = older.losses;
  }
  return { count, list, archivedWins, archivedLosses };
}

// 最近的记录仍可补写或修正，读取时再合计，避免重复记账。
export function matchStats(data = loadMatches()) {
  const { list, archivedWins, archivedLosses } = normalizeMatches(data);
  return tallyMatches(list, archivedWins, archivedLosses);
}

export function loadMatches() {
  try {
    return normalizeMatches(JSON.parse(localStorage.getItem(MATCH_KEY)));
  } catch {
    return normalizeMatches(null);
  }
}

export function saveMatches(data) {
  const saved = normalizeMatches(data);
  try {
    localStorage.setItem(MATCH_KEY, JSON.stringify({ v: 1, ...saved }));
  } catch {
    /* 隐私模式等场景下忽略 */
  }
  return saved;
}

// 先插入完整的一局，由存档函数归档超出上限的明细。
export function addMatch(rec) {
  const data = loadMatches();
  data.count += 1;
  data.list.unshift(rec);
  return saveMatches(data);
}

// 给某一条记录补字段（收复发生在牌局结束之后，拿到手后再写回这条记录）
export function patchMatch(uid, patch) {
  const data = loadMatches();
  const hit = data.list.find((r) => r && r.uid === uid);
  if (!hit) return false;
  Object.assign(hit, patch);
  saveMatches(data);
  return true;
}

// 难度模式：玩家的选择，刷新保留、网站更新也不清（默认由调用方给「随缘」）
export function loadMode() {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return typeof m === 'string' && m ? m : null;
  } catch {
    return null;
  }
}

export function saveMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, String(mode));
  } catch {
    /* 忽略 */
  }
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex, a = 1) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

export function mixHex(a, b, t) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const c = A.map((v, i) => Math.round(lerp(v, B[i], t)));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
