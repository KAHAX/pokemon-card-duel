// GLSL 着色器集合
// 卡牌：分层视差（背景 / 纹章 / 角色 / 前景特效 / 卡框）+ 多种实体卡工艺
// 工艺：动态烫金、全息镭射、虹彩折射、轮廓流光、浮雕压纹、局部亮膜、碎钻闪箔、金属拉丝

export const COMMON = /* glsl */ `
const float PI = 3.14159265359;

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec3 hash32(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }

float vnoise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p){
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}

// 周期为 1 的细线，线宽 w
float line(float x, float w){ float d = abs(fract(x) - 0.5); return 1.0 - smoothstep(0.5 - w, 0.5, d); }

float sdRoundBox(vec2 p, vec2 b, float r){
  vec2 d = abs(p) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}

float sdStar(vec2 p, float r, float n, float m){
  float an = PI / n;
  float en = PI / m;
  vec2 acs = vec2(cos(an), sin(an));
  vec2 ecs = vec2(cos(en), sin(en));
  float bn = mod(atan(p.x, p.y), 2.0 * an) - an;
  p = length(p) * vec2(cos(bn), abs(sin(bn)));
  p -= r * acs;
  p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / ecs.y);
  return length(p) * sign(p.x);
}

// 光谱色（Zucconi 拟合），比 HSV 彩虹更接近真实的衍射 / 薄膜干涉色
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

// 程序化摄影棚环境：暗房 + 几盏柔光箱，用于金属 / 亮膜的反射
float softbox(vec3 r, vec3 c, vec3 rt, vec3 up, float hw, float hh, float soft){
  float cz = dot(r, c);
  if (cz <= 0.0) return 0.0;
  vec2 l = vec2(dot(r, rt), dot(r, up)) / cz;
  vec2 d = abs(l) - vec2(hw, hh);
  return 1.0 - smoothstep(-soft, soft, max(d.x, d.y));
}

vec3 env(vec3 r){
  vec3 col = mix(vec3(0.010, 0.011, 0.016), vec3(0.070, 0.076, 0.100), smoothstep(-0.3, 1.0, r.y));
  vec3 c1 = normalize(vec3(-0.46, 0.50, 0.73));
  vec3 r1 = normalize(cross(vec3(0.0, 1.0, 0.0), c1));
  col += vec3(1.0, 0.96, 0.90) * 3.0 * softbox(r, c1, r1, cross(c1, r1), 0.30, 0.20, 0.12);
  vec3 c2 = normalize(vec3(0.72, 0.06, 0.69));
  vec3 r2 = normalize(cross(vec3(0.0, 1.0, 0.0), c2));
  col += vec3(0.70, 0.82, 1.0) * 2.1 * softbox(r, c2, r2, cross(c2, r2), 0.09, 0.55, 0.07);
  vec3 c3 = normalize(vec3(0.06, -0.74, 0.67));
  vec3 r3 = normalize(cross(vec3(0.0, 0.0, 1.0), c3));
  col += vec3(1.0, 0.88, 0.76) * 0.75 * softbox(r, c3, r3, cross(c3, r3), 0.75, 0.06, 0.06);
  vec3 c4 = normalize(vec3(0.22, 0.86, 0.46));
  vec3 r4 = normalize(cross(vec3(0.0, 0.0, 1.0), c4));
  col += vec3(0.90, 0.95, 1.0) * 1.1 * softbox(r, c4, r4, cross(c4, r4), 0.62, 0.08, 0.07);
  // 正前方的大面积柔光：让卡面在正对时也有柔和的明暗过渡。
  // 强度压得很低：这盏灯几乎正对镜头，卡面正放时它会把整块箔面均匀提亮，
  // 暗部被抬成一片灰雾。金箔要「正对时沉下去、转动时才亮起来」才有金属感，
  // 所以主光交给四周那几盏斜射的柔光箱（c1~c4）。
  vec3 c5 = normalize(vec3(-0.22, 0.34, 0.91));
  vec3 r5 = normalize(cross(vec3(0.0, 1.0, 0.0), c5));
  col += vec3(1.0, 0.98, 0.95) * 0.30 * softbox(r, c5, r5, cross(c5, r5), 0.55, 0.38, 0.35);
  return col;
}

// 碎钻闪箔：每个微晶面有随机法线，只有恰好对准半程向量的才会闪
float glitter(vec2 p, vec3 V, vec3 L, float scale, float seed){
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  vec3 rnd = hash32(id + seed);
  vec2 c = (rnd.xy - 0.5) * 0.6;
  vec3 fn = normalize(vec3((rnd.xy - 0.5) * 1.7, 1.0));
  float d = length(f - c);
  float spark = pow(max(dot(fn, normalize(V + L)), 0.0), 180.0);
  return spark * smoothstep(0.45, 0.08, d) * step(0.3, rnd.z);
}

// Voronoi：x = 到最近边界的近似距离(F2-F1)，y / z = 晶胞随机数
vec3 voronoi(vec2 x){
  vec2 n = floor(x);
  vec2 f = fract(x);
  float d1 = 8.0;
  float d2 = 8.0;
  vec2 best = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; best = n + g; }
      else if (d < d2) { d2 = d; }
    }
  }
  return vec3(sqrt(d2) - sqrt(d1), hash21(best + 3.1), hash21(best + 7.7));
}

// 高光软肩，避免过曝
vec3 softClip(vec3 x){
  x = max(x, 0.0);
  vec3 over = max(x - 0.62, 0.0);
  return min(x, vec3(0.62)) + 0.38 * (1.0 - exp(-over / 0.38));
}
`;

// ------------------------------------------------------------------ 背景光晕
export const BG_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

