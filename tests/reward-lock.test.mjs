import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appendPackCard, loadCaptures, loadPack, lootPool, saveCaptures, savePack } from '../src/lib/collection.js';
import { MAX_TOTAL_XP, saveTrainer } from '../src/lib/trainer.js';
import { canLockReward, lockReward } from '../src/lib/reward-lock.js';

beforeEach(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  };
});

function draw(r) {
  const card = { id: 25, rank: 'J', r, t: 10 };
  assert.equal(appendPackCard(card), true);
  return card;
}

test('锁定只针对可能被夺走的 SR 和 UR，同名副本各有独立 uid', () => {
  const cards = [0, 1, 2, 2, 3].map(draw);
  assert.deepEqual(cards.map(canLockReward), [false, false, true, true, true]);
  assert.equal(lockReward(cards[1], true), 'unavailable');
  assert.equal(lockReward(cards[3], true), 'ok');
  assert.deepEqual(loadPack().map(e => !!e.locked), [false, false, false, true, false]);
  assert.deepEqual(lootPool(loadPack(), []).map(e => e.index), [2, 4]);
});

test('收服的 UR 和开包的 SR 共用锁卡名额，锁满可释放或升级', () => {
  const pack = draw(2);
  const cap = { id: pack.id, rarity: 3, source: 'capture', uid: 'caught', shiny: true };
  saveCaptures([cap]);
  assert.equal(lockReward(cap, true), 'ok');
  assert.equal(lockReward(pack, true), 'full');
  assert.equal(loadCaptures()[0].locked, true);
  assert.equal(lockReward(cap, false), 'ok');
  assert.equal(lockReward(pack, true), 'ok');
  saveTrainer(MAX_TOTAL_XP);
  assert.equal(lockReward(cap, true), 'ok');
  for (let i = 0; i < 4; i++) assert.equal(lockReward(draw(2), true), 'ok');
  assert.equal(lockReward(draw(3), true), 'full');
  assert.deepEqual(lootPool(loadPack(), loadCaptures()).map(e => e.index), [5]);
});

test('失效的按钮和本地存储失败均不会误锁另一张副本', () => {
  const gone = draw(3), other = draw(3);
  savePack([other]);
  assert.equal(lockReward(gone, true), 'stale');
  localStorage.setItem = () => { throw new Error('quota'); };
  assert.equal(lockReward(other, true), 'storage');
  assert.equal(other.locked, undefined);
  assert.deepEqual(loadPack(), [other]);
});
