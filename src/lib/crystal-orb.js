// 3D 立体炫彩水晶球（内部 3D 黑色钥石/DNA 符号 + 外部炫彩发光透明水晶球）
import * as THREE from 'three';

const ORB_VERT = /* glsl */ `
varying vec3 vNorm;
varying vec3 vView;
varying vec3 vLocal;
void main() {
  vLocal = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNorm = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

// 外层炫彩发光透明水晶球着色器：无库存时沉稳内敛；有库存时整体点亮、饱满炫彩发光并带流光扫过
const ORB_FRAG = /* glsl */ `
uniform float uTime;
uniform float uPulse;
uniform float uActive;
varying vec3 vNorm;
varying vec3 vView;
varying vec3 vLocal;

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(vView);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fres = pow(1.0 - ndv, mix(1.6, 1.32, uActive));

  // 按视角球面坐标分布炫彩光谱（上粉紫、右靛蓝、左青碧、下嫩绿暖金）+ 活跃态加速流光
  float ang = atan(N.y, N.x);
  float sw = uTime * mix(0.55, 1.55, uActive);
  vec3 cTop    = vec3(1.00, 0.28, 0.80); // 顶部霓虹玫粉
  vec3 cRight  = vec3(0.46, 0.42, 1.00); // 右上紫罗兰蓝
  vec3 cLeft   = vec3(0.18, 0.90, 1.00); // 左侧冰青蓝
  vec3 cBotL   = vec3(0.36, 0.98, 0.62); // 左下碧翠绿
  vec3 cBot    = vec3(1.00, 0.92, 0.30); // 底部明金黄

  float wy = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  float wx = clamp(N.x * 0.5 + 0.5, 0.0, 1.0);

  vec3 topBand = mix(cLeft, cTop, smoothstep(0.15, 0.72, wy));
  topBand = mix(topBand, cRight, smoothstep(0.45, 0.95, wx) * smoothstep(0.25, 0.85, wy));
  vec3 botBand = mix(cBotL, cBot, smoothstep(0.22, 0.78, wx));
  vec3 prism = mix(botBand, topBand, smoothstep(0.18, 0.78, wy));

  // 叠加炫彩流光带：有库存时产生斜向旋转的彩虹折射流光扫过整个水晶球表面
  vec3 shift = 0.5 + 0.5 * cos(ang * 1.6 + N.z * 2.4 - sw + vec3(0.0, 2.05, 4.1));
  prism = mix(prism, shift * 1.28, mix(0.18, 0.42, uActive));

  float sheenWave = sin((N.x * 3.8 + N.y * 2.8) - uTime * 3.1);
  float shimmer = pow(max(0.0, sheenWave), 6.0) * uActive * (0.42 + 0.65 * fres);
  float sweep2 = pow(max(0.0, cos(ang * 2.0 - uTime * 2.4 + N.z * 2.0)), 8.0) * uActive * fres * 0.68;

  // 水晶球顶部主高光 + 右下反光月牙
  vec3 L1 = normalize(vec3(-0.42, 0.68, 0.85));
  vec3 H1 = normalize(L1 + V);
  float spec1 = pow(max(dot(N, H1), 0.0), 38.0) * mix(1.05, 1.48, uActive);
  float specSoft = pow(max(dot(N, H1), 0.0), 7.0) * mix(0.24, 0.46, uActive);

  vec3 L2 = normalize(vec3(0.52, -0.58, 0.62));
  vec3 H2 = normalize(L2 + V);
  float spec2 = pow(max(dot(N, H2), 0.0), 16.0) * mix(0.30, 0.62, uActive);

  // 球心保持高度清透（让内部 3D 黑色立体钥石符号清晰锐利），有库存时边缘厚壳更明亮通透
  float bodyAlpha = mix(mix(0.14, 0.22, uActive), mix(0.86, 0.98, uActive), fres)
    + spec1 * 0.58 + specSoft * 0.16 + shimmer * 0.28;
  bodyAlpha = clamp(bodyAlpha, 0.0, 0.99);

  float bright = mix(0.76, 1.24, uActive);
  float rimGain = mix(0.54, 0.96, uActive);
  float breath = 1.0 + uActive * 0.08 * sin(uTime * 3.2);
  vec3 col = prism * (bright + rimGain * fres + uPulse * 0.58) * breath;
  col += mix(vec3(1.0, 0.96, 1.0), shift * 1.35, 0.48) * (shimmer * 0.95 + sweep2);
  col += vec3(1.0, 0.99, 1.0) * (spec1 * 1.12 + specSoft * 0.58);
  col += mix(cBot, cLeft, 0.5) * spec2;

  gl_FragColor = vec4(col, bodyAlpha);
}
`;

// 外围柔和炫彩光晕背板（纯径向 SDF，零方片；有库存时绽放旋转炫彩流光环）
const AURA_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const AURA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uPulse;
uniform float uActive;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  vec3 rb = 0.5 + 0.5 * cos(ang * 1.5 - uTime * mix(1.0, 2.3, uActive) + vec3(0.0, 2.05, 4.1));
  float glow = exp(-pow(max(0.0, r - 0.54) * mix(4.2, 3.1, uActive), 2.0)) * smoothstep(1.0, 0.56, r);
  float corona = (0.5 + 0.5 * sin(ang * 6.0 - uTime * 3.2)) * exp(-pow((r - 0.72) * 5.8, 2.0)) * smoothstep(1.0, 0.64, r) * uActive * 0.52;
  float lum = (glow * mix(0.46, 0.98, uActive) + corona + glow * uPulse * 0.50);
  gl_FragColor = vec4(rb * mix(1.05, 1.48, uActive), clamp(lum, 0.0, 1.0));
}
`;

