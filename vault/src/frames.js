// 卡框 / 卡面文字 / 属性图标 / 卡包封面 的 Canvas 绘制
import * as THREE from 'three';
import { RARITY, typeInfo, defaultRank } from './data.js';
import { mixHex } from './util.js?v=43';

export const FRAME_W = 800;
export const FRAME_H = 1120;
export const TEXT_W = globalThis.__PK_MOBILE_LANDSCAPE ? 800 : 720;
export const TEXT_H = TEXT_W * 7 / 5;
const W = FRAME_W;
const H = FRAME_H;

const SANS = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", "Source Han Sans SC", sans-serif';
const LATIN = '"Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
const MONO = '"JetBrains Mono", "SF Mono", "Cascadia Mono", Consolas, "Noto Sans Mono CJK SC", "Microsoft YaHei", monospace';

const SILVER = [[0, '#ffffff'], [0.22, '#aab3c2'], [0.48, '#f3f5f9'], [0.74, '#8b95a7'], [1, '#e4e8ef']];
const GOLD = [[0, '#fff4c8'], [0.2, '#d9a640'], [0.46, '#ffe28e'], [0.74, '#a6701a'], [1, '#f4d06f']];
// 闪光大王/小王专属：纯净银白色金属拉丝边框（亮白银高光 + 金属冷灰暗部反差 + 细微冷银虹彩光泽）
const PRISM_PEARL = [
  [0.00, '#f4f7fc'],
  [0.14, '#cfd8e6'],
  [0.27, '#586278'],
  [0.42, '#eef2f9'],
  [0.56, '#b8c4d8'],
  [0.69, '#4c566c'],
  [0.83, '#e4ebf5'],
  [0.93, '#f7faff'],
  [1.00, '#6a758c'],
];
// 内镶炫彩亮银边线（银白基底中透出细腻全光谱虹彩折射）
const PRISM_EDGE = [
  [0.00, '#eaf4ff'],
  [0.20, '#72e2ff'],
  [0.42, '#c8d6ea'],
  [0.62, '#f09cff'],
  [0.82, '#82f2d4'],
  [1.00, '#e8f2ff'],
];

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function grad(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

function star4(ctx, cx, cy, ro, ri) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const r = i % 2 === 0 ? ro : ri;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function starN(ctx, cx, cy, n, ro, ri, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = rot + (i * Math.PI) / n;
    const r = i % 2 === 0 ? ro : ri;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function diamond(ctx, cx, cy, s) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - s);
  ctx.lineTo(cx + s * 0.74, cy);
  ctx.lineTo(cx, cy + s);
  ctx.lineTo(cx - s * 0.74, cy);
  ctx.closePath();
}

// 同时往颜色画布和材质遮罩画布绘制。遮罩：R = 烫金，G = 全息，B = 位于角色之上
function painter(c, m) {
  m.globalCompositeOperation = 'lighter';
  const paint = (ctx, pathFn, fill, stroke, lw, mask, rule) => {
    ctx.save();
    pathFn(ctx);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(rule);
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
    ctx.restore();
  };
  const P = (pathFn, { fill, stroke, lw = 1, mask = [0, 0, 0], strokeMask, rule } = {}) => {
    paint(c, pathFn, fill, stroke, lw, rule);
    const col = (mk) => `rgb(${Math.round(mk[0] * 255)},${Math.round(mk[1] * 255)},${Math.round(mk[2] * 255)})`;
    if (fill && (mask[0] || mask[1] || mask[2])) paint(m, pathFn, col(mask), null, 0, rule);
    const sm = strokeMask || mask;
    if (stroke && (sm[0] || sm[1] || sm[2])) paint(m, pathFn, null, col(sm), lw, rule);
  };
  const punch = (pathFn) => {
    for (const ctx of [c, m]) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      pathFn(ctx);
      ctx.fill();
      ctx.restore();
    }
  };
  return { P, punch };
}

function emblem(c, m, cx, cy, r, tone, holo = 0.3) {
  const { P } = painter(c, m);
  const metal = tone === 'gold' ? grad(c, cx - r, cy - r, cx + r, cy + r, GOLD) : grad(c, cx - r, cy - r, cx + r, cy + r, SILVER);
  P((x) => { x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); }, { fill: metal, mask: [1, holo, 1] });
  P((x) => { x.beginPath(); x.arc(cx, cy, r * 0.74, 0, Math.PI * 2); }, {
    fill: tone === 'gold' ? '#14121b' : '#f3f5f9',
    stroke: tone === 'gold' ? 'rgba(255,226,142,0.55)' : 'rgba(110,120,140,0.6)',
    lw: 1.5,
    mask: [0, 0, 1],
  });
  P((x) => star4(x, cx, cy, r * 0.52, r * 0.15), { fill: metal, mask: [1, holo, 1] });
}

function cornerOrnament(P, x, y, sx, sy, size, metal, mask, shiny = false) {
  // 直角处的三角 + 小星芒/菱形（无生硬深色描边，保持与 UR 一致的纯净金属浮雕感）
  P((ctx) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + sx * size, y);
    ctx.lineTo(x, y + sy * size);
    ctx.closePath();
  }, { fill: metal, mask });
  P((ctx) => {
    ctx.beginPath();
    ctx.moveTo(x + sx * size * 0.22, y + sy * size * 0.22);
    ctx.lineTo(x + sx * size * 0.86, y + sy * size * 0.22);
    ctx.lineTo(x + sx * size * 0.22, y + sy * size * 0.86);
    ctx.closePath();
  }, { fill: 'rgba(8,10,18,0.55)', mask: [0, 0, 0] });
  const dx = x + sx * size * 1.18;
  const dy = y + sy * size * 1.18;
  P((ctx) => (shiny ? star4(ctx, dx, dy, size * 0.16, size * 0.06) : diamond(ctx, dx, dy, size * 0.13)), {
    fill: metal,
    mask,
  });
}

function frameN(c, m) {
  const { P, punch } = painter(c, m);
  P((x) => rr(x, 0, 0, W, H, 0), {
    fill: grad(c, 0, 0, W, H, [[0, '#f8fafd'], [0.55, '#e9edf5'], [1, '#d5dbe7']]),
    mask: [0, 0.22, 1],
  });
  P((x) => rr(x, 7, 7, W - 14, H - 14, 30), { stroke: grad(c, 0, 0, W, H, SILVER), lw: 14, mask: [1, 0.35, 1] });
  P((x) => rr(x, 17, 17, W - 34, H - 34, 22), { stroke: 'rgba(96,106,128,0.5)', lw: 1.5, mask: [0, 0, 1] });
  punch((x) => rr(x, 60, 140, 680, 510, 14));
  P((x) => rr(x, 60, 140, 680, 510, 14), { stroke: grad(c, 60, 140, 740, 650, SILVER), lw: 7, mask: [1, 0.3, 1] });
  P((x) => rr(x, 65.5, 145.5, 669, 499, 9), { stroke: 'rgba(40,48,70,0.55)', lw: 1.5, mask: [0, 0, 1] });
  P((x) => rr(x, 60, 676, 680, 284, 12), {
    fill: 'rgba(255,255,255,0.52)',
    stroke: 'rgba(120,130,152,0.38)',
    lw: 1.5,
    mask: [0, 0.18, 1],
  });
}

function frameR(c, m) {
  const { P, punch } = painter(c, m);
  P((x) => rr(x, 0, 0, W, H, 0), {
    fill: grad(c, 0, 0, W, H, [[0, '#f4f7fb'], [0.35, '#c6cfdd'], [0.6, '#eef1f6'], [1, '#a7b1c2']]),
    mask: [0.35, 0.85, 1],
  });
  P((x) => rr(x, 8, 8, W - 16, H - 16, 29), { stroke: grad(c, 0, 0, W, H, SILVER), lw: 16, mask: [1, 0.5, 1] });
  P((x) => rr(x, 19, 19, W - 38, H - 38, 20), { stroke: 'rgba(60,70,92,0.7)', lw: 2, mask: [0, 0, 1] });
  punch((x) => rr(x, 52, 130, 696, 650, 12));
  P((x) => rr(x, 52, 130, 696, 650, 12), { stroke: grad(c, 52, 130, 748, 780, SILVER), lw: 8, mask: [1, 0.5, 1] });
  P((x) => rr(x, 58, 136, 684, 638, 8), { stroke: 'rgba(30,38,60,0.6)', lw: 2, mask: [0, 0, 1] });
  const metal = grad(c, 52, 130, 748, 780, SILVER);
  for (const [x, y, sx, sy] of [[52, 130, 1, 1], [748, 130, -1, 1], [52, 780, 1, -1], [748, 780, -1, -1]]) {
    cornerOrnament(P, x, y, sx, sy, 46, metal, [1, 0.3, 1]);
  }
}

