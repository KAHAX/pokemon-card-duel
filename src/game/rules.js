// 经典三人斗地主规则：牌型识别、比较、着法生成、提示与 AI 决策。
// 牌值：3..10 = 3..10，J=11，Q=12，K=13，A=14，2=15，小王=16，大王=17。
// 这一模块不依赖 DOM / Three.js，可直接在 Node 里做规则测试与对局模拟。

export const RANK_LABELS = {
  3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
  11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2', 16: '小王', 17: '大王',
};

export const SUITS = [
  { key: 'spade', symbol: '♠', color: '#1b2030' },
  { key: 'heart', symbol: '♥', color: '#c1362f' },
  { key: 'club', symbol: '♣', color: '#1b2030' },
  { key: 'diamond', symbol: '♦', color: '#c1362f' },
];

export const COMBO_NAMES = {
  single: '单牌',
  pair: '对子',
  triple: '三张',
  triple_single: '三带一',
  triple_pair: '三带一对',
  straight: '顺子',
  pair_straight: '连对',
  airplane: '飞机',
  airplane_single: '飞机带单',
  airplane_pair: '飞机带对',
  four_two_single: '四带二',
  four_two_pair: '四带两对',
  bomb: '炸弹',
  rocket: '王炸',
};

// 打牌智力（0~1）夹到合法范围；没传 / 传坏了按 0 算
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

export function createDeck() {
  const deck = [];
  let order = 0;
  for (let rank = 3; rank <= 15; rank++) {
    for (let s = 0; s < 4; s++) {
      deck.push({
        id: `${rank}-${SUITS[s].key}`,
        rank,
        suit: s,
        suitSymbol: SUITS[s].symbol,
        label: RANK_LABELS[rank],
        faceKey: ['月', '日'].includes(RANK_LABELS[rank]) ? '日' : RANK_LABELS[rank],
        order: order++,
      });
    }
  }
  deck.push({
    id: '16-small-joker', rank: 16, suit: 4, suitSymbol: '月', label: '小王', faceKey: '月', order: order++,
  });
  deck.push({
    id: '17-big-joker', rank: 17, suit: 5, suitSymbol: '日', label: '大王', faceKey: '日', order: order++,
  });
  return deck;
}

// 默认随机源：优先用密码学安全随机数（crypto.getRandomValues），环境不支持时退回 Math.random
function defaultRng() {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    return () => {
      c.getRandomValues(buf);
      return buf[0] / 4294967296;
    };
  }
  return Math.random;
}

export function shuffle(arr, rng) {
  const rand = rng || defaultRng();
  const a = arr.slice();
  // Fisher–Yates 无偏洗牌：每一张牌等概率落入任意位置
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 手牌的「连牌密度」：5 张以上顺子窗口数、最长连续点数、3 连对窗口数（均不含 2 与大小王）
export function handClump(cards) {
  const cnt = new Map();
  for (const c of cards) {
    if (c.rank >= 3 && c.rank <= 14) cnt.set(c.rank, (cnt.get(c.rank) || 0) + 1);
  }
  let windows = 0;
  let maxRun = 0;
  let run = 0;
  for (let r = 3; r <= 14; r++) {
    if (cnt.get(r)) { run++; if (run > maxRun) maxRun = run; } else run = 0;
  }
  for (let r = 3; r <= 10; r++) {
    let ok = true;
    for (let k = r; k < r + 5; k++) if (!cnt.get(k)) { ok = false; break; }
    if (ok) windows++;
  }
  let pairWins = 0;
  for (let r = 3; r <= 12; r++) {
    let ok = true;
    for (let k = r; k < r + 3; k++) if (!((cnt.get(k) || 0) >= 2)) { ok = false; break; }
    if (ok) pairWins++;
  }
  return { windows, maxRun, pairWins };
}

// 发牌：对整副牌多轮重洗，直到三家的天然顺子 / 连对密度都降到较低水平才落定。
// 三家对称筛选，不影响公平性，只避免把把都能顺手抓出一串顺子。
export function dealDeck(rng) {
  const rand = rng || defaultRng();
  let best = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 48; attempt++) {
    const deck = shuffle(createDeck(), rand);
    const hands = [deck.slice(0, 17), deck.slice(17, 34), deck.slice(34, 51)];
    const st = hands.map(handClump);
    const tw = st.reduce((a, b) => a + b.windows, 0);
    const tp = st.reduce((a, b) => a + b.pairWins, 0);
    const mr = Math.max(...st.map((s) => s.maxRun));
    const score = tw * 2 + tp + Math.max(0, mr - 5) * 2;
    if (score < bestScore) { bestScore = score; best = deck; }
    if (tw <= 3 && mr <= 7 && tp <= 2) return deck;
  }
  return best || shuffle(createDeck(), rand);
}

// 手牌展示顺序：大牌在左，小牌在右；同点数按花色固定次序
export function sortHand(cards) {
  return cards.slice().sort((a, b) => (b.rank - a.rank) || (a.suit - b.suit));
}

export function sortAsc(cards) {
  return cards.slice().sort((a, b) => (a.rank - b.rank) || (a.suit - b.suit));
}

function countsOf(cards) {
  const c = new Map();
  for (const card of cards) c.set(card.rank, (c.get(card.rank) || 0) + 1);
  return c;
}

function isConsecutive(ranks) {
  if (!ranks.length) return false;
  for (let i = 1; i < ranks.length; i++) {
    if (ranks[i] !== ranks[i - 1] + 1) return false;
  }
  return true;
}

function mk(type, main, len) {
  return { type, main, len, name: COMBO_NAMES[type] };
}

