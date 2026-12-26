import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeck, shuffle, sortHand, parseCombo, canBeat, generateMoves, findBeatingMoves,
  chooseAIMove, aiBid, hintMove, evaluateHand,
} from '../src/game/rules.js';

// 快捷构造：cards('3 3 3 4 4') / 支持 10 J Q K A 2 w W
const RANK = {
  3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 11, Q: 12, K: 13, A: 14, 2: 15,
  w: 16, W: 17,
};
let seq = 0;
function cards(str) {
  const tokens = str.trim().split(/\s+/);
  const out = [];
  const seen = new Map();
  for (const t of tokens) {
    const rank = RANK[t];
    assert.ok(rank, `unknown card token ${t}`);
    const n = seen.get(rank) || 0;
    seen.set(rank, n + 1);
    out.push({
      id: `t-${rank}-${n}-${seq++}`,
      rank,
      suit: Math.min(n, 3),
      label: t,
      faceKey: rank === 16 ? '月' : rank === 17 ? '日' : t,
    });
  }
  return out;
}

function typeOf(str) {
  const c = parseCombo(cards(str));
  return c ? c.type : null;
}

test('牌型识别：基础牌型', () => {
  assert.equal(typeOf('3'), 'single');
  assert.equal(typeOf('10 10'), 'pair');
  assert.equal(typeOf('K K K'), 'triple');
  assert.equal(typeOf('3 3 3 4'), 'triple_single');
  assert.equal(typeOf('3 3 3 4 4'), 'triple_pair');
  assert.equal(typeOf('7 7 7 7'), 'bomb');
  assert.equal(typeOf('w W'), 'rocket');
  assert.equal(typeOf('3 3 3 3 3'), null);
  assert.equal(typeOf('3 4'), null);
  assert.equal(typeOf('w w'), null);
  assert.equal(typeOf('2 2 2 2'), 'bomb');
});

test('牌型识别：顺子 / 连对 / 飞机', () => {
  assert.equal(typeOf('3 4 5 6 7'), 'straight');
  assert.equal(typeOf('10 J Q K A'), 'straight');
  assert.equal(typeOf('J Q K A 2'), null, '顺子不能含 2');
  assert.equal(typeOf('3 4 5 6'), null);
  assert.equal(typeOf('3 4 5 6 8'), null);
  assert.equal(typeOf('3 3 4 4 5 5'), 'pair_straight');
  assert.equal(typeOf('K K A A 2 2'), null, '连对不能含 2');
  assert.equal(typeOf('3 3 4 4'), null);
  assert.equal(typeOf('3 3 3 4 4 4'), 'airplane');
  assert.equal(typeOf('3 3 3 4 4 4 5 5 5'), 'airplane');
  assert.equal(typeOf('K K K A A A'), 'airplane', 'K-A 是合法飞机');
  assert.equal(typeOf('A A A 2 2 2'), null, '飞机不能含 2');
  assert.equal(typeOf('3 3 3 4 4 4 5 6'), 'airplane_single');
  assert.equal(typeOf('3 3 3 4 4 4 5 5'), 'airplane_single', '单翅允许拆对子');
  assert.equal(typeOf('3 3 3 4 4 4 5 5 6 6'), 'airplane_pair');
  assert.equal(typeOf('3 3 3 4 4 4 5 5 6 7'), null);
  assert.equal(typeOf('3 3 3 4 4 4 5 5 5 5'), null, '四张不能当作单翅');
  assert.equal(typeOf('3 3 3 4 4 4 5 5 5 6 6 6'), 'airplane');
  assert.equal(typeOf('3 3 3 4 4 4 5 5 5 6 7 8'), 'airplane_single', '三连飞机带三单');
  assert.equal(typeOf('3 3 3 4 4 4 5 5 5 6 6 7'), 'airplane_single', '可拆成 345 飞机带一对 + 一张');
  assert.equal(typeOf('3 3 3 4 4 4 5 5 5 9 9 9'), null, '三连飞机带翅膀时，剩下的三张不能当单翅');
});

test('牌型识别：四带二', () => {
  assert.equal(typeOf('8 8 8 8 3 4'), 'four_two_single');
  assert.equal(typeOf('8 8 8 8 3 3'), 'four_two_single');
  assert.equal(typeOf('8 8 8 8 w W'), 'four_two_single');
  assert.equal(typeOf('8 8 8 8 3 4 5 6'), null);
  assert.equal(typeOf('8 8 8 8 3 3 4 4'), 'four_two_pair');
  assert.equal(typeOf('8 8 8 8 8 8 4 4'), null);
  assert.equal(typeOf('8 8 8 8 3 3 3 3'), null);
  assert.equal(parseCombo(cards('8 8 8 8 3 4')).main, 8);
  assert.equal(parseCombo(cards('8 8 8 8 3 3 4 4')).main, 8);
  assert.equal(parseCombo(cards('3 3 3 4 4 4 5 6')).main, 4);
  assert.equal(parseCombo(cards('4 4 4 5 5 5 6 6')).main, 5);
});

