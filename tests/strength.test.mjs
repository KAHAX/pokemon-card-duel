import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildCards } from '../src/lib/data.js';
import {
  strengthOf, starsText, strengthLabel, skillOfStars, stageOf, isLegendary, isMythical,
  MODES, DEFAULT_MODE, MODE_KEYS, modeWeights, pickByStars, fateWinRate, FATE_RANDOM_GAMES, FATE_HIGH_RATE,
} from '../src/lib/strength.js';
import { createDeck, shuffle, sortHand, parseCombo, canBeat, chooseAIMove, aiBid } from '../src/game/rules.js';

const dex = JSON.parse(fs.readFileSync(new URL('../assets/data/pokedex.json', import.meta.url), 'utf8'));
const cards = buildCards(dex);

const mulberry = (seed) => {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

test('实力星级：1~5 星，神兽最高，初始形态小体型最弱', () => {
  for (const c of cards) {
    const s = strengthOf(c);
    assert.ok(s.stars >= 1 && s.stars <= 5, `${c.name} 星级越界`);
    assert.equal(s.skill, skillOfStars(s.stars));
    assert.ok(s.score >= 0 && s.score <= 10);
  }
  // 神兽（传说 / 幻之）全部 5 星
  for (const num of [249, 250, 487, 643, 151, 494]) {
    const c = cards.find((x) => x.id === num);
    assert.ok(c, `图鉴里应该有 No.${num}`);
    assert.ok(isLegendary(num) || isMythical(num));
    assert.equal(strengthOf(c).stars, 5, `${c.name} 应该是 5 星`);
  }
  // 初始形态 + 小体型 + 普通稀有度 → 1 星
  for (const num of [1, 4, 7, 152, 155, 252, 258, 387, 393, 495, 607, 653, 656]) {
    const c = cards.find((x) => x.id === num);
    if (!c) continue;
    assert.equal(stageOf(num, c.tier), 1, `${c.name} 应该是初始形态`);
    assert.equal(strengthOf(c).stars, 1, `${c.name} 应该是 1 星`);
  }
  // 展示文案
  assert.equal(starsText(3), '★★★');
  assert.equal(starsText(0), '');
  assert.equal(starsText(9), '★★★★★');
  assert.equal(strengthLabel(4), '实力：★★★★');
});

test('图鉴原始条目（没有 rarity 字段）也能算实力', () => {
  const raw = dex.find((e) => e.num === 249);
  assert.equal(raw.rarity, undefined);
  const s = strengthOf(raw);
  assert.equal(s.stars, 5);
  assert.equal(s.rarity, 3);
});

test('难度模式：四个模式，默认随缘', () => {
  assert.deepEqual(MODES.map((m) => m.name), ['休闲', '认真', '现神', '随缘']);
  assert.equal(DEFAULT_MODE, 'fate');
  assert.deepEqual(MODE_KEYS, ['casual', 'serious', 'god', 'fate']);
  for (const m of MODES) {
    const w = modeWeights(m.key);
    assert.equal(w.length, 5);
    const sum = w.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${m.name} 权重和应为 1，实际 ${sum}`);
  }
  // 休闲只出低星，现神只出高星
  assert.equal(modeWeights('casual')[4], 0);
  assert.equal(modeWeights('god')[0], 0);
  assert.ok(modeWeights('god')[4] > 0.5);
});

test('随缘前 3 局等概率抽星级，第三局结算后才根据胜率匹配', () => {
  const random = Array(5).fill(.2);
  assert.equal(FATE_RANDOM_GAMES, 3);
  for (let total = 0; total < 3; total++) {
    for (let wins = 0; wins <= total; wins++) {
      assert.equal(fateWinRate({wins, total}), null);
      assert.deepEqual(modeWeights('fate', {wins, total}), random);
    }
  }
  for (let wins = 0; wins <= 3; wins++) {
    const stats = { wins, total: 3 };
    assert.equal(fateWinRate(stats), wins / 3);
    assert.notDeepEqual(modeWeights('fate', stats), random);
    assert.deepEqual(modeWeights('fate', stats), modeWeights('fate', {wins: wins * 50, total: 150}));
  }
  assert.deepEqual(modeWeights('fate', {total: 120}), random);
});

test('随缘按胜率连续调整，胜率相同不随场次数增加难度', () => {
  let previous;
  for (let wins = 0; wins <= 100; wins++) {
    const w = modeWeights('fate', {wins, total: 100});
    assert.ok(w.every(n => n > 0));
    assert.ok(Math.abs(w.reduce((a,b) => a + b, 0) - 1) < 1e-12);
    if (previous) {
      for (let i = 1; i < 5; i++) {
        const tail = weights => weights.slice(i).reduce((a,b) => a + b, 0);
        assert.ok(tail(w) > tail(previous));
      }
    }
    previous = w;
  }
  for (const key of ['casual', 'serious', 'god']) {
    assert.deepEqual(modeWeights(key, {wins:0, total:3}), modeWeights(key, {wins:30, total:30}));
  }
});

test('随缘对手在 60% 胜率时平均达到 4 星，超过 60% 仍有上升空间', () => {
  assert.equal(FATE_HIGH_RATE, .6);
  for (const [wins, target] of [[0,1.5], [4,3], [5,3.5], [6,4], [7,4.125], [10,4.5]]) {
    const w = modeWeights('fate', {wins, total:10});
    const mean = w.reduce((sum, n, i) => sum + n * (i + 1), 0);
    assert.ok(Math.abs(mean - target) < 1e-12);
    if (wins >= 6) assert.ok(w[3] + w[4] > .73);
  }
});

test('真实图鉴两席抽取的平均星级与高星出现率均随胜率提升', () => {
  const pool = cards.map(c => ({id:c.id, stars:strengthOf(c).stars}));
  let avg = 0, high = 0;
  for (const wins of [0, 2, 4, 5, 6, 7, 8, 10]) {
    const rng = mulberry(101);
    const weights = modeWeights('fate', { wins, total:10 });
    let sum = 0, hits = 0;
    for (let i = 0; i < 2000; i++) {
      const pair = pickByStars(pool, weights, rng, 2);
      assert.notEqual(pair[0].id, pair[1].id);
      for (const c of pair) { sum += c.stars; if (c.stars >= 4) hits++; }
    }
    assert.ok(sum / 4000 > avg && hits / 4000 > high);
    avg = sum / 4000;
    high = hits / 4000;
  }
});

test('按星级抽对手：权重为 0 的档抽不到，两位对手不会重复', () => {
  const items = cards.map((c) => ({ id: c.id, stars: strengthOf(c).stars }));
  const rand = mulberry(20261218);
  for (const m of MODES) {
    const w = modeWeights(m.key);
    for (let i = 0; i < 4000; i++) {
      const got = pickByStars(items, w, rand, 2);
      assert.equal(got.length, 2);
      assert.notEqual(got[0].id, got[1].id, '两位对手不能是同一只');
      for (const g of got) assert.ok(w[g.stars - 1] > 0, `${m.name} 不该抽到 ${g.stars} 星`);
    }
  }
  // 抽不出来时（权重全 0）也要给出结果而不是崩
  const got = pickByStars(items, [0, 0, 0, 0, 0], rand, 2);
  assert.equal(got.length, 2);
  assert.notEqual(got[0].id, got[1].id);
});

test('低智力对局模拟 400 局：无死局、无非法出牌、首出永远有牌', () => {
  const rng = mulberry(4242);
  const skills = [0.2, 0.2, 0.2];
  for (let game = 0; game < 400; game++) {
    let hands, bottom, landlord, tries = 0;
    while (true) {
      assert.ok(++tries < 60, '叫地主死循环');
      const deck = shuffle(createDeck(), rng);
      hands = [deck.slice(0, 17), deck.slice(17, 34), deck.slice(34, 51)];
      bottom = deck.slice(51);
      let cur = Math.floor(rng() * 3);
      let lastCaller = -1;
      let passes = 0;
      let steps = 0;
      landlord = -1;
      while (steps++ < 12) {
        const robbed = lastCaller !== -1;
        if (aiBid(hands[cur].slice(), { robbed, rng, skill: skills[cur] })) { lastCaller = cur; passes = 0; } else passes++;
        if (lastCaller === -1) { if (passes >= 3) break; } else if (passes >= 2) { landlord = lastCaller; break; }
        cur = (cur + 1) % 3;
      }
      if (landlord >= 0) break;
    }
    hands[landlord] = sortHand(hands[landlord].concat(bottom));
    let turn = landlord;
    let lastPlay = null;
    let passCount = 0;
    let steps = 0;
    while (true) {
      assert.ok(++steps < 900, `第 ${game} 局过长`);
      const hand = hands[turn];
      assert.ok(hand.length > 0, '轮到出牌的玩家必须有牌');
      const counts = hands.map((h) => h.length);
      const move = chooseAIMove(hand, lastPlay, { player: turn, landlord, counts, handSize: hand.length, rng, skill: skills[turn] });
      if (move == null) {
        assert.ok(lastPlay && lastPlay.player !== turn, '首出时不能不出');
        passCount++;
        if (passCount >= 2) { lastPlay = null; passCount = 0; }
        turn = (turn + 1) % 3;
        continue;
      }
      const ids = new Set(hand.map((c) => c.id));
      assert.equal(new Set(move.map((c) => c.id)).size, move.length, '不能重复用同一张牌');
      for (const c of move) assert.ok(ids.has(c.id), '不能出别人手里的牌');
      const combo = parseCombo(move);
      assert.ok(combo, `非法牌型：${move.map((c) => c.label).join(' ')}`);
      if (lastPlay && lastPlay.player !== turn) assert.ok(canBeat(combo, lastPlay.combo), '跟牌必须压过上家');
      const out = new Set(move.map((c) => c.id));
      hands[turn] = hand.filter((c) => !out.has(c.id));
      lastPlay = { player: turn, cards: move, combo };
      passCount = 0;
      if (hands[turn].length === 0) break;
      turn = (turn + 1) % 3;
    }
  }
});

test('智力越低越弱：满智力玩家打 1★ 对手的胜率明显高于打 5★ 对手', () => {
  const play = (rng, skills) => {
    let hands, bottom, landlord, tries = 0;
    while (true) {
      if (++tries > 60) throw new Error('叫地主死循环');
      const deck = shuffle(createDeck(), rng);
      hands = [deck.slice(0, 17), deck.slice(17, 34), deck.slice(34, 51)];
      bottom = deck.slice(51);
      let cur = Math.floor(rng() * 3);
      let lastCaller = -1;
      let passes = 0;
      let steps = 0;
      landlord = -1;
      while (steps++ < 12) {
        const robbed = lastCaller !== -1;
        if (aiBid(hands[cur].slice(), { robbed, rng, skill: skills[cur] })) { lastCaller = cur; passes = 0; } else passes++;
        if (lastCaller === -1) { if (passes >= 3) break; } else if (passes >= 2) { landlord = lastCaller; break; }
        cur = (cur + 1) % 3;
      }
      if (landlord >= 0) break;
    }
    hands[landlord] = sortHand(hands[landlord].concat(bottom));
    let turn = landlord;
    let lastPlay = null;
    let passCount = 0;
    let steps = 0;
    while (true) {
      if (++steps > 900) throw new Error('牌局过长');
      const hand = hands[turn];
      const counts = hands.map((h) => h.length);
      const move = chooseAIMove(hand, lastPlay, { player: turn, landlord, counts, handSize: hand.length, rng, skill: skills[turn] });
      if (move == null) {
        passCount++;
        if (passCount >= 2) { lastPlay = null; passCount = 0; }
        turn = (turn + 1) % 3;
        continue;
      }
      const combo = parseCombo(move);
      const out = new Set(move.map((c) => c.id));
      hands[turn] = hand.filter((c) => !out.has(c.id));
      lastPlay = { player: turn, cards: move, combo };
      passCount = 0;
      if (hands[turn].length === 0) return turn;
      turn = (turn + 1) % 3;
    }
  };
  const N = 600;
  const rate = (oppSkill, seed) => {
    const rng = mulberry(seed);
    let win = 0;
    for (let g = 0; g < N; g++) if (play(rng, [1, oppSkill, oppSkill]) === 0) win++;
    return win / N;
  };
  const weak = rate(skillOfStars(1), 9001);
  const strong = rate(skillOfStars(5), 9002);
  assert.ok(weak > strong + 0.08, `1★ 对手胜率 ${(weak * 100).toFixed(1)}% 应该明显高于 5★ 对手 ${(strong * 100).toFixed(1)}%`);
});