function fullArtBase(c, m, ultra, shiny = false) {
  const { P, punch } = painter(c, m);
  const metal = shiny ? grad(c, 0, 0, W, H, PRISM_PEARL) : grad(c, 0, 0, W, H, GOLD);
  const inset = ultra ? 24 : 18;
  const radius = ultra ? 22 : 26;
  // 外缘：普通 UR 为鎏金，闪光 UR 为高亮度珍珠母贝七彩炫彩外框
  P((x) => rr(x, 0, 0, W, H, 0), { fill: metal, mask: [1, ultra ? 1 : 0.25, 1] });
  punch((x) => rr(x, inset, inset, W - inset * 2, H - inset * 2, radius));
  if (shiny) {
    // 闪光银白外框内沿极细亮银虹彩过渡线（不加生硬黑描边）
    P((x) => rr(x, inset - 3, inset - 3, W - (inset - 3) * 2, H - (inset - 3) * 2, radius + 2), {
      stroke: grad(c, 0, 0, W, H, PRISM_EDGE), lw: 3.5, mask: [1, 1, 1],
    });
  }
  // 内侧线与角饰（位于角色之下，角色可以压住它们；纯净金属线与星芒钉，不加深色描边）
  const below = [1, shiny ? 1 : (ultra ? 0.4 : 0), 0];
  const l1 = ultra ? 38 : 34;
  P((x) => rr(x, l1, l1, W - l1 * 2, H - l1 * 2, 14), { stroke: metal, lw: 3, mask: below });
  if (ultra) {
    P((x) => rr(x, 47, 47, W - 94, H - 94, 9), {
      stroke: shiny ? 'rgba(232,240,255,0.72)' : 'rgba(255,226,142,0.7)',
      lw: 1.5,
      mask: below,
    });
    // 沿边框的菱形/星芒钉（纯净金属填充，无描边）
    for (let i = 0; i < 9; i++) {
      const t = 80 + i * 80;
      for (const [x, y] of [[t, l1], [t, H - l1], [l1, t], [W - l1, t]]) {
        P((ctx) => (shiny ? star4(ctx, x, y, 9.5, 3.4) : diamond(ctx, x, y, 7)), {
          fill: metal,
          mask: below,
        });
      }
    }
  }
  const orn = ultra ? 76 : 58;
  const o = l1 + 1;
  for (const [x, y, sx, sy] of [[o, o, 1, 1], [W - o, o, -1, 1], [o, H - o, 1, -1], [W - o, H - o, -1, -1]]) {
    cornerOrnament(P, x, y, sx, sy, orn, metal, below, shiny);
  }
}

export function buildFrameBase(rarity) {
  const color = makeCanvas(W, H);
  const mask = makeCanvas(W, H);
  const c = color.getContext('2d');
  const m = mask.getContext('2d');
  if (rarity === 0) frameN(c, m);
  else if (rarity === 1) frameR(c, m);
  else if (rarity === 4) fullArtBase(c, m, true, true);
  else fullArtBase(c, m, rarity === 3, false);
  return { color, mask };
}

export function makeFrameTextures(base, maxAniso = 4) {
  const mk = (canvas, srgb) => {
    if (globalThis.__PK_MOBILE_LANDSCAPE) {
      const small = makeCanvas(640, 896);
      small.getContext('2d').drawImage(canvas, 0, 0, 640, 896);
      canvas.width = canvas.height = 1;
      canvas = small;
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = maxAniso;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  return { color: mk(base.color, true), mask: mk(base.mask, false) };
}

// ---------- 卡背：宝可梦 Logo + 纹样 ----------
function wordmark(c, m, cx, cy, size) {
  const text = 'Pokémon';
  const font = `900 ${size}px "Arial Black", "Segoe UI Black", "Impact", "Arial", sans-serif`;
  const draw = (ctx, isMask) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.transform(1, 0, -0.14, 1, 0, 0);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    if (isMask) {
      ctx.fillStyle = 'rgb(150,0,0)';
      ctx.fillText(text, 0, 0);
    } else {
      ctx.strokeStyle = '#071a5e';
      ctx.lineWidth = size * 0.27;
      ctx.strokeText(text, 0, 0);
      ctx.strokeStyle = '#2f63dc';
      ctx.lineWidth = size * 0.155;
      ctx.strokeText(text, 0, 0);
      const g = ctx.createLinearGradient(0, -size * 0.5, 0, size * 0.5);
      g.addColorStop(0, '#fff8a8');
      g.addColorStop(0.48, '#ffd21e');
      g.addColorStop(1, '#f0a200');
      ctx.fillStyle = g;
      ctx.fillText(text, 0, 0);
    }
    ctx.restore();
  };
  draw(c, false);
  if (m) draw(m, true);
}

// 页面用：把同一个字标画到独立画布上（顶栏与加载界面的 Logo）
export function makeLogoCanvas(w = 560, h = 160) {
  const cv = makeCanvas(w, h);
  wordmark(cv.getContext('2d'), null, w / 2, h / 2, h * 0.54);
  return cv;
}

export function buildCardBack() {
  const color = makeCanvas(W, H);
  const mask = makeCanvas(W, H);
  const c = color.getContext('2d');
  const m = mask.getContext('2d');
  const { P } = painter(c, m);

  // 底色：深蓝径向渐变
  const bg = c.createRadialGradient(400, 480, 40, 400, 540, 780);
  bg.addColorStop(0, '#1b2a6e');
  bg.addColorStop(0.42, '#0d1542');
  bg.addColorStop(1, '#04050d');
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  // 细菱格
  c.save();
  c.strokeStyle = 'rgba(140,170,255,0.075)';
  c.lineWidth = 1;
  for (let i = -H; i < W + H; i += 26) {
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i + H, H);
    c.stroke();
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i - H, H);
    c.stroke();
  }
  c.restore();

  // 中央放射光芒
  const cx = 400;
  const cy = 470;
  c.save();
  c.beginPath();
  c.arc(cx, cy, 330, 0, Math.PI * 2);
  c.clip();
  for (let i = 0; i < 36; i++) {
    const a0 = (i / 36) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2) / 72;
    c.beginPath();
    c.moveTo(cx, cy);
    c.arc(cx, cy, 340, a0, a1);
    c.closePath();
    c.fillStyle = 'rgba(190,210,255,0.05)';
    c.fill();
  }
  c.restore();

  // 外框
  const goldDiag = grad(c, 0, 0, W, H, GOLD);
  P((x) => rr(x, 16, 16, W - 32, H - 32, 28), { stroke: goldDiag, lw: 9, mask: [1, 0.2, 0] });
  P((x) => rr(x, 33, 33, W - 66, H - 66, 18), { stroke: goldDiag, lw: 2, mask: [1, 0.1, 0] });
  for (const [x, y] of [[62, 62], [W - 62, 62], [62, H - 62], [W - 62, H - 62]]) {
    P((ctx) => diamond(ctx, x, y, 12), { fill: grad(c, x - 12, y - 12, x + 12, y + 12, GOLD), mask: [1, 0.2, 0] });
  }

  // 中央徽记：金色光环 + 精灵球
  P((x) => { x.beginPath(); x.arc(cx, cy, 208, 0, Math.PI * 2); }, {
    stroke: grad(c, cx - 208, cy - 208, cx + 208, cy + 208, GOLD),
    lw: 12,
    mask: [1, 0.45, 0],
  });
  P((x) => { x.beginPath(); x.arc(cx, cy, 188, 0, Math.PI * 2); }, { stroke: 'rgba(255,226,142,0.6)', lw: 2, mask: [1, 0.3, 0] });

  const R = 152;
  c.save();
  c.beginPath();
  c.arc(cx, cy, R, 0, Math.PI * 2);
  c.clip();
  const top = c.createLinearGradient(0, cy - R, 0, cy);
  top.addColorStop(0, '#ff6a5a');
  top.addColorStop(1, '#c2201a');
  c.fillStyle = top;
  c.fillRect(cx - R, cy - R, R * 2, R);
  const bot = c.createLinearGradient(0, cy, 0, cy + R);
  bot.addColorStop(0, '#ffffff');
  bot.addColorStop(1, '#c9d2e2');
  c.fillStyle = bot;
  c.fillRect(cx - R, cy, R * 2, R);
  const hl = c.createRadialGradient(cx - 60, cy - 80, 4, cx - 60, cy - 80, 90);
  hl.addColorStop(0, 'rgba(255,255,255,0.55)');
  hl.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = hl;
  c.fillRect(cx - R, cy - R, R * 2, R);
  c.restore();
  // 中缝与按钮
  c.fillStyle = '#0b0c12';
  c.fillRect(cx - R, cy - 13, R * 2, 26);
  c.beginPath();
  c.arc(cx, cy, 46, 0, Math.PI * 2);
  c.fillStyle = '#0b0c12';
  c.fill();
  c.beginPath();
  c.arc(cx, cy, 33, 0, Math.PI * 2);
  c.fillStyle = '#f4f6fa';
  c.fill();
  c.beginPath();
  c.arc(cx, cy, 20, 0, Math.PI * 2);
  c.strokeStyle = 'rgba(120,130,152,0.55)';
  c.lineWidth = 3;
  c.stroke();
  P((x) => { x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); }, { stroke: '#0b0c12', lw: 7 });

  // 字标
  wordmark(c, m, 400, 832, 126);

  // 星芒
  for (const [x, y, s] of [[150, 190, 16], [660, 230, 13], [130, 700, 12], [672, 640, 15], [400, 118, 12], [230, 950, 10], [590, 962, 11]]) {
    P((ctx) => star4(ctx, x, y, s, s * 0.28), { fill: grad(c, x - s, y - s, x + s, y + s, GOLD), mask: [1, 0.4, 0] });
  }

  return { color, mask };
}

