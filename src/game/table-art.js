// 程序化绘制牌桌 / 坐垫 / 光效贴图，统一参考站的深靛蓝 + 暖金 + 电光蓝配色
import * as THREE from 'three';

const TAU = Math.PI * 2;
const GOLD = '#f3cf72';

function canvas2d(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function goldGradient(ctx, x0, y0, x1, y1, alpha = 1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, `rgba(255, 236, 172, ${alpha})`);
  g.addColorStop(0.35, `rgba(243, 207, 114, ${alpha})`);
  g.addColorStop(0.62, `rgba(182, 133, 61, ${alpha})`);
  g.addColorStop(0.82, `rgba(246, 214, 131, ${alpha})`);
  g.addColorStop(1, `rgba(146, 104, 48, ${alpha})`);
  return g;
}

function ring(ctx, cx, cy, r, w, style) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.lineWidth = w;
  ctx.strokeStyle = style;
  ctx.stroke();
}

function arcText(ctx, text, cx, cy, radius, startAngle, font, color, spacing = 0) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = [...text];
  let total = 0;
  const widths = chars.map((ch) => {
    const w = ctx.measureText(ch).width + spacing;
    total += w;
    return w;
  });
  const span = total / radius;
  let a = startAngle - span / 2;
  for (let i = 0; i < chars.length; i++) {
    const w = widths[i];
    const da = w / radius;
    const mid = a + da / 2;
    ctx.save();
    ctx.translate(cx + Math.cos(mid) * radius, cy + Math.sin(mid) * radius);
    ctx.rotate(mid + Math.PI / 2);
    ctx.fillText(chars[i], 0, 0);
    ctx.restore();
    a += da;
  }
  ctx.restore();
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 圆桌面贴图：深靛蓝漆面 + 金色年轮刻线 + 中央精灵球镶嵌纹章。
 * 贴图将映射到半径 R_TABLE 的圆面上（圆的外接正方形），因此有效半径按 canvas 半径计。
 */
