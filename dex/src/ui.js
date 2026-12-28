// UI：信息面板、字幕条打字机、底部圆形阵列
import { strengthOf, strengthLabel } from '../../src/lib/strength.js';

const TYPE_COLOR = {
  '一般': '#9a9a9a', '火': '#ff7b3d', '水': '#3d9bff', '电': '#f8d030', '草': '#58c96a',
  '冰': '#7fd8e8', '格斗': '#c03028', '毒': '#a040a0', '地面': '#e0c068', '飞行': '#8898f8',
  '超能力': '#f85888', '虫': '#a8b820', '岩石': '#b8a038', '幽灵': '#705898', '龙': '#7038f8',
  '恶': '#705848', '钢': '#b8b8d0', '妖精': '#f0a8d8',
};

const GEN_ROMAN = {
  'generation-i': 'I', 'generation-ii': 'II', 'generation-iii': 'III', 'generation-iv': 'IV',
  'generation-v': 'V', 'generation-vi': 'VI', 'generation-vii': 'VII', 'generation-viii': 'VIII',
  'generation-ix': 'IX',
};

const STAT_LABEL = [
  ['hp', 'HP'], ['atk', 'ATK'], ['def', 'DEF'],
  ['spa', 'SPA'], ['spd', 'SPD'], ['spe', 'SPE'],
];

const pad = (n) => String(n).padStart(4, '0');

