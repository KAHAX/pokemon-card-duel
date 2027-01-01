// DOM 界面：信息区、参数面板、提示
import { RARITY, typeInfo, rankList } from './data.js';
import { SETTING_DEFS } from './card.js?v=49';
import { makeLogoCanvas } from './frames.js?v=44';
import { strengthOf, strengthLabel } from './strength.js';

function h(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

const STAT_LABELS = [
  ['hp', 'HP'],
  ['atk', '攻击'],
  ['def', '防御'],
  ['spa', '特攻'],
  ['spd', '特防'],
  ['spe', '速度'],
];

export class UI {
  constructor(app) {
    this.app = app;
    // 所有 DOM 查找都限定在子页自己的 root 里：独立页面是 document，嵌入时是 ShadowRoot
    const $ = (id) => app.root.querySelector(`#${id}`);
    // 状态类（is-ready / is-focus / is-sub / is-hidden / is-panel / is-binder）挂在哪里：
    // 独立页面是 <body>，嵌在牌局页里时是宿主元素
    this.body = app.root === document ? document.body : app.root.host;
    // 页面级 CSS 变量（--accent）写在哪里：独立页写 <html>，嵌入时写宿主元素
    this.scopeEl = app.root === document ? document.documentElement : app.root.host;
    this.el = {
      owned: $('owned'),
      btnPack: $('btnPack'),
      btnBack: $('btnBack'),
      info: $('info'),
      infoIndex: $('infoIndex'),
      infoCount: $('infoCount'),
      infoName: $('infoName'),
      infoEn: $('infoEn'),
      infoGenus: $('infoGenus'),
      infoTags: $('infoTags'),
      infoFlavor: $('infoFlavor'),
      infoStats: $('infoStats'),
      hint: $('hint'),
      hintText: $('hintText'),
      btnPanel: $('btnPanel'),
      btn3d: $('btn3d'),
      panel: $('panel'),
      panelBody: $('panelBody'),
      btnReset: $('btnReset'),
      btnSaveParams: $('btnSaveParams'),
      paramState: $('paramState'),
      btnBinder: $('btnBinder'),
      btnCollect: $('btnCollect'),
      summarySub: $('summarySub'),
      boot: $('boot'),
      bootFill: $('bootFill'),
      bootText: $('bootText'),
      flash: $('flash'),
      packHint: $('packHint'),
      packBadge: $('packBadge'),
      packSummary: $('packSummary'),
      btnRevealAll: $('btnRevealAll'),
      btnAgain: $('btnAgain'),
      btnDone: $('btnDone'),
    };
    this.segButtons = [];
    this.rankButtons = [];
    this.rankSeg = null;
    this._rankKey = '';
    this.rows = new Map();
    this._typers = new Map();
    this._buildPanel();
    this._installLogo();
  }

  // 顶栏与加载界面的 Logo：与卡背同一个字标画法
  _installLogo() {
    try {
      const url = makeLogoCanvas().toDataURL('image/png');
      for (const id of ['brandLogo', 'bootLogo']) {
        const el = this.app.root.querySelector(`#${id}`);
        if (el) el.style.backgroundImage = `url(${url})`;
      }
    } catch { /* 画布不可用时留空，不影响功能 */ }
  }

  // 打字机：逐字显示，切换内容时自动打断上一次的动画
  type(el, text, speed = 16) {
    if (!el) return;
    const prev = this._typers.get(el);
    if (prev) cancelAnimationFrame(prev);
    this._typers.delete(el);
    if (!text) {
      el.textContent = '';
      return;
    }
    el.textContent = '';
    let i = 0;
    let last = performance.now();
    const step = (now) => {
      if (now - last >= speed) {
        last = now;
        i = Math.min(text.length, i + 1);
        el.textContent = text.slice(0, i);
      }
      if (i < text.length) this._typers.set(el, requestAnimationFrame(step));
      else this._typers.delete(el);
    };
    this._typers.set(el, requestAnimationFrame(step));
  }

  _buildPanel() {
    const { panelBody } = this.el;
    panelBody.innerHTML = '';
    panelBody.appendChild(h('div', 'group-title', '稀有度'));
    const seg = h('div', 'seg');
    RARITY.forEach((r, i) => {
      const b = h('button');
      b.type = 'button';
      b.innerHTML = `<b>${r.key}</b><i>${r.name}</i>`;
      b.addEventListener('click', () => this.app.setRarityOverride(i, false));
      seg.appendChild(b);
      this.segButtons.push(b);
    });
    const shinyBtn = h('button', 'seg-shiny');
    shinyBtn.type = 'button';
    shinyBtn.innerHTML = '<b>✦ 闪光</b><i>闪光 UR · 仅聚焦预览</i>';
    shinyBtn.addEventListener('click', () => this.app.setRarityOverride(3, true));
    seg.appendChild(shinyBtn);
    this.shinyButton = shinyBtn;
    panelBody.appendChild(seg);

    // 斗地主编号：按当前稀有度给出该档的编号（N/R 八个、SR 五个、UR 两个）
    panelBody.appendChild(h('div', 'group-title', '编号'));
    this.rankSeg = h('div', 'seg seg-rank');
    panelBody.appendChild(this.rankSeg);

    const groups = { craft: '工艺', space: '空间与描边', light: '光照与风格', layer: '视差图层' };
    for (const [g, title] of Object.entries(groups)) {
      panelBody.appendChild(h('div', 'group-title', title));
      for (const def of SETTING_DEFS.filter((d) => d.group === g)) {
        const row = h('div', 'row');
        const top = h('div', 'row-top');
        const min = def.min ?? 0;
        // raw 参数（图层缩放 / 深度）没有开关，数值直接生效
        const sw = def.raw ? null : h('input', 'switch');
        if (sw) {
          sw.type = 'checkbox';
          sw.id = `sw-${def.key}`;
        }
        const label = h('label', null, def.label);
        if (sw) label.htmlFor = sw.id;
        const out = h('output');
        const range = h('input', 'range');
        range.type = 'range';
        range.min = String(min);
        range.max = String(def.max);
        range.step = '0.01';
        range.setAttribute('aria-label', def.raw ? def.label : `${def.label} 强度`);
        if (sw) top.append(sw);
        top.append(label, out);
        row.append(top, range);
        panelBody.appendChild(row);
        const sync = (s) => {
          if (sw) sw.checked = s.on;
          range.value = String(s.value);
          out.textContent = s.on ? s.value.toFixed(2) : '关';
          range.style.setProperty('--p', `${((s.value - min) / (def.max - min)) * 100}%`);
          row.classList.toggle('is-off', !s.on);
        };
        if (sw) {
          sw.addEventListener('change', () => {
            this.app.setSetting(def.key, { on: sw.checked });
          });
        }
        range.addEventListener('input', () => {
          const value = parseFloat(range.value);
          this.app.setSetting(def.key, def.raw ? { value } : { value, on: true });
        });
        this.rows.set(def.key, { sync, sw, range });
      }
    }
  }

  syncSettings(settings) {
    for (const [key, row] of this.rows) row.sync(settings[key]);
  }

  syncRarity(rarity, allowed, shiny = false) {
    const isShiny = rarity === 3 && !!shiny;
    this.segButtons.forEach((b, i) => {
      b.classList.toggle('on', i === rarity && !isShiny);
      // 大体型 / 小体型神兽没有 N、R：不可选的档直接禁用
      b.disabled = !!allowed && !allowed.includes(i);
    });
    if (this.shinyButton) {
      this.shinyButton.classList.toggle('on', isShiny);
      this.shinyButton.disabled = !!allowed && !allowed.includes(3);
    }
  }

  // 编号按钮按当前稀有度重建，再点亮当前编号
  syncRank(rank, list = rankList(0)) {
    if (!this.rankSeg) return;
    const key = list.join('|');
    if (key !== this._rankKey) {
      this._rankKey = key;
      this.rankSeg.innerHTML = '';
      this.rankButtons = list.map((r) => {
        const b = h('button');
        b.type = 'button';
        if (globalThis.__PK_MOBILE_LANDSCAPE && (r === '日' || r === '月')) {
          const icon = new Image(28, 28);
          icon.src = '/assets/rank/' + (r === '日' ? 'joker-big.png' : 'joker-small.png');
          icon.alt = r === '日' ? '大王' : '小王';
          b.append(icon);
        } else b.innerHTML = `<b>${r}</b>`;
        b.addEventListener('click', () => this.app.setRankOverride(r));
        this.rankSeg.appendChild(b);
        return b;
      });
    }
    this.rankButtons.forEach((b, i) => b.classList.toggle('on', list[i] === rank));
  }

  sync3d(on) {
    const b = this.el.btn3d;
    if (!b) return;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? '转回平面' : '转为 3D';
  }

  setInfo(card, rarity, count, shiny = false, rank = null) {
    const e = this.el;
    const ease = 'cubic-bezier(.2,.8,.2,1)';
    e.infoIndex.textContent = String(card.index + 1).padStart(2, '0');
    e.infoCount.textContent = count ? `已获得 ×${count}` : '';
    this.type(e.infoName, card.name, 18);
    e.infoEn.textContent = card.nameEn;
    e.infoGenus.textContent = card.genus;
    this.type(e.infoFlavor, card.flavor, 11);
    // 切卡时名称轻轻上滑入场（打字机同时在逐字出字）
    e.infoName.animate(
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 460, easing: ease },
    );
    e.infoTags.innerHTML = '';
    for (const t of card.types) {
      const tag = h('span', 'tag');
      tag.style.setProperty('--c', typeInfo(t.en).color);
      tag.innerHTML = `<i></i>${t.zh}`;
      e.infoTags.appendChild(tag);
    }
    const r = RARITY[rarity];
    const isShiny = rarity === 3 && !!shiny;
    const rt = h('span', 'tag rarity', `${r.key} · ${r.name}`);
    rt.style.setProperty('--c', r.color);
    e.infoTags.appendChild(rt);
    if (isShiny) {
      e.infoTags.appendChild(h('span', 'tag rarity is-shiny', '闪光'));
    }
    // 斗地主实力（按基础稀有度算，不随这里切换显示的稀有度变化）
    e.infoTags.appendChild(h('span', 'tag power', strengthLabel(strengthOf(card).stars)));
    // 标签逐个错峰入场
    [...e.infoTags.children].forEach((tag, k) => {
      tag.animate(
        [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
        { duration: 420, delay: 70 * k, easing: ease, fill: 'backwards' },
      );
    });
    e.infoStats.innerHTML = '';
    const bars = [];
    for (const [key, label] of STAT_LABELS) {
      const v = card.stats[key];
      const s = h('div', 'stat');
      // 条子先从 0 起，下一帧再推到真实值：切卡时能看到六维依次展开
      s.innerHTML = `<span>${label}</span><b>${v}</b><u><s style="--v:0%"></s></u>`;
      e.infoStats.appendChild(s);
      bars.push([s.querySelector('s'), `${Math.min(100, (v / 160) * 100)}%`]);
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      bars.forEach(([el, v], k) => {
        if (!el.isConnected) return;
        el.style.transitionDelay = `${60 * k}ms`;
        el.style.setProperty('--v', v);
      });
    }));
  }

  setOwned(count, total) {
    this.el.owned.innerHTML = `<b>${count}</b><span>/ ${total}</span>`;
  }

  setHint(text) {
    this.type(this.el.hintText, text, 14);
  }

  setMode(mode, panelOpen) {
    const b = this.body;
    b.classList.toggle('is-focus', mode === 'focus');
    b.classList.toggle('is-sub', mode !== 'gallery');
    b.classList.toggle('is-hidden', mode === 'pack');
    b.classList.toggle('is-panel', mode === 'focus' && panelOpen);
    this.el.btnPanel.setAttribute('aria-expanded', String(panelOpen));
    this.el.btnPanel.textContent = panelOpen ? '收起参数' : '参数面板';
  }

  setAccent(color) {
    this.scopeEl.style.setProperty('--accent', color);
  }

  progress(p, text) {
    this.el.bootFill.style.width = `${Math.round(p * 100)}%`;
    if (text) this.type(this.el.bootText, text, 12);
  }

  // 界面元素依次浮起：展厅加载完就加（加载界面由调用方收起）
  setReady() {
    this.body.classList.add('is-ready');
  }

  bootDone() {
    const boot = this.app.boot;
    if (boot) boot.hide();
    else this.el.boot.classList.add('is-done');
    this.setReady();
  }

  bootError(text) {
    this.el.bootText.textContent = text;
  }

  flash(strength = 0.8, color = '255,255,255', ms = 520) {
    const f = this.el.flash;
    f.style.background = `radial-gradient(circle at 50% 45%, rgba(${color},0.95), rgba(${color},0.35) 45%, rgba(${color},0) 80%)`;
    f.animate([{ opacity: strength }, { opacity: 0 }], { duration: ms, easing: 'cubic-bezier(.1,.6,.3,1)' });
  }

  // 稀有卡专属闪光：SR 用卡牌双色渐变，UR 用多色光轮，闪光卡（level >= 2）用明亮珍珠炫彩极光闪
  flashRare(strength = 0.8, c1 = '255,255,255', c2 = '255,255,255', ms = 800, level = 0) {
    const f = this.el.flash;
    if (level >= 2) {
      f.style.background = [
        'conic-gradient(from 0deg at 50% 46%, rgba(128,248,255,0.42), rgba(255,148,244,0.40), rgba(255,244,148,0.38), rgba(132,255,222,0.38), rgba(128,248,255,0.42))',
        'radial-gradient(circle at 50% 46%, rgba(255,255,255,0.92), rgba(168,248,255,0.58) 24%, rgba(255,164,244,0.36) 48%, rgba(255,244,160,0.16) 68%, rgba(0,0,0,0) 85%)',
      ].join(',');
    } else if (level >= 1) {
      f.style.background = [
        'conic-gradient(from 0deg at 50% 46%, rgba(255,196,96,0.34), rgba(255,96,186,0.3), rgba(112,160,255,0.32), rgba(96,255,206,0.26), rgba(255,196,96,0.34))',
        'radial-gradient(circle at 50% 46%, rgba(255,244,200,0.7), rgba(255,120,196,0.44) 22%, rgba(124,176,255,0.3) 46%, rgba(120,255,214,0.12) 64%, rgba(0,0,0,0) 82%)',
      ].join(',');
    } else {
      f.style.background = `radial-gradient(circle at 50% 46%, rgba(${c1},0.95), rgba(${c2},0.62) 34%, rgba(${c1},0.28) 62%, rgba(0,0,0,0) 84%)`;
    }
    f.animate([
      { opacity: strength, transform: 'scale(1)' },
      { opacity: strength * 0.55, transform: 'scale(1.03)', offset: 0.35 },
      { opacity: 0, transform: 'scale(1.07)' },
    ], { duration: ms, easing: 'cubic-bezier(.15,.6,.3,1)' });
  }

  packRevealAll(show) {
    const b = this.el.btnRevealAll;
    if (!b) return;
    b.classList.toggle('show', !!show);
    b.disabled = !show;
  }

  packHint(html) {
    const el = this.el.packHint;
    if (!html) {
      el.classList.remove('show');
      return;
    }
    el.innerHTML = html;
    el.classList.add('show');
  }

  packBadge(svg, text, isNew) {
    const el = this.el.packBadge;
    if (!svg) {
      el.classList.remove('show');
      return;
    }
    el.innerHTML = `<div class="badge-icon">${svg}</div>${isNew ? '<div class="badge-new">NEW</div>' : ''}<div class="badge-text">${text}</div>`;
    el.classList.add('show');
  }

  packSummary(show) {
    this.el.packSummary.classList.toggle('show', show);
    if (show) this.packSummarySub(false);
  }

  packSummarySub(state) {
    const el = this.el.summarySub;
    if (!el) return;
    const text = state === 'collecting' ? '收纳中…' : (state ? '已收纳 ✓' : '点击卡牌收纳');
    el.textContent = text;
    el.classList.toggle('done', !!state && state !== 'collecting');
    if (this.el.btnCollect) this.el.btnCollect.classList.toggle('done', state === true);
  }

  // 参数保存状态（有未保存修改 / 已保存）
  syncParamState(dirty) {
    const st = this.el.paramState;
    const btn = this.el.btnSaveParams;
    if (st) {
      st.textContent = dirty ? '有未保存修改' : '已保存';
      st.classList.toggle('dirty', !!dirty);
    }
    if (btn) btn.classList.toggle('dirty', !!dirty);
  }

  setBinder(open) {
    this.body.classList.toggle('is-binder', !!open);
    this.app.crystalHud.updateVisibility();
  }
}