export function makeTableTexture(size = 2048) {
  const cv = canvas2d(size);
  const ctx = cv.getContext('2d');
  const cx = size / 2;
  const R = cx; // 外接圆半径；桌面的实际半径对应 100% canvas 半径

  // 底色：中心偏紫的电光蓝 → 边缘深夜蓝
  let bg = ctx.createRadialGradient(cx * 0.88, cx * 0.82, R * 0.04, cx, cx, R);
  bg.addColorStop(0, '#2a2468');
  bg.addColorStop(0.28, '#1c1a4a');
  bg.addColorStop(0.58, '#11122f');
  bg.addColorStop(0.82, '#0a0b1d');
  bg.addColorStop(1, '#05060e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // 细腻的漆面颗粒 / 星屑
  const rnd = seeded(60925);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cx, R * 0.995, 0, TAU);
  ctx.clip();
  for (let i = 0; i < 520; i++) {
    const a = rnd() * TAU;
    const rr = Math.sqrt(rnd()) * R * 0.98;
    const x = cx + Math.cos(a) * rr;
    const y = cx + Math.sin(a) * rr;
    const s = rnd() * 2.2 + 0.4;
    const al = 0.05 + rnd() * 0.35;
    ctx.fillStyle = rnd() > 0.72 ? `rgba(255, 216, 140, ${al})` : `rgba(160, 188, 255, ${al})`;
    ctx.beginPath();
    ctx.arc(x, y, s, 0, TAU);
    ctx.fill();
  }
  // 淡淡的星座连线
  const stars = [];
  for (let i = 0; i < 26; i++) {
    const a = rnd() * TAU;
    const rr = R * (0.34 + rnd() * 0.565);
    stars.push([cx + Math.cos(a) * rr, cx + Math.sin(a) * rr]);
  }
  ctx.lineWidth = 1.4;
  for (let i = 0; i < stars.length - 1; i++) {
    if (rnd() > 0.45) {
      ctx.strokeStyle = `rgba(243, 207, 114, ${0.08 + rnd() * 0.12})`;
      ctx.beginPath();
      ctx.moveTo(stars[i][0], stars[i][1]);
      ctx.lineTo(stars[i + 1][0], stars[i + 1][1]);
      ctx.stroke();
    }
  }
  ctx.restore();

  // 外圈金边与同心刻线
  const gold = goldGradient(ctx, 0, 0, size, size);
  ring(ctx, cx, cx, R * 0.985, R * 0.012, gold);
  ring(ctx, cx, cx, R * 0.958, R * 0.0035, 'rgba(255, 224, 150, 0.55)');
  ring(ctx, cx, cx, R * 0.932, R * 0.0075, goldGradient(ctx, size, 0, 0, size, 0.85));
  ring(ctx, cx, cx, R * 0.905, R * 0.0022, 'rgba(243, 207, 114, 0.4)');
  ring(ctx, cx, cx, R * 0.742, R * 0.0022, 'rgba(140, 170, 255, 0.22)');

  // 刻度圈（72 长刻度 + 细分刻度）
  for (let i = 0; i < 144; i++) {
    const a = (i / 144) * TAU;
    const major = i % 6 === 0;
    const r1 = R * (major ? 0.874 : 0.886);
    const r2 = R * 0.902;
    ctx.strokeStyle = major ? 'rgba(255, 228, 160, 0.85)' : 'rgba(243, 207, 114, 0.38)';
    ctx.lineWidth = major ? R * 0.0052 : R * 0.0021;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cx + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cx + Math.sin(a) * r2);
    ctx.stroke();
  }

  // 环上的英文 / 中文刻字
  arcText(
    ctx,
    'POKÉMON CARD DUEL  ·  3D 斗地主  ·  精灵宝可梦  ·  POKÉMON CARD DUEL  ·  3D 斗地主  ·  ',
    cx, cx, R * 0.832, -Math.PI / 2,
    `600 ${Math.round(R * 0.034)}px "JetBrains Mono", "Microsoft YaHei", monospace`,
    'rgba(248, 222, 152, 0.76)', R * 0.008,
  );
  // 四个方位的菱形徽记
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    const x = cx + Math.cos(a) * R * 0.826;
    const y = cx + Math.sin(a) * R * 0.826;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a + Math.PI / 4);
    const ds = R * 0.024;
    ctx.fillStyle = '#0a0b1d';
    ctx.strokeStyle = gold;
    ctx.lineWidth = R * 0.006;
    ctx.beginPath();
    ctx.rect(-ds, -ds, ds * 2, ds * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(0, 0, ds * 0.28, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // ================= 中央精灵球镶嵌纹章 =================
  const E = R * 0.575; // 精灵球半径（约占桌面半径 57.5%）
  ctx.save();
  ctx.translate(cx, cx);

  // 外层光晕（在深色漆面上的暗色包边）
  let emGlow = ctx.createRadialGradient(0, 0, E * 0.82, 0, 0, E * 1.18);
  emGlow.addColorStop(0, 'rgba(96, 82, 190, 0.38)');
  emGlow.addColorStop(0.55, 'rgba(52, 46, 128, 0.16)');
  emGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = emGlow;
  ctx.beginPath();
  ctx.arc(0, 0, E * 1.18, 0, TAU);
  ctx.fill();

  // 最外两圈金环
  ring(ctx, 0, 0, E * 1.065, R * 0.012, goldGradient(ctx, -E, -E, E, E));
  ring(ctx, 0, 0, E * 1.028, R * 0.0034, 'rgba(255, 230, 170, 0.7)');
  ring(ctx, 0, 0, E, R * 0.0085, '#070811');

  // 球体底：整圆裁剪
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, E, 0, TAU);
  ctx.clip();

  // 上半：暗绯红漆面
  let top = ctx.createRadialGradient(-E * 0.35, -E * 0.55, E * 0.05, 0, 0, E * 1.05);
  top.addColorStop(0, '#d0536b');
  top.addColorStop(0.28, '#a52f4c');
  top.addColorStop(0.62, '#6d1a3a');
  top.addColorStop(1, '#360b25');
  ctx.fillStyle = top;
  ctx.fillRect(-E, -E, E * 2, E);

  // 上半的高光与暗纹
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(-E * 0.32, -E * 0.56, E * 0.52, E * 0.22, -0.42, 0, TAU);
  const gloss = ctx.createLinearGradient(-E * 0.7, -E * 0.8, E * 0.1, -E * 0.2);
  gloss.addColorStop(0, 'rgba(255, 226, 212, 0.34)');
  gloss.addColorStop(1, 'rgba(255, 226, 212, 0)');
  ctx.fillStyle = gloss;
  ctx.fill();
  ctx.restore();

  // 下半：珠光银蓝
  let bot = ctx.createRadialGradient(-E * 0.28, E * 0.46, E * 0.08, 0, 0, E * 1.06);
  bot.addColorStop(0, '#e6dfe0');
  bot.addColorStop(0.36, '#bcb9cc');
  bot.addColorStop(0.68, '#7f83a8');
  bot.addColorStop(1, '#44496f');
  ctx.fillStyle = bot;
  ctx.fillRect(-E, 0, E * 2, E);

  // 下半的冷色反光弧
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(E * 0.28, E * 0.62, E * 0.46, E * 0.15, 0.32, 0, TAU);
  const refl = ctx.createLinearGradient(E * 0.1, E * 0.4, E * 0.72, E * 0.86);
  refl.addColorStop(0, 'rgba(170, 206, 255, 0.28)');
  refl.addColorStop(1, 'rgba(170, 206, 255, 0)');
  ctx.fillStyle = refl;
  ctx.fill();
  ctx.restore();

  // 上下两块半圆里的细刻线（如同高级漆器上的莳绘）
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(-E, -E, E * 2, E);
    ctx.clip();
    ring(ctx, 0, 0, E * (0.76 - i * 0.11), R * (0.0026 - i * 0.0004), `rgba(248, 220, 150, ${0.36 - i * 0.08})`);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(-E, 0, E * 2, E);
    ctx.clip();
    ring(ctx, 0, 0, E * (0.76 - i * 0.11), R * (0.0026 - i * 0.0004), `rgba(20, 22, 54, ${0.32 - i * 0.07})`);
    ctx.restore();
  }
  // 以球心为原点的十二条放射刻线（只出现在上下边缘）
  for (let i = 0; i < 12; i++) {
    const a = i * TAU / 12 + TAU / 24;
    ctx.strokeStyle = 'rgba(248, 220, 150, 0.2)';
    ctx.lineWidth = R * 0.0022;
    for (const sgn of [-1, 1]) {
      const r1 = E * 0.87;
      const r2 = E * 0.945;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * sgn * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * sgn * r2);
      ctx.stroke();
    }
  }

  // 中央黑色腰带 + 金边
  const bandH = E * 0.15;
  ctx.fillStyle = '#06070f';
  ctx.fillRect(-E, -bandH / 2, E * 2, bandH);
  const lg = ctx.createLinearGradient(-E, 0, E, 0);
  lg.addColorStop(0, 'rgba(146, 104, 48, 0.9)');
  lg.addColorStop(0.22, 'rgba(255, 236, 172, 1)');
  lg.addColorStop(0.5, 'rgba(243, 207, 114, 1)');
  lg.addColorStop(0.78, 'rgba(255, 236, 172, 1)');
  lg.addColorStop(1, 'rgba(146, 104, 48, 0.9)');
  ctx.fillStyle = lg;
  ctx.fillRect(-E, -bandH / 2, E * 2, R * 0.009);
  ctx.fillRect(-E, bandH / 2 - R * 0.009, E * 2, R * 0.009);
  // 腰带上的细线
  ctx.fillStyle = 'rgba(243, 207, 114, 0.45)';
  ctx.fillRect(-E, -bandH * 0.22, E * 2, R * 0.0018);
  ctx.fillRect(-E, bandH * 0.22 - R * 0.0018, E * 2, R * 0.0018);

  // 中央按钮：外金环 → 深色凹槽 → 珠光内芯
  const br = E * 0.285;
  let btn = ctx.createRadialGradient(-br * 0.3, -br * 0.35, br * 0.05, 0, 0, br);
  btn.addColorStop(0, '#fff1c1');
  btn.addColorStop(0.3, '#f0c66a');
  btn.addColorStop(0.7, '#a97637');
  btn.addColorStop(1, '#553718');
  ctx.fillStyle = btn;
  ctx.beginPath();
  ctx.arc(0, 0, br, 0, TAU);
  ctx.fill();
  // 凹槽
  let slot = ctx.createRadialGradient(0, 0, br * 0.36, 0, 0, br * 0.72);
  slot.addColorStop(0, '#111323');
  slot.addColorStop(0.72, '#1d2040');
  slot.addColorStop(1, '#06070e');
  ctx.fillStyle = slot;
  ctx.beginPath();
  ctx.arc(0, 0, br * 0.7, 0, TAU);
  ctx.fill();
  // 内芯
  let core = ctx.createRadialGradient(-br * 0.12, -br * 0.15, br * 0.03, 0, 0, br * 0.42);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.4, '#e3e7f6');
  core.addColorStop(0.8, '#8d95ba');
  core.addColorStop(1, '#4a5078');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, br * 0.42, 0, TAU);
  ctx.fill();
  // 内芯上的月牙高光
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = br * 0.06;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, br * 0.3, -2.45, -1.2);
  ctx.stroke();
  ring(ctx, 0, 0, br * 0.86, R * 0.004, 'rgba(255, 232, 170, 0.55)');

  ctx.restore(); // end clip
  ctx.restore(); // end translate

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** 坐垫 / 底座顶面的圆形纹样：深蓝绒面 + 金环 + 星徽 */
export function makePedestalTexture(size = 512, accent = '#f3cf72') {
  const cv = canvas2d(size);
  const ctx = cv.getContext('2d');
  const c = size / 2;
  const R = c;
  let bg = ctx.createRadialGradient(c * 0.84, c * 0.78, 0, c, c, R);
  bg.addColorStop(0, '#2a2668');
  bg.addColorStop(0.42, '#17173e');
  bg.addColorStop(1, '#080a1a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  // 细腻织物纹理
  ctx.globalAlpha = 0.08;
  for (let i = 0; i < 140; i++) {
    ctx.strokeStyle = i % 2 ? '#b8c4ff' : '#f3cf72';
    ctx.lineWidth = 1;
    const a = (i / 140) * TAU;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * R * 0.1, c + Math.sin(a) * R * 0.1);
    ctx.lineTo(c + Math.cos(a) * R, c + Math.sin(a) * R);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ring(ctx, c, c, R * 0.95, R * 0.03, goldGradient(ctx, 0, 0, size, size));
  ring(ctx, c, c, R * 0.86, R * 0.012, 'rgba(243, 207, 114, 0.55)');
  ring(ctx, c, c, R * 0.62, R * 0.009, 'rgba(140, 172, 255, 0.36)');
  // 刻度
  for (let i = 0; i < 36; i++) {
    const a = i * TAU / 36;
    ctx.strokeStyle = i % 3 === 0 ? accent : 'rgba(243,207,114,0.4)';
    ctx.lineWidth = i % 3 === 0 ? R * 0.014 : R * 0.006;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * R * 0.74, c + Math.sin(a) * R * 0.74);
    ctx.lineTo(c + Math.cos(a) * R * 0.83, c + Math.sin(a) * R * 0.83);
    ctx.stroke();
  }
  // 六芒星徽
  ctx.save();
  ctx.translate(c, c);
  ctx.strokeStyle = 'rgba(243, 207, 114, 0.55)';
  ctx.lineWidth = R * 0.014;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + i * TAU / 6;
    const a2 = a + TAU / 3;
    ctx.moveTo(Math.cos(a) * R * 0.4, Math.sin(a) * R * 0.4);
    ctx.lineTo(Math.cos(a2) * R * 0.4, Math.sin(a2) * R * 0.4);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(243, 207, 114, 0.85)';
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.05, 0, TAU);
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** 地面圆形纹理：暗色镜面 + 金色同心环 + 星盘刻度。
 *  外圈（0.68R 以外）只留纯暗色：地面从那里开始向虚空淡出，环线都收在淡出范围之内。 */
