// 3D 舞台：黄金时刻暖光 + 电光蓝轮廓光 + 暖雾微尘 + 竖向滚动舞台
import * as THREE from 'three';
import { sfx } from '../../src/lib/sfx.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createRenderQuality, touchRenderer } from '../../src/lib/render-quality.js?v=52';

const TIER_SCALE = { S: 1, M: 2, L: 3 };
// 模型在画面高度里的占比：相机按模型包围球自动拉近/拉远，
// 小体型不再缩成一团，大体型仍然略大一点，1:2:3 的层级还读得出来
const TIER_FILL = { S: 0.62, M: 0.64, L: 0.7 };
const YAW = -0.6;              // 侧面角度：不正对镜头
const ELEV = 0.2;              // 相机俯角（弧度）
const FOV = 30;

// 上一只宝可梦的顶点会不会进画面，只跟 y - K*depth 有关（depth 是顶点朝相机方向的水平坐标）：
// 把透视投影展开后，“落在画面下沿以下”等价于 spacing > (y - K*depth) - lookY + A*dist，
// 其中 K、A 只取决于相机俯角 el（视场固定）：
//   A = cos(el) - sin(el)*TAN_V，K = (sin(el) + cos(el)*TAN_V)/A，A_ = TAN_V/A
// 拖拽会改俯角，所以这两个系数是运行时按当前 el 算的；下面这组是默认俯角下的值。
const TAN_V = Math.tan((FOV * Math.PI) / 360);
const CEIL_DEN = Math.cos(ELEV) - Math.sin(ELEV) * TAN_V;
const CEIL_K = (Math.sin(ELEV) + Math.cos(ELEV) * TAN_V) / CEIL_DEN;
const CEIL_A = TAN_V / CEIL_DEN;

// 预采样：depth = x*sin(φ) + z*cos(φ)，φ = 镜头偏航 - 模型侧面角，
// 所以 y - K*depth = u*x + w*z + y，其中 u = K*sin(φ)、w = K*cos(φ)。
// 拖拽范围内 u∈[0.02,0.87]、w∈[0.13,0.95]，按一张 4×4 的网格存下 max(u*x + w*z + y)。
// 支撑函数 max(线性函数) 是凸的：网格内任一点的值不超过所在格子四角的值的最大值，
// 所以运行时取四角最大即可保证不出画（保守），落在格点上时就是精确值。
// 第二个格点正好是默认镜头（偏航 0、俯角 ELEV），保证默认取景不被这个保守估计撑大。
const CEIL_U = [0, CEIL_K * Math.sin(-YAW), 0.56, 0.87];
const CEIL_W = [0.12, CEIL_K * Math.cos(-YAW), 0.69, 0.96];
function ceilAt(samples, u, w) {
  if (!samples || !samples.length) return 0;
  const nu = CEIL_U.length, nw = CEIL_W.length;
  let iu = 0;
  while (iu < nu - 2 && CEIL_U[iu + 1] < u) iu++;
  let iw = 0;
  while (iw < nw - 2 && CEIL_W[iw + 1] < w) iw++;
  // 贴着格点时只取那一行/那一列，避免把邻格的值算进来
  const uNear = Math.abs(u - CEIL_U[iu]) < 1e-5 ? 0 : (Math.abs(u - CEIL_U[iu + 1]) < 1e-5 ? 1 : -1);
  const wNear = Math.abs(w - CEIL_W[iw]) < 1e-5 ? 0 : (Math.abs(w - CEIL_W[iw + 1]) < 1e-5 ? 1 : -1);
  let best = -Infinity;
  for (let a = 0; a <= 1; a++) {
    if (uNear >= 0 && uNear !== a) continue;
    for (let b = 0; b <= 1; b++) {
      if (wNear >= 0 && wNear !== b) continue;
      const v = samples[(iu + a) * nw + iw + b];
      if (v > best) best = v;
    }
  }
  return best === -Infinity ? 0 : best;
}

const mod = (v, n) => ((v % n) + n) % n;
const wrapDiff = (d, n) => mod(d + n / 2, n) - n / 2;
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const padNum = (n) => String(n).padStart(4, '0');

// 个别动作会把模型带出画面（飞起来、跳得太高），按图鉴编号排除；其余动作照常轮换
const ACTION_SKIP = {
  '0129': /idle0[12]/,  // 鲤鱼王：idle01 整个跳出画面上沿；idle02 沉进地面 0.17，托起来又顶出画面
  '0151': /idle02/,   // 梦幻：飘出画面上沿
  '0249': /idle02/,   // 洛奇亚：俯冲时既出画又扎进地面
  '0250': /idle02/,   // 凤王：同上
  '0494': /wait01/,   // 比克提尼：飞天
  '0609': /idle02/,   // 水晶灯火灵：飘出画面上沿
};

// 火焰/发光部件：让材质自发光，Bloom 才会把它晕开。
// 强度别太高：1.5 以上火焰整片会被色调映射洗成白色，看不出本来的蓝紫色
const MAT_EMISSIVE = {
  '0609': [{ mat: /fire/i, intensity: 1.25 }],
};