export const BG_FRAG = /* glsl */ `
uniform vec2 uRes;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec2 uCenter;
uniform float uTime;
uniform float uGlow;
uniform float uFloor;
uniform float uDim;
uniform float uPack;
varying vec2 vUv;

${COMMON}

void main(){
  vec2 uv = vUv;
  float asp = uRes.x / uRes.y;
  vec2 p = (uv - uCenter) * vec2(asp, 1.0);
  float d = length(p);

  // Dark gallery with two shaped softboxes and a card-coloured bounce.
  vec3 warm = vec3(1.0, .50, .16);
  vec3 cool = vec3(.042, .38, 1.);
  vec3 hue = uColA / max(.15,max(uColA.r,max(uColA.g,uColA.b)));
  vec3 tint = mix(hue, uColB, .16);
  vec3 col = vec3(.0011, .0022, .0068);
  float border = abs(p.x);
  float surround = exp(-p.x*p.x*8.-p.y*p.y*4.7);
  float aureole = exp(-abs(border-.218)*15.-p.y*p.y*8.);
  float mask = 1. - .52*uPack;
  col += (tint*(.065*surround + .079*aureole) + vec3(.008,.012,.032)*surround)*uGlow*mask;
  float top = smoothstep(-.32,.58,p.y);
  // Broad, smooth falloff without streaks or projected light masks.
  vec2 falloff = vec2((border - .40)*3.8,(p.y - .34)*2.6);
  float beamMask = exp(-dot(falloff,falloff));
  vec3 gel = mix(warm,cool,smoothstep(-.12,.12,p.x));
  col += gel * .083 * beamMask * top * uGlow;
  float glimmer = exp(-p.x*p.x*4.2 - (p.y+.355)*(p.y+.355)*108.);
  col += mix(cool,tint,.72)*glimmer*.045*uFloor;
  col += vec3(.015,.027,.10)*smoothstep(.3,1.,uv.y)*exp(-border*border*2.4);
  col += gel * .036 * exp(-abs(border-.51)*6.4-abs(p.y+.16)*5.);
  // 悬浮微尘：极细的空气尘埃颗粒 + 稀疏的萤火虫小光点（不再用大颗失焦光斑球）
  vec2 dm = uv * vec2(asp, 1.0);
  // 细尘：密集网格里只点亮少量格子，颗粒极小、缓慢漂移并各自明暗闪烁
  vec2 dq = dm * 26.0 + vec2(uTime * 0.05, -uTime * 0.035);
  vec2 di = floor(dq);
  vec2 df = fract(dq) - 0.5;
  vec3 dr = hash32(di);
  vec2 dc = (dr.xy - 0.5) * 0.55;
  dc.x += cos(uTime * 0.24 + dr.x * 6.28) * 0.06;
  dc.y += sin(uTime * 0.31 + dr.z * 6.28) * 0.07;
  vec2 dd = df - dc;
  float dcore = exp(-dot(dd, dd) * 1500.0);
  float dhalo = exp(-dot(dd, dd) * 280.0);
  float dtw = 0.5 + 0.5 * sin(uTime * (0.7 + dr.z * 1.9) + dr.x * 40.0);
  float dust = (dcore + dhalo * 0.16) * (0.30 + 0.70 * dtw) * step(0.50, dr.z);
  // 萤火虫：更稀疏的暖色 / 青绿色小光点，缓慢游移、呼吸闪烁
  vec2 fq = dm * 8.0 + vec2(uTime * 0.024, uTime * 0.016);
  vec2 fi = floor(fq);
  vec2 ff = fract(fq) - 0.5;
  vec3 fr = hash32(fi + 31.3);
  vec2 fc = (fr.xy - 0.5) * 0.6;
  fc.x += sin(uTime * 0.37 + fr.z * 6.28) * 0.15;
  fc.y += cos(uTime * 0.29 + fr.x * 6.28) * 0.13;
  vec2 fd = ff - fc;
  float fcore = exp(-dot(fd, fd) * 2400.0);
  float fhalo = exp(-dot(fd, fd) * 260.0);
  float ffly = pow(0.5 + 0.5 * sin(uTime * (0.55 + fr.y * 0.9) + fr.z * 25.0), 2.4);
  float fly = (fcore * 1.35 + fhalo * 0.26) * ffly * step(0.78, fr.z);
  vec3 flyCol = mix(vec3(1.0, 0.80, 0.42), vec3(0.78, 1.0, 0.66), fr.y);
  col += dust * 0.105 * mix(vec3(1.0), warm, 0.35) * uGlow * (0.45 + 0.55 * beamMask);
  col += fly * 0.080 * flyCol * uGlow * (0.40 + 0.60 * beamMask);

  // ---------- 开包舞台：只在开包界面叠加（uPack 0→1），展厅保持原样 ----------
  if (uPack > 0.001) {
    float pk = uPack;
    // 舞台地面：低处的一汪柔光，卡包环就立在这上面
    vec2 pq = (uv - vec2(0.5, 0.185)) * vec2(asp * 0.85, 1.0);
    float pool = exp(-(pq.x * pq.x * 2.2 + pq.y * pq.y * 130.0));
    col += mix(warm, vec3(1.0, 0.92, 0.82), 0.35) * pool * 0.070 * pk;

    // 舞台地面只留灯光，不铺任何图案（没有地砖线、没有徽记）

    // 舞台背后的光幕：自顶部垂下的柔光束
    float curtain = exp(-p.x*p.x*6.0);
    curtain *= smoothstep(0.18, 0.95, uv.y) * smoothstep(0.0, 0.25, uv.x) * smoothstep(1.0, 0.75, uv.x);
    col += mix(cool, warm, 0.4) * curtain * 0.048 * pk;
    // 中央聚光：竖向椭圆光晕，把卡包环从暗处托出来
    vec2 sp2 = (uv - vec2(0.5, 0.56)) * vec2(asp, 1.35);
    col += mix(tint, warm, .24) * 0.038 * exp(-dot(sp2, sp2) * 3.0) * pk;
    // 开包界面里漂浮的亮尘更多、更亮
    col += dust * 0.055 * mix(warm, vec3(1.0), 0.4) * pk * (0.4 + 0.6 * curtain);
    col += fly * 0.045 * flyCol * pk * (0.4 + 0.6 * curtain);
    // 顶部压暗，做出舞台的纵深
    col *= 1.0 - 0.26 * smoothstep(0.72, 1.0, uv.y) * pk;
  }

  // 暗角：把四角压进深色（别压太狠，角落的暖光和蓝光要留得住）
  float vg = length((uv - 0.5) * vec2(1.15, 1.3));
  col *= 1.0 - 0.52 * smoothstep(0.34, 1.08, vg);
  col *= uDim;
  col += (hash21(uv * uRes + fract(uTime) * 61.0) - 0.5) * 0.0016;
  // The HDR target stores foreground coverage in alpha. RGB still fully fills the background.
  gl_FragColor = vec4(max(col, 0.0), 0.0);
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ 卡包
export const PACK_VERT = /* glsl */ `
attribute float sheet;
uniform float uCut;
uniform float uAway;
uniform float uStrip;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vPos;
varying float vSheet;

const float TEAR_V = 0.868;
const float PACK_H = 3.0;
const float PACK_W = 2.0;

