// 后期处理：辉光（Bloom）+ 胶片光晕（Halation）+ 色散 + 暗角 + 胶片颗粒
// 场景先画进一张半浮点的线性 HDR 缓冲（保留高光余量），再由合成通道统一处理并转成 sRGB。
// 辉光分两级：紧贴高光的柔光（Bloom）和更宽、偏暖红的一圈（Halation，胶片高光溢出）。
import * as THREE from 'three';
import { touchRenderer } from '../../src/lib/render-quality.js?v=52';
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

const COMPOSE_FRAG = /* glsl */ `
uniform sampler2D tScene;
#ifdef PHONE_BLOOM
uniform sampler2D tSky;
uniform vec4 uCrop;
#endif
uniform sampler2D tBloom;
uniform sampler2D tHalo;
uniform vec2 uRes;
uniform float uTime;
uniform float uBloom;
uniform float uHalo;
uniform float uGrain;
uniform float uAberr;
uniform float uVignette;
varying vec2 vUv;

${COMMON}

vec3 toSrgb(vec3 c){
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main(){
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r2 = dot(d, d);

  // 色散：越靠画面边缘，红蓝分离越明显（镜头边缘的色差）
  vec2 off = d * r2 * uAberr;
  vec3 col;
  #ifdef PHONE_BLOOM
  bool inside = all(greaterThanEqual(uv,uCrop.xy)) && all(lessThanEqual(uv,uCrop.zw));
  vec4 mid;
  if (inside) {
    mid = texture(tScene,uv);
    vec2 pxOff = off * uRes;
    if (dot(pxOff,pxOff) < .20) col = mid.rgb;
    else col = vec3(texture(tScene,uv+off).r,mid.g,texture(tScene,uv-off).b);
  } else {
    mid = texture(tSky,uv);
    col = mid.rgb;
  }
  #else
  col.r = texture(tScene, uv + off).r;
  vec4 mid = texture(tScene, uv);
  col.g = mid.g;
  col.b = texture(tScene, uv - off).b;
  #endif

  // Scene-referred exposure before the existing bloom/CRT chain. Keep white foil from clipping.
  float sceneY = dot(max(col,vec3(0.0)),vec3(.2126,.7152,.0722));
  float lift = .54 * smoothstep(.003,.058,sceneY) * (1.-smoothstep(.14,.73,sceneY));
  // Keep the 8125 backdrop separate. Use a continuous exposure rolloff on the foreground
  // so the midtones open up but white stock and bright foil keep their detail.
  float foreground = 1.14 * smoothstep(.002,.041,sceneY) / (1.0 + 1.82*sceneY);
  foreground *= 1.0 - smoothstep(.60,1.39,sceneY);
  col *= 1. + mix(lift, foreground, clamp(mid.a, 0., 1.));
  // 辉光：紧的一圈 + 宽而暖的一圈（Halation）
  #ifdef PHONE_BLOOM
  vec3 bloom = inside ? texture(tBloom, uv).rgb : vec3(0.);
  vec3 halo = bloom;
  #else
  vec3 bloom = texture(tBloom, uv).rgb;
  vec3 halo = texture(tHalo, uv).rgb;
  #endif
  col += bloom * uBloom;
  col += halo * uHalo * vec3(1.0, 0.58, 0.40);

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
class BasePostFX {
  constructor(renderer) {
    this.renderer = renderer;
    const gl = renderer.getContext();
    // 半浮点渲染目标需要 EXT_color_buffer_half_float（或 WebGL2 下的 EXT_color_buffer_float）
    const half = renderer.capabilities.isWebGL2 !== false
      && (!!gl.getExtension('EXT_color_buffer_half_float') || !!gl.getExtension('EXT_color_buffer_float'));
    this.hdr = half;
    this.type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.isMobile = touchRenderer;
    this.samples = (half && !this.isMobile) ? 4 : 0;

    const opts = (w, h) => ({
      type: this.type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.scene = new THREE.WebGLRenderTarget(4, 4, { ...opts(), depthBuffer: true, stencilBuffer: true, samples: this.samples });
    this.bright = new THREE.WebGLRenderTarget(2, 2, opts());
    this.bloomA = new THREE.WebGLRenderTarget(2, 2, opts());
    this.bloomB = new THREE.WebGLRenderTarget(2, 2, opts());
    this.haloA = new THREE.WebGLRenderTarget(2, 2, opts());
    this.haloB = new THREE.WebGLRenderTarget(2, 2, opts());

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
    this.mCompose = fsMaterial(COMPOSE_FRAG, {
      tScene: { value: null },
      tBloom: { value: null },
      tHalo: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uBloom: { value: 0.24 },
      uHalo: { value: 0.13 },
      uGrain: { value: 0.028 },
      uAberr: { value: 0.007 },
      uVignette: { value: 0.42 },
    });
    if (globalThis.__PK_MOBILE_LANDSCAPE) this.mCompose.defines.PHONE_BLOOM = 1;
  }

  get uniforms() {
    return this.mCompose.uniforms;
  }

  setQuality(level) {
    const compact = this.isMobile || level <= 1;
    const samples = this.hdr && !this.isMobile ? [0, 0, 2, 4][level] : 0;
    if (samples !== this.scene.samples) {
      this.scene.dispose();
      this.scene.samples = this.samples = samples;
    }
    if (compact !== this.compact) this._W = 0;
    this.compact = compact;
  }

  setSize(w, h, pixelRatio = 1) {
    // Use the canvas's rounding convention to avoid resampling focused text.
    const round = globalThis.__PK_MOBILE_LANDSCAPE ? Math.floor : Math.round;
    const W = Math.max(2, round(w * pixelRatio));
    const H = Math.max(2, round(h * pixelRatio));
    if (W === this._W && H === this._H) return;
    this._W = W;
    this._H = H;
    this.scene.setSize(W, H);
    const hw = Math.max(2, (this.compact || this.isMobile) ? (W >> 2) : (W >> 1));
    const hh = Math.max(2, (this.compact || this.isMobile) ? (H >> 2) : (H >> 1));
    this.bright.setSize(hw, hh);
    this.bloomA.setSize(hw, hh);
    this.bloomB.setSize(hw, hh);
    const qw = Math.max(2, W >> 2);
    const qh = Math.max(2, H >> 2);
    this.haloA.setSize(qw, qh);
    this.haloB.setSize(qw, qh);
    if (globalThis.__PK_MOBILE_LANDSCAPE) this.renderer.getDrawingBufferSize(this.mCompose.uniforms.uRes.value);
    else this.mCompose.uniforms.uRes.value.set(W, H);
  }

  _pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.qScene, this.qCam);
  }

  suspendPhone() {
    // Discard only intermediate pixels. Three recreates these targets on draw.
    for (const rt of [this.scene, this.bright, this.bloomA, this.bloomB, this.sky]) rt?.dispose();
    this.skyTime = undefined;
    this.renderer.renderLists.dispose();
  }

  primePhone(background) {
    // Submit the fullscreen programs together with the card, behind the loader.
    const quad = mat => new THREE.Mesh(this.quad.geometry, mat);
    const passes = new THREE.Scene();
    passes.add(quad(background), quad(this.mBright), quad(this.mBlur));
    const linear = this.renderer.compileAsync(passes, this.qCam);
    const output = new THREE.Scene();
    output.add(quad(this.mCompose));
    this.renderer.setRenderTarget(null);
    return Promise.all([linear, this.renderer.compileAsync(output, this.qCam)]);
  }

  // The dust and colour falloff move slowly. Cache just this layer; cards,
  // type, parallax, model silhouettes and the CRT pass stay at full detail.
  phoneBackdrop(scene, material, time) {
    const h = Math.min(480, this._H);
    const w = Math.round(h * this._W / this._H);
    if (!this.sky) {
      this.sky = new THREE.WebGLRenderTarget(w, h, {
        type: this.type, depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
      });
      scene.background = this.sky.texture;
    }
    const resized = w !== this.sky.width || h !== this.sky.height;
    if (resized) this.sky.setSize(w, h);
    if (resized || this.skyTime === undefined || time - this.skyTime >= 1 / 21 || time < this.skyTime) {
      this._pass(material, this.sky);
      this.skyTime = time;
    }
  }

  render(scene, camera, time = 0) {
    const r = this.renderer;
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

    // 4) Halation：桌面端横竖各两次；手机端直接复用 1/4 Bloom 结果，再省 2 道全屏通道
    if (!this.isMobile && !this.compact) {
      b.tSrc.value = this.bloomB.texture;
      b.uDir.value.set(2.0 / this.haloA.width, 0);
      this._pass(this.mBlur, this.haloA);
      b.tSrc.value = this.haloA.texture;
      b.uDir.value.set(0, 2.0 / this.haloA.height);
      this._pass(this.mBlur, this.haloB);
      b.tSrc.value = this.haloB.texture;
      b.uDir.value.set(1.9 / this.haloA.width, 0);
      this._pass(this.mBlur, this.haloA);
      b.tSrc.value = this.haloA.texture;
      b.uDir.value.set(0, 1.9 / this.haloA.height);
      this._pass(this.mBlur, this.haloB);
    }

    // 5) 合成到画布
    const c = this.mCompose.uniforms;
    c.tScene.value = this.scene.texture;
    c.tBloom.value = this.bloomB.texture;
    c.tHalo.value = this.isMobile || this.compact ? this.bloomB.texture : this.haloB.texture;
    c.uTime.value = time;
    this._pass(this.mCompose, null);
  }

  dispose() {
    for (const t of [this.scene, this.bright, this.bloomA, this.bloomB, this.haloA, this.haloB]) t.dispose();
    for (const m of [this.mBright, this.mBlur, this.mCompose]) m.dispose();
    this.quad.geometry.dispose();
  }
}

export const PostFX = globalThis.__PK_MOBILE_LANDSCAPE ? phonePost(BasePostFX) : BasePostFX;