// ---------- 属性图标 ----------
export function drawTypeIcon(ctx, en, cx, cy, r) {
  const info = typeInfo(en);
  ctx.save();
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
  g.addColorStop(0, mixHex(info.color, '#ffffff', 0.38));
  g.addColorStop(1, mixHex(info.color, '#000000', 0.2));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.1);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.translate(cx, cy);
  ctx.scale(r, r);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.13;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const disc = mixHex(info.color, '#000000', 0.25);
  const fill = () => ctx.fill();
  const path = (d) => { ctx.beginPath(); new Path2D(d); ctx.fill(new Path2D(d)); };
  switch (en) {
    case 'Grass':
      path('M-0.46 0.38 Q-0.56 -0.5 0.52 -0.52 Q0.56 0.5 -0.46 0.38 Z');
      ctx.strokeStyle = disc;
      ctx.lineWidth = 0.09;
      ctx.beginPath();
      ctx.moveTo(-0.46, 0.38);
      ctx.quadraticCurveTo(-0.1, 0.0, 0.26, -0.28);
      ctx.stroke();
      break;
    case 'Fire':
      path('M0 -0.64 C0.36 -0.2 0.56 0.1 0.4 0.42 C0.26 0.68 -0.26 0.68 -0.4 0.42 C-0.52 0.14 -0.2 0.0 -0.12 -0.26 C-0.02 -0.1 0.06 -0.36 0 -0.64 Z');
      break;
    case 'Water':
      path('M0 -0.64 C0.26 -0.2 0.45 0.05 0.45 0.24 C0.45 0.5 0.25 0.64 0 0.64 C-0.25 0.64 -0.45 0.5 -0.45 0.24 C-0.45 0.05 -0.26 -0.2 0 -0.64 Z');
      break;
    case 'Electric':
      ctx.beginPath();
      for (const [x, y] of [[0.16, -0.68], [-0.38, 0.06], [-0.05, 0.06], [-0.2, 0.68], [0.4, -0.14], [0.06, -0.14], [0.32, -0.68]]) {
        if (x === 0.16) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      fill();
      break;
    case 'Psychic':
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.56, 0.33, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 0.17, 0, Math.PI * 2);
      fill();
      break;
    case 'Fighting':
      ctx.beginPath();
      ctx.roundRect(-0.4, -0.32, 0.8, 0.66, 0.17);
      fill();
      ctx.strokeStyle = disc;
      ctx.lineWidth = 0.09;
      for (const x of [-0.13, 0.13]) {
        ctx.beginPath();
        ctx.moveTo(x, -0.3);
        ctx.lineTo(x, -0.02);
        ctx.stroke();
      }
      break;
    case 'Dark':
      ctx.beginPath();
      ctx.arc(0, 0, 0.54, 0.2 * Math.PI, 1.72 * Math.PI);
      ctx.arc(0.3, -0.08, 0.46, 1.52 * Math.PI, 0.5 * Math.PI, true);
      ctx.closePath();
      fill();
      break;
    case 'Steel':
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + Math.PI / 6;
        const x = Math.cos(a) * 0.56;
        const y = Math.sin(a) * 0.56;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      fill();
      ctx.fillStyle = disc;
      ctx.beginPath();
      ctx.arc(0, 0, 0.21, 0, Math.PI * 2);
      fill();
      break;
    case 'Dragon':
      path('M-0.52 0.46 Q-0.24 -0.1 0.12 -0.62 Q0.14 0.0 0.52 0.46 Q0.0 0.2 -0.52 0.46 Z');
      break;
    case 'Fairy':
      path('M0 -0.64 Q0.1 -0.1 0.64 0 Q0.1 0.1 0 0.64 Q-0.1 0.1 -0.64 0 Q-0.1 -0.1 0 -0.64 Z');
      break;
    case 'Ice':
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        const c = Math.cos(a) * 0.56;
        const s = Math.sin(a) * 0.56;
        ctx.beginPath();
        ctx.moveTo(-c, -s);
        ctx.lineTo(c, s);
        ctx.stroke();
      }
      break;
    case 'Ghost':
      ctx.beginPath();
      ctx.moveTo(-0.42, 0.52);
      ctx.lineTo(-0.42, -0.02);
      ctx.arc(0, -0.02, 0.42, Math.PI, Math.PI * 2);
      ctx.lineTo(0.42, 0.52);
      ctx.lineTo(0.21, 0.34);
      ctx.lineTo(0, 0.52);
      ctx.lineTo(-0.21, 0.34);
      ctx.closePath();
      fill();
      ctx.fillStyle = disc;
      for (const x of [-0.15, 0.15]) {
        ctx.beginPath();
        ctx.arc(x, -0.06, 0.08, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'Bug':
      ctx.beginPath();
      ctx.ellipse(0, 0.12, 0.27, 0.36, 0, 0, Math.PI * 2);
      fill();
      ctx.beginPath();
      ctx.arc(0, -0.34, 0.16, 0, Math.PI * 2);
      fill();
      ctx.strokeStyle = disc;
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.moveTo(0, -0.16);
      ctx.lineTo(0, 0.46);
      ctx.stroke();
      break;
    case 'Rock':
      ctx.beginPath();
      for (const [x, y] of [[-0.52, 0.36], [-0.36, -0.2], [0.06, -0.52], [0.52, -0.1], [0.42, 0.42]]) {
        if (x === -0.52) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      fill();
      break;
    case 'Ground':
      ctx.beginPath();
      ctx.moveTo(-0.58, 0.42);
      ctx.lineTo(-0.08, -0.46);
      ctx.lineTo(0.16, 0.02);
      ctx.lineTo(0.32, -0.2);
      ctx.lineTo(0.6, 0.42);
      ctx.closePath();
      fill();
      break;
    case 'Flying':
      path('M-0.58 0.34 Q-0.1 0.56 0.58 -0.48 Q0.08 -0.2 -0.58 0.34 Z');
      break;
    case 'Poison':
      for (const [x, y, rr2] of [[0, -0.2, 0.27], [0.04, 0.32, 0.18], [-0.32, 0.26, 0.09]]) {
        ctx.beginPath();
        ctx.arc(x, y, rr2, 0, Math.PI * 2);
        fill();
      }
      break;
    case 'Colorless':
      starN(ctx, 0, 0, 6, 0.56, 0.27);
      fill();
      break;
    default:
      starN(ctx, 0, 0, 8, 0.58, 0.26);
      fill();
  }
  ctx.restore();
}

const isCJK = (ch) => /[\u2E80-\u9FFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch);

function wrapText(ctx, text, maxWidth) {
  const tokens = [];
  let buf = '';
  for (const ch of text) {
    if (isCJK(ch) || ch === ' ') {
      if (buf) {
        tokens.push(buf);
        buf = '';
      }
      tokens.push(ch);
    } else buf += ch;
  }
  if (buf) tokens.push(buf);
  const lines = [];
  let line = '';
  for (const tk of tokens) {
    const test = line + tk;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line.trimEnd());
      line = tk.trimStart();
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function rarityMark(ctx, rarity, cx, cy, s) {
  const col = RARITY[rarity].color;
  ctx.save();
  ctx.lineJoin = 'round';
  if (rarity === 0) {
    diamond(ctx, cx, cy, s);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = col;
    ctx.stroke();
  } else if (rarity === 1) {
    for (const dx of [-s * 0.62, s * 0.62]) {
      diamond(ctx, cx + dx, cy, s * 0.8);
      ctx.fillStyle = col;
      ctx.fill();
    }
  } else if (rarity === 2) {
    starN(ctx, cx, cy, 5, s * 1.25, s * 0.55);
    ctx.fillStyle = '#f6c955';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#7a5310';
    ctx.stroke();
  } else {
    ctx.shadowColor = 'rgba(255,140,220,0.9)';
    ctx.shadowBlur = 10;
    starN(ctx, cx, cy, 5, s * 1.35, s * 0.6);
    const g = ctx.createLinearGradient(cx - s, cy - s, cx + s, cy + s);
    g.addColorStop(0, '#ffe9a0');
    g.addColorStop(0.5, '#ff9be0');
    g.addColorStop(1, '#9fd4ff');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff6d8';
    ctx.stroke();
  }
  ctx.restore();
}

function emblemOn(ctx, cx, cy, r, tone) {
  const metal = tone === 'shiny'
    ? grad(ctx, cx - r, cy - r, cx + r, cy + r, PRISM_PEARL)
    : (tone === 'gold' ? grad(ctx, cx - r, cy - r, cx + r, cy + r, GOLD) : grad(ctx, cx - r, cy - r, cx + r, cy + r, SILVER));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = metal;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
  ctx.fillStyle = tone === 'shiny' ? '#1b2136' : (tone === 'gold' ? '#14121b' : '#f3f5f9');
  ctx.fill();
  ctx.strokeStyle = tone === 'shiny' ? 'rgba(180,224,255,0.78)' : (tone === 'gold' ? 'rgba(255,226,142,0.55)' : 'rgba(110,120,140,0.6)');
  ctx.lineWidth = 1.6;
  ctx.stroke();
  star4(ctx, cx, cy, r * 0.54, r * 0.16);
  ctx.fillStyle = tone === 'shiny' ? grad(ctx, cx - r, cy - r, cx + r, cy + r, PRISM_EDGE) : metal;
  ctx.fill();
}

// 小王「月」、大王「日」：手绘的等粗圆头笔画（篆刻味），按 100×100 字框写，不依赖系统字体
const RANK_GLYPHS = {
  // 外框上下两道横微拱、中横反向微拱：方中带圆，印文感
  '日': [
    'M 22 15 Q 50 11 78 15 L 78 85 Q 50 89 22 85 Z',
    'M 22 50 Q 50 46 78 50',
  ],
  // 左撇上半段竖直、下半段向左撇出；右侧横折钩收在左下的钩上
  '月': [
    'M 32 13 Q 32 62 18 90',
    'M 32 13 L 74 13 L 74 78 Q 74 90 60 88',
    'M 34 35 L 74 35',
    'M 32 57 L 74 57',
  ],
};

// 小王 / 大王编号图标：小王（月）用星徽，大王（日）用太阳徽，透明底
const RANK_ICON_SRC = { '月': '/assets/rank/joker-small.png', '日': '/assets/rank/joker-big.png' };
const rankIcons = {};

// 启动时先把图标读进来；读不到的编号退回手绘笔画
export async function loadRankIcons() {
  await Promise.all(Object.entries(RANK_ICON_SRC).map(([rank, url]) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { rankIcons[rank] = img; resolve(); };
    img.onerror = () => { resolve(); };
    img.src = url;
  })));
}

