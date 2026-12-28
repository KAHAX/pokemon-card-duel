import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { desktopGLTF, phoneGLTF, phoneImage, releaseModel, skipIdleTracks } from '../mobile/runtime.js';

import { placements } from '../mobile/placements.js';
import { PhoneFrames } from '../mobile/frame-budget.js';

test('手机在 60、90、120、144 Hz 设备上都按 60 帧预算调度，后台恢复不补帧', () => {
  for (const hz of [60,90,120,144]) {
    const budget = new PhoneFrames();
    let n = 0;
    for (let i = 0; i < hz * 2; i++) if (budget.due(i * 1000 / hz)) n++;
    assert.equal(n, 120);
    assert.ok(budget.due(5000));
    assert.ok(!budget.due(5002));
  }
});

test('单次卡顿不重建渲染缓冲区，持续过载会降级，恢复稳定后分级回升', () => {
  const budget = new PhoneFrames();
  const run = (dt,n) => { for(let i=0;i<n;i++) budget.sample(dt); };
  run(.19,1); run(.0167,50);
  assert.equal(budget.level,0);
  run(.033,32);
  assert.equal(budget.level,1);
  run(.060,26);
  assert.equal(budget.level,2);
  run(.0167,160);
  assert.equal(budget.level,2);
  run(.0167,520);
  assert.equal(budget.level,0);
});

const file = path => readFileSync(new URL('../' + path, import.meta.url));
const dex = JSON.parse(file('assets/data/pokedex.json'));
const glb = path => {
  const b = file(path);
  assert.equal(b.toString('ascii', 0, 4), 'glTF', path);
  assert.equal(b.readUInt32LE(4), 2);
  assert.equal(b.readUInt32LE(8), b.length);
  return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
};
function webp(path) {
  const b = file(path);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF', path);
  assert.equal(b.toString('ascii', 8, 12), 'WEBP', path);
  assert.equal(b.readUInt32LE(4) + 8, b.length, path);
}

test('手机模型保留每个角色的场景、网格、骨骼和动作，贴图均可独立解码', () => {
  const names = doc => doc.animations.map(a => a.name).sort();
  for (const d of dex) {
    const src = glb(d.model);
    const opt = glb(d.model.replace('assets/', 'mobile/'));
    for (const key of ['nodes', 'meshes', 'skins']) {
      assert.equal(opt[key].length, src[key].length, d.model + ' ' + key);
    }
    assert.deepEqual(names(opt), names(src), d.model);
    assert.ok(opt.images.length > 0);
    for (const img of opt.images) {
      assert.ok(['image/png', 'image/jpeg'].includes(img.mimeType), d.model);
      assert.ok(opt.bufferViews[img.bufferView]?.byteLength > 0, d.model);
    }
  }
});

test('只跳过全部动作都未改变的静止通道，保留最长轨道和每段动作的时长', () => {
  let skipped = 0;
  for (const {model} of dex) {
    const path = model.replace('assets/', 'mobile/');
    const doc = glb(path), data = file(path);
    const pose = doc.animations.map(clip => {
      const end = () => Math.max(...clip.channels.map(c => doc.accessors[clip.samplers[c.sampler].input].max[0]));
      return {end, duration:end(), count:clip.channels.length};
    });
    const at = data.byteOffset + 28 + data.readUInt32LE(12);
    skipIdleTracks(doc, data.buffer.slice(at, data.byteOffset + data.length));
    for (const [i, clip] of doc.animations.entries()) {
      assert.equal(pose[i].end(), pose[i].duration, clip.name);
      assert.ok(clip.channels.length > 0 && clip.channels.length <= pose[i].count);
      skipped += pose[i].count - clip.channels.length;
    }
  }
  assert.ok(skipped > 0);
});

test('每张卡的预计算轮廓、动作和空间尺寸对应实际的手机 GLB', () => {
  assert.equal(Object.keys(placements).length, dex.length);
  for (const {num, model} of dex) {
    const path = model.replace('assets/', 'mobile/');
    const fit = placements[num];
    assert.equal(fit.bytes, file(path).length, path);
    assert.equal(fit.box.length, 6);
    assert.equal(fit.cen.length, 3);
    assert.ok([...fit.box, ...fit.cen, fit.yaw].every(Number.isFinite));
    for (let k = 0; k < 3; k++) assert.ok(fit.box[k + 3] > fit.box[k], path);
    if (num === 249 || num === 250) {
      assert.equal(fit.clip, JSON.parse(file(model.replace('.glb', '.fly.json'))).name);
    } else {
      assert.ok(glb(path).animations.some(clip => clip.name === fit.clip), path);
    }
    const hull = Buffer.from(fit.hull, 'base64');
    assert.ok(hull.length >= 36 && hull.length % 12 === 0);
    for (let i = 0; i < hull.length; i += 4) assert.ok(Number.isFinite(hull.readFloatLE(i)), path);
  }
});

