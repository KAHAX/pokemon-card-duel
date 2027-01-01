// 3D 视差：把宝可梦的 3D 模型放进卡牌内部
// 模型挂在卡牌的 tilt 节点下（跟着卡一起转），被「窗口模板」限制在立绘窗口里，
// 于是看上去模型是站在卡里面的；转动卡牌时产生真实的三维视差。
// 描边用「屏幕空间遮罩」：先把模型画进一张遮罩缓冲（只留剪影），再在窗口上按像素半径把遮罩向外扩一圈，
// 得到粗细均匀、不断线的轮廓线：黑圈 → 金圈 → 炫彩圈，金圈和炫彩圈上叠一层沿轮廓流动的光，外面再晕一圈辉光。
// 之前用几何外壳（inverted hull，沿平滑法线外扩、只画背面）：薄片 / 硬边 / 没焊接的接缝上外壳会裂开，
// 描边断断续续；遮罩只认剪影，和网格拓扑无关，所以每一只都能连成一圈。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { desktopGLTF, phoneGLTF, releaseModel } from '../../mobile/runtime.js?v=44';
import { PORTAL_LAYOUT, CARD_W, CARD_H } from './card.js?v=54';
import { lerp, clamp, ease, smoothstep } from './util.js?v=43';

// 遮罩通道专用图层：只有模型网格和窗口模板在这一层，主通道照常画全部图层
const MASK_LAYER = 7;
// 描边半径（CSS 像素，实际使用时乘设备像素比）
const OUTLINE_BLACK = 3.2; // 黑描边
const OUTLINE_GOLD = 6.6; // 金描边（套在黑描边外面）
const OUTLINE_IRID = 9.8; // 炫彩描边（最外圈，套在金描边外面）
const OUTLINE_GLOW = 1.0; // 辉光强度
const OUTLINE_SEAM = 6.0; // 缝检测半径：这么大的一圈全是模型，就当是被模型包住的缝 / 小孔

// 遮罩材质：把模型画成纯白剪影（不测深度，双面，窗口模板之内才画）
const MASK_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <morphtarget_pars_vertex>
void main(){
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
}
`;

const MASK_FRAG = /* glsl */ `
void main(){
  gl_FragColor = vec4(1.0);
}
`;

const OUTLINE_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 描边 / 辉光：在一张盖住立绘窗口的平面上，按像素半径把遮罩向外扩。
//  - 黑 / 金 / 炫彩三圈用「环形采样取最大值」= 精确的膨胀，细到 1px 的触须也不会漏；
//  - 金圈和炫彩圈上叠一层沿轮廓流动的光（斜向光带 + 绕轮廓转的高光 + 细碎流光），亮度顶到后期辉光阈值之上；
//  - 辉光直接用遮罩的 mip 层（mip 就是免费的模糊），越靠近轮廓越亮；金色 + 炫彩两层，都跟着流光呼吸；
//  - 预乘 alpha 输出：描边是不透明的环，辉光是叠加上去的光。
const OUTLINE_FRAG = /* glsl */ `
uniform sampler2D tMask;
uniform vec2 uInvRes;
uniform float uBlack;
uniform float uGold;
uniform float uIrid;
uniform float uGlow;
uniform float uSeam;
uniform float uDim;
uniform float uOpacity;
uniform float uTime;
uniform vec3 uBlackCol;
uniform vec3 uGoldCol;
uniform vec3 uGlowCol;
varying vec2 vUv;

// 光谱色（Zucconi 拟合）：和卡面覆膜 / 烫金用的是同一套薄膜干涉色
vec3 bump3(vec3 x, vec3 yoff){ vec3 y = 1.0 - x * x; return clamp(y - yoff, 0.0, 1.0); }
vec3 spectral(float w){
  float x = clamp(w, 0.0, 1.0);
  const vec3 c1 = vec3(3.54585104, 2.93225262, 2.41593945);
  const vec3 x1 = vec3(0.69549072, 0.49228336, 0.27699880);
  const vec3 y1 = vec3(0.02312639, 0.15225084, 0.52607955);
  const vec3 c2 = vec3(3.90307140, 3.21182957, 3.96587128);
  const vec3 x2 = vec3(0.11748627, 0.86755042, 0.66077860);
  const vec3 y2 = vec3(0.84897130, 0.88445281, 0.73949448);
  return bump3(c1 * (x - x1), y1) + bump3(c2 * (x - x2), y2);
}