function parseAirplaneWings(counts, total, kind) {
  // kind: 'single' → 每份 1 张，总牌数 4n；'pair' → 每份 2 张，总牌数 5n
  const unit = kind === 'pair' ? 5 : 4;
  if (total % unit !== 0) return null;
  const n = total / unit;
  if (n < 2) return null;
  let best = null;
  for (let start = 3; start + n - 1 <= 14; start++) {
    let ok = true;
    for (let r = start; r < start + n; r++) {
      if ((counts.get(r) || 0) < 3) { ok = false; break; }
    }
    if (!ok) continue;
    const leftover = new Map(counts);
    for (let r = start; r < start + n; r++) leftover.set(r, leftover.get(r) - 3);
    // 翅膀不能再用飞机本身占用的点数（否则拆法会含糊不清）
    let wingsOk = true;
    for (let r = start; r < start + n; r++) {
      if (leftover.get(r) !== 0) { wingsOk = false; break; }
    }
    if (!wingsOk) continue;
    let groups = 0;
    let sum = 0;
    for (const [, c] of leftover) {
      if (!c) continue;
      sum += c;
      if (kind === 'pair') {
        if (c !== 2) { wingsOk = false; break; }
        groups++;
      } else if (c > 2) {
        // 单翅允许拆对子，但不允许把三张 / 炸弹当成单翅
        wingsOk = false; break;
      }
    }
    if (!wingsOk) continue;
    if (kind === 'pair' && groups !== n) continue;
    if (sum !== n * (kind === 'pair' ? 2 : 1)) continue;
    const main = start + n - 1;
    if (!best || main > best) best = main;
  }
  if (best == null) return null;
  return mk(kind === 'pair' ? 'airplane_pair' : 'airplane_single', best, total);
}

/**
 * 识别一组牌的牌型；不合法返回 null。
 * 返回 { type, main, len, name }，main 为比较用主点数，len 为总张数。
 */
export function parseCombo(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  const n = cards.length;
  const counts = countsOf(cards);
  const ranks = [...counts.keys()].sort((a, b) => a - b);
  const has = (r, k = 1) => (counts.get(r) || 0) >= k;

  // 王炸 / 炸弹
  if (n === 2 && has(16) && has(17)) return mk('rocket', 17, 2);
  // 一副牌里大小王各只有一张，重复出现一定是非法输入
  if ((counts.get(16) || 0) > 1 || (counts.get(17) || 0) > 1) return null;
  if (n === 4 && ranks.length === 1) return mk('bomb', ranks[0], 4);

  if (n === 1) return mk('single', ranks[0], 1);
  if (n === 2 && ranks.length === 1) return mk('pair', ranks[0], 2);
  if (n === 3 && ranks.length === 1) return mk('triple', ranks[0], 3);

  if (n === 4) {
    const t = ranks.find((r) => counts.get(r) === 3);
    if (t != null && ranks.length === 2) return mk('triple_single', t, 4);
  }
  if (n === 5) {
    const t = ranks.find((r) => counts.get(r) === 3);
    if (t != null && ranks.length === 2) {
      const other = ranks.find((r) => r !== t);
      if (counts.get(other) === 2) return mk('triple_pair', t, 5);
    }
  }

  // 顺子（至少 5 张，不含 2 与大小王）
  if (n >= 5 && ranks.length === n && ranks[ranks.length - 1] <= 14 && isConsecutive(ranks)) {
    return mk('straight', ranks[ranks.length - 1], n);
  }

  // 连对（至少 3 对，不含 2 与大小王）
  if (n >= 6 && n % 2 === 0 && ranks.length === n / 2 && ranks[ranks.length - 1] <= 14
      && ranks.every((r) => counts.get(r) === 2) && ranks.length >= 3 && isConsecutive(ranks)) {
    return mk('pair_straight', ranks[ranks.length - 1], n);
  }

  // 纯飞机（连续三张，至少 2 组）
  if (n >= 6 && n % 3 === 0 && ranks.length === n / 3 && ranks.length >= 2
      && ranks[ranks.length - 1] <= 14 && ranks.every((r) => counts.get(r) === 3) && isConsecutive(ranks)) {
    return mk('airplane', ranks[ranks.length - 1], n);
  }

  // 四带二 / 四带两对（四张本身不作为炸弹，也不能压炸弹）
  if (n === 6) {
    const q = ranks.find((r) => counts.get(r) === 4);
    if (q != null) {
      const rest = n - 4;
      if (rest === 2) return mk('four_two_single', q, 6);
    }
  }
  if (n === 8) {
    for (const q of ranks) {
      if (counts.get(q) !== 4) continue;
      let pairs = 0;
      let ok = true;
      for (const r of ranks) {
        if (r === q) continue;
        if (counts.get(r) === 2) pairs++;
        else { ok = false; break; }
      }
      if (ok && pairs === 2) return mk('four_two_pair', q, 8);
    }
  }

  // 飞机带单翅 / 带对翅
  const airSingle = parseAirplaneWings(counts, n, 'single');
  if (airSingle) return airSingle;
  const airPair = parseAirplaneWings(counts, n, 'pair');
  if (airPair) return airPair;

  return null;
}

/**
 * 判断 move 能否压过 prev。
 * move / prev 既可以是牌数组，也可以是 parseCombo 的结果；mustBeat=false 表示首出。
 */
export function canBeat(move, prev = null) {
  const a = Array.isArray(move) ? parseCombo(move) : move;
  if (!a) return false;
  const b = Array.isArray(prev) ? parseCombo(prev) : prev;
  if (!b) return !!a;
  if (a.type === 'rocket') return b.type !== 'rocket';
  if (b.type === 'rocket') return false;
  if (a.type === 'bomb' && b.type === 'bomb') return a.main > b.main;
  if (a.type === 'bomb') return true;
  if (b.type === 'bomb') return false;
  return a.type === b.type && a.len === b.len && a.main > b.main;
}

