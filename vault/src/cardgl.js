// 卡牌着色器
// 视差分两种：
//   uMode = 0 平面视差（默认）：背景 / 纹章 / 角色 / 文字 / 前景特效 / 卡框各在一层，
//             角色（含全部描边）是一张完整的平面图，不再有内部多层深度。
//   uMode = 1 3D 视差：角色层隐藏，由卡内的 3D 模型替代，背景加深成「卡内的空间」。
// 分两遍绘制，中间可以插入 3D 模型：
//   uPass = 0 卡面主体：背景 → 纹章 → 卡框 → 角色 → 前景特效 / 覆膜反光
//   uPass = 1 文字层（预乘 alpha，叠在角色或 3D 模型之上）
import { COMMON } from './shaders.js';
// Keep the distance-field texel size identical to the generator in card.js.
import { ART_SIZE } from '../../src/lib/art.js?v=54';

export const CARD_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const CARD_FRAG = /* glsl */ `
uniform sampler2D tChar;
uniform sampler2D tSdf;
uniform sampler2D tFrame;
uniform sampler2D tMask;
uniform sampler2D tText;
uniform sampler2D tTextMask;
uniform sampler2D tBack;
uniform sampler2D tBackMask;

uniform vec3 uCamLocal;
uniform vec3 uLightLocal;
uniform float uTime;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec4 uCharRect;
uniform float uRarity;
uniform float uSeed;
uniform float uDim;
uniform float uFade;
uniform float uFlash;
const float uMirror = float(CARD_MIRROR);
uniform float uMirrorK;
const float uPass = float(CARD_PASS);
uniform float uMode;
uniform float uCharFade;
// 抽卡界面大小王专属反光膜：0=关闭，1=小王(银白冰蓝)，2=大王(鎏金暖阳)
uniform float uJokerFilm;
// 闪光大/小王专属炫彩珍珠材质：0=普通，1=闪光炫彩（高亮珍珠白基底 + 炫彩全息棱镜 + 钻石星闪）
uniform float uShinyCard;

uniform float uParallax;
uniform float uHolo;
uniform float uFoil;
uniform float uIridescence;
uniform float uFlow;
uniform float uEmboss;
uniform float uGloss;
uniform float uDiamond;
uniform float uBrushed;
uniform float uOutline;
uniform float uGoldLine;
uniform float uIridLine;
uniform float uGlow;
uniform float uToon;
uniform float uReflect;

// 视差图层参数：x = 缩放（以 UV 中心为基准），y = 深度
uniform vec2 uLayerFg;
uniform vec2 uLayerFix;
uniform vec2 uLayerBg;
// 大小王徽记在卡面 UV 里的矩形：[左下角 u, 左下角 v, 宽, 高]
uniform vec4 uJokerRect;

varying vec2 vUv;

${COMMON}

const vec2 CARD = vec2(2.5, 3.5);
// 背景层贴图覆盖两倍卡面：缩放 0.5 时正好铺满卡面，多出来的一圈是视差位移的采样空间
const vec2 BG_EXTENT = CARD * 2.0;
const vec3 GOLD = vec3(1.0, 0.66, 0.22);
const vec3 SILVER = vec3(0.88, 0.90, 0.94);

// 物体局部观察向量（片元 → 相机），对应 Blender 的 Geometry Incoming + Vector Transform。
// 视差只用它的 xy 分量，不除以 z。
vec3 V;

// 视差节点组：缩放以 UV 中心为基准，偏移 = 视线 xy × 深度
vec2 parallaxUV(vec2 uv, float scale, float depth) {
  return (uv - 0.5) * scale + 0.5 + V.xy * depth;
}

// 大小王徽记专属质感：金属 + 纹理 + 局部亮膜。
// 强度全部写死在这里，不跟工艺面板的任何参数挂钩 —— 徽记是卡上唯一的「徽记」，
// 面板里那些滑块是给整张卡的覆膜 / 烫金用的，不该把徽记一起调没了。
// jk = 遮罩（徽记剪影，含白色描边）的覆盖率。
vec3 jokerMetal(vec2 uv, vec3 c, float jk, vec3 Rf, vec3 Hh){
  vec2 jl = (uv - uJokerRect.xy) / uJokerRect.zw;   // 徽记内坐标 0..1
  vec2 jc = jl - 0.5;
  vec2 st = uJokerRect.zw / 120.0;                  // 约 1.4 个文字层像素
  const vec3 LUM = vec3(0.299, 0.587, 0.114);

  // 浮雕：外圈包边用遮罩的梯度；徽记内部的图案用文字层的明暗当高度图 ——
  // 浅色填充鼓起来、深色线条沉下去，反射才会沿着图案走，而不是整块平镜
  vec2 g = vec2(texture(tTextMask, uv + vec2(st.x, 0.0)).r - texture(tTextMask, uv - vec2(st.x, 0.0)).r,
                texture(tTextMask, uv + vec2(0.0, st.y)).r - texture(tTextMask, uv - vec2(0.0, st.y)).r) * 2.4;
  g += vec2(dot(texture(tText, uv + vec2(st.x, 0.0)).rgb, LUM) - dot(texture(tText, uv - vec2(st.x, 0.0)).rgb, LUM),
            dot(texture(tText, uv + vec2(0.0, st.y)).rgb, LUM) - dot(texture(tText, uv - vec2(0.0, st.y)).rgb, LUM)) * 1.6;

  // 纹理：横向金属拉丝（沿 x 方向的细长条纹）+ 一层低频的明暗起伏。
  // 不用各向同性的细噪声 —— 值噪声是方格晶格，频率一高就变成一片规则的点阵
  float texK = 1.0 - smoothstep(0.30, 0.85, max(fwidth(jl.x), fwidth(jl.y)) * 56.0);
  float br = vnoise(vec2(jl.x * 5.0, jl.y * 56.0)) - 0.5;
  float mott = vnoise(jl * 7.0 + 3.7) - 0.5;
  vec2 tg = vec2(mott * 0.10, br * 0.50) * texK;

  vec3 n = normalize(vec3(-g + tg, 1.0));
  vec3 envJ = env(reflect(-V, n));
  float spec = pow(max(dot(n, Hh), 0.0), 36.0);

  // 金属：底色先压暗一点再交给环境反射 —— 反差拉开才有金属感，
  // 徽记本身是浅色线稿，不压就会糊成一片白
  vec3 metal = c * (0.34 + 1.55 * envJ);
  metal += vec3(1.0, 0.97, 0.92) * spec * 0.50;
  // 薄膜干涉：只在反射亮的地方显色，暗处不泛彩虹
  vec3 film = spectral(fract(dot(V.xy, vec2(1.0, 0.7)) * 1.4 + dot(jc, vec2(2.2, 1.5)) + uSeed));
  metal += film * 0.10 * (0.15 + 0.85 * envJ.g);

  // 局部亮膜：一条跟着反射向量扫过徽记的光带（主带 + 两条细辅带）。
  // 主带要窄：宽了就是给整块徽记蒙一层白雾，图案本身的颜色全没了
  vec2 dir = normalize(vec2(1.0, 0.65));
  float off = dot(Rf.xy, dir) * 1.1;
  float d = dot(jc, dir) - off;
  float d1 = d - 0.11;
  float d2 = d - 0.155;
  float band = exp(-(d * d) / 0.0050) * 0.60
             + exp(-(d1 * d1) / 0.00040) * 0.38
             + exp(-(d2 * d2) / 0.00009) * 0.55;
  // 卡牌静置时也要有一层亮膜：左上角一团固定的柔光
  vec2 hc = jc - vec2(-0.15, 0.17);
  float rest = exp(-dot(hc, hc) / 0.045) * 0.10;
  metal += vec3(1.0, 0.98, 0.94) * (band * 0.55 + rest);

  return mix(c, metal, jk);
}

// 文字层：烫金部分跟随环境反射；大小王徽记另有一套专属质感
vec4 cardText(vec2 uv, vec3 Rf, vec3 Hh){
  #ifdef MOBILE_TEXT
  // Preserve small strokes without disabling mipmaps on tilted cards.
  vec4 tx = texture(tText, uv, -0.45);
  #else
  vec4 tx = texture(tText, uv);
  #endif
  float goldness = clamp((tx.r - tx.b) / max(tx.r, 0.001) - 0.30, 0.0, 1.0) / 0.30;
  vec3 c = mix(tx.rgb, tx.rgb * (0.9 + 1.1 * env(Rf) * uReflect), goldness * uFoil);
  float jk = texture(tTextMask, uv).r;
  if (jk > 0.004) c = jokerMetal(uv, c, jk, Rf, Hh);
  return vec4(c, tx.a);
}

// 几何纹章：同心环 + 正多边形 + 星形多边形 + 刻度。返回到最近线条的距离（线内为负）
float crest(vec2 d, float seed, float w){
  float rad = length(d);
  float a = atan(d.y, d.x) + seed * 0.7;
  float n = 6.0 + 2.0 * floor(hash11(seed) * 3.0);
  float k = PI / n;
  float aa = mod(a, 2.0 * k) - k;
  float ng = rad * cos(aa) / cos(k);
  float aa2 = mod(a + k, 2.0 * k) - k;
  float ng2 = rad * cos(aa2) / cos(k);
  float l = abs(rad - 1.0) - w;
  l = min(l, abs(ng - 0.86) - w * 0.85);
  l = min(l, abs(ng2 - 0.86) - w * 0.85);
  l = min(l, abs(rad - 0.64) - w * 0.6);
  float ta = 2.0 * PI / 72.0;
  float tk = abs(mod(a, ta) - ta * 0.5) * rad;
  l = min(l, max(tk - w * 0.28, abs(rad - 0.73) - 0.03));
  return l;
}

// 闪光卡专属：宝可梦 TCG Pocket 风格八芒/四芒「白芯炫彩描边星」SDF（星内为负，星外为正）
float sdStar4Sharp(vec2 p, float r, float pinch){
  vec2 a = abs(p);
  // 按对角线折叠到第一八分象限，用凹弧菱形精确构造锐利四芒星轮廓
  if (a.y > a.x) a = a.yx;
  vec2 tip = vec2(r, 0.0);
  vec2 mid = vec2(r * pinch, r * pinch);
  vec2 e = mid - tip;
  vec2 w = a - tip;
  float h = clamp(dot(w, e) / max(dot(e, e), 1e-6), 0.0, 1.0);
  vec2 q = w - e * h;
  float s = (w.x * e.y - w.y * e.x) <= 0.0 ? -1.0 : 1.0;
  return length(q) * s;
}
float sdShinySparkle(vec2 p, float r){
  // 主正交四芒星 + 45° 小副四芒星合体成经典宝可梦闪光八芒星
  float s1 = sdStar4Sharp(p, r, 0.22);
  vec2 p45 = vec2(p.x + p.y, p.y - p.x) * 0.70710678;
  float s2 = sdStar4Sharp(p45, r * 0.56, 0.26);
  return min(s1, s2);
}

float microH(vec2 q){
  vec2 l = q * 22.0;
  return max(line(l.x + l.y, 0.09), line(l.x - l.y, 0.09));
}

float frameHeight(vec2 uv){
  return texture(tMask, uv).r * 0.7 + texture(tFrame, uv).a * 0.3;
}

vec3 toSrgb(vec3 c){
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

// 卡背：宝可梦 Logo 与纹样（贴图），烫金部分走金属反射
vec3 cardBack(vec2 q, vec3 V, vec3 L){
  vec2 buv = vec2(1.0 - vUv.x, vUv.y); // 背面是镜像看的，水平翻回来
  vec3 base = texture(tBack, buv).rgb;
  vec4 m = texture(tBackMask, buv);
  vec3 e = env(reflect(-V, vec3(0.0, 0.0, 1.0))) * uReflect;
  vec3 c = mix(base * (0.86 + 0.34 * e), base * (0.30 + 1.7 * e), m.r);
  vec2 gd = normalize(vec2(0.7, 0.7));
  vec3 hc = spectral(fract(dot(L.xy + V.xy, gd) * 1.6 + dot(q, gd) * 0.3 + uSeed));
  c += hc * m.g * uHolo * 0.30 * (0.35 + 0.65 * e.g);

  // 局部亮膜：反光带。与正面同一套算法 —— 一条宽主光带 + 两条细辅光带，
  // 位置由反射向量驱动，转动卡牌时整组光带跟着扫过卡背。
  vec2 dir = normalize(vec2(1.0, 0.65));
  vec3 Rb = reflect(-V, vec3(0.0, 0.0, 1.0));
  float offset = dot(Rb.xy, dir) * 0.8;
  vec2 bp = q / CARD.x;
  float d = dot(bp, dir) - offset;
  float d1 = d - 0.18;
  float d2 = d - 0.23;
  float mainBand = exp(-(d * d) / 0.0225);
  float thin1 = exp(-(d1 * d1) / 0.000625);
  float thin2 = exp(-(d2 * d2) / 0.000064);
  float reflection = mainBand * 0.65 + thin1 * 0.35 + thin2 * 0.50;
  float baseLum = dot(c, vec3(0.299, 0.587, 0.114));
  float lift = 1.0 - 0.15 * smoothstep(0.55, 0.95, baseLum);
  c += vec3(1.0, 0.97, 0.93) * reflection * 0.34 * lift * uGloss * uReflect;
  return c;
}

void main(){
  vec2 q = (vUv - 0.5) * CARD;
  float edge = sdRoundBox(q, CARD * 0.5, 0.115);
  float aaE = max(fwidth(edge), 1e-5);
  float shapeA = 1.0 - smoothstep(-aaE, aaE, edge);
  if (shapeA < 0.002) discard;

  // 物体局部观察向量：片元 → 相机（Blender 的 Geometry Incoming + Vector Transform）
  V = normalize(uCamLocal - vec3(q, 0.0));
  vec3 L = normalize(uLightLocal);
  vec3 Rf = reflect(-V, vec3(0.0, 0.0, 1.0));
  vec3 Hh = normalize(V + L);
  vec2 cpos = uCharRect.xy;
  vec2 csize = 2.0 * uCharRect.zw;

  // ---------- 三个图层的采样坐标 ----------
  // 前景 / 固定 / 背景各有独立的缩放与深度；整体视差强度 uParallax 统一缩放深度。
  // 3D 模式下角色换成卡内的 3D 模型，背景层再往里推一点，让卡内空间更深。
  vec2 uBg = parallaxUV(vUv, uLayerBg.x, uLayerBg.y * uParallax * mix(1.0, 1.5, uMode));
  vec2 uFix = parallaxUV(vUv, uLayerFix.x, uLayerFix.y * uParallax);
  vec2 uFg = parallaxUV(vUv, uLayerFg.x, uLayerFg.y * uParallax);
  // 图层坐标（卡面单位）。背景层的贴图覆盖两倍卡面（预留采样空间），缩放 0.5 时正好铺满卡面
  vec2 pb = (uBg - 0.5) * BG_EXTENT;
  vec2 qf = (uFix - 0.5) * CARD;
  vec2 qg = (uFg - 0.5) * CARD;
  // 前景层：角色贴图按「立绘窗口 × 前景缩放」映射回卡面，缩放后正好落回立绘窗口
  vec2 fgC = cpos * uLayerFg.x;
  vec2 fgS = csize * uLayerFg.x;
  vec2 uC = (qg - fgC) / fgS + 0.5;
  // 超出贴图范围 → 透明裁切（不做边缘拉伸，也不重复）：贴图内为 1，贴图外 1.5 像素内淡出到 0
  vec2 clipW = fwidth(uC) * 1.5 + 1e-5;
  vec2 clipA = smoothstep(-clipW, vec2(0.0), uC) * (1.0 - smoothstep(vec2(1.0), vec2(1.0) + clipW, uC));
  float inFg = clipA.x * clipA.y;
  vec2 clipWf = fwidth(uFix) * 1.5 + 1e-5;
  vec2 clipAf = smoothstep(-clipWf, vec2(0.0), uFix) * (1.0 - smoothstep(vec2(1.0), vec2(1.0) + clipWf, uFix));
  float inFix = clipAf.x * clipAf.y;

  float r = clamp(uRarity, 0.0, 3.0);
  float wN = 1.0 - smoothstep(0.0, 1.0, r);
  float wR = smoothstep(0.0, 1.0, r) * (1.0 - smoothstep(1.0, 2.0, r));
  float wS = smoothstep(1.0, 2.0, r) * (1.0 - smoothstep(2.0, 3.0, r));
  float wU = smoothstep(2.0, 3.0, r);
  float rich = smoothstep(0.0, 2.0, r);
  float full = smoothstep(1.0, 2.0, r);
  float ultra = smoothstep(2.0, 3.0, r);
  float seed = uSeed;

  // ---------- 地面倒影：模糊的简化版（始终用平面立绘） ----------
  if (uMirror > 0.5) {
    float lod = 1.5 + 3.5 * vUv.y;
    vec4 fr = textureLod(tFrame, vUv, lod);
    vec3 c = mix(mix(uColA, uColB, vUv.y) * 0.30, fr.rgb, fr.a);
    vec2 uA = (q - cpos) / max(csize, vec2(1e-4)) + 0.5;
    vec4 ch = textureLod(tChar, uA, lod);
    float sdM = textureLod(tSdf, uA, 0.0).r;
    float aM = 1.0 - smoothstep(-2.5, 2.5, sdM);
    c = mix(c, ch.rgb, aM * 0.92);
    vec4 tx = textureLod(tText, vUv, lod);
    c = mix(c, tx.rgb, tx.a);
    // 必须 clamp：四边形下沿的插值 vUv.y 会略微超过 1，pow(负数, 1.7) 得到 NaN，
    // NaN 进了 HDR 缓冲会被辉光 / 光晕抹成一条闪烁的黑亮横线（倒影下方的那道横线就是它）
    float fade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.7);
    c *= uDim * 0.5;
    gl_FragColor = vec4(c, shapeA * uFade * fade * uMirrorK);
    #include <colorspace_fragment>
    return;
  }

  // ---------- 卡背 ----------
  if (!gl_FrontFacing) {
    // 卡背只由第一遍绘制；第二遍是预乘 alpha 的叠加层，在这里必须完全让开
    if (uPass > 0.5) discard;
    vec3 cb = cardBack(q, V, L) * uDim;
    cb += uFlash * 0.25;
    gl_FragColor = vec4(softClip(cb), shapeA * uFade);
    #include <colorspace_fragment>
    return;
  }

  // ================= 第二遍：文字层（3D 模式下浮在模型之上） =================
  // 平面视差时文字属于固定层，已经在第一遍画过；这里只在 3D 模式下补画。
  // 这一遍是预乘 alpha 的叠加层。场景现在画进线性的 HDR 缓冲（后期统一转 sRGB），
  // 所以这里直接输出线性预乘值：颜色先乘 alpha 再混合，半透明边缘不会发亮发灰。
  if (uPass > 0.5) {
    vec4 tx = cardText(uFix, Rf, Hh);
    #ifdef MOBILE_TEXT
    if (tx.a < .001 && edge < -.035) discard;
    #endif
    vec3 col = tx.rgb;
    float alpha = tx.a * uMode;

    // 卡牌边缘高光
    float rimE = smoothstep(-0.035, -0.004, edge);
    vec3 edgeCol = mix(SILVER, GOLD, full) * (0.45 + 1.1 * env(normalize(Rf + vec3(q * 1.5, 0.0))) * uReflect);
    col = mix(col, edgeCol, rimE * 0.55);
    alpha = max(alpha, rimE * 0.55);

    float a = alpha * shapeA * uFade;
    gl_FragColor = vec4(softClip(col) * uDim * a, a);
    return;
  }

  // ================= 第一遍：背景层（缩放 0.5 / 深度 -0.25） =================
  // 纹章、碎晶、闪箔都画在这一层上，跟着背景一起位移
  vec2 pe = pb;
  float rr = length(pb - cpos);
  float ang = atan(pb.y - cpos.y, pb.x - cpos.x);
  vec3 cA = uColA;
  vec3 cB = uColB;

  vec3 baseN = mix(mix(vec3(0.86, 0.89, 0.95), cA, 0.36), mix(vec3(0.90, 0.92, 0.96), cB, 0.32), smoothstep(0.15, 1.7, rr));
  vec3 baseR = mix(cA + 0.02, cA * 0.22 + cB * 0.10, smoothstep(0.1, 1.6, rr));
  // 全幅卡：中心是被主色染色的金属箔，边缘沉入近黑，让角色与烫金线条从暗处浮出来。
  // 底色本身要够暗：正放时环境反射会把它整体抬亮，底色一亮就成了一片灰雾
  vec3 deepS = vec3(0.018, 0.020, 0.036) + cA * 0.07 + cB * 0.03;
  vec3 baseS = mix(cA * 0.24 + cB * 0.05, cB * 0.15, smoothstep(0.1, 1.0, rr));
  baseS = mix(baseS, deepS, smoothstep(0.5, 1.7, rr));
  vec3 baseU = mix(mix(cA * 0.28 + cB * 0.06, cB * 0.17, smoothstep(0.1, 0.9, rr)), deepS, smoothstep(0.45, 1.65, rr));
  float shinyK = clamp(uShinyCard, 0.0, 1.0) * ultra;
  if (shinyK > 0.001) {
    // 闪光大小王专属「克制珠光银彩 UR」基底：
    // 亮度收回到高级珠光区间（0.15 / 0.068 线性），上方通透明亮、往下朝招式区自然渐暗，绝不刺眼发白！
    vec3 prismField = spectral(fract(pb.x * 0.30 + pb.y * 0.26 - uTime * 0.12 + seed * 0.37));
    vec3 prismField2 = spectral(fract(-pb.x * 0.22 + pb.y * 0.34 + uTime * 0.10 + 0.44));
    vec3 chromaMix = mix(prismField, prismField2, 0.50);
    vec3 pearlCenter = mix(vec3(0.155, 0.168, 0.215), mix(cA, chromaMix, 0.58) * 0.28 + vec3(0.055), 0.54);
    vec3 opalEdge = mix(vec3(0.065, 0.078, 0.132), mix(cB, chromaMix, 0.68) * 0.22 + vec3(0.025), 0.60);
    vec3 baseShiny = mix(pearlCenter, opalEdge, smoothstep(0.10, 1.55, rr));
    // 斜向虹彩珍珠丝绸明暗起伏
    float rib = 0.5 + 0.5 * sin(pb.x * 4.4 - pb.y * 3.2 - uTime * 0.85 + seed);
    baseShiny = mix(baseShiny, baseShiny * 0.80 + chromaMix * 0.095, rib * 0.36);
    // 卡牌下半部（技能文字区）平滑往下渐暗，让整体重心沉稳、技能文字清晰高级
    float shinyDown = mix(1.0, 0.46, smoothstep(0.10, -1.65, pb.y));
    baseShiny *= shinyDown;
    baseU = mix(baseU, baseShiny, shinyK);
  }
  vec3 col = baseN * wN + baseR * wR + baseS * wS + baseU * wU;

  // 背景作为金属箔：亮度由环境反射驱动，随倾角流动。
  // 闪光大/小王保留较高金属反射反差（foilK 0.66），呈现高级拉丝亮银珠光层次
  float foilK = (0.30 * wN + 0.55 * wR + 0.80 * wS + mix(0.85, 0.66, shinyK) * wU);
  vec3 nBg = normalize(vec3((vnoise(pb * 190.0) - 0.5) * 0.08, (vnoise(pb * 210.0 + 9.0) - 0.5) * 0.08, 1.0));
  vec3 envBg = env(reflect(-V, nBg)) * uReflect;
  col *= mix(0.92, 0.40, foilK) + mix(0.28, 0.72, foilK) * envBg;
  col += (cA * 0.55 + 0.06) * envBg * 0.20 * foilK;
  if (shinyK > 0.001) {
    vec3 opalSpec = spectral(fract(dot(V.xy, vec2(0.85, 0.65)) * 1.45 + (pb.x * 0.40 - pb.y * 0.32) + uTime * 0.14 + seed));
    float specDown = mix(1.0, 0.52, smoothstep(0.10, -1.55, pb.y));
    col += opalSpec * (0.024 + 0.060 * envBg.g) * specDown * shinyK * uIridescence;
  }

  // 放射光芒
  float nR = 12.0 + floor(hash11(seed) * 9.0);
  float ray = 0.5 + 0.5 * cos(ang * nR + seed * 3.0 - rr * 1.2);
  ray = smoothstep(0.25, 0.75, ray);
  col *= mix(1.0, 0.76 + 0.46 * ray, shinyK * smoothstep(0.20, 0.88, rr));
  col *= 1.0 + ray * (0.10 * wN + 0.45 * wR + 0.55 * wS + mix(0.65, 0.28, shinyK) * wU) * smoothstep(0.3, 0.9, rr);
  if (shinyK > 0.001) {
    vec3 rayTint = mix(vec3(0.86, 0.92, 1.0), spectral(fract(ang * 0.48 + seed - uTime * 0.08)), 0.58);
    col += rayTint * ray * 0.065 * mix(1.0, 0.50, smoothstep(0.10, -1.55, pb.y)) * shinyK * smoothstep(0.22, 0.92, rr);
  }

  // 角色身后的柔光：把主体从背景里托出来。
  // 幅度压小：这是一大片均匀的加光，叠在暗底上就是一层雾，会把「深邃暗部」抬灰
  float halo = exp(-rr * rr * 2.0);
  col += mix(cA, vec3(1.0), 0.4) * halo * (0.04 * wR + 0.06 * wS + mix(0.07, 0.048, shinyK) * wU);

  // 传说卡专属：极光带（缓慢横移的彩虹雾，只铺在背景层上）
  if (ultra > 0.001) {
    float au = dot(pb, normalize(vec2(-0.55, 0.83))) * 0.85 - uTime * 0.15;
    float auB = smoothstep(0.30, 1.0, 0.5 + 0.5 * sin(au * 2.1));
    float auF = 0.5 + 0.5 * sin(au * 5.3 + 1.7);
    col += spectral(fract(au * 0.30 + seed)) * auB * (0.55 + 0.45 * auF) * mix(0.045, 0.095, shinyK) * ultra * uHolo;
    // 放射光束再加密一层：传说卡背后有明显的体积光
    float ray2 = pow(0.5 + 0.5 * cos(ang * 7.0 - uTime * 0.5 + seed * 5.0), 3.0);
    vec3 ray2Col = mix(mix(cA, vec3(1.0), 0.5), spectral(fract(ang * 0.32 + 0.2 + seed)), 0.56 * shinyK);
    col += ray2Col * ray2 * mix(0.07, 0.085, shinyK) * ultra * smoothstep(0.25, 0.85, rr);
  }

  // 全息镭射（基础衍射）：只留很淡的一层，避免整面泛彩虹。
  // 背景上原来那层「细菱格」和「重复斜向光带」都撤掉了：它们是覆盖整张卡的密集斜纹，
  // 和覆膜反光带混在一起分不清主次。细密纹理现在只出现在覆膜反光带的内部。
  vec2 gd0 = normalize(vec2(0.8, 0.6));
  vec3 holo = spectral(fract(dot(L.xy + V.xy, gd0) * 1.6 + (pb.x * 0.75 + pb.y) * 0.22 + seed));
  float holoAmt = (0.05 * wN + 0.11 * wR + 0.08 * wS + mix(0.10, 0.11, shinyK) * wU) * uHolo;
  col += holo * holoAmt * (0.35 + 0.65 * ray);

  // 碎晶镭射：每个晶胞有自己的光栅方向，只有恰好对准光线的晶面才显色
  float shardAmt = (0.16 * wR + 0.30 * wS + mix(0.38, 0.44, shinyK) * wU) * uHolo;
  vec3 vo = voronoi(pb * 2.4 + seed * 3.7);
  vec2 gdS = vec2(cos(vo.y * 6.2832), sin(vo.y * 6.2832));
  float facing = pow(max(dot(normalize(vec3(gdS, 0.7)), Hh), 0.0), 5.0);
  vec3 hc = spectral(fract(dot(L.xy + V.xy, gdS) * 2.2 + vo.z + dot(pb, gdS) * 0.15));
  if (shinyK > 0.001) {
    // 亮彩底碎晶：同时拉出每个晶胞的切面明暗对比与精致彩晶棱线，一眼可见钻切马赛克！
    col *= mix(1.0, 0.68 + 0.48 * vo.z, shinyK * clamp(uHolo, 0.0, 1.0));
  }
  col += hc * shardAmt * (mix(0.05, 0.14, shinyK) + 0.58 * facing) * (0.35 + 0.65 * vo.z);
  col += mix(vec3(1.0), mix(vec3(0.92, 0.95, 1.0), hc, 0.48), shinyK) * shardAmt * mix(0.16, 0.20, shinyK) * smoothstep(0.055, 0.0, vo.x);

  // 纹章（独立深度层）：普通 UR 为烫金，闪光 UR 为炫彩亮银纹章 + 精致深钢蓝刻槽
  float crestR = mix(0.95, 1.14, full);
  vec2 de = (pe - cpos) / crestR;
  float cl = crest(de, seed, 0.013);
  float cw = fwidth(cl) + 1e-5;
  float cm = 1.0 - smoothstep(-cw, cw, cl);
  float crestAmt = (0.55 * wR + 1.0 * wS + 1.0 * wU) * uFoil;
  // 全幅卡下半部是文字面板，纹章在这里淡出
  crestAmt *= 1.0 - smoothstep(mix(-0.18, -0.26, shinyK), mix(-0.60, -0.74, shinyK), pe.y) * full;
  vec2 cdir = normalize(de + 1e-5);
  float ct = clamp(cl / 0.013, -1.0, 1.0);
  vec3 nc = normalize(vec3(cdir * ct * 0.85 * uEmboss, 1.0));
  vec3 crestCol = GOLD * (0.62 + 1.3 * env(reflect(-V, nc)) * uReflect);
  vec3 crestSpec = spectral(fract(dot(V.xy, cdir) * 2.0 + ct * 0.3 + seed));
  crestCol = mix(crestCol, crestCol * (0.6 + 0.9 * crestSpec), ultra * uIridescence);
  if (shinyK > 0.001) {
    // 闪光 UR 神圣几何纹章：精致深钢灰刻槽 + 炫彩亮银双环/多边形/72刻度，冷艳金属感与普通鎏金 UR 一眼区分！
    float engrave = exp(-max(cl, 0.0) * 54.0) * (1.0 - cm);
    col = mix(col, col * vec3(0.28, 0.30, 0.46), engrave * 0.72 * crestAmt * shinyK);
    vec3 shinyCrest = mix(vec3(0.86, 0.92, 1.0), crestSpec, 0.46) * (0.46 + 1.15 * env(reflect(-V, nc)) * uReflect);
    crestCol = mix(crestCol, shinyCrest, shinyK);
  }
  col = mix(col, crestCol, cm * crestAmt);
  col += mix(GOLD, mix(SILVER, crestSpec, 0.55), shinyK) * mix(0.10, 0.12, shinyK) * exp(-max(cl, 0.0) * 45.0) * crestAmt;

  // 纹章内盘：环形拉丝金属
  float radE = length(de);
  float disc = 1.0 - smoothstep(0.62, 0.635, radE);
  float discAmt = (0.8 * wS + 1.0 * wU) * uBrushed;
  float a2 = atan(de.y, de.x);
  float streak = vnoise(vec2(a2 * 90.0, radE * 3.0)) - 0.5;
  vec2 tang = normalize(vec2(-de.y, de.x) + 1e-5);
  vec3 nd = normalize(vec3(tang * streak * 0.55, 1.0));
  vec3 discTint = mix(mix(cA, vec3(1.0), 0.35), mix(spectral(fract(a2 * 0.32 + seed)), vec3(0.75, 0.80, 0.96), 0.42), shinyK);
  vec3 discCol = discTint * (mix(0.26, 0.24, shinyK) + mix(1.2, 0.85, shinyK) * env(reflect(-V, nd)) * uReflect);
  col = mix(col, discCol, disc * discAmt * mix(0.20, 0.30, shinyK));

  // 碎钻闪箔（闪光卡改为炫彩全光谱碎钻闪点）
  float gl = glitter(pb, V, L, 46.0, seed) + glitter(pb, V, L, 78.0, seed + 5.0) * 0.8;
  vec3 glPrism = spectral(fract(pb.x * 1.15 + pb.y * 0.85 - uTime * 0.22 + seed));
  vec3 glCol = mix(vec3(1.0, 0.98, 0.94), mix(glPrism, vec3(0.95, 0.98, 1.04), 0.24), shinyK);
  col += gl * (0.25 * wR + 0.7 * wS + mix(1.0, 1.25, shinyK) * wU) * uDiamond * glCol * 1.1;

  // ================= 角色投影（落在背景层上，方向背离光源） =================
  // 偏移量正比于前景层与背景层之间的落差（深度差 × 整体视差强度）
  float charK = uCharFade;
  vec2 hDiff = (uLayerFg.y - uLayerBg.y) * uParallax * CARD;
  vec2 shOff = L.xy / max(L.z, 0.35) * hDiff * 0.20;
  vec2 uSh = (pb + shOff - cpos) / csize + 0.5;
  vec2 clipWs = fwidth(uSh) * 1.5 + 1e-5;
  vec2 clipAs = smoothstep(-clipWs, vec2(0.0), uSh) * (1.0 - smoothstep(vec2(1.0), vec2(1.0) + clipWs, uSh));
  float sdSh = texture(tSdf, uSh).r;
  float shadow = (1.0 - smoothstep(-2.0, 16.0, sdSh)) * clipAs.x * clipAs.y;
  col *= 1.0 - 0.45 * shadow * (0.35 + 0.65 * rich) * charK;

  // ================= 固定层（缩放 1.00 / 深度 0.00）：卡框 + 文字 + 前景特效 + 覆膜反光 =================
  vec4 fr = texture(tFrame, uFix);
  #ifdef MOBILE_TEXT
  if (fr.a > .001) {
  #endif
  vec4 mk = texture(tMask, uFix);
  vec2 fpx = vec2(1.5 / 800.0, 1.5 / 1120.0);
  float h0 = frameHeight(uFix);
  float hx = frameHeight(uFix + vec2(fpx.x, 0.0)) - h0;
  float hy = frameHeight(uFix + vec2(0.0, fpx.y)) - h0;
  float mh0 = microH(qf);
  vec2 mhG = vec2(microH(qf + vec2(0.008, 0.0)) - mh0, microH(qf + vec2(0.0, 0.008)) - mh0);
  float foilF = mk.r * uFoil;
  vec3 nF = normalize(vec3(-vec2(hx, hy) * 2.4 * uEmboss - mhG * 0.55 * uEmboss * (1.0 - foilF), 1.0));
  vec3 envF = env(reflect(-V, nF)) * uReflect;
  // 金属拉丝：横向的细纹。噪声在 y 方向变化快、x 方向变化慢，法线跟着在 y 方向起伏
  float brS = (vnoise(vec2(qf.x * 3.0, qf.y * 260.0)) - 0.5) * uBrushed;
  vec3 nB = normalize(vec3(nF.x, nF.y + brS * 0.45, nF.z));
  vec3 envB = env(reflect(-V, nB)) * uReflect;
  vec3 frameCol = mix(fr.rgb * (0.74 + 0.5 * envF), fr.rgb * (0.45 + 1.5 * mix(envF, envB, 0.6)), foilF);
  vec2 gdF = normalize(vec2(0.7, 0.7));
  vec3 hcF = spectral(fract(dot(L.xy + V.xy, gdF) * 1.8 + dot(qf, gdF) * 0.25 + seed));
  frameCol += hcF * mk.g * uHolo * mix(0.30, 0.26, shinyK) * (0.45 + 0.55 * mh0);
  col = mix(col, frameCol, fr.a * inFix);
  #ifdef MOBILE_TEXT
  }
  #endif

  // 固定层文字：平面视差时画在这里；3D 模式由第二遍叠在模型之上。
  // 采样放在前面（下面的特效要用到 panelK），真正的合成挪到角色之后 ——
  // 文字、文字框、图标必须盖在宝可梦上面，角色可以压到招式文字的位置。
  #ifdef MOBILE_TEXT
  vec4 tx = uMode > .999 ? vec4(0.) : cardText(uFix, Rf, Hh);
  #else
  vec4 tx = cardText(uFix, Rf, Hh);
  #endif
  // 文字面板是印在卡面上的一层深色底。下面的闪箔已经被它盖住，
  // 但后面叠加的星芒 / 雾丝 / 碎晶还会再飘上来，压在招式文字上。
  // 记下这块区域，后面这些「浮在表面」的效果在这里收敛，让文字保持干净。
  float panelK = tx.a * inFix * (1.0 - uMode);

  // 固定层前景特效：星芒 / 雾丝 / 悬浮碎晶
  float fxAmt = 0.15 * wR + 0.8 * wS + 1.0 * wU;
  if (fxAmt > 0.01) {
    vec2 pf = qf;
    vec3 fx = vec3(0.0);
    // 普通卡：经典三层十字星芒；闪光卡保留轻盈细星点缀，并叠加上方参考图同款的「白芯炫彩描边八芒星」
    for (int i = 0; i < 3; i++) {
      // 第三层（最密）只有传说卡才有：SR 的星芒明显更少更疏
      if (i == 2 && ultra < 0.01) continue;
      float sc = i == 0 ? 3.2 : (i == 1 ? 5.3 : 7.9);
      vec2 gq = pf * sc + float(i) * 17.3 + seed;
      vec2 id = floor(gq);
      vec2 f = fract(gq) - 0.5;
      vec3 rnd = hash32(id);
      vec2 c = (rnd.xy - 0.5) * 0.44;
      float tw = 0.5 + 0.5 * sin(uTime * (0.8 + rnd.z * 1.6) + rnd.z * 40.0 + dot(V.xy, vec2(7.0, -5.0)) * 3.0);
      tw = pow(tw, 3.4);
      vec2 d = f - c;
      float sz = 0.85 + 0.85 * rnd.x;
      d /= sz;
      float core = exp(-dot(d, d) * 300.0);
      float rays = exp(-abs(d.x) * 34.0) * exp(-abs(d.y) * 3.4) + exp(-abs(d.y) * 34.0) * exp(-abs(d.x) * 3.4);
      float haloS = exp(-dot(d, d) * 60.0);
      vec2 toWall = 0.5 - abs(f);
      float win = smoothstep(0.0, 0.18, toWall.x) * smoothstep(0.0, 0.18, toWall.y);
      float vis = step(mix(0.66, 0.52, ultra), rnd.z);
      vec3 normTint = mix(vec3(1.0), spectral(rnd.x + V.x * 2.0), 0.5 + 0.5 * ultra);
      vec3 starPrism = spectral(fract(rnd.x * 1.37 + rnd.y * 0.83 + V.x * 1.8 - uTime * 0.16 + float(i) * 0.31 + seed));
      vec3 tint = mix(normTint, starPrism, shinyK);
      // 闪光卡把细十字星压轻，把视觉主角让给下面的「白芯炫彩描边星」
      float crossWeight = mix(1.0, 0.38, shinyK);
      fx += (core * 2.6 + rays * 1.35 + haloS * 0.14) * tw * vis * tint * win * crossWeight;
    }
    // 文字面板上方只留一点星芒的余光
    fx *= 1.0 - mix(0.55, 0.38, shinyK) * panelK;
    vec2 wp = pf * 1.4 + vec2(0.0, -uTime * 0.12);
    float wisp = fbm(wp + fbm(wp * 1.7 + 3.1) * 0.9);
    wisp = smoothstep(0.52, 0.78, wisp) * smoothstep(0.3, 1.2, length(pf - cpos));
    vec3 wispCol = mix(mix(uColA, vec3(1.0), 0.4), spectral(fract(pf.x * 0.45 - pf.y * 0.35 + seed)), 0.65 * shinyK);
    fx += wisp * wispCol * mix(0.09, 0.14, shinyK) * (0.5 + 0.5 * ultra) * uHolo * (1.0 - mix(0.92, 0.55, shinyK) * panelK);
    // 悬浮碎晶
    vec3 vs = voronoi(pf * 2.8 + seed * 9.1 + vec2(0.0, uTime * 0.03));
    float visS = step(mix(0.93, mix(0.88, 0.82, shinyK), ultra), vs.y) * smoothstep(0.6, 1.1, length(pf - cpos));
    vec2 gdV = vec2(cos(vs.y * 6.2832), sin(vs.y * 6.2832));
    vec3 hcV = spectral(fract(vs.z + dot(L.xy + V.xy, gdV) * 2.0));
    float body = smoothstep(0.03, 0.10, vs.x) * visS;
    float edgeV = (1.0 - smoothstep(0.0, 0.035, vs.x)) * visS;
    fx += (hcV * body * mix(0.07, 0.16, shinyK) + mix(vec3(1.0), hcV, 0.35 * shinyK) * edgeV * mix(0.18, 0.26, shinyK)) * (1.0 - mix(0.90, 0.52, shinyK) * panelK);
    col += fx * fxAmt;
  }

  // （固定层原来还有一层大范围的柔和眩光。它会把光带之外的区域整体抬亮，
  //   和「光带之外保持原始颜色」冲突，已并入下面的反光带主光带。）

  // ================= 前景层（缩放 1.26 / 深度 0.30）：角色 =================
  float pxToCard = csize.x / ${ART_SIZE.toFixed(1)};
  float sdPerPx = max(max(fwidth(q.x), fwidth(q.y)) / pxToCard, 0.02);

  if (charK > 0.002) {
    vec2 sG = texture(tSdf, uC).rg;
    // 梯度用 ±4 像素的差分：范围太小的话，SDF 上残留的一点起伏会让法线方向抖动，
    // 描边粗细（下面的 press）跟着一起抖，边缘就又变得坑坑洼洼
    float e = 4.0 / ${ART_SIZE.toFixed(1)};
    vec2 gRaw = vec2(texture(tSdf, uC + vec2(e, 0.0)).r - texture(tSdf, uC - vec2(e, 0.0)).r,
                     texture(tSdf, uC + vec2(0.0, e)).r - texture(tSdf, uC - vec2(0.0, e)).r);
    vec2 g = normalize(gRaw + 1e-5);
    // 描边粗细变化：朝光的一侧与随机起伏让线条有粗有细
    float press = clamp(0.5 + 0.42 * dot(g, normalize(vec2(-0.3, -1.0))) + 0.55 * (vnoise(uC * 7.0 + seed) - 0.5), 0.0, 1.0);
    float wB = uOutline * (2.4 + 6.6 * press) * mix(0.60, 1.0, rich);
    float wG = uGoldLine * (2.6 + 3.4 * press) * mix(0.55, 1.0, rich);
    float wI = uIridLine * 3.0 * ultra;
    float onB = smoothstep(0.0, 0.3, wB);
    float onG = smoothstep(0.0, 0.5, wG);
    float onI = smoothstep(0.0, 0.5, wI);

    float sdA = sG.x;
    float ink = sG.y;
    vec4 art = texture(tChar, uC);
    float aArt = 1.0 - smoothstep(-sdPerPx, sdPerPx, sdA);
    float aBlk = (1.0 - smoothstep(wB - sdPerPx, wB + sdPerPx, sdA)) * onB;
    float aGld = (1.0 - smoothstep(wB + wG - sdPerPx, wB + wG + sdPerPx, sdA)) * onG;
    float aIrd = (1.0 - smoothstep(wB + wG + wI - sdPerPx, wB + wG + wI + sdPerPx, sdA)) * onI;

    // 轮廓流光：相位跟着位置走，所以是「沿着轮廓流动」的光带，而不是整圈一起亮。
    // 两道方向相反的斜向光带 + 一圈缓慢旋转的高光 + 沿切线的细碎流光
    float ga = atan(g.y, g.x);
    vec2 fd1 = normalize(vec2(0.84, 0.54));
    vec2 fd2 = normalize(vec2(-0.62, 0.78));
    float ph1 = dot(uC, fd1) * 2.2 - uTime * 0.42;
    float ph2 = dot(uC, fd2) * 3.1 + uTime * 0.33;
    float sweep = pow(0.5 + 0.5 * cos(ph1 * 6.2832), 16.0) + 0.75 * pow(0.5 + 0.5 * cos(ph2 * 6.2832), 26.0);
    float orbit = 0.55 * pow(0.5 + 0.5 * cos(ga - uTime * 1.25), 30.0);
    float run = 0.5 + 0.5 * sin(dot(uC, vec2(58.0, 37.0)) - uTime * 7.0 + ga * 3.0);
    float flow = (sweep * (0.70 + 0.55 * run) + orbit) * uFlow;

    // 描边辉光：与 UR 卡保持一致的金色 + 薄膜光谱辉光
    float outerEdge = wB + wG + wI;
    float gDist = max(sdA - outerEdge, 0.0);
    float gNear = exp(-gDist / 3.4);
    float gFar = exp(-gDist / 14.0);
    vec3 gCol = spectral(fract(dot(V.xy, g) * 1.4 + uTime * 0.10 + seed));
    vec3 glow = mix(GOLD, gCol, 0.35 + 0.65 * ultra) * (gNear * 1.05 + gFar * 0.50) * (0.55 + 0.75 * flow);
    float glowK = 0.16 * rich + 0.36 * wS + 0.80 * wU;
    col += glow * glowK * uGlow * charK * inFg * mix(uFoil, uIridescence, ultra);

    // 炫彩描边（最外圈，仅传说卡，与 UR 卡效果完全一致）
    if (aIrd > 0.001) {
      float t = clamp((sdA - (wB + wG)) / max(wI, 0.001), 0.0, 1.0);
      vec3 n = normalize(vec3(g * (t * 2.0 - 1.0) * 0.8, 1.0));
      float film = dot(V, n) * 1.4 + t * 0.5 + dot(L.xy + V.xy, g) * 1.5;
      vec3 ic = spectral(fract(film + seed));
      vec3 c = mix(vec3(0.9), ic, 0.75) * (0.45 + 1.1 * env(reflect(-V, n)) * uReflect) + ic * 0.22;
      c += ic * flow * 1.2;
      col = mix(col, c, aIrd * uIridescence * charK * inFg);
    }

    // 炫彩金色描边（与 UR 卡保持一致的凸起拉丝烫金 + 流动光谱色）
    if (aGld > 0.001) {
      float t = clamp((sdA - wB) / max(wG, 0.001), 0.0, 1.0);
      vec3 n = normalize(vec3(g * (t * 2.0 - 1.0) * 0.9 * uEmboss, 1.0));
      float br = (vnoise(vec2(uC.x * 300.0, uC.y * 6.0)) - 0.5) * uBrushed;
      vec3 nb = normalize(vec3(n.xy + vec2(br * 0.35, 0.0), n.z));
      vec3 c = GOLD * (0.42 + 1.5 * env(reflect(-V, nb)) * uReflect) * uFoil;
      c += GOLD * flow * 1.3 + vec3(1.0, 0.95, 0.85) * flow * 0.5;
      c = mix(c, c * (0.65 + 0.95 * spectral(fract(dot(V.xy, g) * 2.0 + t * 0.3 + seed))), uIridescence * mix(0.45, 0.7, ultra));
      col = mix(col, c, aGld * charK * inFg);
    }

    // 黑色描边（粗细变化）
    if (aBlk > 0.001) {
      float t = clamp(sdA / max(wB, 0.001), 0.0, 1.0);
      vec3 n = normalize(vec3(g * (t * 2.0 - 1.0) * 0.55, 1.0));
      vec3 dark = mix(mix(cA * 0.16, vec3(0.012), 0.45), vec3(0.012, 0.012, 0.016), rich);
      float spec = pow(max(dot(n, Hh), 0.0), 70.0);
      vec3 c = dark + env(reflect(-V, n)) * uReflect * 0.05 * uGloss + spec * 0.35 * uGloss * uReflect;
      c += vec3(1.0, 0.97, 0.9) * flow * 0.28 * (1.0 - t);
      col = mix(col, c, aBlk * charK * inFg);
    }

    // 角色本体
    if (aArt > 0.001) {
      vec3 ac = art.rgb;
      float lum = dot(ac, vec3(0.299, 0.587, 0.114));
      ac = mix(vec3(lum), ac, 1.0 + 0.18 * uToon);
      vec3 post = floor(ac * 9.0 + 0.5) / 9.0;
      ac = mix(ac, post, 0.16 * uToon);
      ac = mix(ac, ac * ac * (3.0 - 2.0 * ac), 0.30 * uToon);
      ac = mix(ac, ac * 0.45, ink * 0.5 * uToon);
      float rim = smoothstep(-3.4, -2.4, sdA) * (1.0 - smoothstep(-1.1, -0.2, sdA));
      ac = mix(ac, vec3(1.0, 0.96, 0.88), rim * 0.45 * rich);
      float bev = smoothstep(-9.0, 0.0, sdA);
      vec3 n = normalize(vec3(g * bev * 0.5 * uEmboss, 1.0));
      float fres = pow(1.0 - max(V.z, 0.0), 3.0);
      ac += env(reflect(-V, n)) * uReflect * (0.07 + 0.5 * fres) * uGloss;
      ac += pow(max(dot(n, Hh), 0.0), 90.0) * 0.5 * uGloss * uReflect;
      vec2 gdC = normalize(vec2(0.6, 0.8));
      vec3 hcC = spectral(fract(dot(L.xy + V.xy, gdC) * 1.5 + dot(qg, gdC) * 0.3 + seed));
      ac += hcC * lum * lum * 0.22 * uHolo * rich;
      col = mix(col, ac, aArt * charK * inFg);
    }
  }

  // （卡框 / 前景特效在固定层，位于前景层之下；文字层在角色之上）

  // ================= 闪光卡专属：柔和自然晕染的「白芯炫彩晕染星」（三层错角无规律自然散落，彻底消除生硬粗描边与方格排列感） =================
  if (shinyK > 0.001) {
    vec2 spf = qf;
    float inArtArea = smoothstep(-0.07, -0.14, edge); // 限制在银白外边框以内
    // 三个互不相称的旋转非均匀坐标系，让星星呈现完全自然有机、疏密有致的星辰散布（绝不排成横竖队列）
    for (int j = 0; j < 3; j++) {
      float rotA = j == 0 ? 0.21 : (j == 1 ? 0.89 : -0.54);
      float cR = cos(rotA);
      float sR = sin(rotA);
      vec2 rotP = vec2(spf.x * cR - spf.y * sR, spf.x * sR + spf.y * cR);
      vec2 sc = j == 0 ? vec2(1.62, 1.42) : (j == 1 ? vec2(2.48, 2.86) : vec2(3.75, 3.32));
      vec2 gq = rotP * sc + vec2(float(j) * 13.37 + seed * 2.1, float(j) * 7.91 - seed * 1.4);
      vec2 id = floor(gq);
      vec2 f = fract(gq) - 0.5;
      vec3 rnd = hash32(id + float(j) * 43.7);
      // 自然的星等稀疏度：大星少而疏、中星错落、小星点缀，角色正脸略留呼吸感
      float distC = length(spf - cpos * 0.9);
      float keepProb = j == 0
        ? mix(0.86, 0.66, smoothstep(0.42, 1.15, distC))
        : (j == 1 ? mix(0.88, 0.68, smoothstep(0.36, 1.12, distC)) : mix(0.86, 0.64, smoothstep(0.28, 1.05, distC)));
      if (rnd.z > keepProb) {
        // 大幅度有机偏移，彻底打破格子对齐感
        vec2 c = (rnd.xy - 0.5) * 0.42;
        // 再把星芒本身转回正交（略带极微随机倾角），保持闪光星的优雅朝向
        vec2 dRot = f - c;
        float backA = -rotA + (rnd.z - 0.8) * 0.22;
        float cb = cos(backA);
        float sb = sin(backA);
        vec2 d = vec2(dRot.x * cb - dRot.y * sb, dRot.x * sb + dRot.y * cb);
        float rStar = j == 0
          ? (0.14 + 0.09 * rnd.x)
          : (j == 1 ? (0.11 + 0.08 * rnd.y) : (0.085 + 0.065 * rnd.x));
        float sd = sdShinySparkle(d, rStar);
        // 无死硬边缘：极柔羽化亮白星芯 + 纤细柔边炫彩内晕 + 向四周自然扩散的多层虹彩光学晕染 + 细芒衍射针光
        float softCore = smoothstep(rStar * 0.14, -rStar * 0.12, sd);
        float hotCenter = exp(-dot(d, d) / max(rStar * rStar * 0.16, 1e-4));
        float fineFringe = exp(-pow(max(sd, 0.0) / max(rStar * 0.16, 0.008), 1.35)) * (1.0 - softCore * 0.72);
        float diffuseHalo = exp(-max(sd, 0.0) / max(rStar * 0.58, 0.02)) * 0.56
          + exp(-max(sd, 0.0) / max(rStar * 1.35, 0.04)) * 0.24;
        // 沿十字方向的极细柔和光学星针，让星尖自然融化进卡面空气里
        float needle = (exp(-abs(d.y) / max(rStar * 0.09, 0.006)) * exp(-abs(d.x) / max(rStar * 0.95, 0.02))
          + exp(-abs(d.x) / max(rStar * 0.09, 0.006)) * exp(-abs(d.y) / max(rStar * 0.95, 0.02))) * 0.55;
        vec2 toWall = 0.5 - abs(f);
        float win = smoothstep(0.0, 0.18, toWall.x) * smoothstep(0.0, 0.18, toWall.y);
        float tw = 0.62 + 0.38 * pow(0.5 + 0.5 * sin(uTime * (1.4 + rnd.x * 2.2) + rnd.y * 34.0 + dot(V.xy, vec2(5.0, -3.5))), 1.6);
        float angS = atan(d.y, d.x);
        vec3 sPrism = spectral(fract(angS * 0.34 + rnd.x * 1.9 + dot(V.xy, vec2(0.85, 0.65)) - uTime * 0.20 + seed));
        vec3 sPrism2 = spectral(fract(angS * 0.34 + rnd.x * 1.9 + 0.28 + dot(V.xy, vec2(0.85, 0.65)) - uTime * 0.20 + seed));
        float visK = win * tw * inArtArea * (1.0 - 0.68 * panelK) * shinyK;
        // 光学叠加：外围炫彩柔雾自然晕开 → 纤细炫彩星缘 → 柔和亮白星芯与星针（零生硬黑边/粗边）
        col += (sPrism2 * diffuseHalo * 0.62 + sPrism * fineFringe * 0.85 + mix(vec3(0.96, 0.98, 1.04), sPrism, 0.32) * needle * 0.72) * visK;
        col = mix(col, mix(vec3(0.92, 0.95, 1.0), sPrism, 0.14), clamp((softCore * 0.72 + hotCenter * 0.45) * visK, 0.0, 0.88));
        col += vec3(0.95, 0.98, 1.04) * hotCenter * 0.42 * visK;
      }
    }
  }

  // 文字层：盖在角色之上。角色可以压到招式文字的位置，但字和文字框必须在上面。
  col = mix(col, tx.rgb, panelK);

  // ================= 覆膜：反光带（局部亮膜） =================
  // 一条宽大的主反光带 + 两到三条宽度不一的细辅光带，全部用高斯函数生成，
  // 位置由反射向量驱动 —— 鼠标转动卡牌，整组光带跟着扫过卡面。
  // 光带之外不加任何东西：不用高频重复的正弦波纹，避免整张卡被密集斜纹覆盖。
  {
    // 斜向反光方向
    vec2 dir = normalize(vec2(1.0, 0.65));
    // 反射向量驱动光带位置
    float offset = dot(Rf.xy, dir) * 0.8;
    // 修正卡牌宽高比：卡面单位 q（±1.25 × ±1.75）归一化成 1 宽
    vec2 bp = q / CARD.x;
    float d = dot(bp, dir) - offset;

    // 高斯光带。主光带半宽 0.15（约卡宽的 20%~30%，边缘柔和、中心明亮）；
    // 细光带半宽 0.008 ~ 0.025（约卡宽的 1%~5%），分布在主光带两侧，间距各不相同。
    float d1 = d - 0.18;
    float d2 = d - 0.23;
    float d3 = d + 0.20;
    float mainBand = exp(-(d * d) / 0.0225);
    float thinBand1 = exp(-(d1 * d1) / 0.000625);
    float thinBand2 = exp(-(d2 * d2) / 0.000064);
    float thinBand3 = exp(-(d3 * d3) / 0.000256);

    // 稀有度决定光带数量：N 只有主光带，R 加一条细光带，SR 两条，UR 三条
    float gR = smoothstep(0.0, 1.0, r);
    float gS = smoothstep(1.0, 2.0, r);
    float reflection =
        mainBand * 0.65 +
        thinBand1 * 0.35 * gR +
        thinBand2 * 0.50 * gS +
        thinBand3 * 0.20 * ultra;

    // 材质：N 柔和纯白 → R 银白 → SR 轻微虹彩色散 → UR 丰富的光谱渐变 → 闪光 UR 强炫彩卡牌表面膜反光
    vec3 bandCol = mix(vec3(1.0), vec3(0.90, 0.95, 1.0), gR);
    vec3 spec = spectral(fract(d * mix(1.9, 2.6, shinyK) + dot(V.xy, dir) * mix(0.9, 1.4, shinyK) - uTime * 0.16 * shinyK + seed));
    bandCol = mix(bandCol, mix(bandCol, spec, 0.24), gS);
    bandCol = mix(bandCol, mix(bandCol, spec, mix(0.50, 0.88, shinyK)), ultra);

    // 光带内部的精密几何微纹理：细密菱形格 + 交点亮点。只在光带里出现（UR），
    // 光带之外保持干净。微纹理只调制光带亮度，不改变光带的形状；
    // 像素覆盖范围过大（卡牌缩得很小）时淡出，避免摩尔纹。
    vec2 mp = bp * 46.0;
    float la = abs(fract(mp.x + mp.y) - 0.5);
    float lb = abs(fract(mp.x - mp.y) - 0.5);
    float micro = smoothstep(0.38, 0.5, max(la, lb)) * 0.45 + smoothstep(0.42, 0.5, min(la, lb)) * 0.85;
    float microFade = 1.0 - smoothstep(0.25, 0.60, max(fwidth(mp.x), fwidth(mp.y)));
    reflection *= mix(1.0, 0.62 + 0.66 * micro, 0.60 * ultra * microFade);

    // 卡边比中间更容易反光
    reflection *= 0.80 + 0.20 * smoothstep(0.15, 1.0, max(abs(q.x) / 1.25, abs(q.y) / 1.75));
    // 文字面板上收一点：反光带还要看得见，但不能把黑色文字牌和招式文字冲淡
    reflection *= 1.0 - mix(0.84, 0.62, shinyK) * panelK;
    // 只有底色已经接近纯白时才收敛：再叠一层白只会顶到高光软肩，白白浪费。
    float baseLum = dot(col, vec3(0.299, 0.587, 0.114));
    float lift = 1.0 - mix(0.15, 0.36, shinyK) * smoothstep(mix(0.55, 0.36, shinyK), 0.95, baseLum);
    col += bandCol * reflection * mix(0.46, 0.38, shinyK) * lift * uGloss * uReflect;
  }

  // ================= 传说卡专属：边框流光 =================
  if (ultra > 0.001) {
    float ea = atan(q.y * 1.4, q.x);
    float per = 0.5 + 0.5 * cos(ea * 2.0 - uTime * 1.1);
    float edgeBand = smoothstep(-0.085, -0.040, edge) * (1.0 - smoothstep(-0.016, 0.0, edge));
    vec3 ec = spectral(fract(ea * 0.16 + uTime * 0.08 + seed));
    col += ec * edgeBand * (pow(per, 6.0) * 1.15 + 0.16) * ultra * uIridescence;
  }

  // ================= 闪光大王/小王专属：炫彩卡牌表面全息膜反光（随倾角与时间扫过卡面的宽彩膜 + 细丝棱镜光带） =================
  if (shinyK > 0.001) {
    float diagS = vUv.x * 0.76 + vUv.y * 0.65;
    float tiltOff = dot(Rf.xy, normalize(vec2(0.76, 0.65))) * 0.42;
    float sweepPos = 0.62 + 0.46 * sin(uTime * 0.78 + seed * 0.23) + tiltOff;
    float sBand = exp(-pow((diagS - sweepPos) / 0.19, 2.0));
    float sCore = exp(-pow((diagS - sweepPos) / 0.036, 2.0));
    float sSub1 = exp(-pow((diagS - (sweepPos - 0.21)) / 0.026, 2.0)) * 0.62;
    float sSub2 = exp(-pow((diagS - (sweepPos + 0.18)) / 0.022, 2.0)) * 0.48;
    // 光带内部叠加精密全息棱镜微纹
    vec2 smp = (q / CARD.x) * 44.0;
    float sla = abs(fract(smp.x + smp.y) - 0.5);
    float slb = abs(fract(smp.x - smp.y) - 0.5);
    float sMicro = smoothstep(0.37, 0.5, max(sla, slb)) * 0.45 + smoothstep(0.41, 0.5, min(sla, slb)) * 0.85;
    float sMicroFade = 1.0 - smoothstep(0.25, 0.60, max(fwidth(smp.x), fwidth(smp.y)));
    float sPat = mix(1.0, 0.62 + 0.68 * sMicro, 0.62 * sMicroFade);
    vec3 prismFilm = spectral(fract(diagS * 1.85 - sweepPos * 0.9 - uTime * 0.18 + dot(V.xy, vec2(0.8, 0.6)) * 0.9 + seed));
    vec3 prismFilm2 = spectral(fract(diagS * 2.4 + 0.35 + uTime * 0.14 + seed));
    vec3 pearlGlow = mix(prismFilm, vec3(0.96, 0.98, 1.04), 0.28);
    float sMask = 1.0 - 0.48 * panelK;
    col += (prismFilm * (sBand * 0.22 + sSub1 * 0.34) + prismFilm2 * sSub2 * 0.28 + pearlGlow * sCore * 0.24) * sPat * sMask * shinyK;

    // 全卡细密高精彩虹碎钻闪点
    float sg1 = glitter(qf, V, L, 36.0, seed + 11.3);
    float sg2 = glitter(qf, V, L, 68.0, seed + 27.1) * 0.85;
    vec3 sgCol = mix(spectral(fract(qf.x * 0.95 + qf.y * 0.75 - uTime * 0.28 + seed)), vec3(0.96, 0.98, 1.04), 0.22);
    col += sgCol * (sg1 + sg2) * 0.58 * (1.0 - 0.42 * panelK) * shinyK;

    // 银白外边框上的细腻虹彩折射流光（保持银白主调，仅在流动高光处泛彩虹）
    float eaS = atan(q.y * 1.4, q.x);
    float sRim = smoothstep(-0.088, -0.022, edge) * (1.0 - smoothstep(-0.006, 0.004, edge));
    float sRimWave = pow(0.5 + 0.5 * cos(eaS * 2.0 - uTime * 1.6), 3.0);
    vec3 sRimCol = mix(SILVER, spectral(fract(eaS * 0.38 - uTime * 0.22 + seed)), 0.55 + 0.35 * sRimWave);
    col += sRimCol * sRim * (0.24 + 0.34 * sRimWave) * shinyK;
  }

  // ================= 抽卡展开界面：大小王专属反光膜流光（小王银白冰蓝 / 大王鎏金暖阳） =================
  if (uJokerFilm > 0.5 && ultra > 0.001 && shinyK < 0.5) {
    float isBig = step(1.5, uJokerFilm);
    vec3 jk1 = mix(vec3(0.74, 0.88, 1.00), vec3(1.00, 0.76, 0.30), isBig);
    vec3 jk2 = mix(vec3(0.98, 0.99, 1.00), vec3(1.00, 0.96, 0.78), isBig);
    // 复刻斗地主大小王反光膜：沿左上→右下优雅来回扫过的单道宽柔反光膜 + 锐利高光芯 + 副细丝反光 + 左上角受光 + 牌缘辉光
    float diag = vUv.x * 0.74 + vUv.y * 0.67;
    float pos = 0.70 + 0.44 * sin(uTime * 0.82 + seed * 0.17);
    float band = exp(-pow((diag - pos) / 0.165, 2.0));
    float core = exp(-pow((diag - pos) / 0.042, 2.0));
    float subBand = exp(-pow((diag - (pos - 0.22)) / 0.022, 2.0)) * 0.42;
    vec2 hv = vUv - vec2(0.16, 0.86);
    float hl = exp(-dot(hv, hv) * 7.2);
    float rimLine = smoothstep(-0.095, -0.024, edge) * (1.0 - smoothstep(-0.008, 0.004, edge));
    float rimPulse = 0.76 + 0.24 * sin(uTime * 2.1 + diag * 3.2);
    vec3 prismTint = spectral(fract(diag * 0.9 - uTime * 0.18 + seed));
    float filmMask = 1.0 - 0.56 * panelK;
    vec3 film = mix(jk1, prismTint, 0.20) * (band * 0.36 + subBand * 0.65 + hl * 0.20)
      + jk2 * (core * 0.40 + hl * 0.14);
    col += film * filmMask * ultra;
    col += mix(jk1, jk2, 0.55) * rimLine * 0.92 * rimPulse * ultra;
  }

  // 稀有度切换时的闪光
  float flashT = dot(q, normalize(vec2(0.6, 0.8))) - (uFlash * 5.0 - 2.6);
  col += vec3(1.0, 0.98, 0.94) * exp(-flashT * flashT * 5.0) * uFlash * 0.9;

  col = softClip(col) * uDim;
  #ifdef MOBILE_TEXT
  // Flat cards already contain their text. Fold the overlay's edge glint
  // into this pass and reserve the second layer for live 3D foregrounds.
  if (uMode <= .001 && edge > -.035) {
    float rim = smoothstep(-.035,-.004,edge)*.55;
    vec3 metal = mix(SILVER,GOLD,full)*(.45 + 1.1*env(normalize(Rf+vec3(q*1.5,0.)))*uReflect);
    col = mix(col,softClip(mix(tx.rgb,metal,rim))*uDim,rim);
  }
  #endif
  gl_FragColor = vec4(col, shapeA * uFade);
  #include <colorspace_fragment>
}
`;