// 大小王徽记在卡面上的位置（设计坐标 800×1120）：比普通编号大得多，
// 允许压住卡牌边框和名称牌左端 —— 它们是卡上唯一的「徽记」。
// 中心 y 落在名称牌的中线上（UR 名称牌 y 44..122，中线 83），同时尽量往左上角靠。
// 名称牌中线离卡面上沿只有 83，所以徽记（含外面那圈包边）直径最多 166 ——
// 再大就会被卡面上沿切掉一截；这里取 156，包边离上沿 / 左沿各留 2 像素。
export const JOKER_BOX = [5, 5, 156, 156];

// 细颗粒纹理（固定种子，同一张卡每次都一样）
let grainTile = null;
function grain(g) {
  if (!grainTile) {
    const n = 96;
    grainTile = makeCanvas(n, n);
    const ng = grainTile.getContext('2d');
    const id = ng.createImageData(n, n);
    let s = 20261217;
    for (let i = 0; i < id.data.length; i += 4) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const v = 128 + ((s >>> 24) - 128) * 0.6;
      id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
      id.data[i + 3] = 255;
    }
    ng.putImageData(id, 0, 0);
  }
  return g.createPattern(grainTile, 'repeat');
}

function tint(cv, color) {
  const g = cv.getContext('2d');
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, cv.width, cv.height);
  return cv;
}

// 大小王徽记（按最终像素尺寸生成并缓存）：金属压边 + 金属压纹 + 颗粒纹理 + 浮雕边 + 一层柔光。
// 另外返回一张纯白剪影，遮罩画布用它告诉着色器「这一块是大小王徽记」。
const jokerSprites = {};
function jokerSprite(rank, px) {
  const key = `${rank}:${px}`;
  if (jokerSprites[key]) return jokerSprites[key];
  const img = rankIcons[rank];
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const k = px / Math.max(iw, ih);
  const dw = Math.max(1, Math.round(iw * k));
  const dh = Math.max(1, Math.round(ih * k));
  // 描边只留细细一圈：粗白边像贴纸，薄金属边才像徽章的包边
  const pad = Math.max(2, Math.round(px * 0.022));
  const W = dw + pad * 2;
  const H = dh + pad * 2;

  // 二值剪影：边缘的半透明像素先压成实心，描边才不会是毛的
  const sil = makeCanvas(dw, dh);
  const sg = sil.getContext('2d', globalThis.__PK_MOBILE_LANDSCAPE ? { willReadFrequently: true } : undefined);
  sg.drawImage(img, 0, 0, dw, dh);
  const id = sg.getImageData(0, 0, dw, dh);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 255;
    d[i + 1] = 255;
    d[i + 2] = 255;
    d[i + 3] = d[i + 3] > 96 ? 255 : 0;
  }
  sg.putImageData(id, 0, 0);

  // 白描边：剪影按圆周偏移叠出加粗轮廓（这张纯白的留给遮罩用）
  const rim = makeCanvas(W, H);
  const rg = rim.getContext('2d');
  for (const r of [pad, pad * 0.55]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      rg.drawImage(sil, pad + Math.cos(a) * r, pad + Math.sin(a) * r);
    }
  }

  // 颜色层里的描边换成金属包边：上亮下暗的银白渐变
  const bezel = makeCanvas(W, H);
  const bg2 = bezel.getContext('2d');
  bg2.drawImage(rim, 0, 0);
  tint(bezel, grad(bg2, 0, 0, W * 0.35, H, [[0, '#ffffff'], [0.30, '#eef2f8'], [0.62, '#aeb7c8'], [1, '#7c869a']]));

  const cv = makeCanvas(W, H);
  const g = cv.getContext('2d');
  g.drawImage(bezel, 0, 0);
  g.drawImage(img, pad, pad, dw, dh);

  // 金属压纹：整块上亮下暗，只落在徽记上。幅度收着，别把图案本身的颜色冲淡
  g.globalCompositeOperation = 'source-atop';
  const mg = g.createLinearGradient(0, pad, 0, pad + dh);
  mg.addColorStop(0, 'rgba(255,255,255,0.24)');
  mg.addColorStop(0.34, 'rgba(255,255,255,0.05)');
  mg.addColorStop(0.60, 'rgba(0,0,0,0.08)');
  mg.addColorStop(1, 'rgba(0,0,0,0.32)');
  g.fillStyle = mg;
  g.fillRect(0, 0, W, H);

  // 纹理：细颗粒，先裁到徽记范围内再叠加
  const tex = makeCanvas(W, H);
  const tg = tex.getContext('2d');
  tg.fillStyle = grain(tg);
  tg.fillRect(0, 0, W, H);
  tg.globalCompositeOperation = 'destination-in';
  tg.drawImage(cv, 0, 0);
  g.globalCompositeOperation = 'overlay';
  g.globalAlpha = 0.42;
  g.drawImage(tex, 0, 0);
  g.globalAlpha = 1;

  // 浮雕：左上受光边 + 右下背光边
  const b = Math.max(1.5, px * 0.012);
  const edge = (dx, dy) => {
    const e = makeCanvas(W, H);
    const eg = e.getContext('2d');
    eg.drawImage(rim, 0, 0);
    eg.globalCompositeOperation = 'destination-out';
    eg.drawImage(rim, dx, dy);
    return e;
  };
  g.globalCompositeOperation = 'source-atop';
  g.globalAlpha = 0.46;
  g.drawImage(tint(edge(b, b), '#ffffff'), 0, 0);
  g.globalAlpha = 0.46;
  g.drawImage(tint(edge(-b, -b), '#05060c'), 0, 0);
  g.globalAlpha = 1;

  // 一层柔光：左上角的高光，卡面不动时也有一层亮膜的观感
  const hx = pad + dw * 0.30;
  const hy = pad + dh * 0.24;
  const hg = g.createRadialGradient(hx, hy, 0, hx, hy, Math.max(dw, dh) * 0.62);
  hg.addColorStop(0, 'rgba(255,255,255,0.20)');
  hg.addColorStop(0.45, 'rgba(255,255,255,0.05)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hg;
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';

  return (jokerSprites[key] = { cv, rim, pad, dw, dh });
}

