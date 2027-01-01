import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCards, variantTotal } from '../src/lib/data.js';
import { saveCaptures, savePack } from '../src/lib/collection.js';
import { saveMatches } from '../src/lib/util.js';
import {
  ALBUM_KEY, albumProgress, binderDisplayTiles, cardVariants, legacySpecies, markAlbumSeen,
  syncAlbum, unlockAlbum, variantKey,
} from '../src/lib/album.js';

const cards = buildCards(JSON.parse(readFileSync(new URL('../assets/data/pokedex.json', import.meta.url))));
beforeEach(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  };
});

test('现有 51 只宝可梦的 939 款卡面和背包键逐项对应，含闪光大小王', () => {
  const variants = cardVariants(cards);
  const keys = variants.map(variantKey);
  assert.equal(cards.length, 51);
  assert.equal(variants.length, 939);
  assert.equal(variants.length, variantTotal(cards));
  assert.equal(new Set(keys).size, 939);
  assert.ok(!keys.includes(''));
  for (const { card, rarity, rank, shiny } of variants) {
    assert.ok(card.rarities.includes(rarity));
    assert.equal(variantKey({ id: card.id, r: rarity, rank, shiny }),
      [card.id, rarity, rank].join(':') + (shiny ? ':S' : ''));
  }
  assert.deepEqual(albumProgress(cards), {count:0, total:939});
  assert.deepEqual(albumProgress(variants), albumProgress(keys));
});

test('新背包仅陈列每只宝可梦的普通 UR 日卡，预览不计入收藏或持有', () => {
  const tiles = cardVariants(cards).map(item => ({ ...item, lit:false, count:0 }));
  const shown = binderDisplayTiles(tiles, false, (a,b) => a.card.id - b.card.id);
  assert.equal(shown.length, 51);
  assert.equal(new Set(shown.map(t => t.card.id)).size, 51);
  assert.ok(shown.every(t => t.rarity === 3 && t.rank === '日' && !t.shiny && !t.lit && !t.count));
  assert.deepEqual(binderDisplayTiles(tiles, true), []);
  assert.deepEqual(albumProgress(cards), {count:0, total:939});
  assert.equal(localStorage.getItem(ALBUM_KEY), null);
});

test('低稀有度、闪卡和失卡均替代同物种灰卡，正反排序都优先显示已点亮的具体款式', () => {
  const collected = new Map([['25:0:3', 2], ['25:1:4', 1], ['250:3:月:S', 1], ['6:2:A', 0]]);
  const tiles = cardVariants(cards).map(item => {
    const key = variantKey(item);
    return { ...item, lit:collected.has(key), count:collected.get(key) || 0 };
  });
  for (const direction of [1,-1]) {
    const byId = (a,b) => direction * (a.card.id - b.card.id);
    const shown = binderDisplayTiles(tiles, false, byId);
    assert.equal(shown.length, 52);
    assert.deepEqual(new Set(shown.slice(0, 4).map(variantKey)), new Set(collected.keys()));
    assert.ok(shown.slice(4).every(t => !t.lit && ![25,250,6].includes(t.card.id)));
    assert.equal(shown.find(t => t.card.id === 6).count, 0);
    assert.equal(shown.find(t => variantKey(t) === '25:0:3').count, 2);
    const held = binderDisplayTiles(tiles, true, byId);
    assert.equal(held.length, 3);
    assert.ok(held.every(t => t.lit && t.count > 0));
  }
});

test('同种不同编号、稀有度和闪光独立点亮，重复抽到或收服同卡不重播', () => {
  const normal = { id: 25, r: 0, rank: '3' };
  const sun = { id: 25, rarity: 3, rank: '日' };
  for (const item of [normal, {...normal, rank: 4}, {...normal, r:1}, sun, {...sun, rank:'月'}, {...sun, shiny:true}]) {
    assert.equal(unlockAlbum(item), true);
  }
  assert.equal(unlockAlbum({ id:'25', r:3, rank:'日', uid:'copy', locked:true }), false);
  assert.equal(unlockAlbum({ ...sun, source:'capture', shiny:false }), false);
  assert.deepEqual(syncAlbum().fresh, new Set(['25:0:3','25:0:4','25:1:3','25:3:日','25:3:月','25:3:日:S']));
  markAlbumSeen(['25:0:3','25:3:日']);
  assert.deepEqual(syncAlbum().fresh, new Set(['25:0:4','25:1:3','25:3:月','25:3:日:S']));
  assert.deepEqual(albumProgress(['25:3:日','25:3:日','25:3:日:S','25:3:月:S']), {count:2,total:3});
});

test('旧背包与牌局按有证据的卡面补录，失卡、删掉战绩之后永久点亮', () => {
  savePack([{id:1, r:0, rank:'4'}, {id:'1', r:3, rank:'日'}]);
  saveCaptures([{id:6, rank:'月', shiny:true}]);
  saveMatches({count:2, list:[
    {captured:[{id:4}, {id:25, rarity:3, rank:'月', shiny:false}], opponents:[{id:37}]},
    {looted:[{id:6, rarity:3, rank:'月'}, {id:4, rarity:2, rank:'A'}, {id:25, rarity:3, rank:'日', shiny:true}]},
  ]});
  const expected = new Set(['1:0:4','1:3:日','6:3:月:S','25:3:月','4:2:A','25:3:日:S']);
  assert.deepEqual(syncAlbum(), {lit:expected, fresh:new Set()});
  savePack([]);
  saveCaptures([]);
  saveMatches({count:0, list:[]});
  assert.deepEqual(syncAlbum(), {lit:expected, fresh:new Set()});
  assert.equal(unlockAlbum({id:6,r:3,rank:'月',shiny:true}), false);
  assert.equal(unlockAlbum({id:6,r:3,rank:'月'}), true);
});

test('只记物种的历史不猜卡型，原存档内容留存。旧背包仍持有的卡沿用实际展示编号', () => {
  const old = JSON.stringify({v:1,lit:[25,'38',null],fresh:[25]});
  localStorage.setItem('pk_ddz_album_v1', old);
  assert.deepEqual(legacySpecies(), new Set([25,38]));
  assert.deepEqual(albumProgress(cards), {count:0,total:939});
  const { id } = cards.find(c => c.rarities.includes(0));
  savePack([{id, r:0}]);
  saveCaptures([{id}]);
  assert.deepEqual(syncAlbum(cards).lit, new Set([id + ':0:3', id + ':3:日']));
  assert.equal(localStorage.getItem('pk_ddz_album_v1'), old);
});

test('异常条目和不在当前卡池的卡不影响进度，写入失败不虚报首次获得', () => {
  localStorage.setItem(ALBUM_KEY, '{');
  for (const item of [25, null, {}, {id:-1,r:1,rank:'5'}, {id:25,r:1,rank:'J'},
    {id:25,r:2,rank:'K',shiny:true}, {id:25,r:3,rank:'3'}, {id:25,rank:'日'}]) {
    assert.equal(unlockAlbum(item), false);
  }
  localStorage.setItem(ALBUM_KEY, JSON.stringify({lit:[25,'25:3:日:X','99999:3:日'], fresh:['25:3:日']}));
  assert.deepEqual(syncAlbum(), {lit:new Set(['99999:3:日']),fresh:new Set()});
  assert.deepEqual(albumProgress(cards), {count:0,total:939});
  localStorage.setItem = () => { throw new Error('quota'); };
  assert.equal(unlockAlbum({id:25,r:3,rank:'日'}), false);
});
