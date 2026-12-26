// 图鉴数据 → 卡牌定义
import { mixHex } from './util.js?v=42';
import { loadShinyConfig } from '../../src/lib/shiny.js';

export const RARITY = [
  { key: 'N', name: '普通', en: 'COMMON', color: '#cfd6e4' },
  { key: 'R', name: '稀有', en: 'RARE', color: '#7cc0ff' },
  { key: 'SR', name: '超稀有', en: 'SUPER RARE', color: '#f4c152' },
  { key: 'UR', name: '传说', en: 'ULTRA RARE', color: '#ff86d8' },
];

// 斗地主编号：N / R 各八个（3–10），SR 五个（J Q K A 2），UR 两个（小王 = 月、大王 = 日）
export const RANKS = [
  ['3', '4', '5', '6', '7', '8', '9', '10'],
  ['3', '4', '5', '6', '7', '8', '9', '10'],
  ['J', 'Q', 'K', 'A', '2'],
  ['月', '日'],
];

export const rankList = (rarity) => RANKS[rarity] || RANKS[0];

// 属性：中文名、主题色、招式名池
export const TYPES = {
  Grass: { zh: '草', color: '#58c26a', moves: ['飞叶快刀', '能量球', '日光束', '种子炸弹'] },
  Fire: { zh: '火', color: '#f26a3d', moves: ['喷射火焰', '火焰牙', '爆炸烈焰', '蓄能焰袭'] },
  Water: { zh: '水', color: '#49a6f2', moves: ['水炮', '冲浪', '水之波动', '水流喷射'] },
  Electric: { zh: '电', color: '#f2c12e', moves: ['十万伏特', '打雷', '电光一闪', '伏特替换'] },
  Psychic: { zh: '超能', color: '#b65fd8', moves: ['精神强念', '预知未来', '精神冲击', '冥想'] },
  Fighting: { zh: '格斗', color: '#c9523c', moves: ['近身战', '爆裂拳', '地狱翻滚', '健美'] },
  Dark: { zh: '恶', color: '#56608a', moves: ['暗影球', '欺诈', '暗夜偷袭', '地狱突刺'] },
  Steel: { zh: '钢', color: '#9eabbb', moves: ['加农光炮', '铁尾', '金属爪', '彗星拳'] },
  Dragon: { zh: '龙', color: '#6f62d6', moves: ['龙之波动', '逆鳞', '流星群', '龙爪'] },
  Fairy: { zh: '妖精', color: '#f08cb9', moves: ['魔法闪耀', '月亮之力', '嬉闹', '薄雾场地'] },
  Ice: { zh: '冰', color: '#7fd6e8', moves: ['冰冻光束', '暴风雪', '冰砾', '极光幕'] },
  Ghost: { zh: '幽灵', color: '#7d5fc9', moves: ['暗影球', '祸不单行', '潜灵奇袭', '鬼火'] },
  Bug: { zh: '虫', color: '#9bc53d', moves: ['虫鸣', '十字剪', '毒针', '蝶舞'] },
  Rock: { zh: '岩石', color: '#bba57c', moves: ['岩崩', '尖石攻击', '岩石封锁', '岩石打磨'] },
  Ground: { zh: '地面', color: '#d3a362', moves: ['地震', '十万马力', '泥巴射击', '流沙地狱'] },
  Flying: { zh: '飞行', color: '#8fb6ea', moves: ['空气斩', '暴风', '神鸟猛击', '顺风'] },
  Poison: { zh: '毒', color: '#a95fcb', moves: ['污泥炸弹', '毒击', '剧毒', '溶解液'] },
  Normal: { zh: '一般', color: '#d8d3c6', moves: ['破坏光线', '舍身冲撞', '撞击', '守住'] },
  Colorless: { zh: '无色', color: '#e9e6dc', moves: [] },
};

export const typeInfo = (en) => TYPES[en] || TYPES.Normal;

// 传说 / 幻之宝可梦及人气王 → 最高稀有度（609 水晶灯火灵：默认主推 UR）
const UR_NUMS = new Set([150, 151, 249, 250, 487, 494, 609, 643, 644, 700]);
const SR_EXTRA = new Set([25, 94, 282, 448, 658]);
// 额外的动画（从 .blend 里导出的飞行循环）：只有这几只有
const FLY_NUMS = new Set([249, 250]);

export function rarityOf(num, tier) {
  if (UR_NUMS.has(num)) return 3;
  if (tier === 'L') return 2;
  if (SR_EXTRA.has(num)) return 2;
  if (tier === 'M') return 1;
  return 0;
}

// 小体型神兽：只有 SR / UR（没有 N、R）
const NO_COMMON_NUMS = new Set([151, 494]);

// 这只宝可梦有哪些稀有度：大体型（tier = L）与小体型神兽只有 SR / UR
export function raritiesOf(num, tier) {
  if (tier === 'L' || NO_COMMON_NUMS.has(num)) return [2, 3];
  return [0, 1, 2, 3];
}

// 卡池总数：每只宝可梦 × 可用稀有度 × 该稀有度的编号数 + 每只宝可梦的闪光大小王（UR × 2）
export function variantTotal(cards) {
  let n = 0;
  for (const c of cards) {
    for (const r of c.rarities) {
      const k = rankList(r).length;
      n += k;
      if (r === 3) n += k; // 闪光小王 / 闪光大王
    }
  }
  return n;
}

const round10 = (v) => Math.max(10, Math.round(v / 10) * 10);

