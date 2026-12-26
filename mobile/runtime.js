// Only imported by the phone layout. Share the small source files, never live
// objects, skeletons or GPU textures between different Three.js scenes.
const images = new Map();
const models = new Map();
const waiting = new Map();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function remember(cache, key, value, limit) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value);
  return value;
}

function imageOnce(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    const timer = setTimeout(() => finish(false), 5500);
    function finish(ok) {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      if (ok && img.naturalWidth > 0) resolve(img);
      else {
        img.removeAttribute('src');
        reject(new Error('Cannot decode ' + url));
      }
    }
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = url;
  });
}

export function phoneImage(source) {
  const url = new URL(source, document.baseURI);
  const key = url.href;
  if (images.has(key)) return remember(images, key, images.get(key), 12);
  const match = url.pathname.match(/\/assets\/official\/(\d+)\.png$/);
  const primary = match ? '/mobile/art/' + match[1] + '.webp' : key;
  const task = (async () => {
    try { return await imageOnce(primary); } catch {}
    await delay(140);
    try { return await imageOnce(primary); } catch (error) {
      if (!match) throw error;
    }
    try { return await imageOnce(key); }
    catch { return imageOnce('/mobile/thumbs/' + match[1] + '.webp'); }
  })();
  task.catch(() => { if (images.get(key) === task) images.delete(key); });
  return remember(images, key, task, 12);
}

// The DOM hand, the opponent fans and the table reuse the very same response.
// An object URL also works when the origin sends no-store on every request.
async function deckFace(path) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5500);
  let url;
  try {
    const res = await fetch(path, { signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    url = URL.createObjectURL(await res.blob());
    return await imageOnce(url);
  } catch {
    if (url) URL.revokeObjectURL(url);
    return phoneImage(path);
  } finally {
    clearTimeout(timer);
  }
}

export async function phoneDeck(defs, progress, THREE) {
  const faces = new Map();
  const jobs = [...defs, { key: 'back' }];
  let done = 0;
  async function load() {
    while (jobs.length) {
      const def = jobs.shift();
      const key = def.key;
      const name = ({ '月': 'moon', '日': 'sun' })[key] || key;
      const img = await deckFace('/mobile/deck/' + name + '.webp');
      const texture = new THREE.Texture(img);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 2;
      texture.needsUpdate = true;
      faces.set(key, { canvas: img, texture, dataUrl: img.src });
      if (def.card) progress?.(++done, defs.length, def);
    }
  }
  const results = await Promise.allSettled(Array.from({ length: 5 }, load));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) {
    for (const face of faces.values()) {
      face.texture.dispose();
      if (face.dataUrl.startsWith('blob:')) URL.revokeObjectURL(face.dataUrl);
    }
    throw failure.reason;
  }
  const back = faces.get('back');
  faces.delete('back');
  return { faces, back };
}

async function fetchBytes(url, signal) {
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  const timer = setTimeout(cancel, 9000);
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const bytes = await r.arrayBuffer();
    const view = new DataView(bytes);
    if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67 ||
        view.getUint32(8, true) !== bytes.byteLength) throw new Error('Incomplete GLB');
    return bytes;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

function modelBytes(url, signal) {
  const stored = models.get(url);
  if (stored) return remember(models, url, stored, 4);
  // A cancelled gallery swipe must never cancel a request in another scene.
  if (!signal && waiting.has(url)) return waiting.get(url);
  const load = fetchBytes(url, signal).then(bytes => remember(models, url, bytes, 4));
  if (!signal) {
    waiting.set(url, load);
    const clear = () => waiting.delete(url);
    load.then(clear, clear);
  }
  return load;
}

// A browser can resolve a GLTF despite a failed embedded image. Check the
// materials actually used by each mesh, including small eye and face meshes.
function completeModel(gltf) {
  const materials = gltf.parser?.json?.materials;
  let seen = 0, mapped = false, missing = false;
  gltf.scene.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    seen++;
    for (const material of [o.material].flat()) {
      const index = gltf.parser?.associations?.get(material)?.materials;
      const expectsColor = materials?.[index]?.pbrMetallicRoughness?.baseColorTexture;
      if (material?.map?.image?.width > 0) mapped = true;
      else if (expectsColor) missing = true;
    }
  });
  return seen > 0 && !missing && (mapped || !materials?.some(m => m.pbrMetallicRoughness?.baseColorTexture));
}

async function parseModel(loader, data, signal) {
  async function decode(parser) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const gltf = await parser.parseAsync(data, '');
    if (!signal?.aborted && completeModel(gltf)) return gltf;
    releaseModel(gltf.scene);
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    throw new Error('Incomplete model or missing textures');
  }
  try { return await decode(loader); }
  catch (err) {
    if (signal?.aborted || !loader.register || !globalThis.createImageBitmap) throw err;
    // Reuse the exact GLB bytes, but let an HTML image element decode its
    // embedded textures. Use a fresh parser so concurrent loads are untouched.
    const { TextureLoader } = await import('../vendor/three/build/three.module.js');
    const alternate = new loader.constructor(loader.manager);
    alternate.register(parser => {
      parser.textureLoader = new TextureLoader(parser.options.manager);
      return { name: 'DuelHTMLTexture' };
    });
    return decode(alternate);
  }
}

export async function phoneGLTF(loader, source, signal) {
  const src = new URL(source, document.baseURI);
  const small = src.pathname.replace('/assets/models/', '/mobile/models/');
  const urls = [small, small, src.href];
  let last;
  for (const url of urls) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    try {
      const data = await modelBytes(url, signal);
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      // Each consumer owns its GLTF instance and may dispose it independently.
      return await parseModel(loader, data, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      models.delete(url);
      last = err;
      if (url !== src.href) await delay(180);
    }
  }
  throw last;
}

// Only call this on a model that has left the scene, not on a shared card.
export function releaseModel(root) {
  const garbage = new Set();
  const bitmaps = new Set();
  root.traverse(o => {
    if (!o.isMesh) return;
    garbage.add(o.geometry);
    if (o.skeleton) garbage.add(o.skeleton);
    for (const m of [o.material].flat()) {
      if (!m || m.userData?.shared) continue;
      garbage.add(m);
      for (const t of Object.values(m)) if (t?.isTexture && !t.isRenderTargetTexture) {
        garbage.add(t);
        if (t.image?.close) bitmaps.add(t.image);
      }
    }
  });
  for (const x of garbage) x?.dispose?.();
  for (const b of bitmaps) b.close();
}