test('大小比较', () => {
  const beat = (a, b) => canBeat(parseCombo(cards(a)), parseCombo(cards(b)));
  assert.ok(beat('4', '3'));
  assert.ok(!beat('3', '3'));
  assert.ok(beat('W', '2'));
  assert.ok(beat('2 2', 'A A'));
  assert.ok(beat('A A A A', '4 4 4 4'));
  assert.ok(!beat('4 4 4 4', 'A A A A'));
  assert.ok(beat('w W', '2 2 2 2'));
  assert.ok(!beat('2 2 2 2', 'w W'));
  assert.ok(beat('4 4 4 4', '2'), '炸弹压普通牌');
  assert.ok(!beat('2 2 2 2 3 4', '4 4 4 4'), '四带二不能压炸弹');
  assert.ok(beat('4 5 6 7 8', '3 4 5 6 7'));
  assert.ok(!beat('4 5 6 7 8 9', '3 4 5 6 7'), '顺子张数必须相同');
  assert.ok(!beat('4 5 6 7 8', '3 4 5 6 7 8'));
  assert.ok(beat('4 4 4 5 5 5 6 6', '3 3 3 4 4 4 5 5'));
  assert.ok(!beat('3 3 3 4 4 4 5 5', '4 5 6 7 8'), '牌型不同不能压');
  assert.ok(beat('4 4 4 5 5 5 6 6', '3 3 3 4 4 4 7 8'));
});

test('着法生成：每个生成的着法都合法，且包含关键牌型', () => {
  const hands = [
    '3 3 3 4 4 4 5 6 A 2 w W',
    '3 4 5 6 7 8 9 10 J Q K A 2 2',
    '5 5 5 6 6 6 7 7 7 9 9 10 10 K K 2 2 W',
    '3 3 3 3 4 4 5 5 6 6 7 8 9 10 J',
    '3 3 4 4 5 5 6 6 7 7 8 8 9 9 10 10 J J Q Q K K A A 2 2 w W',
  ];
  for (const str of hands) {
    const hand = cards(str);
    const moves = generateMoves(hand);
    assert.ok(moves.length > 0);
    const ids = new Set(hand.map((c) => c.id));
    for (const mv of moves) {
      assert.ok(mv.length > 0);
      assert.equal(new Set(mv.map((c) => c.id)).size, mv.length, '不能重复用同一张牌');
      for (const c of mv) assert.ok(ids.has(c.id), '不能使用手牌以外的牌');
      assert.ok(parseCombo(mv), `生成的着法必须合法: ${mv.map((c) => c.label).join(' ')}`);
    }
  }
  const h1 = cards('3 3 3 4 4 4 5 6 A 2 w W');
  const t1 = generateMoves(h1).map((m) => parseCombo(m).type);
  assert.ok(t1.includes('airplane_single'));
  const h2 = cards('3 3 3 3 4 4 5 5 6 6 7 8 9 10 J');
  const t2 = generateMoves(h2).map((m) => parseCombo(m).type);
  for (const t of ['bomb', 'four_two_single', 'four_two_pair', 'straight', 'pair_straight']) {
    assert.ok(t2.includes(t), `应生成 ${t}`);
  }
  const h3 = cards('3 3 3 4 4 4 5 5 6 6');
  assert.ok(generateMoves(h3).some((m) => parseCombo(m).type === 'airplane_pair'));
});

test('跟牌候选与提示', () => {
  const hand = cards('3 4 4 5 6 7 8 9 10 10 J J Q K K K A A 2 2 w W');
  const prev = { combo: parseCombo(cards('9')) };
  const beats = findBeatingMoves(hand, prev.combo);
  assert.ok(beats.length > 0);
  for (const b of beats) assert.ok(canBeat(b.combo, prev.combo));
  assert.equal(beats[0].combo.type, 'single');
  assert.equal(beats[0].combo.main, 10);
  for (let i = 0; i < 6; i++) {
    const h = hintMove(hand, prev, i);
    assert.ok(h && canBeat(parseCombo(h), prev.combo));
  }
  const none = hintMove(cards('3 4'), prev, 0);
  assert.equal(none, null);
});

test('AI 基本行为', () => {
  // 能一手走完就直接走（三带一对压三带一对）
  const hand = cards('5 5 5 4 4');
  const prev2 = { player: 1, combo: parseCombo(cards('4 4 4 3 3')) };
  const move = chooseAIMove(hand, prev2, { player: 0, landlord: 0, counts: [5, 3, 5], handSize: 5, rng: () => 0.5 });
  assert.ok(move);
  assert.equal(move.length, 5);
  assert.ok(canBeat(parseCombo(move), prev2.combo));
  // 队友出的牌通常不压
  const matePrev = { player: 2, combo: parseCombo(cards('7')) };
  const pass = chooseAIMove(cards('8 9 10 J Q'), matePrev, {
    player: 0, landlord: 1, counts: [5, 8, 3], handSize: 5, rng: () => 0.9,
  });
  assert.equal(pass, null);
  // 没有能压过的牌必须不出
  const noBeat = chooseAIMove(cards('3 4 5'), { player: 1, combo: parseCombo(cards('2')) }, {
    player: 0, landlord: 0, counts: [3, 4, 4], handSize: 3, rng: () => 0.5,
  });
  assert.equal(noBeat, null);
});