// 稀有度徽记（开包时卡牌下方的图标；闪光大/小王显示专属高亮钻石星芒徽标）
export function rarityBadgeSvg(rarity, shiny = false) {
  if (rarity === 3 && shiny) {
    return `<svg viewBox="0 0 64 64"><defs><linearGradient id="shg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".32" stop-color="#88f6ff"/><stop offset=".66" stop-color="#ff9cf4"/><stop offset="1" stop-color="#fff4a8"/></linearGradient></defs><path d="M32 2 39 25 62 32 39 39 32 62 25 39 2 32 25 25Z" fill="url(#shg)" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round"/><path d="M14 8 16.5 15.5 24 18 16.5 20.5 14 28 11.5 20.5 4 18 11.5 15.5Z" fill="#ffffff"/><path d="M51 42 53 48 59 50 53 52 51 58 49 52 43 50 49 48Z" fill="#a8f8ff"/></svg>`;
  }
  const col = RARITY[rarity].color;
  if (rarity === 0) {
    return `<svg viewBox="0 0 64 64"><path d="M32 8 52 32 32 56 12 32Z" fill="none" stroke="${col}" stroke-width="5" stroke-linejoin="round"/></svg>`;
  }
  if (rarity === 1) {
    return `<svg viewBox="0 0 64 64"><path d="M22 10 38 32 22 54 6 32Z" fill="${col}"/><path d="M42 10 58 32 42 54 26 32Z" fill="${col}" stroke="#0b0c12" stroke-width="2"/></svg>`;
  }
  if (rarity === 2) {
    return `<svg viewBox="0 0 64 64"><path d="M32 5 39.6 22.6 58.6 24.1 44.3 36.6 48.9 55.2 32 45.2 15.1 55.2 19.7 36.6 5.4 24.1 24.4 22.6Z" fill="#f6c955" stroke="#7a5310" stroke-width="3" stroke-linejoin="round"/></svg>`;
  }
  return `<svg viewBox="0 0 64 64"><defs><linearGradient id="urg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe9a0"/><stop offset=".5" stop-color="#ff9be0"/><stop offset="1" stop-color="#9fd4ff"/></linearGradient></defs><path d="M32 4 39.9 22.2 59 23.8 44.6 36.6 49.3 55.6 32 45.4 14.7 55.6 19.4 36.6 5 23.8 24.1 22.2Z" fill="url(#urg)" stroke="#fff6d8" stroke-width="3" stroke-linejoin="round"/></svg>`;
}
