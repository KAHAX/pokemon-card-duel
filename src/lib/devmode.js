// F12 开发者模式面板：无限水晶球 + 闪光概率调节 + 一键获得全部卡牌（独立 Shadow DOM，牌局 / 藏馆 / 图鉴全局通用）
import { loadCrystal, setInfiniteOrbs, ORB_THRESHOLD } from './crystal.js';
import {
  loadShinyConfig, setShinyPokemonRate, setShinyCardRate,
  DEFAULT_SHINY_POKEMON_RATE, DEFAULT_SHINY_CARD_RATE,
} from './shiny.js';
import { buildCards, rankList, variantTotal } from './data.js';
import { loadPack, savePack, CAPTURE_KEY } from './util.js?v=42';
import { sfx } from './sfx.js';

let cachedCards = null;
let cardsPromise = null;

async function ensureCards() {
  if (cachedCards) return cachedCards;
  if (!cardsPromise) {
    cardsPromise = fetch('/assets/data/pokedex.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((dex) => {
        cachedCards = buildCards(dex);
        return cachedCards;
      })
      .catch((err) => {
        cardsPromise = null;
        throw err;
      });
  }
  return cardsPromise;
}

function readCapturedList() {
  try {
    const arr = JSON.parse(localStorage.getItem(CAPTURE_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

const cardKeyOf = (id, r, rk, shiny) => (r === 3 && shiny ? `${id}:${r}:${rk}:S` : `${id}:${r}:${rk}`);

export function countUniqueOwned() {
  const keys = new Set();
  for (const e of loadPack()) {
    if (!e || !Number.isFinite(Number(e.id))) continue;
    const r = Number.isFinite(Number(e.r)) ? Number(e.r) : 0;
    const rk = e.rank || '3';
    keys.add(cardKeyOf(Number(e.id), r, rk, !!e.shiny));
  }
  for (const cap of readCapturedList()) {
    if (!cap || !Number.isFinite(Number(cap.id))) continue;
    const rk = (cap.rank === '月' || cap.rank === '日') ? cap.rank : '日';
    keys.add(cardKeyOf(Number(cap.id), 3, rk, !!cap.shiny));
  }
  return keys.size;
}

export async function grantAllCards() {
  const cards = await ensureCards();
  const existing = loadPack();
  const owned = new Set();
  let lastT = Date.now();
  for (const e of existing) {
    if (!e || !Number.isFinite(Number(e.id))) continue;
    const r = Number.isFinite(Number(e.r)) ? Number(e.r) : 0;
    const rk = e.rank || '3';
    owned.add(cardKeyOf(Number(e.id), r, rk, !!e.shiny));
    if (Number(e.t) > lastT) lastT = Number(e.t);
  }
  for (const cap of readCapturedList()) {
    if (!cap || !Number.isFinite(Number(cap.id))) continue;
    const rk = (cap.rank === '月' || cap.rank === '日') ? cap.rank : '日';
    owned.add(cardKeyOf(Number(cap.id), 3, rk, !!cap.shiny));
  }

  let added = 0;
  const next = existing.slice();
  for (const card of cards) {
    for (const r of card.rarities) {
      for (const rank of rankList(r)) {
        const key = cardKeyOf(card.id, r, rank, false);
        if (!owned.has(key)) {
          owned.add(key);
          lastT += 1;
          next.push({ id: card.id, r, rank, t: lastT });
          added += 1;
        }
        // 大王 / 小王（UR）同时解锁专属「闪光炫彩」版本
        if (r === 3) {
          const sKey = cardKeyOf(card.id, r, rank, true);
          if (!owned.has(sKey)) {
            owned.add(sKey);
            lastT += 1;
            next.push({ id: card.id, r, rank, shiny: true, t: lastT });
            added += 1;
          }
        }
      }
    }
  }

  savePack(next);
  try {
    window.dispatchEvent(new CustomEvent('poke:collection', { detail: { added, total: variantTotal(cards) } }));
  } catch { /* ignore */ }
  return { added, owned: owned.size, total: variantTotal(cards) };
}

export function clearUnlockedPackCards() {
  savePack([]);
  try {
    window.dispatchEvent(new CustomEvent('poke:collection', { detail: { cleared: true } }));
  } catch { /* ignore */ }
}

const STYLE = /* css */ `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 99999;
  pointer-events: none;
  font-family: "JetBrains Mono", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
}
.backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(5, 7, 16, 0.68);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.22s ease;
}
.backdrop.open {
  opacity: 1;
  pointer-events: auto;
}
.panel {
  width: min(460px, calc(100vw - 32px));
  border-radius: 18px;
  background: linear-gradient(155deg, rgba(16, 20, 38, 0.96) 0%, rgba(10, 12, 24, 0.98) 100%);
  border: 1px solid rgba(132, 214, 255, 0.36);
  box-shadow:
    0 24px 72px rgba(0, 0, 0, 0.72),
    0 0 42px rgba(96, 178, 255, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
  color: #eef4ff;
  overflow: hidden;
  transform: translateY(10px) scale(0.96);
  transition: transform 0.26s cubic-bezier(0.2, 0.9, 0.25, 1);
}
.backdrop.open .panel {
  transform: translateY(0) scale(1);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  background: linear-gradient(90deg, rgba(255, 72, 200, 0.12) 0%, rgba(46, 234, 255, 0.10) 55%, rgba(255, 224, 102, 0.10) 100%);
}
.head-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.kicker {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.24em;
  color: #7eeeff;
}
.kbd {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.24);
  font-size: 10px;
  letter-spacing: 0.08em;
  color: #fff2b2;
}
.title {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 0.08em;
  background: linear-gradient(90deg, #ff8ae4 0%, #78f0ff 52%, #ffe97a 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.close {
  appearance: none;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.8);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease, border-color 0.18s ease;
}
.close:hover {
  background: rgba(255, 92, 128, 0.22);
  border-color: rgba(255, 118, 148, 0.65);
  color: #fff;
}
.body {
  padding: 18px 20px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px 16px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.1);
  transition: border-color 0.22s ease, background 0.22s ease;
}
.card.on {
  border-color: rgba(94, 232, 255, 0.56);
  background: linear-gradient(135deg, rgba(255, 72, 200, 0.10), rgba(46, 234, 255, 0.12));
}
.card-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.card-name {
  font-size: 14px;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: 0.04em;
}
.card-desc {
  font-size: 11.5px;
  color: rgba(216, 228, 255, 0.72);
  line-height: 1.45;
}
.card-stat {
  font-size: 11px;
  font-weight: 700;
  color: #ffe285;
  margin-top: 2px;
}
.toggle {
  appearance: none;
  position: relative;
  flex: 0 0 54px;
  width: 54px;
  height: 30px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.12);
  cursor: pointer;
  transition: background 0.24s ease, border-color 0.24s ease, box-shadow 0.24s ease;
}
.toggle::after {
  content: "";
  position: absolute;
  top: 3px;
  left: 3px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.toggle[aria-checked="true"] {
  background: linear-gradient(90deg, #ff50c8 0%, #3ee8ff 56%, #ffe65c 100%);
  border-color: rgba(255, 255, 255, 0.72);
  box-shadow: 0 0 18px rgba(68, 228, 255, 0.55);
}
.toggle[aria-checked="true"]::after {
  transform: translateX(24px);
}
.action-btn {
  appearance: none;
  flex: 0 0 auto;
  height: 36px;
  padding: 0 16px;
  border-radius: 10px;
  border: 1px solid rgba(255, 226, 128, 0.85);
  background: linear-gradient(135deg, #ffe27c 0%, #ffad42 100%);
  color: #1a1004;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: 0.06em;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 6px 20px rgba(255, 174, 62, 0.35);
  transition: transform 0.16s ease, filter 0.18s ease, box-shadow 0.2s ease;
}
.action-btn:hover {
  transform: translateY(-1px);
  filter: brightness(1.06);
  box-shadow: 0 8px 24px rgba(255, 194, 84, 0.52);
}
.action-btn:active { transform: translateY(0) scale(0.98); }
.action-btn:disabled { opacity: 0.6; cursor: wait; }
.toast {
  min-height: 20px;
  padding: 0 4px;
  font-size: 12px;
  font-weight: 600;
  color: #7df4c6;
  text-align: center;
  opacity: 0;
  transform: translateY(-3px);
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toast.show {
  opacity: 1;
  transform: translateY(0);
}
.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 20px 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(0, 0, 0, 0.22);
  font-size: 11px;
  color: rgba(206, 220, 248, 0.56);
}
.reset-btn {
  appearance: none;
  border: 1px solid rgba(255, 120, 146, 0.34);
  background: rgba(255, 86, 118, 0.10);
  color: rgba(255, 184, 198, 0.88);
  border-radius: 8px;
  padding: 4px 10px;
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: background 0.18s ease, border-color 0.18s ease;
}
.reset-btn:hover {
  background: rgba(255, 86, 118, 0.24);
  border-color: rgba(255, 120, 146, 0.72);
  color: #fff;
}
.card-stack {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
.rate-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.rate-val {
  font-size: 13px;
  font-weight: 800;
  padding: 2px 9px;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(255, 122, 224, 0.24), rgba(92, 232, 255, 0.26), rgba(255, 232, 122, 0.24));
  border: 1px solid rgba(176, 240, 255, 0.45);
  color: #fff6d2;
  white-space: nowrap;
}
.rate-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rate-slider {
  flex: 1;
  accent-color: #6ceeff;
  height: 6px;
  cursor: pointer;
}
.mini-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: rgba(235, 244, 255, 0.9);
  border-radius: 7px;
  padding: 3px 8px;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.16s ease, border-color 0.16s ease;
}
.mini-btn:hover {
  background: rgba(112, 232, 255, 0.22);
  border-color: rgba(132, 240, 255, 0.65);
  color: #fff;
}
`;

export function initDevMode() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (window.__PK_DEV_MODE) return window.__PK_DEV_MODE;

  const host = document.createElement('div');
  host.id = 'pkDevModeHost';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>${STYLE}</style>
    <div class="backdrop" id="backdrop" role="dialog" aria-modal="true" aria-label="开发者模式">
      <div class="panel">
        <div class="head">
          <div class="head-left">
            <span class="kicker">DEVELOPER MODE <span class="kbd">F12</span></span>
            <h2 class="title">开发者模式</h2>
          </div>
          <button class="close" id="btnClose" type="button" aria-label="关闭">×</button>
        </div>
        <div class="body">
          <div class="card" id="orbCard">
            <div class="card-info">
              <div class="card-name">无限水晶球</div>
              <div class="card-desc">开启后水晶球数量变为 ∞，抽卡切割封口不消耗水晶球</div>
              <div class="card-stat" id="orbStat">当前：0 颗</div>
            </div>
            <button class="toggle" id="btnInfOrb" type="button" role="switch" aria-checked="false" aria-label="切换无限水晶球"></button>
          </div>
          <div class="card card-stack" id="shinyMonCard">
            <div class="rate-head">
              <div class="card-info">
                <div class="card-name">✦ 闪光宝可梦出现概率</div>
                <div class="card-desc">牌局每只对手宝可梦作为闪光宝可梦登场的概率（默认 5%）</div>
              </div>
              <span class="rate-val" id="shinyMonVal">5%</span>
            </div>
            <div class="rate-row">
              <input class="rate-slider" id="shinyMonSlider" type="range" min="0" max="100" step="1" value="5" aria-label="闪光宝可梦出现概率" />
              <button class="mini-btn" id="btnMonDef" type="button">默认 5%</button>
              <button class="mini-btn" id="btnMonMax" type="button">100%</button>
            </div>
          </div>
          <div class="card card-stack" id="shinyCardCard">
            <div class="rate-head">
              <div class="card-info">
                <div class="card-name">✦ 抽卡闪光卡牌概率</div>
                <div class="card-desc">抽卡出现闪光炫彩大王/小王的概率（默认 5%）</div>
              </div>
              <span class="rate-val" id="shinyCardVal">5%</span>
            </div>
            <div class="rate-row">
              <input class="rate-slider" id="shinyCardSlider" type="range" min="0" max="100" step="1" value="5" aria-label="抽卡闪光卡牌概率" />
              <button class="mini-btn" id="btnCardDef" type="button">默认 5%</button>
              <button class="mini-btn" id="btnCardMax" type="button">100%</button>
            </div>
          </div>
          <div class="card" id="cardsCard">
            <div class="card-info">
              <div class="card-name">获得所有卡牌</div>
              <div class="card-desc">一键解锁全部 51 只宝可梦的全稀有度卡牌（含闪光大小王）</div>
              <div class="card-stat" id="cardsStat">已拥有：0 / 939</div>
            </div>
            <button class="action-btn" id="btnGrantAll" type="button">全部解锁</button>
          </div>
          <div class="toast" id="devToast" aria-live="polite"></div>
        </div>
        <div class="foot">
          <span>按 F12 或 Esc 关闭面板</span>
          <button class="reset-btn" id="btnClearPack" type="button">清空卡包收藏</button>
        </div>
      </div>
    </div>
  `;

  const mountHost = () => {
    if (!host.isConnected && document.body) document.body.appendChild(host);
  };
  if (document.body) mountHost();
  else window.addEventListener('DOMContentLoaded', mountHost, { once: true });

  const $ = (id) => shadow.getElementById(id);
  const backdrop = $('backdrop');
  const orbCard = $('orbCard');
  const orbStat = $('orbStat');
  const btnInfOrb = $('btnInfOrb');
  const shinyMonCard = $('shinyMonCard');
  const shinyMonVal = $('shinyMonVal');
  const shinyMonSlider = $('shinyMonSlider');
  const btnMonDef = $('btnMonDef');
  const btnMonMax = $('btnMonMax');
  const shinyCardCard = $('shinyCardCard');
  const shinyCardVal = $('shinyCardVal');
  const shinyCardSlider = $('shinyCardSlider');
  const btnCardDef = $('btnCardDef');
  const btnCardMax = $('btnCardMax');
  const cardsStat = $('cardsStat');
  const btnGrantAll = $('btnGrantAll');
  const btnClearPack = $('btnClearPack');
  const btnClose = $('btnClose');
  const devToast = $('devToast');

  let isOpen = false;
  let totalVariants = 939;
  let toastTimer = 0;
  let resetConfirm = false;
  let resetTimer = 0;

  const showToast = (msg) => {
    devToast.textContent = msg;
    devToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => devToast.classList.remove('show'), 2600);
  };

  const refresh = () => {
    const st = loadCrystal();
    orbCard.classList.toggle('on', st.infinite);
    btnInfOrb.setAttribute('aria-checked', st.infinite ? 'true' : 'false');
    orbStat.textContent = st.infinite
      ? `已开启：无限水晶球 (∞) · 原存档 ${st.orbs} 颗`
      : `未开启：当前 ${st.orbs} 颗（积分 ${st.points} / ${ORB_THRESHOLD}）`;

    const sc = loadShinyConfig();
    const monPct = Math.round(sc.pokemonRate * 100);
    const cardPct = Math.round(sc.cardRate * 100);
    shinyMonSlider.value = String(monPct);
    shinyMonVal.textContent = `${monPct}%`;
    shinyMonCard.classList.toggle('on', monPct > 5);
    shinyCardSlider.value = String(cardPct);
    shinyCardVal.textContent = `${cardPct}%`;
    shinyCardCard.classList.toggle('on', cardPct > 5);

    const owned = countUniqueOwned();
    cardsStat.textContent = owned >= totalVariants
      ? `已集齐：${owned} / ${totalVariants}（全部卡牌已解锁）`
      : `已拥有：${owned} / ${totalVariants}`;
  };

  const setOpen = (v) => {
    mountHost();
    isOpen = !!v;
    backdrop.classList.toggle('open', isOpen);
    if (isOpen) {
      refresh();
      ensureCards().then((cards) => {
        totalVariants = variantTotal(cards);
        refresh();
      }).catch(() => {});
    }
  };

  btnClose.addEventListener('click', () => {
    sfx('back');
    setOpen(false);
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      sfx('back');
      setOpen(false);
    }
  });

  btnInfOrb.addEventListener('click', () => {
    const cur = loadCrystal();
    const next = setInfiniteOrbs(!cur.infinite);
    sfx(next.infinite ? 'on' : 'off');
    refresh();
    showToast(next.infinite ? '已开启无限水晶球（∞）' : `已关闭无限水晶球，恢复当前 ${next.orbs} 颗`);
  });

  const applyMonRate = (pct, toast = false) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    setShinyPokemonRate(clamped / 100);
    refresh();
    if (toast) showToast(`闪光宝可梦出现概率已设为 ${clamped}%（下局生效）`);
  };
  const applyCardRate = (pct, toast = false) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    setShinyCardRate(clamped / 100);
    refresh();
    if (toast) showToast(`抽卡闪光卡牌概率已设为 ${clamped}%`);
  };
  shinyMonSlider.addEventListener('input', () => applyMonRate(shinyMonSlider.value, false));
  shinyMonSlider.addEventListener('change', () => { sfx('dial', 1.08); applyMonRate(shinyMonSlider.value, true); });
  btnMonDef.addEventListener('click', () => { sfx('on'); applyMonRate(Math.round(DEFAULT_SHINY_POKEMON_RATE * 100), true); });
  btnMonMax.addEventListener('click', () => { sfx('shine', 1.35); applyMonRate(100, true); });

  shinyCardSlider.addEventListener('input', () => applyCardRate(shinyCardSlider.value, false));
  shinyCardSlider.addEventListener('change', () => { sfx('dial', 1.12); applyCardRate(shinyCardSlider.value, true); });
  btnCardDef.addEventListener('click', () => { sfx('on'); applyCardRate(Math.round(DEFAULT_SHINY_CARD_RATE * 100), true); });
  btnCardMax.addEventListener('click', () => { sfx('shine', 1.45); applyCardRate(100, true); });

  btnGrantAll.addEventListener('click', async () => {
    btnGrantAll.disabled = true;
    const prevText = btnGrantAll.textContent;
    btnGrantAll.textContent = '解锁中…';
    try {
      const res = await grantAllCards();
      totalVariants = res.total;
      sfx('win');
      refresh();
      showToast(res.added > 0
        ? `已解锁全部卡牌！新增 ${res.added} 张（共 ${res.owned} / ${res.total}）`
        : `你已经拥有全部 ${res.total} 张卡牌了！`);
    } catch (err) {
      sfx('invalid');
      showToast(`解锁失败：${err.message || err}`);
    } finally {
      btnGrantAll.disabled = false;
      btnGrantAll.textContent = prevText;
    }
  });

  btnClearPack.addEventListener('click', () => {
    if (!resetConfirm) {
      resetConfirm = true;
      btnClearPack.textContent = '再次点击确认清空';
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        resetConfirm = false;
        btnClearPack.textContent = '清空卡包收藏';
      }, 3000);
      return;
    }
    resetConfirm = false;
    clearTimeout(resetTimer);
    btnClearPack.textContent = '清空卡包收藏';
    clearUnlockedPackCards();
    sfx('off');
    refresh();
    showToast('已清空卡包收藏记录');
  });

  window.addEventListener('poke:crystal', () => { if (isOpen) refresh(); });
  window.addEventListener('poke:shiny', () => { if (isOpen) refresh(); });
  window.addEventListener('poke:collection', () => { if (isOpen) refresh(); });
  window.addEventListener('storage', () => { if (isOpen) refresh(); });

  window.addEventListener('keydown', (e) => {
    const isF12 = e.key === 'F12' || e.code === 'F12' || e.keyCode === 123;
    const isBackup = e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd' || e.code === 'KeyD');
    if (isF12 || isBackup) {
      e.preventDefault();
      e.stopPropagation();
      sfx(isOpen ? 'back' : 'on');
      setOpen(!isOpen);
      return;
    }
    if (isOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      sfx('back');
      setOpen(false);
    }
  }, { capture: true });

  const api = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!isOpen),
    isOpen: () => isOpen,
    setInfiniteOrbs,
    setShinyPokemonRate,
    setShinyCardRate,
    loadShinyConfig,
    grantAllCards,
    clearUnlockedPackCards,
    refresh,
  };
  window.__PK_DEV_MODE = api;
  return api;
}