function groupHand(hand) {
  const g = new Map();
  for (const c of sortAsc(hand)) {
    if (!g.has(c.rank)) g.set(c.rank, []);
    g.get(c.rank).push(c);
  }
  return g;
}

// 从手牌里取指定点数、指定数量的牌；同一 rank 重复出现时自动合并数量
function take(hand, spec) {
  const g = groupHand(hand);
  const merged = new Map();
  for (const [rank, k] of spec) merged.set(rank, (merged.get(rank) || 0) + k);
  const out = [];
  for (const [rank, k] of merged) {
    const arr = g.get(rank);
    if (!arr || arr.length < k) return null;
    for (let i = 0; i < k; i++) out.push(arr[i]);
  }
  return out;
}

// 选择飞机翅膀：单翅凑 need 张（同一点数最多拆 2 张），对翅凑 need 对。
// 优先用落单的小牌，其次拆对子，尽量不拆三张与炸弹。
function pickWings(g, seqSet, need, kind) {
  const slots = [];
  for (const [rank, arr] of g) {
    if (seqSet.has(rank)) continue;
    const len = arr.length;
    if (kind === 'pair') {
      if (len < 2) continue;
      const cost = len === 2 ? 0 : len === 3 ? 4 : 9;
      slots.push({ rank, arr, take: 2, cost: cost + rank * 0.06 });
    } else {
      // 第一张：单张最便宜；拆对子 / 三张 / 炸弹依次变贵
      const c1 = len === 1 ? 0 : len === 2 ? 1.8 : len === 3 ? 4.2 : 9;
      slots.push({ rank, arr, take: 1, cost: c1 + rank * 0.06 });
      // 第二张：从同一组牌里再抽一张
      if (len >= 2) {
        const c2 = len === 2 ? 1.6 : len === 3 ? 3.8 : 8.5;
        slots.push({ rank, arr, take: 2, cost: c2 + rank * 0.06 });
      }
    }
  }
  slots.sort((a, b) => a.cost - b.cost || a.rank - b.rank);
  const target = kind === 'pair' ? need * 2 : need;
  const used = new Map();
  let got = 0;
  for (const s of slots) {
    const already = used.get(s.rank) || 0;
    if (s.take <= already) continue;
    const add = s.take - already;
    if (got + add > target) continue;
    used.set(s.rank, s.take);
    got += add;
    if (got === target) break;
  }
  if (got !== target) return null;
  const cards = [];
  for (const [rank, takeN] of used) {
    const arr = g.get(rank);
    for (let i = 0; i < takeN; i++) cards.push(arr[i]);
  }
  return cards;
}

/**
 * 枚举手牌中所有有意义的合法着法（可能包含少量重复的等价牌，调用方按点数签名自行去重）。
 * 返回牌数组的数组；保证每个都通过 parseCombo 校验。
 */
export function generateMoves(hand) {
  const out = [];
  const seen = new Set();
  const add = (cards) => {
    if (!cards || !cards.length) return;
    if (!parseCombo(cards)) return;
    const key = cards.map((c) => c.rank).sort((a, b) => a - b).join(',');
    const key2 = cards.map((c) => c.id).sort().join(',');
    // 同点数但不同花色的牌在规则上等价；AI 只需保留一个代表
    if (seen.has(key)) return;
    seen.add(key);
    out.push(sortAsc(cards));
  };

  const g = groupHand(hand);
  const ranks = [...g.keys()].sort((a, b) => a - b);

  // 单张 / 对子 / 三张 / 炸弹 / 王炸
  for (const r of ranks) {
    add(take(hand, [[r, 1]]));
    if (g.get(r).length >= 2) add(take(hand, [[r, 2]]));
    if (g.get(r).length >= 3) add(take(hand, [[r, 3]]));
    if (g.get(r).length >= 4) add(take(hand, [[r, 4]]));
  }
  if (g.has(16) && g.has(17)) add(take(hand, [[16, 1], [17, 1]]));

  // 三带一 / 三带一对
  for (const t of ranks) {
    if (g.get(t).length < 3) continue;
    for (const k of ranks) {
      if (k === t) continue;
      add(take(hand, [[t, 3], [k, 1]]));
      if (g.get(k).length >= 2) add(take(hand, [[t, 3], [k, 2]]));
    }
    // 四带二（单）/ 四带两对（放在炸弹后，允许四张当作四带二的腿）
    if (g.get(t).length >= 4) {
      const singles = [];
      for (const k of ranks) {
        if (k === t) continue;
        const arr = g.get(k);
        for (let i = 0; i < Math.min(2, arr.length); i++) singles.push(arr[i]);
      }
      singles.sort((a, b) => a.rank - b.rank);
      if (singles.length >= 2) {
        add(take(hand, [[t, 4], [singles[0].rank, 1], [singles[1].rank, 1]]));
      }
      const pairs = ranks.filter((k) => k !== t && g.get(k).length >= 2);
      if (pairs.length >= 2) {
        pairs.sort((a, b) => a - b);
        add(take(hand, [[t, 4], [pairs[0], 2], [pairs[1], 2]]));
      }
    }
  }

  // 顺子
  for (let start = 3; start <= 10; start++) {
    let ok = true;
    for (let len = 1; len <= 14 - start + 1; len++) {
      const r = start + len - 1;
      if (!g.has(r)) { ok = false; break; }
      if (len >= 5) {
        const spec = [];
        for (let x = start; x <= r; x++) spec.push([x, 1]);
        add(take(hand, spec));
      }
    }
    if (!ok) continue;
  }

  // 连对
  for (let start = 3; start <= 12; start++) {
    for (let count = 1; count <= 14 - start + 1; count++) {
      const r = start + count - 1;
      if (!g.has(r) || g.get(r).length < 2) break;
      if (count >= 3) {
        const spec = [];
        for (let x = start; x <= r; x++) spec.push([x, 2]);
        add(take(hand, spec));
      }
    }
  }

  // 飞机（纯三张 / 带单翅 / 带对翅）
  for (let start = 3; start <= 14; start++) {
    const seq = [];
    for (let r = start; r <= 14; r++) {
      if (!g.has(r) || g.get(r).length < 3) break;
      seq.push(r);
      const n = seq.length;
      if (n < 2) continue;
      const triples = [];
      for (const x of seq) triples.push([x, 3]);
      add(take(hand, triples));
      const seqSet = new Set(seq);
      // 带单翅：需要 n 张单牌
      const w1 = pickWings(g, seqSet, n, 'single');
      if (w1) {
        const spec = triples.map(([r, k]) => [r, k]);
        const used = new Map();
        for (const c of w1) used.set(c.rank, (used.get(c.rank) || 0) + 1);
        for (const [r, k] of used) spec.push([r, k]);
        add(take(hand, spec));
      }
      // 带对翅：需要 n 对
      const w2 = pickWings(g, seqSet, n, 'pair');
      if (w2) {
        const spec = triples.map(([r, k]) => [r, k]);
        const used = new Map();
        for (const c of w2) used.set(c.rank, (used.get(c.rank) || 0) + 1);
        for (const [r, k] of used) spec.push([r, k]);
        add(take(hand, spec));
      }
    }
  }

  return out;
}

