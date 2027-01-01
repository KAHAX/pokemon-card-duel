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
const subset = (...files) => ({...pack, bundles:undefined, files, total: files.reduce((n, f) => n+f.size, 0)});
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

const bundleURL = b => '/mobile/bundles/' + b.hash + '.bin';

test('全新安装只请求 20 个合并文件，还原每一项且不写临时分段', async t => {
  const cache = fakeCache();
  const urls = [];
  t.mock.method(globalThis,'fetch', async url => {
    const path = url.split('?')[0];
    urls.push(path);
    return new Response(read(path));
  });
  const failed = await transfer.run(cache,pack,{signal:new AbortController().signal});
  assert.deepEqual(failed,[]);
  assert.deepEqual(urls.sort(),pack.bundles.map(bundleURL).sort());
  assert.ok(urls.length <= 20);
  assert.equal((await transfer.plan(cache,pack)).remaining,0);
  const keys = await lib.paths(cache);
  assert.ok([...keys].every(path => path.startsWith('/__pk_assets/')));
  for (const f of pack.files) {
    const found = await cache.match(lib.key(f));
    assert.equal(found.headers.get('Content-Type'),f.type);
    assert.equal(hash(new Uint8Array(await found.arrayBuffer())), f.hash, f.url);
  }
});

test('合并下载在半首音乐处断开，只请求剩余分段', async t => {
  const cache = fakeCache();
  const song = file('/duel-boss.mp3');
  const group = pack.bundles.find(b => b.items.includes(pack.files.indexOf(song)));
  const target = {...subset(song), bundles:[{...group,items:[0]}]};
  const urls = [];
  t.mock.method(globalThis,'fetch', async url => {
    const path = url.split('?')[0];
    urls.push(path);
    if (path === bundleURL(group)) {
      const bytes = read(path).subarray(0,song.parts[0].size*8+705);
      return new Response(new ReadableStream({start(c){c.enqueue(bytes);}}));
    }
    return new Response(read(path));
  });
  const failed = await transfer.run(cache,target,{signal:new AbortController().signal,idleMs:50});
  assert.deepEqual(failed,[]);
  assert.deepEqual(urls,[bundleURL(group),...song.parts.slice(8).map(chunkURL)]);
  assert.equal((await transfer.plan(cache,target)).remaining,0);
});

test('合并下载有一段损坏，仅补该段，不重传其他模型', async t => {
  const cache = fakeCache();
  const bundle = pack.bundles.find(b => b.items.includes(pack.files.indexOf(file('/0001.glb'))));
  const entries = bundle.items.map(i => pack.files[i]);
  const target = {...subset(...entries),bundles:[{...bundle,items:entries.map((_,i)=>i)}]};
  const urls = [];
  t.mock.method(globalThis,'fetch', async url => {
    const path = url.split('?')[0];
    urls.push(path);
    const data = read(path);
    if (path === bundleURL(bundle)) data[80] ^= 1;
    return new Response(data);
  });
  assert.deepEqual(await transfer.run(cache,target,{signal:new AbortController().signal}),[]);
  assert.deepEqual(urls,[bundleURL(bundle),chunkURL(entries[0].parts[0])]);
  assert.equal((await transfer.plan(cache,target)).count,entries.length);
});

test('旧版 215 个文件和三个模型分段可续传，跳过已经保存的内容', async t => {
  const cache = fakeCache();
  const pending = [];
  // This checkpoint predates the optional mobile pose table.
  // 重现升级前的下载截面。后加的运行时在续传时应作为新增文件下载。
  const added = new Set(['/mobile/frame-budget.js','/mobile/placements.js','/mobile/hand.js','/mobile/table.js','/mobile/post.js',
    '/src/game/phone-table.js','/src/game/round-state.js','/src/lib/collection.js',
    '/vault/src/crystal-hud.js','/vault/src/phone-prints.js',
    '/src/lib/render-quality.js','/vault/src/readiness.js',
    '/src/game/lobby.js','/src/game/lobby.css','/src/game/timing.js','/src/lib/album.js',
    '/src/lib/reward-lock.js','/src/lib/reward-lock.css','/vault/src/album.js','/vault/src/album.css']);
  const done = pack.files.filter(f => !added.has(f.url) && (!f.parts || f.url.startsWith('/assets/') ||
    f.url.startsWith('/mobile/bgm/') || f.url.endsWith('.glb') && f.url < '/mobile/models/0026.glb'));
  assert.equal(done.length,215);
  const installed = new Set();
  for (const f of done) {
    await cache.put(lib.key(f),new Response(read(f.url + (f.url.endsWith('/') ? 'index.html' : ''))));
    installed.add(f.url);
    for (const p of f.parts || []) installed.add(chunkURL(p));
  }
  for (const suffix of ['0026.glb','0039.glb','0059.glb']) {
    const p = file(suffix).parts[0];
    await cache.put(lib.partKey(p),new Response(read(chunkURL(p))));
    installed.add(chunkURL(p));
  }
  const before = await transfer.plan(cache,pack);
  assert.equal(before.count,215);
  assert.ok(before.bytes/pack.total > .39 && before.bytes/pack.total < .4);
  let received = 0;
  t.mock.method(globalThis,'fetch',async url => {
    const path = url.split('?')[0];
    pending.push(path);
    const data = read(path);
    received += data.length;
    return new Response(data);
  });
  assert.deepEqual(await transfer.run(cache,pack,{signal:new AbortController().signal}),[]);
  assert.ok(pending.every(p => !installed.has(p)));
  // 旧包只缺 placements.js。升级后还缺新增模块，分别计入请求预算。
  assert.ok(pending.filter(url => !added.has(url)).length <= 24);
  assert.ok(pending.length <= 24 + added.size);
  for (const url of added) assert.ok(pending.filter(p => p === url).length <= 1);
  assert.equal(received,before.remaining);
  assert.equal((await transfer.plan(cache,pack)).remaining,0);
});

test('合并清单拒绝重复条目、越界索引、无效哈希或不一致的总长度，并兼容旧清单', () => {
  const first = pack.bundles[0];
  assert.ok(lib.valid({...pack,bundles:undefined}));
  for (const bad of [{size: 3}, {hash:'../outside'}, {items:[]}, {items:[-1]}, {items:[pack.files.length]}])
    assert.ok(!lib.valid({...pack,bundles:[{...first,...bad}]}));
  assert.ok(!lib.valid({...pack,bundles:[first,first]}));
});
