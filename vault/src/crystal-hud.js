import { loadCrystal, hasCrystalOrb, ORB_THRESHOLD, CRYSTAL_KEY } from '../../src/lib/crystal.js';
import { mountCrystalOrb } from '../../src/lib/crystal-orb.js?v=43';

// 藏馆和开包共用一个图标。进入展厅即可看见，预加载和打开背包时不运行渲染循环。
export class CrystalHud {
  constructor(app) {
    this.app = app;
    this.hud = app.$('packOrbHud');
    this.panel = app.$('panel');
    this._orbRenderer = null;
    window.addEventListener('poke:crystal', () => this.sync());
    window.addEventListener('storage', ev => {
      if (!ev.key || ev.key === CRYSTAL_KEY) this.sync();
    });
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.layout());
      this.observer.observe(this.panel);
    }
    this.sync();
  }

  layout() {
    // offsetWidth 取逻辑尺寸，避免手机横屏旋转或缩放造成二次换算。
    const width = this.panel.offsetWidth;
    if (!width) return;
    const right = parseFloat(getComputedStyle(this.panel).right) || 0;
    const side = this.panel.offsetTop < this.hud.offsetTop + this.hud.offsetHeight + 12;
    this.hud.style.setProperty('--orb-dock', (side ? width + right + 14 : 14) + 'px');
  }

  updateVisibility() {
    const show = this.app.active && !this.app.binderOpen;
    if (show && !this._orbRenderer) {
      this._orbRenderer = mountCrystalOrb(this.app.$('packOrbCanvas'), { size: 96 });
    }
    this._orbRenderer?.setPaused(!show);
    if (show) {
      this.sync();
      this.layout();
    }
  }

  sync(fxMode = null) {
    const { app } = this;
    const st = loadCrystal();
    const hud = app.$('packOrbHud');
    const countEl = app.$('packOrbCount');
    const numEl = app.$('packOrbNumText');
    const ptsEl = app.$('packOrbPts');
    const ringEl = app.$('packOrbRing');
    if (countEl) countEl.textContent = st.infinite ? '∞' : String(st.orbs);
    if (numEl) numEl.textContent = st.infinite ? '×∞' : `×${st.orbs}`;
    if (ptsEl) ptsEl.textContent = st.infinite
      ? '开发者模式 · 无限水晶球（零消耗）'
      : `积分 ${st.points} / ${ORB_THRESHOLD} · 每包消耗 1 颗`;
    if (ringEl) {
      const C = 153.94;
      ringEl.style.strokeDashoffset = (C * (1 - st.progress)).toFixed(2);
    }
    const active = hasCrystalOrb(st);
    this._orbRenderer?.setActive?.(active);
    if (hud) {
      hud.classList.toggle('has-orbs', active);
      hud.classList.toggle('is-empty', !active);
      if (fxMode === 'shake' || fxMode === 'spend') {
        hud.classList.remove('is-shake', 'is-spend');
        void hud.offsetWidth;
        hud.classList.add(fxMode === 'shake' ? 'is-shake' : 'is-spend');
        clearTimeout(this._orbFxTimer);
        this._orbFxTimer = setTimeout(() => hud.classList.remove('is-shake', 'is-spend'), 900);
      }
    }
    if (fxMode === 'spend') this._orbRenderer?.triggerPulse?.(1.35);
    return st;
  }
}
