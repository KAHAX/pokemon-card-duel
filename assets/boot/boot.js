/* ============================================================
   加载界面（三个页面共用）· assets/boot/boot.js
   无依赖的普通脚本：
   1) 点阵精灵球背景 + 星点（画布，按设备像素绘制）
   2) 像素图标（自绘像素画，卡牌藏馆 / 图鉴 / 牌局各一张）
   3) 左上角字标（画布）
   4) 标题故障字的分层（白字 + 青 / 红重影 + 投影 + 两条错位切片）
   5) 分段进度条：读取页面脚本写进 #bootFill / #bootBar 的宽度百分比

   独立页面：脚本紧跟在 #boot 之后执行，自动接管页面自己的加载界面。
   嵌在牌局页里：图鉴 / 藏馆各有一个 ShadowRoot，宿主用 PKBoot.create(shadowRoot, bootEl)
   接管各自的加载界面；资源已经加载过、再打开时用 replay() 把进度条快速重播一遍。
   ============================================================ */
(function (global) {
  'use strict';

  // root：独立页面是 document，嵌入时是子页的 ShadowRoot；boot：加载界面根元素（#boot）
  function createBoot(root, boot) {
  if (!boot) return null;
  if (boot.__pkBoot) return boot.__pkBoot;

  var THEME = {
    vault: { main: [188, 172, 255], dot: [160, 133, 255], seed: 1207 },
    dex: { main: [161, 252, 237], dot: [100, 250, 220], seed: 2311 },
    duel: { main: [246, 198, 150], dot: [250, 165, 105], seed: 3709 },
  };
  var kind = boot.getAttribute('data-boot');
  var theme = THEME[kind] || THEME.duel;

  // 中央内容组的缩放系数（CSS 变量 --k）：点阵球 / 雾光跟着一起缩
  function bootScale() {
    var v = parseFloat(getComputedStyle(boot).getPropertyValue('--k'));
    return v > 0 ? v : 1;
  }

  var stageEl = boot.querySelector('.boot-stage');
  var bgCanvas = boot.querySelector('.boot-bg');
  var iconWrap = boot.querySelector('.boot-icon-wrap');
  var iconCanvas = boot.querySelector('.boot-icon');
  var logoCanvas = boot.querySelector('.boot-logo');
  var titleEl = boot.querySelector('.boot-title');
  var segsEl = boot.querySelector('.boot-segs');
  var glowEl = boot.querySelector('.boot-glow');
  var pctEl = boot.querySelector('.boot-pct');
  var fillEl = boot.querySelector('.boot-bar i');

  // ---------- 小工具 ----------
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function rgb(c) { return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')'; }
  function inRR(u, v, w, h, r) {
    var ax = Math.abs(u) - (w / 2 - r);
    var ay = Math.abs(v) - (h / 2 - r);
    var dx = ax > 0 ? ax : 0;
    var dy = ay > 0 ? ay : 0;
    var inside = ax < 0 && ay < 0 ? Math.max(ax, ay) : 0;
    return Math.sqrt(dx * dx + dy * dy) + inside <= r;
  }
  function inCircle(u, v, r) { return u * u + v * v <= r * r; }
  function inPoly(u, v, pts) {
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > v) !== (yj > v) && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // ---------- 像素画引擎 ----------
  function Art(w, h) { this.w = w; this.h = h; this.d = new Uint8ClampedArray(w * h * 4); }
  Art.prototype.set = function (x, y, c) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    var i = (y * this.w + x) * 4;
    this.d[i] = c[0]; this.d[i + 1] = c[1]; this.d[i + 2] = c[2]; this.d[i + 3] = 255;
  };

  function Layer(w, h) {
    this.w = w; this.h = h;
    this.m = new Uint8Array(w * h); // 0 空 / 1 图形 / 2 描边
    this.c = new Array(w * h);
  }
  Layer.prototype.paint = function (fn) {
    for (var y = 0; y < this.h; y++) {
      for (var x = 0; x < this.w; x++) {
        var c = fn(x + 0.5, y + 0.5);
        if (c) { this.m[y * this.w + x] = 1; this.c[y * this.w + x] = c; }
      }
    }
    return this;
  };
  // 倒角：贴左上边缘的格子提亮，贴右下边缘的格子压暗（mask 缺省为整层）
  Layer.prototype.bevel = function (hi, lo, mask) {
    var w = this.w, h = this.h, m = mask || this.m, self = this;
    var add = [];
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var i = y * w + x;
        if (!m[i]) continue;
        var up = y > 0 && m[i - w], lf = x > 0 && m[i - 1];
        var dn = y < h - 1 && m[i + w], rt = x < w - 1 && m[i + 1];
        if (!up || !lf) add.push([i, hi, 0.5]);
        else if (!dn || !rt) add.push([i, lo, 0.55]);
      }
    }
    add.forEach(function (a) { self.c[a[0]] = mix(self.c[a[0]], a[1], a[2]); });
    return this;
  };
  // 描边：图形外侧一圈（上下左右相邻）的空格
  Layer.prototype.outline = function (color) {
    var w = this.w, h = this.h, m = this.m, out = [];
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var i = y * w + x;
        if (m[i]) continue;
        if ((x > 0 && m[i - 1] === 1) || (x < w - 1 && m[i + 1] === 1) || (y > 0 && m[i - w] === 1) || (y < h - 1 && m[i + w] === 1)) out.push(i);
      }
    }
    for (var k = 0; k < out.length; k++) { this.m[out[k]] = 2; this.c[out[k]] = color; }
    return this;
  };
  Layer.prototype.blit = function (art) {
    for (var i = 0; i < this.m.length; i++) {
      if (this.m[i]) art.set(i % this.w, (i / this.w) | 0, this.c[i]);
    }
  };
  // 四角星：十字臂 + 菱形亮芯
  function sparkle(art, cx, cy, r, arm, core) {
    var i;
    for (i = -r; i <= r; i++) {
      art.set(cx + i, cy, arm);
      art.set(cx, cy + i, arm);
    }
    var q = Math.max(1, Math.round(r / 2));
    for (var dy = -q; dy <= q; dy++) {
      for (var dx = -q; dx <= q; dx++) {
        if (Math.abs(dx) + Math.abs(dy) <= q) art.set(cx + dx, cy + dy, core);
      }
    }
  }
  // 把画布坐标换成某个旋转物体的本地坐标
  function local(x, y, cx, cy, ang) {
    var dx = x - cx, dy = y - cy, c = Math.cos(ang), s = Math.sin(ang);
    return [dx * c + dy * s, -dx * s + dy * c];
  }
  // 反过来：本地坐标 → 画布坐标
  function place(cx, cy, ang, lu, lv) {
    var c = Math.cos(ang), s = Math.sin(ang);
    return [cx + lu * c - lv * s, cy + lu * s + lv * c];
  }

  // ---------- 像素图标 ----------
  // 画布 120×84 格，1080p 下每格 4px（480×336）。坐标：x 向右、y 向下。
  var GW = 120, GH = 84;
  var HOLO = [[255, 120, 200], [170, 120, 255], [90, 210, 250], [120, 250, 200], [255, 226, 110], [255, 170, 90]];

  // 整组图形的轮廓外侧加几圈颜色（由内到外），用来做描边 / 外发光
  function halo(art, mask, rings) {
    var n = GW * GH, dist = new Int16Array(n), x, y, i, d, dx, dy, xx, yy;
    for (i = 0; i < n; i++) dist[i] = mask[i] ? 0 : 99;
    for (d = 1; d <= rings[rings.length - 1][0]; d++) {
      for (y = 0; y < GH; y++) {
        for (x = 0; x < GW; x++) {
          i = y * GW + x;
          if (dist[i] <= d) continue;
          for (dy = -1; dy <= 1 && dist[i] > d; dy++) {
            for (dx = -1; dx <= 1; dx++) {
              xx = x + dx; yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
              if (dist[yy * GW + xx] === d - 1) { dist[i] = d; break; }
            }
          }
        }
      }
    }
    for (i = 0; i < n; i++) {
      if (dist[i] < 1 || dist[i] === 99) continue;
      for (d = 0; d < rings.length; d++) if (dist[i] === rings[d][0]) art.set(i % GW, (i / GW) | 0, rings[d][1]);
    }
  }
  // 把几张卡牌（或别的图形）的并集写进 mask
  function unionMask(mask, shapes) {
    for (var y = 0; y < GH; y++) {
      for (var x = 0; x < GW; x++) {
        for (var s = 0; s < shapes.length; s++) {
          if (shapes[s](x + 0.5, y + 0.5)) { mask[y * GW + x] = 1; break; }
        }
      }
    }
  }

  // 卡牌藏馆：三张全息紫卡 + 黄色闪电
  function iconVault() {
    var art = new Art(GW, GH);
    var R = 4; // 卡片圆角
    var BOLT = [[6, -16], [-12, 2], [-2, 2], [-8, 17], [13, -3], [4, -3], [11, -16]];
    // 三张卡：左边那张小一点、大半压在中间那张后面，只露出一条边（位置 / 角度 / 尺寸按效果图量测）
    var cards = [
      { cx: 50.15, cy: 41.31, a: -20, cw: 35, ch: 48, ph: 0.0, stars: [[-8.5, -13.8, 2]] },
      { cx: 64.92, cy: 38.47, a: -10, cw: 36, ch: 54, ph: 0.37, stars: [[-12.3, -16, 1]] },
      { cx: 74.72, cy: 44.11, a: 12.5, cw: 37, ch: 54, ph: 0.71, front: true, stars: [[-12, -16, 2], [10, 15, 2], [-13, 11, 1]] },
    ];
    var mask = new Uint8Array(GW * GH);
    unionMask(mask, cards.map(function (cd) {
      var ang = (cd.a * Math.PI) / 180;
      return function (x, y) {
        var p = local(x, y, cd.cx, cd.cy, ang);
        return inRR(p[0], p[1], cd.cw, cd.ch, R);
      };
    }));
    halo(art, mask, [[1, [40, 16, 96]], [2, [88, 46, 152]]]);
    var front = null;
    cards.forEach(function (cd) {
      var ang = (cd.a * Math.PI) / 180;
      var CW = cd.cw, CH = cd.ch;
      if (cd.front) front = { cx: cd.cx, cy: cd.cy, ang: ang };
      var L = new Layer(GW, GH).paint(function (x, y) {
        var p = local(x, y, cd.cx, cd.cy, ang), u = p[0], v = p[1];
        if (!inRR(u, v, CW, CH, R)) return null;
        var e = Math.min(CW / 2 - Math.abs(u), CH / 2 - Math.abs(v));
        if (e < 1) return [252, 238, 250];
        if (e < 3.6) {
          // 全息边框：沿对角线循环的彩虹色
          var t = (((u * 0.03 + v * 0.02 + cd.ph) % 1) + 1) % 1;
          return HOLO[Math.floor(t * HOLO.length) % HOLO.length];
        }
        if (e < 4.6) return [250, 244, 255];
        if (e < 5.4) return [64, 22, 112];
        // 四角金色角花（外圈边框占掉 5.4 格，所以这里画大一点，露出来的约 7 格）
        var cu = CW / 2 - 8.9, cv = CH / 2 - 8.9;
        var k = Math.abs(u) - cu + (Math.abs(v) - cv);
        if (k > 0) return k > 1.8 ? [255, 238, 156] : [246, 186, 56];
        // 面板：放射光束（三种亮度交替），中心亮、边缘暗，左上带一点粉色高光
        var ri = Math.floor((Math.atan2(v, u) + Math.PI) / (Math.PI / 14));
        var base = ri % 3 === 0 ? [236, 150, 246] : ri % 3 === 1 ? [112, 36, 188] : [170, 64, 210];
        var rr = clamp(Math.sqrt((u * u) / 240 + (v * v) / 480), 0, 1);
        var col = mix(base, [70, 22, 130], rr * 0.45);
        if (u + v < -14) col = mix(col, [240, 150, 226], clamp((-14 - u - v) / 24, 0, 1) * 0.5);
        return col;
      });
      L.bevel([255, 255, 255], [24, 8, 60]);
      L.blit(art);
      // 牌面上的小星（牌面局部坐标）
      var stars = cd.stars || [[-4, -8, 1]];
      stars.forEach(function (s) {
        var q = place(cd.cx, cd.cy, ang, s[0], s[1]);
        sparkle(art, Math.round(q[0]), Math.round(q[1]), s[2], [255, 226, 110], [255, 250, 210]);
      });
    });
    // 正面卡牌中央的闪电
    var B = new Layer(GW, GH).paint(function (x, y) {
      var p = local(x, y, front.cx, front.cy, front.ang), u = p[0], v = p[1];
      if (!inPoly(u, v, BOLT)) return null;
      return mix([255, 250, 170], [250, 176, 24], clamp((u + v + 22) / 44, 0, 1));
    });
    B.bevel([255, 255, 236], [222, 120, 0]);
    B.outline([118, 48, 0]);
    B.blit(art);
    // 周围的闪光（位置按效果图量测；部分带颜色）
    [
      [36.25, 13, 5], [92.5, 11.25, 4], [23, 61.75, 4], [93.25, 68, 5],
      [35.75, 1.75, 2, [232, 232, 255], [255, 255, 255]],
      [15.5, 61.25, 2, [188, 158, 255], [236, 226, 255]],
      [110.75, 68.75, 2, [188, 158, 255], [236, 226, 255]],
    ].forEach(function (s) {
      sparkle(art, Math.round(s[0]), Math.round(s[1]), s[2], s[3] || [255, 214, 80], s[4] || [255, 248, 200]);
    });
    return art;
  }

  // 宝可梦图鉴：红色翻盖掌机（绿屏里有一片叶子）
  function iconDex() {
    var art = new Art(GW, GH);
    var ang = (14 * Math.PI) / 180, cx = 58, cy = 41, BW = 46, BH = 64, TW = 42, TH = 3.6;
    var RED = [236, 84, 92], RED_D = [176, 48, 66], RED_L = [255, 142, 142], SIDE = [122, 40, 60];
    // 上半（屏幕）比下半略窄
    function inBody(u, v, off) {
      return v < 1 ? inRR(u - off, v - off, TW, BH, 7) : inRR(u - off, v - off, BW, BH, 7);
    }
    var mask = new Uint8Array(GW * GH);
    unionMask(mask, [
      function (x, y) { var p = local(x, y, cx, cy, ang); return inBody(p[0], p[1], 0); },
      function (x, y) { var p = local(x, y, cx, cy, ang); return inBody(p[0], p[1], TH); },
      function (x, y) { var p = local(x, y, cx, cy, ang); return inCircle(p[0] + 16.2, p[1] + 21, 9.2); },
    ]);
    halo(art, mask, [[1, [74, 13, 24]]]);
    // 机身厚度（右、下）
    var B = new Layer(GW, GH).paint(function (x, y) {
      var p = local(x, y, cx, cy, ang);
      if (inBody(p[0], p[1], 0)) return null;
      return inBody(p[0], p[1], TH) ? SIDE : null;
    });
    B.blit(art);
    // 正面
    var L = new Layer(GW, GH).paint(function (x, y) {
      var p = local(x, y, cx, cy, ang), u = p[0], v = p[1];
      if (!inBody(u, v, 0)) return null;
      // 屏幕（位置 / 尺寸按效果图量测：比机身小，靠右下）
      var SX = 5.8, SY = -8.15;
      if (inRR(u - SX, v - SY, 31, 21, 2.5)) {
        if (!inRR(u - SX, v - SY, 27.4, 17.4, 1.5)) return [58, 14, 26];
        var su = u - SX, sv = v - SY;
        var se = Math.min(13.7 - Math.abs(su), 8.7 - Math.abs(sv));
        if (se < 1) return [70, 170, 120];
        // 叶子：叶尖朝右上，描边 + 主脉 + 侧脉
        var lu = (su - sv) * 0.7071, lv = (su + sv) * 0.7071, alv = Math.abs(lv);
        var half = lu < 0 ? 4.2 * Math.sqrt(Math.max(0, 1 - (lu * lu) / 64)) : 4.2 * Math.max(0, 1 - (lu * lu) / 64);
        if (alv <= half && lu > -8 && lu < 8) {
          if (half - alv < 1.1 || alv < 0.55) return [34, 132, 80];
          if (alv < 2.8 && (Math.abs(lu - 3.6 - alv) < 0.5 || Math.abs(lu - alv) < 0.5 || Math.abs(lu + 3.6 - alv) < 0.5)) return [52, 150, 92];
          return [150, 226, 168];
        }
        if (alv < 0.55 && lu <= -8 && lu > -10.5) return [34, 132, 80];
        if (Math.abs(su + sv + 4) < 2 && su < 2) return [214, 252, 224];
        return Math.floor(sv + 20) % 2 === 0 ? [176, 238, 190] : [156, 224, 176];
      }
      // 转轴（两端是灰色关节）
      if (v > 1 && v < 6) {
        if (Math.abs(u) > 12.5 && Math.abs(u) < 17.5) return v < 2.2 ? [214, 220, 232] : v > 4.8 ? [96, 104, 122] : [150, 158, 176];
        return v < 2.2 ? RED_L : v > 4.8 ? [120, 20, 34] : RED_D;
      }
      // 十字键
      var du = u + 11, dv = v - 17;
      if ((Math.abs(du) <= 2.2 && Math.abs(dv) <= 7) || (Math.abs(dv) <= 2.2 && Math.abs(du) <= 7)) {
        if (Math.abs(du) < 1 && Math.abs(dv) < 1) return [112, 120, 138];
        if (dv < -5.6 || (du < -5.6 && Math.abs(dv) <= 2.2) || (dv < -1.4 && Math.abs(du) <= 2.2)) return [86, 92, 112];
        return [52, 56, 72];
      }
      // 两颗圆键
      if (inCircle(u - 8, v - 14, 3.6) || inCircle(u - 18, v - 17, 3.6)) {
        if (inCircle(u - 8 + 1.1, v - 14 + 1.2, 1.1) || inCircle(u - 18 + 1.1, v - 17 + 1.2, 1.1)) return [150, 196, 255];
        return [58, 122, 255];
      }
      // 底部出音槽
      if (Math.abs(u - 12) < 6 && v > 25 && v < 31 && Math.floor(v - 25) % 2 === 0) return [110, 20, 36];
      return RED;
    });
    L.bevel(RED_L, RED_D);
    L.blit(art);
    // 黄色卡槽（顶部一条、底部一条）
    var S = new Layer(GW, GH).paint(function (x, y) {
      var p = local(x, y, cx, cy, ang), u = p[0], v = p[1];
      if (Math.abs(u - 12) < 5 && Math.abs(v + 27) < 1.8) return [255, 210, 74];
      if (Math.abs(u + 10) < 6 && Math.abs(v - 27.5) < 2) return [255, 210, 74];
      return null;
    });
    S.outline([120, 60, 0]);
    S.blit(art);
    // 左上角蓝色镜头（外圈灰色环，尺寸 / 位置按效果图量测）
    var Lens = new Layer(GW, GH).paint(function (x, y) {
      var p = local(x, y, cx, cy, ang), u = p[0] + 16.2, v = p[1] + 21;
      var r = Math.sqrt(u * u + v * v);
      if (r > 9.2) return null;
      if (r > 7.2) return r > 8.4 ? [200, 206, 226] : [246, 246, 255];
      if (inCircle(u + 2.6, v + 2.8, 2.4)) return [214, 236, 255];
      if (inCircle(u - 1.3, v - 1.3, 4.6)) return [78, 138, 255];
      return [30, 70, 200];
    });
    Lens.outline([20, 24, 70]);
    Lens.blit(art);
    [
      [34.5, 35.5, 3], [30, 40.5, 2], [90, 14.9, 4], [15.5, 61.25, 2, [150, 240, 230], [220, 255, 250]],
      [85.75, 62.5, 3], [82, 68, 2], [35.75, 1.75, 2, [232, 232, 255], [255, 255, 255]],
      [110.75, 68.75, 2, [150, 240, 230], [220, 255, 250]],
    ].forEach(function (s) {
      sparkle(art, Math.round(s[0]), Math.round(s[1]), s[2], s[3] || [255, 214, 80], s[4] || [255, 248, 200]);
    });
    return art;
  }

  // 宝可梦斗地主：三张扑克牌（黑桃 / 红桃 / 梅花）+ 带红宝石的金皇冠
  function iconDuel() {
    var art = new Art(GW, GH);
    var CW = 31, CH = 42, R = 3.5;
    var CREAM = [251, 239, 223], GOLD = [226, 172, 72], DARK = [58, 28, 34], RED = [214, 52, 62];
    function suit(kind, su, sv) {
      if (kind === 'heart') {
        if (inCircle(su - 4.6, sv + 3.2, 5.4) || inCircle(su + 4.6, sv + 3.2, 5.4)) return true;
        return sv > -0.5 && sv < 10 && Math.abs(su) <= (9.9 * (10 - sv)) / 10.5;
      }
      if (kind === 'spade') {
        if (inCircle(su - 4.6, sv - 0.2, 4.8) || inCircle(su + 4.6, sv - 0.2, 4.8)) return true;
        if (sv < 0.5 && sv > -11 && Math.abs(su) <= (9.6 * (sv + 11)) / 11.5) return true;
        return sv >= 3.5 && sv < 11 && Math.abs(su) <= 1 + (sv - 3.5) * 0.45;
      }
      if (inCircle(su, sv + 6, 4.8) || inCircle(su - 5.6, sv - 1.6, 4.8) || inCircle(su + 5.6, sv - 1.6, 4.8)) return true;
      return sv >= 3.5 && sv < 11 && Math.abs(su) <= 1 + (sv - 3.5) * 0.45;
    }
    // 先画左右两张，再画中间那张：红桃牌压在最上面（位置 / 角度按效果图量测）
    var cards = [
      { cx: 40, cy: 38.25, a: -19.8, s: 'spade' },
      { cx: 79.25, cy: 38, a: 18.4, s: 'club' },
      { cx: 60.4, cy: 30.75, a: 0, s: 'heart' },
    ];
    var mask = new Uint8Array(GW * GH);
    unionMask(mask, cards.map(function (cd) {
      var ang = (cd.a * Math.PI) / 180;
      return function (x, y) {
        var p = local(x, y, cd.cx, cd.cy, ang);
        return inRR(p[0], p[1], CW, CH, R);
      };
    }));
    halo(art, mask, [[1, [64, 30, 52]], [2, [150, 100, 170]]]);
    cards.forEach(function (cd) {
      var ang = (cd.a * Math.PI) / 180;
      var sc = cd.s === 'heart' ? RED : DARK;
      var L = new Layer(GW, GH).paint(function (x, y) {
        var p = local(x, y, cd.cx, cd.cy, ang), u = p[0], v = p[1];
        if (!inRR(u, v, CW, CH, R)) return null;
        var e = Math.min(CW / 2 - Math.abs(u), CH / 2 - Math.abs(v));
        if (e < 1.2) return [255, 250, 240];
        if (e < 2.4) return GOLD;
        var cu = CW / 2 - 4.5, cv = CH / 2 - 4.5;
        var k = Math.abs(u) - cu + (Math.abs(v) - cv);
        if (k > 0) return k > 1.4 ? [255, 232, 150] : [232, 184, 84];
        var sv = v - 0.25; // 花色居中
        if (suit(cd.s, u, sv)) {
          if (cd.s === 'heart' && inCircle(u - 4.2, sv + 4.4, 1.5)) return [255, 150, 160];
          if (cd.s !== 'heart' && inCircle(u + 3.6, sv - 5.2, 1.4)) return [104, 60, 66];
          return sc;
        }
        var e2 = e - 2.4;
        if (e2 >= 1.4 && e2 < 2.2) return [214, 180, 130];
        return CREAM;
      });
      L.bevel([255, 252, 244], [150, 104, 40]);
      L.outline([64, 30, 52]);
      L.blit(art);
    });
    // 金皇冠（位置 / 宽度 / 谷深按效果图量测）
    var CX = 59;
    var TOP = [[-17, 70], [-20.5, 54], [-11, 63], [0, 48], [11, 63], [20.5, 54], [17, 70]];
    function topAt(u) {
      for (var i = 0; i < TOP.length - 1; i++) {
        if (u >= TOP[i][0] && u <= TOP[i + 1][0]) {
          var t = (u - TOP[i][0]) / (TOP[i + 1][0] - TOP[i][0]);
          return TOP[i][1] + (TOP[i + 1][1] - TOP[i][1]) * t;
        }
      }
      return 70;
    }
    var C = new Layer(GW, GH).paint(function (x, y) {
      var u = x - CX, v = y, au = Math.abs(u);
      // 底座
      if (au <= 17 && v >= 70 && v < 77) {
        if (v > 75.6) return [186, 100, 0];
        if (v < 71.6) return [255, 240, 156];
        return [250, 190, 40];
      }
      // 冠身
      if (au <= 17 + (70 - v) * 0.22 && v >= topAt(u) && v < 70) {
        return mix([255, 230, 104], [238, 150, 0], clamp((u + 21) / 42, 0, 1));
      }
      // 尖顶圆珠
      if (inCircle(au - 20.5, v - 52, 4.4) || inCircle(u, v - 46, 4.4)) {
        return inCircle(au - 21.3, v - 52.8, 1.2) || inCircle(u + 0.8, v - 46.8, 1.2) ? [255, 252, 214] : [255, 208, 64];
      }
      return null;
    });
    C.bevel([255, 250, 200], [176, 92, 0]);
    C.outline([74, 32, 0]);
    C.blit(art);
    // 红宝石（横向菱形）
    var Gem = new Layer(GW, GH).paint(function (x, y) {
      var u = x - CX, v = y - 63.75;
      var d = Math.abs(u) / 8.4 + Math.abs(v) / 5.9;
      if (d > 1.22) return null;
      if (d > 1) return [116, 10, 30];
      if (u + v < -2.4) return [255, 156, 174];
      if (u + v > 2.8) return [168, 20, 46];
      return [226, 40, 70];
    });
    Gem.blit(art);
    [
      [34.5, 11, 3], [90, 11.25, 4], [20.5, 68, 3], [73.75, 68, 3],
      [15.5, 61.25, 2, [255, 190, 150], [255, 236, 220]],
      [110.75, 68.75, 2, [255, 190, 150], [255, 236, 220]],
      [35.75, 1.75, 2, [232, 232, 255], [255, 255, 255]],
    ].forEach(function (s) {
      sparkle(art, Math.round(s[0]), Math.round(s[1]), s[2], s[3] || [255, 214, 80], s[4] || [255, 248, 200]);
    });
    return art;
  }

  var iconArt = null;
  var iconSmall = null;
  function getIcon() {
    if (iconArt) return iconArt;
    iconArt = kind === 'vault' ? iconVault() : kind === 'dex' ? iconDex() : iconDuel();
    iconSmall = document.createElement('canvas');
    iconSmall.width = GW; iconSmall.height = GH;
    var g = iconSmall.getContext('2d');
    var img = g.createImageData(GW, GH);
    img.data.set(iconArt.d);
    g.putImageData(img, 0, 0);
    return iconArt;
  }

  // ---------- 画布绘制（按设备像素，分辨率跟随窗口） ----------
  function metrics() {
    var rect = boot.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (rect.width * dpr > 2560) dpr = 2560 / rect.width;
    var st = stageEl.getBoundingClientRect();
    var u = st.width / 100;
    return {
      rect: rect, st: st, u: u, dpr: dpr,
      s: (u * dpr) / 19.2, // 设备像素 / 设计稿像素
      ox: st.left - rect.left,
      oy: st.top - rect.top,
    };
  }

  function drawBg(m) {
    var w = Math.round(m.rect.width * m.dpr), h = Math.round(m.rect.height * m.dpr);
    if (bgCanvas.width !== w) bgCanvas.width = w;
    if (bgCanvas.height !== h) bgCanvas.height = h;
    var g = bgCanvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    var s = m.s, main = theme.main, dot = theme.dot;

    // 点阵精灵球：7px 网格、3px 方点（设计稿尺寸），上亮下暗、边缘略亮；
    // 球心、半径、网格都随中央内容组按 --k 缩放（以舞台中心为基准）
    var K = bootScale();
    var cx = (m.ox + m.u * 50) * m.dpr;
    var cy = (m.oy + m.u * (28.125 + (22.86 - 28.125) * K)) * m.dpr;
    var R = 413 * s * K;
    var P = Math.max(2, Math.round(7 * s * K)), D = Math.max(1, Math.round(3 * s * K));
    var n = Math.ceil(R / P) + 1;
    for (var j = -n; j <= n; j++) {
      var y = cy + j * P;
      var ny = (y - cy) / R;
      if (Math.abs(ny) >= 1) continue;
      var belt = 17 * s * K; // 腰带留白（半高）
      if (Math.abs(y - cy) < belt) continue;
      var half = Math.sqrt(R * R - (y - cy) * (y - cy));
      var i0 = Math.ceil(-half / P), i1 = Math.floor(half / P);
      for (var i = i0; i <= i1; i++) {
        var x = cx + i * P;
        var nx = (x - cx) / R;
        var r = Math.sqrt(nx * nx + ny * ny);
        if (r > 1) continue;
        if (r < 0.15) continue; // 中心按钮留白
        // 上亮下暗：在腰带附近平滑过渡；径向基本不变，外圈与按钮环略亮
        var ts = clamp(((1 - ny) / 2 - 0.35) / 0.3, 0, 1);
        var k = 0.18 + 0.11 * ts * ts * (3 - 2 * ts);
        if (r > 0.955) k *= 1.08; // 外圈描边
        if (r > 0.15 && r < 0.2) k *= 1.15; // 按钮环
        g.fillStyle = 'rgba(' + dot[0] + ',' + dot[1] + ',' + dot[2] + ',' + clamp(k, 0, 1).toFixed(3) + ')';
        g.fillRect(Math.round(x - D / 2), Math.round(y - D / 2), D, D);
      }
    }

    // 星点
    var rnd = rng(theme.seed);
    var area = (w / s) * (h / s) / (1920 * 1080);
    var count = Math.round(92 * area);
    var stW = m.st.width * m.dpr, stH = m.st.height * m.dpr;
    var stX = m.ox * m.dpr, stY = m.oy * m.dpr;
    var unit = m.u * m.dpr;
    for (var q = 0; q < count; q++) {
      var sx = rnd() * w, sy = rnd() * h;
      var kindR = rnd(), a = 0.22 + rnd() * 0.55, col = rnd() < 0.6 ? '255,255,255' : main.join(',');
      // 图标、标题、进度条所在的中央区域不放星点（按中央内容组缩放后的实际范围留出）
      var lx = (sx - stX) / unit, ly = (sy - stY) / unit;
      if (lx > 37 && lx < 63 && ly > 17.5 && ly < 39) continue;
      if (kindR < 0.7) {
        var d = Math.max(1, Math.round((1 + rnd() * 1.2) * s));
        g.fillStyle = 'rgba(' + col + ',' + a.toFixed(3) + ')';
        g.fillRect(Math.round(sx), Math.round(sy), d, d);
      } else {
        var arm = Math.max(2, Math.round((kindR < 0.93 ? 3 + rnd() * 2 : 6 + rnd() * 2) * s));
        var th = Math.max(1, Math.round(1.2 * s));
        g.fillStyle = 'rgba(' + col + ',' + Math.min(1, a + 0.25).toFixed(3) + ')';
        var px0 = Math.round(sx), py0 = Math.round(sy);
        g.fillRect(px0 - arm, py0, arm * 2 + th, th);
        g.fillRect(px0, py0 - arm, th, arm * 2 + th);
        if (kindR >= 0.93) {
          var q2 = Math.max(1, Math.round(arm * 0.3));
          g.fillRect(px0 - q2, py0 - q2, q2 * 2 + th, q2 * 2 + th);
        }
      }
    }
    void stW; void stH;
  }

  function drawIcon(m) {
    if (!iconCanvas || !iconWrap) return;
    getIcon();
    var cell = Math.max(1, Math.round(4 * m.s)); // 每格 4 个设计像素，取整保证像素画不糊
    var w = GW * cell, h = GH * cell;
    if (iconCanvas.width !== w) { iconCanvas.width = w; iconCanvas.height = h; }
    var g = iconCanvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.drawImage(iconSmall, 0, 0, w, h);
    var cw = w / m.dpr, ch = h / m.dpr;
    // 画布按整数格取整后可能比设计稿略高；偏高时按底边对齐，避免压到标题
    var idealH = (GH * 4 * m.s) / m.dpr;
    iconCanvas.style.width = cw + 'px';
    iconCanvas.style.height = ch + 'px';
    iconCanvas.style.left = -cw / 2 + 'px';
    iconCanvas.style.top = (ch > idealH ? idealH / 2 - ch : -ch / 2) + 'px';
  }

  function drawLogo(m) {
    if (!logoCanvas) return;
    var w = Math.round(logoCanvas.clientWidth * m.dpr), h = Math.round(logoCanvas.clientHeight * m.dpr);
    if (!w || !h) return;
    if (logoCanvas.width !== w) logoCanvas.width = w;
    if (logoCanvas.height !== h) logoCanvas.height = h;
    var g = logoCanvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    var text = 'Pokémon';
    var fam = '"Arial Black", "Segoe UI Black", Impact, "Arial", sans-serif';
    var probe = 100;
    g.font = '900 ' + probe + 'px ' + fam;
    var mw = g.measureText(text).width || 1;
    var size = (probe * (w * 0.86)) / mw; // 字标宽度占画布 86%
    g.save();
    g.translate(w / 2, h / 2 + size * 0.36);
    g.transform(1, 0, -0.15, 1, 0, 0);
    g.font = '900 ' + size + 'px ' + fam;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    g.shadowColor = 'rgba(46, 110, 255, 0.55)';
    g.shadowBlur = size * 0.2;
    g.strokeStyle = '#0b2a8a';
    g.lineWidth = size * 0.3;
    g.strokeText(text, 0, 0);
    g.shadowBlur = 0;
    g.strokeStyle = '#071a5e';
    g.lineWidth = size * 0.26;
    g.strokeText(text, 0, 0);
    g.strokeStyle = '#2f63dc';
    g.lineWidth = size * 0.15;
    g.strokeText(text, 0, 0);
    var grad = g.createLinearGradient(0, -size * 0.74, 0, 0);
    grad.addColorStop(0, '#fff8a8');
    grad.addColorStop(0.5, '#ffd21e');
    grad.addColorStop(1, '#f0a200');
    g.fillStyle = grad;
    g.fillText(text, 0, 0);
    g.restore();
  }

  var raf = 0;
  function drawAll() {
    raf = 0;
    var m = metrics();
    if (!m) return;
    drawBg(m);
    drawIcon(m);
    drawLogo(m);
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(drawAll); }

  // ---------- 标题故障字 ----------
  (function buildTitle() {
    if (!titleEl) return;
    var text = titleEl.getAttribute('data-text') || (titleEl.textContent || '').trim();
    if (!text) return;
    titleEl.setAttribute('aria-label', text);
    while (titleEl.firstChild) titleEl.removeChild(titleEl.firstChild);
    // 把标题切成几条横带分别绘制，其中两条横带整体水平错位，形成故障切片
    var CUTS = [0, 26, 34, 59, 65, 100];
    var SHIFT = { 1: -0.208, 3: 0.182 };
    function layer(cls, a, h, dx) {
      var el = document.createElement('span');
      el.className = cls;
      el.setAttribute('aria-hidden', 'true');
      el.style.setProperty('--a', a + '%');
      el.style.setProperty('--h', h + '%');
      el.style.setProperty('--dx', 'calc(var(--u) * ' + dx + ')');
      ['bt-w', 'bt-c', 'bt-r'].forEach(function (c) {
        var s = document.createElement('span');
        s.className = c;
        s.textContent = text;
        el.appendChild(s);
      });
      return el;
    }
    for (var i = 0; i < CUTS.length - 1; i++) {
      titleEl.appendChild(layer(i === 0 ? 'bt bt-b' : 'bt', CUTS[i], CUTS[i + 1] - CUTS[i], SHIFT[i] || 0));
    }
  })();

  // ---------- 分段进度条 ----------
  var SEGS = 50;
  // 17 个色标（红 → 橙 → 黄 → 绿 → 青 → 蓝 → 紫 → 品红），按效果图里已填充段的颜色取样
  var RAINBOW = [
    [235, 86, 101], [240, 115, 81], [242, 143, 67], [244, 175, 80], [245, 212, 103],
    [215, 231, 115], [155, 235, 126], [109, 235, 145], [86, 229, 187], [71, 223, 233],
    [68, 200, 242], [73, 171, 244], [93, 143, 242], [124, 120, 242], [155, 101, 240],
    [193, 98, 230], [236, 94, 223],
  ];
  var segNodes = [];
  if (segsEl) {
    for (var i = 0; i < SEGS; i++) {
      var node = document.createElement('i');
      segsEl.appendChild(node);
      segNodes.push(node);
    }
  }
  function rainbow(t) {
    var x = clamp(t, 0, 1) * (RAINBOW.length - 1);
    var i = Math.floor(x), f = x - i;
    return mix(RAINBOW[i], RAINBOW[Math.min(i + 1, RAINBOW.length - 1)], f);
  }
  var lastFilled = -1;
  function setProgress(p) {
    p = clamp(p, 0, 1);
    var filled = Math.round(p * SEGS);
    if (filled !== lastFilled) {
      lastFilled = filled;
      for (var i = 0; i < SEGS; i++) {
        if (i < filled) {
          segNodes[i].className = 'on';
          segNodes[i].style.backgroundColor = rgb(rainbow(filled > 1 ? i / (filled - 1) : 0));
        } else {
          segNodes[i].className = '';
          segNodes[i].style.backgroundColor = '';
        }
      }
      // 雾光宽度 = 已填充段的右边缘（每段占条宽 2%，减去段后 3px 的缝）+ 两端各 12px 的淡出；
      // 还没有已填充段时整条收成 0 宽
      if (glowEl) {
        glowEl.style.setProperty('--p', filled > 0 ? 'calc(' + filled * 2 + '% - var(--u) * 0.1563)' : 'calc(var(--u) * -1.25)');
      }
    }
    if (pctEl) pctEl.textContent = Math.round(p * 100) + '%';
  }
  function readProgress() {
    if (!fillEl) return;
    var v = parseFloat(fillEl.style.width);
    setProgress(isNaN(v) ? 0 : v / 100);
  }
  if (fillEl && window.MutationObserver) {
    new MutationObserver(readProgress).observe(fillEl, { attributes: true, attributeFilter: ['style'] });
  }
  readProgress();

  // ---------- 闪烁的星（DOM，随机位置，避开中央内容） ----------
  (function buildTwinkles() {
    if (!stageEl) return;
    var rnd = rng(theme.seed + 77);
    var made = 0, guard = 0;
    while (made < 12 && guard++ < 400) {
      var x = 3 + rnd() * 94, y = 3 + rnd() * 50;
      if (x > 37 && x < 63 && y > 17.5 && y < 39) continue;
      var el = document.createElement('i');
      el.className = 'boot-tw';
      el.style.left = 'calc(var(--u) * ' + x.toFixed(2) + ')';
      el.style.top = 'calc(var(--u) * ' + y.toFixed(2) + ')';
      el.style.setProperty('--sz', (0.34 + rnd() * 0.42).toFixed(2));
      el.style.setProperty('--dur', (2.4 + rnd() * 2.6).toFixed(2) + 's');
      el.style.setProperty('--dl', (-rnd() * 5).toFixed(2) + 's');
      if (rnd() < 0.45) el.style.setProperty('--c', 'rgb(' + theme.main.join(',') + ')');
      stageEl.appendChild(el);
      made++;
    }
  })();

  // ---------- 启动 / 尺寸变化 / 收场 ----------
  drawAll();
  window.addEventListener('resize', schedule);
  if (window.ResizeObserver) new ResizeObserver(schedule).observe(boot);

  // 遮罩收起后释放画布内存（牌局加 .done，图鉴 / 藏馆加 .is-done）。
  // 重新显示（show）时把代次 +1：还在排队的释放作废，画布由 drawAll() 重画。
  var gen = 0;
  var released = false;
  if (window.MutationObserver) {
    new MutationObserver(function () {
      if (released) return;
      var c = boot.className;
      if (!/\b(done|is-done|hidden)\b/.test(c)) return;
      released = true;
      var g = ++gen;
      setTimeout(function () {
        if (g !== gen) return;
        [bgCanvas, iconCanvas, logoCanvas].forEach(function (cv) { if (cv) { cv.width = 0; cv.height = 0; } });
      }, 1600);
    }).observe(boot, { attributes: true, attributeFilter: ['class'] });
  }

  // ---------- 对外接口（页面脚本 / 宿主用） ----------
  // 进度条的数据源仍是 #bootFill / #bootBar 的宽度：页面脚本照旧写 style.width。
  // 下面这组给「嵌入模式」和「再开一次」用：write 写进度，show 无动画地重新亮出，
  // hide 收起（fast 用更短的淡出），replay 把进度条从头快速走到满再收起。
  function write(p) {
    p = clamp(p, 0, 1);
    if (fillEl) fillEl.style.width = (p * 100).toFixed(1) + '%';
    setProgress(p);
  }
  var replayRaf = 0;
  function stopReplay() {
    if (replayRaf) { cancelAnimationFrame(replayRaf); replayRaf = 0; }
  }
  function show() {
    stopReplay();
    gen++;
    released = false;
    boot.classList.remove('is-done', 'done', 'hidden', 'is-fast');
    boot.classList.add('is-instant');
    drawAll();
    // 两帧后再恢复过渡：先无动画地亮出来，之后的收起才走淡出
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { boot.classList.remove('is-instant'); });
    });
  }
  function hide(fast) {
    stopReplay();
    boot.classList.remove('is-instant');
    if (fast) boot.classList.add('is-fast');
    boot.classList.add('is-done');
  }
  function replay(ms) {
    show();
    write(0);
    return new Promise(function (resolve) {
      var t0 = performance.now();
      var step = function (now) {
        var k = clamp((now - t0) / ms, 0, 1);
        write(1 - (1 - k) * (1 - k));
        if (k < 1) { replayRaf = requestAnimationFrame(step); return; }
        replayRaf = 0;
        hide(true);
        resolve();
      };
      replayRaf = requestAnimationFrame(step);
    });
  }
  var api = {
    el: boot,
    write: write,
    show: show,
    hide: hide,
    replay: replay,
    isDone: function () { return /\b(done|is-done|hidden)\b/.test(boot.className); },
  };
  boot.__pkBoot = api;
  return api;
  } // createBoot

  global.PKBoot = { create: createBoot };

  // 独立页面：脚本紧跟在 #boot 之后执行，直接接管页面自己的加载界面
  var own = document.getElementById('boot');
  if (own) createBoot(document, own);
})(window);