// 浅色卡框上的编号用深色金属（银渐变压在浅底上看不见）
const RANK_INK = [[0, '#4d5873'], [0.42, '#141929'], [1, '#333d56']];

// 编号：不要黑色底牌，就一个很大的字压在左上角。
// 3–10 / J Q K A 2 用无衬线粗体 + 金属渐变 + 描边；小王 / 大王用徽记（读不到时退回手绘笔画）。
function drawRank(ctx, rank, box, rarity, maskCtx) {
  const [x, y, w, h] = box;
  const full = rarity >= 2;
  const cx = x + w / 2;
  const cy = y + h / 2;
  ctx.save();
  const icon = rankIcons[rank];
  if (icon) {
    // 大小王徽记：按文字层画布的实际像素生成，再按设计坐标贴回去。
    // 落点对齐到整数画布像素，精灵 1:1 贴上去，不重采样、不糊
    const s = TEXT_W / W;
    const snap = (v) => Math.round(v * s) / s;
    const [jx, jy, jw, jh] = JOKER_BOX;
    const sp = jokerSprite(rank, Math.round(Math.min(jw, jh) * s));
    const dw = snap(sp.cv.width / s);
    const dh = snap(sp.cv.height / s);
    const dx = snap(jx + (jw - dw) / 2);
    const dy = snap(jy + (jh - dh) / 2);
    // 先垫一圈贴边的暗晕，再加一层投影：徽记压在边框和名称牌上也要立得住
    ctx.save();
    ctx.shadowColor = 'rgba(8,6,14,0.88)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 0;
    ctx.drawImage(sp.cv, dx, dy, dw, dh);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 7;
    ctx.drawImage(sp.cv, dx, dy, dw, dh);
    ctx.restore();
    ctx.drawImage(sp.cv, dx, dy, dw, dh);
    if (maskCtx) maskCtx.drawImage(sp.rim, dx, dy, dw, dh);
  } else if (RANK_GLYPHS[rank]) {
    // 兜底：手绘笔画，放大到整个编号框
    const s = Math.min(w, h) - 12;
    ctx.translate(cx - s / 2, cy - s / 2);
    ctx.scale(s / 100, s / 100);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = full ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.lineWidth = 23;
    ctx.strokeStyle = full ? '#150f1c' : '#ffffff';
    for (const d of RANK_GLYPHS[rank]) ctx.stroke(new Path2D(d));
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 13;
    ctx.strokeStyle = grad(ctx, 0, 0, 100, 100, full ? GOLD : RANK_INK);
    for (const d of RANK_GLYPHS[rank]) ctx.stroke(new Path2D(d));
  } else {
    // 按字形实际占位放大到整个编号框：单字尽量大，「10」这种宽字按框宽收
    let size = Math.min(h * 1.5, 150);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `900 ${size}px ${LATIN}`;
    const measure = () => {
      const mm = ctx.measureText(rank);
      const l = Number.isFinite(mm.actualBoundingBoxLeft) ? mm.actualBoundingBoxLeft : 0;
      const r = Number.isFinite(mm.actualBoundingBoxRight) ? mm.actualBoundingBoxRight : mm.width;
      const a = Number.isFinite(mm.actualBoundingBoxAscent) ? mm.actualBoundingBoxAscent : size * 0.72;
      const d = Number.isFinite(mm.actualBoundingBoxDescent) ? mm.actualBoundingBoxDescent : 0;
      return { l, r, a, d };
    };
    let b = measure();
    const k = Math.min(1, (w - 10) / (b.l + b.r), (h - 8) / (b.a + b.d));
    if (k < 1) {
      size *= k;
      ctx.font = `900 ${size}px ${LATIN}`;
      b = measure();
    }
    const ox = cx - (b.r - b.l) / 2;
    const oy = cy + (b.a - b.d) / 2;
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    // 最外圈：浅色描边 + 投影，把字从立绘 / 卡框上托出来
    ctx.save();
    ctx.shadowColor = full ? 'rgba(0,0,0,0.72)' : 'rgba(0,0,0,0.30)';
    ctx.shadowBlur = full ? 16 : 8;
    ctx.shadowOffsetY = full ? 4 : 2;
    ctx.lineWidth = size * 0.2;
    ctx.strokeStyle = full ? 'rgba(255,246,214,0.94)' : '#ffffff';
    ctx.strokeText(rank, ox, oy);
    ctx.restore();
    if (full) {
      // 全幅卡：浅色外圈里再压一道深色描边，金色字才不会被立绘吃掉
      ctx.lineWidth = size * 0.11;
      ctx.strokeStyle = '#150f1c';
      ctx.strokeText(rank, ox, oy);
    }
    ctx.fillStyle = grad(ctx, ox, oy - b.a, ox, oy + b.d, full ? GOLD : RANK_INK);
    ctx.fillText(rank, ox, oy);
  }
  ctx.restore();
}

// 各稀有度的字幕条布局（设计坐标 800×1120）：
// 编号不占黑色底牌，直接压在左上角的编号框里；名称牌 / HP 牌 / 底栏位置都不动。
const PLATES = [
  { rank: [24, 24, 112, 104], name: [148, 40, 612, 78], bottom: [40, 984, 720, 96], emblem: [400, 1032, 30, 'silver'], hpX: 760 },
  { rank: [24, 20, 114, 102], name: [150, 36, 612, 82], bottom: [36, 972, 728, 108], emblem: [400, 1026, 32, 'silver'], hpX: 760 },
  { rank: [28, 30, 110, 106], name: [152, 44, 296, 78], hp: [556, 44, 200, 78], bottom: [40, 982, 720, 96], emblem: [400, 1030, 32, 'gold'], hpX: 756 },
  { rank: [28, 30, 110, 106], name: [152, 44, 296, 78], hp: [556, 44, 200, 78], bottom: [40, 982, 720, 96], emblem: [400, 1030, 32, 'gold'], hpX: 756 },
];

