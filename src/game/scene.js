// 第一人称 3D 牌桌场景：虚空星海 + 镜面地板 + 圆桌精灵球纹章 + 宝可梦座位适配 + 无游戏视差的静态卡牌
import * as THREE from 'three';
import { phoneScene } from '../../mobile/table.js?v=48';
import { PhoneTable } from './phone-table.js?v=48';
import { sfx } from '../lib/sfx.js';
const modelRuntime = () => globalThis.__PK_MOBILE_LANDSCAPE
  ? import('../../mobile/runtime.js?v=44')
  : import('../../mobile/runtime.js?v=45');
const seatPan = side => side === 'left' ? -.5 : side === 'right' ? .5 : 0;
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PostFX } from '../lib/post.js?v=44';
import { COMMON } from '../lib/shaders.js';
import { clamp, lerp, damp, ease } from '../lib/util.js?v=43';
import {
  makeTableTexture, makePedestalTexture, makeFloorTexture,
  makeZonePadTexture,
} from './table-art.js';
import { createPokeball } from './pokeball.js';
import { SkillVfxManager } from './skill-vfx.js?v=8';

// 个别模型里会跳出画面 / 扎进地面的动作（与图鉴 stage.js 保持一致），排除在牌桌待机动作之外
const SEAT_IDLE_SKIP = {
  129: /idle0[12]/i, // 鲤鱼王：改用俏皮程序化原地摆尾弹跳
  151: /idle02/i,
  249: /idle02/i,
  250: /idle02/i,
  494: /wait01/i,
  609: /idle02/i,
};

// Transient deal / capture effects only. Analytic coverage avoids stretched bitmap sprites.
function fxMaterial(kind, params) {
  params.fog = false;
  const material = (kind === 'scan' || kind === 'link') ? new THREE.MeshBasicMaterial(params) : new THREE.SpriteMaterial(params);
  const masks = {
    spark: 'exp(-14.0 * dot(d,d)) * .78 + .22 * exp(-3.5 * dot(d,d))',
    glow: 'exp(-3.8 * dot(d,d))',
    shade: '.9 * (1. - smoothstep(.06, 1., length(d)))',
    scan: 'exp(-5.5*d.x*d.x) * (1. - smoothstep(.2, 1., abs(d.y)))',
    link: '(0.72*exp(-88.*d.x*d.x) + 0.28*exp(-7.*d.x*d.x)) * (1. - smoothstep(.68, 1., abs(d.y)))',
  };
  material.customProgramCacheKey = () => 'analytic-fx-' + kind;
  material.onBeforeCompile = shader => {
    const vary = 'varying vec2 vEffectUv;\n';
    shader.vertexShader = vary + shader.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\nvEffectUv = uv * 2.0 - 1.0;');
    shader.fragmentShader = vary + shader.fragmentShader.replace('#include <map_fragment>',
      '{ vec2 d = vEffectUv; diffuseColor.a *= (' + masks[kind] + ') * (1. - smoothstep(.87,1.,max(abs(d.x),abs(d.y)))); }');
  };
  return material;
}

// Afternoon sunlight. Project along parallel rays onto a vertical opening on the
// right. Using world coordinates keeps the penumbra locked to the stage in both cameras.
const SUN_SLOPE = new THREE.Vector2(.56, -.62);
const WINDOW_GLSL = /* glsl */ `
uniform vec2 sunSlope;
// The opening admits a broad asymmetric shaft. Filter broken shade in the
// same ray coordinates on every receiver, including the particles.
float leafHash(vec2 p) {
  vec3 h = fract(p.xyx * vec3(.1031,.1030,.0973));
  h += dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}
float leafNoise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(leafHash(i),leafHash(i+vec2(1.,0.)),f.x),
             mix(leafHash(i+vec2(0.,1.)),leafHash(i+1.),f.x),f.y);
}
float windowLight(vec3 pos) {
  vec2 w = pos.yz - pos.x * sunSlope;
  vec2 p = mat2(.82,.57,-.57,.82) * w * vec2(2.75,1.66);
  float soft = smoothstep(-.8,4.,pos.x);
  float broad = leafNoise(p+12.35);
  float mid = leafNoise(mat2(1.58,-1.89,1.89,1.58)*p+7.7);
  float fine = leafNoise(p*5.73+mid*.7);
  float shade = .48*broad+.32*mid+.2*fine;
  float edge = w.y-.33+.14*w.x+.82*(shade-.5);
  float width = 1.21+.6*broad;
  float opening = 1.-smoothstep(width-.48,width+.32,abs(edge));
  opening *= smoothstep(-3.28,-2.1,w.x)*(1.-smoothstep(.46,1.58,w.x));
  // A second cluster partly interrupts the beam closer to the centre of the stage.
  float cluster = smoothstep(-1.1,.14,w.x) * smoothstep(-.62,.48,w.y);
  float feather = mix(.14,.07,soft);
  float dapples = smoothstep(.42-feather,.42+feather,
                             shade+.10*(1.-abs(edge))-.135*cluster);
  dapples = mix(dapples, .27+.73*dapples, cluster);
  return opening*(.13+.87*dapples)*(.46+.54*smoothstep(-.88,1.95,pos.x));
}
`;

// Gate the sun's irradiance only, after Three's real shadow test and before its BRDF.
// Light indices can change as other lights cast shadows, so identify the sun by direction.
function configureWindowLight(mat, { scatter = 0, shaded = false } = {}) {
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '-afternoon-' + (shaded ? 'shade' : scatter);
  mat.onBeforeCompile = function(shader, renderer) {
    prev.call(this, shader, renderer);
    shader.uniforms.sunSlope = {value:SUN_SLOPE};
    const lighting = THREE.ShaderChunk.lights_fragment_begin.replace(
      /getDirectionalLightInfo\( directionalLight, directLight \);[\s\S]*?#endif/,
      match => match + ` 
      if (dot(directLight.direction, mat3(viewMatrix)*normalize(vec3(1.,sunSlope))) > .99995) {
        ${shaded ? 'directLight.color = vec3(0.);' : `
        vec3 windowPos = cameraPosition + (vec4(geometryPosition,0.) * viewMatrix).xyz;
        directLight.color *= windowLight(windowPos);
        // Low sheen on the dark painted surfaces, modulated by incidence and shadow.
        reflectedLight.directDiffuse += directLight.color * max(0.,dot(geometryNormal,directLight.direction))
                                    * ${scatter.toFixed(4)};`}
      }`
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n'+(shaded ? 'uniform vec2 sunSlope;' : WINDOW_GLSL))
      .replace('#include <lights_fragment_begin>', lighting);
  };
}

export const TABLE_R = 2.05;
export const TABLE_Y = 0.84;
export const CARD_ASPECT = 5 / 7;
const CARD_TILT_X = -Math.PI / 2 + 0.88; // 桌面上的牌以底边落在桌面上、更面向镜头（参考图鉴页的舞台正面光）
// 轮到你时人类出牌区被「提示条 + 按钮」压住时的牌面不透明度（见 setZoneGhost）
const ZONE_GHOST_OPACITY = 0.3;

// 对手手牌扇面：两位对手共用同一套尺寸（牌面大小、相邻两张的夹角都固定），
// 锚点由 syncSeats() 统一成左右镜像 —— 画面上两把扇面一样大、一样高、左右对称
const FAN_K = 1.0;
const FAN_SLOTS = 7;
const FAN_ARC = 0.436;

// 小 / 中 / 大体型的三套场景适配参数
export const TIER_CFG = {
  S: { label: '小体型', h: 1.24, w: 1.36, seatY: 0.92, pedMin: 0.45 },
  M: { label: '中体型', h: 1.78, w: 1.92, seatY: 0.56, pedMin: 0.60 },
  L: { label: '大体型', h: 2.46, w: 3.30, seatY: 0.10, pedMin: 0.80 },
};

const TIER_ADDR = { S: '小', M: '中', L: '大' };
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _hv = new THREE.Vector3();
const _hv2 = new THREE.Vector3();
const _hv3 = new THREE.Vector3();

// 地面：半径 FLOOR_R 的圆盘，从 FLOOR_FADE_IN 起向外淡出，边缘融进虚空
const FLOOR_Y = 0.004;
const FLOOR_R = 8.2;
const FLOOR_FADE_IN = 5.5;
// Attenuate sky reflections. Stars and motes stay out of the mirror pass.
const REFL_SKY = 0.055;
// 倒影强度：贴近镜头（俯视角陡）的地方弱，远处（掠射角）强 —— 抛光地面都是这样
const REFL_NEAR = 0.29;

// ------------------------------------------------------------------ 场景背景：虚空星海
// 图鉴页共用的 BG_FRAG 是屏幕空间的卡片背景。牌桌场景改成按世界方向计算的一片天：
// 主画面直接看到它，地面倒影（镜像相机）里看到的是同一片天，所以倒影和天空天然对得上。
const SCENE_BG_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SCENE_BG_FRAG = /* glsl */ `
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform vec2 uTan;
uniform float uGlow;
uniform float uDim;
uniform float uDust;
varying vec2 vUv;

${COMMON}

// Light in the distant sky only. The mirror pass has no stars or particulate layer.
void main(){
  vec2 uv = vUv;
  vec2 ndc = uv*2.-1.;
  vec3 ray = normalize(uCamFwd + uCamRight*(ndc.x*uTan.x) + uCamUp*(ndc.y*uTan.y));
  vec2 q = vec2(atan(ray.x,-ray.z), asin(clamp(ray.y,-1.,1.)));
  // A continuous horizon gradient, with no seat-centred lights.
  float horizon = smoothstep(.13,.52,-q.y+.09*q.x);
  vec3 col = mix(vec3(.012,.026,.078),vec3(.048,.132,.278),horizon);
  float warm = smoothstep(.01,.76,q.x-.27*q.y);
  col = mix(col,vec3(.255,.119,.066),warm*.88)*uGlow;
  if (uDust > .5) {
    // A subpixel falloff and short diffraction rays on rare bright points.
    float scale = clamp(uRes.y/1060.,.86,1.72);
    vec2 grid = gl_FragCoord.xy / (43.*scale);
    vec3 r = hash32(floor(grid));
    vec2 d = (fract(grid)-.13-.74*r.xy)*43.;
    float r2 = dot(d,d);
    float bright = smoothstep(.87,1.,r.z);
    float core = exp(-r2*mix(1.56,.68,bright));
    float sparkle = exp(-.18*r2-2.9*abs(d.x*d.y));
    float power = (.16 + .25*r.z+bright*.96)*(.87+.13*sin(uTime*(.5+r.z)+r.y*49.));
    col += step(.49,r.z)*power*(core+bright*(.42*sparkle+.057*exp(-r2*.092)))*
           mix(vec3(1.,.77,.42),vec3(.62,.85,1.),r.x);
  }
  float vg = length((uv - 0.5) * vec2(1.15, 1.3));
  col *= 1.0 - 0.40 * smoothstep(0.34, 1.08, vg) * uDust;
  col *= uDim;
  col += (hash21(uv * uRes + fract(uTime) * 61.0) - 0.5) * 0.0016;
  // Alpha zero opts this opaque sky out of half-resolution depth blur.
  gl_FragColor = vec4(max(col, 0.0), 0.0);
  #include <colorspace_fragment>
}
`;

// 入场全息：宝可梦自下而上扫描成形（和图鉴页切换宝可梦同款感觉 —— 扫描线 + 边缘光 + 信号抖动），
// 成形后闪一下、回弹成实体。uHolo 归零后只保留角色的柔光渲染。
const INTRO_DUR = 1.3;     // 入场总时长（秒）
const INTRO_SCAN = 0.82;   // 前 0.82s 全息扫描成形，之后 0.48s 回弹成实体
const HOLO_COLOR = 0x7fe9ff;

// ------------------------------------------------------------------ 牌桌表面金色圆环流光 + 中央精灵球按钮开局发光凝聚着色器
const TABLE_FLOW_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const TABLE_FLOW_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSurge;
uniform float uBtnGlow;
uniform float uBtnWave;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  #ifdef PHONE_TABLE
    // The three rings and belt have finite visible support. The central
    // deal pulse can reach the whole surface, so never trim that animation.
    if (uBtnGlow <= 0.002 && uBtnWave <= 0.002 && r < 0.90 &&
        abs(r - 0.605) > 0.05 && abs(r - 0.144) > 0.055 &&
        !(r < 0.59 && abs(abs(p.y) - 0.041) < 0.023)) discard;
  #endif
  float ang = atan(p.y, p.x);

  // 1) 精准对齐 table-art.js 中各道金色圆环半径：
  // 外圈金环 (0.985 / 0.958 / 0.932) + 精灵球外金环 (0.6124 / 0.5911) + 中央按钮金环 (0.144)
  float gOuter1 = exp(-pow((r - 0.985) / 0.011, 2.0));
  float gOuter2 = exp(-pow((r - 0.932) / 0.0085, 2.0));
  float gOuterF = exp(-pow((r - 0.958) / 0.0055, 2.0)) * 0.45;
  float gBall1  = exp(-pow((r - 0.6124) / 0.012, 2.0));
  float gBall2  = exp(-pow((r - 0.5911) / 0.006, 2.0)) * 0.62;
  float gBtnRim = exp(-pow((r - 0.144) / 0.016, 2.0));

  // 水平金腰带边缘（与精灵球中间黑带上下两条金线完全重合）
  float inBeltX = smoothstep(0.162, 0.195, r) * (1.0 - smoothstep(0.555, 0.582, r));
  float beltLine = (exp(-pow((abs(p.y) - 0.041) / 0.0065, 2.0))) * inBeltX;

  // 2) 多层逆向旋转的香槟金流光彗尾（常驻高级流光 + 细碎钻闪）
  float arcOuterA = pow(0.5 + 0.5 * cos(ang * 2.0 - uTime * 0.95), 7.0);
  float arcOuterB = pow(0.5 + 0.5 * cos(ang * 3.0 + uTime * 0.68 + 1.4), 10.0) * 0.72;
  float glintOuter = pow(0.5 + 0.5 * cos(ang * 24.0 - uTime * 3.4), 14.0) * 0.42;

  float arcBallA  = pow(0.5 + 0.5 * cos(ang * 2.0 + uTime * 1.25), 6.0);
  float arcBallB  = pow(0.5 + 0.5 * cos(ang * 4.0 - uTime * 0.85 + 0.9), 10.0) * 0.65;
  float glintBall = pow(0.5 + 0.5 * cos(ang * 18.0 + uTime * 2.9), 14.0) * 0.36;

  float arcBtn    = pow(0.5 + 0.5 * cos(ang * 2.0 - uTime * 1.8), 4.0);
  float beltPulse = pow(0.5 + 0.5 * sin(r * 16.0 - uTime * 3.6), 5.0);

  // 常驻香槟暖金流光（细腻、克制、不抢牌面，同时每道金环都有清晰流动光华）
  float surgeBoost = 1.0 + uSurge * 1.15;
  float outerFlow = (gOuter1 + gOuter2 * 0.88 + gOuterF) * (0.14 + 0.86 * (arcOuterA + arcOuterB + glintOuter));
  float ballFlow  = (gBall1 + gBall2) * (0.16 + 0.92 * (arcBallA + arcBallB + glintBall));
  float btnFlow   = gBtnRim * (0.18 + 0.85 * arcBtn + uBtnGlow * 1.45);
  float beltFlow  = beltLine * (0.10 + 0.72 * beltPulse + uSurge * 0.85);

  vec3 warmGold = vec3(1.00, 0.80, 0.36);
  vec3 hotChamp = vec3(1.00, 0.96, 0.80);
  vec3 skyAura  = vec3(0.46, 0.88, 1.00);

  vec3 col = vec3(0.0);
  col += mix(warmGold, hotChamp, clamp(arcOuterA * 0.85 + glintOuter, 0.0, 1.0)) * outerFlow * 0.62 * surgeBoost;
  col += mix(warmGold, hotChamp, clamp(arcBallA * 0.85 + glintBall, 0.0, 1.0)) * ballFlow * 0.72 * surgeBoost;
  col += mix(warmGold, hotChamp, clamp(arcBtn * 0.75 + uBtnGlow * 0.65, 0.0, 1.0)) * btnFlow * 0.66;
  col += mix(warmGold, hotChamp, 0.55) * beltFlow * 0.52 * surgeBoost;

  // 3) 开局中央精灵球按钮点亮 & 光晕扩散波（uBtnGlow > 0 时激活）
  if (uBtnGlow > 0.002 || uBtnWave > 0.002) {
    float btnCore = exp(-pow(r / 0.072, 2.0)) * 1.45 + exp(-pow(r / 0.165, 2.0)) * 0.85;
    float btnHalo = exp(-pow(r / 0.36, 2.0)) * 0.55;
    float starRays = pow(0.5 + 0.5 * cos(ang * 8.0 - uTime * 2.4), 6.0)
      * smoothstep(0.54, 0.08, r) * smoothstep(0.02, 0.11, r) * 0.58;
    float waveR = uBtnWave * 0.95;
    float wave = exp(-pow((r - waveR) / 0.045, 2.0)) * (1.0 - uBtnWave) * smoothstep(0.0, 0.08, uBtnWave);
    float wave2R = max(0.0, uBtnWave - 0.16) * 1.05;
    float wave2 = exp(-pow((r - wave2R) / 0.036, 2.0)) * (1.0 - uBtnWave) * step(0.16, uBtnWave) * 0.75;

    vec3 btnCol = mix(warmGold, hotChamp, 0.62);
    col += mix(btnCol, skyAura, 0.24) * (btnCore + btnHalo + starRays) * uBtnGlow * 1.25;
    col += mix(hotChamp, skyAura, 0.38) * (wave * 1.15 + wave2 * 0.9);
  }

  float lum = max(col.r, max(col.g, col.b));
  if (lum < 0.004) discard;
  gl_FragColor = vec4(col, clamp(lum, 0.0, 1.0));
}
`;

// 开局桌心光晕凝聚卡牌：柔和体积光球与上升聚能光幕（纯径向 SDF，零硬边方片）
const DEAL_HALO_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DEAL_HALO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uPhase;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  float core = exp(-r * r * 5.2) * 1.15;
  float halo = exp(-r * r * 2.1) * 0.45;
  float ring = exp(-pow((r - mix(0.68, 0.36, uPhase)) * 12.0, 2.0)) * (0.45 + 0.35 * sin(ang * 6.0 - uTime * 5.0));
  float rays = pow(0.5 + 0.5 * cos(ang * 10.0 + uTime * 2.2), 6.0) * smoothstep(0.95, 0.14, r) * 0.52;
  float edge = smoothstep(1.0, 0.62, r);

  vec3 gold = vec3(1.00, 0.84, 0.40);
  vec3 cyan = vec3(0.45, 0.90, 1.00);
  vec3 white = vec3(1.00, 0.98, 0.90);
  vec3 col = mix(gold, cyan, 0.28 + 0.22 * sin(ang * 2.0 - uTime * 2.0));
  col = mix(col, white, clamp(core * 0.68, 0.0, 1.0));

  float a = (core + halo + ring + rays) * edge * uAlpha;
  if (a < 0.005) discard;
  gl_FragColor = vec4(col * a * 1.15, clamp(a, 0.0, 1.0));
}
`;

// ------------------------------------------------------------------ 神兽 / 5★ 强敌专属着色器：高阶星辉体积辉光 + 细腻 GPU 微星尘粒子系统
const BOSS_POOL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const BOSS_POOL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uDivine;
uniform float uShiny;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  // 仅神兽享有 grand 级加亮与扩展；5★ 强敌闪光保持原 5★ 强度仅换炫彩色，普通闪光保持克制微光
  float grand = uDivine;
  // 中心柔和底座光池 + 双层丝滑星环波纹 + 细密圣光焦散，边缘自然淡出至 0（无硬边）
  float core = exp(-r * r * mix(4.2, 3.2, grand)) * mix(0.62, 0.94, grand);
  float ring1 = exp(-pow((r - 0.50) * 14.0, 2.0)) * (0.38 + 0.16 * sin(uTime * 2.2 + ang * 3.0));
  float ring2 = exp(-pow((r - 0.72) * 16.0, 2.0)) * (0.24 + 0.12 * cos(uTime * 1.7 - ang * 5.0)) * grand;
  float ripplePhase = fract(r * 2.6 - uTime * 0.44);
  float ripple = smoothstep(0.0, 0.24, ripplePhase) * smoothstep(0.68, 0.24, ripplePhase) * smoothstep(1.0, 0.20, r) * mix(0.28, 0.48, grand);
  float raysA = pow(0.5 + 0.5 * sin(ang * 10.0 + uTime * 0.75), 5.0);
  float raysB = pow(0.5 + 0.5 * sin(ang * 16.0 - uTime * 1.15), 6.0) * grand;
  float rays = (raysA * 0.22 + raysB * 0.20) * smoothstep(0.95, 0.16, r) * smoothstep(0.10, 0.40, r);
  float edgeFade = smoothstep(1.0, 0.58, r);
  float lum = (core + ring1 + ring2 + ripple + rays) * edgeFade * uAlpha;
  vec3 col = mix(uColorB, uColorA, clamp(core * 1.05 + ring1 * 0.85 + ring2 * 0.7, 0.0, 1.0));
  // 神兽叠加轻微虹彩星辉折射；闪光仅将原有光池染色为全光谱炫彩，不额外抬高亮度
  vec3 prism = 0.54 + 0.46 * cos(ang * 2.0 - uTime * 0.95 + r * 2.6 + vec3(0.0, 2.05, 4.10));
  col = mix(col, col * 0.78 + prism * 0.42, uDivine * 0.28 * (ring1 + ring2 + rays));
  if (uShiny > 0.001) {
    vec3 shinyPrism = mix(prism, vec3(0.96, 0.99, 1.0), 0.14);
    col = mix(col, shinyPrism * mix(1.08, 1.20, uDivine), uShiny * (0.72 + 0.24 * clamp(ring1 + ring2 + rays + ripple, 0.0, 1.0)));
  }
  col = mix(col, vec3(1.0, 0.98, 0.94), clamp(core * 0.70, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * mix(1.48, 1.94, grand), lum);
}
`;

const BOSS_BACKGLOW_VERT = /* glsl */ `
varying vec2 vUv;
varying float vWorldY;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldY = wp.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BOSS_BACKGLOW_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uBurst;
uniform float uDivine;
uniform float uShiny;
uniform float uCenterSoft;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
varying float vWorldY;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  // 贴近地面（y = 0）前平滑淡出至 0，彻底消除背光面片与地面深度缓冲相交产生的水平硬切割线
  float floorFade = smoothstep(0.06, 1.15, vWorldY);
  if (floorFade <= 0.002) discard;
  float ang = atan(p.y, p.x);
  // 仅神兽享有 grand 级加亮；5★ 强敌闪光保持原强敌背光强度仅换炫彩色，普通闪光仅保留轻柔小光晕
  float grand = uDivine;
  // 多层 HDR 体积背光辉光 + 双层细腻圣光星芒射线 + 呼吸星冕波纹
  float inner = exp(-r * r * mix(5.2, 4.3, grand)) * (mix(0.42, 0.56, grand) + uBurst * 0.95);
  float midHalo = exp(-r * r * 2.25) * (mix(0.24, 0.40, grand) + uBurst * 0.48);
  float outerMist = exp(-r * r * 1.0) * mix(0.08, 0.21, grand);
  float raysA = pow(0.5 + 0.5 * sin(ang * 9.0 + uTime * 0.46), 6.0);
  float raysB = pow(0.5 + 0.5 * sin(ang * 15.0 - uTime * 0.72), 8.0);
  float raysC = pow(0.5 + 0.5 * sin(ang * 5.0 + uTime * 0.28), 5.0) * grand;
  float raysShiny = pow(0.5 + 0.5 * sin(ang * 7.0 - uTime * 0.55), 5.0) * 0.16 * uShiny;
  float rays = (raysA * 0.22 + raysB * 0.16 + raysC * 0.20 + raysShiny) * smoothstep(0.98, 0.12, r) * (1.0 + uBurst * 1.45);
  // 细微扩散的圣冕呼吸光波（神兽与强敌闪光渐进显现）
  float wave = exp(-pow((r - fract(uTime * 0.28) * 0.92) * 14.0, 2.0)) * smoothstep(0.95, 0.25, r) * 0.26 * grand;
  float softCore = mix(1.0, 0.58 + 0.42 * smoothstep(0.08, 0.55, r), uCenterSoft);
  float edgeFade = smoothstep(1.0, 0.48, r);
  float lum = ((inner + midHalo) * softCore + outerMist + rays + wave) * edgeFade * floorFade * uAlpha;
  vec3 prism = 0.52 + 0.48 * cos(ang * 3.0 + r * 3.4 - uTime * 1.05 + vec3(0.0, 2.05, 4.10));
  vec3 col = mix(uColorB, uColorA, clamp(inner * 1.05 + rays * 0.8 + wave, 0.0, 1.0));
  col = mix(col, mix(col, prism * 1.25, 0.35), uDivine * clamp(midHalo + rays + wave, 0.0, 0.75));
  if (uShiny > 0.001) {
    vec3 pastelPrism = mix(prism, vec3(0.96, 0.99, 1.0), 0.14);
    col = mix(col, pastelPrism * mix(1.14, 1.28, uDivine), uShiny * 0.82);
  }
  col = mix(col, vec3(1.0, 0.99, 0.96), clamp(inner * mix(0.68, 0.44, uCenterSoft) + uBurst * 0.38, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * mix(1.38, 1.60, grand), lum);
}
`;

const BOSS_PARTICLES_VERT = /* glsl */ `
attribute vec4 aSeed;   // x: phase, y: angle, z: radiusNorm, w: speed
attribute float aKind;  // 0: 丝滑双螺旋升腾微星尘, 1: 倾斜天穹轨道星光, 2: 飘落圣辉细雪尘, 3: 登场汇聚与细腻超新星微尘
uniform float uTime;
uniform float uAlpha;
uniform float uDivine;
uniform float uBurstT;  // <0 未爆发；0..1 爆发扩散进程
uniform float uScanK;   // 0..1 登场扫描汇聚进程
uniform float uRadius;
uniform float uHeight;
uniform float uPixelRatio;
varying float vAlpha;
varying float vHeat;
varying float vStar;