// 构建参考图中央标志性的 3D 黑色立体钥石符号（尖焰双螺旋轮廓 + 3 道倾斜横带）
function buildKeyStoneSymbol3D() {
  const group = new THREE.Group();

  // 1) 外框：水滴/火焰 S 轮廓（外轮廓减内孔，形成锐利优雅的黑色立体外环）
  const outer = new THREE.Shape();
  outer.moveTo(0.08, 0.64);
  outer.bezierCurveTo(-0.46, 0.44, -0.58, 0.08, -0.34, -0.18);
  outer.bezierCurveTo(-0.18, -0.36, -0.14, -0.48, -0.08, -0.64);
  outer.bezierCurveTo(0.46, -0.44, 0.58, -0.08, 0.34, 0.18);
  outer.bezierCurveTo(0.18, 0.36, 0.14, 0.48, 0.08, 0.64);

  const inner = new THREE.Path();
  inner.moveTo(0.04, 0.47);
  inner.bezierCurveTo(-0.32, 0.31, -0.40, 0.06, -0.22, -0.14);
  inner.bezierCurveTo(-0.11, -0.26, -0.08, -0.35, -0.04, -0.47);
  inner.bezierCurveTo(0.32, -0.31, 0.40, -0.06, 0.22, 0.14);
  inner.bezierCurveTo(0.11, 0.26, 0.08, 0.35, 0.04, 0.47);
  outer.holes.push(inner);

  const extrudeOpts = {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.022,
    bevelSegments: 3,
    curveSegments: 28,
  };

  const blackMat = new THREE.MeshStandardMaterial({
    color: 0x090b10,
    roughness: 0.24,
    metalness: 0.36,
    emissive: 0x020306,
    emissiveIntensity: 0.2,
  });

  const rimGeo = new THREE.ExtrudeGeometry(outer, extrudeOpts);
  rimGeo.center();
  const rimMesh = new THREE.Mesh(rimGeo, blackMat);
  group.add(rimMesh);

  // 2) 中央 2 道标志性斜向黑色立体螺旋横条（将内部划分为 3 段平行条纹，完全贴合参考图）
  const bars = [
    { y: 0.095, w: 0.66, h: 0.092, rot: -0.36 },
    { y: -0.095, w: 0.66, h: 0.092, rot: -0.36 },
  ];
  for (const b of bars) {
    const s = new THREE.Shape();
    const hw = b.w * 0.5;
    const hh = b.h * 0.5;
    s.moveTo(-hw, -hh);
    s.lineTo(hw, -hh);
    s.lineTo(hw, hh);
    s.lineTo(-hw, hh);
    s.closePath();
    const bGeo = new THREE.ExtrudeGeometry(s, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.026,
      bevelSize: 0.016,
      bevelSegments: 2,
    });
    bGeo.center();
    const m = new THREE.Mesh(bGeo, blackMat);
    m.position.y = b.y;
    m.rotation.z = b.rot;
    group.add(m);
  }

  group.scale.setScalar(0.84);
  return group;
}

