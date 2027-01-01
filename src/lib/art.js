// 立绘处理管线：官方图鉴立绘 → 角色颜色贴图 + 有向距离场(SDF) + 内部墨线
// 官方立绘的抗锯齿边缘是「黑色 + 半透明」的：直接按 alpha 抠图会在角色轮廓内留下一圈灰黑脏边。
// 这里用较高的 alpha 阈值确定轮廓（只保留实心像素），再把实心像素的颜色向外扩散（颜色外溢），
// 这样无论描边还是卡面合成，边缘都是干净的角色本色。
import * as THREE from '../../vendor/three/build/three.module.js';

export const ART_SIZE = globalThis.__PK_MOBILE_LANDSCAPE ? (globalThis.__PK_NATIVE ? 640 : 544) : 640;
const PAD = Math.round(ART_SIZE * 88 / 640); // 给描边留出的边距（像素）。视差位移较大，角色会滑到贴图边缘附近，需要足够的余量
const SOLID = 200; // alpha ≥ 该值的像素才算「实心」，参与轮廓

const imageCache = new Map();

export function loadImage(url) {
  if (globalThis.__PK_MOBILE_LANDSCAPE) {
    return import('../../mobile/runtime.js?v=44').then(({ phoneImage }) => phoneImage(url));
  }
  let p = imageCache.get(url);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      const timeout = setTimeout(() => { img.removeAttribute('src'); finish(false); }, 12000);
      img.onload = () => finish(img.naturalWidth > 0);
      img.onerror = () => finish(false);
      function finish(ok) {
        clearTimeout(timeout);
        img.onload = img.onerror = null;
        if (ok) resolve(img);
        else reject(new Error(`图片加载失败: ${url}`));
      }
      img.src = url;
    });
    imageCache.set(url, p);
    p.catch(() => { if (imageCache.get(url) === p) imageCache.delete(url); });
  }
  return p;
}

// 一维平方距离变换（Felzenszwalb & Huttenlocher），同时记录最近目标的下标
function dt1d(f, n, d, v, z, src) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let p = v[k];
    let s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
    while (s <= z[k]) {
      k--;
      p = v[k];
      s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
    src[q] = p;
  }
}

// 二维距离变换：返回每个像素到最近 target 像素的平方距离，以及最近 target 像素的下标
function edtSrc(mask, w, h, target) {
  const INF = 1e12;
  const n = w * h;
  const f = new Float64Array(n);
  for (let i = 0; i < n; i++) f[i] = mask[i] === target ? 0 : INF;
  const m = Math.max(w, h);
  const d = new Float64Array(m);
  const v = new Int32Array(m);
  const z = new Float64Array(m + 1);
  const a = new Float64Array(h);
  const b = new Float64Array(h);
  const sa = new Int32Array(h);
  const sb = new Int32Array(h);
  const srcY = new Int32Array(n);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) a[y] = f[y * w + x];
    dt1d(a, h, b, v, z, sb);
    for (let y = 0; y < h; y++) {
      f[y * w + x] = b[y];
      srcY[y * w + x] = sb[y];
    }
  }
  const c = new Float64Array(w);
  const e = new Float64Array(w);
  const sc = new Int32Array(w);
  const src = new Int32Array(n);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) c[x] = f[o + x];
    dt1d(c, w, e, v, z, sc);
    for (let x = 0; x < w; x++) {
      f[o + x] = e[x];
      src[o + x] = srcY[o + sc[x]] * w + sc[x];
    }
  }
  return { dist: f, src };
}

// 可分离 [1 2 1] 模糊
function blur121(src, w, h, passes = 1) {
  let cur = src;
  const out = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      tmp[o] = (cur[o] * 3 + cur[o + 1]) * 0.25;
      for (let x = 1; x < w - 1; x++) tmp[o + x] = (cur[o + x - 1] + 2 * cur[o + x] + cur[o + x + 1]) * 0.25;
      tmp[o + w - 1] = (cur[o + w - 2] + cur[o + w - 1] * 3) * 0.25;
    }
    // 水平遍已写进 tmp，垂直遍可以整行连续写，重复使用同一块内存。
    const last = (h - 1) * w;
    for (let x = 0; x < w; x++) {
      out[x] = (tmp[x] * 3 + tmp[x + w]) * 0.25;
      out[last+x] = (tmp[last+x-w] + tmp[last+x]*3) * 0.25;
    }
    for (let i = w; i < last; i++) {
      out[i] = (tmp[i-w] + 2 * tmp[i] + tmp[i+w]) * 0.25;
    }
    cur = out;
  }
  return cur;
}

