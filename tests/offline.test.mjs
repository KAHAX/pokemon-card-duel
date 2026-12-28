import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildManifest } from '../scripts/build-offline.mjs';
import '../install/resources.js';

const lib = globalThis.DuelPack;
const read = path => readFileSync(new URL('..' + path, import.meta.url));
const manifest = JSON.parse(read('/mobile/resources.json'));
const files = new Map(manifest.files.map(file => [file.url, file]));
const dex = JSON.parse(read('/assets/data/pokedex.json'));
const digest = body => createHash('sha256').update(body).digest('hex');

test('离线清单与静态站点一致，包含三个页面和每一个手机模型', () => {
  const expected = buildManifest();
  assert.equal(manifest.version, expected.version, '请执行 npm run offline:build 后再提交');
  assert.deepEqual(manifest, expected);
  assert.equal(lib.valid(manifest), true);
  assert.equal(files.size, manifest.files.length);
  for (const url of ['/', '/dex/', '/vault/', '/install/', '/install/main.js', '/install/resources.js',
    '/mobile/frame-budget.js', '/assets/rank/joker-small.png', '/assets/rank/joker-big.png',
    '/mobile/placements.js', '/app.webmanifest', '/assets/data/pokedex.json', '/vendor/three/build/three.module.js',
    '/assets/models/0249.fly.json', '/assets/models/0250.fly.json']) assert.ok(files.has(url), url);
  for (const d of dex) {
    const num = String(d.num).padStart(4, '0');
    for (const path of ['art/' + num + '.webp', 'thumbs/' + num + '.webp', 'models/' + num + '.glb'])
      assert.ok(files.has('/mobile/' + path), path);
  }
  assert.equal(manifest.files.filter(f => f.type === 'model/gltf-binary').length, dex.length);
  assert.equal(manifest.files.filter(f => f.type === 'audio/mpeg').length, 5);
  assert.equal(manifest.files.filter(f => f.url.startsWith('/mobile/deck/')).length, 16);
  assert.equal(manifest.stamp, JSON.parse(read('/__site_stamp.json')).stamp);
});

test('启动地址、图标与实际尺寸均有效，缓存键兼容页面别名和模块版本', () => {
  const app = JSON.parse(read('/app.webmanifest'));
  assert.equal(app.display, 'standalone');
  for (const url of [app.start_url, '/dex/index.html?v=11','/vault/index.html?v=23','/index.html',
     '/dex','/install','/vault','/mobile/runtime.js?v=43']) {
    const path = lib.canonical(new URL(url, 'https://example.invalid/').pathname);
    assert.ok(files.has(path), path);
  }
  for (const icon of [...app.icons, {src: '/install/icon-180.png', sizes: '180x180'}]) {
    const img = read(icon.src);
    assert.equal(files.get(icon.src).type, 'image/png');
    assert.equal(img.readUInt32BE(16) + 'x' + img.readUInt32BE(20), icon.sizes);
  }
});

test('验证文件字节、哈希和换行，拒收伪装成模型的页面和损坏数据', async () => {
  const glb = files.get('/mobile/models/0644.glb');
  const body = read(glb.url);
  const res = await lib.verifiedResponse(new Response(body), glb);
  assert.equal(digest(new Uint8Array(await res.arrayBuffer())), glb.hash);
  assert.equal(res.headers.get('Content-Type'), 'model/gltf-binary');
  body[body.length - 1] ^= 0x01;
  await assert.rejects(lib.verifiedResponse(new Response(body), glb), /Integrity/);
  await assert.rejects(lib.verifiedResponse(new Response('<html>error</html>'), glb), /Integrity/);
  await assert.rejects(lib.verifiedResponse(new Response(null, {status: 404}), glb), /404/);
  const page = files.get('/');
  const text = read('/index.html').toString().replace(/\r?\n/g,'\r\n');
  const home = await lib.verifiedResponse(new Response(text), page);
  assert.equal(digest(await home.text()), page.hash);
});

test('断点续传复用已验证文件，升级时仅补缺失或有变更的项', async () => {
  const entries = [...files.values()];
  const keys = entries.map(file => lib.key(file));
  const cache = { keys: async () => keys.map(key => ({url: 'https://example.invalid' + key})) };
  const full = await lib.inventory(cache, manifest);
  assert.deepEqual(full, {missing: [], count: entries.length, bytes: manifest.total});
  const missing = files.get('/mobile/models/0644.glb');
  keys.splice(keys.indexOf(lib.key(missing)),1);
  const partial = await lib.inventory(cache, manifest);
  assert.deepEqual(partial.missing, [missing]);
  assert.equal(partial.bytes, manifest.total - missing.size);
  const changed = { ...files.get('/'), hash: 'e'.repeat(64) };
  const upgrade = {...manifest, files: entries.map(file => file.url === '/' ? changed : file)};
  assert.deepEqual((await lib.inventory(cache, upgrade)).missing, [changed,missing]);
});

test('iOS 音频首包、跳转、尾段及无效范围', async () => {
  const make = () => new Response('0123456789', {headers: {'Content-Type':'audio/mpeg', 'Content-Length':'10'}});
  for (const [range, content, seg] of [
    ['bytes=0-1','01','0-1'], ['bytes=3-','3456789','3-9'], ['bytes=1-3','123','1-3'],
    ['bytes=-2','89','8-9'], ['bytes=8-90','89','8-9']
  ]) {
    const res = await lib.ranged(make(), range);
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('Content-Range'), 'bytes ' + seg + '/10');
    assert.equal(res.headers.get('Content-Type'), 'audio/mpeg');
    assert.equal(res.headers.get('Content-Length'), String(content.length));
    assert.equal(await res.text(), content);
  }
  assert.equal((await lib.ranged(make(), 'bytes=10-')).status, 416);
  assert.equal((await lib.ranged(make(), 'bytes=7-2')).status, 416);
  assert.equal((await lib.ranged(make(), null)).status, 200);
});

test('离线包禁止外部 URL、路径回退、损坏的标识与错误总量', () => {
  for (const url of ['//bad.example/file', '/foo/../bar', 'https://bad.example/', '/assets/x?y']) {
    const files = [...manifest.files, { ...manifest.files[0], url }];
    assert.ok(!lib.valid({...manifest,files,total:manifest.total + files.at(-1).size}));
  }
  assert.ok(!lib.valid({...manifest, version: 'oops'}));
  assert.ok(!lib.valid({...manifest, total: manifest.total + 1}));
});