test('所有手机立绘、转盘头像、15 张牌面和牌背均完整', () => {
  for (const d of dex) {
    const name = String(d.num).padStart(4, '0') + '.webp';
    for (const folder of ['art', 'thumbs']) webp('mobile/' + folder + '/' + name);
  }
  for (const face of '2 3 4 5 6 7 8 9 10 J Q K A moon sun back'.split(' ')) {
    webp('mobile/deck/' + face + '.webp');
  }
});

test('局部贴图解码失败时只解析一次下载的数据，不让缺贴图的模型上场', async t => {
  let downloads = 0;
  let parses = 0;
  browser(t, async () => { downloads++; return fixture(); });
  const original = globalThis.createImageBitmap;
  globalThis.createImageBitmap = () => {};
  t.after(() => {
    if (original) globalThis.createImageBitmap = original;
    else delete globalThis.createImageBitmap;
  });
  class FakeGLTFLoader {
    register(plugin) { this.plugin = plugin; }
    async parseAsync(data) {
      ++parses;
      assert.equal(new DataView(data).getUint32(0, true), 0x46546c67);
      const materials = [{ map: { image: { width: 32 } } }, {}];
      const parser = {
        options: {}, associations: new Map([[materials[1], { materials: 0 }]]),
        json: { materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }] }
      };
      if (this.plugin) {
        this.plugin(parser);
        assert.equal(parser.textureLoader.constructor.name, 'TextureLoader');
        materials[1].map = { image: { width: 16 } };
      }
      return {parser, scene: {traverse(fn) {
        for (const material of materials) fn({isMesh: true, geometry:{attributes:{position:{}}}, material});
      }}};
    }
  }
  const model = await phoneGLTF(new FakeGLTFLoader(), '/assets/models/0644.glb');
  assert.ok(model.scene);
  assert.equal(downloads, 1);
  assert.equal(parses, 2);
});

function browser(t, fetchFn) {
  const orig = { fetch: globalThis.fetch, document: globalThis.document, Image: globalThis.Image };
  globalThis.document = { baseURI: 'https://example.invalid/vault/' };
  globalThis.fetch = fetchFn;
  t.after(() => Object.assign(globalThis, orig));
}

const fixture = () => new Response(file('mobile/models/0001.glb'));
const loader = {
  async parseAsync() {
    return { scene: { traverse(fn) {
      fn({ isMesh: true, geometry: { attributes: { position: {} } }, material: { map: { image: { width: 1 } } } });
    } } };
  },
};

test('电脑预载使用原模型，解析失败能重试，连续重开仅共享源文件', async t => {
  const urls = [];
  browser(t, async url => { urls.push(url); return fixture(); });
  const path = '/assets/models/0653.glb';
  await assert.rejects(desktopGLTF({ async parseAsync() { throw new Error('bad model'); } }, path), /bad model/);
  const a = await desktopGLTF(loader, path);
  const b = await desktopGLTF(loader, path);
  assert.notEqual(a.scene, b.scene);
  assert.deepEqual(urls, Array(2).fill('https://example.invalid' + path));
});

test('网络中断与截断的 GLB 都能重试，最终回退到原模型', async t => {
  const urls = [];
  browser(t, async url => {
    urls.push(url);
    if (urls.length === 1) throw new Error('connection interrupted');
    if (urls.length === 2) return new Response(file('mobile/models/0001.glb').subarray(0, 25));
    return fixture();
  });
  await phoneGLTF(loader, '/assets/models/0001.glb');
  assert.deepEqual(urls, ['/mobile/models/0001.glb', '/mobile/models/0001.glb',
    'https://example.invalid/assets/models/0001.glb']);
});

test('并发请求只下载一次，各页面独立持有模型实例', async t => {
  let requests = 0;
  browser(t, async () => { requests++; return fixture(); });
  const load = () => phoneGLTF(loader, '/assets/models/0004.glb');
  const [a, b] = await Promise.all([load(), load()]);
  const c = await load();
  assert.equal(requests, 1);
  assert.notEqual(a.scene, b.scene);
  assert.notEqual(a.scene, c.scene);
});

