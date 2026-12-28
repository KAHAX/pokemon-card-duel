// 收复 UR 卡展示台：粒子汇聚 → 能量凝聚轮廓 → 星爆铸造 UR / 闪光 UR 传说卡 + 完整视差 + 内嵌 3D 模型
import * as THREE from 'three';
import { CardAssets, CardView, CARD_W, CARD_H } from '../../vault/src/card.js?v=44';
import { loadRankIcons } from '../../vault/src/frames.js?v=44';
import { ModelStage } from '../lib/model3d.js?v=44';
import { BG_VERT, BG_FRAG } from '../lib/shaders.js';
import { PostFX } from '../lib/post.js?v=44';
import { clamp, damp, ease } from '../lib/util.js?v=43';
import { sfx } from '../lib/sfx.js';
import { FULL_VALUES } from './card-baker.js?v=45';

const FOV = 30;
const TAN = Math.tan((FOV * Math.PI) / 360);
const FORGE_IMPACT = 1.06; // 粒子完全汇聚并爆裂凝聚成卡牌的精确时刻（秒）

// ---- 1) 560 颗 GPU 三阶段铸卡微粒（汇聚漩涡 + 成型爆散星屑 + 常驻微光） ----
const FORGE_PT_VERT = /* glsl */ `
attribute vec3 aTarget; // 最终汇聚到卡面边框/表面的目标 3D 坐标
attribute vec4 aSeed;   // x: role (0=汇聚, 1=爆散, 2=常驻), y: phase, z: radius, w: angle
attribute vec3 aDir;    // 爆散方向
uniform float uTime;
uniform float uPixelRatio;
varying float vAlpha;
varying float vHeat;
varying float vStar;
varying float vRole;

void main() {
  float role = aSeed.x;
  float ph = aSeed.y;
  float rad = aSeed.z;
  float ang0 = aSeed.w;
  vRole = role;
  vHeat = fract(ph * 5.17 + rad * 0.61);
  vStar = smoothstep(0.62, 0.94, fract(ph * 17.3));

  vec3 pos = vec3(0.0);
  float alpha = 0.0;
  float ptSize = 5.0;

  if (role < 0.5) {
    // Role 0: 星尘漩涡汇聚到 2.5 x 3.5 卡牌轮廓与表面（0.0s -> 1.08s）
    float t0 = ph * 0.24;
    float u = clamp((uTime - t0) / max(0.35, 1.08 - t0), 0.0, 1.0);
    // 先加速旋入、临近卡面迅速锁死
    float easeIn = 1.0 - pow(1.0 - u, 2.75);
    float spiralAng = ang0 + (1.0 - easeIn) * (4.8 + ph * 3.2);
    float rOut = (2.6 + rad * 4.4) * pow(1.0 - easeIn, 1.35);
    vec3 startPos = vec3(
      cos(spiralAng) * rOut * 1.15,
      sin(spiralAng) * rOut * 0.92 + (ph - 0.5) * 1.6 * (1.0 - easeIn),
      (rad - 0.45) * 3.4 * (1.0 - easeIn)
    );
    pos = mix(startPos, aTarget, easeIn);
    // 汇聚到终点后，在铸卡爆发瞬间（1.06s~1.34s）炽亮融合消散
    float fuseFade = 1.0 - smoothstep(1.06, 1.36, uTime);
    float appear = smoothstep(0.0, 0.08, u);
    float flashBoost = 1.0 + exp(-pow((uTime - 1.06) * 11.0, 2.0)) * 1.35;
    alpha = appear * fuseFade * flashBoost;
    ptSize = (3.4 + rad * 5.0 + vStar * 5.2) * (0.72 + 0.52 * easeIn);
  } else if (role < 1.5) {
    // Role 1: 铸卡瞬间从卡面四周爆裂飞溅的璀璨星尘（1.05s -> 2.35s）
    float bt = clamp((uTime - 1.04 - ph * 0.08) / 1.25, 0.0, 1.0);
    float easeOut = 1.0 - pow(1.0 - bt, 3.0);
    pos = aTarget * (0.72 + easeOut * 0.55) + aDir * (easeOut * (1.45 + rad * 2.15));
    pos.y += bt * 0.35 - bt * bt * 0.28;
    float twinkle = 0.55 + 0.45 * sin(uTime * 24.0 + ph * 39.0);
    alpha = smoothstep(0.0, 0.05, bt) * smoothstep(1.0, 0.22, bt) * twinkle;
    ptSize = (3.2 + rad * 5.6 + vStar * 5.8) * (1.18 - bt * 0.52);
  } else {
    // Role 2: 铸成后的 UR 传说卡常驻微光星屑（1.25s+）
    float appear = smoothstep(1.22, 1.95, uTime);
    float cyc = fract(ph + uTime * (0.08 + rad * 0.07));
    float ang = ang0 + uTime * (0.32 + rad * 0.24);
    float rx = 1.55 + rad * 1.45;
    float ry = -2.1 + cyc * 4.2;
    pos = vec3(cos(ang) * rx, ry, sin(ang) * 0.75 - 0.15);
    float twinkle = 0.42 + 0.58 * sin(uTime * 6.5 + ph * 45.0);
    alpha = appear * smoothstep(0.0, 0.18, cyc) * smoothstep(1.0, 0.80, cyc) * twinkle * 0.78;
    ptSize = 2.6 + rad * 3.8 + vStar * 3.6;
  }

  vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(ptSize * uPixelRatio * (9.2 / max(2.2, -mv.z)), 1.2, 22.0);
}
`;
const FORGE_PT_FRAG = /* glsl */ `
uniform vec3 uCol1;
uniform vec3 uCol2;
varying float vAlpha;
varying float vHeat;
varying float vStar;
varying float vRole;
void main() {
  if (vAlpha <= 0.008) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  float core = exp(-d2 * 28.0);
  float halo = exp(-d2 * 4.8) * 0.44;
  float crossStar = (exp(-abs(p.y) * 24.0 - abs(p.x) * 4.2) + exp(-abs(p.x) * 24.0 - abs(p.y) * 4.2)) * 0.65 * vStar;
  float shape = (core + halo + crossStar) * smoothstep(1.0, 0.46, d2);
  vec3 gold = vec3(1.0, 0.87, 0.52);
  vec3 pink = vec3(1.0, 0.56, 0.86);
  vec3 tint = mix(mix(uCol1, uCol2, vHeat), mix(gold, pink, smoothstep(0.55, 0.95, vHeat)), 0.52);
  vec3 col = mix(tint, vec3(1.0, 0.99, 0.95), clamp(core * 0.90 + crossStar * 0.45, 0.0, 1.0));
  float boost = vRole > 1.5 ? 1.25 : 1.75;
  gl_FragColor = vec4(col * shape * vAlpha * boost, clamp(shape * vAlpha, 0.0, 1.0));
}
`;

