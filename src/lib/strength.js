// 斗地主实力（1~5 星）、打牌智力与难度模式
//
// 图鉴数据里没有「进化阶段」和「神兽」标记，这里按图鉴编号维护一张表；
// 新增图鉴条目时记得补 STAGE / LEGENDARY / MYTHICAL（没补的按体型估阶段、不算神兽）。
//
// 实力分（0~10）= 稀有度 + 进化阶段 + 神兽 + 体型 + 种族值，再映射成 1~5 星：
//   稀有度   N 0 / R 1.5 / SR 3 / UR 4.5
//   进化阶段 初始形态 0 / 一段进化 1 / 二段进化 2
//   神兽     传说的宝可梦、幻之宝可梦 +2（智力很高）
//   体型     小 0 / 中 0.5 / 大 1
//   种族值   (总和 − 250) / 350 × 1.5，封顶 1.95
// 星级决定这只宝可梦打牌时的智力（skillOfStars），也决定难度模式抽到它的概率。
import { rarityOf } from './data.js';

// 进化阶段：1 = 初始形态（未进化），2 = 一段进化，3 = 二段进化（最终形态）；没有进化链的按 1 算
const STAGE = {
  1: 1, 4: 1, 6: 3, 7: 1, 9: 3, 25: 2, 26: 3, 39: 1, 59: 2, 68: 3, 94: 3, 129: 1, 131: 1,
  143: 2, 149: 3, 151: 1, 152: 1, 155: 1, 158: 1, 196: 2, 197: 2, 212: 2, 248: 3, 249: 1, 250: 1,
  252: 1, 257: 3, 258: 1, 260: 3, 282: 3, 359: 1, 373: 3, 376: 3, 387: 1, 392: 3, 393: 1,
  395: 3, 445: 3, 448: 2, 487: 1, 494: 1, 495: 1, 571: 2, 607: 1, 609: 3, 643: 1, 644: 1, 653: 1,
  656: 1, 658: 3, 700: 2,
};
// 神兽：传说的宝可梦 + 幻之宝可梦
// （风速狗的分类虽然写着「传说宝可梦」，但它不是神兽，不算）
const LEGENDARY = new Set([249, 250, 487, 643, 644]);
const MYTHICAL = new Set([151, 494]);

// 表里没有的编号：按体型估阶段（小 = 初始，中 = 一段，大 = 二段）
const STAGE_FALLBACK = { S: 1, M: 2, L: 3 };
const RARITY_PTS = [0, 1.5, 3.0, 4.5];
const STAGE_PTS = [0, 0, 1.0, 2.0]; // 下标 = 进化阶段（1~3）
const TIER_PTS = { S: 0, M: 0.5, L: 1.0 };
const STAT_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const SKILL_BY_STARS = [0, 0.2, 0.4, 0.6, 0.8, 1];

export function stageOf(num, tier) {
  return STAGE[num] ?? STAGE_FALLBACK[tier] ?? 1;
}

export function isLegendary(num) {
  return LEGENDARY.has(num);
}

export function isMythical(num) {
  return MYTHICAL.has(num);
}

export function isDivine(entryOrNum) {
  if (entryOrNum && typeof entryOrNum === 'object') {
    if (entryOrNum.strength && (entryOrNum.strength.legendary || entryOrNum.strength.mythical)) return true;
    const num = Number(entryOrNum.num ?? entryOrNum.id) || 0;
    return LEGENDARY.has(num) || MYTHICAL.has(num);
  }
  const num = Number(entryOrNum) || 0;
  return LEGENDARY.has(num) || MYTHICAL.has(num);
}

// 实力分（0~10）
export function strengthScore({ rarity = 0, stage = 1, tier = 'M', bst = 0, legendary = false, mythical = false } = {}) {
  const R = RARITY_PTS[rarity] ?? 0;
  const S = STAGE_PTS[stage] ?? 0;
  const G = legendary || mythical ? 2.0 : 0;
  const T = TIER_PTS[tier] ?? 0.5;
  const B = Math.max(0, Math.min(1.3, (bst - 250) / 350)) * 1.5;
  return R + S + G + T + B;
}

// 实力分 → 1~5 星
export function starsOfScore(score) {
  if (score < 1.5) return 1;
  if (score < 3.6) return 2;
  if (score < 5.6) return 3;
  if (score < 7.4) return 4;
  return 5;
}

// 星级 → 打牌智力（0~1）：5 星 = 满强度，1 星 = 经常犯糊涂
export function skillOfStars(stars) {
  return SKILL_BY_STARS[stars] ?? 0.6;
}

// 一次算全：buildCards 的卡牌或图鉴条目都能传（卡牌用 id，图鉴条目用 num）
export function strengthOf(entry = {}) {
  const num = Number(entry.num ?? entry.id) || 0;
  const tier = entry.tier || 'M';
  const stats = entry.stats || {};
  const bst = STAT_KEYS.reduce((sum, k) => sum + (Number(stats[k]) || 0), 0);
  const stage = stageOf(num, tier);
  const legendary = isLegendary(num);
  const mythical = isMythical(num);
  // 卡牌带基础稀有度；图鉴原始条目没有，就按编号 / 体型现算
  const raw = Number(entry.rarity);
  const rarity = Number.isFinite(raw) ? raw : rarityOf(num, tier);
  const score = strengthScore({ rarity, stage, tier, bst, legendary, mythical });
  const stars = starsOfScore(score);
  return { score, stars, skill: skillOfStars(stars), stage, legendary, mythical, bst, rarity };
}

