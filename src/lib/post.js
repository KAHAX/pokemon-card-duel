// 后期处理：景深虚化（背景离焦）+ 辉光（Bloom）+ 胶片光晕（Halation）+ 色散 + 暗角 + 胶片颗粒
// 场景先画进一张半浮点的线性 HDR 缓冲（保留高光余量 + 深度纹理），再由合成通道统一处理并转成 sRGB。
// 辉光分两级：紧贴高光的柔光（Bloom）和更宽、偏暖红的一圈（Halation，胶片高光溢出）。
// 景深只虚化焦点范围以外的远景（星盘、光柱、远处地面），牌桌 / 卡牌 / 宝可梦保持清晰。
import * as THREE from 'three';
import { COMMON } from './shaders.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// 提亮 + 4 点下采样：只留超过阈值的高光
const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
void main(){
  vec3 c = texture(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb
         + texture(tSrc, vUv + uTexel * vec2( 0.5, -0.5)).rgb
         + texture(tSrc, vUv + uTexel * vec2(-0.5,  0.5)).rgb
         + texture(tSrc, vUv + uTexel * vec2( 0.5,  0.5)).rgb;
  c *= 0.25;
  // 兜底：场景里万一混进 NaN / 负值（着色器里的 pow(负数) 之类），在这里拦掉，
  // 不然它会被后面的模糊抹成一大片亮斑
  c = clamp(c, 0.0, 64.0);
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float w = max(soft, br - uThreshold) / max(br, 1e-4);
  gl_FragColor = vec4(min(c * w, vec3(6.0)), 1.0);
}
`;

// 可分离高斯（5 次线性采样 = 9 抽头）
const BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main(){
  vec3 c = texture(tSrc, vUv).rgb * 0.2270270270;
  c += (texture(tSrc, vUv + uDir * 1.3846153846).rgb + texture(tSrc, vUv - uDir * 1.3846153846).rgb) * 0.3162162162;
  c += (texture(tSrc, vUv + uDir * 3.2307692308).rgb + texture(tSrc, vUv - uDir * 3.2307692308).rgb) * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}
`;

// 景深预过滤（降到 1/2 分辨率）：只收集焦点以外的像素，按离焦圈加权并保留权重和（归一化卷积）。
// 近景（宝可梦 / 牌桌 / 卡牌）权重为 0，不参与背景模糊 —— 否则它们的轮廓会糊进背景里变成重影。
// 场景缓冲的 alpha 默认是 1；把 alpha 写成 0 的像素（例如远处淡出的透明元素）按「合焦」处理、不参与背景虚化。
const DOF_PREFILTER_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uNear;
uniform float uFar;
uniform float uFocusNear;
uniform float uFocusFar;
varying vec2 vUv;

float viewDist(vec2 uv){
  float d = texture(tDepth, uv).x;
  float z = d * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
float sampleCoc(vec2 uv){
  if (texture(tScene, uv).a < 0.5) return 0.0;
  float c = smoothstep(uFocusNear, uFocusFar, viewDist(uv));
  return c * c * (3.0 - 2.0 * c);
}
void main(){
  vec2 o = uTexel * 0.5;
  vec2 a = vUv + vec2(-o.x, -o.y);
  vec2 b = vUv + vec2( o.x, -o.y);
  vec2 c2 = vUv + vec2(-o.x,  o.y);
  vec2 d = vUv + vec2( o.x,  o.y);
  vec4 acc = vec4(texture(tScene, a).rgb, 1.0) * sampleCoc(a);
  acc += vec4(texture(tScene, b).rgb, 1.0) * sampleCoc(b);
  acc += vec4(texture(tScene, c2).rgb, 1.0) * sampleCoc(c2);
  acc += vec4(texture(tScene, d).rgb, 1.0) * sampleCoc(d);
  gl_FragColor = acc; // rgb = Σ(color·w)，a = Σw
}
`;

// 景深模糊：17 抽头可分离高斯（横扫一次 + 竖扫一次），输出 rgb / 权重 a 一起模糊。
// 高斯权重连续衰减，不会像少量圆盘采样那样把背景亮线复制成多层重影。
const DOF_BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uDir;
uniform float uSigma;
varying vec2 vUv;
void main(){
  vec4 acc = texture(tSrc, vUv);
  float wsum = 1.0;
  for (int i = 1; i <= 8; i++){
    float x = float(i);
    float w = exp(-0.5 * x * x / (uSigma * uSigma));
    acc += (texture(tSrc, vUv + uDir * x) + texture(tSrc, vUv - uDir * x)) * w;
    wsum += 2.0 * w;
  }
  gl_FragColor = acc / wsum;
}
`;

const COMPOSE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tHalo;
uniform sampler2D tDepth;
uniform sampler2D tDof;
uniform vec2 uRes;
uniform float uTime;
uniform float uBloom;
uniform vec3 uBallFocus;
uniform float uHalo;
uniform float uGrain;
uniform float uAberr;
uniform float uVignette;
uniform float uNear;
uniform float uFar;
uniform float uFocusNear;
uniform float uFocusFar;
uniform float uMaxBlur;
uniform float uGlitch;
varying vec2 vUv;

${COMMON}

vec3 toSrgb(vec3 c){
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

// 深度缓冲 [0,1] → 相机前方直线距离
float viewDist(vec2 uv){
  float d = texture(tDepth, uv).x;
  float z = d * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}

// 离焦圈（Circle of Confusion）：焦点近界以内为 0，向焦点远界平滑增大到 1
float cocAt(vec2 uv){
  return smoothstep(uFocusNear, uFocusFar, viewDist(uv));
}

void main(){
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r2 = dot(d, d);

  // 切换 / 入场时的信号抖动：按横条随机横向撕裂（和图鉴页 CRT 后期的 pulse 同一套）
  if (uGlitch > 0.001) {
    float band = floor(uv.y * 46.0);
    float n = hash21(vec2(band, floor(uTime * 24.0)));
    uv.x += (n - 0.5) * 0.055 * uGlitch * step(0.72, n);
  }

  // 色散：越靠画面边缘，红蓝分离越明显（镜头边缘的色差）；信号抖动时再横向拉开一点
  vec2 off = d * r2 * uAberr + vec2(uGlitch * 0.0045, 0.0);
  float ball = 0.0;
  if (uBallFocus.z > 0.0) {
    float delta = length((uv - uBallFocus.xy) * uRes) / (uRes.y * uBallFocus.z);
    ball = 1.0 - smoothstep(.95, 1.24, delta);
    off *= 1.0 - .9 * ball;
  }
  vec3 col;
  vec4 mid = texture(tScene, uv);
  #ifdef PHONE_BLOOM
  // Reuse the center sample when the chromatic offset is subpixel.
  vec2 pxOff = off * uRes;
  if (dot(pxOff,pxOff) < .20) col = mid.rgb;
  else
  #endif
  {
    col.r = texture(tScene, uv + off).r;
    col.g = mid.g;
    col.b = texture(tScene, uv - off).b;
  }

  // 景深：tDof 是 1/2 分辨率、只含焦点外内容的高斯模糊结果（rgb 已按权重归一化）；手机端关闭景深省下 3 道全屏模糊与深度采样
  if (uMaxBlur > 0.001) {
    float coc = mid.a < 0.5 ? 0.0 : cocAt(uv) * (1.0 - ball);
    if (coc > 0.004) {
      vec4 s = texture(tDof, uv);
      vec3 soft = s.rgb / max(s.a, 1e-4);
      // 亮像素多一点权重，模拟镜头散景的高光溢出
      float lum = dot(soft, vec3(0.299, 0.587, 0.114));
      col = mix(col, soft * (1.0 + 0.10 * smoothstep(0.25, 0.9, lum)), smoothstep(0.0, 0.62, coc));
    }
  }

  // 辉光：紧的一圈 + 宽而暖的一圈（Halation）
  vec3 bloom = texture(tBloom, uv).rgb;
  #ifdef PHONE_BLOOM
  vec3 halo = bloom;
  #else
  vec3 halo = texture(tHalo, uv).rgb;
  #endif
  col += bloom * uBloom * (1.0 - .74 * ball);
  col += halo * uHalo * (1.0 - ball) * vec3(1.0, 0.58, 0.40);

  // 暗角
  float vg = length(d * vec2(1.08, 1.22));
  col *= 1.0 - uVignette * smoothstep(0.32, 0.98, vg);

  col = toSrgb(softClip(col));

  // 冷暖撞色（和图鉴页的后期一致）：亮部偏暖橙、暗部偏电光蓝，再提一点对比 —— 强打光的观感
  float lumS = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, col * vec3(1.06, 1.0, 0.91), smoothstep(0.32, 1.0, lumS));
  col = mix(col, col * vec3(0.90, 0.96, 1.10), smoothstep(0.28, 0.0, lumS));
  col = mix(col, smoothstep(0.0, 1.0, col), 0.14);

  // 胶片颗粒：按亮度加权（暗部与中间调更明显，高光处收敛），每帧换一批随机数
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  vec2 gp = floor(uv * uRes);
  float n = hash21(gp + fract(uTime * 7.13) * 913.7) + hash21(gp * 1.37 + fract(uTime * 3.71) * 517.3) - 1.0;
  col += n * uGrain * mix(0.45, 1.0, smoothstep(0.02, 0.42, lum)) * (1.0 - 0.55 * smoothstep(0.75, 1.0, lum));

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

function fsMaterial(frag, uniforms) {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
}

import { phonePost } from '../../mobile/post.js';
import { touchRenderer } from './render-quality.js?v=49';
class BasePostFX {
  // config.stencil = true：场景缓冲带模板附件（卡内 3D 视差用「窗口模板」把模型限制在立绘窗口里）。
  // 场景缓冲挂的是深度纹理，three.js 只有在深度纹理本身是 DepthStencilFormat 时才会把模板一起挂上，
  // 所以这里必须连深度纹理的格式一起换成深度 + 模板（合成通道读 tDepth.x 仍然是深度值）。
  constructor(renderer, config = {}) {
    this.renderer = renderer;
    const stencil = !!(config && config.stencil);
    this.stencil = stencil;
    const gl = renderer.getContext();
    // 半浮点渲染目标需要 EXT_color_buffer_half_float（或 WebGL2 下的 EXT_color_buffer_float）
    const half = renderer.capabilities.isWebGL2 !== false
      && (!!gl.getExtension('EXT_color_buffer_half_float') || !!gl.getExtension('EXT_color_buffer_float'));
    this.hdr = half;
    this.type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const isMobile = touchRenderer;
    this.isMobile = isMobile;
    this.level = isMobile ? 1 : 2;
    this.samples = (half && !isMobile) ? 4 : 0;

    const opts = (w, h) => ({
      type: this.type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.scene = new THREE.WebGLRenderTarget(4, 4, { ...opts(), depthBuffer: true, stencilBuffer: stencil, samples: this.samples });
    // 深度纹理：供合成通道做景深虚化。多重采样目标需要显式解析深度，否则只能读到空缓冲
    this.depthTex = new THREE.DepthTexture(4, 4);
    this.depthTex.format = stencil ? THREE.DepthStencilFormat : THREE.DepthFormat;
    this.depthTex.type = stencil ? THREE.UnsignedInt248Type : THREE.UnsignedIntType;
    this.depthTex.minFilter = THREE.NearestFilter;
    this.depthTex.magFilter = THREE.NearestFilter;
    this.depthTex.generateMipmaps = false;
    this.scene.depthTexture = this.depthTex;
    this.scene.resolveDepthBuffer = true;
    this.scene.storeMultisampledDepthBuffer = true;
    this.bright = new THREE.WebGLRenderTarget(2, 2, opts());
    this.bloomA = new THREE.WebGLRenderTarget(2, 2, opts());
    this.bloomB = new THREE.WebGLRenderTarget(2, 2, opts());
    this.haloA = new THREE.WebGLRenderTarget(2, 2, opts());
    this.haloB = new THREE.WebGLRenderTarget(2, 2, opts());
    // 景深专用：1/2 分辨率 ping-pong 缓冲（横 / 竖两次高斯）
    this.dofA = new THREE.WebGLRenderTarget(2, 2, opts());
    this.dofB = new THREE.WebGLRenderTarget(2, 2, opts());

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false;
    this.qScene = new THREE.Scene();
    this.qScene.add(this.quad);
    this.qCam = new THREE.Camera();

    this.mBright = fsMaterial(BRIGHT_FRAG, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 0.84 },
      uKnee: { value: 0.14 },
    });
    this.mBlur = fsMaterial(BLUR_FRAG, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.mDofPre = fsMaterial(DOF_PREFILTER_FRAG, {
      tScene: { value: null },
      tDepth: { value: this.depthTex },
      uTexel: { value: new THREE.Vector2() },
      uNear: { value: 0.1 },
      uFar: { value: 90 },
      uFocusNear: { value: 9.3 },
      uFocusFar: { value: 13.4 },
    });
    this.mDofBlur = fsMaterial(DOF_BLUR_FRAG, {
      tSrc: { value: null },
      uDir: { value: new THREE.Vector2() },
      uSigma: { value: 2.5 },
    });
    this.mCompose = fsMaterial(COMPOSE_FRAG, {
      tScene: { value: null },
      tBloom: { value: null },
      tHalo: { value: null },
      tDof: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uBloom: { value: 0.24 },
      uBallFocus: { value: new THREE.Vector3() },
      uHalo: { value: 0.13 },
      uGrain: { value: 0.028 },
      uAberr: { value: 0.007 },
      uVignette: { value: 0.42 },
      tDepth: { value: this.depthTex },
      uNear: { value: 0.1 },
      uFar: { value: 90 },
      uFocusNear: { value: 9.3 },
      uFocusFar: { value: 13.4 },
      uMaxBlur: { value: 12.0 },
      uGlitch: { value: 0 },
    });
    this.glitch = 0;
    this._lastTime = null;
  }

  get uniforms() {
    return this.mCompose.uniforms;
  }

  // 信号抖动：入场 / 切换时调用一次，按 exp(-7t) 衰减（约 0.1s 半衰）
  pulse(amount = 1) {
    this.glitch = Math.max(this.glitch, amount);
  }

  suspendPhone() {
    for (const rt of [this.scene, this.bright, this.bloomA, this.bloomB]) rt.dispose();
    this.renderer.renderLists.dispose();
  }

  setQuality(level) {
    if (this.isMobile || this.level === level) return;
    this.level = level;
    const samples = this.hdr && level >= 2 ? 4 : 0;
    if (this.scene.samples !== samples) {
      // Three creates the multisample attachments lazily when binding the RT.
      this.scene.dispose();
      this.samples = this.scene.samples = samples;
    }
    this.uniforms.uMaxBlur.value = level >= 2 && !this.stencil ? 12 : 0;
    this._W = 0;
  }

  setSize(w, h, pixelRatio = 1) {
    const round = globalThis.__PK_MOBILE_LANDSCAPE ? Math.floor : Math.round;
    const W = Math.max(2, round(w * pixelRatio));
    const H = Math.max(2, round(h * pixelRatio));
    if (W === this._W && H === this._H) return;
    this._W = W;
    this._H = H;
    this.scene.setSize(W, H);
    // 深度纹理跟着场景缓冲一起改尺寸，避免尺寸不匹配的帧缓冲错误
    this.depthTex.image.width = W;
    this.depthTex.image.height = H;
    const shift = this.isMobile || this.level < 2 ? 2 : 1;
    const hw = Math.max(2, W >> shift);
    const hh = Math.max(2, H >> shift);
    this.bright.setSize(hw, hh);
    this.bloomA.setSize(hw, hh);
    this.bloomB.setSize(hw, hh);
    const qw = Math.max(2, W >> 2);
    const qh = Math.max(2, H >> 2);
    this.haloA.setSize(qw, qh);
    this.haloB.setSize(qw, qh);
    if (!this.isMobile && this.level >= 2) {
      this.dofA.setSize(hw, hh);
      this.dofB.setSize(hw, hh);
    } else {
      this.dofA.setSize(2, 2);
      this.dofB.setSize(2, 2);
    }
    this.mCompose.uniforms.uRes.value.set(W, H);
  }

  _pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.qScene, this.qCam);
  }

  render(scene, camera, time = 0) {
    const r = this.renderer;
    // 信号抖动的衰减用相邻两帧的时间差算（调用方不用改签名）
    const dt = this._lastTime == null ? 0 : Math.min(0.1, Math.max(0, time - this._lastTime));
    this._lastTime = time;
    this.glitch *= Math.exp(-dt * 7);
    if (this.glitch < 0.002) this.glitch = 0;
    // 1) 场景 → 线性 HDR 缓冲
    r.setRenderTarget(this.scene);
    r.render(scene, camera);

    // 2) 提亮 + 下采样到 1/2
    const u = this.mBright.uniforms;
    u.tSrc.value = this.scene.texture;
    u.uTexel.value.set(1 / this._W, 1 / this._H);
    this._pass(this.mBright, this.bright);

    // 3) Bloom：1/2 分辨率上横竖各一次
    const b = this.mBlur.uniforms;
    b.tSrc.value = this.bright.texture;
    b.uDir.value.set(1 / this.bright.width, 0);
    this._pass(this.mBlur, this.bloomA);
    b.tSrc.value = this.bloomA.texture;
    b.uDir.value.set(0, 1 / this.bright.height);
    this._pass(this.mBlur, this.bloomB);

    // 4) Halation：桌面端横竖各两次，手机端仅跑一次 1/4 分辨率模糊，省下 2 道全屏通道
    b.tSrc.value = this.bloomB.texture;
    b.uDir.value.set(2.0 / this.haloA.width, 0);
    this._pass(this.mBlur, this.haloA);
    b.tSrc.value = this.haloA.texture;
    b.uDir.value.set(0, 2.0 / this.haloA.height);
    this._pass(this.mBlur, this.haloB);
    if (!this.isMobile && this.level >= 2) {
      b.tSrc.value = this.haloB.texture;
      b.uDir.value.set(1.9 / this.haloA.width, 0);
      this._pass(this.mBlur, this.haloA);
      b.tSrc.value = this.haloA.texture;
      b.uDir.value.set(0, 1.9 / this.haloA.height);
      this._pass(this.mBlur, this.haloB);
    }

    // 5) 景深：手机端跳过景深预过滤与 17 抽头双向高斯，大幅提升移动 GPU 帧率（PC 端完整保留）
    const cu = this.mCompose.uniforms;
    if (!this.isMobile && cu.uMaxBlur.value > 0.001 && cu.uFocusNear.value < cu.uFar.value) {
      const dp = this.mDofPre.uniforms;
      dp.tScene.value = this.scene.texture;
      dp.tDepth.value = this.depthTex;
      dp.uTexel.value.set(1 / this._W, 1 / this._H);
      dp.uNear.value = cu.uNear.value;
      dp.uFar.value = cu.uFar.value;
      dp.uFocusNear.value = cu.uFocusNear.value;
      dp.uFocusFar.value = cu.uFocusFar.value;
      this._pass(this.mDofPre, this.dofA);
      const db = this.mDofBlur.uniforms;
      // 屏幕 900p 下把最大模糊半径换算成半分辨率高斯 sigma（radius ≈ 2.4σ）
      db.uSigma.value = Math.max(0.55, (cu.uMaxBlur.value * (this._H / 900)) * 0.5 / 2.4);
      db.tSrc.value = this.dofA.texture;
      db.uDir.value.set(1 / this.dofA.width, 0);
      this._pass(this.mDofBlur, this.dofB);
      db.tSrc.value = this.dofB.texture;
      db.uDir.value.set(0, 1 / this.dofA.height);
      this._pass(this.mDofBlur, this.dofA);
    }

    // 6) 合成到画布
    const c = this.mCompose.uniforms;
    c.tScene.value = this.scene.texture;
    c.tBloom.value = this.bloomB.texture;
    c.tHalo.value = globalThis.__PK_MOBILE_LANDSCAPE ? this.bloomB.texture : this.haloB.texture;
    c.tDof.value = this.dofA.texture;
    c.uTime.value = time;
    c.uGlitch.value = this.glitch;
    this._pass(this.mCompose, null);
  }

  dispose() {
    for (const t of [this.scene, this.bright, this.bloomA, this.bloomB, this.haloA, this.haloB, this.dofA, this.dofB]) t.dispose();
    this.depthTex?.dispose();
    for (const m of [this.mBright, this.mBlur, this.mDofPre, this.mDofBlur, this.mCompose]) m.dispose();
    this.quad.geometry.dispose();
  }
}

export const PostFX = globalThis.__PK_MOBILE_LANDSCAPE ? phonePost(BasePostFX) : BasePostFX;