test('图鉴快速划走时取消下载，不重复请求或影响其他页面', async t => {
  let calls = 0;
  browser(t, async (_, {signal}) => {
    if (++calls > 1) return fixture();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  const controller = new AbortController();
  const first = phoneGLTF(loader, '/assets/models/0006.glb', controller.signal);
  const second = phoneGLTF(loader, '/assets/models/0006.glb');
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.ok((await second).scene);
  assert.equal(calls, 2);
});

test('立绘首次全路径失败后可重新加载，已成功的图片共用一次解码', async t => {
  browser(t);
  let online = false;
  let calls = 0;
  globalThis.Image = class {
    set src(path) {
      calls++;
      this.path = path;
      this.naturalWidth = online ? 384 : 0;
      queueMicrotask(() => online ? this.onload() : this.onerror());
    }
    removeAttribute() {}
  };
  const url = '/assets/official/0001.png';
  await assert.rejects(phoneImage(url));
  online = true;
  const [a, b] = await Promise.all([phoneImage(url), phoneImage(url)]);
  assert.equal(a, b);
  assert.equal(a.path, '/mobile/art/0001.webp');
  assert.equal(calls, 5);
});

test('模型回收只释放一次共享资源，不释放其他场景的材质', () => {
  const disposed = [];
  const resource = name => ({ dispose() { disposed.push(name); } });
  const tex = { ...resource('texture'), isTexture: true, image: { close() { disposed.push('bitmap'); } } };
  const mesh = { isMesh: true, skeleton: resource('skeleton'), geometry: resource('geometry'),
    material: [{ ...resource('own'), map: tex, emissiveMap: tex }, { ...resource('shared'), userData: { shared: true } }] };
  releaseModel({ traverse(fn) { fn(mesh); fn(mesh); } });
  assert.deepEqual(disposed.sort(), ['bitmap', 'geometry', 'own', 'skeleton', 'texture']);
});

import { runInNewContext } from 'node:vm';

test('iPhone 安全区、转屏和 Safari 工具栏变化共用同一触点映射', () => {
  const listeners = {};
  const target = () => ({
    addEventListener(name, fn) {listeners[name] = fn;},
    dispatchEvent(e) {listeners[e.type]?.();},
  });
  const visualViewport = {...target(), width:844, height:312, offsetLeft:0, offsetTop:3};
  const window = {...target(), innerWidth:844, innerHeight:390, visualViewport};
  // Separate event registries, as VisualViewport.resize is not window.resize.
  let resized;
  visualViewport.addEventListener = (type, fn) => { if(type==='resize') resized=fn; };
  const safe = {left:54,right:44,bottom:18,top:0};
  const root = {style:{setProperty(){}},classList:{add(){}}};
  const document = {documentElement:root,addEventListener(){}};
  class Element { getBoundingClientRect() { return this.rect; } }
  class Touch {
    get clientX(){return this.x;}
    get clientY(){return this.y;}
  }
  window.Touch = Touch;
  let raf;
  runInNewContext(readFileSync(new URL('../src/lib/mobile-landscape.js',import.meta.url),'utf8'), {
    window, document, Element, navigator:{userAgent:'iPhone'}, location:{hostname:'example.org'},
    Event, requestAnimationFrame(fn){raf=fn;return 1;},
    getComputedStyle(){return {getPropertyValue:key=>safe[key.slice(7)]+'px'};},
  });
  const near = (a,b) => assert.ok(Math.abs(a-b)<1.1, a+' / '+b);
  function verify(x,y,w,h,portrait) {
    const el = new Element();
    el.rect={left:x,top:y,right:x+w,bottom:y+h,width:w,height:h};
    const r = el.getBoundingClientRect();
    near(r.left,0); near(r.top,0); near(r.width,window.innerWidth); near(r.height,window.innerHeight);
    const touch=Object.assign(new Touch(),{x:x+w*.25,y:y+h*.5});
    near(touch.clientX,window.innerWidth*(portrait ? .5 : .25));
    near(touch.clientY,window.innerHeight*(portrait ? .75 : .5));
  }
  verify(54,3,746,294,false);
  visualViewport.height=370;
  resized();raf();
  verify(54,3,746,352,false);
  Object.assign(safe,{top:47,bottom:34,left:0,right:0});
  Object.assign(visualViewport,{width:390,height:778,offsetTop:0});
  resized();raf();
  verify(0,47,390,697,true);
});