void main() {
  float phase = aSeed.x;
  float baseAng = aSeed.y;
  float rNorm = aSeed.z;
  float spd = aSeed.w;
  vec3 pos = vec3(0.0);
  float a = 0.0;
  float ptSize = 6.0;
  vHeat = fract(phase * 3.71 + spd * 0.43);
  // 只有少数粒子带有细锐十字星芒，大多数保持极细腻的针尖星尘感
  vStar = smoothstep(0.76, 0.96, fract(phase * 11.37));
  float sizeBias = mix(0.84, 1.02, uDivine);

  if (aKind < 0.5) {
    // 1) 细腻双螺旋升腾星尘：粒子小而密，像金色与虹彩丝绸般缓缓盘旋上升
    float life = fract(uTime * (0.16 + spd * 0.19) + phase);
    float arm = phase > 0.5 ? 0.0 : 3.14159;
    float ang = baseAng + arm + life * (2.8 + spd * 2.4) + sin(uTime * 0.9 + phase * 6.28) * 0.25;
    float radialCurve = mix(1.12, 0.62, sin(life * 3.14159)) + life * 0.28;
    float rad = uRadius * (0.42 + rNorm * 0.86) * radialCurve;
    float y = life * uHeight * 1.56;
    pos = vec3(cos(ang) * rad, y, sin(ang) * rad);
    float fadeIn = smoothstep(0.0, 0.14, life);
    float fadeOut = smoothstep(1.0, 0.56, life);
    float twinkle = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(uTime * (5.2 + spd * 5.8) + phase * 37.7), 1.6);
    a = fadeIn * fadeOut * twinkle * uAlpha * 0.95;
    ptSize = (3.4 + rNorm * 5.6 + vStar * 5.0) * (0.76 + 0.36 * twinkle) * sizeBias;
  } else if (aKind < 1.5) {
    // 2) 倾斜天穹轨道微星光：沿两条柔倾星轨缓缓环绕神兽周身游曳
    float dirSign = phase > 0.5 ? 1.0 : -1.0;
    float ang = baseAng + uTime * (0.28 + spd * 0.36) * dirSign;
    float rad = uRadius * (0.76 + rNorm * 0.72 + 0.09 * sin(uTime * 1.4 + phase * 14.0));
    float tilt = (phase > 0.5 ? 0.36 : -0.32) * (0.65 + rNorm * 0.55);
    float baseY = uHeight * (0.24 + fract(phase * 2.31) * 0.62);
    float y = baseY + sin(ang) * rad * tilt + sin(uTime * (1.4 + spd) + phase * 20.0) * 0.08;
    pos = vec3(cos(ang) * rad, y, sin(ang) * rad);
    float twinkle = 0.40 + 0.60 * pow(0.5 + 0.5 * sin(uTime * (4.0 + spd * 4.8) + phase * 29.0), 1.8);
    a = twinkle * uAlpha * mix(0.72, 0.98, uDivine);
    ptSize = (3.6 + rNorm * 5.2 + vStar * 5.8) * (0.75 + 0.38 * twinkle) * sizeBias;
  } else if (aKind < 2.5) {
    // 3) 高空缓降的圣辉细雪微尘（神兽专属天穹垂落星屑）
    float life = fract(uTime * (0.12 + spd * 0.14) + phase);
    float ang = baseAng + sin(uTime * 0.6 + phase * 12.0) * 0.45;
    float rad = uRadius * (0.25 + rNorm * 1.28);
    float y = mix(uHeight * 1.65, 0.05, life);
    pos = vec3(cos(ang) * rad + sin(uTime * 1.1 + phase * 17.0) * 0.12, y, sin(ang) * rad);
    float fadeIn = smoothstep(0.0, 0.18, life);
    float fadeOut = smoothstep(1.0, 0.68, life);
    float twinkle = 0.42 + 0.58 * sin(uTime * (6.2 + spd * 5.0) + phase * 41.0);
    a = fadeIn * fadeOut * twinkle * uAlpha * uDivine * 0.92;
    ptSize = (2.8 + rNorm * 4.4 + vStar * 4.6) * (0.8 + 0.32 * twinkle);
  } else {
    // 4) 登场专属：先化作细密星流向神兽汇聚凝结，成形瞬间绽放为细腻星雾飘散
    float elev = (rNorm - 0.36) * 1.65;
    vec3 dir = normalize(vec3(cos(baseAng) * cos(elev), sin(elev) * 0.88 + 0.24, sin(baseAng) * cos(elev)));
    if (uBurstT < 0.0) {
      float k = clamp(uScanK, 0.0, 1.0);
      float dist = mix(uRadius * (1.95 + spd * 1.4), uRadius * 0.16, k * k);
      float swirl = baseAng + (1.0 - k) * 4.4;
      pos = vec3(cos(swirl) * dist, uHeight * (0.12 + rNorm * 0.90) * (0.48 + 0.52 * k), sin(swirl) * dist);
      a = smoothstep(0.0, 0.16, k) * (0.55 + 0.45 * sin(uTime * 10.5 + phase * 22.0));
      ptSize = (4.5 + spd * 6.5 + vStar * 4.5) * sizeBias;
    } else {
      float bt = clamp(uBurstT, 0.0, 1.0);
      float easeOut = 1.0 - pow(1.0 - bt, 3.4);
      float dist = uRadius * (0.20 + easeOut * (1.75 + spd * 1.65));
      pos = vec3(0.0, uHeight * 0.54, 0.0) + dir * dist + vec3(0.0, bt * 0.56, 0.0);
      float twinkle = 0.45 + 0.55 * sin(uTime * 13.0 + phase * 37.0);
      a = smoothstep(0.0, 0.05, bt) * smoothstep(1.0, 0.28, bt) * twinkle * mix(1.0, 1.25, uDivine);
      ptSize = (4.8 + spd * 7.8 + vStar * 5.2) * (1.12 - bt * 0.48) * sizeBias;
    }
  }

  vAlpha = a;
  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPos;
  // 严格控制最大像素尺寸，确保每个粒子都细腻晶莹、不糊成大圆点
  gl_PointSize = clamp(ptSize * uPixelRatio * (5.8 / max(1.6, -mvPos.z)), 1.4, 19.5);
}
`;

const BOSS_PARTICLES_FRAG = /* glsl */ `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uDivine;
uniform float uShiny;
uniform float uTime;
varying float vAlpha;
varying float vHeat;
varying float vStar;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  // 针尖白炽核 + 丝滑柔光外晕 + 极细四角星芒衍射（配合 Bloom 产生高级细碎星辉）
  float core = exp(-d2 * 32.0);
  float halo = exp(-d2 * 5.2) * 0.44;
  float spikeH = exp(-abs(p.y) * 26.0 - abs(p.x) * 4.2);
  float spikeV = exp(-abs(p.x) * 26.0 - abs(p.y) * 4.2);
  float starBoost = mix(0.68, 1.28, uShiny);
  float crossStar = (spikeH + spikeV) * starBoost * max(vStar, uShiny * 0.48);
  float shape = (core + halo + crossStar) * smoothstep(1.0, 0.50, d2);
  vec3 baseCol = mix(uColorA, uColorB, vHeat);
  if (uShiny > 0.001) {
    vec3 prism = 0.54 + 0.46 * cos(vHeat * 6.28318 + uTime * 1.35 + vec3(0.0, 2.05, 4.10));
    baseCol = mix(baseCol, mix(prism, vec3(0.96, 0.99, 1.0), 0.14), uShiny * 0.90);
  }
  // 神兽 / 闪光的细腻星尘混入极轻的星白与棱镜珍珠光
  vec3 pearl = mix(vec3(1.0, 0.99, 0.96), vec3(0.84, 0.97, 1.0), vHeat * 0.5);
  vec3 col = mix(baseCol, pearl, clamp(core * 0.92 + crossStar * 0.36 + uDivine * 0.14, 0.0, 1.0));
  float alpha = clamp(shape * vAlpha, 0.0, 1.0);
  gl_FragColor = vec4(col * shape * vAlpha * mix(1.88, 2.48, uDivine), alpha);
}
`;

// 给模型材质注入全息入场 + 神兽实时轮廓星辉边缘光 + 闪光宝可梦炫彩菲涅尔描边。
function injectHolo(m, uniforms) {
  if (!m || m.userData.holoInjected || !m.isMeshStandardMaterial) return false;
  m.userData.holoInjected = true;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uHolo;
        uniform float uHoloTime;
        uniform vec3 uHoloColor;
        uniform vec4 uHoloPlane;
        uniform float uDivine;
        uniform vec3 uDivineColor;
        uniform float uShiny;
        float holoHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float shinyStar4Layer(vec2 uv, float scale, float t){
          vec2 g = uv * scale;
          vec2 id = floor(g);
          vec2 f = fract(g) - 0.5;
          float h1 = holoHash(id + 13.7);
          float h2 = holoHash(id + 41.3);
          float h3 = holoHash(id + 79.1);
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
        `// Broad portrait bounce, only on the actors. Keep the eyes dark and the fur colours intact.
        vec3 Vportrait = normalize(vViewPosition);
        float nvPortrait = clamp(dot(normal, Vportrait), 0., 1.);
        float softFront = smoothstep(-.43, .94, dot(normal, normalize(vec3(.32,.23,.92))));
        vec3 bounce = diffuseColor.rgb * (.137 + .216*softFront + .069*max(-normal.y,0.));
        float wrap = smoothstep(-.47,.62,dot(normal, normalize(vec3(-.59,.64,.47))));
        vec3 lit = outgoingLight * mix(vec3(.64,.71,.85),vec3(1.),wrap) + bounce;
        float spec = pow(max(0., dot(normal,normalize(Vportrait+vec3(-.6,.64,.46)))),40.);
        lit += vec3(1.,.91,.74)*spec*.068;
        // A soft shoulder keeps the native pattern in bright white faces.
        vec3 over = max(lit - .56, vec3(0.));
        vec3 rolled = min(lit,vec3(.56)) + over / (1.0 + over*1.06);
        float edge = pow(1.0 - nvPortrait, 3.);
        float shoulder = smoothstep(-.45,.65,normal.y);
        vec3 edgeLight = mix(vec3(1.,.60,.23),vec3(.26,.69,1.),smoothstep(-.48,.53,normal.x));
        rolled += edgeLight * edge * (.04 + .31*shoulder);
        // 神兽专属实体丝滑边缘辉光
        if (uDivine > 0.001) {
          float divRim = pow(1.0 - nvPortrait, 2.6);
          float sheen = 0.78 + 0.22 * sin(vViewPosition.y * 5.2 - uHoloTime * 2.1);
          vec3 divTint = mix(uDivineColor, vec3(1.0, 0.96, 0.84), 0.42 + 0.25 * divRim);
          rolled += divTint * divRim * (0.28 + 0.44 * shoulder) * sheen * uDivine;
        }
        // 闪光宝可梦专属：炫彩菲涅尔轮廓描边 + 机身流动炫彩流光（保留原色层次与暗色瞳孔，通体流动星辉质感）
        if (uShiny > 0.001) {
          float sF = 1.0 - nvPortrait;
          float sRimOuter = smoothstep(0.46, 0.88, sF);
          float sRimSoft = pow(sF, 2.25);
          float sPhase = atan(normal.y, normal.x) * 1.15 + vViewPosition.y * 1.8 - uHoloTime * 2.1;
          vec3 sPrism = 0.56 + 0.44 * cos(sPhase + vec3(0.0, 2.094, 4.188));
          vec3 sWhite = vec3(1.0, 0.99, 0.97);
          float sSheen = 0.82 + 0.18 * sin(vViewPosition.y * 7.5 - uHoloTime * 3.8);
          // 1) 锐利炫彩菲涅尔描边 + 柔和内扩散光晕
          rolled += mix(sPrism, sWhite, 0.28 * sRimOuter) * (sRimOuter * 1.38 + sRimSoft * 0.56) * sSheen * uShiny;
          // 2) 宝可梦身躯表面双道斜向流动炫彩流光（主宽流光带 + 反向细丝高光带 + 微星芒闪烁）
          float bodyLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float eyeKeep = 0.28 + 0.72 * smoothstep(0.04, 0.26, bodyLum);
          float fCoord1 = dot(-vViewPosition, normalize(vec3(0.58, 0.76, 0.30))) * 1.35 - uHoloTime * 1.25;
          float fWave1 = 0.5 + 0.5 * sin(fCoord1);
          float flowSoft = pow(fWave1, 5.0);
          float flowCore = pow(fWave1, 20.0);
          float fCoord2 = dot(-vViewPosition, normalize(vec3(-0.62, 0.66, 0.42))) * 1.85 + uHoloTime * 0.95;
          float flowThin = pow(0.5 + 0.5 * sin(fCoord2), 16.0);
          vec3 flowCol1 = 0.58 + 0.42 * cos(fCoord1 * 1.2 + normal.x * 1.8 + vec3(0.0, 2.094, 4.188));
          vec3 flowCol2 = 0.58 + 0.42 * cos(fCoord2 * 1.4 - normal.y * 1.6 + vec3(1.0, 3.1, 5.2));
          float bodyFacing = 0.38 + 0.62 * nvPortrait;
          // 细腻四角星微闪（平滑四芒星 SDF，绝不出现方块碎片）
          vec2 starUv = -vViewPosition.xy + vec2(0.0, -uHoloTime * 0.10);
          float star4 = shinyStar4Layer(starUv, 4.8, uHoloTime) + shinyStar4Layer(starUv + vec2(3.1, 1.7), 7.6, uHoloTime * 1.25) * 0.78;
          rolled += (flowCol1 * (flowSoft * 0.30 + flowCore * 0.44) + mix(flowCol2, sWhite, 0.45) * flowThin * 0.28
            + sWhite * flowCore * 0.20 + mix(sWhite, flowCol1, 0.28) * star4 * (0.36 + 0.85 * flowSoft) * 0.82)
            * bodyFacing * eyeKeep * uShiny;
          rolled += sPrism * pow(max(0.0, dot(normal, normalize(Vportrait + vec3(0.35, 0.65, 0.65)))), 18.0) * 0.20 * eyeKeep * uShiny;
        }
        outgoingLight = mix(rolled, outgoingLight, uHolo);
        if (uHolo > 0.001) {
          // 高出成形线的距离（世界单位）：成形线是视图空间里的一个平面
          float holoH = dot(-vViewPosition, uHoloPlane.xyz) + uHoloPlane.w;
          float hn = holoHash(floor(gl_FragCoord.xy));
          float keep = 1.0 - clamp(holoH * 2.6 + 0.05, 0.0, 1.0);
          if (holoH > 0.0 && hn > keep) discard;
          float holoRim = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.2);
          float holoLines = 0.5 + 0.5 * smoothstep(0.30, 0.55, fract(holoH * 7.0 - uHoloTime * 2.4));
          outgoingLight = mix(outgoingLight, outgoingLight * 0.35 + uHoloColor * (holoRim * 1.9 + 0.12) * holoLines, uHolo);
          outgoingLight += uHoloColor * smoothstep(0.09, 0.0, abs(holoH)) * 2.4 * uHolo;
        }
        #include <opaque_fragment>`
      );
  };
  m.customProgramCacheKey = () => 'holo-portrait-v8-shiny-star4';
  m.needsUpdate = true;
  return true;
}

// 个别模型在 glb 里自带朝向与 +z 偏差较大（实测叶藤蛇 #495 侧身 90°），入座前统一摆正
const MODEL_YAW_FIX = { 495: Math.PI / 2 };

// 逐只微调（按图鉴编号）：体型档位算出的基准尺寸 / 座位先按通用规则定，再套这张表。
//   scale  整体缩放倍率（基准尺寸 × 倍率）
//   dy     模型整体抬高多少（浮空 / 悬空的宝可梦；手牌扇面跟着一起抬）
//   dD     座位沿射线往后退多少（离桌心更远 = 画面上更靠后）
//   dA     座位角度往外侧偏多少（弧度；正值 = 更靠画面外侧）
//   anchor 'body'：以身体（按三角形面积加权的中位数）为中心落座，不被尾巴 / 翅膀带偏
//   clearFan：身体往前伸得比扇面前伸上限（2.02）还远时，座位自动后退到扇面之后，保证模型不挡住手牌
//   pedZ   圆形站台沿座位朝牌桌方向（本地 +Z）挪多少：模型按包围盒中心落座、身体却压在站台靠桌一侧时，
//          把站台挪到脚掌中点，模型就站在站台正中（模型 / 手牌扇面 / 座位距离都不动）
const SEAT_TWEAK = {
  25: { scale: 0.75 },          // 皮卡丘：缩小到原基准体型的 0.75 倍
  609: { dy: 0.16 },            // 水晶灯火灵：再往上一点
  26: { anchor: 'body', scale: 1.36 }, // 雷丘：长尾拉宽包围盒导致偏小，以身体为中心并放大至 1.36 倍，体型大于皮卡丘且双耳完整入画
  149: { anchor: 'body', scale: 1.18, dD: 0.24 }, // 快龙：尾巴靠后导致原先站在圆台前缘，改以身体居中站稳圆台正中，同时放大体型并略微后移
  249: { scale: 1.38, dD: 0.48, clearFan: true }, // 洛奇亚：翼展极宽导致按宽缩放偏小且靠前，放大至 1.38 倍并明显后移以展现海神压迫感
  250: { scale: 1.5 },          // 凤王：放大到 1.5 倍
  487: { scale: 1.28, dD: 0.30, dy: -0.14, clearFan: true }, // 骑拉帝纳：翼展宽导致按宽缩放偏小，放大至 1.28 倍并略微后退下沉以完整展露头冠与双翼气场
  644: { anchor: 'body', scale: 1.2, dD: 0.72, dy: 0, dA: -0.04, clearFan: true }, // 捷克罗姆：原倍率的 80%，脚底由当前动画姿势校正
  59: { scale: 0.8 },           // 风速狗：缩小到 0.8 倍
  // 暴飞龙：往左后方；身体最前点 2.9（翅膀朝前），扇面最多只能前伸 2.02，clearFan 让座位退到扇面后面。
  // 包围盒中心落在站台上时，四个脚掌的中点在它前面 1.2（尾巴贴地往后伸出近 3），身体压在站台靠桌一侧：
  // pedZ 把站台往前挪到脚掌中点，暴飞龙就站在站台正中（右侧座位画面上往右上、左侧往左上）
  373: { dD: 0.55, dA: 0.07, clearFan: true, pedZ: 1.2 },
};
const NO_TWEAK = {};

// 面积加权的中位数：把 (值, 权重) 列表按值分桶，累加到一半权重时的位置。
// 尾巴又长又薄、占的面积小，中位数会落在身体上；对称展开的翅膀面积分布均匀，中位数就在正中。
function weightedMedian(xs, ws) {
  const n = xs.length;
  if (!n) return null;
  let min = Infinity;
  let max = -Infinity;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const v = xs[i];
    if (!(v === v)) continue; // NaN（采样失败的顶点）跳过
    if (v < min) min = v;
    if (v > max) max = v;
    total += ws[i];
  }
  if (!(total > 0) || max - min < 1e-9) return (min + max) / 2;
  const BINS = 256;
  const k = BINS / (max - min);
  const hist = new Float64Array(BINS);
  for (let i = 0; i < n; i++) {
    const v = xs[i];
    if (!(v === v)) continue;
    hist[Math.min(BINS - 1, Math.floor((v - min) * k))] += ws[i];
  }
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

// 把导出的飞行循环（.fly.json，卡牌 3D 页同一套数据）做成 AnimationClip；模型里没有的骨骼直接跳过
function buildFlyClip(fly, root) {
  if (!fly || !fly.tracks || !(fly.fps > 0)) return null;
  const names = new Set();
  root.traverse((o) => { if (o.name) names.add(o.name); });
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

// 对模型做跨动画多帧采样：返回包围盒 + 抽样顶点（用于脚底半径 / 桌面间隙 / 手牌锚点）
// + 身体中心（面积加权中位数，个别宝可梦按身体而不是包围盒居中落座）
function sampleModel(root, mixer, clip) {
  const box = new THREE.Box3();
  const pts = [];
  const v = new THREE.Vector3();
  let total = 0;
  root.traverse((o) => {
    if (o.isMesh && o.visible && o.geometry?.attributes?.position) total += o.geometry.attributes.position.count;
  });
  const stride = Math.max(1, Math.ceil(total / 3800));
  const steps = clip ? (globalThis.__PK_MOBILE_LANDSCAPE ? 2 : 4) : 1;
  const dur = clip ? Math.max(clip.duration, 0.01) : 0;
  let counter = 0;
  // 三角形重心 + 面积：身体中心按面积加权（尾巴 / 翅膀又长又薄，面积小，不会把中心带偏）
  const xs = [];
  const zs = [];
  const ws = [];
  for (let s = 0; s < steps; s++) {
    if (mixer) mixer.setTime((dur * s) / steps);
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const pos = o.geometry?.attributes?.position;
      if (!pos) return;
      const skin = o.isSkinnedMesh && o.skeleton && o.geometry.attributes.skinIndex && o.geometry.attributes.skinWeight;
      const n = pos.count;
      const p = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        try {
          if (o.isSkinnedMesh && !skin) v.fromBufferAttribute(pos, i);
          else if (typeof o.getVertexPosition === 'function') o.getVertexPosition(i, v);
          else v.fromBufferAttribute(pos, i);
          v.applyMatrix4(o.matrixWorld);
        } catch {
          // 采样失败的顶点记成 NaN：既不计入包围盒，也不会混进三角形面积里
          p[i * 3] = NaN; p[i * 3 + 1] = NaN; p[i * 3 + 2] = NaN;
          continue;
        }
        box.expandByPoint(v);
        p[i * 3] = v.x;
        p[i * 3 + 1] = v.y;
        p[i * 3 + 2] = v.z;
        if ((counter++ % stride) === 0) pts.push(v.x, v.y, v.z);
      }
      const idx = o.geometry.index;
      if (idx) {
        const cnt = idx.count;
        for (let t = 0; t + 2 < cnt; t += 3) {
          const a = idx.getX(t) * 3;
          const b = idx.getX(t + 1) * 3;
          const c = idx.getX(t + 2) * 3;
          const abx = p[b] - p[a], aby = p[b + 1] - p[a + 1], abz = p[b + 2] - p[a + 2];
          const acx = p[c] - p[a], acy = p[c + 1] - p[a + 1], acz = p[c + 2] - p[a + 2];
          const area = Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx) * 0.5;
          if (!(area > 0)) continue;
          xs.push((p[a] + p[b] + p[c]) / 3);
          zs.push((p[a + 2] + p[b + 2] + p[c + 2]) / 3);
          ws.push(area);
        }
      } else {
        // 没有索引缓冲的网格：面积未知，退回等权
        for (let i = 0; i < n; i++) {
          if (!(p[i * 3] === p[i * 3])) continue;
          xs.push(p[i * 3]);
          zs.push(p[i * 3 + 2]);
          ws.push(1);
        }
      }
    });
  }
  if (mixer) mixer.setTime(0);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const bx = weightedMedian(xs, ws);
  const bz = weightedMedian(zs, ws);
  const body = bx == null || bz == null ? null : { x: bx, z: bz };
  return { min: box.min.clone(), max: box.max.clone(), size, center, points: pts, body };
}

function disposeMaterial(m) {
  if (!m) return;
  if (Array.isArray(m)) { m.forEach(disposeMaterial); return; }
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap']) {
    const t = m[key];
    if (t && t.isTexture) t.dispose?.();
  }
  m.dispose?.();
}

function disposeObject(root) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m && !m.userData?.shared) disposeMaterial(m);
    }
  });
}

// Only Zekrom needs a per-pose floor constraint. Test the skinned foot
// vertices after pitch and roll so attacks cannot push the toes below the disc.
function collectFootVertices(root) {
  const parts = [];
  root.traverse(mesh => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    const foot = mesh.skeleton.bones.map(b => /^(left|right)_foot/i.test(b.name));
    if (!foot.some(Boolean)) return;
    const ids = [];
    for (let i = 0; i < skinIndex.count; i++) {
      for (let j = 0; j < 4; j++) {
        if (skinWeight.getComponent(i, j) > 0.05 && foot[skinIndex.getComponent(i, j)]) {
          ids.push(i);
          break;
        }
      }
    }
    if (ids.length) parts.push({ mesh, ids });
  });
  return parts;
}

const footPoint = new THREE.Vector3();
function groundFeet(seat, lift) {
  // SkinnedMesh only refreshes bindMatrixInverse in updateMatrixWorld().
  // A stale inverse here feeds the previous frame's correction back into the pose.
  seat.group.updateWorldMatrix(true, false);
  seat.actor.updateMatrixWorld(true);
  let low = Infinity;
  for (const { mesh, ids } of seat.footSamples) {
    for (const i of ids) {
      mesh.getVertexPosition(i, footPoint);
      low = Math.min(low, footPoint.applyMatrix4(mesh.matrixWorld).y);
    }
  }
  if (Number.isFinite(low)) {
    const floor = seat.group.matrixWorld.elements[13] + seat.supportY;
    seat.actor.position.y += floor + Math.max(0, lift) - low;
  }
}

class BaseGameScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.destroyed = false;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const isMobile = typeof window !== 'undefined' && (
      !!window.__PK_MOBILE_LANDSCAPE ||
      window.matchMedia?.('(pointer: coarse)').matches ||
      Math.min(window.innerWidth, window.innerHeight) <= 768
    );
    this.isMobile = isMobile;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 1.1 : 1.6);
    if (globalThis.__PK_MOBILE_LANDSCAPE) {
      this.pixelRatio = globalThis.__PK_PHONE_RATIO(1.16, 820000);
      this.phoneFrames = this.phoneSeconds = 0;
    }
    this.tweens = [];
    this.seats = { left: null, right: null };
    this.poseCache = new Map();
    this.zones = { 0: [], 1: [], 2: [] };
    this.zoneDecos = { 0: null, 1: null, 2: null };
    this.zonePadTex = null;
    this.activeSide = null;
    this.pointer = { x: 0, y: 0, sx: 0, sy: 0 };
    this.camBase = new THREE.Vector3(0, 3.08, 4.32);
    this.camTarget = new THREE.Vector3(0, 0.68, -0.52);
    this.seatAngle = THREE.MathUtils.degToRad(38);
    this.backTexture = null;
    this.backMaterial = null;
    this.faceMaterials = new Map();
    this.faceTextures = new Map();
    this.busyCapture = false;
    this.bossShake = 0;
    this.ultZoom = 0;
    this.ultZoomTarget = 0;
    this.ultDim = 0;
    this.ultDimTarget = 0;
    this.ultTimer = 0;

    this._initRenderer();
    if (globalThis.__PK_MOBILE_LANDSCAPE) this.phoneTable = new PhoneTable(this.canvas);
    this._initShared();
    this._buildLights();
    this._buildBackground();
    this._buildTable();
    this._buildFloorAndArch();
    this._buildReflection();
    this._buildMotes();
    this.skillVfx = new SkillVfxManager(this);
    this.resize(this.width, this.height);
  }

  // ------------------------------------------------------------------ 基础
  tunePhone(dt) {
    if (dt <= 0 || dt > 0.16) return;
    this.phoneSeconds += dt;
    if (++this.phoneFrames < 80) return;
    const avg = this.phoneSeconds / this.phoneFrames;
    const max = globalThis.__PK_PHONE_RATIO(1.16, 820000);
    const min = Math.min(max, 1);
    const next = avg > .038 ? Math.max(min, this.pixelRatio - .125)
      : avg < .020 ? Math.min(max, this.pixelRatio + .125) : this.pixelRatio;
    if (Math.abs(next - this.pixelRatio) > .01) {
      this.pixelRatio = next;
      this.resize(this.width, this.height);
    }
    this.phoneFrames = this.phoneSeconds = 0;
  }

  _initRenderer() {
    const r = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      depth: !globalThis.__PK_MOBILE_LANDSCAPE, stencil: !globalThis.__PK_MOBILE_LANDSCAPE,
      powerPreference: 'high-performance',
    });
    r.setPixelRatio(this.pixelRatio);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.setClearColor(0x06070c, 1);
    r.shadowMap.enabled = !this.isMobile;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = r;
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(44, 1, 0.1, 90);
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camTarget);
    this.lightDir = new THREE.Vector3(-0.42, 0.56, 0.72).normalize();
    this.post = new PostFX(r);
    // 与图鉴页一致的后期观感：稍强的 Bloom + 暖色 Halation，冷暗部 / 暖亮部
    this.post.uniforms.uBloom.value = 0.26;
    this.post.uniforms.uHalo.value = 0.09;
    this.post.uniforms.uGrain.value = 0.024;
    this.post.uniforms.uAberr.value = 0.0046;
    this.post.uniforms.uVignette.value = 0.44;
    // 提高高光阈值：只有金饰 / 灯光 / 自发光会溢出辉光，桌面出牌的卡面保持清晰不发白
    if (this.post.mBright) {
      this.post.mBright.uniforms.uThreshold.value = 0.94;
      this.post.mBright.uniforms.uKnee.value = 0.16;
    }
    // 景深：焦点范围随后由 _updateFocusRange() 按相机到宝可梦的实际距离动态确定
    const pu = this.post.uniforms;
    if (pu.uNear) pu.uNear.value = 0.1;
    if (pu.uFar) pu.uFar.value = 90;
    if (pu.uFocusNear) pu.uFocusNear.value = 9.3;
    if (pu.uFocusFar) pu.uFocusFar.value = 13.4;
    if (pu.uMaxBlur) pu.uMaxBlur.value = this.isMobile ? 0.0 : 12.0;
  }

  _initShared() {
    this.planeGeo = new THREE.PlaneGeometry(1, 1);
    this.zonePadTex = makeZonePadTexture(512, 256);
    this.pedestalTex = makePedestalTexture(512);
    this.matGold = new THREE.MeshStandardMaterial({
      color: 0xe2b05c, metalness: 0.94, roughness: 0.24, envMapIntensity: 1.6,
      emissive: 0x3a1f08, emissiveIntensity: 0.42,
    });
    this.matGoldDim = new THREE.MeshStandardMaterial({
      color: 0x9a7a45, metalness: 0.9, roughness: 0.3, envMapIntensity: 1.3,
      emissive: 0x1e1304, emissiveIntensity: 0.3,
    });
    this.matGoldGlow = new THREE.MeshStandardMaterial({
      color: 0xffd58a, metalness: 0.6, roughness: 0.3, envMapIntensity: 1.2,
      emissive: 0xff8f35, emissiveIntensity: 1.5,
    });
    this.matLacquer = new THREE.MeshStandardMaterial({
      color: 0x0f1231, metalness: 0.52, roughness: 0.33, envMapIntensity: 1.2,
      emissive: 0x070818, emissiveIntensity: 0.5,
    });
    this.matDark = new THREE.MeshStandardMaterial({
      color: 0x070812, metalness: 0.62, roughness: 0.34, envMapIntensity: 1.2,
    });
    this.matPedTop = new THREE.MeshStandardMaterial({
      map: this.pedestalTex, metalness: 0.42, roughness: 0.5, envMapIntensity: 0.85,
    });
    this.matPedTop.userData.shared = true;
    for (const mat of [this.matGold,this.matGoldDim,this.matGoldGlow,this.matLacquer,this.matDark,this.matPedTop]) {
      configureWindowLight(mat);
    }
  }

  _buildLights() {
    // Direct illumination only: no environment map, light cookies or glow planes.
    const rig = this.scene;
    const direction = (rgb, energy, x, y, z) => {
      const l = new THREE.DirectionalLight(rgb, energy);
      l.position.set(x, y, z);
      rig.add(l, l.target);
      return l;
    };
    const hemi = new THREE.HemisphereLight(0xc7dbff, 0xb49188, 1.18);
    rig.add(hemi);
    const key = direction(0xffebcf, 3.12, -6, 7.2, 3.3);
    key.castShadow = !this.isMobile;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left:-5.5, right:5.5, top:5, bottom:-5, near:.3, far:19 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias = -.00032;
    key.shadow.normalBias = .012;
    key.shadow.radius = 3.1;
    const fill = direction(0xd5e9ff, 1.46, 2.35, 1.4, 5);
    // Low backlight catches silhouette and the rounded bevel, leaving deep side shadows.
    const rim = direction(0x68b5ff, 2.26, 4.7, 1.8, -7.9);
    const warmBack = direction(0xff9344, 3.22, -5.1, 1.7, -6.75);
    const spot = new THREE.SpotLight(0xffedcf, 110, 11, .426, .78, 2);
    spot.position.set(-1.65, 5.78, 1.32);
    spot.target.position.set(-.19,.89,-.34);
    rig.add(spot, spot.target);
    const sun = direction(0xffbb6b, 7.45, 9, 9*SUN_SLOPE.x, 9*SUN_SLOPE.y);
    sun.castShadow = !this.isMobile;
    sun.shadow.mapSize.set(1536,1536);
    Object.assign(sun.shadow.camera,{left:-5.4,right:5.4,bottom:-4.8,top:4.8,near:.4,far:20});
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = .014;
    sun.shadow.bias = -.00024;
    sun.shadow.radius = 3.6;
    const kick = {};
    for (const side of ['left','right']) {
      const l = new THREE.SpotLight(side==='left'?0xff8638:0x84baff, 0, 7, .51, .82, 2);
      rig.add(l, l.target);
      kick[side] = l;
    }
    this.lights = { hemi, key, rim, fill, warmBack, spot, kick, sun };
  }

  // Two drifting curtains plus sparse, close, softly defocused motes. One draw call.
  // World positions give parallax. Point coordinates stay circular at any aspect ratio.
  _buildMotes() {
    let seed = 233221;
    const rnd = () => (seed = (Math.imul(1664525,seed)+1013904223)>>>0)/4294967296;
    const pos = [], data = [];
    const moteCounts = this.isMobile ? [[0,115],[1,58],[2,15]] : [[0,310],[1,153],[2,37]];
    for (const [layer,count] of moteCounts) {
      for (let i=0; i<count; i++) {
        const z = [-6.3,-3.1,-.75][layer] + rnd()*[3.1,2.9,2.32][layer];
        const x = (rnd()-.5)*(4.55-z)*1.41;
        const y = .24 + rnd()*2.74;
        pos.push(x,y,z);
        data.push(rnd()*6.283185,rnd(),rnd(),layer);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute('seed',new THREE.Float32BufferAttribute(data,4));
    const mat = new THREE.ShaderMaterial({
      uniforms:{uTime:{value:0},uPixels:{value:1},sunSlope:{value:SUN_SLOPE}},
      transparent:true, depthWrite:false, depthTest:true, blending:THREE.CustomBlending,
      // Accumulate radiance without changing the focus mask underneath.
      blendSrc:THREE.OneFactor, blendDst:THREE.OneFactor,
      blendSrcAlpha:THREE.ZeroFactor, blendDstAlpha:THREE.OneFactor,
      vertexShader: `
        attribute vec4 seed;
        ${WINDOW_GLSL}
        uniform float uTime, uPixels;
        varying vec3 tint;
        varying float defocus;
        void main() {
          float layer = seed.w;
          float t = uTime*(.088 + seed.y*.14);
          float a = seed.x + t;
          vec3 p = position;
          p.x += .17*sin(a) + .044*sin(a*2.31);
          p.y += .21*sin(t*.92+seed.x*4.) + .06*cos(a*1.7);
          p.z += .13*cos(a*.67);
          vec4 view = modelViewMatrix * vec4(p,1.);
          gl_Position = projectionMatrix*view;
          vec2 ndc = gl_Position.xy / max(.01,gl_Position.w);
          // Leave the hand and the deal zone quiet.
          float quiet = 1.-.84*(1.-smoothstep(.20,.69,abs(ndc.x)))*(1.-smoothstep(.04,.5,ndc.y));
          float fade = quiet * smoothstep(-.73,-.29,ndc.y) * (1.-.66*smoothstep(.8,1.,ndc.y));
          float pulse = .67 + .33*sin(t*3.35 + seed.x*7.);
          float hot = smoothstep(.79,1.,seed.z);
          float proximity = clamp(6.6/max(-view.z,1.),.76,1.46);
          defocus = smoothstep(1.2,2.,layer);
          gl_PointSize = uPixels * proximity * (5.5+5.5*seed.z+layer*.65);
          vec3 gold = vec3(1.,.64,.22), ice = vec3(.32,.69,1.);
          vec3 gel = mix(gold,ice,smoothstep(-1.1,1.1,p.x));
          float sunlit = windowLight(p);
          gel = mix(gel,vec3(1.,.60,.23),sunlit);
          tint = mix(gel,vec3(1.,.96,.83),.35*seed.y) * fade * pulse * (.33 + hot*1.64 + .22*seed.y) * (1.+1.72*sunlit);
        }`,
      fragmentShader: `
        varying vec3 tint;
        varying float defocus;
        void main() {
          vec2 p = gl_PointCoord*2.-1.;
          float r = dot(p,p);
          if (r > 1.) discard;
          float speck = exp(-r*26.) + .056*exp(-r*5.);
          float soft = .42*exp(-r*13.);
          gl_FragColor = vec4(tint * mix(speck,soft,defocus),0.);
        }`,
    });
    this.motes = new THREE.Points(geo,mat);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = -1;
    this.scene.add(this.motes);
  }

  _buildBackground() {
    const bgMat = new THREE.ShaderMaterial({
      vertexShader: SCENE_BG_VERT,
      fragmentShader: SCENE_BG_FRAG,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        // 相机基向量 + 半视场正切：每个像素的视线方向由它们算出（倒影相机渲染前会换成镜像相机的）
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
        uTan: { value: new THREE.Vector2(1, 1) },
        uGlow: { value: 1 },
        uDim: { value: 1 },
        uDust: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
    bg.frustumCulled = false;
    bg.renderOrder = -1000;
    this.scene.add(bg);
    this.bg = bg;
  }

  // 把背景着色器的视线方向换成某台相机的（主相机 / 倒影相机）
  _setBgCamera(cam, dust) {
    const u = this.bg.material.uniforms;
    const e = cam.matrixWorld.elements;
    u.uCamRight.value.set(e[0], e[1], e[2]);
    u.uCamUp.value.set(e[4], e[5], e[6]);
    u.uCamFwd.value.set(-e[8], -e[9], -e[10]);
    u.uTan.value.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5]);
    u.uDust.value = dust;
  }

  _buildTable() {
    const table = new THREE.Group();
    table.name = 'table';
    const g = this.scene;

    // 桌面
    this.tableTex = makeTableTexture(this.isMobile ? 1024 : 2048);
    const topMat = new THREE.MeshStandardMaterial({
      map: this.tableTex, roughness: 0.40, metalness: 0.33, envMapIntensity: 1.37,
      emissive: 0x18243d, emissiveIntensity: .66,
    });
    configureWindowLight(topMat, { scatter: .116 });
    const top = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R, 128), topMat);
    top.rotation.x = -Math.PI / 2;
    top.position.y = TABLE_Y;
    top.castShadow = true;
    top.receiveShadow = true;
    table.add(top);

    // 牌桌表面金色圆环流光 + 中央精灵球按钮发光层（严格贴合桌面金环与中央按钮半径，零 z-fighting）
    this.tableFlowU = {
      uTime: { value: 0 },
      uSurge: { value: 0 },
      uBtnGlow: { value: 0 },
      uBtnWave: { value: 0 },
    };
    const tableFlowMat = new THREE.ShaderMaterial({
      vertexShader: TABLE_FLOW_VERT,
      fragmentShader: TABLE_FLOW_FRAG,
      defines: globalThis.__PK_MOBILE_LANDSCAPE ? { PHONE_TABLE: 1 } : {},
      uniforms: this.tableFlowU,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const tableFlow = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R * 0.996, 128), tableFlowMat);
    tableFlow.rotation.x = -Math.PI / 2;
    tableFlow.position.y = TABLE_Y + 0.0028;
    tableFlow.renderOrder = 3;
    table.add(tableFlow);
    this.tableFlow = tableFlow;

    // 外沿金环（车削轮廓）
    const profile = [
      [1.955, 0.742], [2.02, 0.762], [2.10, 0.79], [2.146, 0.832], [2.158, 0.872],
      [2.132, 0.915], [2.072, 0.94], [2.005, 0.938], [1.985, 0.895], [1.982, 0.82], [1.955, 0.742],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const rim = new THREE.Mesh(new THREE.LatheGeometry(profile, 128), this.matGold);
    rim.castShadow = true;
    rim.receiveShadow = true;
    table.add(rim);

    // 外沿的第二道窄金线 + 铆钉
    const trim = new THREE.Mesh(new THREE.TorusGeometry(2.118, 0.021, 10, 128), this.matGoldGlow);
    trim.rotation.x = Math.PI / 2;
    trim.position.y = 0.868;
    table.add(trim);
    const studGeo = new THREE.SphereGeometry(0.033, 12, 8);
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const stud = new THREE.Mesh(studGeo, this.matGold);
      stud.position.set(Math.cos(a) * 2.158, 0.878, Math.sin(a) * 2.158);
      stud.scale.set(1, 1, 1.25);
      stud.rotation.y = -a;
      table.add(stud);
    }

    // 桌底暖光带
    const underGlow = new THREE.Mesh(new THREE.TorusGeometry(2.062, 0.026, 10, 128), this.matGoldGlow);
    underGlow.rotation.x = Math.PI / 2;
    underGlow.position.y = 0.762;
    table.add(underGlow);

    // 桌裙 / 桌柱 / 底座
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(2.02, 1.72, 0.30, 96, 1, true), this.matLacquer);
    skirt.position.y = 0.60;
    skirt.castShadow = true;
    table.add(skirt);
    const skirtBand = new THREE.Mesh(new THREE.TorusGeometry(1.895, 0.032, 10, 128), this.matGold);
    skirtBand.rotation.x = Math.PI / 2;
    skirtBand.position.y = 0.47;
    table.add(skirtBand);
    const skirtGlow = new THREE.Mesh(new THREE.TorusGeometry(1.74, 0.018, 8, 128), this.matGoldGlow);
    skirtGlow.rotation.x = Math.PI / 2;
    skirtGlow.position.y = 0.447;
    table.add(skirtGlow);

    const column = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 0.74, 0.30, 72), this.matLacquer);
    column.position.y = 0.31;
    column.castShadow = true;
    table.add(column);
    const columnRing = new THREE.Mesh(new THREE.TorusGeometry(1.28, 0.04, 10, 96), this.matGold);
    columnRing.rotation.x = Math.PI / 2;
    columnRing.position.y = 0.33;
    table.add(columnRing);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.42, 0.14, 96), this.matDark);
    base.position.y = 0.07;
    base.castShadow = true;
    base.receiveShadow = true;
    table.add(base);
    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.042, 10, 128), this.matGold);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.135;
    table.add(baseRing);
    const baseFoot = new THREE.Mesh(new THREE.CylinderGeometry(1.46, 1.5, 0.05, 96), this.matGoldDim);
    baseFoot.position.y = 0.025;
    table.add(baseFoot);

    g.add(table);
    this.table = table;
  }

  _buildFloorAndArch() {
    const floorTex = makeFloorTexture(this.isMobile ? 512 : 1024);
    this.floorTex = floorTex;
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex, roughness: 0.58, metalness: 0.22, envMapIntensity: 0.3,
      transparent: true,   // 外圈靠 alpha 淡出，融进虚空
    });
    // 镜面倒影：倒影相机把场景再画一遍到 tRefl，地面按「世界坐标 → 倒影贴图坐标」采样它。
    // 保留标准材质原有的受光与阴影，只在最后把倒影加进 outgoingLight，并把外圈 alpha 淡出。
    this.floorUniforms = {
      tRefl: { value: null },
      uReflMatrix: { value: new THREE.Matrix4() },
      uReflTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
      uReflStrength: { value: 1 },
      uFade: { value: new THREE.Vector2(FLOOR_FADE_IN, FLOOR_R) },
    };
    floorMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.floorUniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform mat4 uReflMatrix;
          varying vec4 vReflCoord;
          varying vec3 vFloorWorld;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 floorWorld = modelMatrix * vec4(transformed, 1.0);
          vFloorWorld = floorWorld.xyz;
          vReflCoord = uReflMatrix * floorWorld;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D tRefl;
          uniform vec2 uReflTexel;
          uniform float uReflStrength;
          uniform vec2 uFade;
          varying vec4 vReflCoord;
          varying vec3 vFloorWorld;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `{
            float edge = 1.0 - smoothstep(uFade.x, uFade.y, length(vFloorWorld.xz));
            // Symmetric 2D reflection footprint, in render-target texels.
            vec2 ruv = vReflCoord.xy / max(vReflCoord.w, 1e-4);
            vec2 dx = vec2(uReflTexel.x,0.), dy = vec2(0.,uReflTexel.y);
            vec3 refl = texture2D(tRefl, ruv).rgb * .4 +
                .15 * (texture2D(tRefl,ruv+dx).rgb + texture2D(tRefl,ruv-dx).rgb +
                       texture2D(tRefl,ruv+dy).rgb + texture2D(tRefl,ruv-dy).rgb);
            // 掠射角越斜倒影越强（菲涅尔）
            float ndv = clamp(dot(normalize(vViewPosition), normalize(vNormal)), 0.0, 1.0);
            float fres = pow(1.0 - ndv, 4.0);
            outgoingLight = outgoingLight * .366 + vec3(.007,.013,.027);
            outgoingLight += refl * uReflStrength * mix(${REFL_NEAR.toFixed(2)}, 1.0, fres) * edge;
            diffuseColor.a *= edge;
          }
          #include <opaque_fragment>`,
        );
    };
    floorMat.customProgramCacheKey = () => 'floor-refl-isotropic';
    configureWindowLight(floorMat, { shaded: true });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(FLOOR_R, 128), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    // 半透明队列里最先画地面（renderOrder 更小，先画），光柱 / 尘埃再叠在地面之上
    floor.renderOrder = -5;
    this.scene.add(floor);
    this.floor = floor;

  }

  // 倒影：把相机关于地面镜像一下，用镜像相机把场景画进一张半分辨率的贴图，地面再采样它
  _buildReflection() {
    this.reflCam = new THREE.PerspectiveCamera();
    this.reflRT = new THREE.WebGLRenderTarget(4, 4, {
      type: this.post.type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.floorUniforms.tRefl.value = this.reflRT.texture;
    this.reflScale = this.isMobile ? 0.25 : 0.5;
    this.reflOn = !this.isMobile;
    this.reflQuality = this.reflOn ? 0 : 2;        // 0 = 半分辨率，1 = 1/3 分辨率，2 = 关掉倒影
    this.reflLocked = false;     // 探针 / 截图时锁定画质，不让自动降级改变画面
    this._reflAcc = 0;
    this._reflN = 0;
    this._reflLast = null;
  }

  _resizeReflection() {
    if (!this.reflRT) return;
    const w = Math.max(2, Math.round(this.width * this.pixelRatio * this.reflScale));
    const h = Math.max(2, Math.round(this.height * this.pixelRatio * this.reflScale));
    this.reflRT.setSize(w, h);
    this.floorUniforms.uReflTexel.value.set(1 / w, 1 / h);
  }

  // 在主画面渲染完之后调用：倒影比主画面晚一帧（镜头摆动很慢，看不出来），阴影贴图直接复用这一帧的
  _renderReflection() {
    if (!this.reflOn || !this.reflRT) return;
    const r = this.renderer;
    const cam = this.camera;
    const v = this.reflCam;
    // 镜像相机：位置、上方向、视线方向都关于地面（y = FLOOR_Y）翻一下。
    // 视线 = 相机 -Z 轴（e[8..10] 是 +Z，即「背后」），镜像后是 (-x, +y, -z)：三个分量都要翻。
    const e = cam.matrixWorld.elements;
    v.position.set(e[12], 2 * FLOOR_Y - e[13], e[14]);
    v.up.set(e[4], -e[5], e[6]);
    _v.set(-e[8], e[9], -e[10]);
    v.lookAt(v.position.x + _v.x, v.position.y + _v.y, v.position.z + _v.z);
    v.updateMatrixWorld(true);
    v.projectionMatrix.copy(cam.projectionMatrix);
    v.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
    // 世界坐标 → 倒影贴图坐标（地面着色器里用）
    const m = this.floorUniforms.uReflMatrix.value;
    m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    m.multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);

    const skip = [this.floor, this.motes, this.playedGroup, this.deal && this.deal.group];
    const hidden = [];
    for (const o of skip) if (o && o.visible) { o.visible = false; hidden.push(o); }
    const prevTarget = r.getRenderTarget();
    const prevShadowAuto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;     // 阴影沿用主画面这一帧刚算好的
    this._setBgCamera(v, 0);
    const bgGlow = this.bg.material.uniforms.uGlow;
    const prevGlow = bgGlow.value;
    bgGlow.value = prevGlow * REFL_SKY;
    r.setRenderTarget(this.reflRT);
    r.clear();
    r.render(this.scene, v);
    r.setRenderTarget(prevTarget);
    r.shadowMap.autoUpdate = prevShadowAuto;
    bgGlow.value = prevGlow;
    this._setBgCamera(cam, 1);
    for (const o of hidden) o.visible = true;
  }

  // 倒影要把场景再画一遍。帧率不够时自动降级：先降到 1/3 分辨率，再关掉倒影（只降不升，避免来回跳）
  _reflAutoTune() {
    if (this.reflLocked || this.reflQuality >= 2) return;
    const now = performance.now();
    if (this._reflLast == null) { this._reflLast = now; return; }
    const ms = now - this._reflLast;
    this._reflLast = now;
    if (ms > 250) return;               // 切后台 / 卡顿的那一帧不算
    this._reflAcc += ms;
    this._reflN++;
    if (this._reflN < 90) return;
    const avg = this._reflAcc / this._reflN;
    this._reflAcc = 0;
    this._reflN = 0;
    if (avg <= 30) return;
    this.reflQuality++;
    if (this.reflQuality === 1) {
      this.reflScale = 0.34;
      this._resizeReflection();
    } else {
      this.reflOn = false;              // 倒影强度在 update() 里平滑收到 0
    }
  }

  // ------------------------------------------------------------------ 尺寸 / 相机 / 座位
  resize(w, h) {
    this.width = Math.max(2, w);
    this.height = Math.max(2, h);
    const aspect = this.width / this.height;
    if (globalThis.__PK_MOBILE_LANDSCAPE) {
      if (!globalThis.__PK_IOS || this.canvas.width !== Math.floor(this.width*this.pixelRatio)
          || this.canvas.height !== Math.floor(this.height*this.pixelRatio)) {
        this.renderer.setDrawingBufferSize(this.width, this.height, this.pixelRatio);
      }
    } else {
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(this.width, this.height, false);
    }
    this.camera.aspect = aspect;
    const narrow = Math.max(0, 1.62 - aspect);
    this.camera.fov = aspect < 1.42 ? 49 : 44;
    this.camBase.set(0, 3.08 + narrow * 0.42, 4.32 + narrow * 1.35);
    this.camTarget.set(0, 0.66, -0.52);
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camTarget);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.post.setSize(this.width, this.height, this.pixelRatio);
    this.bg.material.uniforms.uRes.value.set(this.width, this.height);
    this._resizeReflection();
    this.motes.material.uniforms.uPixels.value = this.pixelRatio * clamp(this.height/970, .86, 1.5);
    // 越窄的窗口，两位对手越往中间靠，避免被裁出画面
    const deg = aspect < 1.35 ? 31.5 : aspect < 1.52 ? 34 : aspect < 1.85 ? 37.5 : 38.5;
    this.seatAngle = THREE.MathUtils.degToRad(deg);
    this.layoutSeats();
    this._updateFocusRange();
  }

  // 用相机到宝可梦包围盒最远点的距离确定景深焦点：宝可梦 / 牌桌 / 卡牌始终清晰，
  // 更远的星盘环后侧、地面外沿与浮尘自然虚化（换分辨率、相机后退时自动跟着推远）
  _updateFocusRange() {
    const cam = this.camera.position;
    let farD = 7.4;
    for (const side of ['left', 'right']) {
      const seat = this.seats[side];
      if (!seat) continue;
      seat.group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(seat.actor);
      if (box.isEmpty()) continue;
      for (let k = 0; k < 8; k++) {
        _v.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
        farD = Math.max(farD, _v.distanceTo(cam));
      }
    }
    const near = clamp(farD + 1.05, 8.4, 16);
    const pu = this.post.uniforms;
    if (pu.uFocusNear) pu.uFocusNear.value = near;
    if (pu.uFocusFar) pu.uFocusFar.value = near + 3.4;
    this.focusInfo = { farD: +farD.toFixed(2), near: +near.toFixed(2) };
  }

  layoutSeats() {
    for (const side of ['left', 'right']) {
      const seat = this.seats[side];
      if (!seat) continue;
      const sign = side === 'right' ? 1 : -1;
      const a = this.seatAngle + (seat.dA || 0);
      seat.group.position.set(sign * seat.D * Math.sin(a), 0, -seat.D * Math.cos(a));
      seat.group.rotation.y = -sign * a;
      if (this.camera) {
        // 扇面朝相机一侧偏转一点：两侧的牌都正对玩家展开，不再因座位朝向而斜成一条
        seat.group.updateMatrixWorld(true);
        const camLocal = this.camera.position.clone();
        seat.group.worldToLocal(camLocal);
        seat.fanYaw = clamp(Math.atan2(camLocal.x, camLocal.z), -0.46, 0.46);
      }
    }
  }

  // ------------------------------------------------------------------ 对手宝可梦
  // Decode the next pair once, while the current round is still playable.
  // The two instances stay outside the scene until the new game starts.
  async prepareOpponent(pokemon, signal) {
    const { desktopGLTF, phoneGLTF } = await modelRuntime();
    const load = globalThis.__PK_MOBILE_LANDSCAPE ? phoneGLTF : desktopGLTF;
    const motion = pokemon.fly
      ? fetch(pokemon.fly, { signal }).then(r => r.ok ? r.json() : null).catch(() => null) : null;
    const gltf = await load(new GLTFLoader(), pokemon.model, signal);
    const fly = motion ? await Promise.race([motion, new Promise(r => setTimeout(r, 500, null))]) : null;
    // Pose sampling and bounding-box calculations can be expensive on a phone.
    // Finish them before the restart button needs either character.
    if (this.seats.left && this.seats.right) {
      await new Promise(resolve => {
        if (window.requestIdleCallback) window.requestIdleCallback(resolve, { timeout: 400 });
        else setTimeout(resolve, 20);
      });
    }
    try {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const prepared = this._preparePose(pokemon, gltf, fly);
      return Object.assign(prepared, await this._warmModel(prepared.root, signal));
    } catch (err) {
      this.releasePrepared({ root: gltf.scene });
      throw err;
    }
  }

  releasePrepared(model) {
    model.mixer?.stopAllAction();
    modelRuntime().then(m => m.releaseModel(model.root));
  }

  placePrepared(side, pokemon, prepared) {
    const previous = this.seats[side];
    if (previous) this.disposeSeat(previous);
    this.seats[side] = null;
    return this._mountOpponent(side, pokemon, prepared);
  }

  _preparePose(pokemon, gltf, fly) {
    const root = gltf.scene;
    const yawFix = MODEL_YAW_FIX[pokemon.id] || 0;
    if (yawFix) root.rotation.y += yawFix;
    root.updateMatrixWorld(true);

    // 只保留默认睁眼状态，隐藏叠放的眼睛状态
    let hasEyeA = false;
    root.traverse((o) => { if (o.isMesh && /eye_a/i.test(o.name || '')) hasEyeA = true; });
    if (hasEyeA) {
      root.traverse((o) => { if (o.isMesh && /eye_[bc]|eyelid/i.test(o.name || '')) o.visible = false; });
    }

    // 动作：有飞行循环的（凤王 / 洛奇亚）优先播飞行循环；其余播待机动画，并收集安全额外待机动作供偶发表现
    const clips = gltf.animations || [];
    let mixer = null, clip = null, baseAction = null;
    const idleActions = [];
    const flyClip = fly ? buildFlyClip(fly, root) : null;
    if (flyClip) {
      mixer = new THREE.AnimationMixer(root);
      clip = flyClip;
      baseAction = mixer.clipAction(clip);
      baseAction.play();
      baseAction.time = 0;
    } else if (clips.length) {
      mixer = new THREE.AnimationMixer(root);
      clip = clips.find((c) => /defaultwait01_loop/i.test(c.name))
        || clips.find((c) => /waitA01/i.test(c.name))
        || clips.find((c) => /waitB01/i.test(c.name))
        || clips.find((c) => /wait/i.test(c.name))
        || clips[0];
      if (clip) {
        baseAction = mixer.clipAction(clip);
        baseAction.play();
        baseAction.time = 0;
      }
      // 收集该宝可梦模型自带的其他安全待机/行为动作（如 defaultidle01 / defaultidle02 / waitB01）
      // 关键：动作权重由我们手动管理（参考 dex/src/stage.js），绝不用 crossFadeTo：
      // Three.js 的 fade 插值在权重归零时会自动 disabled 动作，导致骨骼回退到绑定姿态（摆大字）！
      const skipRe = SEAT_IDLE_SKIP[pokemon.id];
      for (const c of clips) {
        if (c === clip) continue;
        if (skipRe && skipRe.test(c.name)) continue;
        if (!/idle|wait/i.test(c.name)) continue;
        if (!(c.duration > 0.2)) continue;
        const act = mixer.clipAction(c);
        act.setLoop(THREE.LoopOnce, 1);
        act.clampWhenFinished = true;
        act.setEffectiveWeight(0);
        act.enabled = true;
        idleActions.push(act);
      }
      if (baseAction) {
        baseAction.enabled = true;
        baseAction.setEffectiveWeight(1);
        baseAction.play();
      }
    }

    // 采样（同时覆盖待机动画的若干帧，保证脚底与活动范围都被包住）
    // 采样与材质及座位无关。只复用数值，模型、骨骼和动画仍由每个座位独立持有。
    const key = pokemon.id + '/' + (clip?.name || '') + '/' + (clip?.duration || 0);
    let sampled = this.poseCache.get(key);
    if (!sampled) {
      sampled = sampleModel(root, mixer, clip);
      if (this.poseCache.size >= 16) this.poseCache.delete(this.poseCache.keys().next().value);
      this.poseCache.set(key, sampled);
    }
    if (mixer) mixer.setTime(0);
    return { root, mixer, clip, baseAction, idleActions, sampled, flyClip };
  }

  async _warmModel(root, signal) {
    const seenMats = new Set();
    const holoUniforms = {
      uHolo: { value: 1 },
      uHoloTime: { value: 0 },
      uHoloColor: { value: new THREE.Color(HOLO_COLOR) },
      uHoloPlane: { value: new THREE.Vector4(0, 1, 0, 0) },
      uDivine: { value: 0 },
      uDivineColor: { value: new THREE.Color() },
      uShiny: { value: 0 },
    };
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.castShadow = true;
      o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || seenMats.has(m)) continue;
        seenMats.add(m);
        m.side = THREE.DoubleSide;
        if (globalThis.__PK_MOBILE_LANDSCAPE && m.transparent) m.forceSinglePass = true;
        m.envMapIntensity = 0.85;
        if (typeof m.roughness === 'number') m.roughness = Math.max(0.42, m.roughness * 0.9);
        if (m.map) m.map.anisotropy = this.isMobile ? 1 : 4;
        injectHolo(m, holoUniforms);
        if (m.isMeshStandardMaterial) configureWindowLight(m);
        m.needsUpdate = true;
      }
    });
    // 全息着色器只认标准材质；其它材质的部件（目前 50 只模型都没有）先藏起来，成形后再显示
    const holoLate = [];
    root.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (!mats.some((m) => m && m.isMeshStandardMaterial)) { o.visible = false; holoLate.push(o); }
    });

    // 用牌桌相同的光源、HDR 输出和材质预编译，避免第一次上桌时阻塞主画面。
    // 只提交编译时切换目标，等待 GPU 的过程中始终允许正常绘制。
    const r = this.renderer;
    const target = r.getRenderTarget();
    let compiling;
    try {
      r.setRenderTarget(this.post.scene);
      compiling = r.compileAsync(root, this.camera, this.scene);
    } finally {
      r.setRenderTarget(target);
    }
    await compiling;
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const textures = new Set();
    for (const m of seenMats) {
      for (const t of Object.values(m)) if (t?.isTexture) textures.add(t);
    }
    for (const t of textures) r.initTexture(t);
    return { seenMats, holoUniforms, holoLate };
  }

  _mountOpponent(side, pokemon, prepared) {
    const { root, mixer, clip, baseAction, idleActions, sampled, flyClip } = prepared;

    // 材质整理（三档分级：神兽闪光保持宏大光柱与全额光效；5★强敌闪光保持原5★强度仅改为炫彩；1~4★普通闪光克制轻柔）
    const isShiny = !!pokemon?.shiny;
    const isDivine = !!(pokemon?.strength?.legendary || pokemon?.strength?.mythical);
    const isFiveStar = !isDivine && (pokemon?.strength?.stars ?? 0) >= 5;
    const isGrand = isDivine;
    const isBoss = isDivine || isFiveStar;
    const hasAura = isBoss || isShiny;
    const bossColor = isShiny
      ? new THREE.Color('#8ff4ff').lerp(new THREE.Color('#ff96ee'), 0.42)
      : new THREE.Color(pokemon?.color || '#ffb84d').lerp(new THREE.Color('#ffe088'), isDivine ? 0.52 : 0.42);
    const { seenMats, holoUniforms, holoLate } = prepared;
    if (isBoss) holoUniforms.uHoloColor.value.copy(bossColor);
    holoUniforms.uDivineColor.value.copy(bossColor);

    const tweak = SEAT_TWEAK[pokemon.id] || NO_TWEAK;
    const tier = TIER_CFG[pokemon.tier] ? pokemon.tier : 'M';
    const cfg = TIER_CFG[tier];
    const rawSize = sampled.size;
    const scale = Math.min(cfg.h / Math.max(rawSize.y, 1e-4), cfg.w / Math.max(rawSize.x, 1e-4)) * (tweak.scale || 1);
    const H = rawSize.y * scale;
    const W = rawSize.x * scale;
    const seatY = cfg.seatY;
    const supportY = seatY + 0.003;
    const liftY = tweak.dy || 0;
    const modelY = supportY + liftY; // 模型脚底所在高度（默认贴在底座顶面）
    const center = sampled.center;
    const minY = sampled.min.y;
    // 落座锚点：默认用包围盒中心；anchor: 'body' 的宝可梦改用身体中心（尾巴 / 翅膀不再把身体带偏）
    const useBody = tweak.anchor === 'body' && !!sampled.body;
    const anchorX = useBody ? sampled.body.x : center.x;
    const anchorZ = useBody ? sampled.body.z : center.z;

    // 用采样点计算：与桌沿的水平间隙、脚底半径、手牌扇面锚点
    let lowToward = 0;
    let baseRad = 0;
    const torsoZ = [];
    const bodyFrontZ = [];
    const pts = sampled.points;
    const lowWorldY = TABLE_Y + 0.035;
    for (let i = 0; i < pts.length; i += 3) {
      const x = (pts[i] - anchorX) * scale;
      const y = (pts[i + 1] - minY) * scale;
      const z = (pts[i + 2] - anchorZ) * scale;
      if (seatY + y <= lowWorldY && z > lowToward) lowToward = z;
      const rad = Math.hypot(x, z);
      if (y <= Math.max(0.085, H * 0.07) && rad > baseRad) baseRad = rad;
      if (Math.abs(x) <= Math.max(W * 0.27, 0.26) && y >= H * 0.24 && y <= H * 0.68) torsoZ.push(z);
      // 扇面高度附近整段身体（含手臂 / 腹部 / 尾巴 / 喙）：扇面要越过最突出的点，不能插进模型里
      if (y >= H * 0.10 && y <= H * 0.86 && Math.abs(x) <= Math.max(W * 0.46, 0.42)) bodyFrontZ.push(z);
    }
    torsoZ.sort((a, b) => a - b);
    const frontTorso = torsoZ.length
      ? torsoZ[Math.min(torsoZ.length - 1, Math.floor(torsoZ.length * 0.9))]
      : rawSize.z * scale * 0.22;
    bodyFrontZ.sort((a, b) => a - b);
    // 取 98 分位而不是最大值：避开耳朵 / 尾巴尖等孤立顶点，同时覆盖手臂和肚子最靠前的部分
    const frontBody = bodyFrontZ.length
      ? bodyFrontZ[Math.min(bodyFrontZ.length - 1, Math.floor(bodyFrontZ.length * 0.98))]
      : frontTorso;
    const frontZ = Math.max(frontTorso, frontBody);
    // 对手手牌扇面：紧凑小扇面，整组举在宝可梦身前
    //  - 水平方向：越过身体最前点 0.42，绝不插进模型
    //  - 竖直方向：最低一张卡也要高出桌面 0.17 —— 大体型座位紧贴桌沿，旧版扇面两端下垂会切进桌面
    // 牌面尺寸对所有对手统一（FAN_K）；这里只算出各自的「自然锚点」，
    // 真正使用的锚点由 syncSeats() 取两位对手的镜像值（同一高度、同一前伸量）
    const kFan = FAN_K;
    const fanZraw = clamp(frontZ + 0.42, 0.80, 2.02);
    const fanBaseY = clamp(H * 0.40 + 0.05, 0.56, 1.15);
    const fanClearY = (TABLE_Y + 0.17) - modelY + 0.27 * kFan;
    const fanWorldYraw = modelY + Math.max(fanBaseY, fanClearY);
    const pedR = Math.min(1.5, Math.max(cfg.pedMin, baseRad + 0.12));
    const D = Math.max(
      TABLE_R + 0.42 + Math.max(0, lowToward),
      1.52 + 1.24 * pedR + 0.12,
      2.95 + Math.max(0, W - 2.0) * 0.35,
    ) + (tweak.dD || 0);

    // 采样点换算到 actor 本地空间：收复演出用它估算「镜头射线上的最前表面」，把精灵球放到模型前面（不被身体 / 耳朵挡住）
    const samplePts = new Float32Array(pts.length);
    for (let i = 0; i < pts.length; i += 3) {
      samplePts[i] = (pts[i] - anchorX) * scale;
      samplePts[i + 1] = (pts[i + 1] - minY) * scale;
      samplePts[i + 2] = (pts[i + 2] - anchorZ) * scale;
    }

    const group = new THREE.Group();
    const ownGeos = [];
    const track = (g) => { ownGeos.push(g); return g; };

    // 坐垫 / 底座（pedZ：站台沿朝牌桌方向挪到脚掌中点，个别模型才站在站台正中）
    const pedZ = tweak.pedZ || 0;
    const pedestal = this._buildPedestal(pedR, seatY, track, tier);
    pedestal.position.z = pedZ;
    group.add(pedestal);

    // 宝可梦：以脚底锚点为原点，坐在底座上（y = 底座顶面 + 逐只微调的抬高量）
    const actor = new THREE.Group();
    actor.position.set(0, modelY, 0);
    const inner = new THREE.Group();
    inner.add(root);
    inner.scale.setScalar(scale);
    inner.position.set(-anchorX * scale, -minY * scale, -anchorZ * scale);
    actor.add(inner);
    group.add(actor);

    // 当前回合光环
    const auraMat = new THREE.MeshBasicMaterial({
      color: 0xffd486, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const auraRing = new THREE.Mesh(track(new THREE.TorusGeometry(pedR * 1.025, 0.024, 8, 72)), auraMat);
    auraRing.rotation.x = Math.PI / 2;
    auraRing.position.set(0, supportY + 0.012, pedZ);
    auraRing.renderOrder = 3;
    group.add(auraRing);

    // 神兽 / 5★强敌 / 普通闪光三档差异化光效与 GPU 微星尘粒子系统：
    // - 神兽（含闪光神兽）：完整神兽宏大光效 + 420 粒子
    // - 5★强敌（含闪光强敌）：维持原 5★ 光效尺寸/粒子数/亮度，闪光仅调整为炫彩，不加强光效
    // - 普通 1~4★ 闪光：轻盈小范围底座柔光 + 稀疏炫彩微星尘，不喧宾夺主
    let bossFx = null;
    if (hasAura) {
      const fxGroup = new THREE.Group();
      fxGroup.position.set(0, supportY + 0.016, pedZ);
      const colGold = isShiny
        ? new THREE.Color('#e8faff')
        : new THREE.Color(isDivine ? '#fff0ba' : '#ffe294');
      const colAccent = isShiny
        ? new THREE.Color('#ff88e8')
        : new THREE.Color(pokemon?.color || '#ff9a3c').lerp(new THREE.Color(isDivine ? '#ffd98a' : '#ffbe6b'), isDivine ? 0.36 : 0.32);
      const divineVal = isDivine ? 1.0 : (isFiveStar ? (isShiny ? 0.58 : 0.25) : 0.0);
      const shinyVal = isShiny ? 1.0 : 0.0;

      // 1) 底座柔光辉光光池（无硬边，自然弥散）
      const poolUniforms = {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uDivine: { value: divineVal },
        uShiny: { value: shinyVal },
        uColorA: { value: colGold.clone() },
        uColorB: { value: colAccent.clone() },
      };
      const poolMat = new THREE.ShaderMaterial({
        vertexShader: BOSS_POOL_VERT,
        fragmentShader: BOSS_POOL_FRAG,
        uniforms: poolUniforms,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const poolSize = isGrand
        ? Math.max(2.6, pedR * 3.7)
        : (isBoss ? Math.max(isShiny ? 2.4 : 2.1, pedR * (isShiny ? 3.45 : 3.15)) : Math.max(1.9, pedR * 2.80));
      const poolMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(poolSize, poolSize)), poolMat);
      poolMesh.rotation.x = -Math.PI / 2;
      poolMesh.renderOrder = 3;

      // 2) 宝可梦背后体积柔光光晕（普通闪光保留清晰的柔和炫彩背光，5★强敌闪光明显增强，神兽保持宏大）
      const isHoOh = pokemon?.id === 250;
      const backUniforms = {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uBurst: { value: 0 },
        uDivine: { value: divineVal },
        uShiny: { value: shinyVal },
        uCenterSoft: { value: isHoOh ? 1.0 : 0.0 },
        uColorA: { value: colGold.clone() },
        uColorB: { value: colAccent.clone() },
      };
      const backMat = new THREE.ShaderMaterial({
        vertexShader: BOSS_BACKGLOW_VERT,
        fragmentShader: BOSS_BACKGLOW_FRAG,
        uniforms: backUniforms,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      });
      const backSize = isGrand
        ? Math.max(2.75, Math.max(W, H) * (isHoOh ? 3.25 : 2.95))
        : (isBoss ? Math.max(isShiny ? 2.45 : 2.0, Math.max(W, H) * (isShiny ? 2.75 : 2.35)) : Math.max(1.95, Math.max(W, H) * 2.25));
      const backMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(backSize, backSize)), backMat);
      backMesh.position.set(0, Math.max(0.45, H * 0.52), -Math.max(0.18, pedR * 0.25));
      backMesh.renderOrder = 2;

      // 3) 细腻 GPU 星尘粒子系统（神兽 420 / 5★强敌闪光 280 / 5★普通强敌 180 / 普通闪光 135）
      const pCount = isGrand
        ? (this.isMobile ? 160 : 420)
        : (isBoss
          ? (isShiny ? (this.isMobile ? 112 : 280) : (this.isMobile ? 84 : 180))
          : (this.isMobile ? 56 : 135));
      const pPos = new Float32Array(pCount * 3);
      const pSeed = new Float32Array(pCount * 4);
      const pKind = new Float32Array(pCount);
      let sRng = side === 'left' ? 13371 : 98213;
      const nextR = () => { sRng = (Math.imul(sRng, 1664525) + 1013904223) >>> 0; return sRng / 4294967296; };
      const spiralEnd = Math.floor(pCount * 0.42);
      const orbitEnd = Math.floor(pCount * 0.66);
      const snowEnd = Math.floor(pCount * 0.80);
      for (let i = 0; i < pCount; i++) {
        pSeed[i * 4 + 0] = nextR();
        pSeed[i * 4 + 1] = nextR() * Math.PI * 2;
        pSeed[i * 4 + 2] = nextR();
        pSeed[i * 4 + 3] = nextR();
        // 普通 1~4★ 闪光仅保留轻柔微升与缓环绕星尘，不做爆发/天降雪尘
        pKind[i] = !isBoss
          ? (i < Math.floor(pCount * 0.62) ? 0 : 1)
          : (i < spiralEnd ? 0 : (i < orbitEnd ? 1 : (i < snowEnd ? 2 : 3)));
      }
      const pGeo = track(new THREE.BufferGeometry());
      pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
      pGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeed, 4));
      pGeo.setAttribute('aKind', new THREE.BufferAttribute(pKind, 1));
      const pUniforms = {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uDivine: { value: divineVal },
        uShiny: { value: shinyVal },
        uBurstT: { value: -1 },
        uScanK: { value: 0 },
        uRadius: { value: Math.max(0.68, pedR * (isGrand ? 1.15 : 1.02)) },
        uHeight: { value: Math.max(1.22, H * (isGrand ? 1.24 : 1.16)) },
        uPixelRatio: { value: this.pixelRatio },
        uColorA: { value: colGold.clone() },
        uColorB: { value: colAccent.clone() },
      };
      const pMat = new THREE.ShaderMaterial({
        vertexShader: BOSS_PARTICLES_VERT,
        fragmentShader: BOSS_PARTICLES_FRAG,
        uniforms: pUniforms,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const points = new THREE.Points(pGeo, pMat);
      points.frustumCulled = false;
      points.renderOrder = 18;

      fxGroup.add(poolMesh, backMesh, points);
      group.add(fxGroup);
      bossFx = {
        group: fxGroup,
        poolMesh, backMesh, points,
        poolMat, backMat, pMat,
        poolUniforms, backUniforms, pUniforms,
        burstAge: -1,
        backLocalY: Math.max(0.45, H * 0.52),
      };
    }

    // 手牌扇面
    const fanGroup = new THREE.Group();
    group.add(fanGroup);

    // 入场光柱（只在入场期间存在，成形后淡出并移除）
    const holoBeamMat = fxMaterial('scan', {
      color: isBoss ? bossColor.clone().lerp(new THREE.Color('#fff5cc'), 0.55) : 0xbff4ff,
      transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const holoBeam = new THREE.Mesh(this.planeGeo, holoBeamMat);
    holoBeam.renderOrder = 3899;
    holoBeam.visible = false;
    this.scene.add(holoBeam);

    const seat = {
      side, group, actor, inner, fanGroup, root, mixer, clip, baseAction, idleActions,
      activeIdle: null, // { act, t, dur, fade }
      nextIdleAt: (this.time || 0) + (side === 'left' ? 5.5 : 9.2) + Math.random() * 4.5,
      quirkT: -1, quirkDur: 1.5, quirkKind: pokemon.id === 129 ? 'hop' : (flyClip ? 'soar' : 'breath'),
      skillT: -1,
      isFly: !!flyClip, pokemon, tier,
      isShiny, isDivine, isGrand, isBoss, bossColor, bossFx, bossSparkAt: 0,
      introDur: globalThis.__PK_MOBILE_LANDSCAPE ? (isGrand ? .62 : .48) : isGrand ? 1.95 : (isBoss ? 1.7 : INTRO_DUR),
      introScan: globalThis.__PK_MOBILE_LANDSCAPE ? (isGrand ? .30 : .22) : isGrand ? 1.15 : (isBoss ? 1.02 : INTRO_SCAN),
      intro: 0,
      holo: {
        uniforms: holoUniforms, beam: holoBeam, beamMat: holoBeamMat, late: holoLate,
        started: false, flashed: false, sparkAt: 0, seed: side === 'left' ? 4099 : 7919,
      },
      tierLabel: cfg.label, tierAddr: TIER_ADDR[tier], H, W, pedR, D, D0: D, seatY, supportY,
      depthZ: rawSize.z * scale,
      modelY, liftY, dA: tweak.dA || 0, anchorBody: useBody, tweak, pedZ,
      // 身体中部的座位本地坐标（面积加权中位数，不被尾巴 / 翅膀带偏）：界面把卡牌 / 特效送到宝可梦身上时用
      bodyLocal: sampled.body
        ? new THREE.Vector3((sampled.body.x - anchorX) * scale, modelY + H * 0.5, (sampled.body.z - anchorZ) * scale)
        : new THREE.Vector3(0, modelY + H * 0.5, 0),
      fanLocal: new THREE.Vector3(0, fanWorldYraw, fanZraw),
      fanK: kFan, fanYaw: 0, fanFrontZ: frontZ, fanLiftY: fanWorldYraw,
      fanZraw, fanWorldYraw, fanReach: D - fanZraw,
      fanCount: 17, phase: side === 'left' ? 0.3 : 2.1,
      active: 0, playT: -1, animLock: false, captured: false, capturedDone: false,
      ownGeos, auraMats: bossFx ? [auraMat, bossFx.poolMat, bossFx.backMat, bossFx.pMat] : [auraMat], capturedBall: null,
      modelMats: [...seenMats],
      samplePts,
      hitLocal: new THREE.Vector3(0, modelY + H * 0.5, 0),
      animTokens: {},
    };

    if (pokemon.id === 644) seat.footSamples = collectFootVertices(root);
    this.seats[side] = seat;
    this.scene.add(group);
    this.rebuildFan(seat, seat.fanCount);
    // 两位对手的扇面统一成镜像对称（另一位还没加载完时先按自己的自然锚点摆）
    this.syncSeats();
    return seat;
  }

  // 两位对手的手牌扇面统一成左右镜像：同一高度、同一前伸量、同一牌面尺寸。
  // 座位本身不动（各自的体型决定它离桌沿多远），只把扇面挪到「两位对手共用的一条镜像线」上，
  // 所以画面上两把扇面一样大、一样高、左右对称，对手出牌区也因此拿到同一个前后位置。
  syncSeats() {
    const list = ['left', 'right'].map((k) => this.seats[k]).filter(Boolean);
    if (!list.length) return;
    // 前伸量 reach = 座位到桌心的距离 - 扇面到座位的前伸：两位取同一个值，扇面才在画面上镜像
    // （用基准距离 D0 算：座位为了避让扇面而后退时，不会反过来又把 reach 改掉）
    const bounds = list.map((s) => {
      const zMin = Math.min(2.02, Math.max(0.80, s.fanFrontZ + 0.18));   // 再往后就会插进模型
      const zMax = Math.max(s.fanZraw, zMin) + 0.90;                    // 再往前就离身体太远
      return { lo: s.D0 - zMax, hi: s.D0 - zMin };
    });
    const lo = Math.max(...bounds.map((b) => b.lo));
    const hi = Math.min(...bounds.map((b) => b.hi));
    const want = list.reduce((acc, s) => acc + s.fanReach, 0) / list.length;
    const reach = list.length > 1 && lo <= hi ? clamp(want, lo, hi) : Math.min(...bounds.map((b) => b.hi));
    const fanWorldY = Math.max(...list.map((s) => s.fanWorldYraw));
    for (const s of list) {
      s.fanK = FAN_K;
      s.fanReach = reach;
      // 身体往前伸得太远（翅膀 / 尾巴朝前）的模型：扇面前伸量被 2.02 的上限卡住，模型会越过扇面挡住手牌。
      // 扇面的世界位置由 reach 定死（两位镜像），所以这里把座位沿射线往后退，扇面不动。
      if (s.tweak.clearFan) s.D = Math.max(s.D0, reach + s.fanFrontZ + 0.18);
      // 座位组只在水平面内摆放（y = 0），所以扇面局部 y 就是世界高度
      s.fanLocal.set(0, fanWorldY, s.D - reach);
      s.fanLiftY = fanWorldY;
    }
    this.layoutSeats();
    for (const s of list) this.rebuildFan(s, s.fanCount);
    this._updateFocusRange();
  }

  _buildPedestal(pedR, seatY, track, tier) {
    const g = new THREE.Group();
    g.name = 'pedestal';
    const tall = seatY > 0.22;
    if (tall) {
      // 落地的底座
      const plinthH = 0.075;
      const plinth = new THREE.Mesh(track(new THREE.CylinderGeometry(pedR * 1.2, pedR * 1.24, plinthH, 56)), this.matDark);
      plinth.position.y = plinthH / 2;
      plinth.castShadow = true; plinth.receiveShadow = true;
      g.add(plinth);
      const plinthRing = new THREE.Mesh(track(new THREE.TorusGeometry(pedR * 1.19, 0.026, 8, 72)), this.matGold);
      plinthRing.rotation.x = Math.PI / 2;
      plinthRing.position.y = plinthH + 0.002;
      g.add(plinthRing);
      // 柱身
      const bodyH = Math.max(0.08, seatY - plinthH - 0.055);
      const body = new THREE.Mesh(track(new THREE.CylinderGeometry(pedR * 0.98, pedR * 1.13, bodyH, 56)), this.matLacquer);
      body.position.y = plinthH + bodyH / 2;
      body.castShadow = true; body.receiveShadow = true;
      g.add(body);
      // 柱身中段金箍
      const band = new THREE.Mesh(track(new THREE.TorusGeometry(pedR * 1.055, 0.022, 8, 64)), this.matGoldDim);
      band.rotation.x = Math.PI / 2;
      band.position.y = plinthH + bodyH * 0.52;
      g.add(band);
      // 坐垫顶盖（顶面恰好 y = seatY）
      const capH = 0.055;
      const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(pedR * 1.03, pedR * 1.04, capH, 56)), this.matGoldDim);
      cap.position.y = seatY - capH / 2;
      cap.castShadow = true; cap.receiveShadow = true;
      g.add(cap);
      const capRing = new THREE.Mesh(track(new THREE.TorusGeometry(pedR * 1.025, 0.022, 8, 72)), this.matGold);
      capRing.rotation.x = Math.PI / 2;
      capRing.position.y = seatY - 0.005;
      g.add(capRing);
    } else {
      // 大体型：贴地的大圆台
      const plinthH = Math.max(0.085, seatY - 0.02);
      const dais = new THREE.Mesh(track(new THREE.CylinderGeometry(pedR * 1.02, pedR * 1.08, plinthH, 72)), this.matLacquer);
      dais.position.y = plinthH / 2;
      dais.castShadow = true; dais.receiveShadow = true;
      g.add(dais);
      const ringBottom = new THREE.Mesh(track(new THREE.TorusGeometry(pedR * 1.085, 0.026, 8, 88)), this.matGoldDim);
      ringBottom.rotation.x = Math.PI / 2;
      ringBottom.position.y = 0.032;
      g.add(ringBottom);
      const ringTop = new THREE.Mesh(track(new THREE.TorusGeometry(pedR * 1.022, 0.028, 8, 88)), this.matGold);
      ringTop.rotation.x = Math.PI / 2;
      ringTop.position.y = plinthH - 0.006;
      g.add(ringTop);
    }
    // 顶面纹样圆盘（略高于顶盖，模型脚底放在其上方 3mm 处，不会陷入）
    const disc = new THREE.Mesh(track(new THREE.CircleGeometry(pedR * 0.99, 64)), this.matPedTop);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = seatY + 0.0015;
    disc.receiveShadow = true;
    g.add(disc);
    return g;
  }

  disposeSeat(seat) {
    if (!seat) return;
    this.scene.remove(seat.group);
    // 模型自身的网格和材质
    if (seat.root) this.releasePrepared(seat);
    for (const g of seat.ownGeos) g.dispose?.();
    for (const m of seat.auraMats) m.dispose?.();
    if (seat.holo?.beam) {
      this.scene.remove(seat.holo.beam);
      seat.holo.beamMat.dispose();
      seat.holo.beam = null;
      seat.holo.beamMat = null;
    }
    if (seat.capturedBall) {
      this.scene.remove(seat.capturedBall);
      disposeObject(seat.capturedBall);
    }
    // 收复演出进行到一半就被换掉（比如重新开局）：把还在飞的精灵球 / 暗影衬底一起收掉
    if (seat.captureBall) {
      this.scene.remove(seat.captureBall);
      disposeObject(seat.captureBall);
      seat.captureBall = null;
    }
    if (seat.captureShade) {
      this.scene.remove(seat.captureShade);
      seat.captureShade.material?.dispose?.();
      seat.captureShade = null;
    }
    // 清掉该座位相关的补间
    this.tweens = this.tweens.filter((t) => !t.removeOnSeat || !t.removeOnSeat.includes(seat.side));
  }

  rebuildFan(seat, count) {
    const fg = seat.fanGroup;
    if (!fg) return;
    if (globalThis.__PK_MOBILE_LANDSCAPE && fg.children.length === FAN_SLOTS && count >= FAN_SLOTS) {
      seat.fanCount = count;
      return;
    }
    while (fg.children.length) fg.remove(fg.children[0]);
    seat.fanCount = Math.max(0, count);
    if (!this.backMaterial) return;
    const n = seat.fanCount;
    if (n <= 0) return;
    // 最多展示 7 张叠成紧凑小扇面：每张露出约半张，弧形平缓、尺寸随体型小幅变化；
    // 精确剩余张数由界面上的「剩余 N 张」和扇面旁的徽标显示。
    const vn = Math.min(n, FAN_SLOTS);
    const kFan = FAN_K;
    const cardW = 0.215 * kFan;
    const cardH = cardW / CARD_ASPECT;
    const Rfan = 0.80 * kFan;
    // 相邻两张牌的夹角固定（按满扇面算）：张数少时每张牌露出的宽度和满扇面一样，
    // 不会「牌少就整张露出来、显得比另一边大一圈」
    const stepA = (2 * FAN_ARC) / (FAN_SLOTS - 1);
    for (let i = 0; i < vn; i++) {
      const a = (i - (vn - 1) / 2) * stepA;
      const mesh = new THREE.Mesh(this.planeGeo, this.fanMaterial || this.backMaterial);
      mesh.position.set(Rfan * Math.sin(a), -Rfan * (1 - Math.cos(a)), (i - (vn - 1) / 2) * 0.0026);
      mesh.rotation.z = -a;
      mesh.scale.set(cardW, cardH, 1);
      mesh.renderOrder = 520 + i;
      fg.add(mesh);
    }
  }
  setFanCount(side, count) {
    const seat = this.seats[side];
    if (!seat) return;
    this.rebuildFan(seat, count);
  }

  // 牌局结束亮底牌时把 3D 扇面收起来（界面上的牌面顶替它的位置）；传 false 恢复
  setFanRevealed(side, on) {
    const seat = this.seats[side];
    if (!seat) return;
    seat.fanRevealed = !!on;
    if (seat.fanGroup) seat.fanGroup.visible = !on && seat.fanCount > 0 && !seat.captured;
  }

  setActiveSeat(side) {
    if (side && this.activeSide !== side) sfx('turn',side==='left' ? .9 : 1.07,seatPan(side));
    this.activeSide = side || null;
  }

  playSeatAction(side) {
    const seat = this.seats[side];
    if (!seat || seat.captured) return;
    seat.playT = 0;
    sfx('move',seat.tier==='L' ? .84 : 1.1,seatPan(side));
  }

  // ------------------------------------------------------------------ 卡牌（平面贴图，无游戏视差）
  setCardTextures(faceMap, back) {
    this.faceTextures = faceMap;
    this.faceMaterials = new Map();
    this.backTexture = back;
    // 景深按深度缓冲判断远近：卡牌必须写深度（透明像素已被 alphaTest 丢弃），
    // 否则卡牌像素会被当成它背后的远景一起虚化，扇面 / 桌面牌会出现重影
    this.backMaterial = new THREE.MeshBasicMaterial({
      map: back.texture, transparent: true, depthWrite: true, side: THREE.DoubleSide, alphaTest: 0.01,
    });
    // 对手手牌扇面稍微提亮（HDR 颜色 > 1），暗色卡背在夜景里也清晰可辨
    this.fanMaterial = new THREE.MeshBasicMaterial({
      map: back.texture, transparent: true, depthWrite: true, side: THREE.DoubleSide, alphaTest: 0.01,
    });
    this.fanMaterial.color.setRGB(1.1, 1.07, 1.09);
    for (const [key, entry] of faceMap) {
      // 桌面出牌用原色渲染，靠后期阈值（0.94）保证白底卡面不泛白、保持和手牌一致的清晰度
      this.faceMaterials.set(key, new THREE.MeshBasicMaterial({
        map: entry.texture, transparent: true, depthWrite: true, side: THREE.DoubleSide, alphaTest: 0.01,
        color: new THREE.Color(1.03, 1.01, 0.99),
      }));
    }
    // 如果对手模型已经先加载完成，用它刷新卡背扇面
    for (const side of ['left', 'right']) {
      const seat = this.seats[side];
      if (seat && !seat.captured) this.rebuildFan(seat, seat.fanCount);
    }
  }

  _cardMaterial(faceKey) {
    return this.faceMaterials.get(faceKey) || this.backMaterial;
  }

  // 对手手牌扇面在屏幕上的包围盒（出牌区要避开它，不能把牌压在扇面 / 剩余张数上）
  // rest = true：按扇面的静止姿态量（不含每帧呼吸晃动 / 出牌前推 / 入场缩放），
  // 出牌区布局用它，两位对手拿到的障碍完全一致，布局结果可复现
  // force = true：扇面被收起（亮底牌）时也照常返回，界面拿它当牌面的落点
  fanScreenRect(side, rest = false, force = false) {
    const seat = this.seats[side];
    if (!seat || seat.captured || seat.fanCount <= 0 || (!force && !seat.fanGroup.visible)) return null;
    const cam = this.camera;
    if (!cam) return null;
    cam.updateMatrixWorld(true);
    let restM = null;
    const m4 = new THREE.Matrix4();
    if (rest) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.22, seat.fanYaw || 0, 0));
      restM = new THREE.Matrix4().compose(seat.fanLocal, q, new THREE.Vector3(1, 1, 1));
      seat.group.updateWorldMatrix(true, false);
      restM.premultiply(seat.group.matrixWorld);
    } else {
      seat.fanGroup.updateWorldMatrix(true, true);
    }
    const p = new THREE.Vector3();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of seat.fanGroup.children) {
      if (m.isInstancedMesh) continue;
      if (!m.isMesh) continue;
      if (rest) { m.updateMatrix(); m4.multiplyMatrices(restM, m.matrix); }
      for (const [lx, ly] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        p.set(lx, ly, 0).applyMatrix4(rest ? m4 : m.matrixWorld).project(cam);
        const sx = (p.x * 0.5 + 0.5) * this.width;
        const sy = (-p.y * 0.5 + 0.5) * this.height;
        if (sx < x0) x0 = sx;
        if (sx > x1) x1 = sx;
        if (sy < y0) y0 = sy;
        if (sy > y1) y1 = sy;
      }
    }
    if (!Number.isFinite(x0)) return null;
    return { x0, y0, x1, y1 };
  }

  // 扇面中心（落点）的屏幕 x：出牌区要落在它的正下方。拿不到扇面时返回 null。
  fanScreenX(zone) {
    const seat = this.seats[zone];
    const cam = this.camera;
    if (!seat || !cam || seat.captured) return null;
    const W = this.width || 1;
    seat.group.updateWorldMatrix(true, false);
    const p = seat.fanLocal.clone().applyMatrix4(seat.group.matrixWorld).project(cam);
    const sx = (p.x * 0.5 + 0.5) * W;
    return Number.isFinite(sx) ? sx : null;
  }

  // 对手出牌区的横向中心：让深度 z 处的桌面牌在屏幕上和手牌扇面同一条竖线（牌落在扇面正下方）。
  // 屏幕 x 对世界 |x| 单调（越靠外越远离中线），直接二分反解；拿不到扇面时退回默认中心。
  // y 传牌面中心的高度（不同牌面尺寸高度不一样，用同一个高度反解出来的 x 会偏几个像素）。
  zoneCenterX(zone, z, fallback, y = TABLE_Y + 0.3) {
    const cam = this.camera;
    const sx = this.fanScreenX(zone);
    if (!cam || sx === null) return fallback;
    const sign = zone === 'left' ? -1 : 1;
    const W = this.width || 1;
    const q = new THREE.Vector3();
    // 统一成「比目标更靠外」再二分：右家 px > sx 才算靠外，左家相反（px < sx 才算靠外）。
    // 直接拿 px 和 sx 比的话，左家会把区间一路推到上限、永远落到兜底值（左侧出牌区就不在扇面正下方了）。
    let lo = 0, hi = 3.4;
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      q.set(sign * mid, y, z).project(cam);
      const px = (q.x * 0.5 + 0.5) * W;
      if (sign * (px - sx) > 0) hi = mid; else lo = mid;
    }
    const x = (lo + hi) / 2;
    return x > 0.2 && x < 2.4 ? sign * x : fallback;
  }

  zoneLayout(zone, n) {
    // 三个出牌区整体向镜头方向前移（z 增大 = 更靠近玩家）
    const centers = {
      human: [0, 0.92],
      right: [1.03, -0.52],
      left: [-1.03, -0.52],
    };
    const czFront0 = (centers[zone] || centers.human)[1];
    // 对手出牌区的横向中心跟着手牌扇面走（屏幕 x 对齐）；人类出牌区固定在正中
    const centerX = (z, zoneArg, y) => (zoneArg === 'human' ? 0 : this.zoneCenterX(zoneArg, z, (centers[zoneArg] || centers.human)[0], y));
    // 5 张以内单排；6~10 张两排；更多自动三排（后排先画，前排压在上层）
    const rows = n <= 5 ? 1 : n <= 10 ? 2 : 3;
    const perRow = Math.ceil(n / rows);
    const cap = zone === 'human' ? 0.44 : 0.50;
    const baseW = Math.min(cap, 1.68 / (1 + 0.66 * Math.max(0, perRow - 1)));
    // 各排平铺在桌面上（不做抬高）：前排离镜头最近，后排逐排向桌心退开。
    // 前后排的间距按牌面纵深的倍数算：倍数太大后排会被甩到很远（看起来又小又歪、和前排脱节），
    // 1.5 倍时后排露出约四成牌面，和前排连成一组
    const gapK = rows === 3 ? 1.2 : 1.5;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(CARD_TILT_X, 0, 0));
    const vExt = Math.abs(Math.cos(CARD_TILT_X));
    const dExt = Math.abs(Math.sin(CARD_TILT_X));

    const build = (cardW, zFront, zoneArg = zone) => {
      const cardH = cardW / CARD_ASPECT;
      const step = cardW * 0.66;
      const rowGap = rows > 1 ? cardH * dExt * gapK : 0;
      const y = TABLE_Y + 0.015 + (cardH / 2) * vExt;
      const cx = centerX(zFront, zoneArg, y);
      const out = [];
      let k = 0;
      for (let r = 0; r < rows; r++) {
        const count = r === rows - 1 ? n - k : perRow;
        const rowZ = zFront - (rows - 1 - r) * rowGap;
        for (let i = 0; i < count; i++, k++) {
          // 轻微的叠放高度差：右侧的牌压在左侧牌上方
          out.push({ x: cx + (i - (count - 1) / 2) * step, y: y + i * 0.001, z: rowZ + i * 0.002, w: cardW });
        }
      }
      return out;
    };

    // 屏幕避让：上方不能压到对手扇面 / 剩余张数徽标 / 底牌，下方不能压到手牌 / 提示条，
    // 两侧不能压到对手信息面板。放不下时先沿桌面前后平移（整体往镜头方向挪），再整体缩小牌面。
    let cardW = baseW;
    let zFront = czFront0;
    let items = build(cardW, zFront);
    const cam = this.camera;
    const lim = cam && this.zoneLimitProvider ? this.zoneLimitProvider(zone) : null;
    if (cam && lim) {
      const W = this.width || 1, H = this.height || 1;
      const p = new THREE.Vector3();
      const boxOf = (list) => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const it of list) {
          const hw = it.w / 2, hh = it.w / CARD_ASPECT / 2;
          for (const [lx, ly] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) {
            p.set(lx, ly, 0).applyQuaternion(q);
            p.x += it.x; p.y += it.y; p.z += it.z;
            p.project(cam);
            const sx = (p.x * 0.5 + 0.5) * W, sy = (-p.y * 0.5 + 0.5) * H;
            if (sx < x0) x0 = sx;
            if (sx > x1) x1 = sx;
            if (sy < y0) y0 = sy;
            if (sy > y1) y1 = sy;
          }
        }
        return { x0, y0, x1, y1 };
      };
      const PAD = 10;
      const above = lim.above || [], below = lim.below || [], sides = lim.sides || [];
      // 左右两家共用同一套判定：对面那家在同一 z、同一牌面尺寸下的盒子也一起算进来，
      // 两边算出来的前后位置和缩放档位才完全一致（否则窄窗口下两家净空差几个像素就会落到不同档位，看着大小不一样）
      const other = zone === 'left' ? 'right' : zone === 'right' ? 'left' : null;
      const otherSeat = other ? this.seats[other] : null;
      const pair = !!(otherSeat && !otherSeat.captured && this.zoneLimitProvider);
      const otherLim = pair ? this.zoneLimitProvider(other) : null;
      const otherAbove = (otherLim && otherLim.above) || [];
      const otherBelow = (otherLim && otherLim.below) || [];
      const otherSides = (otherLim && otherLim.sides) || [];
      const needUp = (b, list) => {
        let need = 0;
        for (const o of list) {
          if (o.x1 <= b.x0 || o.x0 >= b.x1) continue;
          const d = (o.y1 + PAD) - b.y0;
          if (d > need) need = d;
        }
        return need;
      };
      const needDown = (b, list) => {
        let need = 0;
        for (const o of list) {
          if (o.x1 <= b.x0 || o.x0 >= b.x1) continue;
          const d = (b.y1 + PAD) - o.y0;
          if (d > need) need = d;
        }
        return need;
      };
      // 侧向面板在屏幕边缘，蹭到几个像素看不出来；只有重叠超过 SIDE_TOL 才算真的压住
      const SIDE_TOL = 8;
      const hitSide = (b, list) => list.some((o) => (o.x1 - b.x0) > SIDE_TOL && (b.x1 - o.x0) > SIDE_TOL && (o.y1 - b.y0) > SIDE_TOL && (b.y1 - o.y0) > SIDE_TOL);
      // 沿桌面前后平移时牌在屏幕上的位置单调变化（越靠镜头越靠下）：上方越安全、下方越危险。
      // 所以直接二分出可行区间 [zA, zB]：zA = 让开上方障碍的最靠后位置，zB = 不压下方障碍的最靠前位置。
      // 默认位置落在区间内就完全不动（保持旧版平铺观感），被扇面压住才前移到刚好让开为止；
      // 区间为空（前后都放不下）就整体缩小牌面再试。
      // 对手出牌区的前移上限 = 默认位置 + 0.5：再往前就压到人类出牌区的地盘上了（人类区最靠后的一排也在 z≈0 之后），
      // 所以窄窗口下被信息面板挡住时是缩小牌面，而不是一路前移到人类出牌区里。
      const ZMIN = -2.0, ZMAX = 1.25;
      const zHi = zone === 'human' ? ZMAX : Math.min(ZMAX, czFront0 + 0.5);
      const at = (z) => {
        const list = build(cardW, z);
        const b = boxOf(list);
        let up = needUp(b, above), down = needDown(b, below), side = hitSide(b, sides);
        if (pair) {
          const ob = boxOf(build(cardW, z, other));
          up = Math.max(up, needUp(ob, otherAbove));
          down = Math.max(down, needDown(ob, otherBelow));
          side = side || hitSide(ob, otherSides);
        }
        return { list, up, down, side };
      };
      // 在 [lo, hi] 上找 pred 由假变真的最小点（pred(hi) 为真才有解）
      const bisect = (lo, hi, pred) => {
        if (!pred(hi)) return null;
        if (pred(lo)) return lo;
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          if (pred(mid)) hi = mid; else lo = mid;
        }
        return hi;
      };
      let placed = false;
      for (let shrink = 0; shrink < 9 && !placed; shrink++) {
        cardW = Math.max(0.2, baseW * Math.pow(0.92, shrink));
        const zA = bisect(ZMIN, zHi, (z) => at(z).up <= 0.5);
        const zOver = bisect(ZMIN, zHi, (z) => at(z).down > 0.5);
        const zB = zOver === null ? zHi : zOver;
        if (zA === null || zA > zB) continue;
        const z0 = clamp(czFront0, zA, zB);
        for (const z of [z0, zA, zB]) {
          const e = at(z);
          if (e.side || e.up > 1 || e.down > 1) continue;
          items = e.list;
          zFront = z;
          placed = true;
          break;
        }
      }
      if (!placed) {
        cardW = Math.max(0.2, baseW * Math.pow(0.92, 8));
        zFront = czFront0;
        items = build(cardW, zFront);
      }
    }

    return items.map((it) => ({ pos: new THREE.Vector3(it.x, it.y, it.z), quat: q.clone(), w: cardW }));
  }

  // 出牌区底垫：暗色玻璃 + 暖橙→电光蓝细边 + 四角角标 + 柔光，让桌面出牌在当前区域里一眼可见
  spawnZoneDeco(player, padX, padZ, padW, padD) {
    this.ensurePlayedGroup();
    const g = new THREE.Group();
    g.name = `zone-deco-${player}`;
    const padMat = new THREE.MeshBasicMaterial({
      map: this.zonePadTex, transparent: true, opacity: 0, depthWrite: false,
    });
    const pad = new THREE.Mesh(this.planeGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(padX, TABLE_Y + 0.011, padZ);
    pad.scale.set(padW, padD, 1);
    pad.renderOrder = 620;
    g.add(pad);
    this.playedGroup.add(g);
    this.zoneDecos[player] = g;
    this.addTween({
      dur: 0.38, easeFn: ease.outCubic, removeOnSeat: player === 0 ? null : [player === 1 ? 'right' : 'left'],
      update: (k) => {
        padMat.opacity = 0.96 * k;
      },
      complete: () => { padMat.opacity = 0.96; },
    });
  }

  fanWorld(side) {
    const seat = this.seats[side];
    if (!seat) return new THREE.Vector3(0, 1.8, -2.2);
    seat.fanGroup.updateWorldMatrix(true, false);
    _v.set(0, 0.1, 0.06);
    return seat.fanGroup.localToWorld(_v.clone());
  }

  // 大小王反光叠层：没有滚动条纹，只有一条很柔和的斜向反光带 + 左上受光 + 边缘辉光（小王银白、大王金色）
  _jokerOverlayMaterial(rank) {
    const key = rank >= 17 ? 'big' : 'small';
    this.jokerMats = this.jokerMats || {};
    if (this.jokerMats[key]) return this.jokerMats[key];
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(key === 'big' ? 0xffbe52 : 0xcfe2ff) },
        uColor2: { value: new THREE.Color(key === 'big' ? 0xfff0c4 : 0xffffff) },
      },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main(){
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime;
        uniform vec3 uColor;
        uniform vec3 uColor2;
        varying vec2 vUv;
        void main(){
          vec2 uv = vUv;
          // 斜向反光带：沿左上→右下缓缓来回摆动（正弦只有一个波峰，不存在滚动条纹）
          float diag = uv.x * 0.74 + uv.y * 0.67;
          float pos = 0.70 + 0.34 * sin(uTime * 0.46);
          float d = (diag - pos) / 0.17;
          float band = exp(-d * d);
          float core = exp(-pow((diag - pos) / 0.045, 2.0));
          // 左上角受光
          vec2 hv = uv - vec2(0.16, 0.86);
          float hl = exp(-dot(hv, hv) * 9.0);
          // 牌缘一圈细反光
          vec2 e = smoothstep(vec2(0.0), vec2(0.06), uv) * (1.0 - smoothstep(vec2(0.94), vec2(1.0), uv));
          float rim = e.x * e.y * (0.18 + 0.12 * hl);
          vec3 col = uColor * (band * 0.58 + rim * 1.05) + uColor2 * (core * 0.45 + hl * 0.26 + rim * 0.42);
          float a = clamp(band * 0.42 + core * 0.26 + hl * 0.14 + rim * 0.46, 0.0, 0.72);
          gl_FragColor = vec4(col * 1.15, a);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.jokerMats[key] = mat;
    return mat;
  }

  showPlayedCards(player, side, cards) {
    this.clearZone(player);
    if (!cards || !cards.length) return;
    const zone = player === 0 ? 'human' : side;
    const layout = this.zoneLayout(zone, cards.length);
    // 计算底垫范围：以牌的落点 + 牌面纵深为准
    const xs = layout.map((l) => l.pos.x);
    const zs = layout.map((l) => l.pos.z);
    const endW0 = layout[0].w;
    const endH0 = endW0 / CARD_ASPECT;
    const dExt = Math.abs(Math.sin(CARD_TILT_X));
    const padW = (Math.max(...xs) - Math.min(...xs)) + endW0 * 1.42;
    const padD = (Math.max(...zs) - Math.min(...zs)) + endH0 * dExt + 0.26;
    const padX = (Math.max(...xs) + Math.min(...xs)) / 2;
    const padZ = (Math.max(...zs) + Math.min(...zs)) / 2;
    if (globalThis.__PK_IOS) this.ensurePlayedGroup();
    else this.spawnZoneDeco(player, padX, padZ, padW, padD);
    const seat = player === 0 ? null : this.seats[side];
    const origin = player === 0
      ? this.camera.localToWorld(new THREE.Vector3(-0.04, -0.72, -1.42))
      : this.fanWorld(side).clone();
    const qStart = player === 0
      ? this.camera.quaternion.clone()
      : new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.24, seat ? seat.group.rotation.y * 0.55 : 0, 0));

    const meshes = [];
    cards.forEach((card, i) => {
      // 人类出牌区的牌要能整体淡成半透明（轮到你时给「提示条 + 按钮」让位），所以用独立材质
      const baseMat = this._cardMaterial(card.faceKey);
      const mat = player === 0 ? baseMat.clone() : baseMat;
      if (player === 0) mat.userData.zoneGhost = true;
      const mesh = new THREE.Mesh(this.planeGeo, mat);
      // 人类出牌区离镜头最近、渲染在最上层；对手区其次
      const zoneOrder = zone === 'human' ? 100 : zone === 'right' ? 50 : 0;
      mesh.renderOrder = 700 + zoneOrder + i;
      if (card.rank >= 16) {
        // 大小王：卡面正前方叠一层反光（小王银白 / 大王金色，无滚动条纹）
        const overlay = new THREE.Mesh(this.planeGeo, this._jokerOverlayMaterial(card.rank));
        overlay.scale.set(0.965, 0.965, 1);
        overlay.position.z = 0.012;
        overlay.renderOrder = mesh.renderOrder + 1;
        // 反光层是共享着色器材质（uTime 每帧统一推进），淡出时直接隐藏
        if (player === 0) overlay.userData.zoneGhostOverlay = true;
        mesh.add(overlay);
      }
      this.playedGroup.add(mesh);
      const end = layout[i];
      if (globalThis.__PK_IOS) Object.assign(mesh.userData, {zone,landing:end});
      const startW = 0.3;
      const endW = end.w;
      mesh.position.copy(origin);
      mesh.quaternion.copy(qStart);
      mesh.scale.set(startW, startW / CARD_ASPECT, 1);
      const ctrl = origin.clone().lerp(end.pos, 0.5);
      ctrl.y += 0.9;
      ctrl.x += (i - (cards.length - 1) / 2) * 0.035;
      ctrl.z += 0.12;
      const ios = globalThis.__PK_IOS;
      const delay = i * (ios ? Math.min(.024,.12/Math.max(1,cards.length-1)) : .045);
      const dur = ios ? .39 : .62;
      let launched = false;
      const p0 = origin.clone();
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const pose = k => {
        a.lerpVectors(p0, ctrl, k);
        b.lerpVectors(ctrl, end.pos, k);
        mesh.position.lerpVectors(a, b, k);
        mesh.quaternion.slerpQuaternions(qStart, end.quat, k);
        const w = lerp(startW, endW, k);
        mesh.scale.set(w, w / CARD_ASPECT, 1);
      };
      const composited = ios && this.phoneTable?.fly(this, mesh, card,
        this.faceTextures.get(card.faceKey), pose, dur, delay);
      this.addTween({
        dur, delay, removeOnSeat: side ? [side] : null,
        update: (k) => {
          if (!launched && mesh.parent) {
            launched = true;
            sfx('fly', .88+(i%7)*.055, seatPan(side));
          }
          if (!composited) pose(k);
        },
        complete: () => {
          if (mesh.parent) sfx(i===0 || i===cards.length-1 ? 'land' : 'fan', .92+(i%5)*.049, seatPan(side));
          mesh.position.copy(end.pos);
          mesh.quaternion.copy(end.quat);
          mesh.scale.set(end.w, end.w / CARD_ASPECT, 1);
          this.phoneTable?.land(mesh, card, this.faceTextures.get(card.faceKey));
        },
      });
      meshes.push(mesh);
    });
    this.zones[player] = meshes;
  }

  clearZone(player) {
    const arr = this.zones[player];
    if (arr) {
      for (const mesh of arr) {
        this.phoneTable?.remove(mesh);
        this.playedGroup?.remove(mesh);
        // 人类出牌区用的是独立材质（见 showPlayedCards），随牌一起释放
        mesh.traverse((o) => { if (o.isMesh && o.material?.userData?.zoneGhost) o.material.dispose(); });
      }
    }
    this.zones[player] = [];
    const deco = this.zoneDecos?.[player];
    if (deco) {
      this.playedGroup?.remove(deco);
      deco.traverse((o) => { if (o.isMesh) o.material?.dispose?.(); });
      this.zoneDecos[player] = null;
    }
  }

  // 人类出牌区让位：轮到你时「提示条 + 按钮」所在的 UI 带会压在上一次出的牌上，
  // 把牌面淡成半透明让 UI 站在前面；出牌 / 不出后恢复原样
  setZoneGhost(player, on, dur = 0.26) {
    const meshes = this.zones[player] || [];
    if (!meshes.length) return;
    const mats = [];
    const overlays = [];
    for (const m of meshes) {
      m.traverse((o) => {
        if (!o.isMesh) return;
        if (o.userData.zoneGhostOverlay) overlays.push(o);
        else if (o.material?.userData?.zoneGhost) mats.push(o.material);
      });
    }
    if (!mats.length) return;
    const to = on ? ZONE_GHOST_OPACITY : 1;
    const from = mats[0].opacity;
    for (const o of overlays) o.visible = !on;
    if (Math.abs(from - to) < 0.002) return;
    this.addTween({
      dur,
      easeFn: ease.outCubic,
      update: (k) => {
        const v = lerp(from, to, k);
        for (const mat of mats) mat.opacity = v;
      },
      complete: () => { for (const mat of mats) mat.opacity = to; },
    });
  }

  clearAllZones() {
    this.clearZone(0); this.clearZone(1); this.clearZone(2);
  }

  // ------------------------------------------------------------------ 补间与收复演出
  addTween({ dur = 0.5, delay = 0, update = () => {}, complete = null, removeOnSeat = null, easeFn = null }) {
    return new Promise((resolve) => {
      const tw = { t: -delay, dur: Math.max(0.0001, dur), update, complete, resolve, done: false, removeOnSeat, easeFn };
      this.tweens.push(tw);
    });
  }

  wait(sec) {
    return this.addTween({ dur: sec });
  }

  // 星光爆发。easeFn 可选：默认 outCubic（前半段就基本淡完，适合「啪」一下的短促闪光）；
  // 需要观众看清星芒飞散时传一条更平缓的曲线（例如 ease.linear）
  spawnBurst(pos, color = 0xffe3a3, scale = 1.4, dur = 0.6, stars = 9, easeFn = null) {
    const mat = fxMaterial('spark', {
      color, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos);
    sp.scale.setScalar(0.3);
    sp.renderOrder = 4000;
    this.scene.add(sp);
    const rnd = (() => { let s = 1201; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();
    const bits = [];
    for (let i = 0; i < stars; i++) {
      const m = fxMaterial('spark', {
      color: i % 2 ? 0xffeec4 : 0xffc15e, transparent: true, opacity: 1,
        blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
      });
      const s = new THREE.Sprite(m);
      s.position.copy(pos);
      s.scale.setScalar(0.12 + rnd() * 0.12);
      s.renderOrder = 4001;
      this.scene.add(s);
      const a = rnd() * Math.PI * 2;
      const vel = new THREE.Vector3(Math.cos(a) * (0.8 + rnd()), 0.4 + rnd() * 1.2, Math.sin(a) * (0.8 + rnd()));
      bits.push({ s, vel });
    }
    this.addTween({
      dur,
      easeFn,
      update: (k) => {
        sp.scale.setScalar(lerp(0.3, scale * 2.2, k));
        sp.material.opacity = Math.pow(1 - k, 1.4);
        for (const { s, vel } of bits) {
          s.position.copy(pos).addScaledVector(vel, k);
          s.position.y += Math.sin(k * Math.PI) * 0.25;
          s.material.opacity = Math.pow(1 - k, 1.1);
          s.scale.setScalar((0.14 + 0.2 * (1 - k)));
        }
      },
      complete: () => {
        this.scene.remove(sp, ...bits.map((b) => b.s));
        sp.material.dispose();
        for (const { s } of bits) s.material.dispose();
      },
    });
  }

  // 光点：短促的小星芒（可带初速度 / 上升）
  spawnSpark(pos, { color = 0xffeec4, size = 0.16, dur = 0.5, vel = null, rise = 0 } = {}) {
    const mat = fxMaterial('spark', {
      color, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
    });
    const s = new THREE.Sprite(mat);
    s.position.copy(pos);
    s.scale.setScalar(size);
    s.renderOrder = 4002;
    this.scene.add(s);
    this.addTween({
      dur, easeFn: ease.linear,
      update: (e, k) => {
        s.position.copy(pos);
        if (vel) s.position.addScaledVector(vel, k);
        s.position.y += rise * k;
        s.material.opacity = Math.pow(1 - k, 1.2);
        s.scale.setScalar(size * (1 - 0.45 * k));
      },
      complete: () => { this.scene.remove(s); mat.dispose(); },
    });
  }

  // 冲击光环：贴地扩散的一圈光
  spawnRing(pos, { color = 0xffe9b8, from = 0.3, to = 2.0, dur = 0.6, opacity = 0.9 } = {}) {
    const geo = new THREE.RingGeometry(0.84, 1, 72);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.copy(pos);
    m.renderOrder = 3900;
    this.scene.add(m);
    this.addTween({
      dur, easeFn: ease.outCubic,
      update: (e) => {
        m.scale.setScalar(lerp(from, to, e));
        mat.opacity = opacity * (1 - e);
      },
      complete: () => { this.scene.remove(m); geo.dispose(); mat.dispose(); },
    });
  }

  // ------------------------------------------------------------------ 发牌演出
  // 屏幕像素 → 世界坐标（沿视线取距离相机 dist 处的点）
  screenToWorld(sx, sy, dist = 2.2) {
    const cam = this.camera;
    const v = new THREE.Vector3((sx / Math.max(1, this.width)) * 2 - 1, -(sy / Math.max(1, this.height)) * 2 + 1, 0.5).unproject(cam);
    v.sub(cam.position).normalize();
    return cam.position.clone().addScaledVector(v, dist);
  }

  // 世界坐标 → 屏幕像素
  worldToScreen(v) {
    const p = v.clone().project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * this.width, y: (-p.y * 0.5 + 0.5) * this.height };
  }

  // 牌堆在屏幕上的位置（居中于牌桌中央精灵球按钮处，界面用它决定手牌从哪儿飞进来）
  deckScreenPos() {
    return this.worldToScreen(new THREE.Vector3(0, TABLE_Y + 0.05, 0.0));
  }

  // 牌堆摆在牌桌中央精灵球按钮上：
  //   0) 开局前置演出：中央精灵球按钮点亮 → 扩散光环与星尘聚能 → 在光晕中凝聚出整副牌堆；
  //   1) 牌堆凝结完成后按 order 里的顺序一张张发出给三家与底牌位。
  async dealAnimation({ order, onLaunch = null, onLand = null, bottomScreen = null, stagger = 0.038, dur = 0.34 }) {
    this.cancelDeal();
    const deal = { canceled: false, group: new THREE.Group(), resolve: null, disposables: [] };
    deal.group.name = 'deal';
    this.deal = deal;
    this.scene.add(deal.group);

    // 精准对齐牌桌中央精灵球图案按钮中心 (0, TABLE_Y, 0)
    const deckPos = new THREE.Vector3(0, TABLE_Y + 0.032, 0.0);
    const btnPos = new THREE.Vector3(0, TABLE_Y + 0.012, 0.0);
    const qFlat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    const qCam = this.camera.quaternion.clone();
    const cardW = 0.34;
    const cardH = cardW / CARD_ASPECT;
    const LAYERS = globalThis.__PK_MOBILE_LANDSCAPE ? 6 : 14;
    const baseMat = this.backMaterial || this.fanMaterial;
    // 牌堆凝结阶段用可独立淡入与暖金自发光的克隆材质，发牌飞行继续复用原材质
    const stackMat = baseMat ? baseMat.clone() : new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true });
    stackMat.transparent = true;
    stackMat.opacity = 0;
    stackMat.depthWrite = false;
    deal.disposables.push(stackMat);

    const layers = [];
    for (let i = 0; i < LAYERS; i++) {
      const m = new THREE.Mesh(this.planeGeo, stackMat);
      m.position.set(deckPos.x, deckPos.y + i * 0.0032, deckPos.z);
      m.quaternion.copy(qFlat);
      m.scale.set(cardW * 0.56, cardH * 0.56, 1);
      m.renderOrder = 640 + i;
      m.visible = false;
      deal.group.add(m);
      layers.push(m);
    }

    // 中央光晕凝聚特效球（纯径向 SDF，零方片）
    const haloU = { uTime: { value: this.time || 0 }, uAlpha: { value: 0 }, uPhase: { value: 0 } };
    const haloGeo = new THREE.PlaneGeometry(1.48, 1.48);
    const haloMat = new THREE.ShaderMaterial({
      vertexShader: DEAL_HALO_VERT,
      fragmentShader: DEAL_HALO_FRAG,
      uniforms: haloU,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.position.set(0, TABLE_Y + 0.14, 0.0);
    haloMesh.quaternion.copy(this.camera.quaternion);
    haloMesh.renderOrder = 635;
    deal.group.add(haloMesh);
    deal.disposables.push(haloGeo, haloMat);

    // Phase 0：中央精灵球按钮发光 → 光晕聚能 → 在光晕中凝聚卡牌（共 0.90s）
    sfx('shine', 1.04, 0);
    this.spawnRing(btnPos.clone(), { color: 0xffe89e, from: 0.18, to: 1.55, dur: 0.72 });
    this.spawnRing(btnPos.clone(), { color: 0x7ae8ff, from: 0.14, to: 1.18, dur: 0.58 });
    // 28 枚金青微星尘从桌面精灵球边缘向中央按钮光晕聚拢升腾
    for (let s = 0; s < 28; s++) {
      const ang = (s / 28) * Math.PI * 2 + (s % 3) * 0.21;
      const rad = 0.28 + (s % 5) * 0.16;
      const p0 = new THREE.Vector3(Math.cos(ang) * rad, TABLE_Y + 0.025, Math.sin(ang) * rad);
      const spGeo = new THREE.PlaneGeometry(0.085, 0.085);
      const spMat = fxMaterial('spark', {
        color: s % 3 === 0 ? 0x8ef0ff : 0xffe79c,
        transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
      });
      const spMesh = new THREE.Sprite(spMat);
      spMesh.position.copy(p0);
      spMesh.scale.setScalar(0.09 + (s % 4) * 0.025);
      spMesh.renderOrder = 655;
      deal.group.add(spMesh);
      deal.disposables.push(spGeo, spMat);
      const spDelay = (s % 7) * 0.042;
      const spDur = 0.44 + (s % 4) * 0.06;
      this.addTween({
        dur: spDur, delay: spDelay, easeFn: ease.inOutCubic,
        update: (k) => {
          if (deal.canceled) return;
          const a = ang + k * 2.1;
          const rr = rad * (1 - k * 0.88);
          spMesh.position.set(Math.cos(a) * rr, TABLE_Y + 0.03 + Math.sin(k * Math.PI) * 0.26 + k * 0.08, Math.sin(a) * rr);
          spMat.opacity = Math.sin(k * Math.PI) * 0.92;
        },
        complete: () => { deal.group.remove(spMesh); },
      });
    }

    let condensedSound = false;
    await this.addTween({
      dur: globalThis.__PK_MOBILE_LANDSCAPE ? 0.20 : 0.90, easeFn: ease.linear,
      update: (k) => {
        if (deal.canceled) return;
        haloU.uTime.value = this.time || 0;
        haloMesh.quaternion.copy(this.camera.quaternion);
        const btnRise = ease.outCubic(clamp(k / 0.34));
        const btnHold = k < 0.72 ? 1.0 : lerp(1.0, 0.45, (k - 0.72) / 0.28);
        if (this.tableFlowU) {
          this.tableFlowU.uBtnGlow.value = btnRise * btnHold;
          this.tableFlowU.uBtnWave.value = clamp(k * 1.18);
          this.tableFlowU.uSurge.value = Math.sin(k * Math.PI) * 0.95;
        }
        // 光晕在按钮上方盛开并向内收束凝聚出牌堆
        const haloIn = ease.outCubic(clamp(k / 0.32));
        const haloOut = k > 0.70 ? 1 - ease.inOutCubic((k - 0.70) / 0.30) : 1;
        haloU.uAlpha.value = haloIn * haloOut * 0.95;
        haloU.uPhase.value = clamp((k - 0.22) / 0.62);
        const hScale = lerp(0.55, 1.18, haloIn) * lerp(1.0, 0.74, haloU.uPhase.value);
        haloMesh.scale.setScalar(hScale);

        // 0.30 → 0.86：14 层牌堆在光晕中从光华凝聚成实体
        if (k >= 0.28) {
          const ck = ease.outBack(clamp((k - 0.28) / 0.56));
          const fadeK = ease.outCubic(clamp((k - 0.28) / 0.44));
          stackMat.opacity = fadeK;
          stackMat.depthWrite = fadeK > 0.85;
          // 凝聚初段带明亮圣金辉光，逐渐沉稳回卡背真色
          const glowLift = (1 - fadeK) * 1.35;
          stackMat.color.setRGB(1.08 + glowLift * 1.1, 1.05 + glowLift * 0.85, 1.06 + glowLift * 0.45);
          for (let i = 0; i < layers.length; i++) {
            const lm = layers[i];
            lm.visible = true;
            const layerK = ease.outCubic(clamp((k - 0.28 - i * 0.014) / 0.36));
            const s = lerp(0.54, 1.0, Math.min(1.06, ck));
            lm.scale.set(cardW * s, cardH * s, 1);
            lm.position.set(
              deckPos.x,
              deckPos.y + i * 0.0032 * layerK + (1 - layerK) * 0.14,
              deckPos.z,
            );
            lm.rotation.set(-Math.PI / 2, 0, (1 - layerK) * 0.42);
          }
          if (!condensedSound && k >= 0.76) {
            condensedSound = true;
            sfx('materialize', 1.12, 0);
            this.spawnRing(btnPos.clone(), { color: 0xfff0b8, from: 0.20, to: 1.05, dur: 0.48 });
            this.spawnBurst(new THREE.Vector3(0, TABLE_Y + 0.12, 0), 0xffe9a6, 0.85, 0.42, 12);
          }
        }
      },
    });
    if (deal.canceled) return;
    haloMesh.visible = false;
    stackMat.opacity = 1;
    stackMat.depthWrite = true;
    stackMat.color.setRGB(1.05, 1.03, 1.04);
    for (let i = 0; i < layers.length; i++) {
      layers[i].visible = true;
      layers[i].scale.set(cardW, cardH, 1);
      layers[i].position.set(deckPos.x, deckPos.y + i * 0.0032, deckPos.z);
      layers[i].quaternion.copy(qFlat);
    }

    const total = order.length;
    let launched = 0;
    const leaveDeck = (kind, i) => {
      launched++;
      const keep = Math.max(0, Math.ceil((LAYERS * (total - launched)) / total));
      for (let j = 0; j < layers.length; j++) layers[j].visible = j < keep;
      onLaunch?.(kind, i);
    };

    const jobs = [];
    for (let i = 0; i < total; i++) {
      const kind = order[i];
      const delay = i * stagger;
      if (kind === 'human') {
        // 人类手牌的飞行由界面完成：这里只负责在牌离堆的那一刻通知
        jobs.push(this.addTween({
          dur: 0.001, delay,
          complete: () => { if (!deal.canceled) leaveDeck(kind, i); },
        }));
        continue;
      }
      let endPos;
      let endQuat;
      if (kind === 'right' || kind === 'left') {
        const seat = this.seats[kind];
        if (!seat) continue;
        seat.fanGroup.updateWorldMatrix(true, false);
        endPos = seat.fanGroup.localToWorld(new THREE.Vector3(0, 0.1, 0.06));
        endQuat = seat.fanGroup.getWorldQuaternion(new THREE.Quaternion());
      } else {
        endPos = bottomScreen
          ? this.screenToWorld(bottomScreen.x, bottomScreen.y, 2.3)
          : this.camera.localToWorld(new THREE.Vector3(0, 0.5, -2.2));
        endQuat = qCam;
      }
      const mesh = new THREE.Mesh(this.planeGeo, baseMat);
      mesh.position.copy(deckPos);
      mesh.quaternion.copy(qFlat);
      mesh.scale.set(cardW, cardH, 1);
      mesh.renderOrder = 660;
      mesh.visible = false;
      deal.group.add(mesh);
      const p0 = deckPos.clone().add(new THREE.Vector3(0, 0.05, 0));
      const ctrl = p0.clone().lerp(endPos, 0.5);
      ctrl.y += 0.55;
      let started = false;
      jobs.push(this.addTween({
        dur, delay, easeFn: ease.outCubic,
        update: (k) => {
          if (deal.canceled) return;
          if (!started) { started = true; mesh.visible = true; leaveDeck(kind, i); }
          _v.lerpVectors(p0, ctrl, k);
          _v2.lerpVectors(ctrl, endPos, k);
          mesh.position.lerpVectors(_v, _v2, k);
          mesh.quaternion.slerpQuaternions(qFlat, endQuat, k);
        },
        complete: () => {
          deal.group.remove(mesh);
          if (!deal.canceled) onLand?.(kind, i);
        },
      }));
    }

    const finished = new Promise((resolve) => { deal.resolve = resolve; });
    Promise.all(jobs).then(() => { if (!deal.canceled) deal.resolve(); });
    await finished;
    // 发牌结束：中央精灵球按钮暖光温柔收束回常态流光
    if (this.tableFlowU) {
      const fromGlow = this.tableFlowU.uBtnGlow.value;
      const fromSurge = this.tableFlowU.uSurge.value;
      this.addTween({
        dur: 0.45, easeFn: ease.outCubic,
        update: (k) => {
          if (this.tableFlowU) {
            this.tableFlowU.uBtnGlow.value = lerp(fromGlow, 0, k);
            this.tableFlowU.uSurge.value = lerp(fromSurge, 0, k);
            this.tableFlowU.uBtnWave.value = 0;
          }
        },
      });
    }
    if (this.deal === deal) {
      this.scene.remove(deal.group);
      for (const obj of deal.disposables || []) obj?.dispose?.();
      this.deal = null;
    }
  }

  // 重新开局 / 中途打断：撤掉牌堆和还在飞的牌（已排队的补间不再触发回调）
  cancelDeal() {
    const d = this.deal;
    if (!d) return;
    d.canceled = true;
    this.scene.remove(d.group);
    for (const obj of d.disposables || []) obj?.dispose?.();
    if (this.tableFlowU) {
      this.tableFlowU.uBtnGlow.value = 0;
      this.tableFlowU.uBtnWave.value = 0;
      this.tableFlowU.uSurge.value = 0;
    }
    this.deal = null;
    d.resolve?.();
  }

  // 收复演出里用到的三个点：身体中心 target、朝镜头的水平方向 toCam、精灵球弹起后的悬停点 hover。
  // 悬停点：头顶上方、略朝镜头 —— 敞开的球口正对着下面的宝可梦。
  // 1) 高个子 / 靠画面上沿的座位，头顶上方已经在画面外了：把悬停点压回画面内（球改停在脸前），球心离画面上沿至少 70px；
  // 2) 模型的身体 / 耳朵 / 翅膀可能比「座位中轴 + 0.6」更靠前，球会藏进模型里被挡住（光化、吸收时看不到球）：
  //    沿镜头射线找出模型最靠前的表面，把球心沿同一条射线挪到它前面（留出一个多球径的空隙）。
  //    沿镜头射线挪动不会改变球的屏幕位置，所以 1) 仍然成立。
  //    表面用加载时采样的顶点估算：网格射线检测对这里的蒙皮模型不可靠（有的打不中，有的会在骨骼变换里抛异常）。
  captureHoverPoint(seat, BALL_R) {
    seat.group.updateMatrixWorld(true);
    const target = new THREE.Vector3(0, seatY(seat) + seat.H * 0.5, 0);
    seat.group.localToWorld(target);
    const toCam = this.camera.position.clone().sub(target).setY(0).normalize();
    const headTop = target.clone();
    headTop.y += seat.H * 0.5;
    const camFwd = this.camera.getWorldDirection(new THREE.Vector3());
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const headDepth = headTop.clone().sub(this.camera.position).dot(camFwd);
    const halfH = headDepth * Math.tan((this.camera.fov * Math.PI) / 360);
    const headCamY = headTop.clone().sub(this.camera.position).dot(camUp);
    const topLimit = halfH - 70 * ((2 * halfH) / Math.max(1, this.height));
    // 头顶已经在画面外的大体型（凤王 ×1.5 之类）：球一路压到画面内为止，最多压到身体中段（收复时球停在胸前）
    const lift = Math.max(-seat.H * 0.85, Math.min(0.42, topLimit - headCamY));
    const hover = headTop.clone().addScaledVector(camUp, lift);
    hover.addScaledVector(toCam, Math.max(0.3, Math.min(0.6, (seat.fanFrontZ || 0.3) + 0.16)));
    const camPos = this.camera.position;
    const dir = hover.clone().sub(camPos);
    const dist = dir.length();
    dir.normalize();
    // 射线附近（球会盖住的那一圈）里，模型最靠前的采样点
    let front = Infinity;
    const pts = seat.samplePts;
    if (pts && pts.length) {
      const m = seat.actor.matrixWorld.elements;
      const R = BALL_R * 1.15;
      for (let i = 0; i < pts.length; i += 3) {
        const lx = pts[i], ly = pts[i + 1], lz = pts[i + 2];
        const rx = m[0] * lx + m[4] * ly + m[8] * lz + m[12] - camPos.x;
        const ry = m[1] * lx + m[5] * ly + m[9] * lz + m[13] - camPos.y;
        const rz = m[2] * lx + m[6] * ly + m[10] * lz + m[14] - camPos.z;
        const t = rx * dir.x + ry * dir.y + rz * dir.z;
        if (t <= 0 || t >= front) continue;
        const px = rx - dir.x * t, py = ry - dir.y * t, pz = rz - dir.z * t;
        if (px * px + py * py + pz * pz <= R * R) front = t;
      }
    }
    let pushed = 0;
    if (front < Infinity) {
      const want = Math.max(0.6, front - BALL_R * 2.6);
      if (want < dist) { pushed = dist - want; hover.copy(camPos).addScaledVector(dir, want); }
    }
    return { target, toCam, hover, pushed, frontT: front < Infinity ? front : null };
  }

  // 收复演出：扔到宝可梦身上 → 弹高并打开 → 宝可梦变成一团带轮廓的光被吸进球里 →
  // 球合上落到底座 → 慢速晃动三下（按钮同步闪红光）→ 收复成功特效
  async captureSeat(side) {
    const seat = this.seats[side];
    if (!seat || seat.captured || seat.animLock) return null;
    seat.animLock = true;
    const group = seat.group;
    group.updateMatrixWorld(true);

    // 精灵球整体缩小到原来的 0.8 倍（原来基准半径 0.19）
    const BALL_R = 0.19 * 0.8;
    const RED = 0xff2a2a;

    // 目标中心（宝可梦身体中部）、身体正面（球砸上去的落点）、底座顶面，以及弹起后的悬停点
    const { target, toCam, hover } = this.captureHoverPoint(seat, BALL_R);
    const pedTop = new THREE.Vector3(0, seat.supportY + 0.02, seat.pedZ || 0);
    seat.group.localToWorld(pedTop);
    // 落点停在身体正面的外沿：再往里就插进模型里看不见了
    const hit = target.clone().addScaledVector(toCam, Math.max(0.12, Math.min(0.42, (seat.fanFrontZ || 0.3) * 0.8)));

    const start = this.camera.localToWorld(new THREE.Vector3(0.52, -0.56, -1.12));
    const ball = createPokeball(BALL_R);
    ball.position.copy(start);
    // 精灵球要在光晕 / 光柱之后绘制（否则被加色光晕盖住，看不清红白配色）；光效结束后恢复成普通不透明物体。
    // 逐个网格设 renderOrder（不能设在 Group 上：three.js 会把 Group 的 renderOrder 当成 groupOrder 优先排序）。
    // 描边球壳 / 上盖内壁要比球体本身先画：球不做深度测试时，后画的会盖住先画的
    const setBallOrder = (v) => ball.traverse((o) => {
      if (!o.isMesh) return;
      o.renderOrder = o.userData.hull ? v - 1 : o.userData.innerCup ? v - 0.5 : v;
    });
    setBallOrder(3950);
    for (const m of ball.userData.mats) {
      m.transparent = true;
      m.fog = false;
      m.depthTest = m.depthWrite = true;
    }
    this.scene.add(ball);
    seat.captureBall = ball;
    // 当前演到哪一步（调试 / 自动化验证用）
    seat.capturePhase = 'throw';
    sfx('capture',1,seatPan(side));

    // 让按钮朝向镜头的姿态（精灵球的按钮在 +z）
    const facing = (pos) => {
      const o = new THREE.Object3D();
      o.position.copy(pos);
      o.lookAt(this.camera.position);
      return o.quaternion.clone();
    };

    // 按钮红光：贴在按钮正前方的一小团加色光晕（离得远也能看见按钮在闪）
    const btnGlowMat = fxMaterial('glow', {
      color: RED, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
    });
    const btnGlow = new THREE.Sprite(btnGlowMat);
    btnGlow.renderOrder = 3955;
    btnGlow.visible = false;
    this.scene.add(btnGlow);
    const btnWorld = new THREE.Vector3();
    const placeBtnGlow = (k) => {
      ball.updateMatrixWorld(true);
      btnWorld.set(0, 0, 1.08);
      ball.localToWorld(btnWorld);
      btnGlow.position.copy(btnWorld);
      const v = Math.max(0, Math.min(1, k));
      btnGlow.visible = v > 0.01;
      btnGlowMat.opacity = v * 0.92;
      btnGlow.scale.setScalar(BALL_R * (1.5 + 2.8 * v));
    };

    let seed = 7919;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const sparkPos = new THREE.Vector3();

    // 1) 精灵球划出弧线砸向宝可梦
    const p0 = start.clone();
    const p1 = hit.clone();
    const ctrl = p0.clone().lerp(p1, 0.55);
    ctrl.y += 1.0;
    await this.addTween({
      dur: 0.66, easeFn: ease.inOutCubic, removeOnSeat: [side],
      update: (k) => {
        _v.lerpVectors(p0, ctrl, k);
        _v2.lerpVectors(ctrl, p1, k);
        ball.position.lerpVectors(_v, _v2, k);
        ball.rotation.x = k * Math.PI * 5.5;
        ball.rotation.z = k * Math.PI * 2.5;
        ball.rotation.y = k * Math.PI * 1.5;
        ball.scale.setScalar(BALL_R * lerp(1.08, 1.3, Math.sin(k * Math.PI)));
      },
    });
    ball.position.copy(p1);

    // 2) 砸中：命中闪光 + 冲击光环
    seat.capturePhase = 'hit';
    sfx('ballHit',1,seatPan(side));
    this.spawnBurst(hit, 0xffe9b8, 0.68, 0.32, 8);
    this.spawnRing(pedTop, { color: 0xfff0c8, from: 0.3, to: Math.max(1.5, seat.pedR * 2.0), dur: 0.6 });
    await this.wait(0.08);

    // 3) 弹高并打开：球从身上弹到头顶上方，上盖掀开、按钮转向镜头
    seat.capturePhase = 'open';
    sfx('clasp',1,seatPan(side));
    // 从弹起打开到被吸收完，球始终压在模型 / 手牌扇面之前，同时保持深度测试开启（AlwaysDepth + depthWrite），
    // 这样 WebGL 依然把精灵球的真实深度写入深度缓冲，后期景深（DOF）不会把球误判成远景而糊成一团。
    const setBallDepth = (on) => ball.traverse((o) => {
      if (o.isMesh && o.material && !o.userData.hull) {
        o.material.depthTest = true;
        o.material.depthWrite = true;
        o.material.depthFunc = on ? THREE.LessEqualDepth : THREE.AlwaysDepth;
      }
    });
    setBallDepth(false);
    ball.userData.setOutline(true);
    const q0 = ball.quaternion.clone();
    const faceHover = facing(hover);
    const b0 = hit.clone();
    const b1 = hover.clone();
    const bCtrl = b0.clone().lerp(b1, 0.5);
    bCtrl.y += 0.22;
    await this.addTween({
      dur: 0.52, easeFn: ease.outCubic, removeOnSeat: [side],
      update: (k) => {
        _v.lerpVectors(b0, bCtrl, k);
        _v2.lerpVectors(bCtrl, b1, k);
        ball.position.lerpVectors(_v, _v2, k);
        ball.quaternion.slerpQuaternions(q0, faceHover, k);
        ball.scale.setScalar(BALL_R);
        ball.userData.setOpen(k);
      },
    });
    ball.position.copy(b1);
    ball.quaternion.copy(faceHover);
    ball.userData.setOpen(1);

    // 4) 保留模型明暗和纹理，吸收光仅连接目标和球口。
    seat.capturePhase = 'glow';
    sfx('surge',1,seatPan(side));
    const glowMats = (seat.modelMats || []).filter((m) => m && m.emissive && m.color);
    const saved = glowMats.map((m) => ({
      m, c: m.color.clone(), e: m.emissive.clone(), i: m.emissiveIntensity, env: m.envMapIntensity,
    }));
    const beamMat = fxMaterial('link', {
      color: 0xa1edff,
      transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(this.planeGeo, beamMat);
    beam.renderOrder = 3899;
    this.scene.add(beam);
    const axis = new THREE.Vector3(), normal = new THREE.Vector3(), right = new THREE.Vector3();
    const basis = new THREE.Matrix4();
    const drawLink = (fraction, opacity) => {
      axis.subVectors(ball.position, target);
      const distance = axis.length();
      const length = distance * (1 - fraction);
      beam.visible = length > BALL_R * .4 && opacity > .001;
      if (!beam.visible) return;
      axis.normalize();
      beam.position.lerpVectors(target, ball.position, (1 + fraction) / 2);
      normal.subVectors(this.camera.position, beam.position);
      right.crossVectors(axis, normal).normalize();
      normal.crossVectors(right, axis);
      beam.quaternion.setFromRotationMatrix(basis.makeBasis(right, axis, normal));
      beam.scale.set(BALL_R * (1.3 + .5 * opacity), length, 1);
      beamMat.opacity = opacity;
    };
    let sparkAt = 0.05;
    await this.addTween({
      dur: 0.62, easeFn: ease.inOutCubic, removeOnSeat: [side],
      update: (k, t) => {
        for (const sv of saved) {
          sv.m.color.copy(sv.c).multiplyScalar(1 - 0.54 * k);
          sv.m.emissive.setRGB(lerp(sv.e.r, 0.18, k), lerp(sv.e.g, 0.52, k), lerp(sv.e.b, 0.72, k));
          sv.m.emissiveIntensity = lerp(sv.i, 0.82, k);
          sv.m.envMapIntensity = sv.env * (1 - 0.9 * k);
        }
        // 手牌扇面收走
        seat.fanGroup.scale.setScalar(Math.max(0.001, 1 - k * 5));
        // 敞开的球悬在头顶轻轻浮动
        ball.position.copy(b1);
        ball.position.y += Math.sin(t * 9) * 0.03;
        drawLink(0, k * .8);
        ball.userData.setOpen(1);
        while (sparkAt < t) {
          sparkAt += 0.06;
          sparkPos.set(
            target.x + (rnd() - 0.5) * seat.W * 0.7,
            target.y + (rnd() - 0.5) * seat.H * 0.7,
            target.z + (rnd() - 0.5) * 0.3,
          );
          this.spawnSpark(sparkPos.clone(), { color: rnd() > 0.5 ? 0xfff3d0 : 0xbff6ff, size: 0.1 + rnd() * 0.12, dur: 0.6, rise: 0.5 + rnd() * 0.5 });
        }
      },
      complete: () => { seat.fanGroup.visible = false; },
    });

    // 5) 缩小并旋转，光束同步收拢到球口。
    seat.capturePhase = 'absorb';
    sfx('suction',1,seatPan(side));
    const actorHome = seat.actor.position.clone();
    const ballLocal = group.worldToLocal(ball.position.clone());
    let suckAt = 0;
    await this.addTween({
      dur: 0.72, easeFn: (t) => t * t, removeOnSeat: [side],
      update: (k, t) => {
        seat.actor.position.lerpVectors(actorHome, ballLocal, k);
        const s = Math.max(0.001, 1 - k);
        seat.actor.scale.set(s * (1 - 0.45 * t), s, s * (1 - 0.45 * t));
        seat.actor.rotation.set(0, k * k * 8.5, 0);
        for (const sv of saved) sv.m.emissiveIntensity = 0.82 + 1.8 * k * k;
        drawLink(k, .8 * (1 - k));
        ball.scale.setScalar(BALL_R * (1 + Math.sin(t * Math.PI) * 0.28));
        while (suckAt < t) {
          suckAt += 0.045;
          sparkPos.set(
            target.x + (rnd() - 0.5) * seat.W * 0.8,
            target.y + (rnd() - 0.4) * seat.H * 0.8,
            target.z + (rnd() - 0.5) * 0.5,
          );
          const vel = ball.position.clone().sub(sparkPos).multiplyScalar(0.92);
          this.spawnSpark(sparkPos.clone(), { color: 0xdff8ff, size: 0.09 + rnd() * 0.08, dur: 0.3, vel });
        }
      },
    });
    seat.actor.visible = false;
    seat.fanGroup.visible = false;
    seat.actor.scale.setScalar(1);
    seat.actor.rotation.set(0, 0, 0);
    seat.actor.position.copy(actorHome);
    seat.fanGroup.scale.setScalar(1);
    for (const sv of saved) {
      sv.m.color.copy(sv.c);
      sv.m.emissive.copy(sv.e);
      sv.m.emissiveIntensity = sv.i;
      sv.m.envMapIntensity = sv.env;
    }
    this.scene.remove(beam);
    beamMat.dispose();

    // 6) 球合上、落到底座顶面（不会悬空）
    seat.capturePhase = 'drop';
    sfx('clasp',1,seatPan(side));
    // 光效结束：描边收掉（球落在底座上，背景不是白光）
    ball.userData.setOutline(false);
    setBallDepth(true); // 光效结束，模型和扇面都已收起：球恢复正常的深度遮挡
    const restLocal = new THREE.Vector3(0, seat.supportY + BALL_R + 0.004, (seat.pedZ || 0) + 0.12);
    const restWorld = group.localToWorld(restLocal.clone());
    const faceRest = facing(restWorld);
    const dropStart = ball.position.clone();
    const qDrop = ball.quaternion.clone();
    await this.addTween({
      dur: 0.6, easeFn: ease.inOutCubic, removeOnSeat: [side],
      update: (k, t) => {
        ball.position.lerpVectors(dropStart, restWorld, k);
        ball.position.y += Math.sin(t * Math.PI) * 0.12;
        ball.quaternion.slerpQuaternions(qDrop, faceRest, k);
        ball.scale.setScalar(BALL_R);
        ball.userData.setOpen(1 - Math.min(1, t * 2.2));
      },
    });
    ball.position.copy(restWorld);
    ball.quaternion.copy(faceRest);
    ball.userData.setOpen(0);
    // 光效结束：精灵球恢复成普通不透明物体（落在底座上时不该盖住座位光环）
    for (const m of ball.userData.mats) m.transparent = false;
    setBallOrder(0);
    this.spawnRing(pedTop, { color: 0xfff0c8, from: 0.2, to: Math.max(0.9, seat.pedR * 1.2), dur: 0.45 });
    sfx('ballHit',.79,seatPan(side));
    await this.wait(0.12);

    // 7) 落定后左右摇晃三次：每一下都放慢（不要晃得太快），同时按钮闪红光
    const WOBBLE = 0.86;
    const PAUSE = 0.2;
    // 3D 摇晃 = 在底座顶面上滚动 + 球面跟着转向：
    //   滚动：绕「按钮轴的水平投影（取反）」这根水平轴转 WOB_ROLL，球心同时沿滚动方向平移 半径 × 转角
    //         （纯滚动：接触点不滑动，球既不悬空也不陷进底座）；
    //   转向：再绕竖直轴转 WOB_YAW。按钮不在滚动轴上、镜头又是从斜上方看过去的，纯滚动在画面里
    //         几乎等同于「原地转图 + 平移」；叠一点偏转后按钮会在球面上滑向一侧并出现透视压缩。
    // （原来绕的是按钮轴 = 视线轴：按钮正好在轴上，纹丝不动，看起来像平面里转图。）
    const wobSide = new THREE.Vector3(1, 0, 0).applyQuaternion(faceRest); // 球本地 +x：水平、垂直于按钮轴（≈ 画面右侧）
    wobSide.y = 0;
    wobSide.normalize();
    const wobAxis = new THREE.Vector3(0, 1, 0).cross(wobSide).normalize(); // 竖直 × 滚动方向 = 按钮轴的水平投影取反
    const WOB_UP = new THREE.Vector3(0, 1, 0);
    const qRoll = new THREE.Quaternion();
    const qYaw = new THREE.Quaternion();
    const WOB_ROLL = 0.45;
    const WOB_YAW = 0.28;
    seat.capturePhase = 'wobble';
    // 先右、后左、再右（与原来第一下的方向一致）
    for (const dir of [1, -1, 1]) {
      sfx('shake',1+dir*.09,seatPan(side));
      await this.addTween({
        dur: WOBBLE, easeFn: ease.linear, removeOnSeat: [side],
        update: (k, t) => {
          const s = Math.sin(t * Math.PI);
          const roll = dir * WOB_ROLL * s;
          qRoll.setFromAxisAngle(wobAxis, roll);
          qYaw.setFromAxisAngle(WOB_UP, dir * WOB_YAW * s);
          ball.quaternion.copy(qYaw).multiply(qRoll).multiply(faceRest);
          ball.position.copy(restWorld).addScaledVector(wobSide, BALL_R * roll);
          const blink = Math.pow(Math.max(0, Math.sin(t * Math.PI)), 0.6);
          ball.userData.setLight(RED, blink);
          placeBtnGlow(blink);
        },
      });
      ball.quaternion.copy(faceRest);
      ball.position.copy(restWorld);
      ball.userData.setLight(RED, 0);
      placeBtnGlow(0);
      this.spawnBurst(btnWorld.clone(), 0xff5a4a, 0.22, 0.3, 3);
      sfx('clasp',.87,seatPan(side));
      await this.wait(PAUSE);
    }

    // 8) 收复成功：按钮常亮 + 星芒 + 双光环 + 成功光晕与上升光点
    seat.capturePhase = 'success';
    sfx('catch',1,seatPan(side));
    ball.quaternion.copy(faceRest);
    ball.position.copy(restWorld);
    ball.userData.setLight(0xfff2dc, 0.7);
    placeBtnGlow(0);
    const top = restWorld.clone().add(new THREE.Vector3(0, BALL_R * 1.1, 0));
    this.spawnBurst(top, 0xffe6a8, 1.25, 0.7, 14);
    this.spawnRing(pedTop, { color: 0xffe9b8, from: 0.3, to: Math.max(1.5, seat.pedR * 1.9), dur: 0.8 });
    this.spawnRing(restWorld.clone().setY(restWorld.y - BALL_R * 0.9), { color: 0xffffff, from: 0.12, to: 0.85, dur: 0.5 });
    const okGlowMat = fxMaterial('glow', {
      color: 0xfff0c0, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
    });
    const okGlow = new THREE.Sprite(okGlowMat);
    okGlow.position.copy(top);
    okGlow.renderOrder = 3956;
    this.scene.add(okGlow);
    let okAt = 0;
    await this.addTween({
      dur: 0.85, easeFn: ease.linear, removeOnSeat: [side],
      update: (k, t) => {
        const pulse = Math.sin(Math.min(1, t * 1.6) * Math.PI);
        okGlowMat.opacity = 0.48 * pulse;
        okGlow.scale.setScalar(BALL_R * (2 + 2.2 * pulse));
        ball.userData.setLight(0xfff2dc, 0.55 + 0.45 * pulse);
        while (okAt < t) {
          okAt += 0.05;
          const a = rnd() * Math.PI * 2;
          const rad = BALL_R * (1.1 + rnd() * 1.4);
          sparkPos.set(
            restWorld.x + Math.cos(a) * rad,
            restWorld.y + (rnd() - 0.3) * BALL_R,
            restWorld.z + Math.sin(a) * rad,
          );
          this.spawnSpark(sparkPos.clone(), { color: rnd() > 0.5 ? 0xfff3d0 : 0xffd27a, size: 0.08 + rnd() * 0.08, dur: 0.6, rise: 0.5 + rnd() * 0.5 });
        }
      },
      complete: () => { this.scene.remove(okGlow); okGlowMat.dispose(); },
    });
    this.scene.remove(btnGlow);
    btnGlowMat.dispose();

    seat.capturedBall = ball;
    seat.captureBall = null;
    seat.captured = true;
    seat.capturedDone = true;
    seat.capturePhase = 'done';
    seat.animLock = false;
    return { restWorld: restWorld.clone() };
  }

  // ------------------------------------------------------------------ 每帧
  // 入场全息演出：扫描成形（材质里抖动丢弃 + 扫描线 + 边缘光）、底座光柱、上升光点，
  // 成形瞬间闪光 + 冲击光环 + 再抖一下信号，之后回弹成实体；5★ 实力宝可梦升级为强敌降临演出
  updateIntro(s, dt, time) {
    const h = s.holo;
    const dur = s.introDur || INTRO_DUR;
    const scanDur = s.introScan || INTRO_SCAN;
    const boss = !!s.isBoss;
    const bossHex = boss ? s.bossColor.getHex() : 0x9fefff;
    s.intro = Math.min(1, s.intro + dt / dur);
    const t = s.intro * dur;
    const scanK = clamp(t / scanDur);
    const popK = clamp((t - scanDur) / (dur - scanDur));
    const u = h.uniforms;
    s.group.updateMatrixWorld(true);

    // 成形线：世界空间里的水平面（从脚底扫到头顶上方），换算到视图空间
    const baseY = s.modelY ?? s.supportY;
    const y = lerp(baseY - 0.16, baseY + s.H + 0.5, scanK * scanK * (3 - 2 * scanK));
    _hv.set(0, 1, 0).transformDirection(this.camera.matrixWorldInverse);
    _hv2.set(0, y, 0).applyMatrix4(this.camera.matrixWorldInverse);
    u.uHoloPlane.value.set(_hv.x, _hv.y, _hv.z, -_hv.dot(_hv2));
    u.uHoloTime.value = time * (boss ? 1.45 : 1);
    u.uHolo.value = popK > 0 ? Math.max(0, 1 - popK * (boss ? 1.9 : 2.4)) : 1;

    const center = s.group.localToWorld(_hv.set(0, baseY + s.H * 0.5, 0));
    const pedTop = s.group.localToWorld(_hv2.set(0, s.supportY + 0.02, s.pedZ || 0));
    const rnd = () => { h.seed = (h.seed * 1664525 + 1013904223) >>> 0; return h.seed / 4294967296; };

    if (!h.started) {
      h.started = true;
      if (s.isGrand) {
        // 神兽 / 闪光宝可梦降临：通天光柱从天而降 + 3D 漩涡粒子强烈汇聚 + 聚焦镜头！
        sfx('surge', s.isShiny ? 1.02 : 0.82, seatPan(s.side));
        sfx('scan', s.isShiny ? 1.06 : 0.78, seatPan(s.side));
        if (s.isShiny) sfx('shine', 1.48, seatPan(s.side));
        this.ultDimTarget = 0.56;
        this.ultZoomTarget = 0.30;
        this.ultTimer = 1.65;
        this.bossShake = Math.max(this.bossShake, 0.042);
        this.skillVfx?.castDivineDescent({
          pedWorld: pedTop,
          colorA: s.isShiny ? '#e6fcff' : '#fff3c4',
          colorB: s.isShiny ? '#ff7ee6' : (s.pokemon?.color || '#ffad48'),
          radius: Math.max(1.0, s.pedR),
          height: Math.max(1.8, s.H),
        });
      } else if (boss) {
        sfx('surge', 0.9, seatPan(s.side));
        sfx('scan', 0.84, seatPan(s.side));
        this.post.pulse(0.65);
      } else {
        sfx('scan', s.side==='left' ? .97 : 1.03, seatPan(s.side));
        this.post.pulse(0.85);   // 和图鉴页切换宝可梦同款的信号抖动
        this.spawnRing(pedTop, { color: 0x9fefff, from: 0.2, to: Math.max(1.3, s.pedR * 1.9), dur: 0.85 });
      }
      if (h.beam && !s.isGrand) h.beam.visible = true;
    }

    // 光柱：保持纤细柔和，避免一大块白片糊住画面；5★ 的核心气势交给 GPU 粒子云与体积辉光
    if (h.beam) {
      const beamK = popK > 0 ? Math.max(0, 1 - popK * 1.9) : Math.min(1, t / 0.18);
      h.beam.position.copy(center);
      h.beam.quaternion.copy(this.camera.quaternion);
      h.beam.scale.set(
        Math.max(0.45, s.W * (boss ? 0.72 : 0.9)),
        s.H * (boss ? 2.4 : 2.5),
        1
      );
      h.beamMat.opacity = (boss ? 0.44 : 0.62) * beamK;
    }

    // 同步 5★ GPU 粒子的汇聚进度
    if (boss && s.bossFx) {
      s.bossFx.pUniforms.uScanK.value = scanK;
    }

    // 上升光点（普通宝可梦沿用原光点，神兽与 5★ 已由高密度细腻 GPU 粒子负责，仅补少量极细亮点）
    h.sparkAt -= dt;
    if (t < scanDur && h.sparkAt <= 0) {
      h.sparkAt = s.isDivine ? 0.065 : (boss ? 0.09 : 0.07);
      const a = rnd() * Math.PI * 2;
      const rad = s.pedR * (0.35 + 0.65 * rnd());
      _hv3.set(Math.cos(a) * rad, s.supportY + 0.05, (s.pedZ || 0) + Math.sin(a) * rad);
      s.group.localToWorld(_hv3);
      this.spawnSpark(_hv3.clone(), {
        color: boss ? (rnd() > 0.45 ? 0xfff4cf : bossHex) : (rnd() > 0.5 ? 0xbff6ff : 0xffffff),
        size: boss ? (0.042 + rnd() * 0.048) : (0.09 + rnd() * 0.1),
        dur: boss ? 0.85 : 0.6,
        rise: boss ? (0.95 + rnd() * 0.95) : (0.6 + rnd() * 0.7),
      });
    }

    // 成形瞬间：神兽 / 闪光 / 5★ 触发细腻 GPU 超新星星雾扩散 + 体积辉光瞬间绽放 + 柔和微震
    if (!h.flashed && popK > 0) {
      h.flashed = true;
      if (boss) {
        this.bossShake = Math.max(this.bossShake, s.isGrand ? 0.092 : 0.048);
        if (s.bossFx) s.bossFx.burstAge = 0;
        sfx('materialize', s.isGrand ? 0.78 : 0.86, seatPan(s.side));
        sfx('shine', s.isShiny ? 1.56 : (s.isDivine ? 1.15 : 1.02), seatPan(s.side));
        if (s.isGrand) sfx('skillImpact', s.isShiny ? 1.08 : 0.86, seatPan(s.side));
        this.spawnBurst(center.clone(), s.isShiny ? 0xe8fdff : 0xfff4cf, s.isGrand ? 1.95 : 1.45, s.isGrand ? 0.95 : 0.75, s.isGrand ? 20 : 12);
        this.spawnBurst(center.clone(), bossHex, s.isGrand ? 1.45 : 1.05, 0.72, s.isGrand ? 14 : 8);
        if (s.isGrand && s.isShiny) {
          this.spawnRing(pedTop, { color: 0x94f6ff, from: 0.25, to: Math.max(1.9, s.pedR * 2.5), dur: 0.95 });
          this.spawnRing(pedTop, { color: 0xff94ee, from: 0.15, to: Math.max(1.5, s.pedR * 2.1), dur: 0.78 });
        }
        if (!s.isGrand) this.post.pulse(0.55);
      } else {
        sfx('materialize', s.side === 'left' ? 1 : 1.25, seatPan(s.side));
        if (s.isShiny) sfx('shine', 1.32, seatPan(s.side));
        this.spawnBurst(center.clone(), s.isShiny ? 0xd8f8ff : 0xe6fbff, 1.05, 0.5, 10);
        this.spawnRing(pedTop, { color: s.isShiny ? 0xb4ecff : 0xe6fbff, from: 0.3, to: Math.max(1.4, s.pedR * 1.9), dur: 0.7 });
        this.post.pulse(0.45);
      }
      for (const o of h.late) o.visible = true;
    }

    if (s.intro >= 1) {
      sfx('settle', boss ? 0.74 : (s.tier==='L' ? .76 : 1.12), seatPan(s.side));
      u.uHolo.value = 0;
      for (const o of h.late) o.visible = true;
      if (h.beam) {
        this.scene.remove(h.beam);
        h.beamMat.dispose();
        h.beam = null;
        h.beamMat = null;
      }
    }
  }

  updateSeats(dt, time) {
    for (const side of ['left', 'right']) {
      const s = this.seats[side];
      if (!s) { this.lights.kick[side].intensity = 0; continue; }
      if (s.mixer) s.mixer.update(dt);

      // 当前回合光环
      s.active = damp(s.active, this.activeSide === side ? 1 : 0, 6.5, dt);
      const pulse = 0.74 + 0.26 * Math.sin(time * 3.1 + s.phase);
      s.auraMats[0].opacity = s.active * pulse;
      // Follow the two real seats at any aspect ratio. The active side gets a little more light.
      const kick = this.lights.kick[side];
      const anchor = s.group.position;
      kick.position.set(anchor.x + (side === 'left' ? -1.1 : 1.1), 2.92, anchor.z-1.42);
      kick.target.position.set(anchor.x, .65, anchor.z+.34);
      const bossGlow = s.isGrand && !s.capturedDone
        ? (18 + 6 * Math.sin(time * 2.2 + s.phase))
        : (s.isBoss && !s.capturedDone
          ? ((s.isShiny ? 13 : 8) + (s.isShiny ? 4.5 : 3) * Math.sin(time * 2.1 + s.phase))
          : (s.isShiny && !s.capturedDone ? (5.5 + 2.0 * Math.sin(time * 2.0 + s.phase)) : 0));
      kick.intensity = s.capturedDone ? 0 : 24 + 9*s.active*pulse + bossGlow;

      // 神兽轮廓星辉（uDivine）+ 闪光宝可梦炫彩菲涅尔描边（按神兽 / 5★强敌 / 普通宝可梦分级控强）
      if (s.holo?.uniforms?.uDivine) {
        const alive = !s.capturedDone && !this.holdIntro;
        s.holo.uniforms.uHoloTime.value = time;
        const introFade = clamp(s.intro / 0.7);
        const targetDiv = alive ? (s.isDivine ? (0.82 + 0.18 * Math.sin(time * 1.9 + s.phase)) : (s.isBoss && !s.isShiny ? 0.22 : 0)) : 0;
        s.holo.uniforms.uDivine.value = damp(s.holo.uniforms.uDivine.value, targetDiv * introFade, 5.5, dt);
        if (s.holo.uniforms.uShiny) {
          const shinyBase = s.isDivine ? 0.96 : (s.isBoss ? 0.90 : 0.78);
          const shinyAmp = s.isDivine ? 0.12 : (s.isBoss ? 0.10 : 0.08);
          const targetShiny = (alive && s.isShiny) ? (shinyBase + shinyAmp * Math.sin(time * 2.4 + s.phase)) : 0;
          s.holo.uniforms.uShiny.value = damp(s.holo.uniforms.uShiny.value, targetShiny * introFade, 5.5, dt);
        }
      }

      // 神兽 / 5★强敌 / 普通闪光分级光效与粒子动画
      if (s.bossFx) {
        const fx = s.bossFx;
        const alive = !s.capturedDone && !this.holdIntro;
        const kVis = alive ? clamp(s.intro / 0.55) : 0;
        const breath = 0.84 + 0.16 * Math.sin(time * 2.0 + s.phase);
        const poolScale = s.isGrand ? 1.18 : (s.isBoss ? (s.isShiny ? 1.02 : 0.78) : 0.66);
        const backScale = s.isGrand ? 1.18 : (s.isBoss ? (s.isShiny ? 1.02 : 0.78) : 0.68);
        const partScale = s.isGrand ? 1.08 : (s.isBoss ? (s.isShiny ? 1.00 : 0.82) : 0.80);
        const isHoOh = s.pokemon?.id === 250;
        fx.group.visible = kVis > 0.005;
        if (fx.group.visible) {
          fx.poolUniforms.uTime.value = time;
          fx.poolUniforms.uAlpha.value = kVis * (0.76 + 0.24 * s.active) * breath * poolScale;

          // 背光辉光实时朝向镜头：
          // 凤王（#250）沿「镜头 → 凤王胸腹中心」的真实 3D 视线方向后推至整个展翅之后，
          // 按透视投影原理星芒中心会严丝合缝藏在凤王身体正背后，既不穿插翅膀也不会露在头顶上方。
          if (isHoOh) {
            const bodyWorld = _hv.copy(s.bodyLocal);
            bodyWorld.y = Math.max(s.modelY + s.H * 0.34, bodyWorld.y - 0.14);
            s.group.localToWorld(bodyWorld);
            const rayDir = _hv2.copy(bodyWorld).sub(this.camera.position).normalize();
            const backOff = Math.max(1.38, (s.depthZ || 1.2) * 0.85, (s.W || 1.4) * 0.50, s.pedR * 1.12);
            const backWorld = _hv3.copy(bodyWorld).addScaledVector(rayDir, backOff);
            fx.group.worldToLocal(backWorld);
            fx.backMesh.position.copy(backWorld);
          } else {
            const toCamLocal = _hv.copy(this.camera.position);
            fx.group.worldToLocal(toCamLocal);
            const dirLen = Math.max(0.001, Math.hypot(toCamLocal.x, toCamLocal.z));
            const backOff = Math.max(0.2, s.pedR * 0.26);
            fx.backMesh.position.set(
              -(toCamLocal.x / dirLen) * backOff,
              fx.backLocalY,
              -(toCamLocal.z / dirLen) * backOff,
            );
          }
          fx.backMesh.quaternion.copy(this.camera.quaternion).premultiply(fx.group.getWorldQuaternion(_q).invert());

          let burstGlow = 0;
          if (fx.burstAge >= 0) {
            fx.burstAge += dt;
            const bt = clamp(fx.burstAge / (s.isGrand ? 2.65 : 2.25));
            fx.pUniforms.uBurstT.value = bt;
            burstGlow = Math.exp(-fx.burstAge * (s.isGrand ? 2.1 : 2.6));
            if (bt >= 1) fx.burstAge = -2; // 爆发尘埃自然散尽
          } else if (fx.burstAge === -2) {
            fx.pUniforms.uBurstT.value = 1;
          }
          fx.backUniforms.uTime.value = time;
          fx.backUniforms.uAlpha.value = kVis * (0.64 + 0.24 * s.active) * breath * backScale * (isHoOh ? 0.80 : 1.0);
          fx.backUniforms.uBurst.value = burstGlow;

          fx.pUniforms.uTime.value = time;
          fx.pUniforms.uAlpha.value = kVis * (0.90 + 0.14 * s.active) * partScale;
          fx.pUniforms.uPixelRatio.value = this.pixelRatio;
        }
      }

      // 入场全息（扫描成形 → 成形闪光 → 回弹成实体）
      if (!this.holdIntro && s.intro < 1) this.updateIntro(s, dt, time);

      if (s.capturedDone) continue;
      if (s.animLock) continue;

      // 出场弹跳：与图鉴网页同一条 easeOutBack 曲线（0.8 → 约 1.02 → 1）；全息扫描期间保持 0.8
      const iDur = s.introDur || INTRO_DUR;
      const iScan = s.introScan || INTRO_SCAN;
      const popK = clamp((s.intro * iDur - iScan) / (iDur - iScan));
      const ik = popK - 1;
      const introEase = 1 + 2.70158 * ik * ik * ik + 1.70158 * ik * ik;
      const grow = 0.8 + 0.2 * introEase;
      // 手牌扇面等实体成形后再跟着弹出来
      const fanIn = clamp(popK / 0.5);
      const fanGrow = grow * fanIn * fanIn * (3 - 2 * fanIn);

      // ---- 丝滑待机动作混合（参考 dex/src/stage.js，彻底杜绝僵硬切换与回退 T-Pose 摆大字）----
      // 1) baseAction 永远保持 enabled=true、weight=1 循环播放，绝不淡出停用；
      // 2) 变体待机动作叠在上面，手动用平滑 Hermite 曲线驱动权重 0 → 4 → 0；
      // 3) 无论是否正在出牌/放技能，正在播的变体动作都持续完成平滑淡出，绝不被中途卡断！
      if (s.baseAction) {
        s.baseAction.enabled = true;
        s.baseAction.setEffectiveWeight(1);
      }
      const a = s.activeIdle;
      if (a) {
        a.t += dt;
        const fade = a.fade;
        const tin = clamp(a.t / fade, 0, 1);
        const tout = clamp((a.dur + fade * 0.4 - a.t) / fade, 0, 1);
        const u = Math.min(tin, tout);
        const sm = u * u * (3 - 2 * u);
        a.act.enabled = true;
        a.act.setEffectiveWeight(4.0 * sm);
        if (a.t >= a.dur + fade * 0.4) {
          // 权重归零但绝不停用/不 stop：防止只被变体覆盖的骨骼回落到绑定姿态（摆大字）
          a.act.setEffectiveWeight(0);
          s.activeIdle = null;
        }
      } else if (s.intro >= 1 && s.playT < 0 && s.skillT < 0 && s.quirkT < 0 && time >= s.nextIdleAt) {
        s.nextIdleAt = time + 8.5 + Math.random() * 7.5;
        if (s.idleActions && s.idleActions.length && s.baseAction) {
          const pick = s.idleActions[Math.floor(Math.random() * s.idleActions.length)];
          this._startSeatOverlay(s, pick, 1.0, 0.55);
        } else {
          // 仅对没有额外原厂安全待机动作的模型（如鲤鱼王、凤王、洛奇亚）触发极柔和的有机小动作
          s.quirkT = 0;
          s.quirkDur = s.quirkKind === 'hop' ? 1.35 : (s.quirkKind === 'soar' ? 2.1 : 1.7);
        }
      }

      // 「打出牌」动作：身体前倾 + 轻微放大 + 手牌扇面前推（绕脚底旋转，不会浮空）
      let k = 0;
      if (s.playT >= 0) {
        s.playT += dt;
        const u = clamp(s.playT / 0.72);
        k = Math.sin(Math.PI * u);
        if (u >= 1) { s.playT = -1; k = 0; }
      }
      // 「释放技能」动作（炸弹 / 王炸 / 小王 / 大王）：全程 C1 连续平滑（蓄力微收 → 顺滑前倾释放 → 自然回正，零跳变）
      let skPitch = 0, skLift = 0, skScale = 0;
      if (s.skillT >= 0) {
        s.skillT += dt;
        const su = clamp(s.skillT / 1.15);
        const env = Math.sin(su * Math.PI);
        const env2 = env * env; // 起止速度为 0，零僵硬起停
        // -sin(2*PI*su) * env：前半段柔和后仰蓄力，中段顺滑前倾发力，后半段自然落回
        skPitch = -Math.sin(su * Math.PI * 2) * env * 0.14;
        skLift = env2 * 0.085;
        skScale = env2 * 0.068;
        if (su >= 1) s.skillT = -1;
      }
      // 柔和有机辅助行为（移除生硬的 360° 机械旋转与原地转脚）：仅鲤鱼王弹跳、飞行神兽轻盈盘升、柔和蓄气呼吸
      let qPitch = 0, qRoll = 0, qLift = 0, qScale = 0;
      if (s.quirkT >= 0) {
        s.quirkT += dt;
        const qu = clamp(s.quirkT / s.quirkDur);
        const env = Math.sin(qu * Math.PI);
        const env2 = env * env;
        if (s.quirkKind === 'hop') {
          qLift = Math.pow(Math.sin(qu * Math.PI * 2.0), 2) * 0.18 * env;
          qRoll = Math.sin(qu * Math.PI * 2.0) * 0.09 * env2;
        } else if (s.quirkKind === 'soar') {
          qLift = env2 * 0.11;
          qPitch = -0.055 * env2;
          qRoll = Math.sin(qu * Math.PI * 2.0) * 0.045 * env2;
        } else {
          qLift = env2 * 0.025;
          qScale = env2 * 0.026;
        }
        if (qu >= 1) s.quirkT = -1;
      }

      // 「握着牌」待机：身体小幅呼吸摆动，扇面轻晃
      const sway = Math.sin(time * 0.72 + s.phase) * 0.022;
      s.actor.position.y = (s.modelY ?? s.supportY) + qLift + skLift;
      s.actor.rotation.y = sway + k * 0.025;
      s.actor.rotation.x = k * 0.105 + qPitch + skPitch;
      s.actor.rotation.z = Math.sin(time * 0.55 + s.phase) * 0.007 + qRoll;
      s.actor.scale.setScalar(grow * (1 + k * 0.032 + qScale + skScale));
      if (s.footSamples) groundFeet(s, qLift + skLift);
      s.fanGroup.scale.setScalar(Math.max(0.001, fanGrow));

      s.fanGroup.position.set(
        s.fanLocal.x,
        s.fanLocal.y + Math.sin(time * 1.55 + s.phase) * 0.012 + k * 0.05,
        s.fanLocal.z + k * 0.22,
      );
      s.fanGroup.rotation.set(
        -0.22 + Math.sin(time * 1.15 + s.phase) * 0.018 + k * 0.26,
        s.fanYaw || 0,
        Math.sin(time * 1.32 + s.phase) * 0.028 - k * 0.04,
      );
      s.fanGroup.visible = s.fanCount > 0 && !s.captured && popK > 0 && !s.fanRevealed;
    }
  }

  updateCamera(dt, time) {
    // 手机横屏的上沿较紧。脚放回底座后，为捷克罗姆的头冠和双翼留出空间。
    if (globalThis.__PK_MOBILE_LANDSCAPE) {
      const tall = this.seats.left?.footSamples || this.seats.right?.footSamples;
      this.camTarget.y = damp(this.camTarget.y, tall ? .86 : .66, 12, dt);
      const fov = tall ? 48.9 : 44;
      if (Math.abs(this.camera.fov - fov) > .001) {
        this.camera.fov = damp(this.camera.fov, fov, 12, dt);
        if (Math.abs(this.camera.fov - fov) < .02) this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
    }
    const p = this.pointer;
    p.sx = damp(p.sx, p.x, 3.2, dt);
    p.sy = damp(p.sy, p.y, 3.2, dt);
    // 必杀大招镜头推近与星海压暗（制造高对比电影级冲击感）
    if (this.ultTimer > 0) {
      this.ultTimer = Math.max(0, this.ultTimer - dt);
      if (this.ultTimer <= 0) {
        this.ultZoomTarget = 0;
        this.ultDimTarget = 0;
      }
    }
    this.ultZoom = damp(this.ultZoom, this.ultZoomTarget, this.ultZoomTarget > this.ultZoom ? 9.5 : 3.2, dt);
    this.ultDim = damp(this.ultDim, this.ultDimTarget, this.ultDimTarget > this.ultDim ? 10.0 : 2.8, dt);

    let jx = 0, jy = 0;
    if (this.bossShake > 0.001) {
      jx = Math.sin(time * 66) * this.bossShake;
      jy = Math.cos(time * 53) * this.bossShake * 0.78;
      this.bossShake = Math.max(0, this.bossShake - dt * 0.24);
    }
    const sx = Math.sin(time * 0.34) * 0.032 + p.sx * 0.055 + jx;
    const sy = Math.sin(time * 0.52) * 0.02 - p.sy * 0.024 + jy;
    // 沿镜头朝向牌桌中心方向推近 ultZoom
    const toTbl = _v2.copy(this.camTarget).sub(this.camBase).normalize();
    this.camera.position.set(
      this.camBase.x + sx + toTbl.x * this.ultZoom,
      this.camBase.y + sy + toTbl.y * this.ultZoom,
      this.camBase.z + toTbl.z * this.ultZoom,
    );
    _v.set(this.camTarget.x + p.sx * 0.035 + jx * 0.4, this.camTarget.y - p.sy * 0.018 + jy * 0.4, this.camTarget.z);
    this.camera.lookAt(_v);
    this.camera.updateMatrixWorld(true);
  }

  update(dt, time) {
    this.time = time;
    // 补间
    if (this.tweens.length) {
      const list = this.tweens.slice();
      for (const tw of list) {
        if (tw.done) continue;
        tw.t += dt;
        if (tw.t < 0) continue;
        const k = clamp(tw.t / tw.dur);
        const e = tw.easeFn ? tw.easeFn(k) : ease.outCubic(k);
        tw.update(e, k);
        if (k >= 1) {
          tw.done = true;
          const i = this.tweens.indexOf(tw);
          if (i >= 0) this.tweens.splice(i, 1);
          if (tw.complete) tw.complete();
          tw.resolve(true);
        }
      }
    }

    this.updateCamera(dt, time);
    this.updateSeats(dt, time);
    this.skillVfx?.update(dt, time);

    // 背景与光效（必杀大招释放期间压暗远空星海，让高能特效跃然屏上！）
    this.bg.material.uniforms.uTime.value = time;
    this.bg.material.uniforms.uDim.value = 1 - this.ultDim;
    this.motes.material.uniforms.uTime.value = time;
    if (this.tableFlowU) this.tableFlowU.uTime.value = time;
    this.lights.spot.intensity = (110 + Math.sin(time * .64) * 1.7) * (1 - this.ultDim * 0.32);
    if (this.jokerMats) {
      for (const k in this.jokerMats) this.jokerMats[k].uniforms.uTime.value = time;
    }
    // 倒影强度平滑过渡（自动降级关掉倒影时不会突然消失）
    if (this.floorUniforms) {
      const fu = this.floorUniforms;
      fu.uReflStrength.value = damp(fu.uReflStrength.value, this.reflOn ? 1 : 0, 5, dt);
    }
    this._setBgCamera(this.camera, 1);
    // Project the moving ball in the main camera only. Keep bloom and depth
    // blur from bleeding over its red/white shell, including at the frame edges.
    const focus = this.post.uniforms.uBallFocus.value;
    const ball = this.seats.left?.captureBall || this.seats.right?.captureBall;
    focus.z = 0;
    if (ball) {
      _v.copy(ball.position).applyMatrix4(this.camera.matrixWorldInverse);
      const radius = .5 * this.camera.projectionMatrix.elements[5] * ball.scale.x / Math.max(.1, -_v.z);
      _v.applyMatrix4(this.camera.projectionMatrix);
      focus.set(.5 + .5 * _v.x, .5 + .5 * _v.y, radius);
    }
    this.post.render(this.scene, this.camera, time);
    this.phoneTable?.update(this);
    this._renderReflection();
    this._reflAutoTune();
  }

  // 安全叠加变体动作（baseAction 恒定权重 1，绝不调用 crossFadeTo，彻底杜绝回退 T-Pose 摆大字）
  _startSeatOverlay(s, act, speed = 1.0, fade = 0.55) {
    if (!s || !act || !s.baseAction) return;
    if (s.activeIdle && s.activeIdle.act !== act) {
      s.activeIdle.act.setEffectiveWeight(0);
    }
    s.baseAction.enabled = true;
    s.baseAction.setEffectiveWeight(1);
    act.reset();
    act.enabled = true;
    act.setLoop(THREE.LoopOnce, 1);
    act.clampWhenFinished = true;
    act.setEffectiveTimeScale(speed);
    act.setEffectiveWeight(0);
    act.play();
    const rawDur = (act.getClip()?.duration || 2.0) / Math.max(0.2, speed);
    const dur = Math.min(rawDur, 4.5);
    s.activeIdle = { act, t: 0, dur, fade: Math.min(fade, dur * 0.42) };
  }

  // 触发座位宝可梦的专属技能施放姿态 + 3D 元素特效（炸弹 / 王炸 / 小王 / 大王）
  playSeatSkill(side, skill, power = 1.0) {
    const toWorld = new THREE.Vector3(0, TABLE_Y + 0.08, 0.05);
    let fromWorld;
    if (side === 'left' || side === 'right') {
      const s = this.seats[side];
      if (s) {
        s.skillT = 0;
        s.quirkT = -1;
        // 安全叠加该宝可梦的原厂动态动作（无 crossFadeTo，绝不摆大字）
        if (s.idleActions && s.idleActions.length && s.baseAction) {
          this._startSeatOverlay(s, s.idleActions[0], 1.18, 0.32);
        }
        fromWorld = this.seatBodyWorld(side);
      }
    }
    if (!fromWorld) {
      // 玩家出炸弹 / 大小王：从玩家视角前方朝牌桌中心释放对应卡牌宝可梦的专属技能
      fromWorld = this.camera.localToWorld(new THREE.Vector3(0, -0.52, -1.65));
    }
    // 必杀大招电影级镜头推近 + 星海暗幕压境
    this.ultZoomTarget = Math.min(0.55, 0.36 * power);
    this.ultDimTarget = Math.min(0.58, 0.44 * power);
    this.ultTimer = 0.72;
    this.skillVfx?.cast({ fromWorld, toWorld, skill, power });
  }

  // 玩家打出炸弹 / 王炸 / 小王 / 大王：纯卡牌炸弹与日月王牌特效（不触发宝可梦技能）
  playHumanCardFx(kind) {
    const toWorld = new THREE.Vector3(0, TABLE_Y + 0.06, 0.42);
    this.skillVfx?.castHumanCardFx({ kind, toWorld });
  }

  // 对手宝可梦身体中部的世界坐标 / 屏幕像素（画布 CSS 像素）：界面把卡牌、特效送到宝可梦身上时用
  seatBodyWorld(side) {
    const seat = this.seats[side];
    if (!seat) return null;
    seat.group.updateWorldMatrix(true, false);
    return seat.group.localToWorld((seat.bodyLocal || seat.hitLocal).clone());
  }

  projectSeatBody(side) {
    const w = this.seatBodyWorld(side);
    if (!w) return { x: this.width * (side === 'left' ? 0.3 : 0.7), y: this.height * 0.35, visible: false };
    const p = w.project(this.camera);
    return {
      x: (p.x * 0.5 + 0.5) * this.width,
      y: (-p.y * 0.5 + 0.5) * this.height,
      visible: p.z < 1,
    };
  }

  projectSeatFan(side) {
    const seat = this.seats[side];
    if (!seat) return { x: this.width * (side === 'left' ? 0.3 : 0.7), y: this.height * 0.45, visible: false };
    const pos = this.fanWorld(side);
    // 徽标锚在扇面顶缘上方约 12px：锚点本身已高出扇心约 0.11，这里按扇面尺寸（fanK）补齐余量，不再固定飘在半空
    pos.y += 0.155 * (seat.fanK || 1) - 0.06;
    pos.project(this.camera);
    return {
      x: (pos.x * 0.5 + 0.5) * this.width,
      y: (-pos.y * 0.5 + 0.5) * this.height,
      visible: pos.z < 1,
    };
  }

  ensurePlayedGroup() {
    if (!this.playedGroup) {
      this.playedGroup = new THREE.Group();
      this.playedGroup.name = 'played-cards';
      this.scene.add(this.playedGroup);
    }
  }
}

function seatY(seat) {
  return seat.modelY ?? seat.supportY;
}

// playedGroup 延迟创建，确保在场景构建完成后可用
const _origResize = BaseGameScene.prototype.resize;
BaseGameScene.prototype.resize = function patchedResize(w, h) {
  if (!this.playedGroup) {
    this.playedGroup = new THREE.Group();
    this.playedGroup.name = 'played-cards';
    this.scene.add(this.playedGroup);
  }
  return _origResize.call(this, w, h);
};

export const GameScene = globalThis.__PK_MOBILE_LANDSCAPE ? phoneScene(BaseGameScene) : BaseGameScene;