void main(){
  vec2 p = gl_FragCoord.xy * uInvRes;
  // 辉光最远的一层（mip 4.6 ≈ 24px 的方框模糊）
  float far = textureLod(tMask, p, 4.6).r;
  // 离模型太远（连辉光都够不着）：直接跳过
  if (far < 0.002) discard;
  // 模型内部：这一块会被后画的模型盖住，不用算
  if (texture2D(tMask, p).r > 0.6) discard;
  // 模型内部的缝（T 型接缝 / 没焊接的边会漏出几像素的空隙）：缝里不能画描边
  //（否则模型身上会出现一条点状细线），直接跳过，让缝里露出的是卡面。两种缝分开判：
  //  1) 细缝：上下或左右 1.5px 两侧都是模型；
  //  2) 小孔 / 宽缝：以 uSeam 为半径的一圈（16 个方向）全是模型 = 被模型整个包住。
  // 轮廓外侧、凹角、窄缺口总有一个方向通向外面，不会被这两条判据吃掉。
  vec2 px = uInvRes * (uSeam * 0.25); // 1.5px（随设备像素比缩放）
  float mL = texture2D(tMask, p - vec2(px.x, 0.0)).r;
  float mR = texture2D(tMask, p + vec2(px.x, 0.0)).r;
  float mU = texture2D(tMask, p + vec2(0.0, px.y)).r;
  float mD = texture2D(tMask, p - vec2(0.0, px.y)).r;
  if ((mL > 0.6 && mR > 0.6) || (mU > 0.6 && mD > 0.6)) discard;
  float around = 1.0;
  #ifdef PHONE_OUTLINE
    const int seamSamples = 8;
    const int ringSamples = 16;
  #else
    const int seamSamples = 16;
    const int ringSamples = 24;
  #endif
  for (int i = 0; i < seamSamples; i++){
    float a = (float(i) + 0.5) * (6.2831853 / float(seamSamples));
    around = min(around, texture2D(tMask, p + vec2(cos(a), sin(a)) * uInvRes * uSeam).r);
  }
  if (around > 0.35) discard;

  // 三圈：黑 → 金 → 炫彩，半径一层比一层大，层层套着
  float dB = 0.0;
  float dG = 0.0;
  float dI = 0.0;
  vec2 acc = vec2(0.0); // 「哪些方向上有模型」的加权平均 = 指向模型的法线方向，用来算绕轮廓转的角度
  for (int i = 0; i < ringSamples; i++){
    float a = (float(i) + 0.5) * (6.2831853 / float(ringSamples));
    vec2 c = vec2(cos(a), sin(a));
    vec2 dir = c * uInvRes;
    dB = max(dB, texture2D(tMask, p + dir * (uBlack * 0.5)).r);
    dB = max(dB, texture2D(tMask, p + dir * uBlack).r);
    dG = max(dG, texture2D(tMask, p + dir * (uGold * 0.5)).r);
    dG = max(dG, texture2D(tMask, p + dir * uGold).r);
    float sI = max(texture2D(tMask, p + dir * (uIrid * 0.5)).r, texture2D(tMask, p + dir * uIrid).r);
    dI = max(dI, sI);
    acc += c * sI;
  }
  // 阈值留一点软过渡：遮罩边缘是抗锯齿过的，硬阈值会让外沿发锯齿
  dB = smoothstep(0.26, 0.62, dB);
  dG = smoothstep(0.26, 0.62, dG);
  dI = smoothstep(0.26, 0.62, dI);

  // ---------- 沿轮廓流动的光 ----------
  // 两道方向相反的斜向光带 + 两团绕着轮廓转的高光 + 沿轮廓的细碎流光。
  // 角度取「指向模型的法线方向」：同一个角度在整圈轮廓上只出现一次，所以高光是绕着模型走，不是整圈一起亮
  float ga = atan(acc.y, acc.x + 1e-5);
  vec2 fd1 = normalize(vec2(0.84, 0.54));
  vec2 fd2 = normalize(vec2(-0.62, 0.78));
  float ph1 = dot(p, fd1) * 3.2 - uTime * 0.42;
  float ph2 = dot(p, fd2) * 4.4 + uTime * 0.33;
  float sweep = pow(0.5 + 0.5 * cos(ph1 * 6.2832), 9.0) + 0.70 * pow(0.5 + 0.5 * cos(ph2 * 6.2832), 14.0);
  float orbit = 0.65 * pow(0.5 + 0.5 * cos(ga * 2.0 - uTime * 1.3), 8.0);
  float run = 0.5 + 0.5 * sin(dot(p, vec2(46.0, 29.0)) - uTime * 6.0 + ga * 3.0);
  float flow = sweep * (0.65 + 0.55 * run) + orbit;

  // ---------- 三圈的颜色 ----------
  // 金描边：亮金底 + 流动的高光。高光把亮度顶到后期辉光阈值之上，黄色描边自己就泛光
  vec3 gold = uGoldCol * (0.85 + 0.15 * run) + vec3(1.0, 0.85, 0.52) * flow * 0.80;
  // 炫彩描边：色相沿轮廓流动，亮度跟着流光走。光谱色两端（深蓝 / 深红）本来很暗，垫一层底亮才看得见
  vec3 ic = spectral(fract(dot(p, fd1) * 2.6 + dot(p, fd2) * 1.9 - uTime * 0.24)) * 0.88 + 0.12;
  vec3 iridCol = ic * (1.20 + 0.70 * flow) + vec3(1.0) * flow * 0.15;

  float aB = dB;
  float aG = dG * (1.0 - dB);
  float aI = dI * (1.0 - dG);
  float ringA = max(max(aB, aG), aI);
  vec3 ringCol = (uBlackCol * aB + gold * aG + iridCol * aI) / max(ringA, 1e-4) * uDim;

  // ---------- 辉光 ----------
  // 四层 mip 叠起来（≈ 3px / 6px / 12px / 24px 的方框模糊），越靠近描边越亮 ——
  // 金色那一层让黄色描边自己「发金色的光」，炫彩那一层贴着最外圈再晕一圈跟着色相走的柔光，
  // 两层都跟着流光一起呼吸
  float g = textureLod(tMask, p, 1.6).r * 0.40 + textureLod(tMask, p, 2.6).r * 0.32 + textureLod(tMask, p, 3.6).r * 0.26 + far * 0.22;
  vec3 halo = uGlowCol * g * (1.25 + 0.7 * flow) + ic * (g * 0.7 + far * 0.35) * (0.9 + 0.5 * flow);
  vec3 rgb = ringCol * ringA + halo * (uGlow * uDim) * (1.0 - ringA);
  gl_FragColor = vec4(rgb * uOpacity, ringA * uOpacity);
  #include <colorspace_fragment>
}
`;

const PORTAL_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PORTAL_FRAG = /* glsl */ `
varying vec2 vUv;
uniform vec4 uRect;
uniform vec2 uSize;
float sdRoundBox(vec2 p, vec2 b, float r){
  vec2 d = abs(p) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}