// 展示用：只画实心星 ★，不画后面的空心星 ☆
export function starsText(stars, max = 5) {
  const n = Math.max(0, Math.min(max, Math.round(Number(stars) || 0)));
  return '★'.repeat(n);
}

// 展示用：「实力：★★★」
export function strengthLabel(stars, max = 5) {
  return `实力：${starsText(stars, max)}`;
}

// ================================================================== 难度模式
// 模式只决定「按星级抽到对手的权重」（下标 0~4 = 1★~5★）；抽到谁，就由谁的星级决定它打牌的智力。
export const FATE_RANDOM_GAMES = 3;
export const FATE_WINDOW = 10;
export const FATE_HIGH_RATE = 0.6;
export const MODES = [
  { key: 'casual', name: '休闲', hint: '对手多是 1~2 星的小家伙' },
  { key: 'serious', name: '认真', hint: '对手多在 3~4 星' },
  { key: 'god', name: '现神', hint: '对手基本都是 4~5 星的神兽' },
  { key: 'fate', name: '随缘', hint: `前 ${FATE_RANDOM_GAMES} 局随机 · 第 ${FATE_RANDOM_GAMES + 1}～${FATE_WINDOW} 局看累计 · 之后看近 ${FATE_WINDOW} 局` },
];
export const DEFAULT_MODE = 'fate';
export const MODE_KEYS = MODES.map((m) => m.key);

const W_CASUAL = [0.62, 0.24, 0.12, 0.02, 0];
const W_SERIOUS = [0.06, 0.18, 0.36, 0.32, 0.08];
const W_GOD = [0, 0.02, 0.10, 0.33, 0.55];
export function modeInfo(key) {
  return MODES.find((m) => m.key === key) || MODES[MODES.length - 1];
}

// 明细按从新到旧排列。前 10 局内取全部已知结果，之后只取最近 10 个。
// 不按局数或归档胜负推测顺序，旧存档里的未知结果也不占名额。
export function fateStats(data) {
  let total = 0, wins = 0;
  for (const row of data?.list || []) {
    if (typeof row?.win !== 'boolean') continue;
    if (row.win) wins++;
    if (++total === FATE_WINDOW) break;
  }
  return { wins, losses: total - wins, total };
}

export function fateWinRate({ wins, total } = {}) {
  if (!Number.isSafeInteger(total) || total < FATE_RANDOM_GAMES ||
      !Number.isSafeInteger(wins) || wins < 0 || wins > total) return null;
  return wins / total;
}

export function modeWeights(mode, stats) {
  switch (mode) {
    case 'casual': return W_CASUAL.slice();
    case 'serious': return W_SERIOUS.slice();
    case 'god': return W_GOD.slice();
    case 'fate':
    default: {
      const rate = fateWinRate(stats);
      if (rate === null) return [0.2, 0.2, 0.2, 0.2, 0.2];

      // 星级 = 1 + Binomial(4, p)。40% 对应 3 星，60% 对应 4 星，
      // 超过 60% 仍逐步增强，全胜时平均 4.5 星，给低星保留出场机会。
      const mean = rate > FATE_HIGH_RATE
        ? 4 + 0.5 * (rate - FATE_HIGH_RATE) / (1 - FATE_HIGH_RATE)
        : rate >= 0.4 ? 3 + (rate - 0.4) / (FATE_HIGH_RATE - 0.4)
        : 1.5 + 1.5 * rate / 0.4;
      const p = (mean - 1) / 4;
      const q = 1 - p;
      return [q ** 4, 4 * p * q ** 3, 6 * p ** 2 * q ** 2, 4 * p ** 3 * q, p ** 4];
    }
  }
}

/**
 * 按星级权重抽 count 只互不相同的对手。
 * items: [{ id, stars }]；weights: 长度 5 的数组（下标 0~4 = 1★~5★）。
 * 先按权重抽星级档，再在档内均匀抽一只；权重为 0 的档永远抽不到。
 */
export function pickByStars(items, weights, rand = Math.random, count = 1) {
  const buckets = [[], [], [], [], []];
  for (const it of items) {
    const s = Math.max(1, Math.min(5, Math.round(Number(it.stars) || 1)));
    buckets[s - 1].push(it);
  }
  const taken = new Set();
  const out = [];
  for (let n = 0; n < count; n++) {
    const avail = [0, 1, 2, 3, 4].filter((i) => weights[i] > 0 && buckets[i].some((c) => !taken.has(c.id)));
    let chosen;
    if (avail.length) {
      const total = avail.reduce((sum, i) => sum + weights[i], 0);
      let r = rand() * total;
      chosen = avail[avail.length - 1];
      for (const i of avail) {
        r -= weights[i];
        if (r <= 0) { chosen = i; break; }
      }
    } else {
      // 剩下的星级权重都是 0（例如两位对手都抽完后只剩 0 权重的档）：退化成均匀抽
      chosen = [4, 3, 2, 1, 0].find((i) => buckets[i].some((c) => !taken.has(c.id)));
      if (chosen === undefined) break;
    }
    const list = buckets[chosen].filter((c) => !taken.has(c.id));
    const hit = list[Math.floor(rand() * list.length) % list.length];
    taken.add(hit.id);
    out.push(hit);
  }
  return out;
}
