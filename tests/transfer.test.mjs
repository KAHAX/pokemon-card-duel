import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import '../install/resources.js';
import '../install/transfer.js';

const lib = globalThis.DuelPack;
const transfer = globalThis.DuelTransfer;
const read = path => readFileSync(new URL('..' + path, import.meta.url));
const pack = JSON.parse(read('/mobile/resources.json'));
const file = suffix => pack.files.find(f => f.url.endsWith(suffix));
const chunkURL = part => '/mobile/parts/' + part.hash + '.bin';
const hash = data => createHash('sha256').update(data).digest('hex');
const subset = (...files) => ({...pack, files, total: files.reduce((n, f) => n+f.size, 0)});
function fakeCache() {
  const saved = new Map();
  return {
    keys: async () => [...saved.keys()].map(path => ({url:'https://local.test' + path})),
    match: async path => saved.get(path)?.clone(),
    put: async (path, res) => {saved.set(path, res.clone());},
    delete: async path => saved.delete(path)
  };
}

test('离线大文件每段至多 192 KiB，复原后与原文件逐字节相等', () => {
  let total = 0;
  for (const f of pack.files) {
    if (f.size <= 192*1024) { total += f.size; continue; }
    assert.ok(f.parts?.length, f.url);
    const data = Buffer.concat(f.parts.map(p => {
      assert.ok(p.size <= 192*1024 && p.size > 0);
      const bytes = read(chunkURL(p));
      assert.equal(hash(bytes), p.hash);
      assert.equal(bytes.length, p.size);
      return bytes;
    }));
    total += data.length;
    const raw = f.gzip ? gunzipSync(data) : data;
    assert.equal(hash(raw), f.hash, f.url);
    assert.equal(raw.length, f.size);
  }
  assert.ok(total < pack.total * 0.75);
  for (const change of [{size:0}, {size:200000}, {hash:'../bad'}, {hash:'x'}]) {
    const track = file('dex.mp3');
    const parts = [{...track.parts[0],...change}, ...track.parts.slice(1)];
    const files = pack.files.map(f => f === track ? {...f,parts} : f);
    assert.equal(lib.valid({...pack,files}), false);
  }
});

test('大文件中途暂停，重开后跳过已验证的分段和旧版完整文件', async t => {
  const cache = fakeCache();
  const art = file('art/0644.webp'), model = file('0250.glb');
  const target = subset(art,model);
  await cache.put(lib.key(art), new Response(read(art.url)));
  const urls = model.parts.map(chunkURL);
  const seen = [];
  const pause = new AbortController();
  t.mock.method(globalThis,'fetch',async url => {
    const path = url.split('?')[0];
    seen.push(path);
    if (seen.length === 2) {
      pause.abort();
      return new Promise(() => {});
    }
    return new Response(read(path));
  });
  await transfer.run(cache, target, {signal:pause.signal});
  const info = await transfer.plan(cache,target);
  assert.equal(info.count,1);
  assert.ok(info.bytes > art.size);
  assert.equal(info.remaining, model.parts.slice(1).reduce((n,p)=>n+p.size,0));
  const failed = await transfer.run(cache, target, {signal:new AbortController().signal});
  assert.deepEqual(failed,[]);
  assert.deepEqual(seen, [urls[0],urls[1],...urls.slice(1)]);
  assert.equal(hash(new Uint8Array(await (await cache.match(lib.key(model))).arrayBuffer())),model.hash);
  assert.equal((await cache.keys()).length,2);
});

test('音乐断流和模型分段损坏后自动复试，已下载部分不重复请求', async t => {
  const cache = fakeCache();
  const track = file('/dex.mp3'), model = file('0129.glb');
  const attempts = new Map();
  t.mock.method(globalThis,'fetch',async url => {
    const path = url.split('?')[0];
    attempts.set(path, (attempts.get(path)||0)+1);
    if (path === chunkURL(track.parts[1]) && attempts.get(path) === 1)
      return new Response(new ReadableStream({start(ctrl){ctrl.enqueue(new Uint8Array(50));}}));
    if (path === chunkURL(model.parts[0]) && attempts.get(path) === 1)
      return new Response(new Uint8Array(model.parts[0].size));
    return new Response(read(path));
  });
  const target = subset(track,model);
  const failed = await transfer.run(cache,target,{signal:new AbortController().signal,idleMs:90});
  assert.deepEqual(failed,[]);
  assert.equal((await transfer.plan(cache,target)).count,2);
  assert.equal(attempts.get(chunkURL(track.parts[0])),1);
  assert.equal(attempts.get(chunkURL(track.parts[1])),2);
  assert.equal(attempts.get(chunkURL(model.parts[0])),2);
  assert.equal(attempts.get(track.url),undefined);
  assert.equal(hash(new Uint8Array(await (await cache.match(lib.key(track))).arrayBuffer())),track.hash);
});

test('分段地址被拒时自动回退，校验失败的资源不会误报为可用', async t => {
  const cache = fakeCache();
  const model = file('0001.glb'), art = file('/art/0001.webp');
  const target = subset(model,art);
  t.mock.method(globalThis,'fetch', async url => {
    const path = url.split('?')[0];
    if (path.endsWith('.bin')) return new Response(null,{status:403});
    if (path === art.url) return new Response('error page');
    return new Response(read(path));
  });
  const failed = await transfer.run(cache,target,{signal:new AbortController().signal});
  assert.equal(failed.length,1);
  assert.equal(failed[0].file,art);
  const plan = await transfer.plan(cache,target);
  assert.deepEqual(plan.missing,[art]);
  assert.equal(plan.bytes,model.size);
});

test('等待响应或本机存储时也能超时，取消不依赖网络主动返回', async () => {
  const hang = () => new Promise(() => {});
  await assert.rejects(transfer.bounded(hang,25,null,'StorageTimeout'),{name:'StorageTimeout'});
  const stop = new AbortController();
  const task = transfer.bounded(hang,1000,stop.signal);
  stop.abort();
  await assert.rejects(task,{name:'AbortError'});
});