function hash01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// 默认编号：该稀有度下的第一个编号（3 / J / 月）。
// 展厅默认显示它，编号牌可切换；卡包抽到的则是各自独立的编号卡
export function defaultRank(card, rarity) {
  return rankList(rarity)[0];
}

function trim(text, max) {
  if (!text) return '';
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function buildMoves(e, types, rarity) {
  const moves = [];
  const ab = e.ability_info && e.ability_info[0];
  if (ab) {
    moves.push({ kind: 'ability', name: ab.name_zh || ab.name, text: trim(ab.desc_zh || ab.desc, 22) });
  }
  const atk = Math.max(e.stats.atk, e.stats.spa);
  const main = types[0].en;
  const pool = TYPES[main].moves;
  const pick = (list, k) => list[Math.floor(hash01(e.num * 7.3 + k) * list.length)];
  const name1 = e.num === 644 ? '交错闪电' : pick(pool, 1);
  moves.push({
    kind: 'move',
    cost: [main],
    name: name1,
    dmg: round10(atk * 0.8),
  });
  const second = (types[1] || types[0]).en;
  const pool2 = TYPES[second].moves;
  let name2 = e.num === 644 ? '雷击' : pick(pool2, 2);
  if (name2 === name1) name2 = pool2[(pool2.indexOf(name2) + 1) % pool2.length];
  if (rarity >= 1) {
    const cost = [main, second];
    if (hash01(e.num * 3.1) > 0.5) cost.push(second);
    moves.push({
      kind: 'move',
      cost,
      name: name2,
      dmg: round10(atk * 1.5 + 20),
    });
  } else if (hash01(e.num * 5.7) > 0.45) {
    moves.push({
      kind: 'move',
      cost: [main, 'Colorless'],
      name: name2,
      dmg: round10(atk * 0.5 + 10),
    });
  }
  return moves;
}

export function buildCards(dex) {
  return dex.map((e, index) => {
    const types = e.types.map((t, i) => ({ en: t, zh: e.types_zh[i] || typeInfo(t).zh }));
    const rarity = rarityOf(e.num, e.tier);
    const rarities = raritiesOf(e.num, e.tier);
    const w = e.weight_kg || 20;
    const retreat = w <= 10 ? 0 : w <= 40 ? 1 : w <= 120 ? 2 : 3;
    const weakEn = (e.weaknesses && e.weaknesses[0]) || 'Normal';
    return {
      index,
      id: e.num,
      slug: e.slug,
      name: e.name_zh || e.name_en,
      nameEn: e.name_en,
      genus: e.genus_zh || e.genus_en,
      types,
      color: mixHex(typeInfo(types[0].en).color, e.color || typeInfo(types[0].en).color, 0.25),
      color2: mixHex(typeInfo((types[1] || types[0]).en).color, e.color2 || typeInfo((types[1] || types[0]).en).color, 0.25),
      stats: e.stats,
      flavor: trim(e.desc_zh || e.desc, 46),
      hp: e.stats.hp * 2 + 40,
      moves: buildMoves(e, types, rarity),
      weakness: { en: weakEn, zh: typeInfo(weakEn).zh },
      retreat,
      generation: e.generation,
      // 体型档位（小 / 中 / 大）：斗地主实力评估要用
      tier: e.tier,
      rarity,
      rarities,
      seed: (e.num * 1.37 + 0.5) % 97,
      image: `/${e.image}`,
      model: e.model ? `/${e.model}` : null,
      fly: FLY_NUMS.has(e.num) ? `/assets/models/${String(e.num).padStart(4, '0')}.fly.json` : null,
      setNo: String(e.num).padStart(3, '0'),
    };
  });
}

// 开包：8 张，允许重复；最后一张必为 SR / UR。
// 闪光炫彩卡牌只会出现在大王 / 小王（UR）上，默认单包触发概率为 5%（可在 F12 开发者面板实时调整）
export function rollPack(cards, rand = Math.random, opts = {}) {
  const shinyRate = opts.shinyRate !== undefined ? opts.shinyRate : loadShinyConfig().cardRate;
  const pools = [0, 1, 2, 3].map((r) => {
    const list = [];
    for (const c of cards) {
      if (!c.rarities.includes(r)) continue;
      for (const rank of rankList(r)) list.push({ card: c, rarity: r, rank, shiny: false });
    }
    return list;
  });
  const pick = (r, shiny = false) => {
    const pool = pools[r].length ? pools[r] : pools[3];
    const base = pool[Math.floor(rand() * pool.length)];
    return { ...base, shiny: r === 3 && !!shiny };
  };
  const out = [];
  for (let i = 0; i < 8; i++) {
    let r;
    if (i < 5) r = rand() < 0.84 ? 0 : 1;
    else if (i < 7) r = rand() < 0.7 ? 1 : 2;
    else r = rand() < 0.76 ? 2 : 3;
    out.push(pick(r, false));
  }
  // 按设定概率（默认 5%）出现闪光炫彩大王/小王：
  // 若已抽到 UR 则直接将其升格为闪光 UR，否则将压轴第 8 张升格为随机一只宝可梦的闪光大王/小王
  const hitShiny = shinyRate >= 1 || (shinyRate > 0 && rand() < shinyRate);
  if (hitShiny) {
    const urIdx = out.findIndex((d) => d.rarity === 3);
    if (urIdx >= 0) out[urIdx] = { ...out[urIdx], shiny: true };
    else out[7] = pick(3, true);
  }
  return out;
}

// 卡包封面：8 款，对应 8 只高人气宝可梦
export const PACK_FEATURED = [6, 150, 25, 249, 487, 643, 700, 448];
