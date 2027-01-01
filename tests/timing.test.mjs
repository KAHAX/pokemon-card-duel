import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { TURN_SECONDS, createTurnTimer, loadTurnSeconds, saveTurnSeconds } from '../src/game/timing.js';

beforeEach(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  };
});

test('新玩家默认 30 秒，存档为空或损坏也不会误入不限时', () => {
  assert.deepEqual(TURN_SECONDS, [15, 30, 60, 0]);
  assert.equal(loadTurnSeconds(), 30);
  for (const value of ['', ' ', 'false', '-1', 'Infinity', '301', '000', '5.5', '0.0', '1e2']) {
    localStorage.getItem = () => value;
    assert.equal(loadTurnSeconds(), 30);
  }
});

test('菜单选项刷新后保留，叫抢和出牌每轮分别重置', async () => {
  for (const seconds of [1, 15, 30, 45, 60, 120, 300]) {
    assert.equal(saveTurnSeconds(String(seconds)), seconds);
    const reloaded = await import(`../src/game/timing.js?reload=${seconds}`);
    for (const kind of ['bid', 'play']) {
      const timer = reloaded.createTurnTimer(kind, 17);
      assert.deepEqual(timer, { kind, token: 17, total: seconds, left: seconds, lastSec: seconds });
      timer.left = 1;
      assert.equal(reloaded.createTurnTimer(kind, 18).left, seconds);
    }
  }
});

test('不限时不创建超时任务，再次切换从下一轮生效', async () => {
  const active = createTurnTimer('bid', 1);
  assert.equal(saveTurnSeconds('0'), 0);
  assert.equal(active.left, 30);
  const reloaded = await import('../src/game/timing.js?reload=0');
  assert.equal(reloaded.createTurnTimer('bid', 2), null);
  assert.equal(reloaded.createTurnTimer('play', 2), null);
  saveTurnSeconds(15);
  assert.equal(createTurnTimer('play', 3).left, 15);
});

test('存储不可写时仍保留本次选择，包括不限时', () => {
  saveTurnSeconds(60);
  localStorage.setItem = () => { throw new Error('storage full'); };
  saveTurnSeconds(0);
  assert.equal(loadTurnSeconds(), 0);
  assert.equal(createTurnTimer('play', 23), null);
  saveTurnSeconds('15');
  assert.equal(createTurnTimer('bid', 24).left, 15);
});