const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * @param {HTMLImageElement} img 立绘原图
 * @param {{ sdfBlur?: number }} [opt] sdfBlur：距离场模糊遍数，只在诊断对比时改
 * @returns {{ colorData: Uint8Array, sdfData: Uint16Array, size: number, fit: {x:number,y:number,w:number,h:number} }}
 */
function prepareImage(img, opt = {}) {
  const S = ART_SIZE;
  const sdfBlur = opt.sdfBlur ?? 8; // 距离场模糊遍数（[1 2 1] 可分离，8 遍 ≈ σ 2 像素）
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;

  // 1) 找出立绘的不透明包围盒
  const src = document.createElement('canvas');
  src.width = sw;
  src.height = sh;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(img, 0, 0);
  const sd = sctx.getImageData(0, 0, sw, sh).data;
  let x0 = sw;
  let y0 = sh;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (sd[(y * sw + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0) {
    x0 = 0;
    y0 = 0;
    x1 = sw - 1;
    y1 = sh - 1;
  }
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const k = (S - PAD * 2) / Math.max(bw, bh);
  const dw = bw * k;
  const dh = bh * k;
  const dx = (S - dw) / 2;
  const dy = (S - dh) / 2;

  // 2) 等比缩放、居中
  const scaled = document.createElement('canvas');
  scaled.width = S;
  scaled.height = S;
  const cctx = scaled.getContext('2d', { willReadFrequently: true });
  cctx.imageSmoothingEnabled = true;
  cctx.imageSmoothingQuality = 'high';
  cctx.drawImage(src, x0, y0, bw, bh, dx, dy, dw, dh);
  const data = cctx.getImageData(0, 0, S, S).data;
  if (globalThis.__PK_MOBILE_LANDSCAPE) {
    src.width = src.height = scaled.width = scaled.height = 1;
  }
  return { data, dx, dy, dw, dh, sdfBlur, size: S };
}

function processImage({ data, dx, dy, dw, dh, sdfBlur, size: S }) {
  const n = S * S;

  // 3) 实心遮罩：只有实心像素参与取色（颜色外溢），半透明的黑色抗锯齿边被排除在外
  const solid = new Uint8Array(n);
  let solidCount = 0;
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] >= SOLID) {
      solid[i] = 1;
      solidCount++;
    }
  }
  if (solidCount < 16) {
    // 兜底：整张图都没有实心像素时退回较低的阈值
    for (let i = 0; i < n; i++) solid[i] = data[i * 4 + 3] >= 40 ? 1 : 0;
  }

  // 4) 有向距离场 + 最近实心像素（用于颜色外溢）
  const out = edtSrc(solid, S, S, 1);
  const inn = edtSrc(solid, S, S, 0);
  let sdf = new Float32Array(n);
  for (let i = 0; i < n; i++) sdf[i] = Math.sqrt(out.dist[i]) - Math.sqrt(inn.dist[i]);
  // 二值遮罩的距离场带着像素台阶：一条近乎竖直的边就是「每隔十几像素跳一格」，
  // 等值线（描边就是沿等值线往外扩）会把这个台阶原样复制出来，看上去坑坑洼洼。
  // 把距离场本身模糊到 σ≈2 像素，等值线就是平滑曲线；代价是窄于 3 像素的细枝会被抹掉。
  // （试过先把遮罩模糊再取阈值：重新二值化之后台阶又回来了，没用。）
  sdf = blur121(sdf, S, S, sdfBlur);

  // 5) 颜色外溢：非实心像素取最近实心像素的颜色，整张颜色贴图不再有黑边
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const s = solid[i] ? i : out.src[i];
    rgb[i * 3] = data[s * 4];
    rgb[i * 3 + 1] = data[s * 4 + 1];
    rgb[i * 3 + 2] = data[s * 4 + 2];
  }

  // 6) 内部墨线：只找「比周围明显更暗」的像素（原有线稿），不再对任何颜色边缘都压暗
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = (0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]) / 255;
  const bl = blur121(lum, S, S, 3);
  let ink = new Float32Array(n);
  for (let i = 0; i < n; i++) ink[i] = sstep(0.07, 0.24, bl[i] - lum[i]) * sstep(-1.5, -4.0, sdf[i]);
  ink = blur121(ink, S, S, 1);

  // 7) 打包：颜色 RGBA8（行序翻转以匹配 DataTexture），SDF / 墨线 RG16F
  const toHalf = THREE.DataUtils.toHalfFloat;
  const colorData = new Uint8Array(n * 4);
  const sdfData = new Uint16Array(n * 2);
  for (let y = 0; y < S; y++) {
    const srcRow = y * S;
    const dstRow = (S - 1 - y) * S;
    for (let x = 0; x < S; x++) {
      const s = srcRow + x;
      const d = dstRow + x;
      colorData[d * 4] = rgb[s * 3];
      colorData[d * 4 + 1] = rgb[s * 3 + 1];
      colorData[d * 4 + 2] = rgb[s * 3 + 2];
      colorData[d * 4 + 3] = 255;
      const v = Math.max(-60, Math.min(60, sdf[s]));
      sdfData[d * 2] = toHalf(v);
      sdfData[d * 2 + 1] = toHalf(ink[s]);
    }
  }

  return { colorData, sdfData, size: S, fit: { x: dx, y: dy, w: dw, h: dh } };
}