function moveCost(combo, cards) {
  let cost = combo.main * 10 + cards.length * 0.2;
  if (combo.type === 'bomb') cost += 900;
  if (combo.type === 'rocket') cost += 1600;
  // 尽量少用 2 与王当翅膀 / 腿
  if (combo.type.startsWith('airplane') || combo.type.startsWith('four_')) {
    for (const c of cards) {
      if (c.rank >= 15) cost += 18;
      if (c.rank >= 16) cost += 24;
    }
  }
  return cost;
}

/** 所有能压过 prev 的合法着法，按“代价”从低到高排序（提示 / AI 跟牌用）。 */
export function findBeatingMoves(hand, prev) {
  const p = Array.isArray(prev) ? parseCombo(prev) : prev;
  const all = generateMoves(hand);
  const res = [];
  for (const cards of all) {
    const combo = parseCombo(cards);
    if (!canBeat(combo, p)) continue;
    res.push({ cards, combo, cost: moveCost(combo, cards) });
  }
  res.sort((a, b) => a.cost - b.cost || b.cards.length - a.cards.length);
  return res;
}

/** 评估剩余手牌的出牌手数与结构质量（用于拆牌规划、控制权判断与残局必胜识别）。 */
function analyzeHand(hand, ctx = {}) {
  const n = hand.length;
  if (n === 0) return { turns: 0, controls: 0, bombs: 0, deadLow: 0, score: 1000 };
  const cnt = new Int8Array(18);
  for (const c of hand) cnt[c.rank]++;

  // 结合已出牌（记牌）判断当前场外是否还有更大的单张 / 对子
  const played = ctx.playedRanks;
  const skill = ctx.skill === undefined ? 1 : clamp01(ctx.skill);
  const useCounting = !!played && skill >= 0.55;
  const unseenCount = (r) => {
    const total = r >= 16 ? 1 : 4;
    const out = useCounting ? (played[r] || 0) : 0;
    return Math.max(0, total - out - cnt[r]);
  };
  let topUnseenSingle = 0;
  let topUnseenPair = 0;
  for (let r = 17; r >= 3; r--) {
    const u = unseenCount(r);
    if (!topUnseenSingle && u >= 1) topUnseenSingle = r;
    if (!topUnseenPair && r <= 15 && u >= 2) topUnseenPair = r;
  }

  let bombs = 0;
  let controls = 0;
  let turns = 0;
  let value = 0;

  // 1) 王炸
  const hasRocket = cnt[16] === 1 && cnt[17] === 1;
  if (hasRocket) {
    bombs++;
    controls += 2;
    value += 14;
    cnt[16] = 0;
    cnt[17] = 0;
  }

  // 2) 炸弹
  for (let r = 3; r <= 15; r++) {
    if (cnt[r] === 4) {
      bombs++;
      controls += 1.5;
      value += 10.5 + (r - 3) * 0.25;
      cnt[r] = 0;
    }
  }

  // 3) 贪心提取最长顺子（3..A，尽量不拆三张）
  while (true) {
    let bestStart = -1, bestLen = 0;
    let runStart = 3, runLen = 0;
    for (let r = 3; r <= 15; r++) {
      if (r <= 14 && cnt[r] >= 1) {
        if (runLen === 0) runStart = r;
        runLen++;
        if (runLen >= 5 && runLen > bestLen) {
          bestStart = runStart;
          bestLen = runLen;
        }
      } else {
        runLen = 0;
      }
    }
    if (bestLen < 5) break;
    // 只有当顺子能显著减少手数时才提取
    let singlesSaved = 0;
    for (let r = bestStart; r < bestStart + bestLen; r++) {
      if (cnt[r] === 1) singlesSaved++;
    }
    if (singlesSaved < 3 && bestLen < 6) break;
    for (let r = bestStart; r < bestStart + bestLen; r++) cnt[r]--;
    turns++;
    value += 1.5 + bestLen * 0.45 + (bestStart + bestLen - 1) * 0.08;
  }

  // 4) 提取连对（3 对及以上）
  while (true) {
    let bestStart = -1, bestLen = 0;
    let runStart = 3, runLen = 0;
    for (let r = 3; r <= 15; r++) {
      if (r <= 14 && cnt[r] >= 2) {
        if (runLen === 0) runStart = r;
        runLen++;
        if (runLen >= 3 && runLen > bestLen) {
          bestStart = runStart;
          bestLen = runLen;
        }
      } else {
        runLen = 0;
      }
    }
    if (bestLen < 3) break;
    for (let r = bestStart; r < bestStart + bestLen; r++) cnt[r] -= 2;
    turns++;
    value += 1.6 + bestLen * 0.7;
  }

  // 5) 统计三张、对子、单张（三张可带掉小单/小对，减少总手数）
  const triples = [];
  const pairs = [];
  const singles = [];
  for (let r = 3; r <= 17; r++) {
    if (cnt[r] === 3) triples.push(r);
    else if (cnt[r] === 2) pairs.push(r);
    else if (cnt[r] === 1) singles.push(r);
  }

  // 连续三张可组成飞机，合并手数
  let tripleTurns = 0;
  for (let i = 0; i < triples.length; i++) {
    tripleTurns++;
    if (triples[i] <= 13) {
      while (i + 1 < triples.length && triples[i + 1] === triples[i] + 1 && triples[i + 1] <= 14) i++;
    }
  }
  turns += tripleTurns;

  // 三张能吸收的翅膀数（优先吸收小单张，其次小对子）
  let wings = triples.length;
  let deadLow = 0;
  let remSingles = 0;
  for (const r of singles) {
    const isTop = r > topUnseenSingle;
    if (isTop) {
      controls += 1.1;
      value += 4.2;
    } else if (r === 17) {
      controls += 1.1;
      value += 4.5;
    } else if (r === 16) {
      controls += 0.85;
      value += 3.1;
    } else if (r === 15) {
      controls += 0.65;
      value += 2.2;
    } else if (r === 14) {
      controls += 0.25;
      value += 0.9;
    } else if (r <= 10) {
      deadLow++;
    }
    if (wings > 0 && r <= 12) {
      wings--;
      if (r <= 10) deadLow = Math.max(0, deadLow - 1);
    } else {
      remSingles++;
    }
  }
  let remPairs = 0;
  for (const r of pairs) {
    const isTopPair = r > topUnseenPair;
    if (isTopPair) {
      controls += 1.0;
      value += 3.6;
    } else if (r === 15) {
      controls += 0.85;
      value += 3.2;
    } else if (r === 14) {
      controls += 0.4;
      value += 1.5;
    } else if (r === 13) {
      value += 0.7;
    }
    if (wings > 0 && r <= 11) {
      wings--;
    } else {
      remPairs++;
    }
  }
  turns += remSingles + remPairs;

  // 综合手牌分：手数越少、控制权越多、炸弹越完整、零散小单越少，分数越高
  const score = value + controls * 1.8 - turns * 4.8 - deadLow * 1.1;
  return { turns, controls, bombs, deadLow, score, topUnseenSingle, topUnseenPair };
}