// ---- 2) 卡牌汇聚轮廓能量框 + 铸造扫光着色器 ----
const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const FORGE_FRAME_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

void main() {
  // 平面尺寸 3.1 x 4.1，映射到世界半宽/半高（卡牌真实半宽 1.25、半高 1.75）
  vec2 p = (vUv - 0.5) * vec2(3.1, 4.1);
  float d = sdRoundBox(p, vec2(1.25, 1.75), 0.14);
  float ang = atan(p.y, p.x);

  // 1) 汇聚阶段：能量轮廓逐渐亮起，两道流光沿卡框高速疾走凝聚
  float build = smoothstep(0.18, 0.98, uTime);
  float die = 1.0 - smoothstep(1.08, 1.58, uTime);
  float border = exp(-abs(d) * 26.0);
  float outerGlow = exp(-abs(d) * 6.5) * 0.42;
  float runner = pow(0.5 + 0.5 * sin(ang * 2.0 - uTime * 9.5), 4.0) * exp(-abs(d) * 14.0);
  float innerMist = smoothstep(0.06, -0.45, d) * (0.18 + 0.25 * build) * (1.0 - smoothstep(1.02, 1.22, uTime));
  float mistWave = 0.65 + 0.35 * sin(p.y * 5.0 - uTime * 8.0 + sin(p.x * 4.0));

  // 2) 铸卡瞬间（1.02s -> 1.56s）：炽亮垂直光幕横扫卡面，定格实体 UR 卡
  float scanU = clamp((uTime - 1.00) / 0.52, 0.0, 1.0);
  float scanY = mix(-2.1, 2.1, scanU);
  float inCard = smoothstep(0.04, -0.02, d);
  float scanBeam = exp(-pow((p.y - scanY) * 4.2, 2.0)) * inCard * sin(scanU * 3.14159265) * 1.35;

  // 3) 爆闪星芒中心（1.06s）
  float flash = exp(-pow((uTime - 1.06) * 10.5, 2.0));
  float centerCore = exp(-dot(p, p) * 1.4) * flash * 0.95;

  float lum = ((border * (0.55 + 0.85 * build) + outerGlow * build + runner * 1.15) * die)
    + innerMist * mistWave * die
    + scanBeam
    + centerCore;
  if (lum < 0.006) discard;

  vec3 prism = 0.5 + 0.5 * cos(ang * 2.0 - uTime * 3.5 + vec3(0.0, 2.1, 4.2));
  vec3 gold = vec3(1.0, 0.88, 0.54);
  vec3 col = mix(mix(uCol1, uCol2, clamp(vUv.y, 0.0, 1.0)), gold, 0.45);
  col = mix(col, prism * 1.2, 0.32 * (runner + scanBeam));
  col = mix(col, vec3(1.0, 0.99, 0.95), clamp(border * 0.55 + scanBeam * 0.65 + centerCore, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.22, clamp(lum, 0.0, 1.0));
}
`;

// ---- 3) 背后双阶段星轨汇聚环 + 铸卡爆裂光环 ----
const FORGE_RING_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  // 阶段 A（0.0s -> 1.06s）：星环由外向内收缩汇聚
  float cU = clamp(uTime / 1.06, 0.0, 1.0);
  float cRad = mix(0.92, 0.14, cU * cU);
  float cRing = exp(-pow((r - cRad) * 20.0, 2.0)) * smoothstep(0.0, 0.15, cU) * (1.0 - smoothstep(0.92, 1.0, cU));
  float cRing2 = exp(-pow((r - min(0.95, cRad * 1.38)) * 24.0, 2.0)) * 0.48 * smoothstep(0.0, 0.2, cU) * (1.0 - smoothstep(0.88, 1.0, cU));
  float vortex = pow(0.5 + 0.5 * sin(ang * 8.0 + r * 14.0 - uTime * 9.0), 5.0)
    * exp(-pow((r - cRad) * 5.0, 2.0)) * 0.45 * smoothstep(0.1, 0.8, cU) * (1.0 - smoothstep(0.94, 1.0, cU));

  // 阶段 B（1.06s -> 2.10s）：铸卡成型瞬间向四周展开的双层虹彩冲击星环 + 八芒星光束
  float eU = clamp((uTime - 1.05) / 1.05, 0.0, 1.0);
  float eEase = 1.0 - pow(1.0 - eU, 2.8);
  float eRad = mix(0.14, 0.96, eEase);
  float eFade = smoothstep(0.0, 0.06, eU) * smoothstep(1.0, 0.24, eU);
  float eRing = exp(-pow((r - eRad) * 22.0, 2.0)) * eFade * 1.05;
  float eRing2 = exp(-pow((r - eRad * 0.68) * 26.0, 2.0)) * eFade * 0.58;
  float rays = pow(0.5 + 0.5 * sin(ang * 8.0 - uTime * 1.2), 10.0) * exp(-r * 2.6) * eFade * 0.72;
  float flash = exp(-pow((uTime - 1.06) * 9.5, 2.0)) * exp(-r * r * 5.5) * 0.95;

  float edge = smoothstep(1.0, 0.76, r);
  float lum = (cRing + cRing2 + vortex + eRing + eRing2 + rays + flash) * edge;
  if (lum < 0.006) discard;

  vec3 prism = 0.5 + 0.5 * cos(ang * 3.0 - uTime * 2.8 + vec3(0.0, 2.0, 4.0));
  vec3 gold = vec3(1.0, 0.87, 0.52);
  vec3 col = mix(mix(uCol1, uCol2, 0.5), gold, 0.48);
  col = mix(col, prism * 1.18, 0.36 * (eRing + rays + vortex));
  col = mix(col, vec3(1.0, 0.99, 0.94), clamp(flash + eRing * 0.35 + cRing * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.18, clamp(lum, 0.0, 1.0));
}
`;

export class CaptureStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ready = false;
    this.visible = false;
    this.running = false;
    this.card = null;
    this.rank = '日';
    this.shiny = false;
    this.mode3d = false;
    this.time = 0;
    this.last = 0;
    this.rise = 0;
    this.forgeImpacted = false;
    this.w = 1;
    this.h = 1;
    this.pixelRatio = 1;
    this.ptr = { x: 0, y: 0, tx: 0, ty: 0 };
    this.drag = { on: false, yaw: 0, pitch: 0, tyaw: 0, tpitch: 0, px: 0, py: 0 };
    this.bgA = new THREE.Color(0.1, 0.1, 0.14);
    this.bgB = new THREE.Color(0.06, 0.06, 0.1);
    this.forge = null;
    this._frame = this._frame.bind(this);
    this._bindPointer();
  }

  init(shared) {
    if (!this.initializing) {
      this.initializing = this._init(shared).catch(err => {
        this.initializing = null;
        throw err;
      });
    }
    return this.initializing;
  }

  _initForgeFx() {
    const isMobile = typeof window !== 'undefined' && (
      window.matchMedia?.('(pointer: coarse)').matches ||
      Math.min(window.innerWidth, window.innerHeight) <= 768
    );
    const nConv = isMobile ? 220 : 340;
    const nBurst = isMobile ? 96 : 140;
    const nAmb = isMobile ? 48 : 80;
    const total = nConv + nBurst + nAmb;

    const pos = new Float32Array(total * 3);
    const target = new Float32Array(total * 3);
    const seed = new Float32Array(total * 4);
    const dir = new Float32Array(total * 3);

    let rng = 20261225;
    const rnd = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
    const hw = CARD_W * 0.5; // 1.25
    const hh = CARD_H * 0.5; // 1.75

    // 在卡牌边框或表面随机采样一个点，让汇聚粒子真的「拼出」一张卡牌轮廓！
    const sampleCardPoint = (borderBias) => {
      if (rnd() < borderBias) {
        const perim = rnd() * 2 * (CARD_W + CARD_H);
        let x, y;
        if (perim < CARD_W) { x = -hw + perim; y = hh; }
        else if (perim < CARD_W + CARD_H) { x = hw; y = hh - (perim - CARD_W); }
        else if (perim < 2 * CARD_W + CARD_H) { x = hw - (perim - CARD_W - CARD_H); y = -hh; }
        else { x = -hw; y = -hh + (perim - 2 * CARD_W - CARD_H); }
        return [x + (rnd() - 0.5) * 0.08, y + (rnd() - 0.5) * 0.08, (rnd() - 0.5) * 0.08];
      }
      return [(rnd() * 2 - 1) * hw * 0.94, (rnd() * 2 - 1) * hh * 0.94, (rnd() - 0.5) * 0.06];
    };

    for (let i = 0; i < total; i++) {
      const role = i < nConv ? 0 : (i < nConv + nBurst ? 1 : 2);
      const [tx, ty, tz] = sampleCardPoint(role === 0 ? 0.62 : 0.78);
      target[i * 3 + 0] = tx;
      target[i * 3 + 1] = ty;
      target[i * 3 + 2] = tz;

      seed[i * 4 + 0] = role;
      seed[i * 4 + 1] = rnd();
      seed[i * 4 + 2] = rnd();
      seed[i * 4 + 3] = rnd() * Math.PI * 2;

      const a = Math.atan2(ty, tx) + (rnd() - 0.5) * 0.65;
      const elev = (rnd() - 0.45) * 0.85;
      dir[i * 3 + 0] = Math.cos(a) * (0.7 + rnd() * 0.6);
      dir[i * 3 + 1] = Math.sin(a) * (0.7 + rnd() * 0.6);
      dir[i * 3 + 2] = elev;
    }

    const ptGeo = new THREE.BufferGeometry();
    ptGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    ptGeo.setAttribute('aTarget', new THREE.BufferAttribute(target, 3));
    ptGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    ptGeo.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
    const ptUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uCol1: { value: new THREE.Color('#ffd87a') },
      uCol2: { value: new THREE.Color('#ff86d8') },
    };
    const ptMat = new THREE.ShaderMaterial({
      vertexShader: FORGE_PT_VERT,
      fragmentShader: FORGE_PT_FRAG,
      uniforms: ptUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    const points = new THREE.Points(ptGeo, ptMat);
    points.frustumCulled = false;
    points.renderOrder = 40;

    // 发光卡牌轮廓能量框 + 垂直锻造光扫
    const frameUniforms = {
      uTime: { value: 0 },
      uCol1: { value: new THREE.Color('#ffd87a') },
      uCol2: { value: new THREE.Color('#ff86d8') },
    };
    const frameMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: FORGE_FRAME_FRAG,
      uniforms: frameUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const frameMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 4.1), frameMat);
    frameMesh.position.set(0, 0, 0.08);
    frameMesh.renderOrder = 38;

    // 背后双阶段星环（收缩汇聚 + 铸卡扩散星芒）
    const ringUniforms = {
      uTime: { value: 0 },
      uCol1: { value: new THREE.Color('#ffd87a') },
      uCol2: { value: new THREE.Color('#ff86d8') },
    };
    const ringMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: FORGE_RING_FRAG,
      uniforms: ringUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const ringMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 6.4), ringMat);
    ringMesh.position.set(0, 0, -0.25);
    ringMesh.renderOrder = -2;

    const group = new THREE.Group();
    group.add(ringMesh, frameMesh, points);
    group.visible = false;
    this.scene.add(group);
    this.forge = { group, ptUniforms, frameUniforms, ringUniforms, frameMesh };
  }

  async _init(shared) {
    await loadRankIcons();
    const canvas = this.canvas;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !globalThis.__PK_MOBILE_LANDSCAPE,
      alpha: false,
      stencil: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0x050507, 1);
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
    this.lightDir = new THREE.Vector3(-0.45, 0.55, 0.7).normalize();

    this.mode = 'focus';
    this.mode3d = false;

    const bgMat = new THREE.ShaderMaterial({
      vertexShader: BG_VERT,
      fragmentShader: BG_FRAG,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) },
        uColA: { value: new THREE.Color() },
        uColB: { value: new THREE.Color() },
        uCenter: { value: new THREE.Vector2(0.5, 0.52) },
        uTime: { value: 0 },
        uGlow: { value: 1 },
        uFloor: { value: 0.65 },
        uDim: { value: 1 },
        uPack: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
    bg.frustumCulled = false;
    bg.renderOrder = -1000;
    this.scene.add(bg);
    this.bg = bg;

    this.post = new PostFX(renderer, { stencil: true });
    this.post.uniforms.uBloom.value = 0.28;
    this.post.uniforms.uHalo.value = 0.16;
    this.post.uniforms.uGrain.value = 0.022;
    this.post.uniforms.uAberr.value = 0.0044;
    this.post.uniforms.uVignette.value = 0.42;
    const pu = this.post.uniforms;
    if (pu.uNear) pu.uNear.value = 0.1;
    if (pu.uFar) pu.uFar.value = 200;
    if (pu.uFocusNear) pu.uFocusNear.value = 1e5;
    if (pu.uFocusFar) pu.uFocusFar.value = 1e6;

    this.assets = new CardAssets(renderer, globalThis.__PK_MOBILE_LANDSCAPE ? 3 : 24);
    if (globalThis.__PK_MOBILE_LANDSCAPE) await this.assets.initPhoneFrames();
    else this.assets.initFrames(shared);
    this.model3d = new ModelStage(this);
    this.view = new CardView(this.assets);
    this.view.setVisible(false);
    this.view.mirrorOn = false;
    this.view.addTo(this.scene);
    this._initForgeFx();

    this.env = {
      time: 0,
      camera: this.camera,
      lightDir: this.lightDir,
      values: { ...FULL_VALUES },
    };
    renderer.setRenderTarget(this.post.scene);
    let compiled;
    try {
      compiled = globalThis.__PK_MOBILE_LANDSCAPE && !renderer.extensions.has('KHR_parallel_shader_compile')
        ? renderer.compile(this.scene, this.camera) : renderer.compileAsync(this.scene, this.camera);
    } finally { renderer.setRenderTarget(null); }
    await compiled;
    this.ready = true;
  }

  resize() {
    if (!this.renderer) return;
    const w = Math.max(2, window.innerWidth);
    const h = Math.max(2, window.innerHeight);
    const aspect = w / h;
    this.w = w;
    this.h = h;
    const isMobile = typeof window !== 'undefined' && (
      window.matchMedia?.('(pointer: coarse)').matches ||
      Math.min(window.innerWidth, window.innerHeight) <= 768
    );
    const pr = Math.min(window.devicePixelRatio || 1, globalThis.__PK_MOBILE_LANDSCAPE ? globalThis.__PK_PHONE_RATIO(2, 2430000) : isMobile ? 1.25 : 1.6);
    this.pixelRatio = pr;
    if (globalThis.__PK_MOBILE_LANDSCAPE) this.renderer.setDrawingBufferSize(w, h, pr);
    else {
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(w, h, false);
    }
    this.camera.aspect = aspect;
    const camZ = Math.max(9.3, 3.3 / aspect / (2 * TAN) + 0.5);
    this.camera.position.set(0, 0, camZ);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.post.setSize(w, h, pr);
    this.bg.material.uniforms.uRes.value.set(w, h);
    if (this.forge) this.forge.ptUniforms.uPixelRatio.value = pr;
  }

  _bindPointer() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (!this.visible || e.button === 2) return;
      const d = this.drag;
      d.on = true;
      d.px = e.clientX;
      d.py = e.clientY;
      try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    c.addEventListener('pointermove', (e) => {
      const rx = (e.clientX / Math.max(1, this.w)) * 2 - 1;
      const ry = (e.clientY / Math.max(1, this.h)) * 2 - 1;
      this.ptr.tx = rx;
      this.ptr.ty = ry;
      const d = this.drag;
      if (!d.on) return;
      const dx = e.clientX - d.px;
      const dy = e.clientY - d.py;
      d.px = e.clientX;
      d.py = e.clientY;
      d.tyaw = clamp(d.tyaw + dx * 0.0062, -0.85, 0.85);
      d.tpitch = clamp(d.tpitch + dy * 0.0045, -0.42, 0.42);
    });
    const end = (e) => {
      if (!this.drag.on) return;
      this.drag.on = false;
      this.drag.tyaw = 0;
      this.drag.tpitch = 0;
      try { c.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', end);
  }

  setMode3d(force) {
    this.mode3d = force === undefined ? !this.mode3d : !!force;
    if (!this.mode3d && this.model3d) this.model3d.detach();
    return this.mode3d;
  }

  async warm(card, rank, shiny = false) {
    await this.init();
    try {
      if (globalThis.__PK_MOBILE_LANDSCAPE) {
        await this.assets.ensureArt(card, 0);
        this.assets.ensureText(card, 3, 0, rank, !!shiny);
        return;
      }
      const [, entry] = await Promise.all([this.assets.ensureArt(card, 0), this.model3d._ensure(card)]);
      if (!entry.programsReady) {
        const renderer = this.renderer;
        const target = renderer.getRenderTarget();
        const slot = this.model3d.slots[0];
        renderer.setRenderTarget(this.post.scene);
        try {
          entry.programsReady = Promise.all([entry.holder, slot.portal, slot.quad].map(object =>
            renderer.compileAsync(object, this.camera, this.scene)));
        } finally { renderer.setRenderTarget(target); }
      }
      await entry.programsReady;
      this.assets.ensureText(card, 3, 0, rank, !!shiny);
    } catch (err) {
      console.warn('[capture] 预加载失败', err);
    }
  }

  async show(card, rank, shiny = false) {
    await this.init();
    if (this.w !== innerWidth || this.h !== innerHeight) this.resize();
    this.card = card;
    this.rank = rank;
    this.shiny = !!shiny;
    this.mode3d = false;
    await this.assets.ensureArt(card, 0);
    this.assets.ensureText(card, 3, 0, rank, this.shiny);
    this.assets.beginFrame();
    const v = this.view;
    v.setVisible(true);
    v.mirrorOn = false;
    v.setCard(card, 3, rank, false, this.shiny);
    v.setRarity(3, true, rank, this.shiny);
    v.ready = true;
    v.readyFade = 0;
    v.flash = 0;
    v.mode3d = 0;
    v.dim = 1;
    // 初始先隐藏实卡（fade=0），待 1.06s 粒子完全汇聚到卡框后星爆凝聚显形！
    v.fade = 0;
    v.holder.position.set(0, 0, 0);
    v.holder.rotation.set(0, 0, 0);
    v.holder.scale.setScalar(0.76);
    v.tilt.rotation.set(0, 0, 0);
    v._applyTextures();
    this.model3d.detach();
    this.bgA.set(this.shiny ? '#94e4ff' : card.color);
    this.bgB.set(this.shiny ? '#c8a6ff' : card.color2);
    if (this.forge) {
      this.forge.group.visible = true;
      for (const u of [this.forge.ptUniforms, this.forge.frameUniforms, this.forge.ringUniforms]) {
        u.uTime.value = 0;
        u.uCol1.value.set(this.shiny ? '#c8f2ff' : (card.color || '#ffd87a'));
        u.uCol2.value.set(this.shiny ? '#d4b4ff' : (card.color2 || '#ff86d8'));
      }
      this.forge.ptUniforms.uPixelRatio.value = this.pixelRatio;
    }
    this.rise = 0;
    this.time = 0;
    this.forgeImpacted = false;
    this.ptr.x = this.ptr.tx = 0;
    this.ptr.y = this.ptr.ty = 0;
    Object.assign(this.drag, { on: false, yaw: 0, pitch: 0, tyaw: 0, tpitch: 0 });
    this.visible = true;
    this.last = performance.now();
    try { sfx('materialize', 0.90); } catch {}
    if (!this.running) {
      this.running = true;
      requestAnimationFrame(this._frame);
    }
  }

  hide() {
    this.visible = false;
    this.running = false;
    if (this.model3d) this.model3d.detach();
    if (this.view) this.view.setVisible(false);
    if (this.forge) this.forge.group.visible = false;
  }

  _frame(now) {
    if (!this.visible) { this.running = false; return; }
    if (globalThis.__PK_MOBILE_LANDSCAPE && (document.hidden || now - this.last < 14)) {
      requestAnimationFrame(this._frame);
      return;
    }
    const rawDt = (now - this.last) / 1000;
    const dt = Math.min(0.05, Math.max(0, rawDt));
    this.last = now;
    this.time += dt;
    if (window.innerWidth !== this.w || window.innerHeight !== this.h) this.resize();

    const t = this.time;
    const p = this.ptr;
    p.x = damp(p.x, p.tx, 5, dt);
    p.y = damp(p.y, p.ty, 5, dt);
    const d = this.drag;
    d.yaw = damp(d.yaw, d.tyaw, 12, dt);
    d.pitch = damp(d.pitch, d.tpitch, 12, dt);

    // ---- 粒子汇聚 → 凝聚成卡的精确时序编排 ----
    if (!this.forgeImpacted && t >= FORGE_IMPACT) {
      this.forgeImpacted = true;
      this.view.flash = 1.25;
      this.post.pulse?.(0.28);
      try { sfx('shine', 1.06); } catch {}
    }

    // 卡片实体在 t=0.96s..1.42s 之间由光凝聚显形，伴随优雅旋正与微幅回弹缩放
    const matU = clamp((t - 0.96) / 0.44);
    const matEase = ease.outCubic(matU);
    this.rise = clamp((t - 1.02) / 0.65);

    const values = this.env.values;
    for (const k of Object.keys(FULL_VALUES)) values[k] = FULL_VALUES[k];
    values.parallax = ease.inOutCubic(this.rise);
    this.env.time = t;

    const v = this.view;
    v.fade = matEase;
    v.readyFade = matEase;
    // 凝聚瞬间微弹放大 0.80 -> 1.035 -> 1.00
    const overshoot = Math.sin(clamp((t - 1.02) / 0.48) * Math.PI) * 0.045;
    const sc = 0.80 + 0.20 * matEase + overshoot;
    v.holder.scale.setScalar(sc);
    v.holder.position.set(0, Math.sin(t * 0.9) * 0.045 * matEase, 0);

    // 显形瞬间优雅转正（0.95 rad -> 0），随后交由鼠标视差与拖拽控制
    const introYaw = (1 - matEase) * 0.95;
    const yaw = p.x * 0.3 * matEase + Math.sin(t * 0.5) * 0.07 * matEase + d.yaw + introYaw;
    const pitch = -p.y * 0.22 * matEase + Math.cos(t * 0.4) * 0.04 * matEase + d.pitch;
    v.tilt.rotation.set(pitch, yaw, 0);

    if (this.forge) {
      this.forge.ptUniforms.uTime.value = t;
      this.forge.frameUniforms.uTime.value = t;
      this.forge.ringUniforms.uTime.value = t;
      // 能量轮廓框在凝结完成时跟着卡片一起优雅回正
      this.forge.frameMesh.rotation.set(pitch * 0.6, yaw * 0.6, 0);
      this.forge.frameMesh.scale.setScalar(sc);
    }

    this.lightDir.set(
      -0.45 + 0.22 * Math.sin(t * 0.33),
      0.55 + 0.14 * Math.cos(t * 0.27),
      0.7,
    ).normalize();

    this.assets.beginFrame();
    v.activate(0);
    const m3 = this.model3d;
    const want3d = this.mode3d && m3 && m3.cached(v.card.id);
    if (want3d && m3.ready) {
      v.mode3d = 1;
    } else {
      const held = m3 ? m3.holds(v) : false;
      v.mode3d = damp(v.mode3d, want3d || held ? 1 : 0, 10, dt);
    }
    v.update(dt, this.env);

    if (m3) {
      if (this.mode3d) {
        m3.attach(v, this.card);
        m3.update(dt, t);
      } else if (m3.view) {
        m3.detach();
      }
    }
    this.assets.prune();

    const u = this.bg.material.uniforms;
    u.uColA.value.copy(this.bgA);
    u.uColB.value.copy(this.bgB);
    u.uTime.value = t;
    u.uCenter.value.set(0.5, 0.52);
    // 凝聚瞬间背景微亮脉冲
    u.uGlow.value = 1 + Math.exp(-Math.pow((t - FORGE_IMPACT) * 4.5, 2)) * 0.55;
    u.uFloor.value = 0.65;
    u.uDim.value = 1;

    this.post.render(this.scene, this.camera, t);
    requestAnimationFrame(this._frame);
  }
}