void main(){
  vec2 q = (vUv - 0.5) * uSize;
  if (sdRoundBox(q - uRect.xy, uRect.zw, 0.035) > 0.0) discard;
  gl_FragColor = vec4(0.0);
}
`;

// 归一化后模型（最大边长 = 1）的缩放上限（卡面单位）。
// 适配本身已经按「投影到卡面之后的范围」把模型收进安全区，所以体型再小的宝可梦也会撑满卡面；
// 这里只是给一个兜底，防止极端参数下模型大到离谱。
const MAX_STAGE = 3.4;
const CACHE_MAX = globalThis.__PK_MOBILE_LANDSCAPE ? 3 : 8; // 缓存的模型数：当前卡 ± 2 张 + 正在退场的那张
const PREFETCH_CONCURRENCY = globalThis.__PK_MOBILE_LANDSCAPE ? 1 : 2;
const SWAP_HOLD = 1.2; // 换卡后，旧模型在它自己那张卡上最多再留多久（秒）
const YAW = -0.32; // 模型绕 y 轴的朝向（弧度）
const Z0 = -0.46; // 模型在卡内的深度

// 模型可用范围（卡面单位）。
// BAND_BOTTOM：常规下沿 —— 普通 / 稀有卡就是立绘窗口的底边（模型必须整个留在框里），
//   全幅卡（SR / UR）收在招式面板上方；
// BAND_DEEP：SR / UR 的高个子模型允许压到的下沿。文字层画在模型之上，所以压到文字上只是把身体让到字后面，
//   既不会挡住字，又能让模型大一圈（怪力、仙子伊布、烈焰猴这类）。
//   普通 / 稀有卡不开放这段：它们的立绘窗口就是画框，模型不能出框。
// BAND_INSET：全幅卡顶部要给名称牌留出的高度。
const BAND_BOTTOM = [-0.256, -0.664, -0.85, -0.85];
const BAND_DEEP = [-0.6, -0.98, -1.18, -1.18];
const BAND_INSET = [0, 0, 0.273, 0.273];
const FILL_H = 0.92; // 纵向留一点余量：描边和透视会把它放大几个百分点
const FILL_W = 0.94;
const FULL_FROM = 1.5; // 稀有度达到 SR 才是全幅卡（窗口 = 整张卡）

// 逐只微调（按图鉴编号）。dx / dy 是卡面单位，yaw 是弧度。
// fill > 1 表示允许模型超出窗口（超出的部分由窗口模板裁掉，不会画到卡外）；
// anchor: 'bbox' 改成按轮廓包围盒居中（默认按面积加权中位数 = 身体中心）。
// band / fill 只在 SR / UR 全幅卡生效；N / R 卡（含稀有度被切换时）照常整只收在立绘框里。
const TUNE = {
  // 皮卡丘：尾巴又大又长，按包围盒居中身体会偏左 → 身体居中后再往右挪一点（尾巴仍收在框内）
  25: { dx: 0.08 },
  // 烈焰猴：身体偏左，往右挪一点居中。
  //（描边已经改成屏幕空间遮罩，粗细对每一只都一样，不再需要逐只调描边粗细）
  392: { dx: 0.04 },
  // 仙子伊布：比默认更侧一些，但不转到全侧
  700: { yaw: -0.64 },
  // 凤王 / 洛奇亚：翼展比卡面还宽 → 放大到超出窗口，超出的翅膀被模板裁掉（看不见了但不出卡）；
  //   上下也不避名称牌和招式面板（文字层在最上面）
  250: { fill: 1.2, band: [-1.4, 1.42] },
  249: { fill: 1.2, band: [-1.36, 1.4] },
  // 莱希拉姆 / 捷克罗姆 / 骑拉帝纳：放大并居中 —— 按轮廓包围盒居中，超出的部分被模板裁掉
  643: { fill: 1.15, anchor: 'bbox' },
  644: { fill: 1.581, anchor: 'bbox' },
  487: { fill: 1.15, anchor: 'bbox' },
};
const NO_TUNE = {};

const _invH = new THREE.Matrix4();
const _cam = new THREE.Vector3();
const _maskClear = new THREE.Color();
let portalGeometry = null;
let outlineGeometry = null;

// 把导出的飞行循环（JSON）做成 AnimationClip。
// 轨道名用骨骼节点名，three.js 按名字在模型里找节点；模型里没有的骨骼直接跳过。
// 四元数按 three.js 的内存顺序存：[x, y, z, w]。
function buildFlyClip(fly, root) {
  if (!fly || !fly.tracks || !(fly.fps > 0)) return null;
  const names = new Set();
  root.traverse((o) => {
    if (o.name) names.add(o.name);
  });
  const tracks = [];
  let frames = 0;
  for (const [name, ch] of Object.entries(fly.tracks)) {
    if (!names.has(name)) continue;
    const n = Math.max(ch.q ? ch.q.length / 4 : 0, ch.p ? ch.p.length / 3 : 0, ch.s ? ch.s.length / 3 : 0);
    if (n < 2) continue;
    frames = Math.max(frames, n);
    const times = new Float32Array(n);
    for (let i = 0; i < n; i++) times[i] = i / fly.fps;
    if (ch.q) tracks.push(new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, new Float32Array(ch.q)));
    if (ch.p) tracks.push(new THREE.VectorKeyframeTrack(`${name}.position`, times, new Float32Array(ch.p)));
    if (ch.s) tracks.push(new THREE.VectorKeyframeTrack(`${name}.scale`, times, new Float32Array(ch.s)));
  }
  if (!tracks.length) return null;
  return new THREE.AnimationClip(fly.name || 'fly', (frames - 1) / fly.fps, tracks);
}

// 采样方向：斐波那契球面（均匀）+ 26 个轴 / 棱 / 角方向（保证轴对齐包围盒是精确的）
const HULL_DIRS = (() => {
  const out = [];
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      for (const z of [-1, 0, 1]) {
        if (x || y || z) out.push([x, y, z]);
      }
    }
  }
  const n = 240;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let d = 0; d < n; d++) {
    const y = 1 - (2 * (d + 0.5)) / n;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = d * golden;
    out.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return out.map(([x, y, z]) => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  });
})();

// 面积加权的中位数：把 (值, 权重) 列表按值分桶，累加到一半权重时的位置
function weightedMedian(xs, ws) {
  const n = xs.length;
  if (!n) return null;
  let min = Infinity;
  let max = -Infinity;
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (xs[i] < min) min = xs[i];
    if (xs[i] > max) max = xs[i];
    total += ws[i];
  }
  if (!(total > 0) || max - min < 1e-9) return (min + max) / 2;
  const BINS = 256;
  const k = BINS / (max - min);
  const hist = new Float64Array(BINS);
  for (let i = 0; i < n; i++) hist[Math.min(BINS - 1, Math.floor((xs[i] - min) * k))] += ws[i];
  const half = total / 2;
  let acc = 0;
  for (let b = 0; b < BINS; b++) {
    if (acc + hist[b] >= half) {
      const f = hist[b] > 0 ? (half - acc) / hist[b] : 0;
      return min + (b + f) / k;
    }
    acc += hist[b];
  }
  return max;
}

// 采样模型的轮廓极值点 + 身体中心（模型空间，未归一化）。
//
// 这些模型是 SkinnedMesh：渲染出来的形状由骨骼决定，直接用 geometry 的 position 乘 matrixWorld
// 得到的是绑定姿势的形状，和屏幕上看到的完全不是一回事（模型会小一半、站位整体偏高）。
// 所以必须在动画的若干时间点上，先让骨骼求值，再取「蒙皮后」的顶点：
//   mixer.setTime(t) → root.updateMatrixWorld(true) → o.getVertexPosition(i, v) → applyMatrix4(o.matrixWorld)
// 注意必须用 updateMatrixWorld 而不是 updateWorldMatrix：SkinnedMesh 在前者里才会刷新 bindMatrixInverse。
//
// 全部顶点在多个时间点上取并集，再沿 HULL_DIRS 取最远点 —— 这些点都是凸包顶点，
// 它们的凸包与真实轮廓的支撑函数误差不到 0.5%，适配时投影这些点即可（不能用包围盒的 8 个角点：
// 角点上通常没有顶点，尾巴 / 翅膀伸出去的地方按角点算会让站位整体偏移）。
//
// 身体中心用「面积加权的中位数」（沿卡面上的横向轴）：尾巴又长又薄、占的面积小，中位数会落在身体上；
// 而对称展开的翅膀面积分布均匀，中位数就在正中 —— 比包围盒中心更适合当视觉中心。
function* sampleBatches(root, mixer, clip, yaw) {
  const v = new THREE.Vector3();
  const xs = [];
  const ws = [];
  const cs = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const steps = clip ? (globalThis.__PK_MOBILE_LANDSCAPE ? 4 : 8) : 1;
  const dur = clip ? Math.max(clip.duration, 0.01) : 0;
  // 顶点数特别多的模型按步长抽稀：现有模型只有 2~5 千顶点，步长恒为 1
  let total = 0;
  root.traverse((o) => {
    if (o.isMesh && o.geometry.attributes.position) total += o.geometry.attributes.position.count;
  });
  const stride = Math.max(1, Math.ceil((total * steps) / 240000));
  const all = new Float32Array(total * steps * 3);
  let length = 0;
  for (let s = 0; s < steps; s++) {
    if (mixer) mixer.setTime((dur * s) / steps);
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      const geo = o.geometry;
      const pos = geo.attributes.position;
      if (!pos) return;
      // 挂着骨架却没有蒙皮数据的网格：applyBoneTransform 会抛错，退回原始顶点
      const skin = o.isSkinnedMesh && o.skeleton && geo.attributes.skinIndex && geo.attributes.skinWeight;
      const n = pos.count;
      const p = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        if (o.isSkinnedMesh && !skin) v.fromBufferAttribute(pos, i);
        else o.getVertexPosition(i, v); // 同时处理形变目标
        v.applyMatrix4(o.matrixWorld);
        p[i * 3] = v.x;
        p[i * 3 + 1] = v.y;
        p[i * 3 + 2] = v.z;
      }
      if (stride === 1) {
        all.set(p, length);
        length += p.length;
      } else {
        for (let i = 0; i < n; i += stride) {
          all[length++] = p[i * 3];
          all[length++] = p[i * 3 + 1];
          all[length++] = p[i * 3 + 2];
        }
      }
      const idx = geo.index;
      if (idx) {
        const cnt = idx.count;
        for (let t = 0; t + 2 < cnt; t += 3) {
          const a = idx.getX(t) * 3;
          const b = idx.getX(t + 1) * 3;
          const c = idx.getX(t + 2) * 3;
          const abx = p[b] - p[a];
          const aby = p[b + 1] - p[a + 1];
          const abz = p[b + 2] - p[a + 2];
          const acx = p[c] - p[a];
          const acy = p[c + 1] - p[a + 1];
          const acz = p[c + 2] - p[a + 2];
          const area = Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx) * 0.5;
          if (area <= 0) continue;
          xs.push(((p[a] + p[b] + p[c]) * cs + (p[a + 2] + p[b + 2] + p[c + 2]) * sn) / 3);
          ws.push(area);
        }
      } else {
        // 没有索引缓冲的网格：面积未知，退回等权
        for (let i = 0; i < n; i++) {
          xs.push(p[i * 3] * cs + p[i * 3 + 2] * sn);
          ws.push(1);
        }
      }
    });
    yield;
  }
  if (mixer) mixer.setTime(0); // 采样完把动画拨回开头
  const n = length / 3;
  if (!n) return null;
  const picked = new Set();
  let axes = 0;
  for (const [dx, dy, dz] of HULL_DIRS) {
    let best = -Infinity;
    let bi = 0;
    for (let i = 0; i < n; i++) {
      const dot = all[i * 3] * dx + all[i * 3 + 1] * dy + all[i * 3 + 2] * dz;
      if (dot > best) {
        best = dot;
        bi = i;
      }
    }
    picked.add(bi);
    if (++axes % 16 === 0) yield;
  }
  const out = new Float32Array(picked.size * 3);
  let k = 0;
  for (const i of picked) {
    out[k++] = all[i * 3];
    out[k++] = all[i * 3 + 1];
    out[k++] = all[i * 3 + 2];
  }
  const mid = weightedMedian(xs, ws);
  // 身体中心：横向轴上「一半面积」的位置；沿投影方向放回去，布局里投影出来正好落在这个位置
  const cen = mid == null ? [0, 0, 0] : [mid * cs, 0, mid * sn];
  return { hull: out, cen };
}

// The build script uses this same sampler for the packaged mobile GLBs.
// 离线工具仍使用同步版本，运行时按同一顺序分批计算，所有姿势和轮廓方向不变。
function sampleSkinned(...args) {
  const batches = sampleBatches(...args);
  let step;
  do { step = batches.next(); } while (!step.done);
  return step.value;
}

async function fitInSlices(root, mixer, clip, yaw, signal) {
  const batches = sampleBatches(root, mixer, clip, yaw);
  let start = performance.now();
  for (;;) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const step = batches.next();
    if (step.done) return step.value;
    if (performance.now() - start < 4) continue;
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
    start = performance.now();
  }
}

export { buildFlyClip, sampleSkinned, TUNE, YAW };

function stencilOn(material) {
  material.stencilWrite = true;
  material.stencilRef = 1;
  material.stencilFunc = THREE.EqualStencilFunc;
  material.stencilFail = THREE.KeepStencilOp;
  material.stencilZFail = THREE.KeepStencilOp;
  material.stencilZPass = THREE.KeepStencilOp;
}

// 窗口模板：把模型限制在立绘窗口里（写模板缓冲，不写颜色和深度）
function makePortal() {
  if (!portalGeometry) portalGeometry = new THREE.PlaneGeometry(CARD_W, CARD_H, 1, 1);
  const mesh = new THREE.Mesh(
    portalGeometry,
    new THREE.ShaderMaterial({
      vertexShader: PORTAL_VERT,
      fragmentShader: PORTAL_FRAG,
      uniforms: {
        uRect: { value: new THREE.Vector4(0, 0, 1.1, 1.6) },
        uSize: { value: new THREE.Vector2(CARD_W, CARD_H) },
      },
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
      side: THREE.FrontSide,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    }),
  );
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.layers.enable(MASK_LAYER); // 遮罩通道里也要靠它把模型限制在窗口内
  return mesh;
}

// 描边 / 辉光平面：盖在立绘窗口上，从遮罩缓冲里把轮廓扩出来
function makeOutlineQuad() {
  if (!outlineGeometry) outlineGeometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  const mat = new THREE.ShaderMaterial({
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    defines: globalThis.__PK_MOBILE_LANDSCAPE ? { PHONE_OUTLINE: 1 } : {},
    uniforms: {
      tMask: { value: null },
      uInvRes: { value: new THREE.Vector2(1, 1) },
      uBlack: { value: OUTLINE_BLACK },
      uGold: { value: OUTLINE_GOLD },
      uIrid: { value: OUTLINE_IRID },
      uGlow: { value: OUTLINE_GLOW },
      uSeam: { value: OUTLINE_SEAM },
      uDim: { value: 1 },
      uOpacity: { value: 1 },
      uTime: { value: 0 },
      uBlackCol: { value: new THREE.Color(0.012, 0.012, 0.018) },
      // 金描边给到 1.45 的亮度：超过后期辉光的阈值，金线自己会泛出一圈光；
      // 绿 / 蓝压低一些，色调从淡黄拉到金色
      uGoldCol: { value: new THREE.Color(1.45, 0.74, 0.14) },
      uGlowCol: { value: new THREE.Color(1.3, 0.8, 0.22) },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    // 预乘 alpha：描边是不透明的环，辉光（alpha = 0 的部分）直接叠加在卡面上
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  stencilOn(mat); // 描边和模型一样，只画在立绘窗口里
  const mesh = new THREE.Mesh(outlineGeometry, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}

// 一个槽位 = 一只模型 + 它自己的窗口模板 + 描边平面。
// 两个槽位轮换：换卡时旧模型留在原来的卡牌上跟着滑走，新模型直接挂到新卡上，
// 整个过程两张卡都是 3D 的，不会出现「先平面再 3D」。
class Slot {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.portal = makePortal();
    this.quad = makeOutlineQuad();
    this.entry = null;
    this.view = null;
    this.cardId = -1;
    this.ready = false;
    this.pop = 0; // 首次加载的弹入
    this.swapK = 1; // 换卡时的轻微缩放
    this.ttl = 0;
    this.safe = null;
  }
}

export class ModelStage {
  constructor(app) {
    this.app = app;
    this.loader = new GLTFLoader();
    this.cache = new Map(); // id → entry
    this.pending = new Map(); // id → Promise
    this.fitCache = new Map(); // 模型被淘汰后只保留小型轮廓，不保留网格、骨骼或纹理
    this.lookahead = new Map(); // id → 当前预取优先级，0 为目标卡
    this.queue = [];
    this.slots = [new Slot(), new Slot()];
    this.cur = 0;
    this.lights = null;
    this.maskRT = null;
    // 遮罩材质：模型在这个通道里只写纯白剪影（不测深度、双面、只在窗口模板之内画）
    this.maskMat = new THREE.ShaderMaterial({
      vertexShader: MASK_VERT,
      fragmentShader: MASK_FRAG,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    stencilOn(this.maskMat);
    // Build the environment behind the initial loading screen, not during
    // the first wheel gesture when the resting model prefetch starts.
    if (app.mode3d && !app.phone) this._ensureLights();
  }

  // ---- 调试 / 外部读取用（当前槽位）----
  get view() { return this.slots[this.cur].view; }
  get ready() { return this.slots[this.cur].ready; }
  get cardId() { return this.slots[this.cur].cardId; }
  get holder() { return this.slots[this.cur].entry ? this.slots[this.cur].entry.holder : null; }
  get pop() { return this.slots[this.cur].pop; }
  set pop(v) { this.slots[this.cur].pop = v; }
  get safe() { return this.slots[this.cur].safe; }
  get xN() { return this.slots[this.cur].entry ? this.slots[this.cur].entry.xN : 1; }
  get yN() { return this.slots[this.cur].entry ? this.slots[this.cur].entry.yN : 1; }
  get zN() { return this.slots[this.cur].entry ? this.slots[this.cur].entry.zN : 1; }

  _ensureLights() {
    if (this.lights) return;
    const { scene, renderer } = this.app;
    const key = new THREE.DirectionalLight(0xfff0dc, 2.4);
    const rim = new THREE.DirectionalLight(0x6fb4ff, 1.9);
    rim.position.set(4.5, 3.2, -6.5);
    const fill = new THREE.DirectionalLight(0xb8ccff, 0.6);
    fill.position.set(5.5, 1.0, 6.5);
    const hemi = new THREE.HemisphereLight(0x8a98c0, 0x1c1612, 0.85);
    scene.add(key, rim, fill, hemi);
    this.lights = { key, rim, fill, hemi };

    // 环境贴图：暖上冷下的渐变穹顶 + 两盏柔光斑，模型暗部不发死
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const geo = new THREE.SphereGeometry(10, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main(){
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main(){
          vec3 d = normalize(vDir);
          float up = d.y * 0.5 + 0.5;
          vec3 warm = vec3(1.00, 0.80, 0.58);
          vec3 cool = vec3(0.36, 0.54, 0.95);
          vec3 dark = vec3(0.07, 0.07, 0.10);
          vec3 c = mix(dark, mix(cool, warm, smoothstep(0.38, 0.92, up)), smoothstep(0.0, 0.7, up));
          c += warm * pow(max(dot(d, normalize(vec3(-0.62, 0.42, 0.66))), 0.0), 5.0) * 1.4;
          c += cool * pow(max(dot(d, normalize(vec3(0.66, 0.34, -0.66))), 0.0), 7.0) * 1.0;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    envScene.add(new THREE.Mesh(geo, mat));
    const rt = globalThis.__PK_MOBILE_LANDSCAPE
      ? pmrem.fromScene(envScene, 0, .1, 100, { size: 64 })
      : pmrem.fromScene(envScene, 0.04);
    scene.environment = rt.texture;
    pmrem.dispose();
    geo.dispose();
    mat.dispose();
  }

  // 取模型：缓存命中直接返回，否则加载（同一只宝可梦并发只加载一次）
  _ensure(card) {
    const have = this.cache.get(card.id);
    if (have) {
      have.used = performance.now();
      return Promise.resolve(have);
    }
    const id = card.id;
    if (this.pending.has(id)) return this.pending.get(id);
    const controller = new AbortController();
    const task = this._build(card, controller.signal).then(entry => {
      if (controller.signal.aborted) {
        entry.mixer?.stopAllAction();
        releaseModel(entry.holder);
        throw new DOMException('Cancelled', 'AbortError');
      }
      this.cache.set(id, entry);
      this._evict();
      return entry;
    });
    // 来回滚动时可能刚取消便再次命中相同 id，旧任务不得清除重开的请求。
    task.card = card;
    task.cancel = () => {
      if (this.pending.get(id) === task) this.pending.delete(id);
      controller.abort();
    };
    this.pending.set(id, task);
    const finish = () => {
      if (this.pending.get(id) !== task) return;
      this.pending.delete(id);
      this._pump();
    };
    task.then(finish, finish);
    return task;
  }

  // 真正要看的卡不排在预取队尾，已在加载中的同一只直接复用。
  prepare(card) {
    this.requestedId = card.id;
    if (!this.cached(card.id) && !this.pending.has(card.id) && this.pending.size >= PREFETCH_CONCURRENCY) {
      // 折返时最远的推测请求让出并发名额。仍在预取窗口的卡移回队尾。
      const rank = task => this.lookahead.get(task.card.id) ?? Infinity;
      const last = [...this.pending.values()].sort((a, b) => rank(b) - rank(a))[0];
      last.cancel();
      if (this.lookahead.has(last.card.id)) this.queue.push(last.card);
    }
    return this._ensure(card);
  }

  // Queue the same shader variants used by PostFX before a prefetched
  // model moves on screen. Limit uploads to one model texture per frame.
  warmGPU() {
    const { renderer, scene, camera, post } = this.app;
    if (!this.lookahead.size || !renderer.extensions.has('KHR_parallel_shader_compile')) return;
    for (const id of this.lookahead.keys()) {
      const entry = this.cache.get(id);
      if (!entry || entry.gpuReady) continue;
      if (entry.holder.parent) { entry.gpuReady = true; continue; }
      if (!entry.maps) {
        const target = renderer.getRenderTarget();
        try {
          renderer.setRenderTarget(post.scene);
          if (!this.effectsCompiled) {
            renderer.compile(this.slots[0].quad, camera, scene);
            renderer.compile(this.slots[0].portal, camera, scene);
            this.effectsCompiled = true;
          }
          renderer.compile(entry.holder, camera, scene);
        } finally {
          renderer.setRenderTarget(target);
        }
        entry.maps = [...new Set(entry.mats.map(m => m.map).filter(Boolean))];
        return;
      }
      if (entry.maps.length) {
        renderer.initTexture(entry.maps.pop());
        return;
      }
      entry.gpuReady = true;
    }
  }

  cancelPreload() {
    this.queue.length = 0;
    this.lookahead.clear();
    this.requestedId = null;
    for (const task of this.pending.values()) task.cancel();
  }

  preload(cards, center, radius = 2, direction = 0) {
    const n = cards.length;
    const sign = direction < 0 ? -1 : 1;
    const offsets = [0];
    for (let d = 1; d <= radius; d++) offsets.push(sign * d, -sign * d);
    // 连续滚动时同方向排在前，静止时按近到远交替预热两侧。
    if (direction) offsets.sort((a, b) => Number(a * sign < 0) - Number(b * sign < 0));
    this.lookahead.clear();
    this.queue.length = 0;
    for (const offset of offsets) {
      const card = cards[((center + offset) % n + n) % n];
      if (!card?.model || this.lookahead.has(card.id)) continue;
      this.lookahead.set(card.id, this.lookahead.size);
      if (!this.cache.has(card.id) && !this.pending.has(card.id)) this.queue.push(card);
    }
    for (const [id, task] of this.pending) {
      if (id !== this.requestedId && !this.lookahead.has(id)) task.cancel();
    }
    this._pump();
  }

  _pump() {
    while (this.queue.length && this.pending.size < PREFETCH_CONCURRENCY) {
      const card = this.queue[0];
      // 手机两个挂载槽和切换目标可能正好占满 3 个名额，等新卡挂好再预取。
      const held = this._held();
      if (held.size >= CACHE_MAX && !held.has(card.id)) return;
      this.queue.shift();
      if (!this.cache.has(card.id) && !this.pending.has(card.id)) this._ensure(card);
    }
  }

  _held() {
    const keep = new Set();
    if (this.requestedId != null) keep.add(this.requestedId);
    for (const slot of this.slots) if (slot.entry) keep.add(slot.cardId);
    return keep;
  }

  _evict(limit = CACHE_MAX) {
    if (this.cache.size <= limit) return;
    const keep = this._held();
    const rank = id => this.lookahead.get(id) ?? Infinity;
    const old = [...this.cache.entries()].sort((a, b) => rank(b[0]) - rank(a[0]) || a[1].used - b[1].used);
    for (const [id, entry] of old) {
      if (this.cache.size <= limit) break;
      if (keep.has(id)) continue;
      this.cache.delete(id);
      entry.mixer?.stopAllAction();
      releaseModel(entry.holder);
    }
  }

  async _build(card, signal) {
    this._ensureLights();
    const tune = TUNE[card.id] || NO_TUNE;
    // 额外的动画（飞行循环）和模型一起加载
    const flyP = card.fly
      ? fetch(card.fly, signal ? { signal } : undefined)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
      : Promise.resolve(null);
    const model = (globalThis.__PK_MOBILE_LANDSCAPE ? phoneGLTF : desktopGLTF)(this.loader, card.model, signal);
    const [gltf, fly] = await Promise.all([model, flyP]);
    if (signal?.aborted) {
      releaseModel(gltf.scene);
      throw new DOMException('Cancelled', 'AbortError');
    }
    const root = gltf.scene;

    // 先建好动画并播放：采样轮廓必须用「蒙皮后」的顶点，所以要在动画的若干时间点上求值
    let mixer = null;
    let clip = null;
    const clips = gltf.animations || [];
    if (clips.length || (fly && fly.tracks)) {
      mixer = new THREE.AnimationMixer(root);
      const find = (re) => clips.find((c) => re.test(c.name));
      clip = (tune.clip && find(tune.clip)) || find(/defaultwait01_loop/i) || find(/wait\d*_loop/i) || find(/wait/i) || clips[0];
      if (clip) mixer.clipAction(clip).play();
      const flyClip = buildFlyClip(fly, root);
      if (flyClip) {
        // 飞行循环优先：把默认的待机动作停掉
        mixer.stopAllAction();
        clip = flyClip;
        mixer.clipAction(clip).play();
      }
    }

    // 轮廓极值点 + 身体中心（模型空间）：动画多个时间点上蒙皮后顶点的凸包
    const th = tune.yaw ?? YAW;
    const fit = gltf.phoneFit;
    const key = [card.model, card.fly, th, clip?.name].join('|');
    let raw = fit && fit.yaw === th && fit.clip === (clip?.name || '')
      ? fit : this.fitCache.get(key);
    if (raw) {
      mixer?.setTime(0);
    } else {
      try {
        raw = await fitInSlices(root, mixer, clip, th, signal);
        if (raw) this.fitCache.set(key, raw);
      } catch (err) {
        mixer?.stopAllAction();
        releaseModel(root);
        throw err;
      }
    }
    const box = new THREE.Box3();
    if (raw) {
      const p = new THREE.Vector3();
      for (let i = 0; i < raw.hull.length; i += 3) box.expandByPoint(p.set(raw.hull[i], raw.hull[i + 1], raw.hull[i + 2]));
    } else {
      box.setFromObject(root);
    }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    // 按「正面看到的大小」归一化：高度直接用 size.y，宽度要把模型绕 y 轴的朝向算进去
    // （模型在卡里会转约 -0.32 rad）。不按 z 方向的最大边归一化 —— 有些模型尾巴或手臂
    // 往后伸得很长，按 z 归一化会让身体在卡面上显得很小。
    const frontW = size.x * 0.95 + size.z * 0.31;
    const s = 1 / Math.max(size.y, frontW, 1e-4);
    // 归一化后的包围盒三边：pts 采样失败时 _layout 退回用它们当角点
    const xN = size.x * s;
    const yN = size.y * s;
    const zN = size.z * s;
    // 归一化后的轮廓极值点：x / z 以包围盒中心为原点，y 以底边为原点（模型站在 y=0 上）
    let pts = null;
    let cen = null;
    if (raw) {
      pts = new Float32Array(raw.hull.length);
      for (let i = 0; i < raw.hull.length; i += 3) {
        pts[i] = (raw.hull[i] - center.x) * s;
        pts[i + 1] = (raw.hull[i + 1] - box.min.y) * s;
        pts[i + 2] = (raw.hull[i + 2] - center.z) * s;
      }
      // 身体中心：横向轴上「一半面积」的位置，换算到归一化坐标（布局里投影出来正好落在这个位置）
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const m = (raw.cen[0] * cs + raw.cen[2] * sn - center.x * cs - center.z * sn) * s;
      cen = [m * cs, 0, m * sn];
    }
    // 正面看是「高个子」还是「矮胖型」：决定要不要往下压到文字上
    const aspect = yN / Math.max(frontW * s, 1e-4);
    const deep = smoothstep(0.7, 1.05, aspect);

    const inner = new THREE.Group();
    inner.add(root);
    inner.scale.setScalar(s);
    inner.position.set(-center.x * s, -box.min.y * s, -center.z * s);

    const holder = new THREE.Group();
    holder.add(inner);

    // 同一只模型里可能叠放了多种眼睛状态（eye_a / eye_b / eye_c + eyelid，位置几乎重合）：
    // 全部渲染会互相盖住，眼睛就糊了（呱呱泡蛙）。只保留默认睁眼的 eye_a。
    let hasEyeA = false;
    root.traverse((o) => {
      if (o.isMesh && /eye_a/i.test(o.name || '')) hasEyeA = true;
    });
    if (hasEyeA) {
      root.traverse((o) => {
        if (o.isMesh && /eye_[bc]|eyelid/i.test(o.name || '')) o.visible = false;
      });
    }

    const meshes = [];
    root.traverse((o) => {
      if (o.isMesh && o.visible) meshes.push(o);
    });
    const mats = new Set();
    for (const o of meshes) {
      o.frustumCulled = false;
      o.userData.orderOffset = 2;
      o.layers.enable(MASK_LAYER); // 遮罩通道：把这些网格画成剪影
      const list = Array.isArray(o.material) ? o.material : [o.material];
      list.forEach((m) => {
        m.transparent = true;
        if (globalThis.__PK_MOBILE_LANDSCAPE) m.forceSinglePass = true;
        stencilOn(m);
        // 双面绘制：这些模型的面片之间有 T 型接缝 / 没焊接的边，光栅化会留下单像素的缝。
        // 描边平面先于模型绘制，缝里会透出下面的描边（脸上那条点状细线）。
        // 打开双面后 three.js 会先画背面再画正面，背面把缝补上，缝里看到的是模型内壁而不是描边。
        m.side = THREE.DoubleSide;
        m.envMapIntensity = 0.85;
        if (typeof m.roughness === 'number') m.roughness = Math.max(0.42, m.roughness * 0.9);
        if (m.map) m.map.anisotropy = 4;
        m.needsUpdate = true;
        if (m.color && !m.userData.baseColor) {
          m.userData.baseColor = m.color.clone();
          m.userData.baseEnv = m.envMapIntensity;
          mats.add(m);
        }
      });
    }

    return {
      holder, mixer, clip, used: performance.now(),
      xN, yN, zN, pts, cen, aspect, deep,
      mats: [...mats],
      meshes,
      dim: 1,
      fade: 1,
    };
  }

  // 模型跟着卡牌一起压暗 / 淡出：退场时卡牌变暗、变透明，模型不变会像贴上去的贴纸
  //（描边 / 辉光的明暗在 update 里按 view.dim / view.fade 一起调）
  _setDim(entry, dim, fade) {
    if (!entry || (entry.dim === dim && entry.fade === fade)) return;
    entry.dim = dim;
    entry.fade = fade;
    for (const m of entry.mats) {
      m.color.copy(m.userData.baseColor).multiplyScalar(dim);
      m.envMapIntensity = m.userData.baseEnv * dim;
      m.opacity = fade;
    }
  }

  // 调试 / 截图用：让当前模型立刻到位，并撤掉退场中的那个
  settle() {
    const s = this.slots[this.cur];
    s.pop = 1;
    s.swapK = 1;
    for (const o of this.slots) if (o !== s) this._clear(o);
  }

  _mount(slot, entry) {
    if (slot.entry && slot.entry.holder.parent === slot.group) slot.group.remove(slot.entry.holder);
    slot.entry = entry;
    entry.used = performance.now();
    if (entry.holder.parent !== slot.group) slot.group.add(entry.holder);
  }

  _clear(slot) {
    if (slot.entry && slot.entry.holder.parent === slot.group) slot.group.remove(slot.entry.holder);
    slot.entry = null;
    slot.view = null;
    slot.cardId = -1;
    slot.retryAt = 0;
    slot.ready = false;
    slot.pop = 0;
    slot.swapK = 1;
    slot.ttl = 0;
    slot.group.visible = false;
    slot.portal.visible = false;
    slot.quad.visible = false;
  }

  _reparent(slot, view) {
    if (slot.group.parent !== view.tilt) view.tilt.add(slot.group);
    if (slot.portal.parent !== view.tilt) view.tilt.add(slot.portal);
    if (slot.quad.parent !== view.tilt) view.tilt.add(slot.quad);
  }

  // 缩放必须和布局同帧生效：否则模型会有一帧停在默认尺寸上
  _applyScale(slot) {
    if (slot.entry && slot.holderScale != null) slot.entry.holder.scale.setScalar(slot.holderScale);
  }

  // 把模型挂到当前卡牌上
  attach(view, card) {
    const cur = this.slots[this.cur];
    if (cur.cardId === card.id) {
      if (!cur.ready && this.cache.has(card.id)) {
        this._mount(cur, this.cache.get(card.id));
        cur.ready = true;
        cur.pop = cur.swapK = 1;
        cur.retryAt = 0;
      } else if (cur.retryAt && performance.now() >= cur.retryAt) {
        cur.retryAt = 0;
        this._load(cur, card);
      }
      if (cur.view !== view) {
        cur.view = view;
        this._reparent(cur, view);
      }
      this._layout(cur);
      return;
    }
    // 换卡：当前槽位留在原来的卡牌上继续显示（跟着它滑走），另一个槽位接手新卡
    cur.ttl = SWAP_HOLD;
    const next = this.slots[1 - this.cur];
    this.cur = 1 - this.cur;
    this._clear(next);
    next.view = view;
    next.cardId = card.id;
    this._reparent(next, view);
    const cached = this.cache.get(card.id);
    if (cached) {
      // 命中缓存：同步换上，不回退到平面立绘
      this._mount(next, cached);
      next.ready = true;
      next.pop = 1;
      next.swapK = 0;
    } else {
      next.ready = false;
      next.pop = 0;
      next.swapK = 1;
      this._load(next, card);
    }
    this._layout(next);
    this._applyScale(next);
    this._pump();
  }

  suspendPhone() {
    this.cancelPreload();
    this.maskRT?.dispose();
    this.maskRT = null;
    for (const slot of this.slots) slot.quad.material.uniforms.tMask.value = null;
    this._evict(1);
  }

  detach() {
    for (const s of this.slots) this._clear(s);
    if (globalThis.__PK_MOBILE_LANDSCAPE) this.suspendPhone();
  }

  async _load(slot, card) {
    try {
      const entry = await this._ensure(card);
      if (slot.cardId !== card.id) return; // 槽位已经换卡了
      this._mount(slot, entry);
      slot.ready = true;
      slot.pop = 0;
      slot.swapK = 1;
      this._layout(slot);
      this._applyScale(slot);
    } catch (err) {
      if (slot.cardId !== card.id || slot.ready) return;
      slot.retryAt = performance.now() + (err?.name === 'AbortError' ? 160 : 1800);
      if (err?.name === 'AbortError') return;
      console.warn('[card-vault] 3D 模型加载失败', card.id, err);
      slot.ready = false;
    }
  }

  // 缓存里已经有这只宝可梦的模型了吗（切换前判断能不能直接上 3D）
  cached(cardId) {
    return this.cache.has(cardId);
  }

  // 这张卡牌上现在是不是还挂着模型（退场中的那张卡要保持 3D，直到它和卡牌一起淡出）
  holds(view) {
    const old = this.slots[1 - this.cur];
    if (!old.view || old.view !== view || !old.ready || !old.entry) return false;
    const app = this.app;
    return app.mode3d && app.mode === 'focus' && old.ttl > 0 && view.fade > 0.02;
  }

  _layout(slot) {
    const view = slot.view;
    const entry = slot.entry;
    if (!view || !entry) return;
    const tune = TUNE[slot.cardId] || NO_TUNE;
    const r = clamp(view.rarityValue, 0, 3);
    const i0 = Math.min(2, Math.floor(r));
    const f = r - i0;
    const a = PORTAL_LAYOUT[i0];
    const b = PORTAL_LAYOUT[i0 + 1];
    const cx = lerp(a[0], b[0], f);
    const cy = lerp(a[1], b[1], f);
    const hw = lerp(a[2], b[2], f);
    const hh = lerp(a[3], b[3], f);
    const full = r >= FULL_FROM;
    // 可用范围：高个子模型可以往下压到文字上 —— 只对 SR / UR 全幅卡开放；
    // 普通 / 稀有卡的立绘窗口就是画框，模型必须整个留在框里，所以 band / fill 也不套用
    const deep = full ? (tune.deep ?? entry.deep) : 0;
    const band = full ? tune.band : null;
    const bottom = band
      ? band[0]
      : lerp(lerp(BAND_BOTTOM[i0], BAND_BOTTOM[i0 + 1], f), lerp(BAND_DEEP[i0], BAND_DEEP[i0 + 1], f), deep);
    const top = band ? band[1] : cy + hh - lerp(BAND_INSET[i0], BAND_INSET[i0 + 1], f);
    const fillW = full ? (tune.fill ?? FILL_W) : FILL_W;
    const fillH = tune.fillH ?? FILL_H;
    const bboxAnchor = tune.anchor === 'bbox';
    // 窗口模板就是立绘窗口本身：模型出了窗口就被裁掉，不会压到画框，也不会探出卡边
    slot.portal.material.uniforms.uRect.value.set(cx, cy, hw, hh);
    slot.safe = { cx, cy, hw, hh, bottom, top };
    // 绘制顺序：卡面 < 窗口模板 < 描边 / 辉光 < 模型 < 文字层
    const base = view.mesh.renderOrder;
    slot.portal.renderOrder = base + 1;
    slot.quad.renderOrder = base + 1.5;
    slot.quad.position.set(cx, cy, 0);
    slot.quad.scale.set(Math.max(0.01, hw * 2), Math.max(0.01, hh * 2), 1);
    slot.group.traverse((o) => {
      if (o.isMesh && o.userData.orderOffset != null) o.renderOrder = base + o.userData.orderOffset;
    });

    // 模型的站位：按「投影到卡面之后的范围」适配安全区（窗口内、避开名称牌和招式面板）。
    // 模型为了撑满卡面会探出卡面一截，靠前的部分被透视放大，尾巴长 / 鼻子尖的模型尤其明显，
    // 所以不能直接拿包围盒尺寸去算，要迭代求缩放与位置。
    const kStage = MAX_STAGE;
    _invH.copy(view.holder.matrixWorld).invert();
    const cam = _cam.copy(this.app.camera.position).applyMatrix4(_invH);
    const dist = Math.max(cam.z, 1);
    const th = tune.yaw ?? YAW;
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    const z0 = Z0;
    const xN = entry.xN;
    const yN = entry.yN;
    const zN = entry.zN;
    const pts = entry.pts;
    const cen = entry.cen;
    const np = pts ? pts.length / 3 : 0;
    let k = kStage;
    let x0 = cx;
    let y0 = (top + bottom) / 2 - (yN * k) / 2;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    let pcx = cx;
    // 轮廓极值点（没有就退回包围盒 8 个角点）→ 绕 y 轴转 → 投影到卡面，取投影后的范围
    const measure = () => {
      minX = Infinity;
      maxX = -Infinity;
      minY = Infinity;
      maxY = -Infinity;
      const count = np || 8;
      for (let i = 0; i < count; i++) {
        let lx;
        let ly;
        let lz;
        if (np) {
          lx = pts[i * 3] * k;
          ly = pts[i * 3 + 1] * k;
          lz = pts[i * 3 + 2] * k;
        } else {
          lx = (i & 1 ? 0.5 : -0.5) * xN * k;
          ly = (i & 2 ? 1 : 0) * yN * k;
          lz = (i & 4 ? 0.5 : -0.5) * zN * k;
        }
        const X = x0 + lx * cs + lz * sn;
        const Y = y0 + ly;
        const Z = z0 - lx * sn + lz * cs;
        const fz = dist / (dist - Z);
        const px = cam.x + (X - cam.x) * fz;
        const py = cam.y + (Y - cam.y) * fz;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      if (cen && !bboxAnchor) {
        const lx = cen[0] * k;
        const lz = cen[2] * k;
        const X = x0 + lx * cs + lz * sn;
        const Z = z0 - lx * sn + lz * cs;
        pcx = cam.x + (X - cam.x) * (dist / (dist - Z));
      } else {
        pcx = (maxX + minX) / 2;
      }
    };
    let fitK = 0;
    let fitH = 0;
    let fitW = 0;
    for (let it = 0; it < 6; it++) {
      measure();
      const kH = ((top - bottom) * fillH * k) / Math.max(maxY - minY, 1e-4);
      // 横向按「身体中心到最远一侧」算：长尾巴的模型以身体为中心排布，
      // 但最远的一侧（尾巴 / 翅膀）必须连描边一起收在窗口里 —— 半宽只给 hw * fillW，不再外扩。
      // 手动偏移 dx 也要占掉一部分余量，否则偏移那一侧的尾巴会被窗口边缘裁掉。
      const half = Math.max(pcx - minX, maxX - pcx, 1e-4);
      const kW = ((hw * fillW - Math.abs(tune.dx || 0)) * k) / half;
      k = Math.min(kH, kW, kStage);
      measure();
      y0 += (top + bottom) / 2 - (maxY + minY) / 2;
      x0 += cx + (tune.dx || 0) - pcx;
      fitK = k;
      fitH = kH;
      fitW = kW;
    }
    measure(); // 用最终的 k / x0 / y0 再量一次：调试与自检读到的是实际投影范围
    slot.fit = { k, kH: fitH, kW: fitW, minX, maxX, minY, maxY, pcx, x0, y0, cx, hw, hh, cy, deep, full };
    const popScale = lerp(0.55, 1, ease.outBack(clamp(slot.pop)));
    const swapScale = lerp(0.9, 1, ease.outCubic(clamp(slot.swapK)));
    slot.holderScale = k * popScale * swapScale;
    // 模型底边在 holder 的 y=0；投影后的身体质心落在窗口中心
    entry.holder.position.set(x0, y0, z0);
    entry.holder.rotation.y = th;
    slot.yaw = th;
  }

  update(dt, time) {
    const cur = this.slots[this.cur];
    if (!cur.view) return;
    const on = this.app.mode3d && this.app.mode === 'focus' &&
      (!globalThis.__PK_MOBILE_LANDSCAPE || cur.view.material.uniforms.uCamLocal.value.z > 0);
    // 当前卡
    cur.group.visible = on && cur.ready;
    cur.portal.visible = on && cur.ready;
    cur.quad.visible = on && cur.ready && !!cur.entry;
    if (on) {
      cur.pop = Math.min(1, cur.pop + dt * 2.4);
      cur.swapK = Math.min(1, cur.swapK + dt * 4.2);
      if (cur.entry) {
        if (cur.entry.mixer) cur.entry.mixer.update(dt);
        this._setDim(cur.entry, cur.view.dim, cur.view.fade);
        this._layout(cur);
        this._applyScale(cur);
      }
    }
    // 退场中的卡：模型跟着它滑走、一起压暗淡出，直到卡牌消失
    const old = this.slots[1 - this.cur];
    if (old.view && old.ready && old.entry) {
      const show = this.holds(old.view);
      old.ttl -= dt;
      old.group.visible = show;
      old.portal.visible = show;
      old.quad.visible = show;
      if (show) {
        if (old.entry.mixer) old.entry.mixer.update(dt);
        this._setDim(old.entry, old.view.dim, old.view.fade);
        this._layout(old);
        this._applyScale(old);
      } else if (old.ttl <= 0) {
        this._clear(old);
        this._pump();
      }
    }
    if (this.lights) {
      const d = this.app.lightDir;
      this.lights.key.position.set(d.x * 8, d.y * 8, d.z * 8);
    }
    if (cur.entry && on) cur.entry.holder.rotation.y = cur.yaw + Math.sin(time * 0.6) * 0.06;
    if (old.entry && old.group.visible) old.entry.holder.rotation.y = old.yaw + Math.sin(time * 0.6) * 0.06;
    // 遮罩通道 + 描边 / 辉光参数（必须在主通道之前画完）
    this._syncOutline(time);
  }

  // 把当前可见槽位的模型画成剪影，再把描边 / 辉光平面的参数对齐到这张遮罩缓冲
  _syncOutline(time) {
    const live = this.slots.filter((s) => s.quad.visible && s.group.visible);
    if (!live.length) return;
    const rt = this._renderMask(live);
    if (!rt) return;
    const pr = this.app.phone ? this.app.pixelRatio : (this.app.renderer?.getPixelRatio?.() || 1);
    for (const s of live) {
      const u = s.quad.material.uniforms;
      u.tMask.value = rt.texture;
      // gl_FragCoord is in scene pixels even when the silhouette is smaller.
      // Keep outline radii and alignment tied to the full-size card.
      u.uInvRes.value.set(1 / this.app.post.scene.width, 1 / this.app.post.scene.height);
      u.uBlack.value = OUTLINE_BLACK * pr;
      u.uGold.value = OUTLINE_GOLD * pr;
      u.uIrid.value = OUTLINE_IRID * pr;
      u.uSeam.value = OUTLINE_SEAM * pr;
      u.uTime.value = time || 0;
      u.uDim.value = s.view ? (s.view.dim ?? 1) : 1;
      u.uOpacity.value = s.view ? (s.view.fade ?? 1) : 1;
    }
  }

  // 遮罩通道：只画 MASK_LAYER 上的东西（窗口模板 + 模型），模型临时换成纯白遮罩材质
  _renderMask(live) {
    const app = this.app;
    const r = app.renderer;
    const scene = app.scene;
    const camera = app.camera;
    const post = app.post;
    if (!r || !scene || !camera || !post || !post.scene) return null;
    // Only the mipmapped silhouette is downsampled, never the model or text.
    const scale = globalThis.__PK_MOBILE_LANDSCAPE
      ? Math.min(1, Math.sqrt(910000 / (post.scene.width * post.scene.height))) : 1;
    const W = Math.round(post.scene.width * scale);
    const H = Math.round(post.scene.height * scale);
    if (!this.maskRT || this.maskRT.width !== W || this.maskRT.height !== H) {
      if (this.maskRT) this.maskRT.dispose();
      this.maskRT = new THREE.WebGLRenderTarget(W, H, {
        // The outline samples red only. R8 keeps the mip chain compact.
        format: globalThis.__PK_MOBILE_LANDSCAPE ? THREE.RedFormat : THREE.RGBAFormat,
        depthBuffer: true, // 模板附件要靠深度 + 模板的 renderbuffer 一起挂
        stencilBuffer: true,
        samples: globalThis.__PK_MOBILE_LANDSCAPE ? 0 : 4, // 遮罩边缘抗锯齿：描边外沿才不会发锯齿
        generateMipmaps: true, // mip 层 = 免费的模糊，辉光直接用
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
      });
    }
    const swapped = [];
    for (const s of live) {
      s.group.traverse((o) => {
        if (!o.isMesh) return;
        swapped.push(o, o.material);
        o.material = this.maskMat;
      });
    }
    const prevTarget = r.getRenderTarget();
    const prevLayers = camera.layers.mask;
    const prevBg = scene.background;
    const prevAuto = r.autoClear;
    const prevAlpha = r.getClearAlpha();
    const prevColor = r.getClearColor(_maskClear);
    try {
      scene.background = null; // 背景色 / 背景贴图会把遮罩整张涂掉
      camera.layers.set(MASK_LAYER);
      r.setRenderTarget(this.maskRT);
      r.setClearColor(0x000000, 0);
      r.autoClear = false;
      r.clear(true, true, true);
      r.render(scene, camera);
    } finally {
      r.setRenderTarget(prevTarget);
      r.setClearColor(prevColor, prevAlpha);
      r.autoClear = prevAuto;
      camera.layers.mask = prevLayers;
      scene.background = prevBg;
      for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1];
    }
    return this.maskRT;
  }
}