/** 某手牌在当前记牌状态下是否几乎不可被普通牌压过（用于残局绝杀与牌权判断）。 */
function isAbsoluteControl(combo, info) {
  if (!combo) return false;
  if (combo.type === 'rocket' || combo.type === 'bomb') return true;
  if (combo.type === 'single') return combo.main > (info.topUnseenSingle || 16);
  if (combo.type === 'pair') return combo.main > (info.topUnseenPair || 14);
  if (combo.type === 'triple' || combo.type === 'triple_single' || combo.type === 'triple_pair') {
    return combo.main === 15;
  }
  return false;
}

/** 从手牌里移除指定 cards，返回剩余手牌数组。 */
function removeCards(hand, cards) {
  const out = new Set(cards.map((c) => c.id));
  return hand.filter((c) => !out.has(c.id));
}

/** 手牌强度评估：用于叫地主 / 抢地主 AI（兼顾大牌控制与整体手数结构）。 */
export function evaluateHand(hand) {
  const counts = countsOf(hand);
  let score = 0;
  if (counts.get(17)) score += 4.6;
  if (counts.get(16)) score += 3.4;
  if (counts.get(16) && counts.get(17)) score += 3.0;
  score += (counts.get(15) || 0) * 2.2;
  score += (counts.get(14) || 0) * 1.1;
  score += (counts.get(13) || 0) * 0.48;
  score += (counts.get(12) || 0) * 0.25;
  for (const [, c] of counts) {
    if (c === 4) score += 4.5;
    else if (c === 3) score += 0.7;
  }
  // 顺子潜力
  let run = 0;
  for (let r = 3; r <= 14; r++) {
    if (counts.get(r)) { run++; if (run >= 5) score += 0.4; } else run = 0;
  }
  // 牌型规整度：有高牌控制时，手数越少越适合叫/抢地主；无大牌的纯小顺子不应虚高
  if (hand.length >= 10) {
    const an = analyzeHand(hand);
    const hasHigh = (counts.get(17) || 0) + (counts.get(16) || 0) + (counts.get(15) || 0) >= 2 || an.bombs > 0;
    if (hasHigh) score += Math.max(-1.6, Math.min(1.4, (7.5 - an.turns) * 0.3));
    else if (an.turns > 8) score -= Math.min(1.5, (an.turns - 8) * 0.35);
  }
  return score;
}