// A tiny status badge should not reserve a dedicated GPU context on a phone.
// Rasterize the same keystone silhouette once and animate only a reward pulse.
function phoneOrb(canvas, size) {
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.translate(size / 2, size / 2);
  ctx.scale(size * .43, -size * .43);
  const glass = ctx.createRadialGradient(-.4, .55, .04, 0, 0, 1);
  ['#fff', '#92faff', '#afb4ff', '#ffabe2', '#753dda', '#c8fbff']
    .forEach((color, i) => glass.addColorStop([0, .3, .5, .76, .94, 1][i], color));
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#141020';
  ctx.fill(new Path2D('M.08 .64C-.46 .44-.58 .08-.34-.18C-.18-.36-.14-.48-.08-.64C.46-.44.58-.08.34 .18C.18 .36.14 .48.08 .64ZM.04 .47C-.32 .31-.4 .06-.22-.14C-.11-.26-.08-.35-.04-.47C.32-.31.4-.06.22 .14C.11 .26.08 .35.04 .47Z'), 'evenodd');
  ctx.rotate(-.36);
  for (const y of [-.15, .04]) ctx.fillRect(-.33, y, .66, .11);
  let pulse;
  return {
    setActive(on) { canvas.style.filter = on ? 'brightness(1.22)' : ''; },
    triggerPulse() {
      pulse?.cancel();
      pulse = canvas.animate?.([{ scale: 1 }, { scale: 1.2 }, { scale: 1 }], 420);
    },
    setPaused(on) { if (on) pulse?.cancel(); },
    dispose() { pulse?.cancel(); canvas.width = 1; },
  };
}

/**
 * 在指定 <canvas> 上挂载实时 3D 立体炫彩水晶球渲染器。
 * 返回 { triggerPulse(), setPaused(bool), dispose() }
 */
