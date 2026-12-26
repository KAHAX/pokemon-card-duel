// 炫彩水晶球与收服积分系统（牌局主界面与卡牌藏馆/抽卡界面共享同一份持久化状态）
import { isDivine } from './strength.js';

export const CRYSTAL_KEY = 'poke_duel_crystal_v1';
export const ORB_THRESHOLD = 10000;

// 收服积分标准：
// 1星: 500 / 2星: 900 / 3星: 1600 / 4星: 3000 / 5星: 5000 / 神兽: 9000
export const CAPTURE_POINTS_BY_STAR = [0, 500, 900, 1600, 3000, 5000];
export const CAPTURE_POINTS_DIVINE = 9000;

// 战败扣分标准：
// 1星: 300 / 2星: 600 / 3星: 1000 / 4星: 2000 / 5星: 3000 / 神兽: 6000
export const LOSS_POINTS_BY_STAR = [0, 300, 600, 1000, 2000, 3000];
export const LOSS_POINTS_DIVINE = 6000;

export function capturePointsFor(mon) {
  if (!mon) return CAPTURE_POINTS_BY_STAR[1];
  const divine = !!(mon.strength?.legendary || mon.strength?.mythical || isDivine(mon));
  if (divine) return CAPTURE_POINTS_DIVINE;
  const stars = Math.max(1, Math.min(5, Number(mon.strength?.stars) || 1));
  return CAPTURE_POINTS_BY_STAR[stars] || CAPTURE_POINTS_BY_STAR[1];
}

export function lossPointsFor(mon) {
  if (!mon) return LOSS_POINTS_BY_STAR[1];
  const divine = !!(mon.strength?.legendary || mon.strength?.mythical || isDivine(mon));
  if (divine) return LOSS_POINTS_DIVINE;
  const stars = Math.max(1, Math.min(5, Number(mon.strength?.stars) || 1));
  return LOSS_POINTS_BY_STAR[stars] || LOSS_POINTS_BY_STAR[1];
}

function normalize(raw) {
  const orbs = Math.max(0, Math.floor(Number(raw?.orbs) || 0));
  const points = Math.max(0, Math.floor(Number(raw?.points) || 0)) % ORB_THRESHOLD;
  const totalPoints = Math.max(points, Math.floor(Number(raw?.totalPoints) || 0));
  const infinite = Boolean(raw?.infinite);
  return {
    orbs,
    points,
    totalPoints,
    infinite,
    threshold: ORB_THRESHOLD,
    progress: infinite ? 1 : (points / ORB_THRESHOLD),
  };
}

export function loadCrystal() {
  try {
    const raw = JSON.parse(localStorage.getItem(CRYSTAL_KEY) || 'null');
    if (raw && typeof raw === 'object') return normalize(raw);
  } catch { /* ignore */ }
  return normalize({ orbs: 0, points: 0, totalPoints: 0, infinite: false });
}

export function saveCrystal(state) {
  const prev = state && 'infinite' in state ? null : loadCrystal();
  const merged = prev ? { ...state, infinite: prev.infinite } : state;
  const norm = normalize(merged);
  try {
    localStorage.setItem(CRYSTAL_KEY, JSON.stringify({
      orbs: norm.orbs,
      points: norm.points,
      totalPoints: norm.totalPoints,
      infinite: norm.infinite,
    }));
  } catch { /* ignore */ }
  try {
    window.dispatchEvent(new CustomEvent('poke:crystal', { detail: norm }));
  } catch { /* ignore */ }
  return norm;
}

export function setInfiniteOrbs(enabled) {
  const cur = loadCrystal();
  return saveCrystal({
    orbs: cur.orbs,
    points: cur.points,
    totalPoints: cur.totalPoints,
    infinite: !!enabled,
  });
}

export function hasCrystalOrb(st = loadCrystal()) {
  return !!(st && (st.infinite || st.orbs > 0));
}

export function addCrystalPoints(amount) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  const cur = loadCrystal();
  const sum = cur.points + add;
  const gainedOrbs = Math.floor(sum / ORB_THRESHOLD);
  const rem = sum % ORB_THRESHOLD;
  const next = saveCrystal({
    orbs: cur.orbs + gainedOrbs,
    points: rem,
    totalPoints: cur.totalPoints + add,
  });
  return {
    added: add,
    gainedOrbs,
    before: cur,
    after: next,
  };
}

export function addCapturePoints(mon) {
  const pts = capturePointsFor(mon);
  const divine = !!(mon && (mon.strength?.legendary || mon.strength?.mythical || isDivine(mon)));
  const stars = Math.max(1, Math.min(5, Number(mon?.strength?.stars) || 1));
  const res = addCrystalPoints(pts);
  return { ...res, divine, stars };
}

/**
 * 对局战败扣除水晶球积分：
 * - 玩家为农民：只扣除输给地主那一只的积分
 * - 玩家为地主：扣除输给对面两只宝可梦的积分之和
 * 积分最低扣至 0（不会扣成负数，也不会摧毁已铸造的水晶球）。
 */
export function deductLossPoints({ isLandlord = false, landlordOpp = null, opponents = [] } = {}) {
  const winners = isLandlord
    ? (opponents || []).filter(Boolean)
    : (landlordOpp ? [landlordOpp] : (opponents || []).filter(Boolean).slice(0, 1));
  const breakdown = winners.map((mon) => {
    const divine = !!(mon && (mon.strength?.legendary || mon.strength?.mythical || isDivine(mon)));
    const stars = Math.max(1, Math.min(5, Number(mon?.strength?.stars) || 1));
    return {
      name: mon?.name || '对手',
      divine,
      stars,
      loss: lossPointsFor(mon),
    };
  });
  const totalLoss = breakdown.reduce((sum, x) => sum + x.loss, 0);
  const cur = loadCrystal();
  const nextPoints = Math.max(0, cur.points - totalLoss);
  const actualDeducted = cur.points - nextPoints;
  const next = saveCrystal({
    orbs: cur.orbs,
    points: nextPoints,
    totalPoints: cur.totalPoints,
    infinite: cur.infinite,
  });
  return {
    totalLoss,
    actualDeducted,
    breakdown,
    before: cur,
    after: next,
  };
}

export function spendCrystalOrb() {
  const cur = loadCrystal();
  if (cur.infinite) {
    return { ok: true, state: cur, infinite: true };
  }
  if (cur.orbs <= 0) {
    return { ok: false, state: cur, infinite: false };
  }
  const next = saveCrystal({
    orbs: cur.orbs - 1,
    points: cur.points,
    totalPoints: cur.totalPoints,
    infinite: false,
  });
  return { ok: true, state: next, infinite: false };
}