export function aiBid(hand, { robbed = false, rng = Math.random, skill = 1 } = {}) {
  const sk = clamp01(skill);
  const s = evaluateHand(hand);
  // 星级越高判断越准：5★ 几乎不乱叫/漏叫，1★ 仍有适度波动
  const amp = 0.65 + (1 - sk) * 2.45;
  const noise = (rng() - 0.5) * 2 * amp;
  const threshold = robbed ? 7.4 : 5.2;
  return s + noise >= threshold;
}

/** 首出时基于拆牌后残局质量 + 攻防态势选出最优着法。 */
function chooseLead(hand, ctx) {
  const all = generateMoves(hand);
  // 1) 能一手走完直接走（所有星级都懂收尾）
  for (const cards of all) {
    if (cards.length === hand.length) return cards;
  }

  const skill = ctx.skill === undefined ? 1 : clamp01(ctx.skill);
  const counts = ctx.counts || [];
  const next = (ctx.player + 1) % 3;
  const nextCount = counts[next] ?? 99;
  const isFarmer = ctx.landlord !== ctx.player;
  const nextIsEnemy = isFarmer ? next === ctx.landlord : true;
  const enemies = [0, 1, 2].filter((p) => p !== ctx.player && (isFarmer ? p === ctx.landlord : true));
  const teammate = isFarmer ? [0, 1, 2].find((p) => p !== ctx.player && p !== ctx.landlord) : -1;
  const minEnemy = Math.min(...enemies.map((p) => counts[p] ?? 99));
  const mateCount = teammate >= 0 ? (counts[teammate] ?? 99) : 99;

  const baseInfo = analyzeHand(hand, ctx);
  const cands = [];

  for (const cards of all) {
    const combo = parseCombo(cards);
    if (!combo) continue;
    const isBomb = combo.type === 'bomb' || combo.type === 'rocket';
    // 除非能 2 手绝杀或对手极其危险，否则首出不乱扔炸弹
    const rem = removeCards(hand, cards);
    const remInfo = analyzeHand(rem, ctx);
    const remIsOneShot = rem.length > 0 && !!parseCombo(rem);

    // 2) 高星级残局必胜检测：先出绝对控制牌（大王/顶2/炸弹）拿到牌权，下把直接一手走完！
    if (skill >= 0.55 && remIsOneShot && isAbsoluteControl(combo, baseInfo)) {
      return cards;
    }

    if (isBomb && remInfo.turns > 1 && minEnemy > 2) continue;

    // 核心分：残局结构质量提升（天然避免拆顺子 / 拆三张 / 拆炸弹 / 拆对子）
    let score = (remInfo.score - baseInfo.score) * (0.55 + skill * 0.75);
    // 鼓励先走掉多张牌型和低点数牌型，保留高牌控制权
    score += cards.length * 1.45 - combo.main * 0.36;

    if (combo.type === 'straight' || combo.type === 'pair_straight') score += 2.8;
    else if (combo.type === 'airplane' || combo.type === 'airplane_single' || combo.type === 'airplane_pair') score += 3.4;
    else if (combo.type === 'triple_single' || combo.type === 'triple_pair') score += 1.6;
    else if (combo.type === 'triple') score += 0.4;
    else if (combo.type === 'four_two_single' || combo.type === 'four_two_pair') score -= 4.2;
    else if (combo.type === 'bomb') score -= 11;
    else if (combo.type === 'rocket') score -= 15;

    // 首出尽量保留大牌（2、大小王）当回手权，除非自己快走完
    if (remInfo.turns > 2) {
      if (combo.type === 'single' && combo.main >= 15) score -= (combo.main - 13) * 2.8;
      if (combo.type === 'pair' && combo.main >= 15) score -= 4.0;
    }

    // 2 手收尾加分
    if (remIsOneShot) {
      score += isAbsoluteControl(combo, baseInfo) ? 45 : 8;
    }

    // 队友报单（1 张）：主动送最小单张放队友走！
    if (mateCount === 1 && skill >= 0.35) {
      if (combo.type === 'single' && combo.main <= 13) score += (18 - combo.main) * (1.2 + skill);
      else if (combo.type !== 'single') score -= 10;
    }
    // 队友剩 2 张（3★ 及以上）：有小对子优先送对子
    if (mateCount === 2 && skill >= 0.55) {
      if (combo.type === 'pair' && combo.main <= 11) score += (14 - combo.main) * 1.1;
    }

    // 对手报单（1 张）：坚决避免送小单张；有非单张优先出非单张，否则从大到小顶单
    if (minEnemy === 1) {
      if (combo.type === 'single') {
        score -= 36 * (0.6 + skill * 0.6);
        score += combo.main * (1.4 + skill);
      } else {
        score += 12;
      }
    } else if (minEnemy === 2 && skill >= 0.4) {
      if (combo.type === 'pair' && combo.main <= 12) score -= 9;
      else if (combo.type !== 'pair') score += 4;
    }

    // 上家农民顶地主（4★~5★）：下家是地主且地主牌不多时，避免送 3~8 这种过桥小单
    if (isFarmer && nextIsEnemy && skill >= 0.75 && nextCount <= 6) {
      if (combo.type === 'single' && combo.main <= 9) score -= 5.5;
      if (combo.type === 'single' && combo.main >= 11 && combo.main <= 14) score += 2.8;
    }

    // 星级越低，选牌噪声越大；5★ 零随机扰动，走最优解
    const jitter = (1 - skill) * 5.2;
    cands.push({ cards, combo, score: score + (jitter > 0 ? (ctx.rng() - 0.5) * 2 * jitter : 0) });
  }

  if (!cands.length) return [sortAsc(hand)[0]];
  cands.sort((a, b) => b.score - a.score);
  return cands[0].cards;
}