const mod = (v, n) => ((v % n) + n) % n;
// 循环域上的最短环差：结果落在 [-n/2, n/2)，首尾相接
const wrapDiff = (d, n) => mod(d + n / 2, n) - n / 2;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class UI {
  // root：独立页面是 document，嵌在牌局页里时是子页的 ShadowRoot（所有 DOM 查找都限定在它里面）
  constructor(data, { onPick, root = document }) {
    this.data = data;
    this.onPick = onPick;
    this.root = root;
    const $ = (id) => root.querySelector(`#${id}`);
    // 页面级 CSS 变量（--cur / --cur2）写在哪里：独立页写 <html>，嵌入时写宿主元素
    this.scopeEl = root === document ? document.documentElement : root.host;
    this.deck = $('deck');
    this.ring = $('dialRing');
    this.dialName = $('dialName');
    this.arc = $('dialArc');
    this.hudIndex = $('hudIndex');
    this.hudTier = $('hudTier');
    this.hudGen = $('hudGen');
    this.phone = !!globalThis.__PK_MOBILE_LANDSCAPE;
    this.panels = new Array(data.length);
    this.items = [];
    this.typer = null;
    this.active = -1;
    this.dialPos = null;

    if (!this.phone) this.data.forEach((_, index) => this._buildPanel(index));
    this._buildDial();
    this._buildRuler();
    this.layout();
  }

  _buildRuler() {
    this.ruler = this.root.querySelector('#hudRuler');
    this.ticks = [];
    if (!this.ruler) return;
    this.data.forEach((d, i) => {
      const t = el('i');
      if (i % 10 === 0) t.classList.add('is-major');
      this.ruler.append(t);
      this.ticks.push(t);
    });
    this.ruler.append(el('span', 'ruler-label', 'ARCHIVE INDEX'));
  }

  _buildPanel(i) {
      const d = this.data[i];
      const p = el('section', 'panel');

      // ---- 左：名称 ----
      const left = el('div', 'col-left');
      const no = el('div', 'no-line');
      no.append(el('span', null, 'NO.'), el('span', 'no', '#' + pad(d.num)));
      no.append(el('span', null, 'GEN ' + (GEN_ROMAN[d.generation] || '—')));
      left.append(no);

      left.append(el('h1', 'name-zh', d.name_zh || d.name_en));
      left.append(el('div', 'name-en', d.name_en));
      left.append(el('div', 'name-rule'));

      const types = el('div', 'types');
      (d.types_zh || []).forEach((t) => {
        const chip = el('span', 'type-chip');
        const dot = el('i');
        dot.style.setProperty('--tc', TYPE_COLOR[t] || '#fff');
        chip.append(dot, document.createTextNode(t));
        types.append(chip);
      });
      left.append(types);

      const kv = el('dl', 'kv');
      const addKv = (k, v) => {
        if (!v) return;
        kv.append(el('dt', null, k), el('dd', null, v));
      };
      addKv('分类', [d.genus_zh, d.category].filter(Boolean).join(' · '));
      addKv('身高', [d.height_m ? `${d.height_m} m` : null, d.height].filter(Boolean).join(' · '));
      addKv('体重', [d.weight_kg ? `${d.weight_kg} kg` : null, d.weight].filter(Boolean).join(' · '));
      addKv('特性', (d.abilities_zh || d.abilities || []).join(' / '));
      // 斗地主实力：1~5 星，由稀有度 / 进化阶段 / 神兽 / 体型 / 种族值算出
      addKv('斗地主实力', strengthLabel(strengthOf(d).stars));
      left.append(kv);

      // ---- 右：种族值 ----
      const right = el('div', 'col-right');
      right.append(el('div', 'sec-title', 'BASE STATS'));
      const stats = el('div', 'stats');
      const fills = [];
      STAT_LABEL.forEach(([key, label]) => {
        const row = el('div', 'stat');
        const track = el('span', 'track');
        const fill = el('i', 'fill');
        track.append(fill);
        const v = d.stats ? d.stats[key] : null;
        row.append(el('span', 'k', label), track, el('span', 'v', v ?? '—'));
        stats.append(row);
        fills.push({ fill, v: v ?? 0 });
      });
      right.append(stats);

      if (d.ability_info && d.ability_info.length) {
        right.append(el('div', 'sec-title', 'ABILITY'));
        const ab = el('div', 'abilities');
        d.ability_info.slice(0, 2).forEach((a) => {
          const row = el('div', 'ab');
          row.append(el('b', null, a.name_zh || a.name), el('span', null, a.desc_zh || a.desc || ''));
          ab.append(row);
        });
        right.append(ab);
      }

      if (d.weaknesses_zh && d.weaknesses_zh.length) {
        right.append(el('div', 'sec-title', 'WEAKNESS'));
        const wk = el('div', 'weak');
        d.weaknesses_zh.forEach((w) => wk.append(el('span', null, w)));
        right.append(wk);
      }

      // ---- 字幕条 ----
      const sub = el('div', 'subtitle');
      sub.append(el('span', 'sub-tag', 'POKÉDEX ENTRY'));
      const subText = el('span', 'sub-text');
      sub.append(subText, el('span', 'caret'));

      const hint = el('div', 'scroll-hint');
      hint.append(el('span', null, 'SCROLL'), el('i', 'bar'));

      p.append(left, right, sub, hint);
      this.deck.append(p);
      if (this.geom) p.style.height = this.geom.H + 'px';
      this.panels[i] = { root: p, subText, fills, data: d };
  }

  _buildDial() {
    // 辉光单独放一层，垫在所有格子下面：相邻格子的光晕不能盖到别人的格子上（会把格子洗灰）
    this.glowLayer = el('div', 'dial-glows');
    this.ring.append(this.glowLayer);
    this.glows = [];
    this.data.forEach((d, i) => {
      const b = el('button', 'dial-item');
      b.type = 'button';
      b.setAttribute('aria-label', `${d.name_zh || d.name_en}`);
      const c = d.color || '#8a93a8';
      const c2 = d.color2 || '#3ea0ff';
      // 角色色调：格子背景与辉光都用它
      b.style.setProperty('--c', c);
      b.style.setProperty('--c2', c2);
      const tile = el('span', 'dial-tile');
      b.append(tile);
      // 辉光层：内容就是这格自己在发光（同样的配色 + 同一张立绘），整体模糊后垫在所有格子下面。
      // 立绘地址必须换成绝对地址：写在自定义属性里的相对 url() 会按样式表所在目录解析（/src/），会 404
      const icon = globalThis.__PK_MOBILE_LANDSCAPE && d.image
        ? '/mobile/thumbs/' + String(d.num).padStart(4, '0') + '.webp' : d.image;
      if (!this.phone) {
      const imgUrl = icon ? `url("${new URL(icon, document.baseURI).href}")` : null;
      const wide = el('i', 'dial-glow');
      const tight = el('i', 'dial-glow dial-glow-tight');
      for (const g of [wide, tight]) {
        g.style.setProperty('--c', c);
        g.style.setProperty('--c2', c2);
        if (imgUrl) g.style.setProperty('--img', imgUrl);
        if (!globalThis.__PK_MOBILE_LANDSCAPE || g === wide) this.glowLayer.append(g);
      }
      this.glows.push({ wide, tight });
      } else b.classList.add('is-off');
      if (d.image) {
        const img = new Image();
        img.loading = 'lazy';
        img.alt = '';
        if (globalThis.__PK_MOBILE_LANDSCAPE) {
          img.decoding = 'async';
          img.onerror = () => {
            img.onerror = null;
            img.src = '/mobile/art/' + String(d.num).padStart(4, '0') + '.webp';
          };
        }
        img.src = icon;
        tile.append(img);
      }
      b.addEventListener('click', () => this.onPick(i));
      this.ring.append(b);
      this.items.push(b);
    });
  }

  layout() {
    const H = window.innerHeight;
    const W = window.innerWidth;
    const R = Math.max(180, Math.min(H * 0.29, 320, W * 0.38));
    const step = (17.5 * Math.PI) / 180;              // 相邻两格的夹角（收窄后更密）
    const chord = 2 * R * Math.sin(step / 2);          // 相邻两格圆心距
    // 圆心距（间距）不动，只把格子本身缩到 0.8 倍：格子之间留出更宽的缝，光晕正好漫进去
    const baseItem = Math.max(52, Math.round(chord * 0.92));
    const item = Math.max(42, Math.round(baseItem * 0.8));
    // 圆心在视口底边下方：.dial 原点 = 视口底边中点，所以这里用相对底边的坐标。
    // 圆弧位置按缩之前的格宽算，阵列不会因为格子变小而整体下沉
    const centerY = Math.round(baseItem * 0.42);
    this.geom = { R, item, step, centerY, H, span: 1.5 };
    this.panels.forEach((p) => {
      p.root.style.height = `${H}px`;
    });
    this.items.forEach((b) => b.style.setProperty('--item', item + 'px'));
    this.glows.forEach(({ wide, tight }) => {
      wide.style.setProperty('--item', item + 'px');
      tight.style.setProperty('--item', item + 'px');
    });
    const center = this.root.querySelector('.dial-center');
    if (center) center.style.top = `${-Math.round(H * 0.075)}px`;
    if (this.arc) {
      this.arc.style.width = this.arc.style.height = `${R * 2}px`;
      this.arc.style.transform = `translate3d(${-R}px, ${centerY - R}px, 0)`;
    }
  }

  // 圆形阵列：绕圆心滚动，最上面那格 = 当前宝可梦；首尾相接（#50 旁边就是 #1）
  updateDial(pos, dt = 0.016) {
    if (globalThis.__PK_MOBILE_LANDSCAPE && this.lastGeometry === this.geom &&
        this.dialPos != null && Math.abs(wrapDiff(this.dialPos - pos, this.items.length)) < 0.0001) return;
    this.lastGeometry = this.geom;
    const { R, step, centerY, span } = this.geom;
    const N = this.items.length;
    // 阵列自己带一点惯性：比模型慢半拍才停，转起来更顺、不会一格一格地跳
    if (this.dialPos === null || this.dialPos === undefined) this.dialPos = pos;
    const dd = wrapDiff(pos - this.dialPos, N);
    this.dialPos = mod(this.dialPos + dd * (1 - Math.exp(-dt * 11)), N);
    const p = this.dialPos;
    for (let i = 0; i < N; i++) {
      const b = this.items[i];
      const g = this.glows[i];
      const th = wrapDiff(i - p, N) * step;
      const ad = Math.abs(th);
      if (ad > span) {
        if (globalThis.__PK_MOBILE_LANDSCAPE && b.style.opacity === '0') continue;
        if (b.style.opacity !== '0') b.style.opacity = '0';
        b.style.pointerEvents = 'none';
        b.classList.add('is-off');
        b.classList.remove('is-current');
        if (!g) continue;
        g.wide.classList.add('is-off');
        g.tight.classList.add('is-off');
        g.wide.classList.remove('is-current');
        g.tight.classList.remove('is-current');
        continue;
      }
      const x = R * Math.sin(th);
      const y = centerY - R * Math.cos(th);
      const k = 1 - ad / span;
      const scale = 0.7 + 0.3 * Math.pow(k, 0.7);
      const tf = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${((th * 180) / Math.PI).toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      const op = Math.pow(k, 0.55).toFixed(3);
      const cur = ad < step * 0.5;
      b.style.transform = tf;
      b.style.opacity = op;
      b.style.pointerEvents = 'auto';
      b.classList.remove('is-off');
      b.classList.toggle('is-current', cur);
      // 辉光层跟着格子一起转、一起淡出
      if (!g) continue;
      for (const gl of [g.wide, g.tight]) {
        gl.style.transform = tf;
        gl.style.opacity = op;
        gl.classList.remove('is-off');
        gl.classList.toggle('is-current', cur);
      }
    }
  }

  // 信息面板：同样按环差排布，滚过 #50 之后接着就是 #1
  updateDeck(pos) {
    const N = this.panels.length;
    const H = this.geom.H;
    if (this.phone) {
      // Only the active panel has content on screen. Avoid retaining 51 full
      // viewports of text, grids and transforms behind the foreground.
      if (this.panelPos === pos && this.panelHeight === H && this.panelId === this.active) return;
      this.panelPos = pos;
      this.panelHeight = H;
      this.panelId = this.active;
      const p = this.panels[this.active];
      if (p) p.root.style.transform = 'translateY(' + (wrapDiff(this.active - pos, N) * H).toFixed(2) + 'px)';
      return;
    }
    for (let i = 0; i < N; i++) {
      const p = this.panels[i];
      const d = wrapDiff(i - pos, N);
      if (Math.abs(d) > 1.2) {
        if (p.shown !== false) { p.root.style.visibility = 'hidden'; p.shown = false; }
        continue;
      }
      if (p.shown !== true) { p.root.style.visibility = 'visible'; p.shown = true; }
      p.root.style.transform = `translate3d(0, ${(d * H).toFixed(2)}px, 0)`;
    }
  }

  activate(index) {
    if (index === this.active) return;
    if (this.phone) {
      if (this.active >= 0) {
        const old = this.panels[this.active];
        old?.root.remove();
        if (globalThis.__PK_IOS && old) {
          const cache = this.recent ??= new Map();
          cache.set(this.active, old);
          if (cache.size > 4) cache.delete(cache.keys().next().value);
        }
        delete this.panels[this.active];
      }
      const saved = this.recent?.get(index);
      if (saved) {
        this.recent.delete(index);
        saved.root.style.height = this.geom.H + 'px';
        this.panels[index] = saved;
        this.deck.append(saved.root);
      } else this._buildPanel(index);
    }
    this.active = index;
    const d = this.data[index];
    this.panels.forEach((p, i) => p.root.classList.toggle('is-active', i === index));

    const panel = this.panels[index];
    panel.fills.forEach(({ fill, v }) => {
      fill.style.width = '0%';
      requestAnimationFrame(() => {
        fill.style.width = Math.min(100, (v / 200) * 100).toFixed(1) + '%';
      });
    });

    this.hudIndex.textContent = `${String(index + 1).padStart(2, '0')}/${String(this.data.length).padStart(2, '0')}`;
    const tier = d.tier || 'M';
    this.hudTier.textContent = `${tier} ×${d.scale || { S: 1, M: 2, L: 3 }[tier] || 2}`;
    this.hudGen.textContent = GEN_ROMAN[d.generation] || '—';
    this.ticks.forEach((t, i) => t.classList.toggle('is-current', i === index));
    const src = this.root.querySelector('#hudSrc');
    if (src) src.textContent = d.model ? 'MODEL' : 'ARTWORK';
    this.dialName.textContent = `${d.name_zh || d.name_en} · ${d.name_en}`;
    // 当前角色的色调：给阵列圆环、顶部刻度尺用
    const dial = this.root.querySelector('#dial');
    if (dial) {
      dial.style.setProperty('--cur', d.color || '#ff9a3c');
      dial.style.setProperty('--cur2', d.color2 || '#3ea0ff');
    }
    this.scopeEl.style.setProperty('--cur', d.color || '#ff9a3c');
    this.scopeEl.style.setProperty('--cur2', d.color2 || '#3ea0ff');

    this._type(panel.subText, d.desc_zh || d.desc || '');
  }

  _type(node, text) {
    if (this.typer) clearInterval(this.typer);
    node.textContent = '';
    let i = 0;
    const step = () => {
      if (i >= text.length) {
        clearInterval(this.typer);
        this.typer = null;
        return;
      }
      i += 1;
      node.textContent = text.slice(0, i);
    };
    step();
    this.typer = setInterval(step, 22);
  }
}
