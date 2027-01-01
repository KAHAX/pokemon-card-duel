import test from 'node:test';
import assert from 'node:assert/strict';
import { GalleryWindow, reachable, retryAsset, runway, windowIndices } from '../vault/src/readiness.js';
import { createRenderQuality } from '../src/lib/render-quality.js';
import { loadImage } from '../src/lib/art.js';

test('展厅跨边界优先取中央和相邻的卡，跳到指定卡不会依次加载途中的卡', () => {
  assert.deepEqual(windowIndices(0, 51, 3), [0, 1, 50, 2, 49, 3, 48]);
  assert.deepEqual(windowIndices(50, 51, 1), [50, 0, 49]);
  assert.deepEqual(windowIndices(24, 51, 0), [24]);
  assert.equal(windowIndices(24, 51, 6).length, 13);
});

function mockGallery() {
  const bar = { querySelector: () => ({ removeAttribute() {} }) };
  const models = new Set();
  const art = new Map();
  const app = {
    cards: [{ id: 609 }, { id: 250 }, { id: 249 }],
    $: () => bar,
    assets: {
      art, reserved: new Set(), prioritize() {},
      async ensureArt(card) { art.set(card.id, true); return true; },
    },
    model3d: { cached: id => models.has(id) },
  };
  return { gate: new GalleryWindow(app), app, models };
}

test('图像就绪但模型未到时不能放行，迟到的旧模型也不能覆盖新目标', async () => {
  const { gate, app, models } = mockGallery();
  let finish;
  app.model3d.prepare = card => new Promise(resolve => {
    finish = () => { models.add(card.id); resolve(true); };
  });
  const first = gate.plan(0, 0, true);
  const progress = [];
  const pending = gate.prepare(first, value => progress.push(value));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(progress[0] > 0 && progress[0] < 1);
  assert.equal(gate.ready(first), false);
  const next = gate.plan(1, 0, true);
  finish();
  await pending;
  assert.equal(gate.request, next);
  assert.equal(progress.length, 1);
  assert.equal(gate.ready(next), false);
  app.model3d.prepare = async card => { models.add(card.id); return true; };
  await gate.prepare(next, value => progress.push(value));
  assert.equal(progress.at(-1), 1);
  assert.equal(gate.ready(next), true);
});

test('平面模式无需 GLB，立绘缺失不能作为成功处理', async () => {
  const { gate, app } = mockGallery();
  const task = gate.plan(0, 1, false);
  await gate.prepare(task, () => {});
  assert.ok(gate.ready(task));
  app.assets.art.delete(249);
  assert.equal(gate.ready(task), false);
  await assert.rejects(retryAsset(async () => null, () => true, 0));
});

test('桌面同图并发只请求一次，加载失败后可以重新获取', async t => {
  const old = globalThis.Image;
  t.after(() => { globalThis.Image = old; });
  let calls = 0;
  globalThis.Image = class {
    naturalWidth = 640;
    set src(_) { ++calls; queueMicrotask(() => calls === 1 ? this.onerror() : this.onload()); }
  };
  const first = loadImage('/test.png');
  assert.equal(first, loadImage('/test.png'));
  await assert.rejects(first);
  assert.equal((await loadImage('/test.png')).naturalWidth, 640);
  assert.equal(calls, 2);
});

test('持续慢帧自动降档，稳定后恢复，手动画质跨场景锁定', t => {
  const doc = globalThis.document;
  t.after(() => { globalThis.document = doc; });
  globalThis.document = { hidden: false };
  const quality = createRenderQuality('vault');
  const run = (frames, dt) => { for (let i = 0; i < frames; i++) quality.sample(dt); };
  run(220, .05);
  assert.equal(quality.level, 0);
  run(60, .016);
  assert.equal(quality.level, 0);
  run(1800, .016);
  assert.equal(quality.level, 2);
  const table = createRenderQuality('table');
  quality.select('ultra');
  assert.equal(table.preference, 'ultra');
  assert.equal(table.labels[table.preference], '最高画质');
  assert.equal(table.mode, 'auto');
  assert.ok(table.sample(.016));
  assert.equal(table.mode, 'ultra');
  run(200, .055);
  assert.equal(quality.level, 3);
  assert.equal(createRenderQuality('table').mode, 'ultra');
  quality.select('auto');
});

test('双向预加载优先照顾滚动方向，首尾循环且不越过手机缓存上限', () => {
  const next = runway(0, 51, 6, 1, false);
  assert.deepEqual(next.slice(0, 13), windowIndices(0, 51, 6));
  assert.deepEqual(next.slice(13), [7, 44, 8, 43, 9, 42, 10, 11, 12, 13]);
  assert.deepEqual(runway(50, 51, 3, -1, true).slice(7), [46, 3, 45, 44]);
  assert.equal(runway(0, 51, 3, 0, true).length, 11);
  assert.deepEqual(runway(0, 3, 0, -1, false), [0, 2, 1]);
  assert.deepEqual(runway(0, 0, 6, 0, false), []);
});

test('未到的卡只在进入可见范围时阻挡滑动，支持反向和跨界', () => {
  assert.equal(reachable(0, 1, 6, i => i <= 6), 1);
  assert.equal(reachable(0, 3, 6, i => i <= 7), 2);
  assert.equal(reachable(0, -3, 6, i => i >= -7), -2);
  assert.equal(reachable(50, 53, 6, i => i < 58), 52);
  assert.ok(Math.abs(reachable(0, 3, 2.65, i => i < 3) - .35) < 1e-6);
  assert.equal(reachable(1, 3, 6, () => true), 3);
});

test('连续滚轮无需等待停稳就准备下一屏，掉头不重复显示进度条', async () => {
  const { gate, app } = mockGallery();
  app.cards = Array.from({length: 51}, (_, id) => ({ id }));
  await gate.prepare(gate.plan(50, 6, false), () => {});
  gate.prefetch();
  let index = 50;
  for (const direction of [1, -1]) {
    for (let i = 0; i < 20; i++) {
      index = (index + direction + 51) % 51;
      assert.ok(gate.allow(index, 6, false, direction));
      gate.prefetch();
      assert.ok(gate.bar.hidden);
      assert.ok(app.assets.reserved.has((index + 13 * direction + 51) % 51));
    }
  }
});