test('牌力评估与叫地主', () => {
  const strong = cards('w W 2 2 2 A A K K Q Q J 10 9 8 7 6');
  const weak = cards('3 4 5 6 7 8 9 10 J Q K 4 5 6 7 8 9');
  assert.ok(evaluateHand(strong) > evaluateHand(weak) + 10);
  let yes = 0;
  for (let i = 0; i < 20; i++) if (aiBid(strong, { rng: () => 0.5 })) yes++;
  assert.equal(yes, 20);
  let no = 0;
  for (let i = 0; i < 20; i++) if (!aiBid(weak, { rng: () => 0.5 })) no++;
  assert.equal(no, 20);
});

test('完整对局模拟 1500 局：无死局、无非法出牌', () => {
  const rng = (() => {
    let a = 20261217;
    return () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  })();
  let totalActions = 0;
  let landlordWins = 0;
  let bombGames = 0;
  for (let game = 0; game < 1500; game++) {
    let hands, bottom, landlord, bidTries = 0;
    while (true) {
      bidTries++;
      assert.ok(bidTries < 50);
      const deck = shuffle(createDeck(), rng);
      hands = [deck.slice(0, 17), deck.slice(17, 34), deck.slice(34, 51)];
      bottom = deck.slice(51);
      let starter = Math.floor(rng() * 3);
      let cur = starter;
      let lastCaller = -1;
      let passes = 0;
      let steps = 0;
      landlord = -1;
      while (steps++ < 12) {
        const robbed = lastCaller !== -1;
        const hand = hands[cur].slice();
        if (lastCaller !== -1 && cur === lastCaller) { /* 不会出现，防守 */ }
        const call = aiBid(hand, { robbed, rng });
        if (call) {
          lastCaller = cur;
          passes = 0;
        } else {
          passes++;
        }
        if (lastCaller === -1) {
          if (passes >= 3) break;
        } else if (passes >= 2) {
          landlord = lastCaller;
          break;
        }
        cur = (cur + 1) % 3;
      }
      if (landlord >= 0) break;
    }
    hands[landlord] = sortHand(hands[landlord].concat(bottom));
    let turn = landlord;
    let lastPlay = null;
    let passCount = 0;
    let winner = -1;
    let sawBomb = false;
    let steps = 0;
    while (winner < 0) {
      steps++;
      assert.ok(steps < 800, `game ${game} too long`);
      const hand = hands[turn];
      assert.ok(hand.length > 0, '轮到出牌的玩家必须有牌');
      const counts = hands.map((h) => h.length);
      const move = chooseAIMove(hand, lastPlay, {
        player: turn, landlord, counts, handSize: hand.length, rng,
      });
      if (move == null) {
        assert.ok(lastPlay && lastPlay.player !== turn, '首出时不能不出');
        passCount++;
        totalActions++;
        if (passCount >= 2) {
          lastPlay = null;
          passCount = 0;
        }
        turn = (turn + 1) % 3;
        continue;
      }
      assert.ok(Array.isArray(move) && move.length > 0, '出牌必须非空');
      const handIds = new Set(hand.map((c) => c.id));
      assert.equal(new Set(move.map((c) => c.id)).size, move.length, '不能重复使用牌');
      for (const c of move) assert.ok(handIds.has(c.id), '出的牌必须在自己手里');
      const combo = parseCombo(move);
      assert.ok(combo, `非法牌型 game ${game}: ${move.map((c) => c.label).join(' ')}`);
      if (lastPlay) assert.ok(canBeat(combo, lastPlay.combo), '跟牌必须压过上家');
      if (combo.type === 'bomb' || combo.type === 'rocket') sawBomb = true;
      const out = new Set(move.map((c) => c.id));
      hands[turn] = hand.filter((c) => !out.has(c.id));
      lastPlay = { player: turn, cards: move, combo };
      passCount = 0;
      totalActions++;
      if (hands[turn].length === 0) { winner = turn; break; }
      turn = (turn + 1) % 3;
    }
    assert.equal(hands.filter((h) => h.length === 0).length, 1);
    if (winner === landlord) landlordWins++;
    if (sawBomb) bombGames++;
  }
  console.log(`simulated 1500 games, avg actions ${(totalActions / 1500).toFixed(1)}, landlord wins ${landlordWins}, bomb games ${bombGames}`);
  assert.ok(totalActions / 1500 > 18 && totalActions / 1500 < 160, `avg actions ${totalActions / 1500}`);
  assert.ok(landlordWins > 100 && landlordWins < 1400, `landlordWins ${landlordWins}`);
  assert.ok(bombGames > 0 && bombGames < 1500, `bombGames ${bombGames}`);
});
