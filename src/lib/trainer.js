// 玩家训练家等级机制（Lv. 1 ~ 100）
// 初始 Lv. 1（0 EXP）；根据对手宝可梦实力（星级 + 神兽加成）、地主/农民身份与倍数结算经验：
// - 胜利：按战胜对手的星级与身份获得丰厚经验（地主 1v2 加成最高，农民击败高星地主亦获高额经验）
// - 失败：扣除比同等胜局更少的经验（约 42%），最低归零至 Lv. 1，最高满级 Lv. 100
import { isDivine } from './strength.js';

export const TRAINER_KEY = 'pk_ddz_trainer_v1';
export const MAX_LEVEL = 100;

// 升到下一级所需经验（L -> L+1）：前期 1~2 局即可升级反馈强，后期平滑递进至 100 级
export function xpForNext(level) {
  const L = Math.max(1, Math.min(MAX_LEVEL - 1, Math.floor(level)));
  return Math.round(100 + 28 * (L - 1) + 1.35 * (L - 1) * (L - 1));
}

// 预计算每一级对应的累计总经验表（下标 1..100）
const LEVEL_CUM = new Float64Array(MAX_LEVEL + 1);
LEVEL_CUM[1] = 0;
for (let l = 1; l < MAX_LEVEL; l++) {
  LEVEL_CUM[l + 1] = LEVEL_CUM[l] + xpForNext(l);
}
export const MAX_TOTAL_XP = LEVEL_CUM[MAX_LEVEL];

// 七个称号共六档保护额度。称号和额度始终按同一组等级边界确定。
const RANKS = [
  { level: 100, title: '传说大师', locks: 6 },
  { level: 85, title: '联盟冠军', locks: 5 },
  { level: 65, title: '四天王', locks: 5 },
  { level: 45, title: '精英训练家', locks: 4 },
  { level: 25, title: '道馆挑战者', locks: 3 },
  { level: 10, title: '新锐牌手', locks: 2 },
  { level: 1, title: '见习训练家', locks: 1 },
];
const rankAt = level => RANKS.find(rank => level >= rank.level) || RANKS[RANKS.length - 1];
export const rankTitleOf = level => rankAt(level).title;
export const lockLimit = level => rankAt(level).locks;

export function levelInfo(totalXp) {
  const xp = Math.max(0, Math.min(MAX_TOTAL_XP, Math.round(Number(totalXp) || 0)));
  let lo = 1;
  let hi = MAX_LEVEL;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (LEVEL_CUM[mid] <= xp) lo = mid;
    else hi = mid - 1;
  }
  const level = lo;
  const isMax = level >= MAX_LEVEL;
  const baseXp = LEVEL_CUM[level];
  const nextXp = isMax ? 0 : xpForNext(level);
  const curXp = xp - baseXp;
  const progress = isMax ? 1 : Math.max(0, Math.min(1, curXp / Math.max(1, nextXp)));
  return {
    level,
    xp,
    curXp,
    nextXp,
    progress,
    isMax,
    title: rankTitleOf(level),
  };
}

export function loadTrainer() {
  try {
    const raw = localStorage.getItem(TRAINER_KEY);
    if (!raw) return levelInfo(0);
    const data = JSON.parse(raw);
    return levelInfo(data && Number.isFinite(Number(data.xp)) ? Number(data.xp) : 0);
  } catch {
    return levelInfo(0);
  }
}

export function saveTrainer(totalXp) {
  const info = levelInfo(totalXp);
  try {
    localStorage.setItem(TRAINER_KEY, JSON.stringify({ v: 1, xp: info.xp, level: info.level }));
  } catch { /* 隐私模式忽略 */ }
  return info;
}

// 单只宝可梦的实力经验权重（按 1~5 星 + 神兽额外加成）
const STAR_XP = [0, 28, 48, 76, 115, 168];
function oppPowerXp(mon) {
  if (!mon) return 40;
  const stars = Math.max(1, Math.min(5, Math.round(mon.strength?.stars ?? mon.stars ?? 2)));
  const divineBonus = isDivine(mon) ? 65 : 0;
  return (STAR_XP[stars] || 48) + divineBonus;
}

/**
 * 结算本局经验值变化：
 * - win: 玩家是否获胜
 * - isLandlord: 玩家是否为地主
 * - opponents: [monR, monL] 两位对手宝可梦
 * - landlordOpp: 若玩家是农民，对方地主是哪一只宝可梦
 * - totalMult: 本局总倍数（含抢地主 / 炸弹 / 春天）
 * - spring: 是否春天 / 反春天（> 1）
 */
export function computeRoundXp({ win, isLandlord, opponents = [], landlordOpp = null, totalMult = 1, spring = 1 }) {
  const valid = opponents.filter(Boolean);
  const sumOpp = valid.reduce((acc, m) => acc + oppPowerXp(m), 0) || 96;
  const llXp = oppPowerXp(landlordOpp || valid[0]);
  const multFactor = 1 + Math.min(1.15, Math.log2(Math.max(1, totalMult)) * 0.22);
  const springBonus = spring > 1 ? 1.18 : 1;

  // 等效胜局基础经验：
  // - 地主胜利：独自战胜两位对手（1v2），完整结算双对手实力 × 1.18
  // - 农民胜利：核心击败地主宝可梦，外加队友对局强度参考与协作基础分
  const baseWin = isLandlord
    ? (sumOpp * 1.18 + 30)
    : (llXp * 1.12 + sumOpp * 0.28 + 26);

  const winXp = Math.max(40, Math.round(baseWin * multFactor * springBonus));

  if (win) {
    return { delta: winXp, winXp };
  }
  // 输局扣经验：明显少于胜局获得（约 42%，地主失利略多 46%，农民失利 38%），倍率影响温和，避免一次掉太多
  const lossMultFactor = 1 + Math.min(0.45, Math.log2(Math.max(1, totalMult)) * 0.11);
  const lossRatio = isLandlord ? 0.45 : 0.38;
  const lossBase = isLandlord ? (sumOpp * 0.92 + 20) : (llXp * 0.85 + sumOpp * 0.2 + 16);
  const lossXp = Math.max(16, Math.min(Math.round(winXp * 0.55), Math.round(lossBase * lossRatio * lossMultFactor)));
  return { delta: -lossXp, winXp };
}

export function applyRoundXp(params) {
  const before = loadTrainer();
  const { delta } = computeRoundXp(params);
  const nextTotal = Math.max(0, Math.min(MAX_TOTAL_XP, before.xp + delta));
  const actualDelta = nextTotal - before.xp;
  const after = saveTrainer(nextTotal);
  return {
    before,
    after,
    delta,
    actualDelta,
    leveledUp: after.level > before.level,
    leveledDown: after.level < before.level,
  };
}