const _pv = new THREE.Vector3();   // 探针测量用的临时向量

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.3, 'rgba(255,255,255,0.42)');
  grd.addColorStop(0.65, 'rgba(255,255,255,0.1)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeFloorAlpha() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grd.addColorStop(0, '#fff');
  grd.addColorStop(0.55, '#fff');
  grd.addColorStop(0.85, '#555');
  grd.addColorStop(1, '#000');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

// 背景光晕：很大一块柔和的径向渐变，染成当前角色的主色
function makeHaloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(256, 256, 0, 256, 256, 256);
  grd.addColorStop(0, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.22, 'rgba(255,255,255,0.45)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.14)');
  grd.addColorStop(0.8, 'rgba(255,255,255,0.03)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 光柱：横向柔边 + 纵向衰减
function makeBeamTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  const gx = g.createLinearGradient(0, 0, 256, 0);
  gx.addColorStop(0, 'rgba(255,255,255,0)');
  gx.addColorStop(0.5, 'rgba(255,255,255,1)');
  gx.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gx;
  g.fillRect(0, 0, 256, 512);
  g.globalCompositeOperation = 'destination-in';
  const gy = g.createLinearGradient(0, 0, 0, 512);
  gy.addColorStop(0, 'rgba(0,0,0,1)');
  gy.addColorStop(0.5, 'rgba(0,0,0,0.55)');
  gy.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gy;
  g.fillRect(0, 0, 256, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 条状光影（百叶窗/窗格）：给地面那层光带用。
// 贴图必须能无缝平铺（会随时间平移）：条带画成水平的、且全部落在 [0, S) 之内不跨边界，
// 上下左右任意平铺都不会出现接缝。斜向由铺在地上的那层网格自己旋转得到。
function makeGoboTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  // 宽窄不一的条：粗的亮、细的淡，像真的百叶窗；首尾留黑隙，周期正好是贴图边长
  const bars = [[18, 46, 1.0], [104, 26, 0.6], [168, 54, 1.0], [252, 22, 0.5], [306, 48, 1.0], [384, 26, 0.58], [436, 52, 0.96]];
  bars.forEach(([y, h, k]) => {
    const grd = g.createLinearGradient(0, y, 0, y + h);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.28, `rgba(255,255,255,${0.85 * k})`);
    grd.addColorStop(0.72, `rgba(255,255,255,${0.85 * k})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, y, S, h);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// 个别资产的眼睛贴图把瞳孔画成了白色（虹膜是彩色的，瞳孔位置却是一块近白）。
// 运行时把「被虹膜包围的近白像素」改回深色；眼白（周围没有虹膜）不动。
// 按图鉴编号启用：确认哪只的眼睛有这个问题就加哪只，别全量套用（正常的高光点也会被改黑）。
const EYE_FIX = {
  '0001': { pupil: [255, 255, 255], iris: [206, 62, 70], irisMix: 0.72 },   // 妙蛙种子：白色瞳孔
};

function fixEyeTexture(tex, cfg) {
  const img = tex && tex.image;
  if (!img || !img.width) return null;
  const W = img.width, H = img.height;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const id = g.getImageData(0, 0, W, H);
  const d = id.data;
  const pupil = cfg.pupil;
  const nearWhite = (i) => d[i + 3] > 128 && d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200;
  // 贴图的黑底/透明区：眼白是挨着它结束的，瞳孔则整圈都被虹膜（及抗锯齿的浅色过渡）包住
  const isBackdrop = (i) => d[i + 3] <= 128 || Math.max(d[i], d[i + 1], d[i + 2]) < 40;
  // 按连通域处理：瞳孔是被虹膜整圈包住的白色块；眼白有一侧挨着黑底，不会被误改
  const N = W * H;
  const seen = new Uint8Array(N);
  const stack = [];
  const regions = [];
  for (let p = 0; p < N; p++) {
    if (seen[p] || !nearWhite(p * 4)) continue;
    const cells = [];
    let backEdge = 0, edge = 0;
    stack.push(p);
    seen[p] = 1;
    while (stack.length) {
      const q = stack.pop();
      cells.push(q);
      const x = q % W, y = (q / W) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) { edge++; backEdge++; continue; }
        const nq = ny * W + nx;
        if (seen[nq]) continue;
        if (nearWhite(nq * 4)) { seen[nq] = 1; stack.push(nq); }
        else { edge++; if (isBackdrop(nq * 4)) backEdge++; }
      }
    }
    regions.push({ cells, backEdge, edge });
  }
  let changed = 0;
  for (const r of regions) {
    // 边界几乎碰不到黑底 → 这是虹膜里面的白（瞳孔），不是眼白
    if (r.edge > 0 && r.backEdge / r.edge < 0.1) {
      for (const q of r.cells) {
        const i = q * 4;
        d[i] = pupil[0]; d[i + 1] = pupil[1]; d[i + 2] = pupil[2]; d[i + 3] = 255;
        changed++;
      }
    }
  }
  if (!changed && !cfg.iris) return null;
  // 虹膜偏淡：把有色相的像素往目标色靠（保留明暗），眼白和黑底不动
  if (cfg.iris) {
    const k = cfg.irisMix ?? 0.7;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] <= 128) continue;
      const mx = Math.max(d[i], d[i + 1], d[i + 2]);
      const mn = Math.min(d[i], d[i + 1], d[i + 2]);
      if (mx - mn < 20) continue;
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3 / 255;
      d[i] = Math.min(255, d[i] * (1 - k) + cfg.iris[0] * l * k);
      d[i + 1] = Math.min(255, d[i + 1] * (1 - k) + cfg.iris[1] * l * k);
      d[i + 2] = Math.min(255, d[i + 2] * (1 - k) + cfg.iris[2] * l * k);
    }
  }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = tex.flipY;          // UV 的 v 方向必须跟原贴图一致，否则图像会上下颠倒
  t.wrapS = tex.wrapS;
  t.wrapT = tex.wrapT;
  t.anisotropy = tex.anisotropy;
  return { texture: t, changed };
}

// 材质表面处理：边缘光 + 条状光影。
// 原来的材质只有贴图 + 漫反射，边缘和暗部糊成一片，轮廓立不起来；受光也是均匀的一块。
// 所有材质共用同一组 uniform，update() 里改一次时间，全部材质同步。
const RIM_WARM = new THREE.Color(0xffb072);
const RIM_COOL = new THREE.Color(0x4aa8ff);
const SURFACE_UNIFORMS = {
  uRimWarm: { value: RIM_WARM },
  uRimCool: { value: RIM_COOL },
  uRimStrength: { value: 0.42 },
  uStreakColor: { value: new THREE.Color(0xffc98e) },
  uStreakStrength: { value: 0.6 },
  uStreakTime: { value: 0 },
  // 条带光从左上方来（和主光同侧，但更高、更斜）
  uStreakDir: { value: new THREE.Vector3(-0.42, 0.74, 0.52).normalize() },
  // 闪光宝可梦实时炫彩菲涅尔描边开关（0=普通，1=闪光）
  uShiny: { value: 0 },
  uShinyTime: { value: 0 },
};

function injectSurface(m) {
  if (!m || m.userData.surfaceInjected || !m.isMeshStandardMaterial) return;
  m.userData.surfaceInjected = true;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, SURFACE_UNIFORMS);
    // 条带直接用内置的 vViewPosition（= -mvPosition.xyz）算，不自己注入世界坐标 varying：
    // 自己在顶点着色器里加的 varying 在这套管线里拿到的是常量，条带会退化成整体变亮
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uRimWarm;
        uniform vec3 uRimCool;
        uniform float uRimStrength;
        uniform vec3 uStreakColor;
        uniform float uStreakStrength;
        uniform float uStreakTime;
        uniform vec3 uStreakDir;
        uniform float uShiny;
        uniform float uShinyTime;
        float dexStarHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float dexStar4Layer(vec2 uv, float scale, float t){
          vec2 g = uv * scale;
          vec2 id = floor(g);
          vec2 f = fract(g) - 0.5;
          float h1 = dexStarHash(id + 13.7);
          float h2 = dexStarHash(id + 41.3);
          float h3 = dexStarHash(id + 79.1);
          if (h3 < 0.62) return 0.0;
          vec2 off = (vec2(h1, h2) - 0.5) * 0.42;
          float sz = 0.55 + 0.55 * h1;
          vec2 d = (f - off) / sz;
          float core = exp(-dot(d, d) * 185.0);
          float armH = exp(-abs(d.y) * 36.0) * exp(-abs(d.x) * 5.2);
          float armV = exp(-abs(d.x) * 36.0) * exp(-abs(d.y) * 5.2);
          vec2 toWall = 0.5 - abs(f);
          float win = smoothstep(0.0, 0.17, toWall.x) * smoothstep(0.0, 0.17, toWall.y);
          float tw = pow(0.5 + 0.5 * sin(t * (2.6 + h2 * 3.4) + h3 * 42.0), 4.0);
          return (core * 1.45 + (armH + armV) * 0.92) * win * tw;
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 rimN = normalize( normal );
          vec3 rimV = normalize( vViewPosition );
          float ndv = clamp( dot( rimN, rimV ), 0.0, 1.0 );
          // 边缘光：轮廓那一圈发亮，朝上偏暖、朝下偏冷
          float rimF = pow( 1.0 - ndv, 3.2 );
          vec3 rimC = mix( uRimCool, uRimWarm, clamp( rimN.y * 0.5 + 0.5, 0.0, 1.0 ) );
          outgoingLight += rimC * rimF * uRimStrength;
          // 条状光影：沿一个斜方向切出明暗相间的光带，只作用在朝向光源的面上。
          float sBand = sin( dot( -vViewPosition, vec3( 0.62, 0.74, 0.26 ) ) * 1.6 - uStreakTime * 0.12 );
          float band = smoothstep( 0.35, 0.8, sBand * 0.5 + 0.5 );
          vec3 streakL = normalize( ( viewMatrix * vec4( uStreakDir, 0.0 ) ).xyz );
          float facing = clamp( dot( rimN, streakL ), 0.0, 1.0 );
          outgoingLight *= 1.0 - 0.34 * ( 1.0 - band ) * facing;
          outgoingLight += ( diffuseColor.rgb * 0.85 + 0.05 ) * uStreakColor * band * facing * uStreakStrength;
          // 闪光宝可梦专属：炫彩菲涅尔描边 + 身躯双道流动炫彩流光（保留原色与暗色瞳孔）
          if ( uShiny > 0.001 ) {
            float sF = 1.0 - ndv;
            float sRimOuter = smoothstep( 0.42, 0.86, sF );
            float sRimSoft = pow( sF, 2.2 );
            float sPhase = atan( rimN.y, rimN.x ) * 1.2 + vViewPosition.y * 1.6 - uShinyTime * 2.1;
            vec3 sPrism = 0.56 + 0.44 * cos( sPhase + vec3( 0.0, 2.094, 4.188 ) );
            vec3 sWhite = vec3( 1.0, 0.99, 0.97 );
            float sSheen = 0.84 + 0.16 * sin( vViewPosition.y * 7.2 - uShinyTime * 3.6 );
            outgoingLight += mix( sPrism, sWhite, 0.28 * sRimOuter )
              * ( sRimOuter * 1.48 + sRimSoft * 0.60 ) * sSheen * uShiny;
            float bodyLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
            float eyeKeep = 0.28 + 0.72 * smoothstep( 0.04, 0.26, bodyLum );
            float fCoord1 = dot( -vViewPosition, normalize( vec3( 0.58, 0.76, 0.30 ) ) ) * 1.45 - uShinyTime * 1.3;
            float fWave1 = 0.5 + 0.5 * sin( fCoord1 );
            float flowSoft = pow( fWave1, 5.0 );
            float flowCore = pow( fWave1, 20.0 );
            float fCoord2 = dot( -vViewPosition, normalize( vec3( -0.62, 0.66, 0.42 ) ) ) * 1.95 + uShinyTime * 0.95;
            float flowThin = pow( 0.5 + 0.5 * sin( fCoord2 ), 16.0 );
            vec3 flowCol1 = 0.58 + 0.42 * cos( fCoord1 * 1.2 + rimN.x * 1.8 + vec3( 0.0, 2.094, 4.188 ) );
            vec3 flowCol2 = 0.58 + 0.42 * cos( fCoord2 * 1.4 - rimN.y * 1.6 + vec3( 1.0, 3.1, 5.2 ) );
            float bodyFacing = 0.38 + 0.62 * ndv;
            vec2 starUv = -vViewPosition.xy + vec2( 0.0, -uShinyTime * 0.10 );
            float star4 = dexStar4Layer( starUv, 4.8, uShinyTime ) + dexStar4Layer( starUv + vec2( 3.1, 1.7 ), 7.6, uShinyTime * 1.25 ) * 0.78;
            outgoingLight += ( flowCol1 * ( flowSoft * 0.30 + flowCore * 0.44 )
              + mix( flowCol2, sWhite, 0.45 ) * flowThin * 0.28
              + sWhite * flowCore * 0.20
              + mix( sWhite, flowCol1, 0.28 ) * star4 * ( 0.36 + 0.85 * flowSoft ) * 0.82 ) * bodyFacing * eyeKeep * uShiny;
            outgoingLight += sPrism * pow( max( 0.0, dot( rimN, normalize( rimV + vec3( 0.35, 0.65, 0.65 ) ) ) ), 18.0 ) * 0.20 * eyeKeep * uShiny;
          }
        }
        #include <opaque_fragment>`
      );
  };
  m.customProgramCacheKey = () => 'surface-v10-shiny-star4';
  m.needsUpdate = true;
}

export class Stage {
  constructor(canvas, data) {
    this.data = data;
    this.stages = new Map();     // index -> { group, mixer, holder, item }
    this.loading = new Map();
    this.loader = new GLTFLoader();
    this.texLoader = new THREE.TextureLoader();
    this.pos = 0;
    this.mouse = new THREE.Vector2(0, 0);
    this.mouseTarget = new THREE.Vector2(0, 0);
    this.camDist = 6;
    this.spacing = 4;              // 舞台间距（平滑跟随，避免加载/卸载时跳变）
    // 左键拖拽的镜头偏移（弧度）：松手后保持，换一只宝可梦时回正
    this.orbit = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0, dragging: false };
    this.pendingAction = -1;       // 刚切到的那只：到位后做一次动作

    const isMobile = touchRenderer;
    this.isMobile = isMobile;
    this.quality = createRenderQuality('dex');
    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: !isMobile, powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(this.quality.ratio(innerWidth, innerHeight, globalThis.__PK_MOBILE_LANDSCAPE ? this._phoneRatio() : undefined));
    renderer.shadowMap.enabled = !isMobile;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x06070c);
    scene.fog = new THREE.FogExp2(0x0a0908, 0.042);
    this.scene = scene;

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 120);
    this.lookAt = new THREE.Vector3(0, 1.0, 0);
    this.camera.position.set(0, 3.0, 10.8);
    this.camera.lookAt(this.lookAt);

    // 滚动容器：所有舞台都跟着 pos 走
    this.scroll = new THREE.Group();
    scene.add(this.scroll);

    this._buildEnv();
    this._buildLights();
    this._buildDust();
    // 背景层：幕布 + 光晕 + 光柱，整体跟着相机距离缩放
    this.back = new THREE.Group();
    scene.add(this.back);
    this._buildBackdrop();
    this._buildDecor();
    this._buildShinyFx();
    this.shinyMode = false;
    this.shinyK = 0;
    this.shinyBurst = 0;

    this.floorAlpha = makeFloorAlpha();
    this.glowTex = makeGlowTexture();
    this.goboTex = makeGoboTexture();
    this._buildReflection();
  }

  // 地面反光：把场景按地面镜像再渲染一遍（半分辨率），地面圆盘按镜像相机的投影坐标采样。
  // 只做当前舞台那一块地面；滚动过渡时淡出，避免采到错误的平面
  _buildReflection() {
    const rt = new THREE.WebGLRenderTarget(8, 8, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this.reflRT = rt;
    this.reflCam = new THREE.PerspectiveCamera();
    this.reflMatrix = new THREE.Matrix4();
    this.reflPlaneY = 0;
    this.reflMat = new THREE.ShaderMaterial({
      uniforms: {
        tRefl: { value: rt.texture },
        uMatrix: { value: this.reflMatrix },
        uStrength: { value: 0 },
        uRadius: { value: 4.6 },
      },
      vertexShader: /* glsl */`
        uniform mat4 uMatrix;
        varying vec4 vProj;
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          vProj = uMatrix * w;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */`
        uniform sampler2D tRefl;
        uniform float uStrength;
        uniform float uRadius;
        varying vec4 vProj;
        varying vec3 vWorld;
        void main() {
          vec2 uv = vProj.xy / max(vProj.w, 1e-4);
          // 纵向拉长的模糊：地面反光比镜面更糊，倒影被拉成一道
          vec3 c = vec3(0.0);
          float wsum = 0.0;
          for (int i = -2; i <= 2; i++) {
            float w = 1.0 - abs(float(i)) * 0.28;
            c += texture2D(tRefl, uv + vec2(0.0, float(i) * 0.0075)).rgb * w;
            wsum += w;
          }
          c = min(c / wsum, vec3(3.0));
          float r = length(vWorld.xz) / uRadius;
          float fade = 1.0 - smoothstep(0.28, 1.0, r);
          vec3 V = normalize(cameraPosition - vWorld);
          float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.0);
          float k = uStrength * fade * mix(0.42, 1.0, fres);
          gl_FragColor = vec4(c * k, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.reflDisc = new THREE.Mesh(new THREE.CircleGeometry(4.6, 64), this.reflMat);
    this.reflDisc.rotation.x = -Math.PI / 2;
    this.reflDisc.position.y = 0.008;
    this.reflDisc.renderOrder = 0;
    this.reflDisc.frustumCulled = false;
    this.reflDisc.visible = false;
  }

  // 环境光照：自己搭一个暖上冷下的渐变穹顶，烘成 PMREM。
  // 没有环境贴图时模型暗部是死黑，金属/高光也完全没有反射
  _buildEnv() {
    if (globalThis.__PK_MOBILE_LANDSCAPE) {
      // Project the sky gradient below onto the nine real SH basis functions.
      // This keeps the warm/cool indirect light without rendering a cube map
      // and convolving all its roughness levels on each first open.
      const sh = new THREE.SphericalHarmonics3().fromArray([
        2.191578, 1.996502, 2.169664,
        1.530805, 1.132077, 0.713398,
        0.350207, 0.192242, -0.028047,
        -0.323844, -0.172734, 0.040701,
        -0.22923, -0.129303, 0.008186,
        0.247316, 0.142687, 0.000495,
        0.018707, 0.137754, 0.369384,
        -0.539661, -0.477632, -0.488517,
        -0.022714, 0.197811, 0.613335,
      ]);
      this.scene.add(new THREE.LightProbe(sh, 1));
      return;
    }
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const geo = new THREE.SphereGeometry(10, 48, 24);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float up = d.y * 0.5 + 0.5;
          vec3 warm = vec3(1.00, 0.74, 0.48);
          vec3 cool = vec3(0.34, 0.52, 0.95);
          vec3 dark = vec3(0.06, 0.06, 0.09);
          vec3 c = mix(dark, mix(cool, warm, smoothstep(0.38, 0.92, up)), smoothstep(0.0, 0.7, up));
          // 左前方的暖色主光斑
          float k = pow(max(dot(d, normalize(vec3(-0.62, 0.42, 0.66))), 0.0), 5.0);
          c += warm * k * 1.5;
          // 右后方的冷色轮廓光斑
          float r = pow(max(dot(d, normalize(vec3(0.66, 0.34, -0.66))), 0.0), 7.0);
          c += cool * r * 1.1;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(geo, mat));
    const rt = pmrem.fromScene(envScene, 0.035);
    this.scene.environment = rt.texture;
    pmrem.dispose();
    geo.dispose();
    mat.dispose();
  }

  _buildLights() {
    const rig = new THREE.Group();
    this.rig = rig;
    // 灯光固定在世界空间：当前舞台始终位于原点
    this.scene.add(rig);

    // 午后黄金时刻：左前方的低角度暖橙主光
    const key = new THREE.DirectionalLight(0xffc48a, 2.5);
    key.position.set(-6.5, 5.0, 7.0);
    key.target.position.set(0, 1.0, 0);
    key.castShadow = !this.isMobile;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 32;
    key.shadow.camera.left = -5.5;
    key.shadow.camera.right = 5.5;
    key.shadow.camera.top = 5.5;
    key.shadow.camera.bottom = -5.5;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    rig.add(key, key.target);
    this.key = key;
    this.keyHome = key.position.clone();

    // 条状光影不用聚光灯投影贴图：three r187 这套管线里它对已编译的材质不生效
    // （换成纯黑贴图光也没被挡掉），改成直接注入材质着色器 + 地面铺一层条带，见 injectSurface()

    // 电光蓝轮廓光：右后方，把轮廓从暗背景里勾出来
    const rim = new THREE.DirectionalLight(0x4aa8ff, 2.9);
    rim.position.set(6.2, 4.2, -7.0);
    rim.target.position.set(0, 1.1, 0);
    rig.add(rim, rim.target);
    this.rim = rim;

    // 正面偏右的冷色补光：托起暗部
    const fill = new THREE.DirectionalLight(0xa9c8ff, 0.8);
    fill.position.set(6.0, 2.4, 6.8);
    fill.target.position.set(0, 1.0, 0);
    rig.add(fill, fill.target);
    this.fill = fill;

    // 天空/地面环境光
    const hemi = new THREE.HemisphereLight(0x5a6c92, 0x1e1612, 0.6);
    rig.add(hemi);
  }

  _buildDust() {
    const count = this.isMobile ? 160 : 420;
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 20;
      pos[i * 3 + 1] = (Math.random() - 0.15) * 10;
      // 只放在模型前后：离镜头太近的微尘会被透视放成一大团
      pos[i * 3 + 2] = -6 + Math.random() * 7.2;
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.PointsMaterial({
      size: 0.045,
      color: 0xffd2a0,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.dust = new THREE.Points(geo, mat);
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  _buildBackdrop() {
    // 远处一块极暗的冷暖渐变幕布，给雾一个落点
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#0b1020');
    grd.addColorStop(0.5, '#15100c');
    grd.addColorStop(1, '#06070c');
    g.fillStyle = grd;
    g.fillRect(0, 0, 4, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, fog: false, depthWrite: false });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(70, 40), mat);
    plane.position.set(0, 2, -12);
    plane.renderOrder = -10;
    this.back.add(plane);
  }

  // 背景层次：角色主色的大光晕 + 两道很淡的斜向光柱
  _buildDecor() {
    const g = new THREE.Group();
    this.decor = g;
    this.back.add(g);

    const haloTex = makeHaloTexture();
    this.haloMat = new THREE.MeshBasicMaterial({
      map: haloTex, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(13, 13), this.haloMat);
    halo.position.set(0, 1.5, -5.0);
    halo.renderOrder = -6;
    g.add(halo);
    this.halo = halo;

    const beamTex = makeBeamTexture();
    const mkBeam = (x, y, z, rot, color, opacity, w) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, 12),
        new THREE.MeshBasicMaterial({
          map: beamTex, color, transparent: true, opacity,
          blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        })
      );
      m.position.set(x, y, z);
      m.rotation.z = rot;
      m.renderOrder = -7;
      g.add(m);
      return m;
    };
    this.beams = [
      mkBeam(-4.4, 3.6, -6.6, -0.5, 0xffb26b, 0.22, 2.8),
      mkBeam(4.6, 3.8, -6.9, 0.5, 0x4aa8ff, 0.18, 2.6),
    ];
  }

  // 闪光模式专属舞台背景特效（比肩神兽）：全光谱炫彩流光背光星冕 + 360 枚璀璨四角星芒与细碎虹彩微粒
  _buildShinyFx() {
    const g = new THREE.Group();
    g.visible = false;
    this.shinyGroup = g;
    this.back.add(g);

    // 1) 炫彩星冕体积背光（纯径向 SDF，边缘完全归零，绝无方片裁切）
    this.shinyHaloMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uBurst: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uAlpha;
        uniform float uBurst;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0 || uAlpha <= 0.002) discard;
          float ang = atan(p.y, p.x);
          float inner = exp(-r * r * 5.2) * (0.28 + uBurst * 0.45);
          float midHalo = exp(-r * r * 2.15) * (0.24 + uBurst * 0.28);
          float raysA = pow(0.5 + 0.5 * sin(ang * 10.0 + uTime * 0.52), 5.5);
          float raysB = pow(0.5 + 0.5 * sin(ang * 16.0 - uTime * 0.82), 7.5);
          float raysC = pow(0.5 + 0.5 * sin(ang * 6.0 + uTime * 0.30), 4.5);
          float rays = (raysA * 0.30 + raysB * 0.24 + raysC * 0.22) * smoothstep(0.98, 0.16, r) * (1.0 + uBurst * 0.85);
          float wave = exp(-pow((r - fract(uTime * 0.32) * 0.90) * 16.0, 2.0)) * smoothstep(0.94, 0.26, r) * 0.28;
          // 柔和压暗模型正后方的白芯，让炫彩光束、星环与模型自身的炫彩菲涅尔描边形成高对比度
          float coreSoft = 0.48 + 0.52 * smoothstep(0.08, 0.46, r);
          float edgeFade = smoothstep(1.0, 0.45, r);
          float lum = ((inner + midHalo) * coreSoft + rays + wave) * edgeFade * uAlpha;
          vec3 prism = 0.50 + 0.50 * cos(ang * 2.0 + r * 3.2 - uTime * 1.05 + vec3(0.0, 2.094, 4.188));
          vec3 col = mix(prism, vec3(0.95, 0.99, 1.0), 0.14 + clamp(inner * 0.38, 0.0, 0.38));
          gl_FragColor = vec4(col * lum * 1.08, clamp(lum, 0.0, 1.0));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const shinyHalo = new THREE.Mesh(new THREE.PlaneGeometry(17.5, 17.5), this.shinyHaloMat);
    shinyHalo.position.set(0, 1.85, -4.6);
    shinyHalo.renderOrder = -5;
    g.add(shinyHalo);

    // 2) 璀璨四角星芒与细碎虹彩微粒（手机端减半粒数保 60fps）
    const count = this.isMobile ? 150 : 360;
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      seed[i * 4 + 0] = Math.random();
      seed[i * 4 + 1] = Math.random() * Math.PI * 2;
      seed[i * 4 + 2] = Math.random();
      seed[i * 4 + 3] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.shinyStarMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uPixelRatio;
        varying float vAlpha;
        varying float vHue;
        varying float vStar;
        void main() {
          float phase = aSeed.x;
          float ang0 = aSeed.y;
          float rN = aSeed.z;
          float spd = aSeed.w;
          float life = fract(uTime * (0.14 + spd * 0.16) + phase);
          float ang = ang0 + uTime * (0.24 + spd * 0.34) * (phase > 0.5 ? 1.0 : -1.0);
          float rad = 1.6 + rN * 4.8;
          vec3 p = vec3(
            cos(ang) * rad,
            -0.6 + life * 6.8 + sin(uTime * 1.2 + phase * 18.0) * 0.25,
            -2.4 + sin(ang) * rad * 0.55
          );
          float fade = smoothstep(0.0, 0.16, life) * smoothstep(1.0, 0.58, life);
          float twinkle = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(uTime * (5.2 + spd * 5.0) + phase * 42.0), 1.6);
          vAlpha = fade * twinkle * uAlpha;
          vHue = phase;
          vStar = smoothstep(0.62, 0.94, fract(phase * 9.31));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float sz = (3.4 + rN * 5.2 + vStar * 9.5) * (0.78 + 0.34 * twinkle);
          gl_PointSize = clamp(sz * uPixelRatio * (11.5 / max(2.2, -mv.z)), 1.8, 26.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying float vAlpha;
        varying float vHue;
        varying float vStar;
        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d2 = dot(p, p);
          if (d2 > 1.0) discard;
          float core = exp(-d2 * 30.0);
          float halo = exp(-d2 * 5.0) * 0.36;
          float spikeH = exp(-abs(p.y) * 26.0 - abs(p.x) * 4.0);
          float spikeV = exp(-abs(p.x) * 26.0 - abs(p.y) * 4.0);
          float star = (spikeH + spikeV) * 0.92 * vStar;
          float shape = (core + halo + star) * smoothstep(1.0, 0.46, d2);
          vec3 prism = 0.56 + 0.44 * cos(vHue * 6.28318 + uTime * 1.1 + vec3(0.0, 2.094, 4.188));
          vec3 col = mix(prism, vec3(1.0, 0.99, 0.97), clamp(core * 0.88 + star * 0.42, 0.0, 1.0));
          gl_FragColor = vec4(col * shape * vAlpha * 1.95, clamp(shape * vAlpha, 0.0, 1.0));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const shinyStars = new THREE.Points(geo, this.shinyStarMat);
    shinyStars.frustumCulled = false;
    shinyStars.renderOrder = -4;
    g.add(shinyStars);
  }

  setShiny(on) {
    this.shinyMode = !!on;
    if (this.shinyMode) this.shinyBurst = 1.0;
  }

  // 当前宝可梦换了：背景光晕染上角色主色
  setCurrent(index) {
    const d = this.data[index];
    if (!d || !this.haloMat) return;
    this.haloMat.color.set(d.color || '#ffffff');
    // 换一只就回正镜头，并让它到位后做一次动作
    this.orbit.tYaw = 0;
    this.orbit.tPitch = 0;
    this.pendingAction = index;
  }

  // 左键拖拽：绕对焦点小幅环绕（dx/dy 是屏幕归一化位移，dy 向下为正）
  setDragging(on) {
    this.orbit.dragging = !!on;
    // 松手就回正：镜头只在按住期间偏移
    if (!on) {
      this.orbit.tYaw = 0;
      this.orbit.tPitch = 0;
    }
  }

  dragBy(dx, dy) {
    const o = this.orbit;
    o.tYaw = clamp(o.tYaw - dx * 1.3, -0.55, 0.55);
    o.tPitch = clamp(o.tPitch + dy * 0.8, -0.16, 0.3);
  }

  // ---------- 单只宝可梦的舞台 ----------
  _buildStage(index) {
    const group = new THREE.Group();
    group.position.y = 0;      // 实际位置在 update() 里按循环域的环差摆

    const item = this.data[index];
    const {floor, pool} = globalThis.__PK_IOS ? this._iosFloor(group, item) : this._floor(group, item);
    this.scroll.add(group);
    return {
      group, floor, pool, mixer: null, holder: null, item,
      ready: false, intro: 0, baseScale: TIER_SCALE[item.tier] || 1,
      halfW: 0.9, halfH: 0.6, centerY: 0.7, height: 1.2, ceil: 1.2, fill: TIER_FILL[item.tier] || 0.64,
      lift: 0, probes: null,
    };
  }

  // One transparent pass for the disc, tinted light pool and moving bands.
  // Only the floor is simplified. Keep the model's material and lighting.
  _iosFloor(group, item) {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        mask: {value:this.floorAlpha}, lightPool: {value:this.glowTex},
        bands: {value:this.goboTex}, shift: {value:this.goboTex.offset},
        tint: {value:new THREE.Color(item.color || '#ffb070')},
      },
      vertexShader: `
        varying vec2 coord;
        void main(){
          coord=uv;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 coord;
        uniform sampler2D mask, lightPool, bands;
        uniform vec2 shift;
        uniform vec3 tint;
        void main(){
          vec2 p=coord-.5;
          float alpha=texture2D(mask,coord).g;
          float glow=texture2D(lightPool,p*1.15+.5).a;
          float bar=texture2D(bands,mat2(.913,.408,-.408,.913)*p+.5+shift).r;
          vec3 col=vec3(.027,.032,.052)+tint*glow*.104+vec3(.061,.038,.017)*bar;
          gl_FragColor=vec4(col,alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(4.6,48),mat);
    floor.rotation.x = -Math.PI/2;
    floor.renderOrder = -2;
    group.add(floor);
    return {floor};
  }

  _floor(group, item) {
    // 地面：干净的一块哑光圆台，边缘柔化，只接模型的投影
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(4.6, 64),
      new THREE.MeshStandardMaterial({
        color: 0x242733,
        roughness: 0.62,
        metalness: 0.0,
        alphaMap: this.floorAlpha,
        transparent: true,
        depthWrite: false,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.renderOrder = -2;
    group.add(floor);

    // 角色主色的柔光池
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshBasicMaterial({
        map: this.glowTex,
        color: item.color || '#ffb070',
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.004;
    pool.renderOrder = -1;
    group.add(pool);

    // 地面上的条状光影：一层百叶窗光带，缓慢横移（材质着色器里模型身上也有一层）
    const bands = new THREE.Mesh(
      new THREE.PlaneGeometry(9.2, 9.2),
      new THREE.MeshBasicMaterial({
        map: this.goboTex,
        alphaMap: this.floorAlpha,   // 跟地面圆盘一样向外柔化，不然方形光带会露出四个角
        color: 0xffc98e,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    bands.rotation.x = -Math.PI / 2;
    bands.rotation.z = -0.42;          // 光带的斜向由网格自己转，贴图保持可无缝平铺
    bands.position.y = 0.006;
    bands.renderOrder = -1;
    group.add(bands);
    return {floor, pool};
  }

  // Each phone stage has an independent lifetime. Never mount a late result
  // from a previous swipe, even when the dial wraps to the same index.
  _ensurePhone(index) {
    if (this.loading.has(index)) return this.loading.get(index);
    const st = this.stages.get(index) || this._buildStage(index);
    if (st.ready || performance.now() < st.retryAt) return Promise.resolve(st);
    this.stages.set(index, st);
    const ctrl = st.request = new AbortController();
    const live = () => !ctrl.signal.aborted && this.stages.get(index) === st;
    const task = this._loadModel(st.item, ctrl.signal).then(holder => {
      if (!live()) {
        this._releaseHolder(holder);
        return null;
      }
      this._adopt(st, holder);
      st.retryAt = 0;
      return st;
    }).catch(err => {
      if (!live()) return null;
      if (st.holder) this._releaseHolder(st.holder);
      st.holder = null;
      st.ready = false;
      st.retryAt = performance.now() + 1500;
      console.warn('[stage] retrying 3D model', st.item.num, err);
      return st;
    }).finally(() => {
      if (this.loading.get(index) === task) this.loading.delete(index);
    });
    this.loading.set(index, task);
    return task;
  }

  requestPhoneModel(index) {
    if (this.requested !== index && this.phoneIndex != null) {
      const delta = wrapDiff(index - this.phoneIndex, this.data.length);
      if (delta) this.direction = Math.sign(delta);
    }
    const now = performance.now();
    if (globalThis.__PK_IOS && index !== this.requested) {
      // A rapid drag can traverse several uncached entries in one gesture.
      this.loadAfter = now - this.requestAt < 95 ? now + 62 : now;
      this.requestAt = now;
    }
    this.requested = index;
    const stage = this.stages.get(index);
    if (stage?.ready) return true;
    if (now < this.loadAfter) return false;
    if (!this.loading.has(index) && (!stage?.retryAt || performance.now() >= stage.retryAt)) {
      this._ensurePhone(index);
    }
    return false;
  }

  _releaseHolder(holder) {
    holder.removeFromParent();
    holder.userData.mixer?.stopAllAction();
    import('../../mobile/runtime.js?v=44').then(m => m.releaseModel(holder));
  }

  async ensure(index) {
    if (index < 0 || index >= this.data.length) return null;
    if (globalThis.__PK_MOBILE_LANDSCAPE) return this._ensurePhone(index);
    if (this.loading.has(index)) return this.loading.get(index);
    const st0 = this.stages.get(index);
    if (st0 && st0.ready) return st0;

    const p = (async () => {
      // 舞台可能已经被 update() 里 fire-and-forget 的调用建好、但模型还没装上：复用它
      const st = this.stages.get(index) || this._buildStage(index);
      this.stages.set(index, st);
      const item = st.item;
      try {
        const holder = item.model ? await this._loadModel(item) : await this._fallback(item);
        // 加载期间舞台如果被剔掉了，就别把模型挂到已经释放的舞台上
        if (this.stages.get(index) !== st) {
          st.group.add(holder);
          this._dispose(st);
          this.loading.delete(index);
          return null;
        }
        this._adopt(st, holder);
      } catch (err) {
        console.warn('[stage] model failed', item.num, err);
        try {
          if (this.stages.get(index) === st) this._adopt(st, await this._fallback(item));
        } catch (e2) {
          console.warn('[stage] fallback failed', e2);
        }
      }
      this.loading.delete(index);
      return st;
    })();

    this.loading.set(index, p);
    return p;
  }

  _adopt(st, holder) {
    st.holder = holder;
    st.group.add(holder);
    st.ready = true;

    // 量的时候把舞台挪回原点、模型转正：结果只跟模型本身有关，不受滚动位置影响
    const y0 = st.group.position.y;
    const ry = holder.rotation.y;
    st.group.position.y = 0;
    holder.rotation.y = 0;
    st.group.updateMatrixWorld(true);

    const { box, centroid, halfW, ceilSamples, probes } = this._measure(holder, st.item.model);

    // 按质心把模型挪到画面中心：细长的尾巴/触须会把包围盒撑偏，
    // 直接按包围盒中心对焦，主体就会歪在一边、还会被透视放大
    const k = holder.scale.x || 1;
    const inner = holder.children[0];
    const dx = centroid.x, dy = box.min.y, dz = centroid.z;
    if (inner) {
      inner.position.x -= dx / k;
      inner.position.y -= dy / k;
      inner.position.z -= dz / k;
    }
    box.min.x -= dx; box.max.x -= dx;
    box.min.y -= dy; box.max.y -= dy;
    box.min.z -= dz; box.max.z -= dz;

    st.group.position.y = y0;
    holder.rotation.y = ry;
    st.group.updateMatrixWorld(true);

    const size = box.getSize(new THREE.Vector3());
    if (!(size.y > 0.02)) return;
    const centerY = (box.min.y + box.max.y) / 2;
    // 画面里的半宽/半高：横向按侧面角下的真实轮廓量（斜向的翅膀/尾巴不会像包围盒那样
    // 虚高、把模型挤小）；纵向仍按包围盒算，保守一点，头顶不会出画
    const ex = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
    const ez = Math.max(Math.abs(box.min.z), Math.abs(box.max.z));
    const ey = Math.max(Math.abs(box.min.y - centerY), Math.abs(box.max.y - centerY));
    const cy = Math.cos(YAW), sy = Math.sin(YAW);
    const ce = Math.cos(ELEV), se = Math.sin(ELEV);
    st.halfW = halfW;
    st.halfH = ey * ce + (Math.abs(ex * sy) + Math.abs(ez * cy)) * se;
    st.centerY = centerY;
    st.height = size.y;
    // 质心平移是在模型本地坐标系里做的，而渲染时模型带着侧面角旋转：
    // 平移量会改变“投影天花板”，得折算进去（网格上每个采样都要折算）
    st.ceilSamples = ceilSamples.map((c, q) => {
      const a = Math.floor(q / CEIL_W.length), b = q % CEIL_W.length;
      return c - dy + CEIL_U[a] * dx + CEIL_W[b] * dz;
    });
    st.ceil = ceilAt(st.ceilSamples, CEIL_U[1], CEIL_W[1]);
    st.probes = probes;
  }

  // 量出模型在动画里的真实形态：包围盒 + 面积加权质心 + 侧面角下的轮廓半宽（各取时间点中位数）
  _measure(holder, model) {
    const ud = holder.userData;
    const meshes = [];
    holder.traverse((o) => { if (o.isMesh) meshes.push(o); });

    const v = new THREE.Vector3();
    const cyaw = Math.cos(YAW), syaw = Math.sin(YAW);

    // Cache numeric results only. On a return visit, bind foot probes to the
    // new skeleton without repeating every vertex of every animation pose.
    const cache = model && (this.measurements ??= new Map());
    const prev = cache && cache.get(model);
    if (prev && prev.probes.every(({slot,i}) => meshes[slot]?.geometry.attributes.position.count > i)) {
      ud.mixer?.setTime(0);
      holder.updateMatrixWorld(true);
      return {...prev, box:prev.box.clone(), probes:prev.probes.map(({slot,i})=>({m:meshes[slot],i}))};
    }
    const remember = (box, centroid, halfW, ceilSamples, probes) => {
      if (cache) {
        if (cache.size >= 64) cache.delete(cache.keys().next().value);
        cache.set(model, {box:box.clone(), centroid, halfW, ceilSamples,
          probes:probes.map(({m,i})=>({slot:meshes.indexOf(m),i}))});
      }
      return {box, centroid, halfW, ceilSamples, probes};
    };
    // 手机端轻量快速测量：仅采样默认首帧 + 稀疏蒙皮顶点（每网格约 240 点，耗时 <2ms），
    // 必须对 SkinnedMesh 调用 getVertexPosition 还原骨骼动画姿态，避免未蒙皮绑定坐标导致模型偏移出画
    if (this.isMobile) {
      if (ud.mixer) ud.mixer.setTime(0);
      holder.updateMatrixWorld(true);
      const box = new THREE.Box3();
      let sx = 0, sy = 0, sz = 0, sw = 0;
      let maxLat = -1e9, minLat = 1e9;
      const ceilS = new Array(CEIL_U.length * CEIL_W.length).fill(-1e9);
      const probes = [];
      for (const m of meshes) {
        const pos = m.geometry.attributes.position;
        const cnt = pos.count;
        const step = Math.max(1, Math.floor(cnt / 240));
        for (let p = 0; p < cnt; p += step) {
          if (m.isSkinnedMesh) m.getVertexPosition(p, v);
          else v.fromBufferAttribute(pos, p);
          v.applyMatrix4(m.matrixWorld);
          box.expandByPoint(v);
          sx += v.x; sy += v.y; sz += v.z; sw += 1;
          const lat = v.x * cyaw + v.z * syaw;
          if (lat > maxLat) maxLat = lat;
          if (lat < minLat) minLat = lat;
          for (let a = 0; a < CEIL_U.length; a++) {
            const ua = v.y - CEIL_U[a] * v.x;
            for (let b = 0; b < CEIL_W.length; b++) {
              const q = a * CEIL_W.length + b;
              const c = ua - CEIL_W[b] * v.z;
              if (c > ceilS[q]) ceilS[q] = c;
            }
          }
          if (globalThis.__PK_MOBILE_LANDSCAPE) probes.push({ m, i: p, y: v.y });
          else if (probes.length < 160) probes.push({ m, i: p });
        }
      }
      if (globalThis.__PK_MOBILE_LANDSCAPE) {
        // Use the lowest samples across all meshes (feet, tail and wings).
        probes.sort((a, b) => a.y - b.y);
        probes.length = Math.min(48, probes.length);
      }
      const centroid = sw > 0
        ? new THREE.Vector3(sx / sw, sy / sw, sz / sw)
        : box.getCenter(new THREE.Vector3());
      const latC = centroid.x * cyaw + centroid.z * syaw;
      const halfW = sw > 0 ? Math.max(maxLat - latC, latC - minLat) : 0.5;
      return remember(box, centroid, halfW, ceilS, probes);
    }

    const clip = ud.base ? ud.base.getClip() : null;
    const dur = clip ? clip.duration : 0;
    const n = dur > 0 ? 7 : 1;
    const boxes = [];
    const cents = [];
    const lats = [];
    const bufs = new Map();
    // 探针顶点：动作里最低点会变（躺下、蹲伏），每帧只量这一小批来托底
    let total = 0;
    for (const m of meshes) total += m.geometry.attributes.position.count;
    const probeStep = Math.max(1, Math.floor(total / 1200));
    const probes = [];
    // 每个时间点最靠下的 80 个顶点也进探针：脚尖、尾尖这类尖细部位，均匀采样容易漏
    const LOWS = 80;
    const lowList = [];
    let lowThr = Infinity;
    const keepLow = (y, m, p) => {
      if (y >= lowThr) return;
      lowList.push({ m, i: p, y });
      if (lowList.length > LOWS) {
        lowList.sort((a, b) => a.y - b.y);
        lowList.length = LOWS;
        lowThr = lowList[LOWS - 1].y;
      }
    };
    const flushLows = () => {
      for (const l of lowList) probes.push({ m: l.m, i: l.i });
      lowList.length = 0;
      lowThr = Infinity;
    };

    for (let i = 0; i < n; i++) {
      if (ud.mixer && clip) ud.mixer.setTime((dur * i) / n);
      holder.updateMatrixWorld(true);
      const box = new THREE.Box3();
      let sx = 0, sy = 0, sz = 0, sw = 0;
      let maxLat = -1e9, minLat = 1e9;
      const ceilS = new Array(CEIL_U.length * CEIL_W.length).fill(-1e9);
      for (const m of meshes) {
        const geo = m.geometry;
        const pos = geo.attributes.position;
        const cnt = pos.count;
        let buf = bufs.get(m);
        if (!buf || buf.length !== cnt * 3) {
          buf = new Float32Array(cnt * 3);
          bufs.set(m, buf);
        }
        if (i === 0) {
          for (let p = 0; p < cnt; p += probeStep) probes.push({ m, i: p });
        }
        for (let p = 0; p < cnt; p++) {
          if (m.isSkinnedMesh) m.getVertexPosition(p, v);
          else v.fromBufferAttribute(pos, p);
          v.applyMatrix4(m.matrixWorld);
          keepLow(v.y, m, p);
          buf[p * 3] = v.x; buf[p * 3 + 1] = v.y; buf[p * 3 + 2] = v.z;
          box.expandByPoint(v);
          // 侧面角下的横向坐标：按真实轮廓量，斜向的翅膀/尾巴不会像包围盒那样虚高
          const lat = v.x * cyaw + v.z * syaw;
          if (lat > maxLat) maxLat = lat;
          if (lat < minLat) minLat = lat;
          // 纵深方向的“投影天花板”：决定上一只的哪一点最容易顶进画面。
          // 系数 (u, w) 随相机俯角和偏航变（拖拽会改），所以按一张网格采样存下来
          for (let a = 0; a < CEIL_U.length; a++) {
            const ua = v.y - CEIL_U[a] * v.x;
            for (let b = 0; b < CEIL_W.length; b++) {
              const q = a * CEIL_W.length + b;
              const c = ua - CEIL_W[b] * v.z;
              if (c > ceilS[q]) ceilS[q] = c;
            }
          }
        }
        // 面积加权质心：细长的尾巴/触须不会把视觉中心带偏
        const idx = geo.index;
        const tri = Math.floor((idx ? idx.count : cnt) / 3);
        for (let t = 0; t < tri; t++) {
          const i0 = (idx ? idx.getX(t * 3) : t * 3) * 3;
          const i1 = (idx ? idx.getX(t * 3 + 1) : t * 3 + 1) * 3;
          const i2 = (idx ? idx.getX(t * 3 + 2) : t * 3 + 2) * 3;
          const ax = buf[i0], ay = buf[i0 + 1], az = buf[i0 + 2];
          const ux = buf[i1] - ax, uy = buf[i1 + 1] - ay, uz = buf[i1 + 2] - az;
          const wx = buf[i2] - ax, wy = buf[i2 + 1] - ay, wz = buf[i2 + 2] - az;
          const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
          const area = Math.sqrt(nx * nx + ny * ny + nz * nz) * 0.5;
          sx += (ax + buf[i1] + buf[i2]) / 3 * area;
          sy += (ay + buf[i1 + 1] + buf[i2 + 1]) / 3 * area;
          sz += (az + buf[i1 + 2] + buf[i2 + 2]) / 3 * area;
          sw += area;
        }
      }
      flushLows();
      boxes.push(box);
      lats.push({ max: maxLat, min: minLat, ceil: ceilS });
      cents.push(sw > 0
        ? new THREE.Vector3(sx / sw, sy / sw, sz / sw)
        : box.getCenter(new THREE.Vector3()));
    }
    if (ud.mixer) ud.mixer.setTime(0);
    holder.updateMatrixWorld(true);

    // 取各时间点的中位数：既不跟着动作呼吸，也不会被某一帧的展翼/甩尾撑大
    const med = (arr) => [...arr].sort((p, q) => p - q)[arr.length >> 1];
    const box = new THREE.Box3();
    box.min.set(
      med(boxes.map((b) => b.min.x)),
      med(boxes.map((b) => b.min.y)),
      med(boxes.map((b) => b.min.z))
    );
    box.max.set(
      med(boxes.map((b) => b.max.x)),
      med(boxes.map((b) => b.max.y)),
      med(boxes.map((b) => b.max.z))
    );
    const centroid = new THREE.Vector3(
      med(cents.map((c) => c.x)),
      med(cents.map((c) => c.y)),
      med(cents.map((c) => c.z))
    );
    // 轮廓半宽：从最终的对焦中心（质心）量到侧面角下最远的那一侧
    const latC = centroid.x * cyaw + centroid.z * syaw;
    const halfW = med(lats.map((l) => Math.max(l.max - latC, latC - l.min)));
    // 投影天花板按 (u, w) 网格采样（各时间点取中位数），运行时按当前相机俯角/偏航取值
    const ceilSamples = lats[0].ceil.map((_, q) => med(lats.map((l) => l.ceil[q])));
    // 变体动作里的最低点跟待机动作不一样（蹲伏、趴下、甩尾）：按变体动作再采几个时间点，
    // 把每帧最靠下的那批顶点也加进探针，否则托底量会算少
    for (const act of ud.extras || []) {
      const c2 = act.getClip();
      const d2 = c2 ? c2.duration : 0;
      if (!(d2 > 0)) continue;
      act.reset();
      act.enabled = true;
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
      act.setEffectiveWeight(4);
      act.play();
      for (let j = 1; j <= 3; j++) {
        ud.mixer.setTime((d2 * j) / 4);
        holder.updateMatrixWorld(true);
        for (const m of meshes) {
          const pos = m.geometry.attributes.position;
          for (let p = 0; p < pos.count; p++) {
            if (m.isSkinnedMesh) m.getVertexPosition(p, v);
            else v.fromBufferAttribute(pos, p);
            v.applyMatrix4(m.matrixWorld);
            keepLow(v.y, m, p);
          }
        }
        flushLows();
      }
      act.stop();
      act.setEffectiveWeight(0);
    }
    if (ud.mixer) ud.mixer.setTime(0);
    holder.updateMatrixWorld(true);
    return remember(box, centroid, halfW, ceilSamples, probes);
  }

  async _loadModel(item, signal) {
    const gltf = globalThis.__PK_MOBILE_LANDSCAPE
      ? await (await import('../../mobile/runtime.js?v=44')).phoneGLTF(this.loader, item.model, signal)
      : await this.loader.loadAsync(item.model);
    const root = gltf.scene;
    // 只保留默认睁眼状态，隐藏叠放的闭眼 / 眨眼 / 眼睑网格（如呱呱泡蛙 #656 等带有 eye_a/eye_b/eye_c/eyelid 多态网格的模型）
    let hasEyeA = false;
    root.traverse((o) => { if (o.isMesh && /eye_a/i.test(o.name || '')) hasEyeA = true; });
    if (hasEyeA) {
      root.traverse((o) => { if (o.isMesh && /eye_[bc]|eyelid/i.test(o.name || '')) o.visible = false; });
    }
    const glowCfg = MAT_EMISSIVE[padNum(item.num)];
    const isGlowMat = (m) => !!glowCfg && glowCfg.some((g) => g.mat.test(m.name || ''));
    const eyeFix = EYE_FIX[padNum(item.num)];

    const bind = gltf.phoneFit?.box;
    const box = bind ? new THREE.Box3(new THREE.Vector3().fromArray(bind),
      new THREE.Vector3().fromArray(bind, 3)) : new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = 1 / Math.max(size.y, size.x, size.z, 1e-4);

    const inner = new THREE.Group();
    inner.add(root);
    inner.scale.setScalar(s);
    inner.position.set(-center.x * s, -box.min.y * s, -center.z * s);

    const holder = new THREE.Group();
    holder.add(inner);
    holder.scale.setScalar(TIER_SCALE[item.tier] || 1);

    root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = !this.isMobile;
        o.receiveShadow = !this.isMobile;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          if (m.map) m.map.anisotropy = this.isMobile ? 1 : 4;
          if (m.normalMap) m.normalMap.anisotropy = this.isMobile ? 1 : 4;
          // 眼睛瞳孔被画成白色的资产：把虹膜里的白改回深色（见 EYE_FIX）
          if (eyeFix && /eye/i.test(m.name || '') && m.map && !m.userData.eyeFixed) {
            const fixed = fixEyeTexture(m.map, eyeFix);
            if (fixed) {
              m.map = fixed.texture;
              m.userData.eyeFixed = true;
              m.needsUpdate = true;
            }
          }
          // 火焰/发光部件不参与质感调整：它本来就靠自发光，再加环境反射和更聚的高光会被洗白
          if (isGlowMat(m)) return;
          // 质感：环境反射给足（原来 0.7，暗部和高光都发闷），
          // 粗糙度整体压一点，高光更聚拢；再叠一圈边缘光把轮廓勾出来
          m.envMapIntensity = 1.0;
          if (typeof m.roughness === 'number') m.roughness = Math.max(0.34, m.roughness * 0.86);
        });
      }
    });

    // 火焰/发光部件：让材质自发光（用同一张贴图当自发光贴图），Bloom 才会把它晕开
    const glow = MAT_EMISSIVE[padNum(item.num)];
    if (glow) {
      root.traverse((o) => {
        if (!o.isMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m.map || !m.emissive) continue;
          for (const g of glow) {
            if (!g.mat.test(m.name)) continue;
            m.emissiveMap = m.map;
            m.emissive.set(0xffffff);
            m.emissiveIntensity = g.intensity;
          }
        }
      });
    }

    // 边缘光 + 条状光影：火焰这类自发光部件跳过——本来就在发光，再叠会被洗白
    root.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (m && m.emissiveIntensity > 1) return;
        injectSurface(m);
      });
    });

    // 待机动作（资产命名不统一：defaultwait01_loop / fi01_wait01 / kw01_wait01 …）
    const clips = gltf.animations || [];
    if (clips.length) {
      const mixer = new THREE.AnimationMixer(root);
      const find = (re) => clips.find((c) => re.test(c.name));
      const wait = find(/defaultwait01_loop/i) || find(/wait\d*_loop/i) || find(/wait/i) || clips[0];
      // 排除会飞出画面的动作（见 ACTION_SKIP）
      const skip = ACTION_SKIP[padNum(item.num)];
      const extras = clips
        .filter((c) => c !== wait && /wait|idle/i.test(c.name) && !(skip && skip.test(c.name)))
        .slice(0, 2);
      const base = mixer.clipAction(wait);
      base.play();
      holder.userData.mixer = mixer;
      holder.userData.base = base;
      holder.userData.extras = extras.map((c) => mixer.clipAction(c));
      holder.userData.nextSwitch = 6 + Math.random() * 8;
    }
    return holder;
  }

  async _fallback(item) {
    // 模型缺失时用官方立绘兜底；?probe=1 时改用受光测试体，方便在没有模型时校验光影
    const holder = new THREE.Group();
    if (this.probe) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xd9d2c6, roughness: 0.52, metalness: 0.0 });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 64, 40), mat);
      body.position.y = 0.5;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 48, 32), mat);
      head.position.set(0, 1.02, 0.12);
      const earL = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 24), mat);
      earL.position.set(-0.17, 1.3, 0.08);
      earL.rotation.z = 0.35;
      const earR = earL.clone();
      earR.position.x = 0.17;
      earR.rotation.z = -0.35;
      [body, head, earL, earR].forEach((m) => { m.castShadow = true; m.receiveShadow = true; });
      holder.add(body, head, earL, earR);
    } else if (item.image) {
      const tex = globalThis.__PK_MOBILE_LANDSCAPE
        ? new THREE.Texture(await (await import('../../mobile/runtime.js?v=44')).phoneImage(item.image))
        : await this.texLoader.loadAsync(item.image);
      if (globalThis.__PK_MOBILE_LANDSCAPE) tex.needsUpdate = true;
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, depthWrite: false, fog: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      mesh.position.y = 0.5;
      holder.add(mesh);
    }
    holder.scale.setScalar(TIER_SCALE[item.tier] || 1);
    return holder;
  }

  setPointer(nx, ny) {
    this.mouseTarget.set(nx, ny);
  }

  // 只保留当前附近的舞台，释放远处的显存（手机端仅保留当前及紧邻各 1 只，显著降低内存与切换卡顿）
  suspendPhone() {
    // Keep the current model for the return trip, drop its invisible neighbours.
    const center = mod(Math.round(this.pos), this.data.length);
    this.requested = center;
    this._cull(center, 0);
    this.renderer.renderLists.dispose();
  }

  _cull(center, keepRange = this.isMobile ? 1.35 : 2.2) {
    const N = this.data.length;
    for (const [i, st] of this.stages) {
      if (globalThis.__PK_MOBILE_LANDSCAPE && i === this.requested) continue;
      const far = Math.abs(wrapDiff(i - center, N)) > keepRange;
      // 还在加载的舞台先不剔：模型马上就到，剔了会把刚加载好的模型挂到已释放的舞台上
      if (far && (globalThis.__PK_MOBILE_LANDSCAPE || st.ready || !this.loading.has(i))) {
        if (globalThis.__PK_MOBILE_LANDSCAPE) {
          st.request?.abort();
          this.loading.delete(i);
          if (st.holder) this._releaseHolder(st.holder);
        }
        this._dispose(st);
        this.stages.delete(i);
      }
    }
  }

  _dispose(st) {
    this.scroll.remove(st.group);
    st.group.traverse((o) => {
      if (o.isMesh) {
        // 反光圆盘是所有舞台共用的（会临时挂到当前舞台上），不能跟着舞台一起释放
        if (o === this.reflDisc) return;
        o.geometry?.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap']) {
            if (globalThis.__PK_MOBILE_LANDSCAPE &&
                (m[k] === this.floorAlpha || m[k] === this.glowTex || m[k] === this.goboTex)) continue;
            m[k]?.dispose?.();
          }
          m.dispose?.();
        });
      }
    });
  }

  _phoneRatio() {
    const level = this.phoneLevel || 0;
    return globalThis.__PK_IOS
      ? globalThis.__PK_PHONE_RATIO([1.24,1.07,.92][level], 980000)
      : globalThis.__PK_PHONE_RATIO([1.55,1.30,1.10][level], 1540000);
  }

  resize(w, h) {
    const ratio = this.quality.ratio(w, h, globalThis.__PK_MOBILE_LANDSCAPE ? this._phoneRatio() : undefined);
    this.shinyStarMat.uniforms.uPixelRatio.value = ratio;
    const canvas = this.renderer.domElement;
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio) || this.renderer.getPixelRatio() !== ratio) {
      this.renderer.setDrawingBufferSize(w, h, ratio);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.reflRT && !globalThis.__PK_MOBILE_LANDSCAPE) {
      const buf = this.renderer.getDrawingBufferSize(new THREE.Vector2());
      const scale = [0, .3, .5, .6][this.quality.level];
      this.reflRT.setSize(Math.max(2, Math.round(buf.x * scale)), Math.max(2, Math.round(buf.y * scale)));
    }
  }

  update(dt, time, pos) {
    this.pos = pos;
    const N = this.data.length;
    const center = mod(Math.round(pos), N);
    if (globalThis.__PK_MOBILE_LANDSCAPE) {
      this._cull(center);
      if (center !== this.phoneIndex) {
        this.phoneIndex = center;
        this.stationarySince = time;
      }
      const st = this.stages.get(center);
      if (!this.loading.has(center) && (!st || st.retryAt && performance.now() >= st.retryAt)) {
        this.ensure(center);
      }
      // Avoid a burst of full GLB decodes during a long flick.
      if (time - this.stationarySince > 0.16 && this.requested === center && st?.ready && !this.loading.size) {
        const dir = this.direction || 1;
        for (const k of [dir, -dir]) {
          const i = mod(center + k, N);
          if (!this.stages.has(i)) { this.ensure(i); break; }
          if (this.loading.has(i)) break;
        }
      }
    } else {
      for (let k = -1; k <= 1; k++) this.ensure(mod(center + k, N));
      this._cull(center);
    }

    // ---- 相机：按当前模型在画面里的宽高自动拉近/拉远，让模型成为画面主角 ----
    const i0 = Math.floor(pos);
    const t = smooth(clamp(pos - i0, 0, 1));
    const sA = this.stages.get(mod(i0, N));
    const sB = this.stages.get(mod(i0 + 1, N));
    const mix = (k, d) => (sA?.[k] ?? d) + ((sB?.[k] ?? d) - (sA?.[k] ?? d)) * t;
    const halfW = mix('halfW', 0.9);
    const halfH = mix('halfH', 0.6);
    const fill = mix('fill', 0.6);
    const centerY = mix('centerY', 0.7);

    const vHalf = (FOV * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const want = clamp(
      Math.max(halfH / Math.tan(vHalf * fill), halfW / Math.tan(hHalf * fill)),
      2.2, 40
    );
    this.camDist += (want - this.camDist) * (1 - Math.exp(-dt * 7));
    const dist = this.camDist;

    // 左键拖拽的镜头偏移先收敛：间距判据要用真实的俯角和视距，
    // 不然镜头一抬高，上一只的头顶就重新顶进画面了
    const o = this.orbit;
    const ok = 1 - Math.exp(-dt * (o.dragging ? 14 : 6));
    o.yaw += (o.tYaw - o.yaw) * ok;
    o.pitch += (o.tPitch - o.pitch) * ok;
    const el = clamp(ELEV + o.pitch, -0.02, 0.95);
    // 偏得越多离得越远一点，模型不会被转出画面
    const pull = 1 + 0.14 * (Math.abs(o.yaw) / 0.55) + 0.08 * (Math.abs(o.pitch) / 0.3);
    const d2 = dist * pull;
    // 当前俯角下的投影系数（推导见文件顶部）；depth = x*sin(φ) + z*cos(φ)，φ = 偏航 - 侧面角
    const cDen = Math.cos(el) - Math.sin(el) * TAN_V;
    const cK = (Math.sin(el) + Math.cos(el) * TAN_V) / cDen;
    const cA = TAN_V / cDen;
    const cPhi = o.yaw - YAW;
    const cU = cK * Math.sin(cPhi);
    const cW = cK * Math.cos(cPhi);

    const viewHalf = d2 * Math.tan(vHalf);   // 画面在模型平面的半高
    // 视线压低一点：模型坐在画面中上部，把下方留给字幕条和立绘阵列
    const lookY = centerY - viewHalf * 0.26;

    // 间距：上一只的头顶不能进画面（按投影精确推导，见文件顶部），
    // 下一只的舞台也不能压到当前模型。必须按附近所有舞台里最高的那只算——
    // 只看当前和下一只的话，个头更高的上一只会直接穿模进来
    let ceilMax = 0, heightMax = 0;
    for (const [i, st] of this.stages) {
      if (Math.abs(wrapDiff(i - pos, N)) < 1.7) {
        // 托举量也算进去：被托起来的模型头顶会更高
        const c = ceilAt(st.ceilSamples, cU, cW) || st.ceil || st.height || 0;
        ceilMax = Math.max(ceilMax, c + (st.lift || 0));
        heightMax = Math.max(heightMax, st.height || 0);
      }
    }
    const wantSpacing = clamp(
      Math.max(viewHalf * 1.5, ceilMax - lookY + cA * d2 + 0.25, heightMax + 0.3),
      1.2, 16
    );
    this.spacing += (wantSpacing - this.spacing) * (1 - Math.exp(-dt * 7));
    const spacing = this.spacing;

    for (const [i, st] of this.stages) {
      // 循环域：第 N 只往下滚就是第 1 只
      const d = wrapDiff(i - pos, N);
      st.group.position.y = d * spacing;
      st.group.visible = Math.abs(d) < 1.7 && (!globalThis.__PK_MOBILE_LANDSCAPE || st.ready);
      if (globalThis.__PK_MOBILE_LANDSCAPE) {
        // Three updates bones even for invisible children. Keep adjacent
        // decoded models in memory but outside the render tree until needed.
        if (!st.ready || !st.holder || Math.abs(d) > .92) {
          if (st.group.parent) st.group.removeFromParent();
          continue;
        }
        if (!st.group.parent) this.scroll.add(st.group);
      }
      if (!st.ready || !st.holder) continue;
      const ud = st.holder.userData;
      // 刚切到这一只：到位后马上做一次动作（快速连滚时只保留最后一只）
      if (i === this.pendingAction) {
        sfx('move',1+(i%7)*.043);
        this.pendingAction = -1;
        if (ud.extras && ud.extras.length) {
          ud.nextSwitch = Math.min(ud.nextSwitch ?? 0.35, 0.35);
        }
      }
      // 出场：从小到大回弹一下
      let grow = 1;
      if (st.intro < 1) {
        st.intro = Math.min(1, st.intro + dt * 2.2);
        const k = st.intro - 1;
        const ease = 1 + 2.70158 * k * k * k + 1.70158 * k * k;
        grow = 0.8 + 0.2 * ease;
      }
      // 没有动作的模型：给一点呼吸起伏，保证角色不会完全静止
      const breath = ud.mixer ? 1 : 1 + Math.sin(time * 2.1 + i * 1.7) * 0.014;
      const sc = st.baseScale * grow;
      st.holder.scale.set(sc, sc * breath, sc);
      // 侧面角度 + 很慢的左右摆动，不要正对镜头
      st.holder.rotation.y = YAW + Math.sin(time * 0.28 + i * 1.3) * 0.1;
      if (ud.mixer) {
        ud.mixer.update(dt);
        // 动作权重自己管：three 的 fade 插值在权重降到 0 时会把动作 disabled，
        // play() 不会重新启用；两个动作都 disabled 时 mixer 回退到绑定姿态（摆大字）。
        // 待机动作权重恒为 1 不动，变体动作叠加在上面（权重 0→4→0），
        // 变体只覆盖部分骨骼时也不会拿绑定姿态去补
        ud.nextSwitch -= dt;
        if (!ud.active && ud.nextSwitch <= 0 && ud.extras && ud.extras.length) {
          const act = ud.extras[Math.floor(Math.random() * ud.extras.length)];
          act.reset();
          act.enabled = true;
          act.setLoop(THREE.LoopOnce, 1);
          act.clampWhenFinished = true;
          act.setEffectiveWeight(0);
          act.play();
          ud.active = { act, t: 0, dur: Math.min(act.getClip().duration, 4.5), fade: 0.5 };
          if (Math.abs(d)<.5) sfx('surge',1.06+(i%4)*.09);
          ud.nextSwitch = 9 + Math.random() * 10;
        }
        const a = ud.active;
        if (a) {
          a.t += dt;
          const tin = clamp(a.t / a.fade, 0, 1);
          const tout = clamp((a.dur + a.fade - a.t) / a.fade, 0, 1);
          a.act.enabled = true;
          a.act.setEffectiveWeight(4 * smooth(Math.min(tin, tout)));
          if (a.t >= a.dur + a.fade) {
            // 权重归零但不停用：停用会让只被变体覆盖的骨骼回落到绑定姿态
            a.act.setEffectiveWeight(0);
            ud.active = null;
          }
        }
      }

      // 地面托底：动作里模型会往下沉（蹲伏、趴下、甩尾），最低点低于地面时把整只托起来。
      // 只量探针顶点（加载时挑好的均匀采样 + 待机/变体动作各时间点最靠下的那批），不遍历全网格。
      // 只在舞台靠近中心时量；离得远时保持上一次的托举量，避免来回跳。
      let lift = st.lift || 0;
      if (st.probes && Math.abs(d) < 0.75 &&
          (!globalThis.__PK_IOS || st.intro < 1 || ud.active || !st.probedAt || time-st.probedAt >= .031)) {
        const probeDt = st.probedAt && globalThis.__PK_IOS ? Math.min(.08,time-st.probedAt) : dt;
        st.probedAt = time;
        st.group.updateMatrixWorld(true);
        // 量到的 y 已经含上一帧的托举量（holder.position.y），减掉才是相对地面的高度
        const base = st.group.position.y + st.holder.position.y;
        let minY = 0;
        for (let q = 0; q < st.probes.length; q++) {
          const pr = st.probes[q];
          const m = pr.m;
          if (m.isSkinnedMesh) m.getVertexPosition(pr.i, _pv);
          else _pv.fromBufferAttribute(m.geometry.attributes.position, pr.i);
          _pv.applyMatrix4(m.matrixWorld);
          const y = _pv.y - base;
          if (y < minY) minY = y;
        }
        const want = -minY;
        // 往下沉时立刻跟上（不然会穿地），回升时慢慢落回去
        lift = want >= lift ? want : lift + (want - lift) * (1 - Math.exp(-probeDt * 12));
        st.lift = lift;
      }
      st.holder.position.y = lift;
    }

    // 主光缓慢游走：高光在模型表面流动，投影也跟着轻轻摆；条状光影慢慢横移
    if (this.key && this.keyHome) {
      const h = this.keyHome;
      this.key.position.set(
        h.x + Math.sin(time * 0.23) * 0.9,
        h.y + Math.sin(time * 0.17 + 1.3) * 0.45,
        h.z + Math.cos(time * 0.19) * 0.5
      );
    }
    SURFACE_UNIFORMS.uStreakTime.value = time;
    // 闪光模式平滑过渡：同步模型炫彩菲涅尔描边 + 炫彩背景星冕与星尘
    this.shinyK += ((this.shinyMode ? 1 : 0) - this.shinyK) * (1 - Math.exp(-dt * 7.5));
    if (this.shinyBurst > 0.002) this.shinyBurst = Math.max(0, this.shinyBurst - dt * 1.6);
    SURFACE_UNIFORMS.uShiny.value = this.shinyK;
    SURFACE_UNIFORMS.uShinyTime.value = time;
    if (this.shinyGroup) {
      const showShiny = this.shinyK > 0.005;
      this.shinyGroup.visible = showShiny;
      if (showShiny) {
        this.shinyHaloMat.uniforms.uTime.value = time;
        this.shinyHaloMat.uniforms.uAlpha.value = this.shinyK * (0.86 + 0.14 * Math.sin(time * 2.1));
        this.shinyHaloMat.uniforms.uBurst.value = this.shinyBurst;
        this.shinyStarMat.uniforms.uTime.value = time;
        this.shinyStarMat.uniforms.uAlpha.value = this.shinyK;
        this.shinyStarMat.uniforms.uPixelRatio.value = this.renderer.getPixelRatio();
      }
    }
    // 取模：贴图偏移跑久了会超出 float 精度范围
    if (this.goboTex) this.goboTex.offset.set((time * 0.012) % 1, (time * 0.008) % 1);

    // 光柱轻微呼吸
    if (this.beams) {
      this.beams.forEach((b, i) => {
        b.userData.o0 ??= b.material.opacity;
        b.material.opacity = b.userData.o0 * (0.8 + 0.2 * Math.sin(time * 0.5 + i * 1.7));
      });
    }

    // 相机轻微呼吸 + 鼠标视差（幅度跟着距离缩放）
    // 拖拽时不让鼠标视差跟着抢镜头
    if (!o.dragging) this.mouse.lerp(this.mouseTarget, Math.min(1, dt * 3.2));
    const cam = this.camera;
    this.lookAt.set(0, lookY, 0);
    // 左键拖拽：绕对焦点的小幅环绕（俯角 el 和视距 d2 已在上面算好）
    const ce = Math.cos(el), se = Math.sin(el);
    cam.position.set(
      Math.sin(o.yaw) * ce * d2 + this.mouse.x * 0.05 * dist + Math.sin(time * 0.21) * 0.02 * dist,
      this.lookAt.y + se * d2 + this.mouse.y * 0.02 * dist + Math.sin(time * 0.17) * 0.008 * dist,
      Math.cos(o.yaw) * ce * d2
    );
    cam.lookAt(this.lookAt);

    // 地面反光：挂在当前舞台的地面上，滚动过渡时淡出（手机端关闭双遍镜像渲染以大幅提速）
    const cs = this.stages.get(center);
    if (this.reflDisc) {
      if (this.isMobile || this.quality.level === 0) {
        this.reflDisc.visible = false;
      } else {
        const dc = Math.abs(wrapDiff(center - pos, N));
        const kk = 1 - smooth(clamp(dc * 2, 0, 1));
        if (cs) {
          if (this.reflDisc.parent !== cs.group) cs.group.add(this.reflDisc);
          this.reflPlaneY = cs.group.position.y;
        }
        this.reflMat.uniforms.uStrength.value = 0.55 * kk;
        this.reflDisc.visible = !!cs && kk > 0.01;
      }
    }

    // 背景层跟着相机距离缩放：模型特写时，光晕和光柱在画面里的比例不变
    const k = dist / 10.8;
    if (this.back) {
      this.back.scale.setScalar(k);
      this.back.position.y = this.lookAt.y - 1.5 * k;
    }
    this.dust.material.size = 0.045 * k;

    // 微尘缓慢漂移
    const arr = this.dust.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i + 1] += dt * (0.03 + ((i / 3) % 7) * 0.004);
      arr[i] += Math.sin(time * 0.3 + i) * dt * 0.012;
      if (arr[i + 1] > 9) arr[i + 1] = -2.5;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;
    this.dust.material.opacity = 0.4 + Math.sin(time * 0.6) * 0.08;
  }

  // 地面反光：把相机关于当前地面镜像，从地面下方再渲染一遍场景到半分辨率 RT。
  // 在主渲染之前调用；反射圆盘用镜像相机的 投影×视图 矩阵采样
  renderReflection() {
    if (this.isMobile) return;
    const disc = this.reflDisc;
    if (!disc || !disc.visible) return;
    if (this.reflMat.uniforms.uStrength.value <= 0.001) return;
    const renderer = this.renderer, cam = this.camera, rc = this.reflCam;
    const py = this.reflPlaneY;

    cam.updateMatrixWorld(true);
    const e = cam.matrixWorld.elements;
    rc.position.set(cam.position.x, 2 * py - cam.position.y, cam.position.z);
    rc.up.set(e[4], -e[5], e[6]);                 // 相机的 up 关于地面镜像
    rc.lookAt(this.lookAt.x, 2 * py - this.lookAt.y, this.lookAt.z);
    rc.near = cam.near;
    rc.far = cam.far;
    rc.updateMatrixWorld(true);
    rc.projectionMatrix.copy(cam.projectionMatrix);
    rc.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
    this.reflMatrix
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(rc.projectionMatrix)
      .multiply(rc.matrixWorldInverse);

    // 镜像渲染里不能出现的东西：反光圆盘自己、所有舞台的地面/光池、微尘、
    // 以及地面以下的其他舞台（它们会挡在镜像相机和地面之间）
    const hidden = [];
    const hide = (obj) => { if (obj && obj.visible) { obj.visible = false; hidden.push(obj); } };
    hide(disc);
    hide(this.dust);
    for (const [, st] of this.stages) {
      hide(st.floor);
      hide(st.pool);
      if (st.group.position.y < py - 0.05) hide(st.group);
    }

    const prevTarget = renderer.getRenderTarget();
    const prevAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;        // 阴影贴图沿用主渲染的，不重复算
    renderer.setRenderTarget(this.reflRT);
    renderer.clear();
    renderer.render(this.scene, rc);
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.autoUpdate = prevAuto;
    for (const obj of hidden) obj.visible = true;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