void main(){
  vUv = uv;
  vSheet = sheet;
  vec3 p = position;
  vec3 n = normal;
  if (uStrip > 0.5) {
    // 已切开的部分微微翘起，露出一道缝
    float cutK = smoothstep(0.0, 0.14, uCut) * step(uv.x, uCut);
    p.y += cutK * 0.028;

    // 整条封口：像撕胶带一样捏住左端往上提 —— 以右端为支点绕 z 轴转，
    // 同时整条向后卷起来；翻到竖直之后整条脱离、向上飘走。
    float k = uAway;
    float pivotY = (TEAR_V - 0.5) * PACK_H;
    vec3 rel = p - vec3(PACK_W * 0.5, pivotY, 0.0);
    float s = 1.0 - uv.x;                          // 右端 0 → 左端 1

    // 1) 沿 u 方向向后卷（绕 y 轴）：半径越小卷得越紧。
    //    没撕开时必须是直的 —— 圆弧参数化在半径很大时也不等于直线，
    //    所以再乘一个权重，保证 uAway = 0 时这条变换完全恒等（否则顶条会向后凹、与袋身错开）。
    float curl = smoothstep(0.0, 0.7, k);
    float R = mix(60.0, 1.5, curl);
    float th = (s * PACK_W) / R;
    float w = smoothstep(0.0, 0.12, k);
    rel.x = mix(rel.x, -R * sin(th), w);
    rel.z -= R * (1.0 - cos(th)) * w;
    float ct = mix(1.0, cos(th), w);
    float st = mix(0.0, sin(th), w);
    n = vec3(n.x * ct - n.z * st, n.y, n.x * st + n.z * ct);

    // 2) 以右端为支点绕 z 轴转：左端向上抬
    float roll = smoothstep(0.0, 0.8, k) * 1.9;
    float cr = cos(roll);
    float sr = sin(roll);
    rel.xy = vec2(rel.x * cr + rel.y * sr, -rel.x * sr + rel.y * cr);
    n.xy = vec2(n.x * cr + n.y * sr, -n.x * sr + n.y * cr);

    // 3) 脱离之后向上、向后飘走
    float fly = smoothstep(0.42, 1.0, k);
    rel.y += fly * fly * 2.8;
    rel.z -= fly * 1.2;

    p = vec3(PACK_W * 0.5, pivotY, 0.0) + rel;
  } else {
    // 撕开之后包口被撑开：前后两片在撕口处分开、边缘向上翘起（中间翘得更多，形成弧形开口）
    float mid = sin(uv.x * 3.14159);
    float mouth = smoothstep(TEAR_V - 0.10, TEAR_V, uv.y) * uAway;
    p.z += sign(sheet) * mouth * (0.05 + 0.05 * mid);
    p.y += mouth * (0.02 + 0.035 * mid);
  }
  vN = n;
  vPos = p;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const PACK_FRAG = /* glsl */ `
uniform sampler2D tPack;
uniform sampler2D tPackBack;
uniform vec3 uCamLocal;
uniform vec3 uLightLocal;
uniform vec3 uColA;
uniform vec3 uGlowCol;
uniform float uTime;
uniform float uDim;
uniform float uFade;
uniform float uOpen;
uniform float uCut;
uniform float uAway;
uniform float uStrip;
uniform float uSeed;
uniform float uGlow;
uniform float uMirror;
uniform float uHint;
uniform float uUrPack;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vPos;
varying float vSheet;

${COMMON}

const float TEAR_V = 0.868;
const float PACK_W = 2.0;
const float PACK_H = 3.0;

void main(){
  vec2 uv = vUv;
  // 锯齿封边：比原来更细、更浅
  float teeth = abs(fract(uv.x * 58.0) - 0.5) * 2.0;
  if (uv.y > 1.0 - (0.003 + 0.008 * teeth) || uv.y < 0.003 + 0.008 * teeth) discard;

  // 网格正反面（镜像网格的绕序是反的）
  bool frontFace = gl_FrontFacing;
  if (uMirror > 0.5) frontFace = !frontFace;
  // 两片的绕序都设成「外侧朝外」：看到正面朝向的三角形就是这一片的外侧
  bool outer = frontFace;
  // sheet = +1 是卡包正面那一片，-1 是背面那一片
  bool frontSheet = vSheet > 0.0;

  vec3 V = normalize(uCamLocal - vPos);
  vec3 L = normalize(uLightLocal);
  vec3 N = normalize(vN);
  if (dot(N, V) < 0.0) N = -N;

  float crimp = max(smoothstep(0.088, 0.070, uv.y), smoothstep(0.912, 0.930, uv.y));

  // ---------- 底色 ----------
  vec3 tex;
  float lit = 1.0;
  if (!outer) {
    // 包内：普通包压得很暗；若包内含 UR（uUrPack=1）迸发鎏金虹光；含闪光卡（uUrPack=2）迸发高亮珍珠极光白彩
    tex = vec3(0.018, 0.020, 0.028) + uColA * 0.02;
    lit = 0.35;
    if (uUrPack > 0.001 && uOpen > 0.001) {
      float isShinyP = smoothstep(1.2, 1.8, uUrPack);
      float kUr = min(1.0, uUrPack);
      float depthGlow = smoothstep(0.32, TEAR_V, uv.y);
      vec3 prismInner = spectral(fract(uv.x * 1.6 + uTime * 1.1));
      vec3 urInner = mix(
        mix(vec3(1.0, 0.88, 0.42), prismInner, 0.42),
        mix(vec3(0.95, 0.99, 1.0), prismInner, 0.52),
        isShinyP
      );
      tex += urInner * depthGlow * kUr * min(2.4, uOpen) * mix(1.85, 2.55, isShinyP);
      lit = mix(0.35, mix(1.35, 1.65, isShinyP), clamp(depthGlow * kUr * uOpen, 0.0, 1.0));
    }
  } else if (frontSheet) {
    tex = texture(tPack, uv).rgb;
  } else {
    // 背面：宝可梦字标 + 精灵球徽记（贴图）；从背面看是镜像的，水平翻回来
    vec2 buv = vec2(1.0 - uv.x, uv.y);
    tex = texture(tPackBack, buv).rgb;
    tex *= 1.0 + (vnoise(vec2(uv.x * 240.0, uv.y * 6.0)) - 0.5) * 0.06;
  }

  // ---------- 光滑纸面 ----------
  // 半兰伯特漫反射：鼓起来的袋身自然过渡，没有硬边
  float ndl = dot(N, L) * 0.5 + 0.5;
  vec3 col = tex * (0.50 + 0.74 * ndl) * lit;
  // 覆膜光泽：一道宽而柔的高光 + 掠射角泛白
  vec3 H = normalize(V + L);
  float spec = pow(max(dot(N, H), 0.0), 14.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.5);
  float gloss = outer ? 1.0 : 0.25;
  col += vec3(1.0) * (spec * 0.32 + fres * 0.13) * gloss;
  // 环境反射用平滑的宽亮斑：共享的 env() 里是矩形柔光箱，在卡包曲面上会露出硬边
  vec3 Rf = reflect(-V, N);
  vec3 softEnv = mix(vec3(0.010, 0.011, 0.016), vec3(0.085, 0.092, 0.118), smoothstep(-0.3, 1.0, Rf.y));
  softEnv += vec3(1.0, 0.97, 0.92) * 0.75 * exp(-pow(length(Rf.xy - vec2(-0.30, 0.42)) / 0.55, 2.0));
  col += (softEnv * 0.11 + env(Rf) * 0.035) * gloss;
  // 纸纤维：极细的横向纹理 + 一点颗粒（压得很轻，亮面纸不该有明显的纹理）
  float fiber = vnoise(vec2(uv.x * 300.0, uv.y * 14.0)) - 0.5;
  float grain = vnoise(uv * vec2(2.0, 3.0) * 210.0 + uSeed) - 0.5;
  col *= 1.0 + fiber * 0.016 + grain * 0.010;
  // ---------- 压纹 ----------
  // 压纹是凹凸的：凹槽压暗、棱线吃到一点高光。袋身上很浅，不抢立绘。
  float bodyK = (1.0 - crimp) * (outer ? 1.0 : 0.0);
  vec2 lp = uv * vec2(1.0, PACK_H / PACK_W) * 24.0;
  float la = abs(fract(lp.x + lp.y) - 0.5);
  float lb = abs(fract(lp.x - lp.y) - 0.5);
  float lattice = smoothstep(0.36, 0.5, max(la, lb));
  col *= 1.0 - lattice * 0.12 * bodyK;
  col += vec3(1.0) * lattice * spec * 0.18 * bodyK;
  // 封口带：精灵球压纹（圆 + 中线 + 中心圆）
  float bandY = (uv.y > 0.5 ? uv.y - 0.956 : uv.y - 0.044) / 0.088;
  vec2 sp = vec2(fract(uv.x * 9.0) - 0.5, bandY * 0.9);
  float sr2 = length(sp);
  float ring = smoothstep(0.045, 0.0, abs(sr2 - 0.34));
  float mid = smoothstep(0.05, 0.0, abs(sp.y)) * step(sr2, 0.34);
  float knob = smoothstep(0.10, 0.06, sr2);
  float ballK = (ring * 0.55 + mid * 0.5 + knob * 0.6) * crimp * (outer ? 1.0 : 0.0);
  col *= 1.0 - ballK * 0.20;
  col += vec3(1.0) * ballK * spec * 0.30;
  // 封口压边：细密的竖向压纹
  float ridge = cos(uv.x * 6.2832 * 96.0);
  col *= 1.0 + ridge * 0.045 * crimp;
  col += vec3(1.0) * spec * 0.08 * crimp;

  // ---------- 局部亮膜：反光带 ----------
  // 一条宽主光带 + 两条细辅光带，位置由反射向量驱动。卡包是曲面，光带会跟着鼓包弯。
  if (outer) {
    vec2 dir = normalize(vec2(1.0, 0.65));
    float offset = dot(Rf.xy, dir) * 0.8;
    vec2 bp = (uv - 0.5) * vec2(1.0, PACK_H / PACK_W);
    float d = dot(bp, dir) - offset;
    float d1 = d - 0.18;
    float d2 = d - 0.23;
    float mainBand = exp(-(d * d) / 0.0169);
    float thin1 = exp(-(d1 * d1) / 0.000625);
    float thin2 = exp(-(d2 * d2) / 0.000064);
    float reflection = mainBand * 0.72 + thin1 * 0.45 + thin2 * 0.60;
    reflection *= 1.0 - crimp;              // 封口带是压边，没有亮膜
    float baseLum = dot(col, vec3(0.299, 0.587, 0.114));
    float lift = 1.0 - 0.15 * smoothstep(0.55, 0.95, baseLum);
    col += vec3(1.0, 0.97, 0.93) * reflection * 0.36 * lift;
  }

  // ---------- 撕口提示：极细的齿孔亮线 + 呼吸辉光，靠辉光而不是线宽来表达「可以切」 ----------
  if (uHint > 0.001) {
    float dy = abs(uv.y - TEAR_V);
    // 很浅的一道压槽，只给细线一个落点
    col *= 1.0 - (1.0 - smoothstep(0.0, 0.009, dy)) * 0.14 * min(1.0, uHint * 2.5);
    // 细密的小齿孔虚线
    float dashShape = smoothstep(0.34, 0.5, abs(fract(uv.x * 22.0 - uTime * 0.36) - 0.5) * 2.0);
    // 线芯很细，主要靠内圈紧辉光 + 外圈柔光
    float core = 1.0 - smoothstep(0.0, 0.0030, dy);
    float glowT = exp(-dy * dy * 24000.0);
    float glowB = exp(-dy * dy * 3000.0);
    float tscan = fract(uv.x * 0.9 - uTime * 0.42);
    float sw = (tscan - 0.5) * 4.5;
    float sweep = exp(-sw * sw);
    float pulse = 0.82 + 0.18 * sin(uTime * 3.2);
    vec3 hc = mix(uGlowCol, spectral(fract(uv.x * 1.1 + uTime * 0.28)), 0.26);
    col += core * (dashShape * 1.15 + 0.35 + 0.85 * sweep) * hc * uHint * pulse;
    col += (glowT * (0.42 + 0.35 * dashShape + 0.75 * sweep) + glowB * (0.13 + 0.12 * sweep)) * hc * uHint;
    col += core * sweep * vec3(1.0, 0.97, 0.92) * 0.7 * uHint;
  }

  // ---------- 撕口 ----------
  if (uStrip > 0.5) {
    // 切口前沿的亮斑 + 已切开处的一条彩色亮边（含 UR 大小王时切口瞬间迸发鎏金七彩灼光）
    float cutOn = step(0.001, uCut) * (1.0 - step(0.999, uCut));
    float hd = (uv.x - uCut) * (uUrPack > 0.5 ? 26.0 : 40.0);
    float head = exp(-hd * hd) * cutOn;
    float cutLine = (1.0 - smoothstep(0.0, mix(0.012, 0.026, uUrPack), uv.y - TEAR_V)) * step(uv.x, uCut) * cutOn;
    vec3 cg = mix(uGlowCol, spectral(fract(uv.x * 2.2 + uTime * 0.65)), mix(0.4, 0.56, uUrPack));
    cg = mix(cg, mix(vec3(1.0, 0.88, 0.40), spectral(fract(uv.x * 2.5 - uTime * 0.9)), 0.45), uUrPack * 0.78);
    col *= 1.0 - (1.0 - smoothstep(0.0, 0.014, abs(uv.y - TEAR_V))) * step(uv.x, uCut) * cutOn * 0.4;
    col += cutLine * cg * mix(2.1, 3.6, uUrPack) + head * mix(cg, vec3(1.0, 0.98, 0.92), 0.65) * mix(2.4, 4.2, uUrPack);
    col *= 1.0 - smoothstep(0.78, 1.0, uAway) * 0.7;
  } else {
    // 撕开之后包口的一圈亮边（含 UR 大小王时整道撕口如金虹裂缝般炽烈溢出，并在袋身上缘漾开流光）
    float lineG = (1.0 - smoothstep(0.0, mix(0.030, 0.088, uUrPack), TEAR_V - uv.y)) * uOpen;
    vec3 og = mix(uGlowCol, spectral(fract(uv.x * 1.6 + uTime * 0.6)), 0.42);
    if (uUrPack > 0.001) {
      float isShinyP = smoothstep(1.2, 1.8, uUrPack);
      float kUr = min(1.0, uUrPack);
      vec3 prismEdge = spectral(fract(uv.x * 2.4 - uTime * 1.35));
      vec3 urCol = mix(
        mix(vec3(1.0, 0.86, 0.32), prismEdge, 0.52),
        mix(vec3(0.95, 0.99, 1.0), prismEdge, 0.62),
        isShinyP
      );
      og = mix(og, urCol, kUr * 0.92);
      // 袋身内部蓄能溢光：普通 UR 暖金，闪光 UR 更明亮的珍珠七彩极光流辉
      float rimLeak = smoothstep(mix(0.68, 0.52, isShinyP), TEAR_V, uv.y) * smoothstep(0.0, 0.65, uOpen) * kUr;
      float edgeGlow = pow(abs(uv.x * 2.0 - 1.0), 2.8) * smoothstep(0.18, TEAR_V, uv.y) * kUr * min(1.5, uOpen);
      float pulse = 0.72 + 0.28 * sin(uTime * mix(14.0, 19.0, isShinyP) + uv.x * 12.0);
      col += (rimLeak * mix(0.24, 0.38, isShinyP) + edgeGlow * mix(0.34, 0.56, isShinyP)) * urCol * pulse;
      col += (1.0 - smoothstep(0.0, mix(0.018, 0.026, isShinyP), TEAR_V - uv.y)) * min(1.8, uOpen) * vec3(1.0, 0.99, 0.96) * mix(1.15, 1.65, isShinyP) * kUr;
    }
    col += lineG * uGlow * og * mix(2.2, 2.95, min(1.0, uUrPack));
  }

  col = softClip(col) * uDim;
  float alpha = uFade;
  if (uStrip > 0.5) alpha *= 1.0 - smoothstep(0.72, 1.0, uAway);
  // clamp：倒影四边形下沿的插值 uv.y 会略微超过 1，pow(负数, 1.6) 得到 NaN
  if (uMirror > 0.5) alpha *= pow(clamp(1.0 - uv.y, 0.0, 1.0), 1.6) * 0.55;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ 登场特效（加色混合）
export const BURST_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const BURST_FRAG = /* glsl */ `
uniform float uT;
uniform vec3 uColA;
uniform vec3 uColB;
uniform float uSeed;
uniform float uPower;
uniform float uTime;
uniform float uLevel;
varying vec2 vUv;

${COMMON}

void main(){
  // 平面从 9×9 放大到 18×18：p 乘 2 后世界尺寸不变，四边形边界从 rad = 1 推到 rad = 2，
  // 边界以内留出足够空间让光效自然淡出，不会被切成一条直线
  vec2 p = (vUv - 0.5) * 4.0;
  float rad = length(p);
  float ang = atan(p.y, p.x);
  float a01 = ang / 6.2831853 + 0.5;
  float t = clamp(uT, 0.0, 1.0);
  float inv = 1.0 - t;
  float lv = clamp(uLevel, 0.0, 1.0);

  // 边界保护：rad 从 1.05 起收、1.90 归零 —— 任何成分都碰不到四边形边界
  float safe = 1.0 - smoothstep(1.05, 1.90, rad);

  // 光束长短不齐：按角度取噪声，每束光的长度不同，末端参差，不再像一张均匀的贴图
  float ln1 = vnoise(vec2(ang * 3.3 + uSeed * 3.1, uSeed * 1.7));
  float ln2 = vnoise(vec2(ang * 8.5 - uSeed * 2.3, 4.0 + uTime * 0.3));
  float reachK = 0.70 + 0.60 * ln1 * (0.55 + 0.45 * ln2);

  // 色相：以卡牌属性色为基调，光谱色只做点缀（原来的彩虹味太重，像贴上去的一张图）
  vec3 specA = spectral(fract(a01 + uSeed * 0.17 + t * 0.32));
  vec3 specB = spectral(fract(a01 + 0.36 + uSeed * 0.29 - t * 0.26));
  vec3 hueA = mix(uColA, specA, 0.30 + 0.30 * lv);
  vec3 hueB = mix(uColB, specB, 0.34 + 0.30 * lv);

  // 放射光束：SR 是疏朗的星芒，UR 加密成双层的旋转光轮
  // 光束轮廓用余弦的平滑曲线（abs(sin) 在暗缝处有尖角，像刻出来的）
  float nR = mix(9.0, 14.0, lv);
  float rays = pow(0.5 + 0.5 * cos(ang * nR + uSeed * 6.0 + lv * t * 2.4), 3.0);
  rays *= 0.55 + 0.45 * sin(ang * 5.0 + uSeed * 9.0 - t * 2.0);
  float reach = (0.14 + t * (1.34 + 0.38 * lv)) * reachK;
  // 径向：离中心越远越淡，末端平滑收尾再叠一层指数衰减（不是一刀切）
  float rayMask = (1.0 - smoothstep(reach * 0.16, reach, rad)) * smoothstep(0.02, 0.22, rad);
  rayMask *= exp(-rad * rad * 0.42);
  vec3 col = hueA * rays * rayMask * inv * (1.15 + 0.35 * lv);
  if (lv > 0.02) {
    // 传说卡：细密的旋转光辐条，叠出万花筒一样的层次
    float kf = pow(abs(sin(ang * 9.0 + uTime * 0.9 + uSeed * 3.0)), 22.0);
    float km = (1.0 - smoothstep(0.10, 1.15 + 0.25 * t, rad)) * smoothstep(0.04, 0.22, rad);
    col += spectral(fract(a01 * 2.0 + uTime * 0.35 + 0.15)) * kf * km * inv * 1.1 * lv;
    // 第二层快转的放射线
    float rays2 = pow(0.5 + 0.5 * cos(ang * 21.0 - uTime * 1.6 + uSeed * 11.0), 6.0);
    col += mix(uColA, spectral(fract(a01 + 0.7 + t * 0.5)), 0.7) * rays2 * rayMask * inv * 0.7 * lv;
  }

  // 核心辉光：混一点暖白，但主体仍是彩色
  vec3 coreCol = mix(uColA, uColB, 0.55);
  coreCol = mix(coreCol, vec3(1.0, 0.94, 0.80), 0.28);
  col += coreCol * exp(-rad * rad * (36.0 - 22.0 * t)) * inv * (0.95 + 0.45 * lv);

  // 冲击环：全部使用彩色（光谱色随角度和时间变化），没有白色光圈
  float ringR = t * 0.95;
  vec3 ringCol = mix(uColA, spectral(fract(a01 * 0.5 + uTime * 0.4 + 0.1)), 0.48 + 0.4 * lv);
  float rd1 = (rad - ringR) * 20.0;
  col += ringCol * exp(-rd1 * rd1) * inv * inv * (1.1 + 0.45 * lv);
  float ringR2 = max(t - 0.16, 0.0) * 1.2;
  vec3 ringCol2 = mix(uColB, spectral(fract(a01 * 0.5 + uTime * 0.4 + 0.5)), 0.52 + 0.38 * lv);
  float rd2 = (rad - ringR2) * 26.0;
  col += ringCol2 * exp(-rd2 * rd2) * step(0.16, t) * inv * (0.85 + 0.5 * lv);
  if (lv > 0.02) {
    // 第三道彩虹细环
    float ringR3 = max(t - 0.30, 0.0) * 1.48;
    float rd3 = (rad - ringR3) * 34.0;
    col += spectral(fract(a01 + uTime * 0.45 + 0.3)) * exp(-rd3 * rd3) * step(0.30, t) * inv * 0.95 * lv;
  }

  // 星芒（彩色）
  float tw = 0.5 + 0.5 * sin(uTime * 6.0 + uSeed * 20.0);
  float star = exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 2.2) + exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 2.2);
  vec3 starCol = mix(uColA, spectral(fract(uTime * 0.3 + 0.6 + uSeed)), 0.5 + 0.3 * lv);
  col += starCol * star * inv * inv * (0.38 + 0.34 * lv) * (0.6 + 0.4 * tw);
  if (lv > 0.02) {
    // 斜向交叉星芒
    vec2 pq = vec2(p.x + p.y, p.x - p.y) * 0.7071;
    float star2 = exp(-abs(pq.x) * 30.0) * exp(-abs(pq.y) * 3.0) + exp(-abs(pq.y) * 30.0) * exp(-abs(pq.x) * 3.0);
    col += mix(uColB, spectral(fract(uTime * 0.3 + 0.1)), 0.65) * star2 * inv * inv * 0.42 * lv;
  }

  // 远端往背景的冷调靠：越远越接近背景的暗蓝，消失时是「融进背景」而不是「被切掉」
  float far = smoothstep(0.55, 1.75, rad);
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, lum * vec3(0.62, 0.78, 1.10), far * 0.55);

  col *= safe;
  gl_FragColor = vec4(softClip(col * uPower), 1.0);
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ 粒子（加色混合的点）
export const SPARK_VERT = /* glsl */ `
attribute vec3 aDir;
attribute vec4 aRnd;
uniform float uT;
uniform float uSize;
uniform float uScale;
uniform float uUp;
varying float vLife;
varying float vRnd;
void main(){
  float t = clamp(uT, 0.0, 1.0);
  float speed = 0.6 + aRnd.x * 1.9;
  float life = clamp(1.0 - (t * (1.25 + aRnd.y * 0.6) - aRnd.z * 0.25), 0.0, 1.0);
  vec3 p = aDir * speed * (1.0 - pow(1.0 - t, 2.4)) * 3.2;
  // 向上的喷涌：撕口「蹦出好东西」时的喷泉感
  p.y += uUp * (0.35 + 0.65 * aRnd.w) * (1.0 - pow(1.0 - t, 2.0)) * 2.0;
  p.y -= t * t * 0.9 * aRnd.w;
  vLife = life;
  vRnd = aRnd.y;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uScale * (0.5 + aRnd.x) * life / max(-mv.z, 0.1);
}
`;