/**
 * 轻度失误（仅低星级 1★~2★ 偶发）：仍然会一手收尾，但首出/跟牌可能挑次优解，
 * 不会再像以前那样随机乱扔或拒绝赢牌。
 */
function mildMistake(hand, prev, ctx) {
  const rng = ctx.rng;
  if (!prev || !prev.combo) {
    const all = generateMoves(hand);
    const fin = all.find((c) => c.length === hand.length);
    if (fin) return fin;
    const plain = all.filter((cards) => {
      const t = parseCombo(cards).type;
      return t !== 'bomb' && t !== 'rocket';
    });
    const list = plain.length ? plain : all;
    // 在较短/较小的候选里挑一个，而不是完全瞎出
    list.sort((a, b) => (parseCombo(a).main - parseCombo(b).main));
    const pool = list.slice(0, Math.max(1, Math.ceil(list.length * 0.45)));
    return pool[Math.floor(rng() * pool.length) % pool.length];
  }
  const beats = findBeatingMoves(hand, prev.combo);
  if (!beats.length) return null;
  const fin = beats.find((m) => m.cards.length === hand.length);
  if (fin) return fin.cards;
  if (rng() < 0.24) return null;
  const plain = beats.filter((m) => m.combo.type !== 'bomb' && m.combo.type !== 'rocket');
  const list = plain.length ? plain : beats;
  const top = list.slice(0, Math.min(3, list.length));
  return top[Math.floor(rng() * top.length) % top.length].cards;
}

/**
 * AI 出牌决策（按实力星级 1★~5★ 阶梯式强化）。
 * prev: { player, cards, combo } 或 null（表示自己首出）
 * ctx: { player, landlord, counts:[n,n,n], handSize, rng, skill, playedRanks }
 * 返回要出的牌数组；返回 null 表示“不出”。
 */
