// 后期管线：Bloom/柔光 → 色调映射 → CRT 扫描线 + 胶片颗粒 + 暗角 + 色散 + 冷暖调色
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const CRTShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uScan: { value: 0.11 },        // 扫描线强度
    uGrain: { value: 0.045 },      // 胶片颗粒
    uVignette: { value: 0.46 },    // 暗角
    uAberration: { value: 0.0016 },// 色散
    uGlitch: { value: 0 },         // 切换时的短暂信号抖动
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uScan;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uAberration;
    uniform float uGlitch;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);

      // 老电视轻微桶形畸变
      uv = 0.5 + c * (1.0 + 0.045 * r2);

      // 切换时的横向信号撕裂
      if (uGlitch > 0.001) {
        float band = floor(uv.y * 42.0);
        float n = hash(vec2(band, floor(uTime * 24.0)));
        uv.x += (n - 0.5) * 0.06 * uGlitch * step(0.72, n);
      }

      // 色散（边缘更强）
      float ab = uAberration * (0.35 + r2 * 3.2) + uGlitch * 0.004;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + vec2(ab, 0.0)).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - vec2(ab, 0.0)).b;

      // 冷暖撞色：暗部偏电光蓝，亮部偏暖橙
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, col * vec3(1.07, 1.0, 0.90), smoothstep(0.32, 1.0, l));
      col = mix(col, col * vec3(0.86, 0.95, 1.14), smoothstep(0.30, 0.0, l));

      // 轻微提对比 + 抬黑
      col = mix(col, smoothstep(0.0, 1.0, col), 0.18);
      col = max(col - 0.012, 0.0);

      // 横向扫描线 + 缓慢滚动亮带
      float sl = 0.5 + 0.5 * cos(uv.y * uResolution.y * 3.14159265 / 1.5);
      col *= mix(1.0 - uScan, 1.0, sl);
      float roll = fract(uv.y * 0.6 - uTime * 0.045);
      col += 0.018 * smoothstep(0.0, 0.06, roll) * smoothstep(0.14, 0.06, roll);

      // 胶片颗粒
      float g = hash(uv * uResolution + fract(uTime) * 91.7) - 0.5;
      col += g * uGrain * (0.6 + 0.8 * (1.0 - l));

      // 暗角
      float v = smoothstep(0.32, 1.02, length(c) * 1.42);
      col *= 1.0 - uVignette * v;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.isMobile = typeof window !== 'undefined' && (
      !!window.__PK_MOBILE_LANDSCAPE ||
      window.matchMedia?.('(pointer: coarse)').matches ||
      Math.min(window.innerWidth, window.innerHeight) <= 768
    );
    this.glitch = 0;
    // 手机端跳过 13 道全屏 UnrealBloom + EffectComposer + CRT 后期，直接渲染主场景以保障切换与旋转 60fps 流畅（PC 端完整保留）
    if (this.isMobile) return;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());

    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(renderer.getPixelRatio());

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // 黑柔 / Bloom：只让高光和自发光溢出来，阈值太低会把整个模型糊成一片白
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.4, 0.75, 0.86);
    this.composer.addPass(this.bloom);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this.crt = new ShaderPass(CRTShader);
    this.crt.uniforms.uResolution.value.set(size.x, size.y);
    this.composer.addPass(this.crt);
  }

  setSize(w, h, pixelRatio) {
    if (this.isMobile || !this.composer) return;
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.crt.uniforms.uResolution.value.set(size.x, size.y);
  }

  pulse(amount = 1) {
    this.glitch = Math.max(this.glitch, amount);
  }

  render(dt, time) {
    if (this.isMobile || !this.composer) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.glitch *= Math.exp(-dt * 7.0);
    if (this.glitch < 0.002) this.glitch = 0;
    this.crt.uniforms.uTime.value = time;
    this.crt.uniforms.uGlitch.value = this.glitch;
    this.composer.render(dt);
  }
}