export const SPARK_FRAG = /* glsl */ `
uniform vec3 uColA;
uniform vec3 uColB;
uniform float uHue;
uniform float uLevel;
varying float vLife;
varying float vRnd;

${COMMON}

void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float core = exp(-d * d * 42.0);
  float rays = exp(-abs(c.x) * 30.0) * exp(-abs(c.y) * 5.0) + exp(-abs(c.y) * 30.0) * exp(-abs(c.x) * 5.0);
  float a = (core + rays * 0.45) * vLife;
  // 点精灵是方的：靠近方块边缘再收一道，避免十字光芒末端露出方形轮廓
  a *= 1.0 - smoothstep(0.26, 0.50, d);
  // 彩色粒子：在属性色与光谱色之间变化，不再一片白
  vec3 rb = spectral(fract(vRnd * 1.3 + uHue));
  vec3 col = mix(mix(uColA, uColB, vRnd), rb, 0.42 + 0.28 * clamp(uLevel, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.95, 0.82), 0.16);
  gl_FragColor = vec4(col * a, 1.0);
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ UR 最高稀有度专属：超新星神光幕 + 3D 星轨环 + 360 螺旋星辉粒子
export const UR_NOVA_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const UR_NOVA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uT;
uniform float uAmbient;
uniform float uShinyMode;
uniform vec3 uColA;
uniform vec3 uColB;
varying vec2 vUv;

${COMMON}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float t = clamp(uT, 0.0, 1.0);
  float burstEnv = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.62, 1.0, t));
  float rayEnv = max(burstEnv, uAmbient * (0.72 + 0.12 * sin(uTime * 1.9)));
  if (rayEnv < 0.005) discard;

  float ang = atan(p.y, p.x);
  float edgeFade = smoothstep(1.0, 0.72, r);

  // 16 道缓慢旋转的黄金×七彩神光柱（单独展示期温和常驻流转，不再重复爆炸）
  float rays1 = pow(0.5 + 0.5 * cos(ang * 12.0 - uTime * 1.45), 5.0) * smoothstep(0.96, 0.16, r);
  float rays2 = pow(0.5 + 0.5 * cos(ang * 18.0 + uTime * 2.05), 7.0) * smoothstep(0.92, 0.12, r) * 0.68;

  // 仅在开出瞬间迸发一次的冲击波与星爆核心（t -> 1 后自然归零，绝不重复触发）
  float r1 = t * 1.22;
  float w1 = exp(-pow((r - r1) * 18.0, 2.0)) * (1.0 - t * 0.78) * burstEnv;
  float r2 = max(0.0, t - 0.12) * 1.28;
  float w2 = exp(-pow((r - r2) * 22.0, 2.0)) * step(0.12, t) * (1.0 - t * 0.72) * burstEnv;

  float starH = exp(-abs(p.y) * 32.0) * exp(-abs(p.x) * 2.4) * 1.15;
  float starV = exp(-abs(p.x) * 32.0) * exp(-abs(p.y) * 2.6) * 0.90;
  vec2 d = vec2(p.x + p.y, p.x - p.y) * 0.7071;
  float starD = (exp(-abs(d.x) * 36.0) * exp(-abs(d.y) * 3.2) + exp(-abs(d.y) * 36.0) * exp(-abs(d.x) * 3.2)) * 0.70;
  float flashK = exp(-t * 4.2) * burstEnv;

  float halo = exp(-r * r * 4.2) * 0.52;

  vec3 gold = mix(vec3(1.0, 0.84, 0.34), vec3(0.94, 0.99, 1.00), uShinyMode);
  vec3 prism = spectral(fract(ang / 6.28318 + r * 0.45 - uTime * mix(0.28, 0.46, uShinyMode)));
  vec3 col = mix(gold, prism, mix(0.46, 0.64, uShinyMode)) * (rays1 * 0.86 + rays2 * 0.68 + halo) * rayEnv;
  col += mix(mix(uColA, vec3(0.88, 0.98, 1.0), uShinyMode), prism, 0.68) * (w1 * 1.28 + w2 * 0.95);
  col += mix(vec3(1.0, 0.99, 0.96), prism, mix(0.32, 0.48, uShinyMode)) * (starH + starV + starD) * flashK * mix(1.30, 1.55, uShinyMode);

  col *= edgeFade;
  gl_FragColor = vec4(softClip(col * mix(1.20, 1.38, uShinyMode)), 1.0);
  #include <colorspace_fragment>
}
`;