// 文字层自带的面板：普通卡为「直角纯黑字幕条 + 细金属线」；闪光大/小王改为「高亮珍珠白虹彩玻璃条 + 炫彩流光边框」，强烈区分！
function drawPlates(ctx, rarity, shiny = false) {
  const full = rarity >= 2;
  const ultra = rarity === 3;
  const isShiny = ultra && !!shiny;
  const line = isShiny
    ? grad(ctx, 0, 0, W, H, PRISM_EDGE)
    : (full ? grad(ctx, 0, 0, W, H, GOLD) : grad(ctx, 0, 0, W, H, SILVER));
  const P = PLATES[rarity] || PLATES[0];
  const bar = (x, y, w, h) => {
    if (isShiny) {
      // 稍深的烟熏银靛半透明金属文字框 + 炫彩亮银双描边（沉稳高级、与普通纯黑金边 UR 形成冷峻炫彩银对比）
      const bg = grad(ctx, x, y, x + w, y + h, [
        [0, 'rgba(30,36,58,0.82)'],
        [0.45, 'rgba(44,44,72,0.78)'],
        [0.80, 'rgba(34,42,66,0.80)'],
        [1, 'rgba(26,32,54,0.84)'],
      ]);
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = line;
      ctx.lineWidth = 2.2;
      ctx.strokeRect(x + 1.1, y + 1.1, w - 2.2, h - 2.2);
      ctx.strokeStyle = 'rgba(220,236,255,0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
      ctx.fillStyle = line;
      ctx.fillRect(x, y, 14, 3);
      ctx.fillRect(x, y, 3, 14);
      ctx.fillRect(x + w - 14, y + h - 3, 14, 3);
      ctx.fillRect(x + w - 3, y + h - 14, 3, 14);
    } else {
      ctx.fillStyle = 'rgba(5,6,11,0.90)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = line;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
      ctx.fillStyle = line;
      ctx.fillRect(x, y, 12, 2.5);
      ctx.fillRect(x, y, 2.5, 12);
      ctx.fillRect(x + w - 12, y + h - 2.5, 12, 2.5);
      ctx.fillRect(x + w - 2.5, y + h - 12, 2.5, 12);
    }
  };
  if (full) {
    const inset = ultra ? 24 : 18;
    const radius = ultra ? 22 : 26;
    const panelTop = ultra ? 600 : 620;
    ctx.save();
    rr(ctx, inset, inset, W - inset * 2, H - inset * 2, radius);
    ctx.clip();
    const g = ctx.createLinearGradient(0, panelTop, 0, H - inset);
    if (isShiny) {
      // 闪光大/小王：往下平滑渐暗的冷银靛半透明渐变（上方透出绚丽碎晶与纹章，下方稳稳托住招式文字）
      g.addColorStop(0, 'rgba(24,30,52,0)');
      g.addColorStop(0.24, 'rgba(22,28,50,0.38)');
      g.addColorStop(0.56, 'rgba(16,21,42,0.66)');
      g.addColorStop(1, 'rgba(12,16,34,0.84)');
    } else {
      g.addColorStop(0, 'rgba(5,6,11,0)');
      g.addColorStop(0.22, 'rgba(5,6,11,0.52)');
      g.addColorStop(0.52, 'rgba(5,6,11,0.84)');
      g.addColorStop(1, 'rgba(5,6,11,0.96)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, panelTop, W, H - panelTop);
    ctx.restore();
  }
  bar(...P.name);
  if (P.hp) bar(...P.hp);
  bar(...P.bottom);
  emblemOn(ctx, P.emblem[0], P.emblem[1], P.emblem[2], isShiny ? 'shiny' : P.emblem[3]);
}

/**
 * 卡面文字层（透明底）。设计坐标 800×1120，实际画布 TEXT_W×TEXT_H。
 * 返回 { color, mask }：mask 只有大小王徽记时才生成（R = 徽记剪影），
 * 着色器靠它给徽记单独做金属 / 纹理 / 局部亮膜；其余编号不需要这张贴图。
 */
export function drawCardTextLayers(card, rarity, rank, shiny = false) {
  const cv = makeCanvas(TEXT_W, TEXT_H);
  const ctx = cv.getContext('2d');
  ctx.scale(TEXT_W / W, TEXT_H / H);
  const full = rarity >= 2;
  const isShiny = rarity === 3 && !!shiny;
  // 斗地主编号：没传时按宝可梦 + 稀有度取默认编号
  const rk = rank || defaultRank(card, rarity);
  // 徽记遮罩：先铺满纯黑再画白色剪影 —— 不用透明底，避免预乘 alpha 让剪影边缘发灰
  let mask = null;
  let maskCtx = null;
  if (rankIcons[rk]) {
    mask = makeCanvas(TEXT_W, TEXT_H);
    maskCtx = mask.getContext('2d');
    maskCtx.fillStyle = '#000000';
    maskCtx.fillRect(0, 0, TEXT_W, TEXT_H);
    maskCtx.scale(TEXT_W / W, TEXT_H / H);
  }
  const ink = isShiny ? '#f6f9ff' : '#ffffff';
  const sub = isShiny ? 'rgba(202,222,255,0.82)' : 'rgba(255,255,255,0.62)';
  const faint = isShiny ? 'rgba(188,208,244,0.74)' : 'rgba(255,255,255,0.56)';
  const gold = isShiny ? '#9ef0ff' : '#f8dc8c';
  // 招式区：普通全幅卡为暗底白字金数；闪光大/小王为渐暗银靛底配纯白字与冰银虹彩数值
  const pInk = full ? '#f7faff' : '#120826';
  const pSub = full ? (isShiny ? 'rgba(222,234,255,0.88)' : 'rgba(255,255,255,0.80)') : 'rgba(26,14,58,0.95)';
  const pFaint = full ? (isShiny ? 'rgba(196,214,248,0.74)' : 'rgba(255,255,255,0.56)') : 'rgba(30,16,66,0.92)';
  const pLine = full ? (isShiny ? 'rgba(180,214,255,0.26)' : 'rgba(255,255,255,0.20)') : 'rgba(72,44,136,0.38)';
  const pGold = full ? gold : '#8a5a10';
  const pAccent = full ? (isShiny ? '#b0f2ff' : gold) : '#b3261e';
  const typeColor = typeInfo(card.types[0].en).color;
  const shadow = (on, strong = false) => {
    if (on) {
      ctx.shadowColor = strong ? 'rgba(6,8,20,0.92)' : 'rgba(6,8,20,0.82)';
      ctx.shadowBlur = strong ? 14 : 7;
      ctx.shadowOffsetY = strong ? 2 : 1.5;
    } else {
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }
  };
  ctx.textBaseline = 'alphabetic';
  drawPlates(ctx, rarity, isShiny);

  const P = PLATES[rarity] || PLATES[0];
  const [nX, nY, nW, nH] = P.name;
  const cy = nY + nH / 2;
  // 编号：卡牌左上角，没有底牌，就一个大字
  drawRank(ctx, rk, P.rank, rarity, maskCtx);

  // 名称牌：编号占了左侧，牌变窄了，名称与英文名都要收在牌内
  const hpPlateX = P.hpX;
  const nameRight = P.hp ? nX + nW - 14 : Math.min(nX + nW - 14, hpPlateX - 180);
  // 属性色块（直角）+ 小号等宽标签。
  // 大小王徽记会压住名称牌左端，这里再画就是半截露在徽记外面，不如不画
  if (!maskCtx) {
    ctx.fillStyle = typeColor;
    ctx.fillRect(nX + 12, cy - 15, 6, 30);
    ctx.font = `600 12px ${MONO}`;
    ctx.fillStyle = sub;
    ctx.textAlign = 'left';
    ctx.fillText('基础', nX + 26, cy + 5);
  }
  const nx = nX + 74;
  let nameSize = 38;
  ctx.font = `bold ${nameSize}px ${SANS}`;
  while (nameSize > 24 && ctx.measureText(card.name).width > nameRight - nx) {
    nameSize -= 2;
    ctx.font = `bold ${nameSize}px ${SANS}`;
  }
  ctx.fillStyle = ink;
  shadow(true);
  ctx.fillText(card.name, nx, cy + Math.round(nameSize * 0.368));
  shadow(false);
  // 英文名：等宽小字，落在名称下方的一条细线上（放不下时先缩字号，再省略细线）
  const en = card.nameEn.toUpperCase().split('').join(' ');
  ctx.font = `500 12px ${MONO}`;
  if (ctx.measureText(en).width > nameRight - nx) ctx.font = `500 10px ${MONO}`;
  const enW = ctx.measureText(en).width;
  ctx.fillStyle = (full && !isShiny) ? 'rgba(248,220,140,0.85)' : sub;
  ctx.fillText(en, nx, cy + 32);
  if (nx + enW + 70 <= nameRight) {
    ctx.fillStyle = (full && !isShiny) ? 'rgba(248,220,140,0.35)' : (isShiny ? 'rgba(130,86,192,0.35)' : 'rgba(255,255,255,0.18)');
    ctx.fillRect(nx + enW + 10, cy + 27, 60, 1);
  }

  // HP
  const hpRight = hpPlateX - 58;
  ctx.textAlign = 'right';
  ctx.font = `bold 44px ${LATIN}`;
  ctx.fillStyle = full ? gold : ink;
  ctx.fillText(String(card.hp), hpRight, cy + 16);
  const hw = ctx.measureText(String(card.hp)).width;
  ctx.font = `600 12px ${MONO}`;
  ctx.fillStyle = sub;
  ctx.fillText('HP', hpRight - hw - 7, cy + 14);
  ctx.textAlign = 'left';
  drawTypeIcon(ctx, card.types[0].en, hpPlateX - 30, cy, 20);

  // 招式区
  const areaTop = rarity === 0 ? 692 : rarity === 1 ? 806 : 748;
  const areaBottom = rarity === 0 ? 956 : rarity === 1 ? 962 : 962;
  const hAbility = rarity === 1 ? 54 : 60;
  const hMove = rarity === 1 ? 48 : 54;
  let y = areaTop;
  let first = true;
  // 浅色面板上不需要投影（会显脏），深色底上才要
  const sh = full;
  for (const mv of card.moves) {
    if (!first) {
      // 招式之间的细分隔线
      ctx.fillStyle = pLine;
      ctx.fillRect(78, y - 6, 644, 1);
    }
    first = false;
    if (mv.kind === 'ability') {
      ctx.fillStyle = pAccent;
      ctx.fillRect(78, y + 5, 4, 24);
      ctx.font = `600 12px ${MONO}`;
      ctx.fillStyle = pAccent;
      ctx.textAlign = 'left';
      ctx.fillText('特性', 90, y + 22);
      shadow(sh, full);
      ctx.font = `bold 26px ${SANS}`;
      ctx.fillStyle = pInk;
      ctx.fillText(mv.name, 140, y + 25);
      ctx.font = `17px ${SANS}`;
      ctx.fillStyle = pSub;
      ctx.fillText(mv.text, 140, y + 49);
      shadow(false);
      y += hAbility;
    } else {
      const ix = 94;
      mv.cost.forEach((t, i) => drawTypeIcon(ctx, t, ix + i * 34, y + 18, 14));
      shadow(sh, full);
      ctx.font = `bold 29px ${SANS}`;
      ctx.fillStyle = pInk;
      ctx.fillText(mv.name, ix + mv.cost.length * 34 + 4, y + 29);
      ctx.textAlign = 'right';
      ctx.font = `bold 38px ${LATIN}`;
      ctx.fillStyle = pGold;
      ctx.fillText(String(mv.dmg), 722, y + 31);
      ctx.textAlign = 'left';
      shadow(false);
      y += hMove;
    }
  }
  // 图鉴描述
  if (y + 30 < areaBottom) {
    ctx.font = `15px ${SANS}`;
    ctx.fillStyle = pFaint;
    shadow(sh, full);
    const lines = wrapText(ctx, card.flavor, 640).slice(0, 2);
    lines.forEach((ln, i) => ctx.fillText(ln, 80, y + 22 + i * 23));
    shadow(false);
  }

  // 底栏：等宽小字标签 + 数值
  const barTop = rarity === 0 ? 984 : rarity === 1 ? 972 : 982;
  const by = barTop + 24;
  ctx.font = `600 11px ${MONO}`;
  ctx.fillStyle = faint;
  ctx.fillText('弱点', 66, by);
  ctx.fillText('抵抗', 186, by);
  ctx.fillText('撤退', 500, by);
  drawTypeIcon(ctx, card.weakness.en, 82, by + 34, 14);
  ctx.font = `bold 20px ${LATIN}`;
  ctx.fillStyle = ink;
  ctx.fillText('×2', 104, by + 41);
  ctx.fillText('—', 200, by + 41);
  for (let i = 0; i < card.retreat; i++) drawTypeIcon(ctx, 'Colorless', 514 + i * 30, by + 34, 13);
  if (card.retreat === 0) {
    ctx.font = `bold 20px ${LATIN}`;
    ctx.fillText('0', 508, by + 41);
  }
  ctx.textAlign = 'right';
  ctx.font = `500 11px ${MONO}`;
  ctx.fillStyle = faint;
  ctx.fillText(`CV-${card.setNo}/050`, 742, by);
  ctx.textAlign = 'left';
  rarityMark(ctx, rarity, 728, by + 36, 13);

  if (rarity === 3) {
    if (isShiny) {
      // 闪光大/小王顶部中央：「✦ 闪光」炫彩亮银徽标（替代 UR 菱形，去除多余横条）
      ctx.save();
      const bx = 502, by2 = 83;
      rr(ctx, bx - 44, by2 - 22, 88, 44, 22);
      ctx.fillStyle = grad(ctx, bx - 44, by2 - 22, bx + 44, by2 + 22, PRISM_EDGE);
      ctx.fill();
      ctx.strokeStyle = 'rgba(18,22,38,0.78)';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      rr(ctx, bx - 41.5, by2 - 19.5, 83, 39, 19.5);
      ctx.strokeStyle = 'rgba(240,248,255,0.92)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = '#12182b';
      ctx.font = `900 15px ${SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText('✦ 闪光', bx, by2 + 5.5);
      ctx.restore();
    } else {
      // 顶部中央的 UR 徽记
      diamond(ctx, 502, 83, 24);
      ctx.fillStyle = grad(ctx, 478, 60, 526, 106, GOLD);
      ctx.fill();
      ctx.fillStyle = '#20170a';
      ctx.font = `bold 15px ${LATIN}`;
      ctx.textAlign = 'center';
      ctx.fillText('UR', 502, 88.5);
      ctx.textAlign = 'left';
    }
  }
  return { color: cv, mask };
}

// 只要颜色层时的便捷入口（收藏页缩略图、预览脚本用）
export function drawCardText(card, rarity, rank, shiny = false) {
  return drawCardTextLayers(card, rarity, rank, shiny).color;
}

export function makeTextTexture(canvas, maxAniso = 4, srgb = true) {
  const t = new THREE.CanvasTexture(canvas);
  // 遮罩贴图存的是原始数值，不能做 sRGB 解码
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = maxAniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------- 卡包封面 ----------
export const PACK_W = 512;
export const PACK_H = 768;

export function drawPackArt(card, img) {
  const cv = makeCanvas(PACK_W, PACK_H);
  const ctx = cv.getContext('2d');
  const col = typeInfo(card.types[0].en).color;
  const col2 = typeInfo((card.types[1] || card.types[0]).en).color;
  const deep = mixHex(col, '#04050a', 0.72);
  ctx.fillStyle = grad(ctx, 0, 0, 0, PACK_H, [[0, mixHex(col, '#04050a', 0.55)], [0.5, deep], [1, mixHex(col2, '#04050a', 0.7)]]);
  ctx.fillRect(0, 0, PACK_W, PACK_H);
  // 中央光晕
  const rg = ctx.createRadialGradient(256, 380, 20, 256, 380, 300);
  rg.addColorStop(0, mixHex(col, '#ffffff', 0.35) + 'cc');
  rg.addColorStop(0.5, col + '55');
  rg.addColorStop(1, col + '00');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, PACK_W, PACK_H);
  // 立绘背后的放射光芒：只衬在立绘后面一小圈，范围和强度都收着，不抢立绘
  ctx.save();
  ctx.translate(256, 372);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 24; i++) {
    ctx.rotate((Math.PI * 2) / 24);
    const w = (i % 2 === 0) ? 0.085 : 0.045;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(-w) * 240, Math.sin(-w) * 240);
    ctx.lineTo(Math.cos(w) * 240, Math.sin(w) * 240);
    ctx.closePath();
    ctx.fillStyle = mixHex(col, '#ffffff', 0.45) + (i % 2 === 0 ? '12' : '08');
    ctx.fill();
  }
  ctx.restore();
  // 星点：散布的细小亮点，给袋身一点密度（固定种子，同一张卡每次都一样）
  let seed = 12345;
  for (const ch of String(card.name || '')) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 90; i++) {
    const x = rnd() * PACK_W;
    const y = 84 + rnd() * (PACK_H - 168);
    const r = 0.6 + rnd() * 1.5;
    ctx.fillStyle = `rgba(255,255,255,${(0.10 + rnd() * 0.26).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // 斜向箔纹：压得比较淡，卡包表面要的是光滑纸面，不是满版条纹
  ctx.save();
  ctx.globalAlpha = 0.09;
  ctx.strokeStyle = '#ffffff';
  for (let i = -20; i < 40; i++) {
    ctx.lineWidth = (i % 4 === 0) ? 2.2 : 0.8;
    ctx.beginPath();
    ctx.moveTo(i * 22, 0);
    ctx.lineTo(i * 22 - 300, PACK_H);
    ctx.stroke();
  }
  ctx.restore();
  // 上下封口压边
  const crimp = grad(ctx, 0, 0, PACK_W, 0, [[0, mixHex(col, '#000000', 0.35)], [0.3, mixHex(col, '#ffffff', 0.25)], [0.6, mixHex(col, '#000000', 0.2)], [1, mixHex(col, '#ffffff', 0.15)]]);
  ctx.fillStyle = crimp;
  ctx.fillRect(0, 0, PACK_W, 62);
  ctx.fillRect(0, PACK_H - 62, PACK_W, 62);
  // 封口带与袋身的交界：一条压痕
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fillRect(0, 62, PACK_W, 2);
  ctx.fillRect(0, PACK_H - 64, PACK_W, 2);
  // 双层金线框 + 四角菱形
  const gold = grad(ctx, 0, 70, PACK_W, PACK_H - 70, GOLD);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 2.5;
  rr(ctx, 16, 76, PACK_W - 32, PACK_H - 152, 10);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.55;
  rr(ctx, 23, 83, PACK_W - 46, PACK_H - 166, 7);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = gold;
  for (const [cx, cy] of [[23, 83], [PACK_W - 23, 83], [23, PACK_H - 83], [PACK_W - 23, PACK_H - 83]]) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 7);
    ctx.lineTo(cx + 7, cy);
    ctx.lineTo(cx, cy + 7);
    ctx.lineTo(cx - 7, cy);
    ctx.closePath();
    ctx.fill();
  }
  // 品牌
  ctx.textAlign = 'center';
  ctx.font = `800 40px ${LATIN}`;
  ctx.fillStyle = grad(ctx, 100, 100, 412, 150, GOLD);
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillText('CARD VAULT', 256, 138);
  ctx.font = `600 17px ${SANS}`;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText('补 充 包  ·  BOOSTER PACK', 256, 172);
  ctx.shadowColor = 'transparent';
  // 立绘
  if (img) {
    const size = 330;
    const x = (PACK_W - size) / 2;
    const y = 206;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 10;
    ctx.drawImage(img, x, y, size, size);
    ctx.restore();
  }
  // 名称横幅
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(58, 566);
  ctx.lineTo(470, 566);
  ctx.lineTo(452, 640);
  ctx.lineTo(40, 640);
  ctx.closePath();
  const bg = ctx.createLinearGradient(40, 566, 470, 640);
  bg.addColorStop(0, mixHex(col, '#000000', 0.35));
  bg.addColorStop(0.5, mixHex(col, '#ffffff', 0.12));
  bg.addColorStop(1, mixHex(col2, '#000000', 0.35));
  ctx.fillStyle = bg;
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = grad(ctx, 40, 566, 470, 640, GOLD);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = `bold 46px ${SANS}`;
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillText(card.name, 256, 620);
  ctx.shadowColor = 'transparent';
  ctx.font = `600 16px ${SANS}`;
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.fillText('内含 8 张卡牌 · 末张必出超稀有以上', 256, 676);
  // 底部：批次号 + 细条码
  ctx.textAlign = 'left';
  ctx.font = `500 10px ${MONO}`;
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fillText(`CV-${String(card.id ?? card.no ?? 1).padStart(3, '0')} / 050`, 32, PACK_H - 74);
  ctx.fillStyle = 'rgba(255,255,255,0.60)';
  let bx = 386;
  for (let i = 0; i < 26; i++) {
    const w = (i * 7) % 3 === 0 ? 3 : 1.4;
    ctx.fillRect(bx, PACK_H - 86, w, 14);
    bx += w + 1.8;
  }
  // 角标
  ctx.save();
  ctx.translate(432, 112);
  ctx.rotate(-0.14);
  rr(ctx, -44, -18, 88, 36, 8);
  ctx.fillStyle = grad(ctx, -44, -18, 44, 18, GOLD);
  ctx.fill();
  ctx.fillStyle = '#20170a';
  ctx.font = `bold 18px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText('8 张装', 0, 7);
  ctx.restore();
  ctx.textAlign = 'left';
  return cv;
}

// ---------- 卡包背面：宝可梦字标 + 精灵球徽记 ----------
export function drawPackBackArt(card) {
  const cv = makeCanvas(PACK_W, PACK_H);
  const c = cv.getContext('2d');
  const col = typeInfo(card.types[0].en).color;
  const col2 = typeInfo((card.types[1] || card.types[0]).en).color;
  const W2 = PACK_W;
  const H2 = PACK_H;
  // 底色：深蓝径向渐变，混入卡牌属性色作为薄雾
  const bg = c.createRadialGradient(256, 300, 30, 256, 420, 640);
  bg.addColorStop(0, mixHex(mixHex('#1a2870', col, 0.36), '#0a1030', 0.3));
  bg.addColorStop(0.45, mixHex('#0a1038', col2, 0.10));
  bg.addColorStop(1, '#03040c');
  c.fillStyle = bg;
  c.fillRect(0, 0, W2, H2);

  // 细菱格
  c.save();
  c.strokeStyle = 'rgba(140,170,255,0.08)';
  c.lineWidth = 1;
  for (let i = -H2; i < W2 + H2; i += 22) {
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i + H2, H2);
    c.stroke();
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i - H2, H2);
    c.stroke();
  }
  c.restore();

  // 精灵球暗纹：错行排列，作为袋背的底纹
  c.save();
  c.globalAlpha = 0.11;
  for (let row = 0; row < 9; row++) {
    for (let k = 0; k < 5; k++) {
      const x = 28 + k * 112 + (row % 2) * 56;
      const y = 108 + row * 72;
      if (y < 76 || y > H2 - 80) continue;
      const R = 16;
      c.beginPath();
      c.arc(x, y, R, Math.PI, 0);
      c.closePath();
      c.fillStyle = 'rgba(228,238,255,0.9)';
      c.fill();
      c.beginPath();
      c.arc(x, y, R, 0, Math.PI);
      c.closePath();
      c.fillStyle = 'rgba(120,160,255,0.55)';
      c.fill();
      c.strokeStyle = 'rgba(206,224,255,0.85)';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x, y, R, 0, Math.PI * 2);
      c.stroke();
      c.beginPath();
      c.moveTo(x - R, y);
      c.lineTo(x + R, y);
      c.stroke();
      c.beginPath();
      c.arc(x, y, 4.8, 0, Math.PI * 2);
      c.fillStyle = 'rgba(228,238,255,0.95)';
      c.fill();
      c.stroke();
    }
  }
  c.restore();

  // 中央放射光芒
  c.save();
  c.beginPath();
  c.arc(256, 300, 214, 0, Math.PI * 2);
  c.clip();
  c.translate(256, 300);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 28; i++) {
    c.rotate((Math.PI * 2) / 28);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(240, -8);
    c.lineTo(240, 8);
    c.closePath();
    c.fillStyle = mixHex(col, '#ffffff', 0.4) + '16';
    c.fill();
  }
  c.restore();

  // 上下封口压边（和正面同一套压边明暗）
  const crimp = grad(c, 0, 0, W2, 0, [[0, 'rgba(8,10,22,0.7)'], [0.3, 'rgba(200,214,255,0.25)'], [0.6, 'rgba(8,10,22,0.3)'], [1, 'rgba(190,205,245,0.18)']]);
  c.fillStyle = crimp;
  c.fillRect(0, 0, W2, 62);
  c.fillRect(0, H2 - 62, W2, 62);
  c.fillStyle = 'rgba(0,0,0,0.4)';
  c.fillRect(0, 62, W2, 2);
  c.fillRect(0, H2 - 64, W2, 2);

  // 双层金框 + 四角菱形
  const gold = grad(c, 0, 66, W2, H2 - 66, GOLD);
  c.strokeStyle = gold;
  c.lineWidth = 3;
  rr(c, 16, 68, W2 - 32, H2 - 136, 12);
  c.stroke();
  c.lineWidth = 1;
  c.globalAlpha = 0.6;
  rr(c, 24, 76, W2 - 48, H2 - 152, 8);
  c.stroke();
  c.globalAlpha = 1;
  c.fillStyle = gold;
  for (const [cx, cy] of [[24, 76], [W2 - 24, 76], [24, H2 - 76], [W2 - 24, H2 - 76]]) {
    diamond(c, cx, cy, 7);
    c.fill();
  }

  // 中央徽记：金色光环 + 精灵球
  c.save();
  c.translate(256, 300);
  c.strokeStyle = grad(c, -140, -140, 140, 140, GOLD);
  c.lineWidth = 9;
  c.beginPath();
  c.arc(0, 0, 132, 0, Math.PI * 2);
  c.stroke();
  c.globalAlpha = 0.65;
  c.lineWidth = 2;
  c.strokeStyle = 'rgba(255,226,142,0.85)';
  c.beginPath();
  c.arc(0, 0, 118, 0, Math.PI * 2);
  c.stroke();
  c.globalAlpha = 1;
  const R = 98;
  c.save();
  c.beginPath();
  c.arc(0, 0, R, 0, Math.PI * 2);
  c.clip();
  const topG = c.createLinearGradient(0, -R, 0, 0);
  topG.addColorStop(0, '#ff7462');
  topG.addColorStop(1, '#c2201a');
  c.fillStyle = topG;
  c.fillRect(-R, -R, R * 2, R);
  const botG = c.createLinearGradient(0, 0, 0, R);
  botG.addColorStop(0, '#ffffff');
  botG.addColorStop(1, '#c9d2e2');
  c.fillStyle = botG;
  c.fillRect(-R, 0, R * 2, R);
  const hl = c.createRadialGradient(-38, -52, 2, -38, -52, 64);
  hl.addColorStop(0, 'rgba(255,255,255,0.62)');
  hl.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = hl;
  c.fillRect(-R, -R, R * 2, R);
  c.restore();
  c.fillStyle = '#0b0c12';
  c.fillRect(-R, -9, R * 2, 18);
  c.beginPath();
  c.arc(0, 0, 31, 0, Math.PI * 2);
  c.fillStyle = '#0b0c12';
  c.fill();
  c.beginPath();
  c.arc(0, 0, 22, 0, Math.PI * 2);
  c.fillStyle = '#f4f6fa';
  c.fill();
  c.beginPath();
  c.arc(0, 0, 13, 0, Math.PI * 2);
  c.strokeStyle = 'rgba(120,130,152,0.55)';
  c.lineWidth = 2.5;
  c.stroke();
  c.strokeStyle = '#0b0c12';
  c.lineWidth = 6;
  c.beginPath();
  c.arc(0, 0, R, 0, Math.PI * 2);
  c.stroke();
  c.restore();

  // Pokémon 字标
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.6)';
  c.shadowBlur = 10;
  c.shadowOffsetY = 3;
  wordmark(c, null, 256, 518, 82);
  c.restore();

  // 星芒
  const goldFill = grad(c, 0, 0, W2, H2, GOLD);
  for (const [x, y, s] of [[92, 156, 11], [424, 188, 9], [86, 600, 9], [428, 592, 12], [256, 104, 8], [150, 650, 8], [364, 656, 8], [256, 618, 6]]) {
    c.fillStyle = goldFill;
    star4(c, x, y, s, s * 0.28);
    c.fill();
  }

  // 底部说明
  c.textAlign = 'center';
  c.font = `600 17px ${SANS}`;
  c.fillStyle = 'rgba(255,255,255,0.84)';
  c.fillText('CARD VAULT  ·  BOOSTER PACK', 256, 636);
  c.font = `500 11px ${MONO}`;
  c.fillStyle = 'rgba(255,255,255,0.55)';
  c.fillText(`8 CARDS  ·  CV-${String(card.id ?? 1).padStart(3, '0')}`, 256, 660);
  c.textAlign = 'left';
  return cv;
}