export function buildCharArt(img, opt) {
  return processImage(prepareImage(img, opt));
}

// Keep canvas image resampling identical. Only the per-pixel work runs off-thread.
let worker, workerFailed = false, serial = 0;
const jobs = new Map();
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data: { id, pixels } }) => {
    const art = processImage(pixels);
    self.postMessage({ id, art }, [art.colorData.buffer, art.sdfData.buffer]);
  };
}
function stopWorker() {
  workerFailed = true;
  worker?.terminate();
  worker = null;
  for (const resolve of jobs.values()) resolve(null);
  jobs.clear();
}
export async function buildCharArtAsync(img) {
  if (!workerFailed && typeof Worker !== 'undefined') {
    try {
      if (!worker) {
        worker = new Worker(import.meta.url, { type: 'module', name: 'card-art' });
        worker.onmessage = ({ data: { id, art } }) => {
          jobs.get(id)?.(art);
          jobs.delete(id);
        };
        worker.onerror = worker.onmessageerror = stopWorker;
      }
      const pixels = prepareImage(img);
      const art = await new Promise(resolve => {
        const id = ++serial;
        const timer = setTimeout(stopWorker, 5000);
        jobs.set(id, value => { clearTimeout(timer); resolve(value); });
        worker.postMessage({ id, pixels }, [pixels.data.buffer]);
      });
      if (art) return art;
    } catch { stopWorker(); }
  }
  return buildCharArt(img);
}

export function makeCharTextures(art, maxAniso = 4) {
  const color = new THREE.DataTexture(art.colorData, art.size, art.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  color.colorSpace = THREE.SRGBColorSpace;
  color.anisotropy = maxAniso;
  color.generateMipmaps = true;
  color.minFilter = THREE.LinearMipmapLinearFilter;
  color.magFilter = THREE.LinearFilter;
  color.wrapS = THREE.ClampToEdgeWrapping;
  color.wrapT = THREE.ClampToEdgeWrapping;
  color.needsUpdate = true;

  const sdf = new THREE.DataTexture(art.sdfData, art.size, art.size, THREE.RGFormat, THREE.HalfFloatType);
  sdf.generateMipmaps = false;
  sdf.minFilter = THREE.LinearFilter;
  sdf.magFilter = THREE.LinearFilter;
  sdf.wrapS = THREE.ClampToEdgeWrapping;
  sdf.wrapT = THREE.ClampToEdgeWrapping;
  sdf.needsUpdate = true;
  return { color, sdf };
}