export function makeFloorTexture(size = 1024) {
  const cv = canvas2d(size);
  const ctx = cv.getContext('2d');
  const c = size / 2, R = c;
  let bg = ctx.createRadialGradient(c, c, R * 0.05, c, c, R);
  bg.addColorStop(0, '#12122c');
  bg.addColorStop(0.32, '#0b0c20');
  bg.addColorStop(0.62, '#06070f');
  bg.addColorStop(1, '#020308');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  const gold = goldGradient(ctx, 0, 0, size, size, 0.85);
  ring(ctx, c, c, R * 0.68, R * 0.0035, gold);
  ring(ctx, c, c, R * 0.60, R * 0.002, 'rgba(120, 156, 255, 0.30)');
  ring(ctx, c, c, R * 0.44, R * 0.0025, 'rgba(243, 207, 114, 0.30)');
  ring(ctx, c, c, R * 0.28, R * 0.002, 'rgba(120, 156, 255, 0.26)');
  for (let i = 0; i < 72; i++) {
    const a = i * TAU / 72;
    const major = i % 6 === 0;
    ctx.strokeStyle = major ? 'rgba(243,207,114,0.55)' : 'rgba(243,207,114,0.22)';
    ctx.lineWidth = major ? R * 0.0035 : R * 0.0018;
    const r0 = major ? 0.612 : 0.636, r1 = 0.672;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * R * r0, c + Math.sin(a) * R * r0);
    ctx.lineTo(c + Math.cos(a) * R * r1, c + Math.sin(a) * R * r1);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** 通用径向光斑贴图（用于 sprite 光晕 / 阴影） */
export function makeRadialTexture(stops, size = 256) {
  const cv = canvas2d(size);
  const ctx = cv.getContext('2d');
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  for (const [p, col] of stops) g.addColorStop(p, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 四角星芒粒子贴图 */
export function makeStarTexture(size = 128) {
  const cv = canvas2d(size);
  const ctx = cv.getContext('2d');
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.14, 'rgba(255,240,200,0.95)');
  g.addColorStop(0.34, 'rgba(255,200,110,0.35)');
  g.addColorStop(1, 'rgba(255,170,60,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (const [w, h] of [[1, 0], [0, 1]]) {
    const lg = ctx.createLinearGradient(c - w * c, c - h * c, c + w * c, c + h * c);
    lg.addColorStop(0, 'rgba(255,255,255,0)');
    lg.addColorStop(0.5, 'rgba(255,255,255,0.95)');
    lg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = lg;
    ctx.lineWidth = size * 0.022;
    ctx.beginPath();
    ctx.moveTo(c - w * c * 0.96, c - h * c * 0.96);
    ctx.lineTo(c + w * c * 0.96, c + h * c * 0.96);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 细长光柱贴图（垂直方向渐隐的暖光） */
export function makeBeamTexture(w = 128, h = 512) {
  const cv = canvas2d(w, h);
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(255, 214, 158, 0.0)');
  g.addColorStop(0.25, 'rgba(255, 205, 140, 0.22)');
  g.addColorStop(0.8, 'rgba(255, 186, 116, 0.08)');
  g.addColorStop(1, 'rgba(255, 180, 100, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const hg = ctx.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0, 'rgba(0,0,0,0)');
  hg.addColorStop(0.35, 'rgba(0,0,0,0.1)');
  hg.addColorStop(0.5, 'rgba(0,0,0,1)');
  hg.addColorStop(0.65, 'rgba(0,0,0,0.1)');
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 桌面出牌区的底垫贴图：暗色玻璃 + 细网格 + 暖橙→电光蓝渐变描边 + 像素风 L 形四角角标。
 * 与图鉴网页的 HUD（纯黑条、细线、冷暖撞色、角标）同一套视觉语言。
 */
export function makeZonePadTexture(w = 512, h = 256) {
  const cv = canvas2d(w, h);
  const ctx = cv.getContext('2d');
  const pad = 12;
  const rad = 20;
  const rrect = (x, y, ww, hh, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + ww, y, x + ww, y + hh, r);
    ctx.arcTo(x + ww, y + hh, x, y + hh, r);
    ctx.arcTo(x, y + hh, x, y, r);
    ctx.arcTo(x, y, x + ww, y, r);
    ctx.closePath();
  };
  // 暗色玻璃底
  ctx.save();
  rrect(pad, pad, w - pad * 2, h - pad * 2, rad);
  ctx.clip();
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.42, 8, w * 0.5, h * 0.5, w * 0.62);
  bg.addColorStop(0, 'rgba(14, 17, 34, 0.9)');
  bg.addColorStop(0.58, 'rgba(6, 8, 18, 0.84)');
  bg.addColorStop(1, 'rgba(3, 4, 10, 0.5)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // 细网格
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 32) {
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke();
  }
  for (let y = 0; y <= h; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke();
  }
  // 中间一条很淡的冷暖扫光，给玻璃面一点层次
  const sweep = ctx.createLinearGradient(0, 0, w, h);
  sweep.addColorStop(0, 'rgba(255, 154, 60, 0.1)');
  sweep.addColorStop(0.45, 'rgba(255, 154, 60, 0)');
  sweep.addColorStop(1, 'rgba(62, 160, 255, 0.1)');
  ctx.fillStyle = sweep;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  // 细描边：暖橙 → 电光蓝
  const edge = ctx.createLinearGradient(0, 0, w, h);
  edge.addColorStop(0, 'rgba(255, 170, 90, 0.9)');
  edge.addColorStop(0.5, 'rgba(255, 214, 150, 0.36)');
  edge.addColorStop(1, 'rgba(74, 168, 255, 0.75)');
  ctx.save();
  rrect(pad, pad, w - pad * 2, h - pad * 2, rad);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 3;
  ctx.shadowColor = 'rgba(255, 160, 70, 0.75)';
  ctx.shadowBlur = 16;
  ctx.stroke();
  ctx.restore();
  // 四角 L 形角标（像素风）
  const L = 28;
  const T = 4;
  const o = pad - 2;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 220, 160, 0.96)';
  ctx.shadowColor = 'rgba(255, 170, 80, 0.95)';
  ctx.shadowBlur = 10;
  const rect = (x, y, ww, hh) => ctx.fillRect(x, y, ww, hh);
  rect(o, o, L, T); rect(o, o, T, L);
  rect(w - o - L, o, L, T); rect(w - o - T, o, T, L);
  rect(o, h - o - T, L, T); rect(o, h - o - L, T, L);
  rect(w - o - L, h - o - T, L, T); rect(w - o - T, h - o - L, T, L);
  ctx.restore();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