export function chooseAIMove(hand, prev, ctx) {
  const rng = ctx.rng || Math.random;
  const skill = ctx.skill === undefined ? 1 : clamp01(ctx.skill);
  const context = { ...ctx, rng, skill };

  // 仅 1★~2★ 有少量失误率（1★ ~22%，2★ ~10%），3★~5★ 不走随机失误，全靠实力与策略深度拉差距
  if (skill < 0.55 && rng() < (0.55 - skill) * 0.62) {
    return mildMistake(hand, prev, context);
  }
  if (!prev || !prev.combo) return chooseLead(hand, context);

  const prevCombo = prev.combo;
  const isFarmer = ctx.landlord !== ctx.player;
  const lastIsFarmer = ctx.landlord !== prev.player;
  const lastIsTeammate = isFarmer && lastIsFarmer && prev.player !== ctx.player;

  const beats = findBeatingMoves(hand, prevCombo);
  if (!beats.length) return null;

  // 1) 能一手出完一定出
  const finisher = beats.find((m) => m.cards.length === hand.length);
  if (finisher) return finisher.cards;

  const counts = ctx.counts || [];
  const lastCount = counts[prev.player] ?? 99;
  const next = (ctx.player + 1) % 3;
  const nextCount = counts[next] ?? 99;
  const nextIsEnemy = isFarmer ? next === ctx.landlord : true;
  const enemies = [0, 1, 2].filter((p) => p !== ctx.player && (isFarmer ? p === ctx.landlord : true));
  const minEnemy = Math.min(...enemies.map((p) => counts[p] ?? 99));

  const baseInfo = analyzeHand(hand, context);
  const nonBomb = beats.filter((m) => m.combo.type !== 'bomb' && m.combo.type !== 'rocket');
  const bombs = beats.filter((m) => m.combo.type === 'bomb' || m.combo.type === 'rocket');

  // 2) 队友出的牌：智能配合（不瞎压，也不死板）
  if (lastIsTeammate) {
    if (lastCount <= 2) return null;
    if (prevCombo.type === 'bomb' || prevCombo.type === 'rocket') return null;
    if (prevCombo.main >= 13 && prevCombo.type !== 'straight') return null;
    // 自己能 2 手必胜（压过队友后只剩 1 手）→ 接手收割
    if (skill >= 0.6 && nonBomb.length) {
      for (const m of nonBomb) {
        const rem = removeCards(hand, m.cards);
        if (rem.length > 0 && parseCombo(rem)) return m.cards;
      }
    }
    // 上家农民顶地主：如果下家是地主且地主牌少，队友出了很小的单张（<= 9），高星农民会用中等大牌（J/Q/K/A）顺手顶住
    if (skill >= 0.75 && nextIsEnemy && nextCount <= 5 && prevCombo.type === 'single' && prevCombo.main <= 9) {
      const blockers = nonBomb.filter((m) => m.combo.type === 'single' && m.combo.main >= 11 && m.combo.main <= 14);
      if (blockers.length) {
        blockers.sort((a, b) => {
          const sa = analyzeHand(removeCards(hand, a.cards), context).score;
          const sb = analyzeHand(removeCards(hand, b.cards), context).score;
          return sb - sa;
        });
        const best = blockers[0];
        if (analyzeHand(removeCards(hand, best.cards), context).score >= baseInfo.score - 2.5) {
          return best.cards;
        }
      }
    }
    return null;
  }

  // 3) 评估所有普通跟牌着法：综合残局结构变化 + 控牌代价 + 顶牌紧迫度
  const urgent = lastCount <= 2 || minEnemy <= 2;
  const semiUrgent = lastCount <= 4 || minEnemy <= 4;
  let bestNormal = null;

  for (const m of nonBomb) {
    const rem = removeCards(hand, m.cards);
    const remInfo = analyzeHand(rem, context);
    const remIsOneShot = rem.length > 0 && !!parseCombo(rem);
    const delta = remInfo.score - baseInfo.score;

    let score = delta * (0.6 + skill * 0.75);
    // 压过之后直接剩 1 手：极高优先！
    if (remIsOneShot) score += 26;
    // 拆炸弹 / 拆王炸惩罚（非危急情况绝不拆）
    const bombsLost = baseInfo.bombs - remInfo.bombs;
    if (bombsLost > 0) score -= urgent ? 8 : 22;

    // 保留大牌（2 / 王）的代价：前期对手牌多时不轻易交王/2
    if (!urgent && remInfo.turns > 2) {
      if (m.combo.type === 'single' && m.combo.main === 17) score -= 7.5;
      else if (m.combo.type === 'single' && m.combo.main === 16) score -= 5.8;
      else if (m.combo.type === 'single' && m.combo.main === 15) score -= 3.2;
      else if (m.combo.type === 'pair' && m.combo.main === 15) score -= 5.5;
    }

    // 尽量用较小的牌压过，节省大牌；但若下家是对手且报单，单张要从大到小顶住！
    if (nextIsEnemy && nextCount === 1 && prevCombo.type === 'single' && m.combo.type === 'single') {
      score += m.combo.main * 2.4;
    } else if (lastCount === 1 && prevCombo.type === 'single' && m.combo.type === 'single') {
      score += m.combo.main * 1.4;
    } else {
      score -= m.combo.main * 0.38;
    }

    // 顺子 / 连对 / 飞机 / 三带顺手跟出去可以大幅减手数
    if (m.cards.length >= 4) score += 2.5;

    const jitter = (1 - skill) * 3.5;
    const total = score + (jitter > 0 ? (rng() - 0.5) * 2 * jitter : 0);
    if (!bestNormal || total > bestNormal.score) {
      bestNormal = { ...m, score: total, remInfo, remIsOneShot, bombsLost };
    }
  }

  // 4) 炸弹 / 王炸决策（克制但果断）
  let bestBomb = null;
  if (bombs.length) {
    for (const b of bombs) {
      const rem = removeCards(hand, b.cards);
      const remInfo = analyzeHand(rem, context);
      const remIsOneShot = rem.length > 0 && !!parseCombo(rem);
      const canFinishSoon = remIsOneShot || (remInfo.turns <= 2 && remInfo.controls >= 1);
      const mustStop = lastCount <= 2
        || (lastCount <= 4 && (prevCombo.cards?.length >= 4 || prevCombo.main >= 14 || prevCombo.type === 'bomb'))
        || (ctx.landlord === ctx.player && lastCount <= 3);
      if (canFinishSoon || mustStop) {
        const bScore = (remIsOneShot ? 80 : 0) + (mustStop ? 30 : 0) - b.cost;
        if (!bestBomb || bScore > bestBomb.score) bestBomb = { ...b, score: bScore, remIsOneShot };
      }
    }
  }

  // 如果炸弹能保证下一手直接走完，直接炸！
  if (bestBomb && bestBomb.remIsOneShot && (!bestNormal || !bestNormal.remIsOneShot)) {
    return bestBomb.cards;
  }

  if (bestNormal) {
    // 战略性过牌（仅 3★ 及以上会算：前期对手牌还很多，如果强压会严重破坏牌型或白交大王/炸弹，就选择忍一手）
    if (skill >= 0.55 && !urgent && !bestNormal.remIsOneShot) {
      const passThreshold = semiUrgent ? -11.5 : -6.2;
      if (bestNormal.score < passThreshold) {
        return bestBomb ? bestBomb.cards : null;
      }
    }
    return bestNormal.cards;
  }

  // 没有普通牌能压过：只有符合炸弹条件才炸，否则过牌
  if (bestBomb) return bestBomb.cards;
  return null;
}

/**
 * 提示：返回一个能压过 prev 的着法；prev 为空时返回一个“首出建议”。
 * 用 hintIndex 轮换候选，供玩家连续点击“提示”。
 */
export function hintMove(hand, prev, hintIndex = 0, rng = Math.random) {
  if (!prev || !prev.combo) {
    const all = generateMoves(hand);
    all.sort((a, b) => (a.length - b.length) || (parseCombo(a).main - parseCombo(b).main));
    // 首出提示：优先单张 / 对子这种最简单的，从小到大轮换
    const simple = all.filter((c) => {
      const t = parseCombo(c).type;
      return t === 'single' || t === 'pair' || t === 'triple';
    });
    const list = simple.length ? simple : all;
    return list[((hintIndex % list.length) + list.length) % list.length];
  }
  const beats = findBeatingMoves(hand, prev.combo);
  if (!beats.length) return null;
  // 去掉炸弹优先提示普通牌；没有普通牌时才提示炸弹
  const normal = beats.filter((m) => m.combo.type !== 'bomb' && m.combo.type !== 'rocket');
  const list = normal.length ? normal : beats;
  return list[((hintIndex % list.length) + list.length) % list.length].cards;
}

/** 对子局里的春天 / 反春天判定：用每位玩家实际出牌次数与张数。 */
export function springMultiplier({ landlord, landlordWon, playCounts, playedCards }) {
  if (landlordWon) {
    const farmers = [0, 1, 2].filter((p) => p !== landlord);
    return farmers.every((p) => (playCounts[p] || 0) === 0) ? 2 : 1;
  }
  return (playCounts[landlord] || 0) <= 1 ? 2 : 1;
}
