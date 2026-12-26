// 50 只宝可梦专属「大招必杀」3D 高阶着色器特效引擎
// - 三段式必杀编排：施法元素法阵聚能(0~0.22s) → 必杀本体齐射冲击(0.22~0.85s) → 3D 能量冲击穹顶 + 八芒星爆 + 双重地面法阵余震
// - 全自定义有机 SDF / Fresnel / FBM 着色器：彻底零方片、零 CRT 色散撕裂、520 颗高速 GPU 星芒微粒 + 实时动态点光源
import * as THREE from 'three';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// ---- 1) 体积能量光束 / 圣炎龙卷 / 高压水炮着色器 ----
const BEAM_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNorm;
varying vec3 vView;
varying float vWorldY;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldY = wp.y;
  vec4 mv = viewMatrix * wp;
  vNorm = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;
const BEAM_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uProgress;
uniform float uStyle;     // 0: flame/sacred, 1: hydro/ice, 2: fairy/steel/leaf
uniform float uFloorFade;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
varying vec3 vNorm;
varying vec3 vView;
varying float vWorldY;
void main() {
  float ndv = abs(dot(normalize(vNorm), normalize(vView)));
  float edgeSoft = pow(clamp(ndv, 0.0, 1.0), 1.85);
  float head = smoothstep(uProgress + 0.06, uProgress - 0.14, vUv.y);
  float tail = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.66, vUv.y);
  float floorMask = mix(1.0, smoothstep(0.02, 0.30, vWorldY), uFloorFade);

  float flow = vUv.y * 8.0 - uTime * 14.0;
  float turb = sin(vUv.y * 18.0 - uTime * 16.0) * 0.48 + cos(vUv.x * 12.56 + vUv.y * 11.0) * 0.38;
  float h1 = 0.5 + 0.5 * sin(vUv.x * 18.85 + flow * 2.3 + turb);
  float h2 = 0.5 + 0.5 * cos(vUv.x * 31.42 - flow * 3.8 - turb * 1.3);
  float filament = pow(h1 * 0.56 + h2 * 0.44, 2.05);
  float coreLine = pow(ndv, 4.2) * 0.65;
  float shimmer = 0.80 + 0.20 * sin(vUv.y * 30.0 - uTime * 24.0);

  float lum = head * tail * floorMask * edgeSoft * (coreLine + filament * 1.05) * shimmer * uAlpha;
  if (lum < 0.008) discard;

  vec3 col = mix(uCol1, uCol2, clamp(filament * 1.15 + coreLine * 0.55, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.985, 0.95), clamp(coreLine * 0.92 + pow(filament, 2.8) * 0.42, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.35, clamp(lum * 0.96, 0.0, 1.0));
}
`;

// ---- 2) 3D 能量冲击穹顶着色器（大招命中瞬间横扫整张星盘牌桌的立体半球冲击壳！） ----
const ORB_VERT = /* glsl */ `
varying vec3 vNorm;
varying vec3 vView;
varying vec3 vPos;
void main() {
  vPos = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNorm = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;
const SHOCK_DOME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uT;      // 0..1 膨胀进度
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec3 vNorm;
varying vec3 vView;
varying vec3 vPos;
void main() {
  float ndv = abs(dot(normalize(vNorm), normalize(vView)));
  // 边缘凌厉冲击壳 + 底部触地柔化消隐
  float fres = pow(1.0 - clamp(ndv, 0.0, 1.0), 2.4);
  float ground = smoothstep(0.0, 0.22, vPos.y);
  vec3 q = normalize(vPos) * 5.0;
  float wave = 0.5 + 0.5 * sin(q.y * 5.0 - uTime * 16.0 + sin(q.x * 4.0 + q.z * 4.0));
  float vein = pow(wave, 3.2) * 0.55;
  float fade = smoothstep(0.0, 0.06, uT) * pow(1.0 - uT, 1.65);
  float lum = (fres * 1.15 + vein * (0.35 + fres * 0.7)) * ground * fade * uAlpha;
  if (lum < 0.008) discard;
  vec3 col = mix(uCol1, uCol2, clamp(fres * 0.8 + vein * 0.6, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.99, 0.95), clamp(pow(fres, 2.2) * 0.78, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.42, clamp(lum, 0.0, 1.0));
}
`;

// ---- 3) 必杀命中八芒星爆十字闪耀着色器（大招瞬爆高潮视觉锚点！） ----
const STAR_FLARE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uT;      // 0..1 爆发进度
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  // 水平拉长电影级镜头眩光 + 锐利十字星芒 + 斜向次星芒
  float hRay = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 2.2) * 1.25;
  float vRay = exp(-abs(p.x) * 24.0) * exp(-abs(p.y) * 3.0) * 0.95;
  float dRay = pow(abs(cos(ang * 4.0 + uTime * 1.6)), 18.0) * exp(-r * 3.2) * 0.92;
  float core = exp(-r * r * 14.0) * 1.35;
  float burst = smoothstep(0.0, 0.05, uT) * exp(-uT * 4.2);
  float edge = smoothstep(1.0, 0.65, r);
  float lum = (hRay + vRay + dRay + core) * burst * edge * uAlpha;
  if (lum < 0.008) discard;
  vec3 col = mix(uCol1, uCol2, clamp(core + hRay * 0.5, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.99, 0.96), clamp(core * 0.95 + hRay * 0.55, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.65, clamp(lum, 0.0, 1.0));
}
`;

// ---- 4) 施法聚能元素法阵着色器（蓄力瞬间在施法宝可梦与桌心展开的精密几何星环） ----
const SIGIL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uT;
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float outer = exp(-pow((r - 0.88) * 32.0, 2.0));
  float inner = exp(-pow((r - 0.56) * 28.0, 2.0)) * 0.78;
  // 六芒/八芒几何星轨
  float polyA = exp(-pow((r - (0.64 + 0.18 * cos(ang * 6.0 - uTime * 5.0))) * 26.0, 2.0)) * 0.72;
  float ticks = pow(0.5 + 0.5 * sin(ang * 24.0 + uTime * 6.0), 8.0) * exp(-pow((r - 0.74) * 14.0, 2.0)) * 0.65;
  float fade = smoothstep(0.0, 0.12, uT) * smoothstep(1.0, 0.35, uT);
  float lum = (outer + inner + polyA + ticks) * fade * uAlpha;
  if (lum < 0.008) discard;
  vec3 col = mix(uCol1, uCol2, clamp(outer * 0.7 + polyA * 0.5, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.99, 0.95), clamp(outer * 0.45, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.38, clamp(lum, 0.0, 1.0));
}
`;

// ---- 5) 体积等离⼦闪电带 + 分叉电弧着色器 ----
const BOLT_FRAG = /* glsl */ `
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  float d = abs(vUv.x * 2.0 - 1.0);
  float core = exp(-d * d * 26.0);
  float halo = exp(-d * d * 4.0) * 0.68;
  float tip = smoothstep(0.0, 0.07, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
  float lum = (core + halo) * tip * uAlpha;
  if (lum < 0.01) discard;
  vec3 col = mix(uCol1, uCol2, clamp(halo * 0.6 + core * 0.85, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.99, 0.95), clamp(core * 1.25, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.75, clamp(lum, 0.0, 1.0));
}
`;

// ---- 6) 有机元素 SDF 着色器（彻底零方片：尖脉飞叶 / 四芒水手里剑 / 晶莹水滴 / 六芒冰晶 / 幽冥鬼火） ----
const ELEMENT_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uShape; // 0: 尖脉飞叶, 1: 四芒飞水手里剑, 2: 水流弧滴, 3: 六芒雪花, 4: 幽冥鬼火
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 0.98) discard;
  float ang = atan(p.y, p.x);
  float lum = 0.0;
  float coreMask = 0.0;

  if (uShape < 0.5) {
    float x = p.x;
    float y = p.y - 0.14 * (1.0 - x * x);
    float u = clamp(x * 0.5 + 0.5, 0.0, 1.0);
    float halfW = 0.44 * pow(sin(u * 3.14159265), 0.78) * (1.0 - 0.15 * u);
    float body = smoothstep(halfW + 0.05, halfW - 0.04, abs(y)) * smoothstep(0.95, 0.72, abs(x));
    float vein = exp(-abs(y) * 26.0) * body;
    float rim = exp(-abs(abs(y) - halfW) * 18.0) * smoothstep(0.95, 0.75, abs(x)) * 0.90;
    lum = (body * 0.56 + vein * 1.05 + rim * 0.80);
    coreMask = vein * 0.88 + rim * 0.45;
  } else if (uShape < 1.5) {
    float a4 = ang + r * 0.85;
    float star = 0.24 + 0.68 * pow(max(0.0, cos(a4 * 2.0) * cos(a4 * 2.0)), 1.6);
    float blade = smoothstep(star + 0.04, star - 0.04, r);
    float edge = exp(-abs(r - star) * 20.0) * smoothstep(0.95, 0.25, r);
    float hub = exp(-r * r * 16.0);
    lum = blade * 0.68 + edge * 1.05 + hub * 1.25;
    coreMask = hub + edge * 0.7;
  } else if (uShape < 2.5) {
    float u = clamp(p.x * 0.5 + 0.5, 0.0, 1.0);
    float dropW = 0.42 * sin(u * 3.14159265) * (0.45 + 0.75 * u);
    float body = smoothstep(dropW + 0.06, dropW - 0.05, abs(p.y)) * smoothstep(0.92, 0.68, abs(p.x));
    float spec = exp(-dot(p - vec2(0.28, 0.06), p - vec2(0.28, 0.06)) * 18.0) * body;
    float rim = exp(-abs(abs(p.y) - dropW) * 16.0) * smoothstep(0.90, 0.65, abs(p.x)) * 0.82;
    lum = body * 0.50 + rim * 0.88 + spec * 1.2;
    coreMask = spec + rim * 0.5;
  } else if (uShape < 3.5) {
    float spoke = pow(abs(cos(ang * 3.0)), 8.0) * smoothstep(0.94, 0.15, r);
    float branch = pow(abs(cos(ang * 3.0 + 0.5236)), 14.0) * smoothstep(0.62, 0.15, r) * 0.72;
    float hexCore = exp(-r * r * 14.0);
    float halo = exp(-r * r * 3.8) * 0.34;
    lum = spoke * 1.05 + branch + hexCore * 1.25 + halo;
    coreMask = hexCore + spoke * 0.6;
  } else {
    vec2 q = p;
    q.x += sin(p.y * 5.0 - uTime * 11.0) * 0.11 * smoothstep(-0.3, 0.8, p.y);
    float core = exp(-dot(q + vec2(0.0, 0.12), q + vec2(0.0, 0.12)) * 11.0);
    float tail = exp(-(q.x * q.x * 16.0 + max(0.0, q.y + 0.1) * 3.0)) * smoothstep(-0.5, 0.2, q.y) * smoothstep(0.95, 0.35, q.y);
    lum = (core + tail * 0.82) * smoothstep(0.96, 0.45, r);
    coreMask = core;
  }

  lum *= uAlpha;
  if (lum < 0.01) discard;
  vec3 col = mix(uCol1, uCol2, clamp(coreMask * 0.9 + 0.2, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.99, 0.96), clamp(coreMask * 0.88, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.52, clamp(lum, 0.0, 1.0));
}
`;

// ---- 7) 熔金岩晶 / 极寒冰晶尖碑着色器 ----
const ROCK_FRAG = /* glsl */ `
uniform float uAlpha;
uniform float uIce;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec3 vNorm;
varying vec3 vView;
varying vec3 vPos;
void main() {
  float ndv = abs(dot(normalize(vNorm), normalize(vView)));
  float fres = pow(1.0 - clamp(ndv, 0.0, 1.0), 1.9);
  float tip = smoothstep(-0.2, 0.65, vPos.y);
  vec3 core = mix(uCol1 * 0.24 + vec3(0.08, 0.06, 0.04), uCol1 * 0.62 + vec3(0.18, 0.35, 0.45), uIce);
  vec3 edge = mix(uCol1 * 1.55, uCol2 * 1.85, clamp(tip * 0.7 + fres * 0.55, 0.0, 1.0));
  vec3 col = mix(core, edge, clamp(fres * 1.4 + tip * 0.52, 0.0, 1.0));
  float a = smoothstep(-0.35, -0.04, vPos.y) * uAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.96));
}
`;

// ---- 8) 牌桌地面双重巨型冲击波法阵着色器 ----
const RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uT;
uniform float uAlpha;
uniform float uKind;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float rad = mix(0.08, 0.95, 1.0 - pow(1.0 - uT, 2.85));
  float ringA = exp(-pow((r - rad) * 20.0, 2.0)) * 1.25;
  float ringB = exp(-pow((r - rad * 0.68) * 26.0, 2.0)) * 0.68;
  float ringC = exp(-pow((r - rad * 0.42) * 32.0, 2.0)) * 0.42;
  float filigree = pow(0.5 + 0.5 * sin(ang * (uKind > 2.5 ? 10.0 : 12.0) + uTime * 5.0), 5.0)
    * exp(-pow((r - rad * 0.82) * 14.0, 2.0)) * 0.58;
  float core = exp(-r * r * 9.5) * (1.0 - uT) * 0.62;
  float edge = smoothstep(1.0, 0.78, r);
  float fade = smoothstep(0.0, 0.06, uT) * smoothstep(1.0, 0.30, uT);
  float lum = (ringA + ringB + ringC + filigree + core) * edge * fade * uAlpha;
  if (lum < 0.006) discard;
  vec3 col = mix(uCol1, uCol2, clamp(ringA * 0.72 + core * 0.85, 0.0, 1.0));
  if (uKind > 3.5) {
    vec3 prism = 0.5 + 0.5 * cos(ang * 3.0 - uTime * 3.2 + vec3(0.0, 2.0, 4.0));
    col = mix(col, prism * 1.25, 0.38 * (ringA + filigree));
  }
  col = mix(col, vec3(1.0, 0.985, 0.94), clamp(core * 0.5 + ringA * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.32, clamp(lum * 0.94, 0.0, 1.0));
}
`;

// ---- 9) 体积能量球（暗影黑洞 / 波导弹 / 月亮之力 / 超新星） ----
const ORB_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uDarkCore;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec3 vNorm;
varying vec3 vView;
varying vec3 vPos;
void main() {
  float ndv = clamp(dot(normalize(vNorm), normalize(vView)), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.45);
  vec3 q = normalize(vPos) * 4.4;
  float n1 = sin(q.x * 2.2 + uTime * 7.0) * cos(q.y * 2.4 - uTime * 6.0 + q.z * 2.0);
  float n2 = cos(q.z * 3.2 - uTime * 8.2) * sin(q.x * 2.8 + q.y * 2.5 + uTime * 5.2);
  float swirl = clamp(0.5 + 0.5 * (n1 * 0.6 + n2 * 0.4), 0.0, 1.0);

  if (uDarkCore > 0.5) {
    vec3 abyss = vec3(0.02, 0.005, 0.05) + uCol1 * (swirl * 0.18);
    vec3 rim = mix(uCol1 * 1.65, uCol2 * 1.85, clamp(swirl * 0.72 + fres * 0.62, 0.0, 1.0));
    vec3 col = mix(abyss, rim, clamp(fres * 1.55 + pow(swirl, 2.8) * 0.38, 0.0, 1.0));
    float a = mix(0.94, 1.0, fres) * uAlpha;
    gl_FragColor = vec4(col, a);
  } else {
    vec3 core = mix(uCol2, vec3(1.0, 0.99, 0.95), 0.72);
    vec3 rim = mix(uCol1, uCol2, swirl);
    vec3 col = mix(core, rim * 1.5, clamp(fres * 1.25 + swirl * 0.30, 0.0, 1.0));
    float a = (0.38 + fres * 0.62) * uAlpha;
    gl_FragColor = vec4(col * (1.08 + fres * 0.85), a);
  }
}
`;

// ---- 10) 立体弯月斩击光刃 & 倾斜星轨环阵 ----
const SLASH_FRAG = /* glsl */ `
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  float arcEnv = sin(vUv.x * 3.14159265);
  float edge = pow(vUv.y, 2.1) * smoothstep(1.0, 0.87, vUv.y);
  float blade = pow(arcEnv, 1.25) * edge;
  float lum = blade * uAlpha;
  if (lum < 0.01) discard;
  vec3 col = mix(uCol1, uCol2, clamp(vUv.y * 1.15, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.99, 0.96), clamp(pow(vUv.y, 3.8) * arcEnv, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.72, clamp(lum, 0.0, 1.0));
}
`;

const ORBIT_RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
void main() {
  float center = exp(-pow((vUv.y - 0.5) * 6.5, 2.0));
  float bead = pow(0.5 + 0.5 * sin(vUv.x * 37.699 - uTime * 12.5), 3.6) * 0.78;
  float lum = center * (0.55 + bead) * uAlpha;
  if (lum < 0.008) discard;
  vec3 col = mix(uCol1, uCol2, clamp(bead + 0.25, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.99, 0.96), clamp(center * bead * 0.95, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.55, clamp(lum, 0.0, 1.0));
}
`;

// ---- 11) 520 颗高速 GPU 必杀星芒爆发微粒着色器 ----
const SKILL_PT_VERT = /* glsl */ `
attribute vec4 aSeed;
attribute vec3 aDir;
uniform float uT;
uniform float uMode; // 0: 爆散星雾, 1: 螺旋龙卷, 2: 冲天烈焰/巨浪, 3: 高压电火花
uniform float uPower;
uniform float uPixelRatio;
varying float vAlpha;
varying float vHeat;
varying float vStar;

void main() {
  float ph = aSeed.x;
  float ang0 = aSeed.y;
  float rNorm = aSeed.z;
  float spd = aSeed.w;
  float bt = clamp((uT - ph * 0.14) / max(0.24, 1.0 - ph * 0.14), 0.0, 1.0);
  float ease = 1.0 - pow(1.0 - bt, 2.85);
  vec3 pos = vec3(0.0);
  vHeat = fract(ph * 4.37 + spd * 0.5);
  vStar = smoothstep(0.60, 0.92, fract(ph * 13.7));

  if (uMode < 0.5) {
    float dist = (0.16 + ease * (1.75 + spd * 1.75)) * uPower;
    pos = aDir * dist + vec3(0.0, bt * (0.52 + rNorm * 0.48), 0.0);
  } else if (uMode < 1.5) {
    float ang = ang0 + bt * (9.5 + spd * 5.2);
    float rad = (0.18 + (0.48 + rNorm * 1.18) * (0.34 + ease * 1.05)) * uPower;
    float y = (0.04 + bt * (1.68 + spd * 1.15)) * uPower;
    pos = vec3(cos(ang) * rad, y, sin(ang) * rad);
  } else if (uMode < 2.5) {
    float ang = ang0 + bt * (3.2 + spd * 2.2);
    float rad = (0.12 + ease * (0.78 + rNorm * 1.25)) * uPower;
    float y = (bt * (2.55 + spd * 1.45) - bt * bt * 1.38) * uPower;
    pos = vec3(cos(ang) * rad, max(0.02, y), sin(ang) * rad);
  } else {
    float jitter = sin(bt * 52.0 + ph * 64.0) * 0.14;
    float dist = (0.16 + ease * (1.85 + spd * 1.55)) * uPower;
    pos = aDir * dist + vec3(jitter, abs(jitter) * 1.7 + bt * 0.44, -jitter);
  }

  float twinkle = 0.48 + 0.52 * sin(uT * 30.0 + ph * 41.0);
  vAlpha = smoothstep(0.0, 0.05, bt) * smoothstep(1.0, 0.24, bt) * twinkle;
  float ptSize = (3.2 + rNorm * 5.4 + vStar * 5.4) * (1.16 - bt * 0.42) * mix(0.92, 1.16, clamp(uPower - 0.6, 0.0, 1.0));
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(ptSize * uPixelRatio * (6.0 / max(1.5, -mv.z)), 1.4, 20.0);
}
`;
const SKILL_PT_FRAG = /* glsl */ `
uniform vec3 uCol1;
uniform vec3 uCol2;
varying float vAlpha;
varying float vHeat;
varying float vStar;
void main() {
  if (vAlpha <= 0.008) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  float core = exp(-d2 * 28.0);
  float halo = exp(-d2 * 4.8) * 0.46;
  float crossStar = (exp(-abs(p.y) * 24.0 - abs(p.x) * 4.2) + exp(-abs(p.x) * 24.0 - abs(p.y) * 4.2)) * 0.72 * vStar;
  float shape = (core + halo + crossStar) * smoothstep(1.0, 0.48, d2);
  vec3 col = mix(uCol1, uCol2, vHeat);
  col = mix(col, vec3(1.0, 0.99, 0.95), clamp(core * 0.90 + crossStar * 0.48, 0.0, 1.0));
  gl_FragColor = vec4(col * shape * vAlpha * 1.85, clamp(shape * vAlpha, 0.0, 1.0));
}
`;

// ---- 12) 神兽降临专属：560 颗强烈 3D 漩涡粒子汇聚 → 落地星爆着色器 ----
const DIVINE_VORTEX_VERT = /* glsl */ `
attribute vec4 aSeed; // x: phase, y: ang0, z: rNorm, w: speed
attribute vec3 aDir;  // 爆发方向
uniform float uTime;  // 0..2.55s
uniform float uPeak;  // 1.12s 汇聚顶点（神兽实体成形爆裂时刻）
uniform float uRadius;
uniform float uHeight;
uniform float uPixelRatio;
varying float vAlpha;
varying float vHeat;
varying float vStar;

void main() {
  float ph = aSeed.x;
  float ang0 = aSeed.y;
  float rNorm = aSeed.z;
  float spd = aSeed.w;
  vHeat = fract(ph * 4.91 + spd * 0.55);
  vStar = smoothstep(0.54, 0.92, fract(ph * 15.3));

  vec3 pos = vec3(0.0);
  float alpha = 0.0;
  float ptSize = 4.0;

  if (uTime < uPeak) {
    // 阶段 A：强烈高速螺旋向心汇聚（由广域星海卷入通天光柱与底座）
    float t0 = ph * 0.28;
    float u = clamp((uTime - t0) / max(0.32, uPeak - t0), 0.0, 1.0);
    float easeIn = 1.0 - pow(1.0 - u, 2.85);
    float spiral = ang0 + (1.0 - easeIn) * (6.2 + spd * 3.8) + uTime * 2.4;
    float rad = mix(uRadius * (2.6 + rNorm * 3.2), uRadius * (0.12 + rNorm * 0.42), easeIn);
    float yStart = 0.35 + rNorm * 4.4 + ph * 1.4;
    float yEnd = 0.12 + ph * uHeight * 0.92;
    float y = mix(yStart, yEnd, easeIn);
    pos = vec3(cos(spiral) * rad, y, sin(spiral) * rad);
    float flash = 1.0 + exp(-pow((uTime - uPeak) * 9.0, 2.0)) * 1.25;
    alpha = smoothstep(0.0, 0.10, u) * flash;
    ptSize = (3.4 + rNorm * 5.2 + vStar * 5.6) * (0.76 + 0.50 * easeIn);
  } else {
    // 阶段 B：神兽实体显现瞬间，所有汇聚粒子化为星爆星雨向四周华丽飞散！
    float bt = clamp((uTime - uPeak) / 1.38, 0.0, 1.0);
    float easeOut = 1.0 - pow(1.0 - bt, 3.0);
    float ang = ang0 + bt * (2.8 + spd * 1.8);
    float rBase = uRadius * (0.14 + rNorm * 0.40);
    vec3 startPos = vec3(cos(ang) * rBase, 0.15 + ph * uHeight * 0.88, sin(ang) * rBase);
    pos = startPos + aDir * (easeOut * (1.85 + spd * 2.15)) + vec3(0.0, bt * 0.55 - bt * bt * 0.42, 0.0);
    float twinkle = 0.52 + 0.48 * sin(uTime * 24.0 + ph * 39.0);
    alpha = smoothstep(1.0, 0.22, bt) * twinkle;
    ptSize = (3.6 + rNorm * 5.6 + vStar * 6.0) * (1.22 - bt * 0.52);
  }

  vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(ptSize * uPixelRatio * (6.2 / max(1.6, -mv.z)), 1.5, 22.0);
}
`;

// ---- 13) 神兽降临通天圣辉光柱着色器（自天穹疾坠而下 + 双频虹彩圣光流纹 + 软边缘无切缝） ----
const SKY_PILLAR_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uDrop;      // 0..1 光柱从天而降的落地进度
uniform float uCoreOnly;  // 1.0: 炽白极细核心柱, 0.0: 宽阔圣辉外旋柱
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
varying vec3 vNorm;
varying vec3 vView;
varying float vWorldY;
void main() {
  // vUv.y: 0(底座) -> 1(天穹顶)；uDrop 从天而降即 vUv.y >= (1.0 - uDrop) 先亮起
  float dropEdge = 1.0 - uDrop;
  float dropMask = smoothstep(dropEdge - 0.06, dropEdge + 0.08, vUv.y);
  float ndv = abs(dot(normalize(vNorm), normalize(vView)));
  float edgeSoft = pow(clamp(ndv, 0.0, 1.0), uCoreOnly > 0.5 ? 2.6 : 1.75);
  float floorFade = smoothstep(0.02, 0.28, vWorldY);
  float topFade = smoothstep(1.0, 0.82, vUv.y);

  float flow = vUv.y * 9.5 + uTime * 13.5; // 向下倾泻的天降流动感！
  float h1 = 0.5 + 0.5 * sin(vUv.x * 18.85 + flow * 2.0);
  float h2 = 0.5 + 0.5 * cos(vUv.x * 31.42 - flow * 3.1 + sin(vUv.y * 16.0));
  float ribbon = pow(h1 * 0.55 + h2 * 0.45, 1.9);
  float core = pow(ndv, 4.5);

  float body = uCoreOnly > 0.5 ? (core * 1.15 + ribbon * 0.35) : (core * 0.55 + ribbon * 0.95);
  float lum = dropMask * edgeSoft * floorFade * topFade * body * uAlpha;
  if (lum < 0.008) discard;

  vec3 prism = 0.5 + 0.5 * cos(vUv.x * 6.28318 + vUv.y * 5.0 - uTime * 3.2 + vec3(0.0, 2.1, 4.2));
  vec3 col = mix(uCol1, uCol2, clamp(ribbon * 1.1, 0.0, 1.0));
  col = mix(col, prism * 1.25, uCoreOnly > 0.5 ? 0.14 : 0.30 * ribbon);
  col = mix(col, vec3(1.0, 0.99, 0.95), clamp(core * (uCoreOnly > 0.5 ? 0.98 : 0.72), 0.0, 1.0));
  gl_FragColor = vec4(col * lum * (uCoreOnly > 0.5 ? 1.55 : 1.28), clamp(lum, 0.0, 1.0));
}
`;

// ---- 6 大神兽专属必杀技着色器（全部严格有机 SDF 裁剪，零方片） ----

// 1) 莱希拉姆 · 涡轮火焰（超音速喷射马赫环 + 青焰炽金双层加力尾焰流！）
const TURBO_JET_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uProgress;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;
varying vec3 vNorm;
varying vec3 vView;
varying float vWorldY;

void main() {
  if (vUv.y > uProgress + 0.02) discard;
  float headFade = 1.0 - smoothstep(max(0.0, uProgress - 0.18), uProgress + 0.02, vUv.y);
  float tailFade = smoothstep(0.0, 0.08, vUv.y);
  float floorFade = smoothstep(0.88, 1.18, vWorldY);
  float ndv = abs(dot(normalize(vNorm), normalize(vView)));
  float edgeSoft = pow(clamp(ndv, 0.0, 1.0), 1.35);

  float flow = vUv.y * 9.5 - uTime * 22.0;
  // 标志性超音速马赫激波菱形环（Mach Shock Diamonds）+ 双层青焰炽金喷流
  float machWave = 0.5 + 0.5 * cos(vUv.y * 28.0 - uTime * 24.0);
  float diamond = pow(machWave, 2.4) * pow(ndv, 0.85);
  float spiral = 0.5 + 0.5 * sin(vUv.x * 18.85 + flow * 2.2);
  float turb = 0.5 + 0.5 * cos(vUv.x * 31.42 - flow * 3.1);
  float core = pow(ndv, 2.2);

  float lum = (core * 1.05 + diamond * 1.35 + (0.35 + spiral * turb) * 0.72) * edgeSoft * headFade * tailFade * floorFade * uAlpha;
  if (lum < 0.01) discard;

  vec3 azure = vec3(0.16, 0.74, 1.0);
  vec3 goldFire = vec3(1.0, 0.62, 0.12);
  vec3 col = mix(azure, goldFire, clamp(diamond * 0.88 + spiral * 0.45, 0.0, 1.0));
  col = mix(col, vec3(0.95, 0.99, 1.0), clamp(core * 0.48 + diamond * 0.42, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.28, clamp(lum, 0.0, 1.0));
}
`;

// 2) 梦幻 · 精神强念（清晰锐利的虹彩粉紫青念力冲击波环，中空透亮不糊白）
const PSYCHIC_WAVE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uPhase;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  // 纤细高辨识度的念力共鸣波纹环（中空透视，层层穿梭感极强！）
  float wobble = 0.032 * sin(ang * 5.0 - uTime * 8.0 + uPhase * 3.0) + 0.018 * cos(ang * 9.0 + uTime * 6.0);
  float rr = r + wobble;
  float mainRing = exp(-pow((rr - 0.78) / 0.042, 2.0));
  float subRing1 = exp(-pow((rr - 0.54) / 0.028, 2.0)) * 0.68;
  float subRing2 = exp(-pow((rr - 0.34) / 0.022, 2.0)) * 0.42;
  float starArc = pow(0.5 + 0.5 * cos(ang * 6.0 + uTime * 4.0), 5.0) * mainRing * 0.55;

  float edgeOut = smoothstep(1.0, 0.86, r);
  float lum = (mainRing * 0.92 + subRing1 + subRing2 + starArc) * edgeOut * uAlpha;
  if (lum < 0.012) discard;

  vec3 irid = 0.5 + 0.5 * cos(ang * 2.0 + r * 7.0 - uTime * 4.5 + vec3(0.0, 1.9, 3.8));
  vec3 col = mix(uCol1, uCol2, clamp(subRing1 * 1.2 + 0.5 * sin(ang * 3.0 + uTime * 3.0), 0.0, 1.0));
  col = mix(col, irid * 1.15, 0.42);
  col = mix(col, vec3(1.0, 0.90, 0.98), clamp(mainRing * 0.38, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 0.86, clamp(lum, 0.0, 1.0));
}
`;

// 3) 比克提尼 · 胜利之星（高对比炽金朱红五芒星徽章 + 圣炎胜利“V”双翼！）
const VICTORY_STAR_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uScalePulse;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

float sdSeg2D(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

// 精准 5 角星 SDF
float sdStar5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  // 中央耀金五芒胜利之星（清晰描边 + 内嵌星纹，绝不过曝白团）
  float rot = sin(uTime * 2.6) * 0.12;
  float cs = cos(rot), sn = sin(rot);
  vec2 sp = mat2(cs, -sn, sn, cs) * (p - vec2(0.0, 0.08));
  float starD = sdStar5(vec2(sp.x, -sp.y), 0.44 * uScalePulse, 0.42);
  float starFill = smoothstep(0.022, -0.020, starD) * 0.42;
  float starRim = exp(-abs(starD) * 34.0) * 1.15;
  float innerStar = exp(-abs(sdStar5(vec2(sp.x, -sp.y), 0.24 * uScalePulse, 0.42)) * 42.0) * 0.72;
  float starAura = exp(-max(starD, 0.0) * 10.5) * 0.34;

  // 标志性比克提尼烈焰 “V” 型胜利双翼（高辨识度朱红金焰双翼对称向上扬起）
  vec2 vp = vec2(abs(p.x), p.y);
  float vCurve = sdSeg2D(vp, vec2(0.0, -0.58), vec2(0.36, -0.10));
  float vTip = sdSeg2D(vp, vec2(0.36, -0.10), vec2(0.84, 0.62));
  float vBranch = sdSeg2D(vp, vec2(0.28, -0.22), vec2(0.88, 0.24));
  float vDist = min(min(vCurve, vTip), vBranch);
  float flameFlicker = 0.015 * sin(vp.y * 24.0 - uTime * 16.0) + 0.010 * cos(vp.x * 20.0 + uTime * 11.0);
  float vWingCore = exp(-max(0.0, vDist + flameFlicker) * 26.0) * 1.05;
  float vWingGlow = exp(-max(0.0, vDist) * 8.5) * 0.36;

  // 精雕胜利光轮 + 10 道细锐太阳光辉
  float halo = exp(-pow((r - 0.62) / 0.024, 2.0)) * 0.62;
  float rays = pow(0.5 + 0.5 * cos(ang * 10.0 - uTime * 3.8), 10.0) * smoothstep(0.96, 0.26, r) * 0.34;

  float edgeFade = smoothstep(1.0, 0.84, r);
  float lum = (starFill + starRim + innerStar + starAura + vWingCore + vWingGlow + halo + rays) * edgeFade * uAlpha;
  if (lum < 0.014) discard;

  vec3 col = mix(uCol1, uCol2, clamp(starRim * 0.85 + innerStar * 0.75 + halo * 0.55, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.96, 0.76), clamp(starRim * 0.45 + vWingCore * 0.28, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 0.84, clamp(lum, 0.0, 1.0));
}
`;

// 4) 骑拉帝纳 · 龙爪（三道锋锐分明的巨型深渊猩红紫炎龙爪痕！）
const CLAW_SLASH_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uProgress;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

void main() {
  vec2 p = vec2(vUv.x * 2.0 - 1.0, vUv.y * 2.0 - 1.0);
  float sweepMask = smoothstep(uProgress + 0.05, uProgress - 0.08, vUv.x);
  if (sweepMask < 0.005) discard;

  // 优雅猛兽抓弧 + 3 道间距清晰分明的锋利龙爪
  float arc = -0.20 * (1.0 - p.x * p.x);
  float taper = smoothstep(0.0, 0.20, vUv.x) * smoothstep(1.0, 0.66, vUv.x);
  float jagged = 0.014 * sin(p.x * 28.0 - uTime * 14.0) + 0.009 * cos(p.x * 46.0 + uTime * 9.0);

  float d1 = abs((p.y - arc - 0.50) + jagged) / max(0.05, taper * 0.78);
  float d2 = abs((p.y - arc       ) - jagged * 0.9) / max(0.05, taper * 0.98);
  float d3 = abs((p.y - arc + 0.50) + jagged * 1.1) / max(0.05, taper * 0.78);

  float m1 = smoothstep(0.06, 0.22, vUv.x) * smoothstep(0.94, 0.72, vUv.x);
  float m2 = smoothstep(0.0,  0.14, vUv.x) * smoothstep(1.0,  0.78, vUv.x);
  float m3 = smoothstep(0.08, 0.24, vUv.x) * smoothstep(0.92, 0.70, vUv.x);

  float c1 = exp(-d1 * 20.0) * m1;
  float c2 = exp(-d2 * 18.0) * m2;
  float c3 = exp(-d3 * 20.0) * m3;
  float g1 = exp(-d1 * 7.5) * m1 * 0.36;
  float g2 = exp(-d2 * 7.0) * m2 * 0.42;
  float g3 = exp(-d3 * 7.5) * m3 * 0.36;

  float core = clamp(c1 + c2 + c3, 0.0, 1.2);
  float glow = clamp(g1 + g2 + g3, 0.0, 0.85);
  float tipFlare = exp(-pow((vUv.x - uProgress) / 0.09, 2.0)) * (c1 + c2 + c3) * 0.95;

  float lum = (core * 0.96 + glow * 0.62 + tipFlare) * sweepMask * uAlpha;
  if (lum < 0.015) discard;

  // 深渊冥紫外焰 + 炽烈猩红爪锋 + 极细亮粉白核心
  vec3 col = mix(uCol2, uCol1, clamp(core * 0.85 + 0.25, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.82, 0.90), clamp(core * 0.42 + tipFlare * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 0.88, clamp(lum, 0.0, 1.0));
}
`;

// 5A) 凤王 · 神鸟猛击（根根分明、色彩华丽的虹彩圣金凤凰双翼展开 SDF！）
const PHOENIX_WING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uSpread;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float flap = 0.055 * sin(uTime * 7.5 - abs(p.x) * 3.8);
  vec2 wp = vec2(abs(p.x) / max(0.22, uSpread), (p.y + 0.14 - flap * abs(p.x)) * 1.18);
  if (wp.x > 1.02 || abs(wp.y) > 1.02) discard;

  // 优雅上扬的凤凰主翼脊线 y = spine(x)
  float spine = -0.32 + 0.90 * pow(clamp(wp.x, 0.0, 1.0), 0.72) - 0.18 * wp.x * wp.x;
  float wingWidth = 0.24 * smoothstep(0.04, 0.24, wp.x) * smoothstep(1.0, 0.60, wp.x);
  // 根根分明的圣金飞羽轮廓（扇形羽尖雕刻 + 羽间暗缝对比）
  float featherGap = pow(0.5 + 0.5 * sin(wp.x * 38.0 - wp.y * 10.0), 1.8);
  float topEdge = spine + wingWidth * 0.46;
  float botEdge = spine - wingWidth * 1.15 - 0.08 * featherGap * smoothstep(0.16, 0.88, wp.x);

  float insideTop = smoothstep(topEdge + 0.045, topEdge - 0.025, wp.y);
  float insideBot = smoothstep(botEdge - 0.06, botEdge + 0.04, wp.y);
  float wingBody = insideTop * insideBot * smoothstep(0.04, 0.14, wp.x) * smoothstep(1.0, 0.86, wp.x);

  // 清晰翅脊金脉 + 羽翎层次纹路
  float spineGlow = exp(-abs(wp.y - spine) * 22.0) * smoothstep(0.02, 0.14, wp.x) * smoothstep(0.98, 0.68, wp.x);
  float plumes = pow(0.5 + 0.5 * sin(wp.x * 42.0 - wp.y * 14.0 - uTime * 3.2), 2.8) * wingBody;
  float chest = exp(-length(p * vec2(2.6, 2.2) + vec2(0.0, 0.26)) * 5.2) * 0.62;

  float lum = (wingBody * (0.36 + 0.52 * featherGap) + plumes * 0.54 + spineGlow * 0.88 + chest) * uAlpha;
  if (lum < 0.015) discard;

  // 凤王七彩虹光羽尖 + 朱红炽金羽衣（饱和绚丽不过曝！）
  vec3 rainbow = 0.5 + 0.5 * cos(wp.x * 7.2 - wp.y * 3.4 - uTime * 3.0 + vec3(0.0, 2.05, 4.1));
  vec3 col = mix(uCol1, uCol2, clamp(plumes * 0.78 + spineGlow * 0.62, 0.0, 1.0));
  col = mix(col, rainbow * 1.25, smoothstep(0.38, 0.90, wp.x) * 0.52);
  col = mix(col, vec3(1.0, 0.95, 0.78), clamp(spineGlow * 0.45 + chest * 0.42, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 0.82, clamp(lum, 0.0, 1.0));
}
`;

// 5B) 凤王 · 虹彩圣羽（尖细发光翎毛 SDF，零方片）
const FEATHER_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float bend = 0.14 * sin(p.y * 2.8);
  float x = (p.x - bend) / max(0.04, 0.34 * (1.0 - p.y * p.y) * smoothstep(-1.0, -0.55, p.y));
  float mask = smoothstep(1.0, 0.45, abs(x)) * smoothstep(1.0, 0.72, abs(p.y));
  if (mask < 0.01) discard;
  float shaft = exp(-abs(p.x - bend) * 28.0) * smoothstep(0.95, 0.1, abs(p.y));
  float barbs = 0.65 + 0.35 * sin(p.y * 28.0 - abs(p.x) * 16.0);
  float lum = (mask * barbs * 0.72 + shaft * 0.95) * uAlpha;
  vec3 rainbow = 0.5 + 0.5 * cos(p.y * 4.2 + uTime * 4.0 + vec3(0.0, 2.1, 4.2));
  vec3 col = mix(uCol1, uCol2, clamp(p.y * 0.5 + 0.5, 0.0, 1.0));
  col = mix(col, rainbow * 1.2, 0.45);
  col = mix(col, vec3(1.0, 0.98, 0.88), clamp(shaft * 0.68, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 1.05, clamp(lum, 0.0, 1.0));
}
`;

// 6) 洛奇亚 · 空气斩（纤薄极锐的银青空气动力学弯月风刃 + 丝缕气流拖尾！）
const AIR_SLASH_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  // 纤细锐利的空气动力弯月刃（两个大偏心圆相减，细长月牙轮廓绝不发胖）
  float rOuter = length(p - vec2(-0.14, 0.0));
  float rInner = length(p - vec2(-0.34, 0.0));
  float crescent = smoothstep(0.84, 0.76, rOuter) * smoothstep(0.62, 0.74, rInner) * smoothstep(-0.22, 0.24, p.x);

  // 剃刀般锋利的超音速银白刃口前缘
  float leadingEdge = exp(-abs(rOuter - 0.80) * 44.0) * smoothstep(-0.08, 0.40, p.x) * smoothstep(0.92, 0.52, abs(p.y));
  // 细腻的高速气流丝缕尾迹（低密度不糊白）
  float wakeEnvelope = smoothstep(0.82, 0.68, rOuter) * smoothstep(-0.88, 0.24, p.x) * smoothstep(0.85, 0.22, abs(p.y));
  float streaks = pow(0.5 + 0.5 * sin(p.y * 32.0 + p.x * 10.0 - uTime * 20.0), 4.0) * wakeEnvelope * smoothstep(0.72, -0.35, p.x);

  float lum = (leadingEdge * 1.15 + crescent * 0.66 + streaks * 0.34) * uAlpha;
  if (lum < 0.014) discard;

  vec3 col = mix(uCol1, uCol2, clamp(crescent * 0.55 + leadingEdge * 0.75, 0.0, 1.0));
  col = mix(col, vec3(0.92, 0.99, 1.0), clamp(leadingEdge * 0.75, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 0.86, clamp(lum, 0.0, 1.0));
}
`;

// 7) 捷克罗姆 · 雷击（兆级电压深黑雷霆风暴力场 + 8 道高频锯齿苍蓝龙雷电弧！）
const BOLT_STRIKE_FIELD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uCol1;
uniform vec3 uCol2;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  // 高压苍蓝电磁外环 + 锯齿状动态闪电折线
  float jitter = 0.045 * sin(ang * 14.0 + uTime * 28.0) + 0.025 * cos(ang * 23.0 - uTime * 36.0);
  float rr = r + jitter * smoothstep(0.18, 0.85, r);
  float outerArc = exp(-pow((rr - 0.76) / 0.045, 2.0)) * 1.10;
  float innerArc = exp(-pow((rr - 0.48) / 0.032, 2.0)) * 0.85;

  // 8 道从雷暴核放射出的锯齿龙雷电弧
  float spokeAngle = ang + 0.14 * sin(r * 18.0 - uTime * 30.0) + 0.08 * cos(r * 29.0 + uTime * 22.0);
  float spokes = pow(0.5 + 0.5 * cos(spokeAngle * 8.0), 14.0) * smoothstep(0.96, 0.25, r) * smoothstep(0.12, 0.28, r);
  float coreRim = exp(-pow((r - 0.28) / 0.055, 2.0)) * 0.90;

  float edgeFade = smoothstep(1.0, 0.82, r);
  float lum = (outerArc + innerArc + spokes * 1.35 + coreRim) * edgeFade * uAlpha;
  if (lum < 0.014) discard;

  vec3 deepIndigo = vec3(0.08, 0.26, 0.92);
  vec3 col = mix(deepIndigo, uCol1, clamp(innerArc + spokes * 0.85, 0.0, 1.0));
  col = mix(col, uCol2, clamp(outerArc * 0.55 + spokes * 0.75 + coreRim * 0.45, 0.0, 1.0));
  col = mix(col, vec3(0.94, 0.99, 1.0), clamp(spokes * 0.55, 0.0, 1.0));
  gl_FragColor = vec4(col * lum * 0.92, clamp(lum, 0.0, 1.0));
}
`;

function createBoltRibbon(segs) {
  const vCount = (segs + 1) * 2;
  const pos = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const v = i / segs;
    uvs[i * 4 + 0] = 0; uvs[i * 4 + 1] = v;
    uvs[i * 4 + 2] = 1; uvs[i * 4 + 3] = v;
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return { geo, pos };
}

const _pts = [];
const _dir = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _side = new THREE.Vector3();

function updateBoltRibbon(bolt, camPos, jitter, width, seed) {
  const { pos, segs, startPt, endPt, arcLift } = bolt;
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s / 4294967296) * 2 - 1; };
  while (_pts.length <= segs) _pts.push(new THREE.Vector3());
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const env = Math.sin(t * Math.PI);
    _pts[i].set(
      startPt.x + (endPt.x - startPt.x) * t + rnd() * jitter * env,
      startPt.y + (endPt.y - startPt.y) * t + rnd() * jitter * env + env * arcLift,
      startPt.z + (endPt.z - startPt.z) * t + rnd() * jitter * env,
    );
  }
  for (let i = 0; i <= segs; i++) {
    const cur = _pts[i];
    const prev = _pts[Math.max(0, i - 1)];
    const next = _pts[Math.min(segs, i + 1)];
    _dir.subVectors(next, prev);
    if (_dir.lengthSq() < 1e-6) _dir.set(0, 1, 0);
    else _dir.normalize();
    _toCam.subVectors(camPos, cur).normalize();
    _side.crossVectors(_dir, _toCam);
    if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
    else _side.normalize();
    const t = i / segs;
    const halfW = width * (0.42 + 0.58 * Math.sin(t * Math.PI));
    const o = i * 6;
    pos[o + 0] = cur.x - _side.x * halfW;
    pos[o + 1] = cur.y - _side.y * halfW;
    pos[o + 2] = cur.z - _side.z * halfW;
    pos[o + 3] = cur.x + _side.x * halfW;
    pos[o + 4] = cur.y + _side.y * halfW;
    pos[o + 5] = cur.z + _side.z * halfW;
  }
  bolt.geo.attributes.position.needsUpdate = true;
}

function remapRingUv(geo, rIn, rOut, thetaLen) {
  const posAttr = geo.attributes.position;
  const uvAttr = geo.attributes.uv;
  for (let k = 0; k < posAttr.count; k++) {
    const x = posAttr.getX(k);
    const y = posAttr.getY(k);
    const r = Math.hypot(x, y);
    const a = Math.atan2(y, x);
    const an = (a < 0 ? a + Math.PI * 2 : a) / Math.max(1e-4, thetaLen);
    uvAttr.setXY(k, clamp(an), clamp((r - rIn) / Math.max(1e-4, rOut - rIn)));
  }
}

export class SkillVfxManager {
  constructor(gameScene) {
    this.gs = gameScene;
    this.active = [];
    this.flashLight = new THREE.PointLight(0xffffff, 0, 12.0, 1.5);
    this.flashLight.position.set(0, 1.5, 0);
    this.gs.scene.add(this.flashLight);
  }

  cast({ fromWorld, toWorld, skill, power = 1.0 }) {
    if (!skill || !fromWorld || !toWorld) return;
    const col1 = new THREE.Color(skill.c1 || '#ffd866');
    const col2 = new THREE.Color(skill.c2 || '#ffffff');
    const kind = skill.kind || 'psychic';
    const root = new THREE.Group();
    root.renderOrder = 26;
    this.gs.scene.add(root);

    const geos = [];
    const mats = [];
    const trackG = (g) => { geos.push(g); return g; };
    const trackM = (m) => { mats.push(m); return m; };

    const from = fromWorld.clone();
    const to = toWorld.clone();
    const dur = 1.58 + (power - 1) * 0.25;
    const impactAt = 0.22;
    const pCount = this.gs.isMobile ? 280 : 520;

    // ---- 1) 520 颗高速 GPU 必杀星芒爆发微粒 ----
    const ptPos = new Float32Array(pCount * 3);
    const ptSeed = new Float32Array(pCount * 4);
    const ptDir = new Float32Array(pCount * 3);
    let rng = ((Date.now() ^ (skill.id * 9973)) >>> 0) || 12345;
    const nextR = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
    for (let i = 0; i < pCount; i++) {
      ptSeed[i * 4 + 0] = nextR();
      ptSeed[i * 4 + 1] = nextR() * Math.PI * 2;
      ptSeed[i * 4 + 2] = nextR();
      ptSeed[i * 4 + 3] = nextR();
      const th = nextR() * Math.PI * 2;
      const ph = (nextR() - 0.18) * Math.PI * 0.72;
      ptDir[i * 3 + 0] = Math.cos(th) * Math.cos(ph);
      ptDir[i * 3 + 1] = Math.abs(Math.sin(ph)) * 0.92 + 0.14;
      ptDir[i * 3 + 2] = Math.sin(th) * Math.cos(ph);
    }
    const ptGeo = trackG(new THREE.BufferGeometry());
    ptGeo.setAttribute('position', new THREE.BufferAttribute(ptPos, 3));
    ptGeo.setAttribute('aSeed', new THREE.BufferAttribute(ptSeed, 4));
    ptGeo.setAttribute('aDir', new THREE.BufferAttribute(ptDir, 3));
    const ptMode = (kind === 'leaf' || kind === 'hydro' || kind === 'fairy' || kind === 'mewPsychic' || kind === 'airSlash') ? 1
      : (kind === 'flame' || kind === 'sacred' || kind === 'splash' || kind === 'turboblaze' || kind === 'victoryStar' || kind === 'skyAttack') ? 2
      : (kind === 'bolt' || kind === 'boltStrike') ? 3 : 0;
    const ptUniforms = {
      uT: { value: 0 }, uMode: { value: ptMode }, uPower: { value: power },
      uPixelRatio: { value: this.gs.pixelRatio },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const ptMat = trackM(new THREE.ShaderMaterial({
      vertexShader: SKILL_PT_VERT, fragmentShader: SKILL_PT_FRAG, uniforms: ptUniforms,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    const pts = new THREE.Points(ptGeo, ptMat);
    pts.position.copy(to);
    pts.frustumCulled = false;
    pts.renderOrder = 35;
    root.add(pts);

    // ---- 2) 双重地面必杀冲击波法阵（主波 + 0.14s 延迟二段共振巨环） ----
    const ringKind = (kind === 'bolt' || kind === 'boltStrike') ? 1
      : (kind === 'hydro' || kind === 'ice' || kind === 'splash' || kind === 'airSlash') ? 2
      : (kind === 'shadow' || kind === 'dragonClaw') ? 3
      : (kind === 'sacred' || kind === 'psychic' || kind === 'fairy' || kind === 'mewPsychic' || kind === 'victoryStar' || kind === 'skyAttack' || kind === 'turboblaze') ? 4 : 0;
    const rings = [];
    for (let k = 0; k < 2; k++) {
      const rU = {
        uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: k === 0 ? 1.0 : 0.78 },
        uKind: { value: ringKind },
        uCol1: { value: (k === 0 ? col1 : col2).clone() },
        uCol2: { value: (k === 0 ? col2 : col1).clone() },
      };
      const rMat = trackM(new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT, fragmentShader: RING_FRAG, uniforms: rU,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      const sz = (k === 0 ? 3.25 : 3.75) * power;
      const rMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(sz, sz)), rMat);
      rMesh.rotation.x = -Math.PI / 2;
      rMesh.position.set(to.x, to.y + 0.03 + k * 0.015, to.z);
      rMesh.renderOrder = 28 + k;
      root.add(rMesh);
      rings.push({ mesh: rMesh, uniforms: rU, delay: k * 0.14 });
    }

    // ---- 3) 3D 立体能量冲击穹顶（横扫整张星盘牌桌的半球冲击壳！） ----
    const domeGeo = trackG(new THREE.SphereGeometry(1.0, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.52));
    const domeUniforms = {
      uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: 1.0 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const domeMat = trackM(new THREE.ShaderMaterial({
      vertexShader: ORB_VERT, fragmentShader: SHOCK_DOME_FRAG, uniforms: domeUniforms,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    domeMesh.position.set(to.x, to.y + 0.01, to.z);
    domeMesh.scale.setScalar(0.01);
    domeMesh.renderOrder = 30;
    root.add(domeMesh);

    // ---- 4) 命中瞬间八芒星爆十字眩光（电影级必杀爆发视觉中心！） ----
    const flareUniforms = {
      uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: 1.0 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const flareMat = trackM(new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: STAR_FLARE_FRAG, uniforms: flareUniforms,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    const flareSize = 3.2 * power;
    const flareMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(flareSize * 1.45, flareSize)), flareMat);
    flareMesh.position.set(to.x, to.y + 0.34, to.z);
    flareMesh.renderOrder = 36;
    root.add(flareMesh);

    // ---- 5) 桌心精密元素蓄力法阵（0s 瞬间亮起，引出必杀蓄力仪式感！） ----
    const sigilUniforms = {
      uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: 0.92 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const sigilMat = trackM(new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: SIGIL_FRAG, uniforms: sigilUniforms,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    const sigilMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(2.35 * power, 2.35 * power)), sigilMat);
    sigilMesh.rotation.x = -Math.PI / 2;
    sigilMesh.position.set(to.x, to.y + 0.04, to.z);
    sigilMesh.renderOrder = 29;
    root.add(sigilMesh);

    const custom = {
      bolts: [], beam: null, orb: null, slashes: [], orbitRings: [],
      meteors: [], sprites: [], spires: [], pillar: null,
      divine: {
        turboJet: null, turboRings: [],
        psychicWaves: [],
        victoryCrest: null,
        clawSlashes: [],
        phoenixWings: null, feathers: [],
        airBlades: [],
        boltField: null,
      },
    };

    // ---- A) 雷电大招（十万伏特 / 伏特攻击）：9 道巨型等离⼦闪电带 + 天穹落雷 + 桌表爬行雷弧 ----
    if (kind === 'bolt') {
      const segs = 16;
      const midPt = from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 0.45, 0));
      const configs = [
        { start: from.clone(), end: to.clone(), w: 0.20 * power, jitter: 0.26, lift: 0.24 },
        { start: from.clone(), end: to.clone(), w: 0.11 * power, jitter: 0.38, lift: 0.34 },
        { start: midPt, end: to.clone().add(new THREE.Vector3(-0.65, 0.06, 0.32)), w: 0.075 * power, jitter: 0.28, lift: 0.12 },
        { start: midPt, end: to.clone().add(new THREE.Vector3(0.65, 0.06, -0.28)), w: 0.075 * power, jitter: 0.28, lift: 0.12 },
        // 天穹三道巨雷贯地
        { start: new THREE.Vector3(to.x, to.y + 4.4, to.z - 0.12), end: new THREE.Vector3(to.x, to.y + 0.04, to.z), w: 0.26 * power, jitter: 0.30, lift: 0.0 },
        { start: new THREE.Vector3(to.x - 0.58, to.y + 4.1, to.z + 0.14), end: new THREE.Vector3(to.x - 0.22, to.y + 0.04, to.z + 0.10), w: 0.12 * power, jitter: 0.36, lift: 0.0 },
        { start: new THREE.Vector3(to.x + 0.58, to.y + 4.2, to.z - 0.10), end: new THREE.Vector3(to.x + 0.24, to.y + 0.04, to.z - 0.08), w: 0.12 * power, jitter: 0.36, lift: 0.0 },
        // 桌面表层电弧放射
        { start: to.clone().add(new THREE.Vector3(0, 0.08, 0)), end: to.clone().add(new THREE.Vector3(-1.35 * power, 0.08, 0.45)), w: 0.08 * power, jitter: 0.22, lift: 0.18 },
        { start: to.clone().add(new THREE.Vector3(0, 0.08, 0)), end: to.clone().add(new THREE.Vector3(1.35 * power, 0.08, 0.42)), w: 0.08 * power, jitter: 0.22, lift: 0.18 },
      ];
      configs.forEach((cfg, idx) => {
        const { geo, pos } = createBoltRibbon(segs);
        trackG(geo);
        const uniforms = { uAlpha: { value: 0 }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
        const mat = trackM(new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: BOLT_FRAG, uniforms,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }));
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 34;
        root.add(mesh);
        custom.bolts.push({
          mesh, geo, pos, uniforms, segs,
          startPt: cfg.start, endPt: cfg.end,
          width: cfg.w, jitter: cfg.jitter, arcLift: cfg.lift,
          seed: 1009 + idx * 7919,
        });
      });
    }

    // ---- B) 螺旋高能主光束（火焰 / 圣炎 / 水炮 / 仙子 / 钢 / 飞叶） ----
    if (['flame', 'sacred', 'hydro', 'fairy', 'steel', 'leaf'].includes(kind)) {
      const delta = to.clone().sub(from);
      const len = Math.max(0.5, delta.length());
      const radius = (kind === 'sacred' ? 0.26 : kind === 'hydro' ? 0.24 : 0.20) * power;
      const beamGeo = trackG(new THREE.CylinderGeometry(radius * 0.62, radius * 1.12, len, 24, 12, true));
      beamGeo.translate(0, len * 0.5, 0);
      const beamUniforms = {
        uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 0 },
        uStyle: { value: kind === 'hydro' ? 1 : (kind === 'fairy' ? 2 : 0) },
        uFloorFade: { value: 0.0 },
        uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
      };
      const beamMat = trackM(new THREE.ShaderMaterial({
        vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: beamUniforms,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
      }));
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.copy(from);
      beamMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize());
      beamMesh.renderOrder = 31;
      root.add(beamMesh);
      custom.beam = { mesh: beamMesh, uniforms: beamUniforms };
    }

    // ---- C) 冲天必杀涡旋能量柱（神圣之火 / 青焰 / 爆烈燃焰 / 绝对零度 / 终极水溅跃 / 飞叶风暴 / 气旋攻击） ----
    if (['sacred', 'ice', 'splash', 'flame', 'leaf', 'hydro'].includes(kind)) {
      const pH = (kind === 'sacred' ? 3.2 : 2.65) * power;
      const pR = (kind === 'splash' || kind === 'leaf' ? 0.52 : 0.38) * power;
      const pilGeo = trackG(new THREE.CylinderGeometry(pR * 1.32, pR * 0.42, pH, 28, 12, true));
      pilGeo.translate(0, pH * 0.5, 0);
      const pilUniforms = {
        uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 1 },
        uStyle: { value: kind === 'ice' || kind === 'splash' || kind === 'hydro' ? 1 : 0 },
        uFloorFade: { value: 1.0 },
        uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
      };
      const pilMat = trackM(new THREE.ShaderMaterial({
        vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: pilUniforms,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
      }));
      const pilMesh = new THREE.Mesh(pilGeo, pilMat);
      pilMesh.position.set(to.x, to.y + 0.02, to.z);
      pilMesh.renderOrder = 30;
      root.add(pilMesh);
      custom.pillar = { mesh: pilMesh, uniforms: pilUniforms };
    }

    // ---- D) 必杀能量核球（暗影黑洞 / 波导弹 / 创世超新星 / 月亮之力 / 爆裂拳） ----
    if (['shadow', 'aura', 'psychic', 'fairy', 'rock'].includes(kind)) {
      const orbGeo = trackG(new THREE.SphereGeometry(0.36 * power, 36, 26));
      const orbUniforms = {
        uTime: { value: 0 }, uAlpha: { value: 1 },
        uDarkCore: { value: kind === 'shadow' ? 1.0 : 0.0 },
        uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
      };
      const orbMat = trackM(new THREE.ShaderMaterial({
        vertexShader: ORB_VERT, fragmentShader: ORB_FRAG, uniforms: orbUniforms,
        transparent: true,
        blending: kind === 'shadow' ? THREE.NormalBlending : THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const orbMesh = new THREE.Mesh(orbGeo, orbMat);
      orbMesh.position.copy(from);
      orbMesh.renderOrder = 32;
      root.add(orbMesh);
      custom.orb = { mesh: orbMesh, uniforms: orbUniforms };
    }

    // ---- D2) 巨型交叉立体弯月斩击光刃（暗影 / 钢 / 叶刃 / 龙 / 神圣 / 火焰） ----
    if (['shadow', 'steel', 'leaf', 'dragon', 'sacred', 'flame'].includes(kind)) {
      const count = kind === 'shadow' ? 5 : 3;
      for (let i = 0; i < count; i++) {
        const rIn = (0.50 + (i % 2) * 0.14) * power;
        const rOut = rIn + 0.44 * power;
        const tLen = Math.PI * 1.24;
        const sGeo = trackG(new THREE.RingGeometry(rIn, rOut, 32, 1, 0, tLen));
        remapRingUv(sGeo, rIn, rOut, tLen);
        const sUniforms = { uAlpha: { value: 0 }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
        const sMat = trackM(new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: SLASH_FRAG, uniforms: sUniforms,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }));
        const sMesh = new THREE.Mesh(sGeo, sMat);
        sMesh.position.set(to.x, to.y + 0.44 + (i % 3) * 0.16, to.z);
        sMesh.rotation.set(Math.PI * (0.28 + i * 0.22), i * 1.12, (i % 2 ? -0.58 : 0.58));
        sMesh.renderOrder = 33;
        root.add(sMesh);
        custom.slashes.push({ mesh: sMesh, uniforms: sUniforms, delay: 0.12 + i * 0.08, spin: (i % 2 ? 1 : -1) * 6.8 });
      }
    }

    // ---- D3) 三重嵌套星轨环阵（超能 / 妖精 / 波导 / 神圣 / 雷电） ----
    if (['psychic', 'fairy', 'aura', 'sacred', 'bolt'].includes(kind)) {
      const rCount = kind === 'bolt' ? 2 : 3;
      for (let i = 0; i < rCount; i++) {
        const rIn = (0.62 + i * 0.30) * power;
        const rOut = rIn + 0.16 * power;
        const oGeo = trackG(new THREE.RingGeometry(rIn, rOut, 56, 1, 0, Math.PI * 2));
        remapRingUv(oGeo, rIn, rOut, Math.PI * 2);
        const oUniforms = { uTime: { value: 0 }, uAlpha: { value: 0 }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
        const oMat = trackM(new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: ORBIT_RING_FRAG, uniforms: oUniforms,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }));
        const oMesh = new THREE.Mesh(oGeo, oMat);
        oMesh.position.set(to.x, to.y + 0.48, to.z);
        oMesh.rotation.set(Math.PI * (0.30 + i * 0.20), i * 0.92, i % 2 === 0 ? 0.46 : -0.52);
        oMesh.renderOrder = 32;
        root.add(oMesh);
        custom.orbitRings.push({ mesh: oMesh, uniforms: oUniforms, spin: (i % 2 === 0 ? 1 : -1) * (3.6 + i * 0.7) });
      }
    }

    // ---- E) 龙系流星群 / 钢系彗星拳：9 颗连发柔边尾焰陨星群 ----
    if (kind === 'dragon' || kind === 'steel') {
      const count = kind === 'dragon' ? 9 : 7;
      for (let i = 0; i < count; i++) {
        const grp = new THREE.Group();
        const mLen = 1.85 * power;
        const mGeo = trackG(new THREE.CylinderGeometry(0.02 * power, 0.15 * power, mLen, 16, 6, true));
        mGeo.translate(0, mLen * 0.5, 0);
        const mUniforms = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 1 },
          uStyle: { value: kind === 'steel' ? 1 : 0 }, uFloorFade: { value: 0.0 },
          uCol1: { value: (i % 2 === 0 ? col1 : col2).clone() },
          uCol2: { value: (i % 2 === 0 ? col2 : col1).clone() },
        };
        const mMat = trackM(new THREE.ShaderMaterial({
          vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: mUniforms,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
        }));
        const tailMesh = new THREE.Mesh(mGeo, mMat);
        const headGeo = trackG(new THREE.SphereGeometry(0.14 * power, 16, 12));
        const headUniforms = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uDarkCore: { value: 0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const headMat = trackM(new THREE.ShaderMaterial({
          vertexShader: ORB_VERT, fragmentShader: ORB_FRAG, uniforms: headUniforms,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        const headMesh = new THREE.Mesh(headGeo, headMat);
        grp.add(tailMesh, headMesh);
        const ang = (i / count) * Math.PI * 2 + 0.3;
        const rad = (0.35 + (i % 3) * 0.34) * power;
        const targetPos = new THREE.Vector3(to.x + Math.cos(ang) * rad, to.y + 0.08, to.z + Math.sin(ang) * rad * 0.8);
        const startPos = targetPos.clone().add(new THREE.Vector3((i % 2 ? 1.55 : -1.55), 3.6 + (i % 3) * 0.35, -1.2));
        const dir = targetPos.clone().sub(startPos).normalize();
        grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
        grp.position.copy(startPos);
        grp.renderOrder = 32;
        root.add(grp);
        custom.meteors.push({ mesh: grp, tailUniforms: mUniforms, headUniforms, startPos, targetPos, delay: i * 0.055 });
      }
    }

    // ---- F) 密集有机 SDF 元素精灵群（尖脉飞叶 / 四芒水手里剑 / 晶莹水滴 / 六芒寒霜雪花 / 幽冥鬼火） ----
    if (['leaf', 'hydro', 'ice', 'shadow', 'splash'].includes(kind)) {
      const shapeId = kind === 'leaf' ? 0
        : (kind === 'hydro' && skill.id === 658) ? 1
        : (kind === 'hydro' || kind === 'splash') ? 2
        : (kind === 'ice') ? 3 : 4;
      const count = kind === 'leaf' ? 18 : (shapeId === 1 ? 10 : 14);
      const sz = (shapeId === 1 ? 0.56 : shapeId === 3 ? 0.42 : 0.36) * power;
      const spGeo = trackG(new THREE.PlaneGeometry(sz, sz));
      for (let i = 0; i < count; i++) {
        const spUniforms = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uShape: { value: shapeId },
          uCol1: { value: (i % 2 === 0 ? col1 : col2).clone() },
          uCol2: { value: (i % 2 === 0 ? col2 : col1).clone() },
        };
        const spMat = trackM(new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: ELEMENT_FRAG, uniforms: spUniforms,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }));
        const mesh = new THREE.Mesh(spGeo, spMat);
        mesh.renderOrder = 34;
        root.add(mesh);
        custom.sprites.push({
          mesh, uniforms: spUniforms, shapeId,
          ang0: (i / count) * Math.PI * 2,
          r0: 0.24 + (i % 4) * 0.26,
          yOff: (i % 5) * 0.16,
          spinSign: i % 2 ? 1 : -1,
        });
      }
    }

    // ---- G) 双环立体晶碑破土而出（岩石尖石攻击 / 极寒绝对零度冰峰） ----
    if (kind === 'rock' || kind === 'ice') {
      const count = 12;
      const isIce = kind === 'ice' ? 1.0 : 0.0;
      const spireGeo = trackG(new THREE.ConeGeometry(0.16 * power, 0.96 * power, 5));
      spireGeo.translate(0, 0.42 * power, 0);
      for (let i = 0; i < count; i++) {
        const rUniforms = { uAlpha: { value: 0 }, uIce: { value: isIce }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
        const rMat = trackM(new THREE.ShaderMaterial({
          vertexShader: ORB_VERT, fragmentShader: ROCK_FRAG, uniforms: rUniforms,
          transparent: true, depthWrite: false,
        }));
        const mesh = new THREE.Mesh(spireGeo, rMat);
        const outer = i >= 6;
        const ang = ((i % 6) / 6) * Math.PI * 2 + (outer ? 0.52 : 0.12);
        const rad = (outer ? 1.05 : 0.54) * power;
        mesh.position.set(to.x + Math.cos(ang) * rad, to.y - 0.18, to.z + Math.sin(ang) * rad);
        mesh.rotation.set(Math.sin(ang) * (outer ? 0.42 : 0.26), ang, -Math.cos(ang) * (outer ? 0.42 : 0.26));
        mesh.scale.set(0.85 + (i % 3) * 0.22, 0.01, 0.85 + (i % 3) * 0.22);
        mesh.renderOrder = 31;
        root.add(mesh);
        custom.spires.push({ mesh, uniforms: rUniforms, maxH: (outer ? 1.15 : 0.92) + (i % 3) * 0.28, baseY: to.y, delay: outer ? 0.10 : 0.0 });
      }
    }

    // =========================================================================
    // ---- H) 7 大神兽专属必杀技编排（每只神兽独一无二的标志性大招视觉！） ----
    // =========================================================================
    const divineKinds = ['turboblaze', 'mewPsychic', 'victoryStar', 'dragonClaw', 'skyAttack', 'airSlash', 'boltStrike'];
    if (divineKinds.includes(kind)) {
      const dir = to.clone().sub(from);
      const dist = Math.max(0.5, dir.length());
      const dirNorm = dir.clone().normalize();
      const perpQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirNorm);

      // 1) 莱希拉姆 · 涡轮火焰：超音速马赫环喷射流 + 3 道高速涡轮进气环 + 冲天青金涡旋炎柱 + 火焰火星
      if (kind === 'turboblaze') {
        const jetStart = from.clone().lerp(to, 0.06).add(new THREE.Vector3(0, 0.22, 0));
        const jetEnd = to.clone().add(new THREE.Vector3(0, 0.34, 0));
        const jetDir = jetEnd.clone().sub(jetStart);
        const jetDist = Math.max(0.5, jetDir.length());
        const jetNorm = jetDir.clone().normalize();
        const jetGeo = trackG(new THREE.CylinderGeometry(0.48 * power, 0.22 * power, jetDist, 28, 12, true));
        jetGeo.translate(0, jetDist * 0.5, 0);
        const jetU = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const jetMat = trackM(new THREE.ShaderMaterial({
          vertexShader: BEAM_VERT, fragmentShader: TURBO_JET_FRAG, uniforms: jetU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }));
        const jetMesh = new THREE.Mesh(jetGeo, jetMat);
        jetMesh.position.copy(jetStart);
        jetMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), jetNorm);
        jetMesh.renderOrder = 32;
        root.add(jetMesh);
        custom.divine.turboJet = { mesh: jetMesh, uniforms: jetU };

        // 3 道沿喷射轴分布的高速旋转涡轮等离子环
        const fracs = [0.16, 0.44, 0.72];
        for (let i = 0; i < fracs.length; i++) {
          const rIn = (0.30 + i * 0.14) * power;
          const rOut = rIn + 0.14 * power;
          const trGeo = trackG(new THREE.RingGeometry(rIn, rOut, 48, 1, 0, Math.PI * 2));
          remapRingUv(trGeo, rIn, rOut, Math.PI * 2);
          const trU = {
            uTime: { value: 0 }, uAlpha: { value: 0 },
            uCol1: { value: (i % 2 === 0 ? col1 : col2).clone() },
            uCol2: { value: (i % 2 === 0 ? col2 : col1).clone() },
          };
          const trMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: ORBIT_RING_FRAG, uniforms: trU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const trMesh = new THREE.Mesh(trGeo, trMat);
          trMesh.position.lerpVectors(from, to, fracs[i]);
          trMesh.quaternion.copy(perpQuat);
          trMesh.renderOrder = 33;
          root.add(trMesh);
          custom.divine.turboRings.push({
            mesh: trMesh, uniforms: trU, frac: fracs[i],
            spin: (i % 2 === 0 ? 1 : -1) * (9.5 + i * 2.4),
          });
        }

        // 命中处爆发青金涡轮炎柱
        const pH = 3.2 * power;
        const pR = 0.42 * power;
        const pilGeo = trackG(new THREE.CylinderGeometry(pR * 1.38, pR * 0.40, pH, 28, 12, true));
        pilGeo.translate(0, pH * 0.5, 0);
        const pilU = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 1 },
          uStyle: { value: 0 }, uFloorFade: { value: 1.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const pilMat = trackM(new THREE.ShaderMaterial({
          vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: pilU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
        }));
        const pilMesh = new THREE.Mesh(pilGeo, pilMat);
        pilMesh.position.set(to.x, to.y + 0.02, to.z);
        pilMesh.renderOrder = 30;
        root.add(pilMesh);
        custom.pillar = { mesh: pilMesh, uniforms: pilU, alphaMul: 0.62 };
      }

      // 2) 梦幻 · 精神强念：5 重清晰穿梭的虹彩念力冲击波环隧道 + 玫瑰石英精神核球 + 3 重星轨法阵
      if (kind === 'mewPsychic') {
        const waveGeo = trackG(new THREE.PlaneGeometry(1.75 * power, 1.75 * power));
        for (let i = 0; i < 5; i++) {
          const wU = {
            uTime: { value: 0 }, uAlpha: { value: 0 }, uPhase: { value: i * 1.15 },
            uCol1: { value: (i % 2 === 0 ? col1 : col2).clone() },
            uCol2: { value: (i % 2 === 0 ? col2 : col1).clone() },
          };
          const wMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: PSYCHIC_WAVE_FRAG, uniforms: wU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const wMesh = new THREE.Mesh(waveGeo, wMat);
          wMesh.position.copy(from);
          wMesh.quaternion.copy(perpQuat);
          wMesh.renderOrder = 33 + (i % 3);
          root.add(wMesh);
          custom.divine.psychicWaves.push({
            mesh: wMesh, uniforms: wU,
            delay: i * 0.13, travelDur: 0.68,
            startPos: from.clone(),
            endPos: to.clone().addScaledVector(dirNorm, 0.32),
          });
        }
        // 梦幻粉晶精神球（温润不过曝）
        const orbGeo = trackG(new THREE.SphereGeometry(0.32 * power, 36, 26));
        const orbU = {
          uTime: { value: 0 }, uAlpha: { value: 0.72 }, uDarkCore: { value: 0.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const orbMat = trackM(new THREE.ShaderMaterial({
          vertexShader: ORB_VERT, fragmentShader: ORB_FRAG, uniforms: orbU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        const orbMesh = new THREE.Mesh(orbGeo, orbMat);
        orbMesh.position.copy(from);
        orbMesh.renderOrder = 32;
        root.add(orbMesh);
        custom.orb = { mesh: orbMesh, uniforms: orbU, alphaMul: 0.58 };

        // 3 重悬浮超能星轨环
        for (let i = 0; i < 3; i++) {
          const rIn = (0.64 + i * 0.34) * power;
          const rOut = rIn + 0.11 * power;
          const oGeo = trackG(new THREE.RingGeometry(rIn, rOut, 56, 1, 0, Math.PI * 2));
          remapRingUv(oGeo, rIn, rOut, Math.PI * 2);
          const oU = { uTime: { value: 0 }, uAlpha: { value: 0 }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
          const oMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: ORBIT_RING_FRAG, uniforms: oU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const oMesh = new THREE.Mesh(oGeo, oMat);
          oMesh.position.set(to.x, to.y + 0.56, to.z);
          oMesh.rotation.set(Math.PI * (0.24 + i * 0.22), i * 0.92, i % 2 === 0 ? 0.50 : -0.48);
          oMesh.renderOrder = 32;
          root.add(oMesh);
          custom.orbitRings.push({ mesh: oMesh, uniforms: oU, spin: (i % 2 === 0 ? 1 : -1) * (3.8 + i * 0.7), alphaMul: 0.58 });
        }
      }

      // 3) 比克提尼 · 胜利之星：高辨识度炽金五芒胜利星徽 + 烈焰“V”双翼 + 太阳炎柱
      if (kind === 'victoryStar') {
        const vGeo = trackG(new THREE.PlaneGeometry(2.95 * power, 2.95 * power));
        const vU = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uScalePulse: { value: 1.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const vMat = trackM(new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: VICTORY_STAR_FRAG, uniforms: vU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        }));
        const vMesh = new THREE.Mesh(vGeo, vMat);
        vMesh.position.set(to.x, to.y + 1.02, to.z);
        vMesh.renderOrder = 37;
        root.add(vMesh);
        custom.divine.victoryCrest = { mesh: vMesh, uniforms: vU };

        // 炽金太阳炎柱托起胜利之星（克制亮度，突出五芒星与 V 字双翼）
        const pH = 2.65 * power;
        const pR = 0.34 * power;
        const pilGeo = trackG(new THREE.CylinderGeometry(pR * 1.25, pR * 0.42, pH, 28, 12, true));
        pilGeo.translate(0, pH * 0.5, 0);
        const pilU = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 1 },
          uStyle: { value: 0 }, uFloorFade: { value: 1.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const pilMat = trackM(new THREE.ShaderMaterial({
          vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: pilU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
        }));
        const pilMesh = new THREE.Mesh(pilGeo, pilMat);
        pilMesh.position.set(to.x, to.y + 0.02, to.z);
        pilMesh.renderOrder = 30;
        root.add(pilMesh);
        custom.pillar = { mesh: pilMesh, uniforms: pilU, alphaMul: 0.38 };

        // 2 道黄金太阳光轮
        for (let i = 0; i < 2; i++) {
          const rIn = (0.76 + i * 0.38) * power;
          const rOut = rIn + 0.12 * power;
          const oGeo = trackG(new THREE.RingGeometry(rIn, rOut, 56, 1, 0, Math.PI * 2));
          remapRingUv(oGeo, rIn, rOut, Math.PI * 2);
          const oU = { uTime: { value: 0 }, uAlpha: { value: 0 }, uCol1: { value: col2.clone() }, uCol2: { value: col1.clone() } };
          const oMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: ORBIT_RING_FRAG, uniforms: oU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const oMesh = new THREE.Mesh(oGeo, oMat);
          oMesh.position.set(to.x, to.y + 0.92, to.z);
          oMesh.rotation.set(Math.PI * (0.34 + i * 0.24), i * 1.1, i === 0 ? 0.42 : -0.42);
          oMesh.renderOrder = 32;
          root.add(oMesh);
          custom.orbitRings.push({ mesh: oMesh, uniforms: oU, spin: (i === 0 ? 1 : -1) * 4.4, alphaMul: 0.48 });
        }
      }

      // 4) 骑拉帝纳 · 龙爪：双连击交叉 6 道锋锐分明的猩红紫炎撕裂龙爪痕 + 反转世界深渊暗核
      if (kind === 'dragonClaw') {
        const clawGeo = trackG(new THREE.PlaneGeometry(3.25 * power, 2.05 * power));
        const clawConfigs = [
          { delay: 0.04, roll: -0.58, yOff: 0.78, flipX: 1.0 },
          { delay: 0.20, roll: 0.58,  yOff: 0.82, flipX: -1.0 },
        ];
        for (let i = 0; i < clawConfigs.length; i++) {
          const cfg = clawConfigs[i];
          const cU = {
            uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 0 },
            uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
          };
          const cMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: CLAW_SLASH_FRAG, uniforms: cU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
          }));
          const cMesh = new THREE.Mesh(clawGeo, cMat);
          cMesh.position.set(to.x, to.y + cfg.yOff, to.z);
          cMesh.renderOrder = 37 + i;
          root.add(cMesh);
          custom.divine.clawSlashes.push({
            mesh: cMesh, uniforms: cU,
            delay: cfg.delay, roll: cfg.roll, flipX: cfg.flipX,
          });
        }
        // 反转世界深渊黑洞暗核（用 NormalBlending 压出中心暗反差，让 6 道血红龙爪更锋利！）
        const orbGeo = trackG(new THREE.SphereGeometry(0.46 * power, 36, 26));
        const orbU = {
          uTime: { value: 0 }, uAlpha: { value: 1 }, uDarkCore: { value: 1.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const orbMat = trackM(new THREE.ShaderMaterial({
          vertexShader: ORB_VERT, fragmentShader: ORB_FRAG, uniforms: orbU,
          transparent: true, blending: THREE.NormalBlending, depthWrite: false,
        }));
        const orbMesh = new THREE.Mesh(orbGeo, orbMat);
        orbMesh.position.copy(from);
        orbMesh.renderOrder = 32;
        root.add(orbMesh);
        custom.orb = { mesh: orbMesh, uniforms: orbU, alphaMul: 0.92 };
      }

      // 5) 凤王 · 神鸟猛击：全幅清晰可见的虹彩圣金凤凰双翼展开 + 天降圣炎猛击光束 + 20 片盘旋虹彩凤羽！
      if (kind === 'skyAttack') {
        const beamGeo = trackG(new THREE.CylinderGeometry(0.28 * power, 0.14 * power, dist, 24, 8, true));
        beamGeo.translate(0, dist * 0.5, 0);
        const beamU = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 0 },
          uStyle: { value: 0 }, uFloorFade: { value: 0.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const beamMat = trackM(new THREE.ShaderMaterial({
          vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: beamU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
        }));
        const beamMesh = new THREE.Mesh(beamGeo, beamMat);
        beamMesh.position.copy(from);
        beamMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirNorm);
        beamMesh.renderOrder = 31;
        root.add(beamMesh);
        custom.beam = { mesh: beamMesh, uniforms: beamU, alphaMul: 0.65 };

        // 巨型虹彩圣金凤凰双翼展翼徽章（优雅居中完整落入取景框内！）
        const wingGeo = trackG(new THREE.PlaneGeometry(4.35 * power, 2.35 * power));
        const wingU = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uSpread: { value: 0.28 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const wingMat = trackM(new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: PHOENIX_WING_FRAG, uniforms: wingU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        }));
        const wingMesh = new THREE.Mesh(wingGeo, wingMat);
        wingMesh.position.set(to.x, to.y + 0.90, to.z);
        wingMesh.renderOrder = 37;
        root.add(wingMesh);
        custom.divine.phoenixWings = { mesh: wingMesh, uniforms: wingU };

        // 20 片精雕虹彩圣凤飞羽盘旋升空
        const fGeo = trackG(new THREE.PlaneGeometry(0.24 * power, 0.56 * power));
        for (let i = 0; i < 20; i++) {
          const fU = {
            uTime: { value: 0 }, uAlpha: { value: 0 },
            uCol1: { value: (i % 2 === 0 ? col1 : col2).clone() },
            uCol2: { value: (i % 2 === 0 ? col2 : col1).clone() },
          };
          const fMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: FEATHER_FRAG, uniforms: fU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const fMesh = new THREE.Mesh(fGeo, fMat);
          fMesh.renderOrder = 35;
          root.add(fMesh);
          custom.divine.feathers.push({
            mesh: fMesh, uniforms: fU,
            ang0: (i / 20) * Math.PI * 2,
            r0: 0.42 + (i % 5) * 0.28,
            yOff: (i % 4) * 0.20,
            spinSign: i % 2 === 0 ? 1 : -1,
          });
        }
      }

      // 6) 洛奇亚 · 空气斩：5 道纤薄锐利、分布清晰的银青空气动力学弯月风刃 + 冲天海神飓风柱 + 3 重暴风气环！
      if (kind === 'airSlash') {
        const bladeGeo = trackG(new THREE.PlaneGeometry(1.52 * power, 1.52 * power));
        const bladeCfgs = [
          { delay: 0.02, roll: -0.48, spreadX: -0.78, spreadY: 0.42 },
          { delay: 0.12, roll: 0.46,  spreadX: 0.82,  spreadY: 0.26 },
          { delay: 0.22, roll: -0.16, spreadX: 0.0,   spreadY: 0.68 },
          { delay: 0.32, roll: 0.54,  spreadX: -0.52, spreadY: 0.18 },
          { delay: 0.42, roll: -0.36, spreadX: 0.54,  spreadY: 0.52 },
        ];
        const sideVec = new THREE.Vector3().crossVectors(dirNorm, new THREE.Vector3(0, 1, 0)).normalize();
        for (let i = 0; i < bladeCfgs.length; i++) {
          const cfg = bladeCfgs[i];
          const bU = {
            uTime: { value: 0 }, uAlpha: { value: 0 },
            uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
          };
          const bMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: AIR_SLASH_FRAG, uniforms: bU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
          }));
          const bMesh = new THREE.Mesh(bladeGeo, bMat);
          bMesh.renderOrder = 36 + (i % 3);
          root.add(bMesh);
          const sPos = from.clone().addScaledVector(sideVec, cfg.spreadX * 0.45).add(new THREE.Vector3(0, cfg.spreadY * 0.55, 0));
          const ePos = to.clone().addScaledVector(dirNorm, 0.95).addScaledVector(sideVec, cfg.spreadX * 1.15).add(new THREE.Vector3(0, cfg.spreadY + 0.14, 0));
          custom.divine.airBlades.push({
            mesh: bMesh, uniforms: bU,
            delay: cfg.delay, travelDur: 0.56, roll: cfg.roll,
            startPos: sPos, endPos: ePos,
          });
        }
        // 海神银青冲天飓风漏斗柱（轻盈透亮，不糊白）
        const pH = 3.05 * power;
        const pR = 0.44 * power;
        const pilGeo = trackG(new THREE.CylinderGeometry(pR * 1.55, pR * 0.36, pH, 28, 12, true));
        pilGeo.translate(0, pH * 0.5, 0);
        const pilU = {
          uTime: { value: 0 }, uAlpha: { value: 0 }, uProgress: { value: 1 },
          uStyle: { value: 1 }, uFloorFade: { value: 1.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const pilMat = trackM(new THREE.ShaderMaterial({
          vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: pilU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
        }));
        const pilMesh = new THREE.Mesh(pilGeo, pilMat);
        pilMesh.position.set(to.x, to.y + 0.02, to.z);
        pilMesh.renderOrder = 30;
        root.add(pilMesh);
        custom.pillar = { mesh: pilMesh, uniforms: pilU, alphaMul: 0.45 };

        // 3 重高速倾斜飓风环
        for (let i = 0; i < 3; i++) {
          const rIn = (0.62 + i * 0.36) * power;
          const rOut = rIn + 0.12 * power;
          const oGeo = trackG(new THREE.RingGeometry(rIn, rOut, 56, 1, 0, Math.PI * 2));
          remapRingUv(oGeo, rIn, rOut, Math.PI * 2);
          const oU = { uTime: { value: 0 }, uAlpha: { value: 0 }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
          const oMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: ORBIT_RING_FRAG, uniforms: oU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const oMesh = new THREE.Mesh(oGeo, oMat);
          oMesh.position.set(to.x, to.y + 0.42 + i * 0.32, to.z);
          oMesh.rotation.set(Math.PI * 0.46 + (i - 1) * 0.12, i * 0.8, (i % 2 === 0 ? 1 : -1) * 0.24);
          oMesh.renderOrder = 32;
          root.add(oMesh);
          custom.orbitRings.push({ mesh: oMesh, uniforms: oU, spin: (i % 2 === 0 ? 1 : -1) * (6.2 + i * 1.1), alphaMul: 0.55 });
        }
      }

      // 7) 捷克罗姆 · 雷击：10 道苍蓝巨型龙雷电带 + 3 道兆级电压高速涡轮电环 + 深黑雷暴过载力场 + 雷暴暗核！
      if (kind === 'boltStrike') {
        const segs = 16;
        const midPt = from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 0.42, 0));
        const boltConfigs = [
          // 3 道从捷克罗姆尾涡轮直贯牌桌的苍蓝高压龙雷
          { start: from.clone(), end: to.clone(), w: 0.22 * power, jitter: 0.24, lift: 0.20 },
          { start: from.clone(), end: to.clone(), w: 0.12 * power, jitter: 0.36, lift: 0.32 },
          { start: midPt, end: to.clone().add(new THREE.Vector3(-0.62, 0.06, 0.30)), w: 0.08 * power, jitter: 0.28, lift: 0.14 },
          // 3 道天穹雷云劈落的苍蓝巨雷柱
          { start: new THREE.Vector3(to.x, to.y + 4.5, to.z - 0.10), end: new THREE.Vector3(to.x, to.y + 0.06, to.z), w: 0.28 * power, jitter: 0.30, lift: 0.0 },
          { start: new THREE.Vector3(to.x - 0.64, to.y + 4.2, to.z + 0.12), end: new THREE.Vector3(to.x - 0.24, to.y + 0.06, to.z + 0.10), w: 0.13 * power, jitter: 0.36, lift: 0.0 },
          { start: new THREE.Vector3(to.x + 0.64, to.y + 4.3, to.z - 0.12), end: new THREE.Vector3(to.x + 0.24, to.y + 0.06, to.z - 0.08), w: 0.13 * power, jitter: 0.36, lift: 0.0 },
          // 4 道牌桌表面四散狂窜的高压电弧
          { start: to.clone(), end: to.clone().add(new THREE.Vector3(-1.30 * power, 0.12, 0.56 * power)), w: 0.095 * power, jitter: 0.20, lift: 0.10 },
          { start: to.clone(), end: to.clone().add(new THREE.Vector3(1.30 * power, 0.12, -0.52 * power)), w: 0.095 * power, jitter: 0.20, lift: 0.10 },
          { start: to.clone(), end: to.clone().add(new THREE.Vector3(0.68 * power, 0.14, 1.15 * power)), w: 0.085 * power, jitter: 0.22, lift: 0.10 },
          { start: to.clone(), end: to.clone().add(new THREE.Vector3(-0.72 * power, 0.14, -1.08 * power)), w: 0.085 * power, jitter: 0.22, lift: 0.10 },
        ];
        for (let i = 0; i < boltConfigs.length; i++) {
          const c = boltConfigs[i];
          const ribbon = createBoltRibbon(segs);
          geos.push(ribbon.geo);
          const bU = { uAlpha: { value: 0 }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
          const bMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: BOLT_FRAG, uniforms: bU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const bMesh = new THREE.Mesh(ribbon.geo, bMat);
          bMesh.frustumCulled = false;
          bMesh.renderOrder = 36;
          root.add(bMesh);
          custom.bolts.push({
            mesh: bMesh, uniforms: bU, pos: ribbon.pos, geo: ribbon.geo,
            startPt: c.start, endPt: c.end, width: c.w, jitter: c.jitter, arcLift: c.lift,
            seed: i * 173 + 41, segs,
          });
        }

        // 3 道沿喷射轴高速旋转的苍蓝发电机涡轮电环（与莱希拉姆双龙镜像呼应！）
        const fracs = [0.16, 0.44, 0.72];
        for (let i = 0; i < fracs.length; i++) {
          const rIn = (0.30 + i * 0.14) * power;
          const rOut = rIn + 0.13 * power;
          const trGeo = trackG(new THREE.RingGeometry(rIn, rOut, 48, 1, 0, Math.PI * 2));
          remapRingUv(trGeo, rIn, rOut, Math.PI * 2);
          const trU = {
            uTime: { value: 0 }, uAlpha: { value: 0 },
            uCol1: { value: (i % 2 === 0 ? col1 : col2).clone() },
            uCol2: { value: (i % 2 === 0 ? col2 : col1).clone() },
          };
          const trMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: ORBIT_RING_FRAG, uniforms: trU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const trMesh = new THREE.Mesh(trGeo, trMat);
          trMesh.position.lerpVectors(from, to, fracs[i]);
          trMesh.quaternion.copy(perpQuat);
          trMesh.renderOrder = 34;
          root.add(trMesh);
          custom.divine.turboRings.push({
            mesh: trMesh, uniforms: trU, frac: fracs[i],
            spin: (i % 2 === 0 ? 1 : -1) * (11.0 + i * 2.6),
          });
        }

        // 兆级电压深黑苍蓝雷暴过载力场
        const bfGeo = trackG(new THREE.PlaneGeometry(3.15 * power, 3.15 * power));
        const bfU = {
          uTime: { value: 0 }, uAlpha: { value: 0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const bfMat = trackM(new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: BOLT_STRIKE_FIELD_FRAG, uniforms: bfU,
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        }));
        const bfMesh = new THREE.Mesh(bfGeo, bfMat);
        bfMesh.position.set(to.x, to.y + 0.86, to.z);
        bfMesh.renderOrder = 37;
        root.add(bfMesh);
        custom.divine.boltField = { mesh: bfMesh, uniforms: bfU };

        // 深黑雷暴暗核（压出深黑×苍蓝的极强对比，展现「深黑宝可梦」独有压迫感！）
        const orbGeo = trackG(new THREE.SphereGeometry(0.42 * power, 36, 26));
        const orbU = {
          uTime: { value: 0 }, uAlpha: { value: 1 }, uDarkCore: { value: 1.0 },
          uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
        };
        const orbMat = trackM(new THREE.ShaderMaterial({
          vertexShader: ORB_VERT, fragmentShader: ORB_FRAG, uniforms: orbU,
          transparent: true, blending: THREE.NormalBlending, depthWrite: false,
        }));
        const orbMesh = new THREE.Mesh(orbGeo, orbMat);
        orbMesh.position.copy(from);
        orbMesh.renderOrder = 32;
        root.add(orbMesh);
        custom.orb = { mesh: orbMesh, uniforms: orbU, alphaMul: 0.90 };
      }

      // 除凤王（自带专属精雕飞羽）外，其余 5 只神兽均附带 14 枚高能元素灵火花强化空间层次
      if (kind !== 'skyAttack') {
        const spGeo = trackG(new THREE.PlaneGeometry(0.32 * power, 0.32 * power));
        for (let i = 0; i < 14; i++) {
          const spU = {
            uTime: { value: 0 }, uAlpha: { value: 0 }, uShape: { value: 4.0 },
            uCol1: { value: (i % 2 === 0 ? col1 : col2).clone() },
            uCol2: { value: (i % 2 === 0 ? col2 : col1).clone() },
          };
          const spMat = trackM(new THREE.ShaderMaterial({
            vertexShader: QUAD_VERT, fragmentShader: ELEMENT_FRAG, uniforms: spU,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
          }));
          const mesh = new THREE.Mesh(spGeo, spMat);
          mesh.renderOrder = 34;
          root.add(mesh);
          custom.sprites.push({
            mesh, uniforms: spU, shapeId: 4,
            ang0: (i / 14) * Math.PI * 2,
            r0: 0.34 + (i % 4) * 0.28,
            yOff: (i % 5) * 0.20,
            spinSign: i % 2 ? 1 : -1,
          });
        }
      }
    }

    // 强力镜头震动 + 必杀镜头推近压幕（零 CRT 色散撕裂）
    this.gs.bossShake = Math.max(this.gs.bossShake, 0.062 * power);

    this.active.push({
      mode: 'skill',
      root, geos, mats, from, to, col1, col2, kind, power,
      t: 0, dur, impactAt,
      ptUniforms, rings, domeMesh, domeUniforms, flareMesh, flareUniforms, sigilMesh, sigilUniforms, custom,
      lastBoltStep: -1,
    });
  }

  // ---- 玩家出炸弹 / 王炸 / 小王 / 大王：纯卡牌炸弹与王牌特效（不触发宝可梦元素技能！） ----
  castHumanCardFx({ kind = 'bomb', toWorld }) {
    if (!toWorld) return;
    const isRocket = kind === 'rocket';
    const isBigJ = kind === 'bigJoker';
    const isSmallJ = kind === 'smallJoker';
    const power = isRocket ? 1.32 : kind === 'bomb' ? 1.10 : isBigJ ? 1.02 : 0.92;
    const col1 = new THREE.Color(
      isRocket ? '#ff5c38' : isBigJ ? '#ffb838' : isSmallJ ? '#64c8ff' : '#ff9a32',
    );
    const col2 = new THREE.Color(
      isRocket ? '#ffe878' : isBigJ ? '#fff2a6' : isSmallJ ? '#e2f4ff' : '#ffe68c',
    );
    const root = new THREE.Group();
    root.renderOrder = 26;
    this.gs.scene.add(root);

    const geos = [];
    const mats = [];
    const trackG = (g) => { geos.push(g); return g; };
    const trackM = (m) => { mats.push(m); return m; };
    const to = toWorld.clone();
    const dur = isRocket ? 1.25 : (kind === 'bomb' ? 1.05 : 0.95);
    const impactAt = 0.03;

    // 1) 精致卡牌星爆微粒
    const pCount = this.gs.isMobile ? 130 : (isRocket ? 340 : 220);
    const ptPos = new Float32Array(pCount * 3);
    const ptSeed = new Float32Array(pCount * 4);
    const ptDir = new Float32Array(pCount * 3);
    let rng = (Date.now() ^ 7717) >>> 0 || 13579;
    const nextR = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
    for (let i = 0; i < pCount; i++) {
      ptSeed[i * 4 + 0] = nextR();
      ptSeed[i * 4 + 1] = nextR() * Math.PI * 2;
      ptSeed[i * 4 + 2] = nextR();
      ptSeed[i * 4 + 3] = nextR();
      const th = nextR() * Math.PI * 2;
      const ph = (nextR() - 0.15) * Math.PI * 0.68;
      ptDir[i * 3 + 0] = Math.cos(th) * Math.cos(ph);
      ptDir[i * 3 + 1] = Math.abs(Math.sin(ph)) * 0.85 + 0.12;
      ptDir[i * 3 + 2] = Math.sin(th) * Math.cos(ph);
    }
    const ptGeo = trackG(new THREE.BufferGeometry());
    ptGeo.setAttribute('position', new THREE.BufferAttribute(ptPos, 3));
    ptGeo.setAttribute('aSeed', new THREE.BufferAttribute(ptSeed, 4));
    ptGeo.setAttribute('aDir', new THREE.BufferAttribute(ptDir, 3));
    const ptUniforms = {
      uT: { value: 0 }, uMode: { value: 0 }, uPower: { value: power * 0.92 },
      uPixelRatio: { value: this.gs.pixelRatio },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const ptMat = trackM(new THREE.ShaderMaterial({
      vertexShader: SKILL_PT_VERT, fragmentShader: SKILL_PT_FRAG, uniforms: ptUniforms,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    const pts = new THREE.Points(ptGeo, ptMat);
    pts.position.copy(to);
    pts.frustumCulled = false;
    pts.renderOrder = 34;
    root.add(pts);

    // 2) 卡牌爆发地面冲击环（王炸双环，炸弹/大小王精致单环）
    const ringKind = isSmallJ ? 2 : (isRocket || isBigJ ? 4 : 0);
    const rings = [];
    const rCnt = isRocket ? 2 : 1;
    for (let k = 0; k < rCnt; k++) {
      const rU = {
        uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: k === 0 ? 1.0 : 0.72 },
        uKind: { value: ringKind },
        uCol1: { value: (k === 0 ? col1 : col2).clone() },
        uCol2: { value: (k === 0 ? col2 : col1).clone() },
      };
      const rMat = trackM(new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT, fragmentShader: RING_FRAG, uniforms: rU,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      const sz = (isRocket ? (k === 0 ? 2.85 : 3.35) : (kind === 'bomb' ? 2.45 : 1.95)) * power;
      const rMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(sz, sz)), rMat);
      rMesh.rotation.x = -Math.PI / 2;
      rMesh.position.set(to.x, to.y + 0.03 + k * 0.012, to.z);
      rMesh.renderOrder = 28 + k;
      root.add(rMesh);
      rings.push({ mesh: rMesh, uniforms: rU, delay: k * 0.11 });
    }

    // 3) 炸弹/王炸专属冲击穹顶；大小王专属悬浮日月星环
    let domeMesh = null, domeUniforms = null;
    const orbitRings = [];
    if (isRocket || kind === 'bomb') {
      const domeGeo = trackG(new THREE.SphereGeometry(1.0, 32, 18, 0, Math.PI * 2, 0, Math.PI * 0.5));
      domeUniforms = {
        uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: isRocket ? 0.92 : 0.68 },
        uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
      };
      const domeMat = trackM(new THREE.ShaderMaterial({
        vertexShader: ORB_VERT, fragmentShader: SHOCK_DOME_FRAG, uniforms: domeUniforms,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      domeMesh = new THREE.Mesh(domeGeo, domeMat);
      domeMesh.position.set(to.x, to.y + 0.01, to.z);
      domeMesh.scale.setScalar(0.01);
      domeMesh.renderOrder = 30;
      root.add(domeMesh);
    } else {
      const rIn = 0.52 * power, rOut = 0.66 * power;
      const oGeo = trackG(new THREE.RingGeometry(rIn, rOut, 48, 1, 0, Math.PI * 2));
      remapRingUv(oGeo, rIn, rOut, Math.PI * 2);
      const oU = { uTime: { value: 0 }, uAlpha: { value: 0 }, uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() } };
      const oMat = trackM(new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT, fragmentShader: ORBIT_RING_FRAG, uniforms: oU,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      const oMesh = new THREE.Mesh(oGeo, oMat);
      oMesh.position.set(to.x, to.y + 0.28, to.z);
      oMesh.rotation.set(Math.PI * 0.42, 0, 0.2);
      oMesh.renderOrder = 31;
      root.add(oMesh);
      orbitRings.push({ mesh: oMesh, uniforms: oU, spin: isBigJ ? 3.2 : -2.8 });
    }

    // 4) 锐利牌面十字星闪（金红/日月光辉）
    const flareUniforms = {
      uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: isRocket ? 1.05 : 0.85 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const flareMat = trackM(new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: STAR_FLARE_FRAG, uniforms: flareUniforms,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    const fSz = (isRocket ? 2.75 : kind === 'bomb' ? 2.2 : 1.75) * power;
    const flareMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(fSz * 1.4, fSz)), flareMat);
    flareMesh.position.set(to.x, to.y + 0.26, to.z);
    flareMesh.renderOrder = 35;
    root.add(flareMesh);

    if (isRocket || kind === 'bomb') {
      this.gs.bossShake = Math.max(this.gs.bossShake, isRocket ? 0.052 : 0.032);
    }

    this.active.push({
      mode: 'card',
      root, geos, mats, to, col1, col2, power,
      t: 0, dur, impactAt,
      ptUniforms, rings, domeMesh, domeUniforms, flareMesh, flareUniforms, orbitRings,
    });
  }

  // ---- 神兽降临专属：通天圣辉光柱从天而降 + 560 颗 3D 漩涡粒子强烈汇聚 → 实体降临星爆！ ----
  castDivineDescent({ pedWorld, colorA = '#fff0b8', colorB = '#ffad48', radius = 1.1, height = 2.2 }) {
    if (!pedWorld) return;
    const col1 = new THREE.Color(colorA);
    const col2 = new THREE.Color(colorB);
    const root = new THREE.Group();
    root.renderOrder = 25;
    this.gs.scene.add(root);

    const geos = [];
    const mats = [];
    const trackG = (g) => { geos.push(g); return g; };
    const trackM = (m) => { mats.push(m); return m; };
    const ped = pedWorld.clone();
    const peak = 1.12; // 1.12s 与神兽扫描成形瞬间完美同拍！
    const dur = 2.55;

    // 1) 通天圣辉光柱（外旋圣光柱 + 内炽白等离子芯柱，自天穹 12m 高空疾坠而下！）
    const pillarH = 11.5;
    const outerR = Math.max(0.72, radius * 0.85);
    const outerGeo = trackG(new THREE.CylinderGeometry(outerR * 1.32, outerR * 0.72, pillarH, 32, 12, true));
    outerGeo.translate(0, pillarH * 0.5, 0);
    const outerU = {
      uTime: { value: 0 }, uAlpha: { value: 0 }, uDrop: { value: 0 }, uCoreOnly: { value: 0 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const outerMat = trackM(new THREE.ShaderMaterial({
      vertexShader: BEAM_VERT, fragmentShader: SKY_PILLAR_FRAG, uniforms: outerU,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
    }));
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.position.set(ped.x, ped.y, ped.z);
    outerMesh.renderOrder = 27;
    root.add(outerMesh);

    const coreGeo = trackG(new THREE.CylinderGeometry(outerR * 0.36, outerR * 0.24, pillarH, 24, 8, true));
    coreGeo.translate(0, pillarH * 0.5, 0);
    const coreU = {
      uTime: { value: 0 }, uAlpha: { value: 0 }, uDrop: { value: 0 }, uCoreOnly: { value: 1 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const coreMat = trackM(new THREE.ShaderMaterial({
      vertexShader: BEAM_VERT, fragmentShader: SKY_PILLAR_FRAG, uniforms: coreU,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
    }));
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.set(ped.x, ped.y, ped.z);
    coreMesh.renderOrder = 28;
    root.add(coreMesh);

    // 2) 560 颗 3D 高速星尘漩涡汇聚 → 降临瞬间超新星爆散！
    const pCount = this.gs.isMobile ? 280 : 560;
    const ptPos = new Float32Array(pCount * 3);
    const ptSeed = new Float32Array(pCount * 4);
    const ptDir = new Float32Array(pCount * 3);
    let rng = (Date.now() ^ 250249) >>> 0 || 249250;
    const nextR = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
    for (let i = 0; i < pCount; i++) {
      ptSeed[i * 4 + 0] = nextR();
      ptSeed[i * 4 + 1] = nextR() * Math.PI * 2;
      ptSeed[i * 4 + 2] = nextR();
      ptSeed[i * 4 + 3] = nextR();
      const th = nextR() * Math.PI * 2;
      const ph = (nextR() - 0.18) * Math.PI * 0.72;
      ptDir[i * 3 + 0] = Math.cos(th) * Math.cos(ph);
      ptDir[i * 3 + 1] = Math.abs(Math.sin(ph)) * 0.88 + 0.14;
      ptDir[i * 3 + 2] = Math.sin(th) * Math.cos(ph);
    }
    const ptGeo = trackG(new THREE.BufferGeometry());
    ptGeo.setAttribute('position', new THREE.BufferAttribute(ptPos, 3));
    ptGeo.setAttribute('aSeed', new THREE.BufferAttribute(ptSeed, 4));
    ptGeo.setAttribute('aDir', new THREE.BufferAttribute(ptDir, 3));
    const ptUniforms = {
      uTime: { value: 0 }, uPeak: { value: peak },
      uRadius: { value: Math.max(0.95, radius) },
      uHeight: { value: Math.max(1.8, height) },
      uPixelRatio: { value: this.gs.pixelRatio },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const ptMat = trackM(new THREE.ShaderMaterial({
      vertexShader: DIVINE_VORTEX_VERT, fragmentShader: SKILL_PT_FRAG, uniforms: ptUniforms,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    const pts = new THREE.Points(ptGeo, ptMat);
    pts.position.copy(ped);
    pts.frustumCulled = false;
    pts.renderOrder = 35;
    root.add(pts);

    // 3) 底座神圣召唤星阵（持续蓄能至降临）
    const sigilU = {
      uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: 1.0 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const sigilMat = trackM(new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: SIGIL_FRAG, uniforms: sigilU,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    const sigilMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(radius * 3.4, radius * 3.4)), sigilMat);
    sigilMesh.rotation.x = -Math.PI / 2;
    sigilMesh.position.set(ped.x, ped.y + 0.03, ped.z);
    sigilMesh.renderOrder = 26;
    root.add(sigilMesh);

    // 4) 降临瞬间双重虹彩扩散巨环 + 3D 神圣冲击穹顶 + 十字圣光爆发
    const rings = [];
    for (let k = 0; k < 2; k++) {
      const rU = {
        uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: k === 0 ? 1.05 : 0.8 },
        uKind: { value: 4 },
        uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
      };
      const rMat = trackM(new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT, fragmentShader: RING_FRAG, uniforms: rU,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      const sz = radius * (k === 0 ? 4.2 : 5.0);
      const rMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(sz, sz)), rMat);
      rMesh.rotation.x = -Math.PI / 2;
      rMesh.position.set(ped.x, ped.y + 0.04 + k * 0.015, ped.z);
      rMesh.renderOrder = 29 + k;
      root.add(rMesh);
      rings.push({ mesh: rMesh, uniforms: rU, delay: k * 0.16 });
    }

    const domeGeo = trackG(new THREE.SphereGeometry(1.0, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.52));
    const domeU = {
      uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: 0.95 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const domeMat = trackM(new THREE.ShaderMaterial({
      vertexShader: ORB_VERT, fragmentShader: SHOCK_DOME_FRAG, uniforms: domeU,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    domeMesh.position.set(ped.x, ped.y + 0.01, ped.z);
    domeMesh.scale.setScalar(0.01);
    domeMesh.renderOrder = 31;
    root.add(domeMesh);

    const flareU = {
      uTime: { value: 0 }, uT: { value: 0 }, uAlpha: { value: 0.72 },
      uCol1: { value: col1.clone() }, uCol2: { value: col2.clone() },
    };
    const flareMat = trackM(new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: STAR_FLARE_FRAG, uniforms: flareU,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    const fSz = Math.max(2.6, height * 1.65);
    const flareMesh = new THREE.Mesh(trackG(new THREE.PlaneGeometry(fSz * 1.45, fSz)), flareMat);
    flareMesh.position.set(ped.x, ped.y + height * 0.52, ped.z);
    flareMesh.renderOrder = 36;
    root.add(flareMesh);

    this.active.push({
      mode: 'divine',
      root, geos, mats, ped, col1, col2, radius, height,
      t: 0, dur, peak,
      outerMesh, outerU, coreMesh, coreU, ptUniforms,
      sigilMesh, sigilU, rings, domeMesh, domeU, flareMesh, flareU,
    });
  }

  update(dt, time) {
    if (!this.active.length) {
      if (this.flashLight.intensity > 0.01) this.flashLight.intensity *= Math.exp(-dt * 12);
      return;
    }
    let peakLight = 0;
    let lightCol = null;
    let lightPos = null;
    const camPos = this.gs.camera.position;
    const camQuat = this.gs.camera.quaternion;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const fx = this.active[i];
      fx.t += dt;

      // ---- 模式 1：神兽降临通天光柱 + 560 漩涡粒子汇聚爆发 ----
      if (fx.mode === 'divine') {
        const dropK = clamp(fx.t / 0.34);
        const dropEase = 1 - Math.pow(1 - dropK, 2.6);
        // 光柱在 0..peak 期间愈发炽盛，peak 后优雅收窄并向上消散
        const postK = clamp((fx.t - fx.peak) / (fx.dur - fx.peak));
        const pilAlpha = smoothEnvelope(fx.t / fx.dur, 0.05, fx.peak / fx.dur + 0.06, 0.94);
        const pilWidth = 1.0 + Math.exp(-Math.pow((fx.t - fx.peak) * 5.0, 2)) * 0.55 - postK * 0.48;
        fx.outerU.uTime.value = time;
        fx.outerU.uDrop.value = dropEase;
        fx.outerU.uAlpha.value = pilAlpha * 1.18;
        fx.outerMesh.scale.set(Math.max(0.15, pilWidth), 1, Math.max(0.15, pilWidth));

        fx.coreU.uTime.value = time;
        fx.coreU.uDrop.value = dropEase;
        fx.coreU.uAlpha.value = pilAlpha * 1.35;
        fx.coreMesh.scale.set(Math.max(0.1, pilWidth * 0.95), 1, Math.max(0.1, pilWidth * 0.95));

        fx.ptUniforms.uTime.value = fx.t;
        fx.ptUniforms.uPixelRatio.value = this.gs.pixelRatio;

        fx.sigilU.uTime.value = time;
        fx.sigilU.uT.value = clamp(fx.t / (fx.peak + 0.65));
        fx.sigilMesh.rotation.z = time * 1.65;
        const sSc = 0.4 + 0.78 * easeOutCubic(clamp(fx.t / 0.45));
        fx.sigilMesh.scale.setScalar(sSc);

        for (const r of fx.rings) {
          const ru = clamp((fx.t - fx.peak - r.delay) / 1.15);
          r.uniforms.uTime.value = time;
          r.uniforms.uT.value = ru;
        }

        const dU = clamp((fx.t - fx.peak) / 0.85);
        fx.domeU.uTime.value = time;
        fx.domeU.uT.value = dU;
        const dRad = Math.max(0.01, (0.25 + (1 - Math.pow(1 - dU, 3.0)) * Math.max(2.3, fx.radius * 2.4)));
        fx.domeMesh.scale.set(dRad, dRad * 0.82, dRad);

        const fU = clamp((fx.t - fx.peak + 0.03) / 0.75);
        fx.flareU.uTime.value = time;
        fx.flareU.uT.value = fU;
        fx.flareMesh.quaternion.copy(camQuat);
        fx.flareMesh.scale.setScalar(0.6 + Math.min(1, fU * 3.6) * 0.95);

        const flash = (Math.exp(-Math.pow((fx.t - 0.34) * 5.0, 2)) * 12 + Math.exp(-Math.pow((fx.t - fx.peak) * 4.0, 2)) * 26);
        if (flash > peakLight) {
          peakLight = flash;
          lightCol = fx.col1;
          lightPos = fx.ped;
        }
        if (fx.t >= fx.dur) {
          this.gs.scene.remove(fx.root);
          for (const g of fx.geos) g.dispose?.();
          for (const m of fx.mats) m.dispose?.();
          this.active.splice(i, 1);
        }
        continue;
      }

      // ---- 模式 2：玩家纯卡牌炸弹 / 王炸 / 大小王特效（无宝可梦技能） ----
      if (fx.mode === 'card') {
        const impactU = clamp((fx.t - fx.impactAt) / Math.max(0.2, fx.dur - fx.impactAt));
        fx.ptUniforms.uT.value = impactU;
        fx.ptUniforms.uPixelRatio.value = this.gs.pixelRatio;
        for (const r of fx.rings) {
          const ru = clamp((fx.t - fx.impactAt - r.delay) / Math.max(0.3, fx.dur - fx.impactAt - r.delay));
          r.uniforms.uTime.value = time;
          r.uniforms.uT.value = ru;
        }
        if (fx.domeMesh && fx.domeUniforms) {
          const dU = clamp((fx.t - fx.impactAt) / 0.62);
          fx.domeUniforms.uTime.value = time;
          fx.domeUniforms.uT.value = dU;
          const dRad = Math.max(0.01, (0.22 + (1 - Math.pow(1 - dU, 3.0)) * 1.65) * fx.power);
          fx.domeMesh.scale.set(dRad, dRad * 0.72, dRad);
        }
        for (const or of fx.orbitRings) {
          or.uniforms.uTime.value = time;
          or.uniforms.uAlpha.value = smoothEnvelope(impactU, 0.05, 0.45, 0.92);
          or.mesh.rotation.z += or.spin * dt;
          or.mesh.scale.setScalar(0.65 + impactU * 1.05);
        }
        const fU = clamp((fx.t - fx.impactAt + 0.02) / 0.52);
        fx.flareUniforms.uTime.value = time;
        fx.flareUniforms.uT.value = fU;
        fx.flareMesh.quaternion.copy(camQuat);
        fx.flareMesh.scale.setScalar(0.55 + Math.min(1, fU * 3.8) * 0.85);

        const flash = Math.exp(-Math.pow((fx.t - fx.impactAt - 0.03) * 5.2, 2)) * 16.0 * fx.power;
        if (flash > peakLight) {
          peakLight = flash;
          lightCol = fx.col1;
          lightPos = fx.to;
        }
        if (fx.t >= fx.dur) {
          this.gs.scene.remove(fx.root);
          for (const g of fx.geos) g.dispose?.();
          for (const m of fx.mats) m.dispose?.();
          this.active.splice(i, 1);
        }
        continue;
      }

      // ---- 模式 3：对面宝可梦专属大招必杀 ----
      const u = clamp(fx.t / fx.dur);
      const impactU = clamp((fx.t - fx.impactAt) / (fx.dur - fx.impactAt));
      const isDivineUlt = ['turboblaze', 'mewPsychic', 'victoryStar', 'dragonClaw', 'skyAttack', 'airSlash', 'boltStrike'].includes(fx.kind);

      fx.ptUniforms.uT.value = impactU;
      fx.ptUniforms.uPixelRatio.value = this.gs.pixelRatio;

      // 双重地面冲击环（6 大神兽大招适度压暗背景铺底，避免与专属大招叠加泛白）
      for (let ri = 0; ri < fx.rings.length; ri++) {
        const r = fx.rings[ri];
        const ru = clamp((fx.t - fx.impactAt - r.delay) / Math.max(0.4, fx.dur - fx.impactAt - r.delay));
        r.uniforms.uTime.value = time;
        r.uniforms.uT.value = ru;
        if (isDivineUlt) r.uniforms.uAlpha.value = ri === 0 ? 0.48 : 0.34;
      }

      // 3D 能量冲击穹顶急速膨胀横扫牌桌
      const dU = clamp((fx.t - fx.impactAt) / 0.72);
      fx.domeUniforms.uTime.value = time;
      fx.domeUniforms.uT.value = dU;
      if (isDivineUlt) fx.domeUniforms.uAlpha.value = 0.22;
      const dRad = Math.max(0.01, (0.28 + (1 - Math.pow(1 - dU, 3.0)) * 2.15) * fx.power);
      fx.domeMesh.scale.set(dRad, dRad * 0.78, dRad);

      // 八芒星爆十字眩光（朝向镜头）
      const fU = clamp((fx.t - fx.impactAt + 0.02) / 0.65);
      fx.flareUniforms.uTime.value = time;
      fx.flareUniforms.uT.value = fU;
      if (isDivineUlt) fx.flareUniforms.uAlpha.value = 0.18;
      fx.flareMesh.quaternion.copy(camQuat);
      fx.flareMesh.scale.setScalar(0.55 + Math.min(1, fU * 3.8) * 0.95);

      // 施法聚能元素法阵
      fx.sigilUniforms.uTime.value = time;
      fx.sigilUniforms.uT.value = clamp(fx.t / 0.95);
      if (isDivineUlt) fx.sigilUniforms.uAlpha.value = 0.42;
      fx.sigilMesh.rotation.z = time * 1.4;
      const sSc = 0.45 + 0.70 * easeOutCubic(clamp(fx.t / 0.35));
      fx.sigilMesh.scale.setScalar(sSc);

      // 高强动态点光源闪耀（照亮整个金属桌缘与双宝可梦）
      const flash = Math.exp(-Math.pow((fx.t - fx.impactAt - 0.04) * 4.2, 2)) * (isDivineUlt ? 10.5 : 24.0) * fx.power;
      if (flash > peakLight) {
        peakLight = flash;
        lightCol = fx.col1;
        lightPos = fx.to;
      }

      // 9 道体积等离⼦闪电带
      if (fx.custom.bolts.length) {
        const step = Math.floor(fx.t / 0.042);
        const bAlpha = smoothEnvelope(u, 0.04, 0.52, 0.82);
        for (const b of fx.custom.bolts) {
          if (step !== fx.lastBoltStep) {
            updateBoltRibbon(b, camPos, b.jitter * fx.power, b.width, b.seed + step * 3571);
          }
          b.uniforms.uAlpha.value = bAlpha * (0.74 + 0.26 * Math.sin(time * 55 + b.seed));
        }
        fx.lastBoltStep = step;
      }

      // 螺旋主光束
      if (fx.custom.beam) {
        const bm = fx.custom.beam;
        bm.uniforms.uTime.value = time;
        bm.uniforms.uProgress.value = clamp(fx.t / Math.max(0.14, fx.impactAt));
        bm.uniforms.uAlpha.value = smoothEnvelope(u, 0.04, 0.46, 0.80) * (bm.alphaMul ?? 1.0);
      }

      // 冲天涡旋能量柱
      if (fx.custom.pillar) {
        const pl = fx.custom.pillar;
        pl.uniforms.uTime.value = time;
        const pU = clamp((fx.t - fx.impactAt * 0.6) / (fx.dur * 0.78));
        pl.uniforms.uAlpha.value = smoothEnvelope(pU, 0.07, 0.38, 0.90) * (pl.alphaMul ?? 1.0);
        const sxz = 0.58 + 0.72 * Math.sin(clamp(pU, 0, 1) * Math.PI);
        pl.mesh.scale.set(sxz, 0.30 + 0.92 * Math.min(1, pU * 3.4), sxz);
      }

      // 能量核球
      if (fx.custom.orb) {
        const ob = fx.custom.orb;
        const oMul = ob.alphaMul ?? 1.0;
        ob.uniforms.uTime.value = time;
        if (fx.t < fx.impactAt) {
          const flyK = clamp(fx.t / fx.impactAt);
          ob.mesh.position.lerpVectors(fx.from, fx.to, flyK * flyK);
          ob.mesh.position.y += Math.sin(flyK * Math.PI) * 0.45;
          ob.mesh.scale.setScalar(0.58 + 0.68 * flyK);
          ob.uniforms.uAlpha.value = oMul;
        } else {
          const boomK = clamp((fx.t - fx.impactAt) / 0.52);
          ob.mesh.position.copy(fx.to);
          ob.mesh.scale.setScalar(1.22 + boomK * (isDivineUlt ? 1.45 : 2.35) * fx.power);
          ob.uniforms.uAlpha.value = Math.max(0, 1 - boomK * boomK) * oMul;
        }
      }

      // 巨型立体弯月斩击光刃
      if (fx.custom.slashes.length) {
        for (const sl of fx.custom.slashes) {
          const sk = clamp((fx.t - sl.delay) / 0.50);
          if (sk <= 0 || sk >= 1) {
            sl.uniforms.uAlpha.value = 0;
          } else {
            sl.uniforms.uAlpha.value = Math.sin(sk * Math.PI) * 1.15;
            sl.mesh.rotation.z += sl.spin * dt;
            sl.mesh.scale.setScalar(0.72 + sk * 1.38);
          }
        }
      }

      // 三重嵌套星轨环阵
      if (fx.custom.orbitRings.length) {
        const rAlpha = smoothEnvelope(impactU, 0.05, 0.48, 0.90);
        for (const or of fx.custom.orbitRings) {
          or.uniforms.uTime.value = time;
          or.uniforms.uAlpha.value = rAlpha * (or.alphaMul ?? 1.0);
          or.mesh.rotation.z += or.spin * dt;
          or.mesh.scale.setScalar(0.58 + impactU * 1.32);
        }
      }

      // 9 颗连发柔边陨星群
      if (fx.custom.meteors.length) {
        for (const m of fx.custom.meteors) {
          const mk = clamp((fx.t - m.delay) / 0.40);
          m.tailUniforms.uTime.value = time;
          m.headUniforms.uTime.value = time;
          if (mk <= 0 || mk >= 1) {
            m.tailUniforms.uAlpha.value = 0;
            m.headUniforms.uAlpha.value = 0;
          } else {
            m.mesh.position.lerpVectors(m.startPos, m.targetPos, mk * mk);
            const a = Math.sin(mk * Math.PI);
            m.tailUniforms.uAlpha.value = a * 1.4;
            m.headUniforms.uAlpha.value = a * 1.3;
          }
        }
      }

      // 密集有机 SDF 元素精灵群
      if (fx.custom.sprites.length) {
        const sU = impactU;
        const sAlpha = smoothEnvelope(sU, 0.04, 0.50, 0.92);
        for (const sp of fx.custom.sprites) {
          sp.uniforms.uTime.value = time;
          sp.uniforms.uAlpha.value = sAlpha;
          const swirlSpd = sp.shapeId === 1 ? 8.4 : sp.shapeId === 4 ? 4.2 : 7.2;
          const ang = sp.ang0 + sU * swirlSpd;
          const rad = (sp.r0 + sU * (sp.shapeId === 4 ? 0.85 : 1.35)) * fx.power;
          const y = fx.to.y + 0.14 + sp.yOff + (sp.shapeId === 2 ? Math.sin(sU * Math.PI) * 1.35 : sU * 1.40) * fx.power;
          sp.mesh.position.set(fx.to.x + Math.cos(ang) * rad, y, fx.to.z + Math.sin(ang) * rad);
          sp.mesh.quaternion.copy(camQuat);
          sp.mesh.rotateZ(ang * sp.spinSign * (sp.shapeId === 1 ? 2.6 : 1.3));
        }
      }

      // 双环立体晶碑破土而出
      if (fx.custom.spires.length) {
        for (const sp of fx.custom.spires) {
          const rU = clamp((fx.t - fx.impactAt - sp.delay) / Math.max(0.35, fx.dur - fx.impactAt - sp.delay));
          const grow = Math.sin(clamp(rU * 1.28, 0, 1) * Math.PI);
          const rAlpha = smoothEnvelope(rU, 0.05, 0.50, 0.90);
          sp.uniforms.uAlpha.value = rAlpha;
          sp.mesh.scale.y = Math.max(0.01, grow * sp.maxH);
          sp.mesh.position.y = sp.baseY - 0.08 + grow * 0.10;
        }
      }

      // ---- 6 大神兽专属必杀技逐帧动画更新 ----
      const dv = fx.custom.divine;
      if (dv) {
        // 1) 莱希拉姆 · 涡轮火焰（超音速喷流 + 3 道涡轮环）
        if (dv.turboJet) {
          dv.turboJet.uniforms.uTime.value = time;
          dv.turboJet.uniforms.uProgress.value = easeOutCubic(clamp(fx.t / 0.26));
          dv.turboJet.uniforms.uAlpha.value = smoothEnvelope(u, 0.03, 0.62, 0.92);
        }
        if (dv.turboRings.length) {
          const trAlpha = smoothEnvelope(u, 0.04, 0.60, 0.90);
          for (let ri = 0; ri < dv.turboRings.length; ri++) {
            const tr = dv.turboRings[ri];
            tr.uniforms.uTime.value = time;
            tr.uniforms.uAlpha.value = trAlpha * 1.15;
            tr.mesh.rotateZ(tr.spin * dt);
            const pulse = 0.88 + 0.26 * Math.sin(time * 16.0 - ri * 1.6);
            tr.mesh.scale.setScalar(pulse * (0.65 + clamp(fx.t / 0.28) * 0.55));
          }
        }

        // 2) 梦幻 · 精神强念（5 重穿梭念力波环）
        if (dv.psychicWaves.length) {
          for (const pw of dv.psychicWaves) {
            pw.uniforms.uTime.value = time;
            const wk = clamp((fx.t - pw.delay) / pw.travelDur);
            if (wk <= 0 || wk >= 1) {
              pw.uniforms.uAlpha.value = 0;
            } else {
              pw.mesh.position.lerpVectors(pw.startPos, pw.endPos, easeOutCubic(wk));
              pw.mesh.scale.setScalar(0.36 + wk * 0.96);
              pw.uniforms.uAlpha.value = Math.sin(wk * Math.PI) * 0.92;
            }
          }
        }

        // 3) 比克提尼 · 胜利之星（炽金五芒星 + “V”字双翼）
        if (dv.victoryCrest) {
          const vc = dv.victoryCrest;
          vc.uniforms.uTime.value = time;
          const vU = clamp((fx.t - 0.08) / (fx.dur - 0.08));
          vc.uniforms.uAlpha.value = smoothEnvelope(vU, 0.08, 0.62, 0.95) * 0.96;
          vc.uniforms.uScalePulse.value = 0.94 + 0.10 * Math.sin(time * 10.0);
          const sc = 0.28 + easeOutCubic(clamp(vU / 0.22)) * 0.84 + vU * 0.12;
          vc.mesh.scale.setScalar(sc);
          vc.mesh.position.set(fx.to.x, fx.to.y + 0.96 + vU * 0.22, fx.to.z);
          vc.mesh.quaternion.copy(camQuat);
        }

        // 4) 骑拉帝纳 · 龙爪（双连击交叉 6 爪撕裂）
        if (dv.clawSlashes.length) {
          for (const cl of dv.clawSlashes) {
            cl.uniforms.uTime.value = time;
            const localT = fx.t - cl.delay;
            if (localT <= 0) {
              cl.uniforms.uAlpha.value = 0;
            } else {
              const swipe = easeOutCubic(clamp(localT / 0.26));
              const life = clamp(localT / 1.18);
              cl.uniforms.uProgress.value = swipe;
              cl.uniforms.uAlpha.value = smoothEnvelope(life, 0.04, 0.56, 0.98) * 1.02;
              cl.mesh.quaternion.copy(camQuat);
              cl.mesh.rotateZ(cl.roll);
              cl.mesh.scale.set(cl.flipX * (0.88 + swipe * 0.24), 0.88 + swipe * 0.20, 1);
            }
          }
        }

        // 5) 凤王 · 神鸟猛击（虹彩圣金双翼展开 + 20 片圣凤飞羽）
        if (dv.phoenixWings) {
          const pw = dv.phoenixWings;
          pw.uniforms.uTime.value = time;
          const wU = clamp((fx.t - 0.10) / (fx.dur - 0.10));
          pw.uniforms.uSpread.value = 0.28 + easeOutCubic(clamp(wU / 0.28)) * 0.72;
          pw.uniforms.uAlpha.value = smoothEnvelope(wU, 0.07, 0.62, 0.96) * 0.96;
          pw.mesh.position.set(fx.to.x, fx.to.y + 0.88 + wU * 0.20, fx.to.z);
          pw.mesh.quaternion.copy(camQuat);
          pw.mesh.scale.setScalar(0.84 + easeOutCubic(clamp(wU / 0.24)) * 0.22);
        }
        if (dv.feathers.length) {
          const fAlpha = smoothEnvelope(impactU, 0.04, 0.58, 0.94);
          for (const ft of dv.feathers) {
            ft.uniforms.uTime.value = time;
            ft.uniforms.uAlpha.value = fAlpha * 0.98;
            const ang = ft.ang0 + impactU * 4.8 * ft.spinSign;
            const rad = (ft.r0 + impactU * 1.42) * fx.power;
            const y = fx.to.y + 0.18 + ft.yOff + impactU * 1.78 * fx.power;
            ft.mesh.position.set(fx.to.x + Math.cos(ang) * rad, y, fx.to.z + Math.sin(ang) * rad);
            ft.mesh.quaternion.copy(camQuat);
            ft.mesh.rotateZ(ang * 0.85 + Math.sin(time * 5.0 + ft.ang0) * 0.45);
          }
        }

        // 6) 洛奇亚 · 空气斩（5 道高速呼啸银青弯月风刃，刃口沿飞行方向高速切入！）
        if (dv.airBlades.length) {
          const camPos = this.gs.camera.position;
          const xAxis = new THREE.Vector3();
          const yAxis = new THREE.Vector3();
          const zAxis = new THREE.Vector3();
          const camView = new THREE.Vector3();
          const basis = new THREE.Matrix4();
          for (const ab of dv.airBlades) {
            ab.uniforms.uTime.value = time;
            const ak = clamp((fx.t - ab.delay) / ab.travelDur);
            if (ak <= 0 || ak >= 1) {
              ab.uniforms.uAlpha.value = 0;
            } else {
              const prog = easeOutCubic(ak);
              ab.mesh.position.lerpVectors(ab.startPos, ab.endPos, prog);
              xAxis.subVectors(ab.endPos, ab.startPos).normalize();
              camView.subVectors(camPos, ab.mesh.position).normalize();
              yAxis.crossVectors(camView, xAxis);
              if (yAxis.lengthSq() < 1e-4) yAxis.set(0, 1, 0);
              else yAxis.normalize();
              zAxis.crossVectors(xAxis, yAxis).normalize();
              basis.makeBasis(xAxis, yAxis, zAxis);
              ab.mesh.quaternion.setFromRotationMatrix(basis);
              ab.mesh.rotateX(ab.roll);
              const sc = 0.65 + prog * 0.52;
              ab.mesh.scale.setScalar(sc);
              ab.uniforms.uAlpha.value = Math.sin(ak * Math.PI) * 0.96;
            }
          }
        }

        // 7) 捷克罗姆 · 雷击（深黑苍蓝雷暴过载力场）
        if (dv.boltField) {
          const bf = dv.boltField;
          bf.uniforms.uTime.value = time;
          const bU = clamp((fx.t - 0.08) / (fx.dur - 0.08));
          bf.uniforms.uAlpha.value = smoothEnvelope(bU, 0.06, 0.60, 0.94) * 1.04;
          const sc = 0.35 + easeOutCubic(clamp(bU / 0.22)) * 0.78 + bU * 0.14;
          bf.mesh.scale.setScalar(sc);
          bf.mesh.position.set(fx.to.x, fx.to.y + 0.84 + bU * 0.16, fx.to.z);
          bf.mesh.quaternion.copy(camQuat);
        }
      }

      if (fx.t >= fx.dur) {
        this.gs.scene.remove(fx.root);
        for (const g of fx.geos) g.dispose?.();
        for (const m of fx.mats) m.dispose?.();
        this.active.splice(i, 1);
      }
    }

    if (peakLight > 0.05 && lightCol && lightPos) {
      this.flashLight.color.copy(lightCol);
      this.flashLight.position.set(lightPos.x, lightPos.y + 1.1, lightPos.z);
      this.flashLight.intensity = peakLight;
    } else {
      this.flashLight.intensity = 0;
    }
  }
}

function easeOutCubic(x) {
  return 1 - Math.pow(1 - x, 3);
}

function smoothEnvelope(u, fadeIn, holdEnd, fadeOutEnd) {
  if (u <= 0 || u >= fadeOutEnd) return 0;
  if (u < fadeIn) return u / Math.max(1e-4, fadeIn);
  if (u <= holdEnd) return 1;
  return 1 - (u - holdEnd) / Math.max(1e-4, fadeOutEnd - holdEnd);
}