export const UR_ORBIT_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uShinyMode;
varying vec2 vUv;

${COMMON}

void main() {
  float radial = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float band = pow(clamp(radial, 0.0, 1.0), 1.8);
  float runes = 0.55 + 0.45 * pow(0.5 + 0.5 * sin(vUv.x * 62.8318 - uTime * 6.5), 3.0);
  float dash = 0.45 + 0.55 * sin(vUv.x * 25.1327 + uTime * 4.2);
  vec3 prism = spectral(fract(vUv.x * 2.0 - uTime * mix(0.45, 0.72, uShinyMode)));
  vec3 base = mix(vec3(1.0, 0.86, 0.36), vec3(0.92, 0.99, 1.0), uShinyMode);
  vec3 col = mix(base, prism, mix(0.58, 0.74, uShinyMode));
  col = mix(col, vec3(1.0, 0.99, 0.96), band * mix(0.48, 0.62, uShinyMode));
  float lum = band * runes * dash * uAlpha;
  if (lum < 0.01) discard;
  gl_FragColor = vec4(col * lum * mix(1.35, 1.52, uShinyMode), 1.0);
  #include <colorspace_fragment>
}
`;

export const UR_VORTEX_VERT = /* glsl */ `
attribute vec4 aVel;  // xyz: 有机非规律三维初速度, w: 空气阻力系数
attribute vec4 aSeed; // x: 起始微延迟, y: 尺寸权重, z: 独立寿命, w: 色相/相位种子
uniform float uT;
uniform float uScale;
varying float vLife;
varying float vHue;
varying float vStar;
void main() {
  float lt = (uT - aSeed.x) / max(0.25, aSeed.z);
  if (lt <= 0.0 || lt >= 1.0) {
    vLife = 0.0;
    vHue = aSeed.w;
    vStar = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  // 真实指数阻尼爆发：初瞬四散迸发 → 迅速减速化为轻盈飘散的细碎星尘
  float drag = aVel.w;
  float disp = (1.0 - exp(-lt * drag)) / drag;
  vec3 pos = position + aVel.xyz * disp;

  // 每颗粒子独立的非规律旋涡湍流扰动 + 轻微重力缓落，彻底打破机械规律轨迹
  float ph = aSeed.w * 62.8318;
  float drift = lt * lt;
  pos.x += sin(lt * 5.8 + ph) * 0.24 * lt + cos(lt * 9.3 - ph * 0.7) * 0.09 * drift;
  pos.y += cos(lt * 5.1 + ph * 1.3) * 0.19 * lt - 0.34 * drift;
  pos.z += sin(lt * 4.4 - ph * 1.1) * 0.16 * lt;

  vLife = smoothstep(0.0, 0.055, lt) * pow(1.0 - smoothstep(0.32, 1.0, lt), 1.35);
  vHue = aSeed.w;
  vStar = smoothstep(0.76, 0.98, aSeed.y);

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  // 极细高精度星尘：绝大多数为 3~8px 针尖微尘，少量为 10~15px 纤细十字星芒
  float worldSize = 0.015 + pow(aSeed.y, 2.9) * 0.054;
  gl_PointSize = clamp(worldSize * uScale * (0.48 + 0.52 * vLife) / max(-mv.z, 0.1), 1.5, 22.0);
}
`;

export const UR_VORTEX_FRAG = /* glsl */ `
uniform float uTime;
varying float vLife;
varying float vHue;
varying float vStar;

${COMMON}

void main() {
  if (vLife < 0.005) discard;
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;

  // 锐利针尖白炽核 + 极细光学星芒（高精度不发虚、不粗糊）
  float core = exp(-d * d * 128.0);
  float halo = exp(-d * d * 24.0) * 0.26;
  float needle = (exp(-abs(c.x) * 46.0) * exp(-abs(c.y) * 9.0) + exp(-abs(c.y) * 46.0) * exp(-abs(c.x) * 9.0)) * vStar * 0.85;
  float twinkle = 0.68 + 0.32 * sin(uTime * 11.5 + vHue * 94.2);
  float a = (core * 1.25 + halo + needle) * smoothstep(0.5, 0.22, d) * vLife * twinkle;
  if (a < 0.01) discard;

  vec3 rb = spectral(fract(vHue + uTime * 0.22));
  vec3 col = mix(vec3(1.0, 0.89, 0.48), rb, 0.52);
  col = mix(col, vec3(1.0, 0.99, 0.96), clamp(core * 0.82 + needle * 0.4, 0.0, 1.0));
  gl_FragColor = vec4(col * a * 1.35, 1.0);
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ 含最高稀有度 UR（大小王）卡包切开专属光柱与星辰喷泉
// 1) 包口喷涌的扇形圣金七彩神光幕（纯径向/扇形 SDF，在四边形内部自然归零，绝无方片边界）
export const PACK_BEAM_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const PACK_BEAM_FRAG = /* glsl */ `
uniform float uTime;
uniform float uPower;
uniform float uPulse;
uniform float uShinyMode;
varying vec2 vUv;

${COMMON}

void main() {
  if (uPower <= 0.002) discard;
  // 把包口对齐在平面中下位置 (0.0, -0.34)，纯径向柔和衰减，绝无任何水平/矩形切割痕
  vec2 p = (vUv - vec2(0.5, 0.34)) * 2.0;
  float radialSafe = 1.0 - smoothstep(0.52, 0.96, length(vUv - 0.5) * 2.0);
  if (radialSafe <= 0.002) discard;

  float pulse = 0.82 + 0.26 * uPulse;
  // 撕口处精致水平裂缝光核心
  float slitX = max(0.0, abs(p.x) - 0.18);
  float slitD = length(vec2(slitX * 2.9, p.y * 5.8));
  float slitCore = exp(-slitD * slitD * 5.2);
  float slitHalo = exp(-length(vec2(slitX * 2.0, p.y * 2.8)) * 2.6) * 0.45;

  // 从包口向上扇形冲天的清晰光束：使用 atan(p.x, p.y) 使分支切口朝正下方（光强为0），全方向 C∞ 平滑绝无任何水平接缝
  float rad = length(p);
  float ang = atan(p.x, p.y); // 0=正上方, ±π/2=左右, ±π=正下方
  float upCone = exp(-ang * ang * mix(0.62, 0.44, uShinyMode));
  float n1 = vnoise(vec2(ang * 6.5 + uTime * mix(0.65, 1.05, uShinyMode), 1.4));
  float n2 = vnoise(vec2(ang * 16.0 - uTime * mix(1.30, 1.85, uShinyMode), 5.1));
  float n3 = vnoise(vec2(ang * 28.0 + uTime * 2.0, 9.3));
  float rays = pow(clamp(n1 * 0.46 + n2 * 0.36 + n3 * 0.18, 0.0, 1.0), mix(2.15, 1.85, uShinyMode));
  float rayLen = mix(0.56, 0.72, uShinyMode) + 0.48 * n1;
  float rayMask = upCone * smoothstep(rayLen, 0.03, rad) * smoothstep(0.01, 0.14, rad) * (0.16 + 1.18 * rays);

  // 闪光卡包专属：向上扩散的璀璨极光棱镜环波
  float shinyWave = exp(-pow((rad - fract(uTime * 0.75) * 0.82) * 14.0, 2.0)) * upCone * smoothstep(0.88, 0.18, rad) * uShinyMode * 0.55;

  // 包口周身轻柔球形彩晕
  float orbDist = length(vec2(p.x * 1.15, p.y * 1.15 - 0.06));
  float aura = exp(-orbDist * orbDist * 3.8) * 0.24;

  vec3 prism = spectral(fract(ang * mix(0.26, 0.42, uShinyMode) + rad * 0.45 - uTime * mix(0.52, 0.88, uShinyMode)));
  vec3 gold = mix(vec3(1.0, 0.80, 0.22), vec3(0.82, 0.97, 1.0), uShinyMode);
  vec3 warmWhite = mix(vec3(1.0, 0.97, 0.86), vec3(1.0, 0.99, 1.0), uShinyMode);

  vec3 col = vec3(0.0);
  col += mix(gold, prism, mix(0.58, 0.82, uShinyMode)) * rayMask * mix(0.88, 1.04, uShinyMode) * pulse;
  col += mix(warmWhite, prism, 0.70) * shinyWave * 0.85 * pulse;
  col += mix(gold, prism, mix(0.46, 0.74, uShinyMode)) * (slitHalo + aura) * mix(0.56, 0.58, uShinyMode) * pulse;
  col += mix(gold, warmWhite, mix(0.62, 0.76, uShinyMode)) * slitCore * mix(1.15, 1.18, uShinyMode) * pulse;

  col *= radialSafe * uPower;
  gl_FragColor = vec4(softClip(col), 1.0);
  #include <colorspace_fragment>
}
`;

// 2) 从撕开的卡包口喷涌而出的高精闪耀五角星/四角星 + 极细虹彩星尘喷泉
export const PACK_STAR_VERT = /* glsl */ `
attribute vec4 aVel;  // xyz: 向上扇形喷涌初速度, w: 空气阻力
attribute vec4 aSeed; // x: 错峰起喷延迟, y: 尺寸权重, z: 独立寿命, w: 色相/旋转相位
attribute float aKind; // <0.18: 五角星, 0.18~0.34: 锐利四角星芒, >=0.34: 极细高精星尘
uniform float uT;
uniform float uTime;
uniform float uScale;
varying float vLife;
varying float vHue;
varying float vKind;
varying float vSpin;

void main() {
  float lt = (uT - aSeed.x) / max(0.24, aSeed.z);
  if (lt <= 0.0 || lt >= 1.0) {
    vLife = 0.0;
    vHue = aSeed.w;
    vKind = aKind;
    vSpin = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  float drag = aVel.w;
  float disp = (1.0 - exp(-lt * drag)) / drag;
  vec3 pos = position + aVel.xyz * disp;

  // 有机空气扰动 + 自然抛物线重力缓落
  float ph = aSeed.w * 62.8318;
  float drift = lt * lt;
  pos.x += sin(lt * 6.4 + ph) * 0.18 * lt;
  pos.y += cos(lt * 5.2 + ph * 1.3) * 0.10 * lt - 0.92 * drift;
  pos.z += sin(lt * 4.7 - ph * 0.9) * 0.14 * lt;

  vLife = smoothstep(0.0, 0.06, lt) * pow(1.0 - smoothstep(0.45, 1.0, lt), 1.35);
  vHue = aSeed.w;
  vKind = aKind;
  vSpin = ph + (aKind < 0.34 ? (aSeed.w > 0.5 ? 1.0 : -1.0) * (2.6 + aSeed.y * 3.2) * lt : 0.0);

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  // 五角星/四角星清晰精致（约 12~34px），星尘极细高精（约 2~9px），绝无粗大糊点
  float worldSize;
  if (aKind < 0.18) {
    worldSize = 0.072 + aSeed.y * 0.068;
  } else if (aKind < 0.34) {
    worldSize = 0.064 + aSeed.y * 0.064;
  } else {
    worldSize = 0.015 + pow(aSeed.y, 2.4) * 0.036;
  }
  float popIn = 0.55 + 0.45 * smoothstep(0.0, 0.14, lt);
  float px = worldSize * uScale * popIn * (0.48 + 0.52 * vLife) / max(-mv.z, 0.1);
  gl_PointSize = clamp(px, 1.8, aKind < 0.34 ? 36.0 : 11.0);
}
`;

export const PACK_STAR_FRAG = /* glsl */ `
uniform float uTime;
uniform float uShinyMode;
varying float vLife;
varying float vHue;
varying float vKind;
varying float vSpin;

${COMMON}

// 锐利五角星解析距离场（高精无锯齿）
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
  if (vLife < 0.005) discard;
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;

  float cs = cos(vSpin);
  float sn = sin(vSpin);
  vec2 rc = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  float twinkle = 0.72 + 0.28 * sin(uTime * 13.5 + vHue * 88.0);
  vec3 prism = spectral(fract(vHue + uTime * 0.28));
  vec3 gold = vec3(1.0, 0.89, 0.44);
  vec3 white = vec3(1.0, 0.99, 0.95);

  float shape = 0.0;
  float coreHot = 0.0;
  if (vKind < 0.18) {
    // 璀璨五角星：清晰锐利的星体 + 白炽星心 + 微柔外光晕
    float sd = sdStar5(rc * 2.15, 0.82, 0.40);
    float body = 1.0 - smoothstep(-0.04, 0.055, sd);
    float rimGlow = exp(-max(sd, 0.0) * 14.0) * 0.48;
    coreHot = exp(-d * d * 48.0) * 0.92;
    shape = (body * 1.15 + rimGlow + coreHot * 0.45) * smoothstep(0.5, 0.34, d);
  } else if (vKind < 0.34) {
    // 锐利闪耀四角十字星芒（宝石级高光）
    float ax = exp(-abs(rc.x) * 32.0) * exp(-abs(rc.y) * 5.2);
    float ay = exp(-abs(rc.y) * 32.0) * exp(-abs(rc.x) * 5.2);
    float diag = (exp(-abs(rc.x + rc.y) * 28.0) + exp(-abs(rc.x - rc.y) * 28.0)) * exp(-d * 9.0) * 0.28;
    coreHot = exp(-d * d * 78.0);
    shape = (ax + ay + diag + coreHot * 1.15) * smoothstep(0.5, 0.28, d);
  } else {
    // 极细高精针尖星尘
    coreHot = exp(-d * d * 124.0);
    float halo = exp(-d * d * 24.0) * 0.24;
    shape = (coreHot * 1.25 + halo) * smoothstep(0.5, 0.20, d);
  }

  float a = shape * vLife * twinkle;
  if (a < 0.01) discard;
  vec3 baseTone = mix(gold, vec3(0.88, 0.98, 1.0), uShinyMode);
  vec3 col = mix(baseTone, prism, mix(vKind < 0.18 ? 0.34 : 0.56, 0.72, uShinyMode));
  col = mix(col, white, clamp(coreHot * mix(0.85, 0.94, uShinyMode), 0.0, 1.0));
  gl_FragColor = vec4(col * a * mix(1.48, 1.78, uShinyMode), 1.0);
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ 闪光大王/小王抽卡登场专属：经典宝可梦「闪光星环」双波扩散特效
// 单次触发（先一圈 10 枚璀璨四角钻星环状闪耀扩散，紧接第二波 8 枚反旋星环与虹彩光环），绝不循环重复
export const SHINY_RING_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const SHINY_RING_FRAG = /* glsl */ `
uniform float uT;
uniform float uTime;
varying vec2 vUv;

${COMMON}

// 锐利闪耀四角钻星（带内芯高光 + 极细斜衍射芒）
float diamondStar(vec2 p, float sz) {
  vec2 q = p / max(0.001, sz);
  float d = length(q);
  if (d > 2.2) return 0.0;
  float ax = exp(-abs(q.x) * 8.5) * exp(-abs(q.y) * 1.65);
  float ay = exp(-abs(q.y) * 8.5) * exp(-abs(q.x) * 1.65);
  float core = exp(-d * d * 9.5) * 1.25;
  float diag = (exp(-abs(q.x + q.y) * 9.0) + exp(-abs(q.x - q.y) * 9.0)) * exp(-d * 3.2) * 0.25;
  return (ax + ay + core + diag) * smoothstep(2.1, 0.7, d);
}

void main() {
  float t = clamp(uT, 0.0, 1.0);
  if (t <= 0.001 || t >= 0.999) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float safe = 1.0 - smoothstep(0.76, 0.99, r);

  vec3 col = vec3(0.0);

  // 第一波（t: 0.00 -> 0.62）：经典宝可梦 10 枚四角闪光星环绕卡面外扩并清脆闪烁
  float w1 = clamp(t / 0.62, 0.0, 1.0);
  if (w1 > 0.0 && w1 < 1.0) {
    float env1 = smoothstep(0.0, 0.12, w1) * (1.0 - smoothstep(0.55, 1.0, w1));
    float rad1 = mix(0.24, 0.72, 1.0 - pow(1.0 - w1, 2.5));
    // 细脆珍珠彩虹光环
    float ring1 = exp(-pow((r - rad1) * 34.0, 2.0)) * env1 * 0.52;
    vec3 rCol1 = mix(vec3(1.0, 0.99, 0.98), spectral(fract(atan(p.y, p.x) / 6.28318 + uTime * 0.4)), 0.62);
    col += rCol1 * ring1;

    for (int i = 0; i < 10; i++) {
      float fi = float(i);
      float a = fi * 0.6283185 + w1 * 0.55;
      vec2 sp = vec2(cos(a), sin(a)) * rad1 * (0.94 + 0.10 * sin(fi * 2.3));
      float sz = (0.092 + 0.036 * sin(fi * 3.1 + w1 * 6.0)) * (0.55 + 0.55 * sin(w1 * 3.14159));
      float tw = 0.68 + 0.32 * sin(uTime * 18.0 + fi * 4.7);
      float st = diamondStar(p - sp, sz) * env1 * tw;
      vec3 sc = mix(vec3(1.0, 0.99, 0.97), spectral(fract(fi * 0.14 - uTime * 0.35)), 0.52);
      col += sc * st * 1.45;
    }
  }

  // 第二波（t: 0.24 -> 0.96）：8 枚反向错位外环闪光钻星二次清脆回闪
  float w2 = clamp((t - 0.24) / 0.72, 0.0, 1.0);
  if (w2 > 0.0 && w2 < 1.0) {
    float env2 = smoothstep(0.0, 0.14, w2) * (1.0 - smoothstep(0.58, 1.0, w2));
    float rad2 = mix(0.32, 0.86, 1.0 - pow(1.0 - w2, 2.2));
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float a = fi * 0.7853981 + 0.39 - w2 * 0.48;
      vec2 sp = vec2(cos(a), sin(a)) * rad2 * (0.93 + 0.12 * cos(fi * 1.9));
      float sz = (0.078 + 0.032 * cos(fi * 2.7)) * (0.50 + 0.55 * sin(w2 * 3.14159));
      float tw = 0.65 + 0.35 * sin(uTime * 20.0 + fi * 5.9);
      float st = diamondStar(p - sp, sz) * env2 * tw;
      vec3 sc = mix(vec3(0.95, 0.99, 1.0), spectral(fract(fi * 0.18 + 0.3 + uTime * 0.4)), 0.64);
      col += sc * st * 1.35;
    }
  }

  col *= safe;
  float lum = max(col.r, max(col.g, col.b));
  if (lum < 0.008) discard;
  gl_FragColor = vec4(softClip(col * 1.25), 1.0);
  #include <colorspace_fragment>
}
`;