export function mountCrystalOrb(canvas, { size = 112 } = {}) {
  if (!canvas) return null;
  if (globalThis.__PK_MOBILE_LANDSCAPE) return phoneOrb(canvas, size);
  const isMobile = typeof window !== 'undefined' && (
    !!window.__PK_MOBILE_LANDSCAPE ||
    window.matchMedia?.('(pointer: coarse)').matches ||
    Math.min(window.innerWidth, window.innerHeight) <= 768
  );
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: !isMobile,
      powerPreference: 'low-power',
    });
  } catch (err) {
    console.warn('[crystal-orb] WebGL 不可用，改用静态水晶球', err);
    return phoneOrb(canvas, size);
  }
  const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  const effSize = isMobile ? Math.min(size, 64) : size;
  renderer.setSize(effSize, effSize, false);
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
  camera.position.set(0, 0, 4.35);

  // 精致三点高光照明，突出内部 3D 黑色立体符号的斜角厚度
  scene.add(new THREE.AmbientLight(0xdbe8ff, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-2.2, 3.0, 4.0);
  scene.add(key);
  const rim1 = new THREE.DirectionalLight(0xff66dd, 1.8);
  rim1.position.set(2.8, 2.2, -1.5);
  scene.add(rim1);
  const rim2 = new THREE.DirectionalLight(0x44f0ff, 1.6);
  rim2.position.set(-2.6, -2.2, 1.8);
  scene.add(rim2);

  // 背后炫彩光晕
  const auraU = { uTime: { value: 0 }, uPulse: { value: 0 }, uActive: { value: 0 } };
  const auraMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.68, 2.68),
    new THREE.ShaderMaterial({
      vertexShader: AURA_VERT,
      fragmentShader: AURA_FRAG,
      uniforms: auraU,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  auraMesh.position.z = -1.1;
  scene.add(auraMesh);

  // 内部 3D 黑色立体符号（缓慢优雅自转 + 微微倾斜展示立体厚度）
  const symbol = buildKeyStoneSymbol3D();
  symbol.renderOrder = 2;
  scene.add(symbol);

  // 外层透明炫彩发光水晶球
  const orbU = { uTime: { value: 0 }, uPulse: { value: 0 }, uActive: { value: 0 } };
  const orbMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.96, isMobile ? 24 : 44, isMobile ? 18 : 34),
    new THREE.ShaderMaterial({
      vertexShader: ORB_VERT,
      fragmentShader: ORB_FRAG,
      uniforms: orbU,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
  );
  orbMesh.renderOrder = 5;
  scene.add(orbMesh);

  let raf = 0;
  let paused = false;
  let disposed = false;
  let pulse = 0;
  let activeCur = 0;
  let activeTarget = 0;
  let last = performance.now();
  let t = 0;

  const minInterval = isMobile ? 48 : 0;
  const tick = (now) => {
    if (disposed) return;
    raf = requestAnimationFrame(tick);
    if (paused || document.hidden) {
      last = now;
      return;
    }
    if (minInterval && now - last < minInterval) return;
    // 若画布当前不可见则跳过绘制，零消耗
    if (!canvas.isConnected || canvas.offsetWidth === 0) {
      last = now;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    t += dt;
    pulse = Math.max(0, pulse - dt * 1.45);
    activeCur += (activeTarget - activeCur) * (1 - Math.exp(-dt * 5.5));

    orbU.uTime.value = t;
    orbU.uPulse.value = pulse;
    orbU.uActive.value = activeCur;
    auraU.uTime.value = t;
    auraU.uPulse.value = pulse;
    auraU.uActive.value = activeCur;

    // 内部 3D 黑色钥石符号保持面向观众优雅立体摆动（始终清晰辨认符号，同时透出 3D 挤出厚度与斜角高光）
    symbol.rotation.y = Math.sin(t * 1.05) * 0.36;
    symbol.rotation.x = Math.cos(t * 0.78) * 0.15;
    symbol.rotation.z = Math.sin(t * 0.62) * 0.05;
    const sc = 0.88 * (1 + pulse * 0.14);
    symbol.scale.setScalar(sc);
    orbMesh.scale.setScalar(1 + pulse * 0.08 + activeCur * 0.025 * Math.sin(t * 2.8));

    renderer.render(scene, camera);
  };
  // 首帧立即同步绘制，避免初次渲染空白
  symbol.rotation.set(0.10, 0.22, 0.02);
  symbol.scale.setScalar(0.88);
  renderer.render(scene, camera);
  raf = requestAnimationFrame(tick);

  return {
    setActive(on) {
      activeTarget = on ? 1 : 0;
      if (Math.abs(activeTarget - activeCur) > 0.5 && canvas.isConnected) {
        activeCur = activeTarget;
        orbU.uActive.value = activeCur;
        auraU.uActive.value = activeCur;
        renderer.render(scene, camera);
      }
    },
    triggerPulse(amount = 1.0) {
      pulse = Math.max(pulse, amount);
    },
    setPaused(v) {
      paused = !!v;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      renderer.dispose();
    },
  };
}
