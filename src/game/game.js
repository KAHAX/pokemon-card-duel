// POKÉ CARD DUEL —— 第一人称 3D 三人斗地主主流程
import * as THREE from 'three';
import { GameScene, TIER_CFG } from './scene.js?v=52';
import { loadDeck, resolveFaceDefs } from './card-baker.js?v=49';
import { CaptureStage } from './capture-stage.js?v=54';
import { buildCards, typeInfo, RARITY } from '../lib/data.js';
import { drawHand } from '../../mobile/hand.js?v=48';
import { entrance } from './round-state.js';
import { TURN_SECONDS, loadTurnSeconds, saveTurnSeconds, createTurnTimer } from './timing.js?v=51';
import { loadCaptures, saveCaptures, lootPool } from '../lib/collection.js';
import { MATCH_KEY, loadMatches, matchStats, addMatch, patchMatch, loadMode, saveMode, loadPack, savePack, loadStore, saveStore } from '../lib/util.js?v=53';
import { strengthOf, strengthLabel, starsText, modeInfo, modeWeights, pickByStars, isDivine, MODES, DEFAULT_MODE, MODE_KEYS, fateStats, fateWinRate, FATE_RANDOM_GAMES, FATE_WINDOW, FATE_HIGH_RATE } from '../lib/strength.js?v=56';
import { loadTrainer, applyRoundXp } from '../lib/trainer.js';
import { loadCrystal, addCapturePoints, deductLossPoints, hasCrystalOrb, ORB_THRESHOLD } from '../lib/crystal.js';
import { mountCrystalOrb } from '../lib/crystal-orb.js?v=43';
import { initDevMode } from '../lib/devmode.js?v=2';
import { rollShinyPokemon } from '../lib/shiny.js';
import { skillOf } from './skills.js?v=3';
import { quoteFor } from './quotes.js?v=2';
import { sfx, startWithSound, setCardViewing } from '../lib/sfx.js';
import { bgm } from '../lib/bgm.js?v=43';
import { Pages } from './pages.js?v=54';
import { syncAlbum, unlockAlbum } from '../lib/album.js?v=52';
import { showCaptureLock } from '../lib/reward-lock.js?v=51';
import {
  createDeck, shuffle, dealDeck, sortHand, sortAsc, parseCombo, canBeat, chooseAIMove, aiBid, hintMove,
  springMultiplier, COMBO_NAMES, RANK_LABELS,
} from './rules.js';

const $ = (id) => document.getElementById(id);
const formatRate = rate => Number((rate * 100).toFixed(1)) + '%';
const pad3 = (n) => String(n).padStart(3, '0');
const fmtTime = (t) => {
  const d = new Date(Number(t) || 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const sleepRaw = (ms) => new Promise((res) => setTimeout(res, ms));
const PLAYER_NAMES = ['你', 'right', 'left'];
const CAP_STAT_LABELS = [
  ['hp', 'HP'],
  ['atk', '攻击'],
  ['def', '防御'],
  ['spa', '特攻'],
  ['spd', '特防'],
  ['spe', '速度'],
];

class Game {
  constructor() {
    this.dex = [];
    this.cards = [];
    this.byId = new Map();
    this.dexById = new Map();
    this.scene = null;
    this.sharedFrames = null;
    this.faces = new Map();
    this.faceCardByKey = new Map();
    this.back = null;
    this.captureStage = null;
    this.trainer = loadTrainer();
    this.trainerPulseTimer = null;
    this.skillBannerTimer = null;
    this.time = 0;
    this.paused = false;
    this.pageMode = null;
    this.pointer = { x: 0, y: 0 };
    this.bubbleTimers = { human: null, left: null, right: null };
    this.typers = { human: null, left: null, right: null };
    this.speechDelay = { human: null, left: null, right: null };
    this.quoteTimers = new Set();
    this.quoteRecent = { left: [], right: [] };
    this.lastQuoteAt = -99;
    this.banterAt = performance.now() / 1000 + 5;
    this.bannerTimer = null;
    this.toastTimer = null;
    this.resizeTimer = null;
    this.timeouts = new Set();
    this.pendingBid = null;
    this.pendingPlay = null;
    this.pendingCapture = null;
    this.turnTimer = null;
    // 牌局结束、等待玩家点「继续」才进入结算
    this.pendingContinue = null;
    // 亮出来的对面底牌：[{ side, pid, strip, cards }]，窗口尺寸变化时重新排位
    this.revealShown = [];
    this.revealTimer = null;
    // 收复流程（投球 → 冲印 UR 卡）进行中：期间不允许重新开局；收复完成、结果弹窗出来后解除
    this.captureBusy = false;
    // 发牌演出：dealShow = 两位对手已发出的张数；dealing = 手牌飞入的起点与已亮出的张数
    this.dealShow = null;
    this.dealing = null;
    // 结算大字的子集字体先加载好，免得弹窗出来时先闪一下后备字体
    try { document.fonts?.load?.('400 120px "Duel Title"', '胜利惜败收复成功')?.catch?.(() => {}); } catch { /* 字体预加载失败不影响牌局 */ }
    this.activePanel = null;
    this.handEl = $('hand');
    // 难度模式（休闲 / 认真 / 现神 / 随缘）与对局记录
    this.mode = DEFAULT_MODE;
    this.results = fateStats();
    this.starById = new Map();
    this.lastMatchUid = null;

    this.state = {
      token: 0,
      phase: 'boot',
      players: [],
      bottom: [],
      landlord: null,
      robMult: 1,
      bombMult: 1,
      multiplier: 1,
      spring: 1,
      totalMult: 1,
      lastMove: null,
      passes: 0,
      current: null,
      playCounts: [0, 0, 0],
      playedCards: [0, 0, 0],
      selected: new Set(),
      hintIndex: 0,
      capturedList: [],
      lootList: [],
      xpResult: null,
      humanWon: null,
      landlordWon: null,
      winner: null,
    };
    window.__GAME = this;
    // 图鉴 / 卡牌藏馆：嵌在同一个网页里的两个子页（见 pages.js）
    this.pages = new Pages(this);
  }

  // ================================================================== 启动
  async boot() {
    try {
      const saved = loadMode();
      this.mode = MODE_KEYS.includes(saved) ? saved : DEFAULT_MODE;
      bgm.setScene('duel');
      this.results = fateStats(loadMatches());
      this.trainer = loadTrainer();
      this.renderTrainerBadge();
      this.crystalOrb = mountCrystalOrb($('crystalCanvas'), { size: 96 });
      this.renderCrystalBadge();
      window.addEventListener('poke:crystal', () => this.renderCrystalBadge());
      window.addEventListener('storage', (ev) => {
        if (ev.key === 'poke_duel_crystal_v1') this.renderCrystalBadge();
        if (ev.key === MATCH_KEY || ev.key === null) {
          this.results = fateStats(loadMatches());
          if (this.settingsOpen) this.showDifficulty();
        }
      });
      this.setBoot(0.04, '读取宝可梦图鉴数据…');
      const res = await fetch('./assets/data/pokedex.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.dex = await res.json();
      this.dexById = new Map(this.dex.map((e) => [e.num, e]));
      this.cards = buildCards(this.dex);
      syncAlbum(this.cards);
      this.byId = new Map(this.cards.map((c) => [c.id, c]));
      this.starById = new Map(this.cards.map((c) => [c.id, strengthOf(c).stars]));

      this.setBoot(0.10, '搭建星盘牌桌与第一人称视角…');
      // 在同步初始化 3D 场景与烘焙牌面贴图之前，先让首支 BGM 抢先完成音频线程起播（最多让出 280ms），
      // 这样加载进度条和 3D 渲染初始化期间音乐就会持续响起，不会出现开局 2~3 秒无声。
      if (!globalThis.__PK_MOBILE_LANDSCAPE) await bgm.readyOnce?.(280);
      this.scene = new GameScene($('stage'));
      this.captureStage = new CaptureStage($('captureCanvas'));
      this.bindUI();
      this.bindZoneLimits();
      this.updateOppPanelScale();

      this.preDeal = true;
      this.startLoop();
      // 如果网络较慢，仍可先通过原有入口进入图鉴或背包。
      this.bootDeadline = setTimeout(() => this.hideBoot(), 1800);
      await this.prepareTable();
    } catch (err) {
      console.error('[game] 启动失败', err);
      const el = $('bootStatus');
      if (el) { el.textContent = `启动失败：${err && err.message ? err.message : err}`; el.style.color = '#ff9c8a'; }
      window.__GAME_ERROR = String((err && err.stack) || err);
    }
  }

  setBoot(progress, text) {
    const bar = $('bootBar');
    const st = $('bootStatus');
    if (bar) bar.style.width = `${Math.round(progress * 100)}%`;
    if (st) st.textContent = text;
  }

  hideBoot() {
    const boot = $('boot');
    if (!boot || boot.classList.contains('done')) return;
    clearTimeout(this.bootDeadline);
    this.setBoot(1, '准备就绪');
    boot.classList.add('done');
    setTimeout(() => {
      boot.classList.add('hidden');
      this.pages.gameReady();
    }, 720);
  }

  ensureDeck() {
    if (!this.deckPromise) this.deckPromise = this.prepareDeck().catch(err => {
      this.deckPromise = null;
      throw err;
    });
    return this.deckPromise;
  }

  async prepareDeck() {
    const defs = resolveFaceDefs(this.cards);
    this.faceCardByKey = new Map(defs.map(d => [d.key, d.card]));
    const deck = await loadDeck(defs, (i, n) => {
      if (!$('boot').classList.contains('done')) this.setBoot(.15 + .64 * i / n, '正在准备牌面…');
    });
    if (!deck.faces.size || !deck.back) throw new Error('卡面贴图加载失败');
    this.faces = deck.faces;
    this.back = deck.back;
    this.sharedFrames = deck.sharedFrames;
    this.scene.setCardTextures(this.faces, this.back);
    if (!globalThis.__PK_MOBILE_LANDSCAPE) {
      const prepare = () => this.captureStage.init(this.sharedFrames)
        .catch(err => console.warn('[capture] 预编译失败', err));
      if (window.requestIdleCallback) requestIdleCallback(prepare, { timeout: 3000 });
      else setTimeout(prepare, 500);
    }
  }

  // 首次访问和开局前换难度只安排入座。手牌和叫牌计时由开始按钮触发。
  async prepareTable() {
    if (this.preparing || !this.preDeal) return;
    this.preparing = true;
    // 禁用正在重新匹配的选项前，把键盘焦点留在设置面板内。
    if ($('difficulty').contains(document.activeElement)) $('closeSettings').focus({preventScroll:true});
    $('difficulty').disabled = true;
    this.state.phase = 'seating';
    $('btnStart').disabled = true;
    $('startLabel').textContent = '正在入座…';
    $('btnRestart').disabled = true;
    try {
      this.warmOpponents();
      await this.ensureDeck();
      if (!$('boot').classList.contains('done')) this.setBoot(.86, '宝可梦正在入座…');
      await this.startRound(true);
    } catch (err) {
      console.warn('[game] 入座失败', err);
      this.scene.holdIntro = false;
      this.state.phase = 'seatError';
      $('startLabel').textContent = '重新入座';
      $('btnStart').disabled = false;
    } finally {
      this.preparing = false;
      $('btnRestart').disabled = false;
      $('difficulty').disabled = false;
      this.hideBoot();
    }
  }

  begin() {
    if (!this.preDeal || this.paused || this.preparing) return;
    if (this.state.phase === 'seatError') return this.prepareTable();
    if (this.state.phase !== 'ready') return;
    this.preDeal = false;
    document.body.classList.remove('predeal');
    this.closeSettings();
    this.hideBossBanner();
    startWithSound();
    this.banterAt = performance.now() / 1000 + 6 + Math.random() * 4;
    // 沿用已展示的两只宝可梦及其闪光状态，不再调用抽签、加载或登场。
    void this.playRound(this.state.token, true);
  }

  // 可暂停的等待：打开图鉴 / 藏馆 / 收复展示台时，AI 思考与演出计时也会暂停
  sleep(sec) {
    const ms = Math.max(0, sec * 1000);
    const self = this;
    return new Promise((resolve) => {
      let remaining = ms;
      let last = performance.now();
      const tick = () => {
        const now = performance.now();
        if (!self.paused) remaining -= (now - last);
        last = now;
        if (remaining <= 0) resolve(true);
        else setTimeout(tick, 45);
      };
      tick();
    });
  }

  // 出牌区避让：把界面上不能被桌面牌压住的区域交给场景（画布像素坐标）。
  // 上方 = 对手手牌扇面 / 剩余张数徽标 / 底牌；下方 = 提示条 / 手牌；两侧 = 对手信息面板。
  // zoneLayout 先沿桌面前后平移（整体往镜头方向挪），放不下再整体缩小牌面。
  bindZoneLimits() {
    const scene = this.scene;
    // 提示条在按钮出现时会上移 66px，并且带 0.28s 的 bottom 过渡；人类出牌发生在 hideActions() 之后，
    // 这时直接量会量到「过渡中」的位置，把出牌区一路推回桌心。所以统一按提示条的静止位置避让：
    // 克隆一个不可见的同款节点放在 body 上量它的底边（不受 actions-open 和过渡进度影响）。
    let restProbe = null;
    const restingHintBottom = () => {
      if (!restProbe) {
        restProbe = document.createElement('div');
        restProbe.className = 'hand-info';
        restProbe.style.cssText = 'visibility:hidden;pointer-events:none;';
      }
      // 量完就摘掉，DOM 里不留多余节点
      document.body.appendChild(restProbe);
      const r = restProbe.getBoundingClientRect();
      restProbe.remove();
      return r.height > 0 ? r.bottom : null;
    };
    scene.zoneLimitProvider = (zone) => {
      const c = scene.canvas.getBoundingClientRect();
      const rect = (el) => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return null;
        return { x0: r.left - c.left, y0: r.top - c.top, x1: r.right - c.left, y1: r.bottom - c.top };
      };
      const above = [], below = [], sides = [];
      if (zone === 'left' || zone === 'right') {
        const fan = scene.fanScreenRect(zone, true);
        if (fan) above.push(fan);
        const badge = rect($(zone === 'left' ? 'fanBadgeLeft' : 'fanBadgeRight'));
        if (badge) above.push(badge);
        const panel = rect($(zone === 'left' ? 'panelLeft' : 'panelRight'));
        if (panel) sides.push(panel);
      }
      for (const sel of ['#bottomCards', '.match-bar']) {
        const r = rect(document.querySelector(sel));
        if (r) above.push(r);
      }
      // 提示条按静止位置算（按钮本身在布局时已经 display:none，不参与避让）
      const hint = rect($('handInfo'));
      const restBottom = restingHintBottom();
      if (hint && restBottom !== null) {
        const h = hint.y1 - hint.y0;
        below.push({ x0: hint.x0, x1: hint.x1, y0: restBottom - c.top - h, y1: restBottom - c.top });
      } else if (hint) {
        below.push(hint);
      }
      const hand = rect($('handWrap'));
      if (hand) below.push(hand);
      return { above, below, sides };
    };
  }

  // ================================================================== 绑定 UI
  bindSettings() {
    const panel = $('settingsPanel');
    const expand = active => {
      for (const field of panel.querySelectorAll('.setting')) {
        const open = active === field;
        field.querySelector('.setting-detail').hidden = !open;
        field.querySelector('.setting-value').setAttribute('aria-expanded', String(open));
      }
      if (active !== $('turnDuration')) $('customTime').hidden = true;
    };
    const options = (id, key, items, choose) => {
      const field = $(id);
      const values = field.querySelector('.setting-options');
      const ticks = field.querySelector('.level-ticks');
      const toggle = field.querySelector('.setting-value');
      toggle.title = '查看全部选项';
      toggle.addEventListener('click', () => expand(toggle.getAttribute('aria-expanded') === 'true' ? null : field));
      // 两边箭头直接切换，点中间可以一次看到所有档位。
      const step = direction => {
        if (field.disabled) return;
        const current = id === 'turnDuration' && !$('customTime').hidden
          ? items.length - 1
          : [...values.children].findIndex(b => b.getAttribute('aria-pressed') === 'true');
        const index = (current + direction + items.length) % items.length;
        const value = items[index][0];
        if (value === 'custom') expand(field);
        choose(value);
      };
      field.querySelector('.step-back').addEventListener('click', () => step(-1));
      field.querySelector('.step-forward').addEventListener('click', () => step(1));
      field.addEventListener('keydown', e => {
        if (e.target.tagName === 'INPUT' || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      });
      for (const [value, label] of items) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.dataset[key] = value;
        button.addEventListener('click', () => choose(value));
        values.append(button);
        ticks.append(document.createElement('i'));
      }
    };
    options('difficulty', 'mode', MODES.map(m => [m.key, m.name]), key => {
      this.setMode(key);
      this.showDifficulty();
    });
    options('tableQuality', 'quality', Object.entries(this.scene.quality.labels), value => {
      this.scene.quality.select(value);
      this.showQuality(value);
    });

    const input = $('customSeconds'), form = $('customTime');
    const presets = TURN_SECONDS.map(n => [n, n ? n + ' 秒' : '不限时']);
    options('turnDuration', 'seconds', [...presets, ['custom', '自定义']], value => {
      if (value === 'custom') {
        if (!form.hidden) return this.showTurnTime();
        form.hidden = false;
        input.value = loadTurnSeconds() || 30;
        input.focus();
        input.select();
      } else {
        saveTurnSeconds(value);
        this.showTurnTime();
      }
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      saveTurnSeconds(input.valueAsNumber);
      this.showTurnTime();
      $('turnDurationValue').focus();
    });
    $('cancelSeconds').addEventListener('click', () => {
      this.showTurnTime();
      $('turnDurationValue').focus();
    });
    $('btnSettings').addEventListener('click', () => {
      expand(null);
      this.showDifficulty();
      this.showTurnTime();
      this.showQuality(this.scene.quality.preference);
      $('modeWhen').textContent = this.preDeal ? '切换后重新匹配' : '下一局生效';
      $('timeWhen').textContent = this.preDeal ? '叫牌与出牌' : '下次操作生效';
      this.settingsOpen = true;
      panel.hidden = false;
      $('btnSettings').setAttribute('aria-expanded', 'true');
      panel.firstElementChild.scrollTop = 0;
      $('closeSettings').focus({preventScroll:true});
    });
    $('closeSettings').addEventListener('click', () => this.closeSettings());
    panel.addEventListener('click', e => { if (e.target === panel) this.closeSettings(); });
    panel.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const active = [...panel.querySelectorAll('button:enabled, input:enabled')].filter(el => el.getClientRects().length);
      const first = active[0], last = active[active.length - 1];
      if (e.shiftKey ? e.target === first : e.target === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    });
  }

  closeSettings() {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    $('settingsPanel').hidden = true;
    $('customTime').hidden = true;
    $('btnSettings').setAttribute('aria-expanded', 'false');
    $('btnSettings').focus({preventScroll:true});
  }

  markOption(id, key, value) {
    const field = $(id);
    const ticks = field.querySelector('.level-ticks').children;
    field.querySelectorAll('.setting-options button').forEach((button, i) => {
      const active = button.dataset[key] === String(value);
      button.setAttribute('aria-pressed', String(active));
      ticks[i].classList.toggle('selected', active);
      if (active) $(id + 'Text').textContent = button.textContent;
    });
  }

  showTurnTime() {
    const n = loadTurnSeconds(), preset = TURN_SECONDS.includes(n);
    $('customTime').hidden = true;
    this.markOption('turnDuration', 'seconds', preset ? n : 'custom');
    if (!preset) $('turnDurationText').textContent = n + ' 秒';
  }

  showDifficulty() {
    this.markOption('difficulty', 'mode', this.mode);
    const rate = this.mode === 'fate' ? fateWinRate(this.results) : null;
    const scope = this.results.total === FATE_WINDOW ? '近 ' + FATE_WINDOW + ' 局' : '累计';
    $('modeHint').textContent = rate === null ? modeInfo(this.mode).hint
      : scope + '胜率 ' + formatRate(rate) + (rate > FATE_HIGH_RATE
        ? ' · 高胜率，更常遇到强敌' : ' · 胜率越高，对手越强');
  }

  showQuality(value) {
    this.markOption('tableQuality', 'quality', value);
    $('qualityHint').textContent = value === 'auto'
      ? '根据设备性能与实时帧率自动调整'
      : '牌桌、图鉴和卡牌藏馆共用此画质';
  }

  bindUI() {
    this.bindSettings();
    $('btnStart').addEventListener('click', () => this.begin());
    $('btnRules').addEventListener('click', () => this.showRules());
    $('btnCloseRules').addEventListener('click', () => this.hideRules());
    $('modalRules').addEventListener('click', (e) => { if (e.target === $('modalRules')) this.hideRules(); });
    // 对局记录
    $('btnMatches').addEventListener('click', () => this.showMatches());
    $('btnCloseMatches').addEventListener('click', () => this.hideMatches());
    $('modalMatches').addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      (e.target === $('btnCloseMatches') ? $('matchesList') : $('btnCloseMatches')).focus();
    });
    $('modalMatches').addEventListener('click', (e) => { if (e.target === $('modalMatches')) this.hideMatches(); });
    $('btnRestart').addEventListener('click', () => this.restart());
    $('btnDex').addEventListener('click', () => this.openPage('dex'));
    $('btnVault').addEventListener('click', () => this.openPage('vault'));
    // 左侧「卡包」：跳过藏馆展厅，直接打开卡牌藏馆（卡牌陈列）
    $('btnPack').addEventListener('click', () => this.openPage('vault', { binder: true }));
    $('crystalBadge')?.addEventListener('click', () => this.openPage('vault', { pack: true }));

    // 叫 / 抢地主
    $('btnBidCall').addEventListener('click', () => this.answerBid(true));
    $('btnBidPass').addEventListener('click', () => this.answerBid(false));
    $('btnBidRob').addEventListener('click', () => this.answerBid(true));
    $('btnBidNoRob').addEventListener('click', () => this.answerBid(false));

    // 出牌 / 不出 / 提示
    $('btnPlay').addEventListener('click', () => this.onPlayClick());
    $('btnPass').addEventListener('click', () => this.onPassClick());
    $('btnHint').addEventListener('click', () => this.onHintClick());

    // 牌局结束后：看完对面亮出的底牌，点「继续」才进入结算
    $('btnContinue').addEventListener('click', () => this.onContinueClick());

    // 收复展示台
    $('btnCapNext').addEventListener('click', () => this.answerCapture(false));
    $('btnCapVault').addEventListener('click', () => this.answerCapture(true));
    $('btnCap3d').addEventListener('click', () => this.toggleCap3d());

    // 图鉴 / 藏馆：嵌在同一个网页里（子页里的「卡牌藏馆 / 图鉴 / 返回牌局」走 pages.navigate）
    $('btnRestart').addEventListener('contextmenu', (e) => e.preventDefault());

    // 所有 .act-btn / .btn 的点击涟漪（事件委托，动态生成的结算弹窗按钮也生效）
    document.addEventListener('pointerdown', (e) => {
      // 子页（Shadow DOM）里的按钮不套牌局的涟漪
      if (e.target.closest?.('#pageLayer')) return;
      const btn = e.target.closest?.('.act-btn, .btn');
      if (!btn || btn.disabled) return;
      const r = btn.getBoundingClientRect();
      const size = Math.max(r.width, r.height) * 1.7;
      const s = document.createElement('i');
      s.className = 'ripple';
      s.style.width = s.style.height = `${size}px`;
      s.style.left = `${e.clientX - r.left - size / 2}px`;
      s.style.top = `${e.clientY - r.top - size / 2}px`;
      btn.appendChild(s);
      setTimeout(() => s.remove(), 640);
    });

    window.addEventListener('pointermove', (e) => {
      this.pointer.x = (e.clientX / Math.max(1, innerWidth)) * 2 - 1;
      this.pointer.y = (e.clientY / Math.max(1, innerHeight)) * 2 - 1;
    });
    // 手机端专属触控交互：精准单点选牌/收牌 + 明确横向滑动(>20px)才触发连选 + 远离手牌区点牌桌才清空（桌面端零干预）
    if (window.__PK_MOBILE_LANDSCAPE) {
      this._suppressCardClickUntil = 0;
      let sweep = null;
      // 精准命中：按渲染层序（从右到左）严格按卡牌真实矩形判定，零横向外扩，避免点选/收回单张牌时误触邻牌
      const hitHandCard = (x, y, cards = sweep.cards, bounds = sweep.bounds) => {
        for (let i = cards.length - 1; i >= 0; i--) {
          const r = bounds[i];
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            return { el: cards[i], idx: i };
          }
        }
        return null;
      };
      const applySweepVisual = (sw) => {
        const lo = Math.min(sw.startIdx, sw.curIdx);
        const hi = Math.max(sw.startIdx, sw.curIdx);
        for (let i = 0; i < sw.cards.length; i++) {
          sw.cards[i].classList.toggle('sweeping', sw.sweeping && i >= lo && i <= hi);
        }
      };
      this.handEl.addEventListener('pointerdown', (e) => {
        const s = this.state;
        const pending = this.pendingPlay;
        if (!pending || pending.token !== s.token || s.phase !== 'playing' || s.current !== 0) return;
        const cards = [...this.handEl.querySelectorAll('.hcard')];
        if (!cards.length) return;
        let idx = -1;
        // 优先用真实坐标按顶层视觉矩形命中，防止已抬起手牌与底层手牌重叠边缘误判
        const bounds = cards.map(c => c.getBoundingClientRect());
        const hit = hitHandCard(e.clientX, e.clientY, cards, bounds);
        if (hit) idx = hit.idx;
        if (idx < 0) {
          const direct = e.target.closest?.('.hcard');
          if (direct) idx = cards.indexOf(direct);
        }
        if (idx < 0) return;
        sweep = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startIdx: idx,
          curIdx: idx,
          lastIdx: idx,
          bounds,
          sweeping: false,
          cards,
        };
        try { this.handEl.setPointerCapture?.(e.pointerId); } catch {}
      });
      this.handEl.addEventListener('pointermove', (e) => {
        if (!sweep || e.pointerId !== sweep.pointerId) return;
        const dx = Math.abs(e.clientX - sweep.startX);
        const dy = Math.abs(e.clientY - sweep.startY);
        if (!sweep.sweeping) {
          // 只有明确横向拖拽 >= 20px 且横向位移显著大于纵向抖动，并且跨到另一张牌，才进入多选滑动模式
          if (dx < 20 || dx <= dy * 1.25) return;
          const hit0 = hitHandCard(e.clientX, e.clientY);
          if (!hit0 || hit0.idx === sweep.startIdx) return;
          sweep.sweeping = true;
          sweep.curIdx = hit0.idx;
          sweep.lastIdx = hit0.idx;
          applySweepVisual(sweep);
          sfx('pick', 1.12);
          return;
        }
        const hit = hitHandCard(e.clientX, e.clientY);
        if (!hit || hit.idx === sweep.curIdx) return;
        sweep.curIdx = hit.idx;
        applySweepVisual(sweep);
        if (hit.idx !== sweep.lastIdx) {
          sweep.lastIdx = hit.idx;
          sfx('pick', 1.12);
        }
      });
      const finishSweep = (e, commit) => {
        if (!sweep || e.pointerId !== sweep.pointerId) return;
        const sw = sweep;
        sweep = null;
        for (const c of sw.cards) c.classList.remove('sweeping');
        try { this.handEl.releasePointerCapture?.(e.pointerId); } catch {}
        if (!commit) return;
        this._suppressCardClickUntil = performance.now() + 420;
        if (!sw.sweeping || sw.startIdx === sw.curIdx) {
          // 精准单点：只切换手指按下时对应的那一张牌（选中 / 收回 100% 精准不串牌）
          this.onCardClick(sw.cards[sw.startIdx].dataset.cid);
          return;
        }
        const lo = Math.min(sw.startIdx, sw.curIdx);
        const hi = Math.max(sw.startIdx, sw.curIdx);
        const s = this.state;
        const targets = sw.cards.slice(lo, hi + 1);
        const allSel = targets.every((c) => s.selected.has(c.dataset.cid));
        for (const c of targets) {
          const cid = c.dataset.cid;
          if (allSel) s.selected.delete(cid); else s.selected.add(cid);
          c.classList.toggle('selected', !allSel);
        }
        sfx(allSel ? 'drop' : 'pick');
        this.updateSelectionState();
      };
      this.handEl.addEventListener('pointerup', (e) => finishSweep(e, true));
      this.handEl.addEventListener('pointercancel', (e) => finishSweep(e, false));

      // 点击远离手牌区的空白牌桌上方才一键放下全部已选牌（防止收牌时轻碰上边缘误清空）
      $('stage').addEventListener('pointerdown', (e) => {
        const s = this.state;
        const pending = this.pendingPlay;
        if (!pending || pending.token !== s.token || s.phase !== 'playing' || s.current !== 0) return;
        if (!s.selected.size) return;
        const hr = this.handEl.getBoundingClientRect();
        if (e.clientY >= hr.top - 44) return;
        s.selected.clear();
        for (const el of this.handEl.querySelectorAll('.hcard.selected')) el.classList.remove('selected');
        sfx('drop');
        this.updateSelectionState();
      });
    }
    window.addEventListener('resize', () => {
      this.updateOppPanelScale();
      if (this.scene) this.scene.resize(window.innerWidth, window.innerHeight);
      this.layoutReveals();
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => { this.renderHand(); this.layoutReveals(); }, 90);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!this.pageMode && document.querySelector('#modalRules:not(.hidden),#modalMatches:not(.hidden),#settingsPanel:not([hidden])')) sfx('back');
        if (!$('modalRules').classList.contains('hidden')) this.hideRules();
        if (!$('modalMatches').classList.contains('hidden')) this.hideMatches();
        this.closeSettings();
      }
    });
  }

  // ================================================================== 主循环
  // 宽屏对手信息介绍渐进放大：
  // - 3:4、4:3 及以内（aspect <= 4/3）严格保持 1.0 不变
  // - 超出 4:3 后随画幅比例平滑放大，16:9（含 1080p / 2K）显著充实两侧留白，同时按宽高安全限幅不挡宝可梦与底部按钮
  updateOppPanelScale() {
    const root = document.documentElement;
    if (window.__PK_MOBILE_LANDSCAPE) {
      root.style.setProperty('--opp-scale', '1');
      return;
    }
    const w = window.innerWidth || 1280;
    const h = Math.max(1, window.innerHeight || 720);
    const ar = w / h;
    const AR_START = 4 / 3;
    const AR_WIDE = 16 / 9;
    if (ar <= AR_START + 0.002) {
      root.style.setProperty('--opp-scale', '1');
      return;
    }
    // 0 (4:3) -> 1 (16:9) -> 上限 1.25 (21:9 超宽屏)
    const arProgress = Math.min(1.25, (ar - AR_START) / (AR_WIDE - AR_START));
    // 16:9 目标倍率（较初版收敛为 0.85 倍）：1080p ~1.24x、2K ~1.60x，并按当前画幅从 4:3 (1.0x) 平滑插值
    const baseW = w <= 900 ? 214 : (w <= 1180 ? 252 : (h <= 760 ? 264 : 296));
    const wideTarget = Math.min(1.60, Math.max(1.06, (w / 1320) * 0.85));
    let scale = 1 + (wideTarget - 1) * arProgress;
    // 安全限幅：单侧不超过屏宽约 20.8%，高度不超过屏高约 41%（避免撞到宝可梦或底部卡包/图鉴入口）
    const maxByW = (w * 0.208) / baseW;
    const maxByH = (h * 0.41) / 290;
    scale = Math.max(1, Math.min(scale, maxByW, maxByH));
    root.style.setProperty('--opp-scale', scale.toFixed(3));
  }

  startLoop() {
    this.clockLast = performance.now();
    const frame = (now) => {
      if (globalThis.__PK_MOBILE_LANDSCAPE && (document.hidden || !this.scene.frameBudget.due(now))) {
        requestAnimationFrame(frame);
        return;
      }
      const rawDt = (now - this.clockLast) / 1000;
      this.clockLast = now;
      if (!this.paused && this.scene) {
        const phone = globalThis.__PK_MOBILE_LANDSCAPE;
        const dt = Math.min(phone ? .125 : .05, Math.max(0, rawDt));
        this.time += dt;
        this.scene.pointer.x = this.pointer.x;
        this.scene.pointer.y = this.pointer.y;
        if (phone && document.body.classList.contains('result-open')) {
          // 结算面板覆盖牌桌，继续显示最后一帧，不在背后渲染。
          requestAnimationFrame(frame);
          return;
        }
        this.scene.tuneQuality(rawDt);
        this.scene.update(dt, this.time);
        if (this.preDeal) {
          const seats = this.scene.seats;
          if (this.state.phase === 'entering' && seats.left?.intro >= 1 && seats.right?.intro >= 1) {
            this.state.phase = 'ready';
            $('startLabel').textContent = '开始牌局';
            $('btnStart').disabled = false;
          }
          requestAnimationFrame(frame);
          return;
        }
        if (!this.nextLabel || now >= this.nextLabel || (phone && !this.scene.restCamera)) {
          this.updateFanBadges();
          this.nextLabel = now + (phone ? 66 : 30);
        }
        if (!phone || this.labelW !== innerWidth || this.labelH !== innerHeight) {
          this.labelW = innerWidth; this.labelH = innerHeight;
          this.updateBubblePositions();
        }
        this.tickBanter();
        this.tickTurnTimer(Math.min(1, Math.max(0, rawDt)));
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ================================================================== 开局 / 发牌
  enrich(card) {
    const e = this.dexById.get(card.id);
    return {
      ...card,
      tier: e?.tier || card.tier || 'M',
      desc: e?.desc_zh || e?.desc || '',
      genus: e?.genus_zh || e?.genus_en || '',
      typesZh: e?.types_zh || [],
      num: e?.num || card.id,
      // 斗地主实力：星级同时决定这只宝可梦打牌时的智力
      strength: strengthOf({ ...card, tier: e?.tier || card.tier || 'M' }),
    };
  }

  // 按当前难度模式抽两位互不相同的对手（先按星级权重抽档，再在档内抽一只）
  pickOpponents() {
    const weights = modeWeights(this.mode, this.results);
    const items = this.cards.map((c) => ({ id: c.id, stars: this.starById.get(c.id) || 1 }));
    const picked = pickByStars(items, weights, Math.random, 2);
    return picked.map((p) => this.byId.get(p.id)).filter(Boolean);
  }

  // 先把下一局的模型、纹理、动画和站位全部准备好，再同时替换两侧座位。
  // 电脑额外保留一组应对连续重开，手机只预备一组。切换难度或胜率改变时，按新权重重新匹配。
  warmOpponents() {
    const key = this.mode + ':' + modeWeights(this.mode, this.results).join(',');
    if (this.pairKey !== key) {
      for (const old of this.upcoming || []) this.dropPair(old);
      this.pairKey = key;
      this.upcoming = [];
    }
    if (!this.upcoming.length) this.queuePair();
    else if (this.upcoming[0].done) this.scheduleReserve(this.upcoming[0]);
    return this.upcoming[0];
  }

  scheduleReserve(pair) {
    if (globalThis.__PK_MOBILE_LANDSCAPE || navigator.connection?.saveData ||
        this.upcoming.length !== 1 || this.upcoming[0] !== pair || pair.pendingReserve) return;
    pair.pendingReserve = setTimeout(() => {
      pair.pendingReserve = null;
      if (this.upcoming.length === 1 && this.upcoming[0] === pair && !document.hidden)
        this.queuePair();
    }, 450);
  }

  dropPair(pair) {
    clearTimeout(pair.pendingReserve);
    pair.controller.abort();
    for (const model of pair.models) if (model) this.scene.releasePrepared(model);
    pair.models.length = 0;
  }

  queuePair() {
    const cards = this.pickOpponents();
    const pair = { cards, mode: this.mode, controller: new AbortController(), models: [], done: false };
    this.upcoming.push(pair);
    const { signal } = pair.controller;
    const timeout = setTimeout(() => pair.controller.abort(), this.state.players.length ? 8500 : 18000);
    const load = async (card, i) => {
      const model = await this.scene.prepareOpponent(card, signal);
      if (signal.aborted) this.scene.releasePrepared(model);
      else pair.models[i] = model;
    };
    // 取消时即刻解除等待，即便某个浏览器的图片解码还没有回调。
    const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(false), {once:true}));
    const loaded = Promise.all(cards.map(load)).then(() => cards.length === 2 && !signal.aborted,
      err => {
        if (!signal.aborted) console.warn('[game] 对手预载失败', err);
        return false;
      });
    pair.ready = Promise.race([loaded, cancelled]).then(ok => {
      clearTimeout(timeout);
      pair.done = true;
      if (!ok) {
        this.dropPair(pair);
        this.upcoming = this.upcoming.filter(x => x !== pair);
        return null;
      }
      this.scheduleReserve(pair);
      return pair;
    });
    return pair;
  }

  async takeOpponents(first) {
    const primary = this.warmOpponents();
    // 取走正在等待的对象，切换难度只影响下一局，不中断正在进行的开局。
    const reserve = this.upcoming[1];
    const chosen = reserve?.done && !primary.done ? reserve : primary;
    this.upcoming.splice(this.upcoming.indexOf(chosen), 1);
    let timer;
    const wait = (pair, ms) => Promise.race([
      pair.ready,
      new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); }),
    ]).finally(() => clearTimeout(timer));
    const ready = await wait(chosen, first ? 18000 : this.upcoming.length ? 900 : 4000);
    if (ready) return ready;
    this.dropPair(chosen);
    const retry = this.warmOpponents();
    this.upcoming.shift();
    const result = await wait(retry, first ? 14000 : 4500);
    if (!result) this.dropPair(retry);
    return result;
  }

  async startRound(waitForStart = false) {
    const phone = globalThis.__PK_MOBILE_LANDSCAPE;
    if (this.openingPair || !this.back) return;
    this.openingPair = true;
    const s = this.state;
    const token = ++s.token;
    this.cancelPending();
    this.cancelQuotes();
    this.scene.holdIntro = true;
    this.scene.cancelDeal?.();
    this.dealShow = null;
    this.dealing = null;
    this.banterAt = performance.now() / 1000 + 6 + Math.random() * 4;
    s.phase = waitForStart ? 'seating' : 'dealing';
    s.bottom = [];
    s.selected.clear();
    s.hintIndex = 0;
    s.landlord = null;
    s.lastMove = null; s.passes = 0; s.winner = null;
    s.humanWon = null; s.landlordWon = null; s.capturedList = []; s.captureTargets = []; s.lootList = []; s.xpResult = null;
    s.robMult = 1; s.bombMult = 1; s.multiplier = 1; s.spring = 1; s.totalMult = 1;
    s.playCounts = [0, 0, 0]; s.playedCards = [0, 0, 0]; s.playedRanks = new Uint8Array(18);
    this.hideResult(); this.hideRules(); this.hideActions(); this.hideBubbles();
    this.clearLootCards();
    this.hideReveal();
    this.hideMatches();
    this.hidePlayBanner();
    this.hideSkillBanner();
    this.hideBossBanner();
    this.scene.clearAllZones();
    this.scene.setActiveSeat(null);
    this.highlightPanel(null);
    $('hand').replaceChildren();
    $('bcList').replaceChildren();
    const restart = $('btnRestart');
    restart.disabled = true;
    this.updateChips('洗牌中', 1, null);
    this.setHandInfo('正在洗牌…', '');
    const showShuffle = setTimeout(() => {
      if (waitForStart || token !== s.token) return;
      this.renderBottom(null);
      $('bcList').classList.add('shuffling');
      sfx('shuffle');
    }, 120);
    let plan;
    try {
      plan = await this.takeOpponents(waitForStart);
    } finally {
      clearTimeout(showShuffle);
      $('bcList').classList.remove('shuffling');
      $('bcList').replaceChildren();
      restart.disabled = false;
      this.openingPair = false;
    }
    if (token !== s.token) {
      if (plan) this.dropPair(plan);
      return;
    }
    if (!plan) {
      this.scene.holdIntro = false;
      if (waitForStart) {
        throw new Error('对手模型加载超时');
      } else {
        this.updateChips('待重试', 1, null);
        this.setHandInfo('模型加载超时，请点击右上角重新开局', '');
      }
      return;
    }
    const picked = plan.cards;
    const monR = this.enrich(picked[0]);
    const monL = this.enrich(picked[1]);
    // 每只登场宝可梦按设定概率（默认 5%，F12 开发者面板可调）判定是否为闪光宝可梦
    const forceS = this._forceShiny || null;
    this._forceShiny = null;
    monR.shiny = forceS && forceS.right !== undefined ? !!forceS.right : rollShinyPokemon();
    monL.shiny = forceS && forceS.left !== undefined ? !!forceS.left : rollShinyPokemon();
    s.players = [
      { id: 0, name: '你', isHuman: true, hand: [], isLandlord: false, mon: null, side: null, captured: false },
      { id: 1, name: monR.name, isHuman: false, hand: [], isLandlord: false, mon: monR, side: 'right', captured: false },
      { id: 2, name: monL.name, isHuman: false, hand: [], isLandlord: false, mon: monL, side: 'left', captured: false },
    ];
    s.current = null;
    this.updateOppPanels();
    this.scene.setActiveSeat(null);

    this.scene.placePrepared('right', monR, plan.models[0]);
    this.scene.placePrepared('left', monL, plan.models[1]);
    this.scene.setFanCount('left', 0);
    this.scene.setFanCount('right', 0);
    plan.models.length = 0;
    // 两个模型都确认就绪后再让下一组排队，避免点击重开才开始请求。
    this.warmOpponents();

    if (waitForStart) {
      s.phase = 'entering';
      this.hideBoot();
    }
    this.scene.holdIntro = false;
    // 神兽 / 5★ 强敌登场横幅（普通 1~4★ 闪光保持轻柔克制，不触发大横幅）
    // 改难度只重排等待中的对手，本局的登场与战绩沿用匹配时的难度。
    s.mode = plan.mode ?? this.mode;
    const intro = entrance([monL, monR], this.starById, s.mode);
    this.syncDuelBgm({ newRound: true, intro });
    const { bosses, divine } = intro;
    const bossHasShiny = bosses.some((m) => m && m.shiny);
    if (bosses.length) {
      this.showBossBanner(bosses, divine, bossHasShiny);
      if (!waitForStart) {
        await this.sleep(phone ? .24 : divine ? 0.95 : 0.72);
        if (token !== s.token) return;
      }
    } else {
      this.hideBossBanner();
    }

    if (!waitForStart) await this.playRound(token);
  }

  async playRound(token, immediate = false) {
    const s = this.state;
    // 最多重发几次，避免极端情况下一直没人叫地主
    for (let attempt = 0; attempt < 8; attempt++) {
      if (token !== s.token) return;
      this.dealCards();
      // 发牌动画：牌堆在桌心，逐张发给三家，最后 3 张飞向底牌位
      await this.playDeal(token, immediate && attempt === 0);
      if (token !== s.token) return;
      if (attempt === 0) {
        const opp = this.randomOpponent();
        if (opp) this.quoteLater(opp.id, 'greet', 950, 1);
      }
      const result = await this.runBidding(token);
      if (token !== s.token || result === undefined) return;
      if (result !== 'redeal') {
        await this.beginPlay(result, token);
        return;
      }
      this.toast('三家都不叫，重新发牌', 1500);
      this.setHandInfo('三家都不叫，重新发牌…', '');
      await this.sleep(1.0);
      if (token !== s.token) return;
      this.hideBubbles();
    }
    // 理论上不会走到这里：强制让随机一家当地主
    await this.beginPlay(Math.floor(Math.random() * 3), token);
  }

  async restart() {
    // 收复演出 / 冲印展示进行中不打断；收复完成（结果弹窗已出）后「再来一局」必须能重新开局
    if (this.preDeal) return this.prepareTable();
    if (this.captureBusy || this.openingPair || !this.back) return;
    const now = performance.now();
    if (now - this.lastRestartAt < 400) return;
    this.lastRestartAt = now;
    this.pages.close({ redeal: false });
    this.toast('重新开局', 1200);
    await this.startRound(false);
  }

  cancelPending() {
    this.stopTurnTimer();
    if (this.pendingBid) {
      const r = this.pendingBid.resolve;
      this.pendingBid = null;
      try { r(false); } catch { /* ignore */ }
    }
    if (this.pendingPlay) {
      const r = this.pendingPlay.resolve;
      this.pendingPlay = null;
      try { r(null); } catch { /* ignore */ }
    }
    if (this.pendingContinue) {
      const r = this.pendingContinue.resolve;
      this.pendingContinue = null;
      try { r(false); } catch { /* ignore */ }
    }
  }

  // 逻辑发牌：只定手牌 / 底牌，界面上的牌由 playDeal() 的发牌动画逐张发出
  dealCards() {
    const s = this.state;
    // 整副牌多轮重洗后再落定：洗得更散，三家都不容易一把抓出成串的顺子
    const deck = dealDeck();
    s.players[0].hand = sortHand(deck.slice(0, 17));
    s.players[1].hand = sortAsc(deck.slice(17, 34));
    s.players[2].hand = sortAsc(deck.slice(34, 51));
    s.bottom = deck.slice(51, 54);
    s.landlord = null;
    s.lastMove = null; s.passes = 0; s.winner = null;
    s.robMult = 1; s.bombMult = 1; s.multiplier = 1; s.spring = 1; s.totalMult = 1;
    s.playCounts = [0, 0, 0]; s.playedCards = [0, 0, 0]; s.playedRanks = new Uint8Array(18);
    s.selected.clear(); s.hintIndex = 0;
    for (const p of s.players) { p.isLandlord = false; p.captured = false; }
    s.phase = 'dealing';
    this.scene.clearAllZones();
    this.hidePlayBanner();
    this.scene.setFanCount('right', 0);
    this.scene.setFanCount('left', 0);
    // 发牌演出期间，界面上显示的张数从 0 开始逐张增长
    this.dealShow = { 1: 0, 2: 0 };
    this.dealing = null;
    $('hand').innerHTML = '';
    $('bcList').innerHTML = '';
    this.updateOppPanels();
    this.renderFanBadges();
    this.updateChips('发牌中', 1, null);
  }

  // 发牌演出：等宝可梦的全息入场结束后，牌堆在桌心，51 张牌按「你 → 下家 → 上家」逐张发出，
  // 最后 3 张飞向顶部的底牌位；发完才进入叫地主
  async playDeal(token, immediate = false) {
    const s = this.state;
    this.setHandInfo('正在发牌…', '');
    // Wait for the actual scan and landing even when rendering below 20 fps.
    const phone = globalThis.__PK_MOBILE_LANDSCAPE;
    for (let i = 0; i < (phone ? 10 : 160); i++) {
      const seats = this.scene.seats || {};
      if (['left', 'right'].every((k) => !seats[k] || seats[k].intro >= (phone ? .55 : 1))) break;
      await this.sleep(phone ? .03 : .05);
      if (token !== s.token) return;
    }
    if (!this.paused) sfx('shuffle');
    if (!immediate && !phone) await this.sleep(.22);
    if (token !== s.token) return;
    const bc = document.getElementById('bcList');
    const br = bc ? bc.getBoundingClientRect() : null;
    const bottomScreen = br && br.width > 2
      ? { x: br.left + br.width / 2, y: br.top + br.height / 2 }
      : { x: window.innerWidth / 2, y: 70 };
    // 手牌先全部建好但藏着，发到谁就亮谁
    this.dealing = { from: this.scene.deckScreenPos(), shown: 0 };
    this.renderHand({ dealing: true, from: this.dealing.from, shown: 0 });
    const order = [];
    for (let i = 0; i < 51; i++) order.push(['human', 'right', 'left'][i % 3]);
    for (let i = 0; i < 3; i++) order.push('bottom');
    const counts = { human: 0, right: 0, left: 0, bottom: 0 };
    await this.scene.dealAnimation({
      ...(phone ? { stagger: .014, dur: .22 } : {}),
      order,
      bottomScreen,
      onLaunch: (kind, i) => {
        const pan = kind === 'left' ? -.53 : kind === 'right' ? .53 : 0;
        if (!this.paused) sfx('deal', .92 + ((i*7)%11)*.021, pan);
        if (kind !== 'human') return;
        this.revealHandCard(counts.human++);
      },
      onLand: (kind, i) => {
        const pan = kind === 'left' ? -.53 : kind === 'right' ? .53 : 0;
        if (!this.paused) sfx(kind === 'bottom' ? 'land' : 'fan', .9+(i%5)*.047, pan);
        if (kind === 'bottom') {
          if (++counts.bottom === 3) this.renderBottom(null);
          return;
        }
        const pid = kind === 'right' ? 1 : 2;
        counts[kind]++;
        this.scene.setFanCount(kind, counts[kind]);
        if (this.dealShow) this.dealShow[pid] = counts[kind];
        if (phone) {
          const el = $(pid === 1 ? 'panelRight' : 'panelLeft');
          const counter = el.querySelector('.op-count b');
          const bar = el.querySelector('.op-bar i');
          if (counter) counter.textContent = counts[kind];
          if (bar) bar.style.width = counts[kind] * 5 + '%';
        } else this.renderOppPanel(pid);
        this.renderFanBadges();
      },
    });
    if (token !== s.token) return;
    this.dealShow = null;
    this.dealing = null;
    s.phase = 'bidding';
    this.renderHand();
    this.renderBottom(null);
    this.scene.setFanCount('right', 17);
    this.scene.setFanCount('left', 17);
    this.updateOppPanels();
    this.renderFanBadges();
    this.updateChips('叫地主', 1, null);
  }

  // 发牌时亮出第 i 张手牌（从牌堆位置飞进扇面）
  revealHandCard(i) {
    if (this.dealing) this.dealing.shown = Math.max(this.dealing.shown, i + 1);
    const el = this.handEl.children[i];
    if (!el || !el.classList.contains('deal-wait')) return;
    el.classList.remove('deal-wait');
    el.classList.add('deal-in');
    el.addEventListener('animationend', e => {
      if (e.animationName === 'hcardDeal' && !this.paused && el.isConnected) sfx('fan',1.13);
    });
  }

  // 界面上该显示的剩余张数（发牌演出期间按已发出的张数显示）
  shownCount(pid) {
    const d = this.dealShow;
    if (d && d[pid] != null) return d[pid];
    const p = this.state.players[pid];
    return p ? p.hand.length : 0;
  }

  // ================================================================== 叫地主 / 抢地主
  askHumanBid(kind, token) {
    return new Promise((resolve) => {
      this.pendingBid = { resolve, kind, token };
      if (!this.paused) sfx('hint', .83);
      this.showBidActions(kind);
      this.startTurnTimer('bid', token);
      if (kind === 'call') {
        this.setHandInfo('轮到你叫地主', '叫地主后其他人可以抢；没人抢时你成为地主，倍数 ×1');
      } else {
        this.setHandInfo('轮到你抢地主', '抢地主成功会使全场倍数 ×2');
      }
    });
  }

  answerBid(yes) {
    const p = this.pendingBid;
    if (!p) return;
    this.stopTurnTimer();
    this.pendingBid = null;
    this.hideActions();
    p.resolve(!!yes);
  }

  async runBidding(token) {
    const s = this.state;
    s.phase = 'bidding';
    let bidTurn = Math.floor(Math.random() * 3);
    let candidate = -1;
    let asked = 0;

    // 第一轮：叫地主
    while (candidate < 0) {
      if (token !== s.token) return undefined;
      const p = bidTurn;
      const player = s.players[p];
      this.scene.setActiveSeat(p === 0 ? null : player.side);
      this.highlightPanel(p);
      let yes;
      if (p === 0) {
        yes = await this.askHumanBid('call', token);
        if (token !== s.token) return undefined;
      } else {
        this.setHandInfo(`${player.name} 正在考虑是否叫地主…`, '');
        await this.sleep(0.7 + Math.random() * 0.35);
        if (token !== s.token) return undefined;
        yes = aiBid(player.hand, { robbed: false, rng: Math.random, skill: player.mon?.strength?.skill ?? 1 });
      }
      asked++;
      if (yes) {
        candidate = p;
        this.say(p, '叫地主', 'call', 1150);
        if (p !== 0) {
          this.scene.playSeatAction(player.side);
          this.scene.setFanCount(player.side, player.hand.length);
          this.quoteLater(p, 'bid_call', 1260, 0.95);
        }
      } else {
        this.say(p, '不叫', 'pass', 1000);
        if (p !== 0) this.quoteLater(p, 'bid_pass', 1080, 0.85);
      }
      this.scene.setActiveSeat(null);
      this.highlightPanel(null);
      if (candidate < 0) {
        bidTurn = (bidTurn + 1) % 3;
        if (asked >= 3) return 'redeal';
        await this.sleep(0.5);
      }
    }
    await this.sleep(0.45);
    if (token !== s.token) return undefined;

    // 第二轮：抢地主（每次成功抢地主 ×2；上限 4 次，前一位叫/抢者可反抢）
    const queue = [(candidate + 1) % 3, (candidate + 2) % 3];
    let robs = 0;
    while (queue.length) {
      if (token !== s.token) return undefined;
      const p = queue.shift();
      const player = s.players[p];
      this.scene.setActiveSeat(p === 0 ? null : player.side);
      this.highlightPanel(p);
      let yes;
      if (p === 0) {
        yes = await this.askHumanBid('rob', token);
        if (token !== s.token) return undefined;
      } else {
        this.setHandInfo(`${player.name} 正在考虑是否抢地主…`, '');
        await this.sleep(0.7 + Math.random() * 0.35);
        if (token !== s.token) return undefined;
        yes = aiBid(player.hand, { robbed: true, rng: Math.random, skill: player.mon?.strength?.skill ?? 1 });
      }
      if (yes) {
        const prev = candidate;
        candidate = p;
        robs++;
        s.robMult *= 2;
        s.multiplier = s.robMult * s.bombMult;
        this.updateChips('抢地主', s.multiplier, null);
        this.pulseMulti();
        this.say(p, '抢地主', 'call', 1150);
        if (p !== 0) {
          this.scene.playSeatAction(player.side);
          this.quoteLater(p, 'rob', 1260, 0.95);
        }
        if (robs < 4) queue.push(prev);
      } else {
        this.say(p, '不抢', 'pass', 1000);
        if (p !== 0) this.quoteLater(p, 'rob_pass', 1080, 0.85);
      }
      this.scene.setActiveSeat(null);
      this.highlightPanel(null);
      if (queue.length) {
        await this.sleep(0.52);
        if (token !== s.token) return undefined;
      }
    }
    await this.sleep(0.35);
    return candidate;
  }

  async beginPlay(landlordId, token) {
    const s = this.state;
    s.landlord = landlordId;
    s.phase = 'playing';
    for (const p of s.players) p.isLandlord = (p.id === landlordId);
    const p = s.players[landlordId];
    p.hand = sortHand([...p.hand, ...s.bottom]);
    if (landlordId === 0) this.renderHand();
    else this.scene.setFanCount(p.side, p.hand.length);
    this.renderBottom(s.bottom, true);
    this.updateOppPanels();
    this.updateChips('出牌阶段', s.multiplier, this.landlordLabel());
    this.renderFanBadges();
    this.say(landlordId, '地主', 'call', 1150);
    if (landlordId !== 0) {
      this.scene.playSeatAction(p.side);
      this.quoteLater(landlordId, 'landlord', 1260, 1);
    }
    this.setHandInfo(
      landlordId === 0 ? '你是地主，先出牌' : `${p.name} 是地主，先出牌`,
      landlordId === 0 ? `手牌 ${p.hand.length} 张 · 底牌已翻开` : `地主手牌 ${p.hand.length} 张`,
    );
    await this.sleep(0.95);
    if (token !== s.token) return;
    await this.runPlaying(landlordId, token);
  }

  // ================================================================== 出牌回合
  async runPlaying(first, token) {
    const s = this.state;
    s.phase = 'playing';
    let current = first;
    while (true) {
      if (token !== s.token) return;
      s.current = current;
      const p = s.players[current];

      // 两家放弃后：上家重新获得自由首出，清空桌面牌区
      if (s.lastMove && s.lastMove.player === current) {
        s.lastMove = null; s.passes = 0;
        if (!this.paused) sfx('clear');
        this.scene.clearAllZones();
        this.hideBubbles();
        this.hidePlayBanner();
      }
      const prev = s.lastMove && s.lastMove.player !== current ? s.lastMove : null;
      this.scene.setActiveSeat(current === 0 ? null : p.side);
      this.highlightPanel(current);

      if (current === 0) {
        const prevName = prev ? s.players[prev.player].name : '';
        this.setHandInfo(
          prev ? `轮到你出牌 · 请压过 ${prevName} 的${COMBO_NAMES[prev.combo.type] || '牌'}` : '轮到你出牌 · 自由出牌',
          prev ? '选择手牌后点击「出牌」，或点「提示」' : '可先出任意合法牌型',
        );
        const res = await this.humanTurn(prev, token);
        if (token !== s.token) return;
        if (res && res.cards && res.cards.length) {
          await this.doPlay(0, res.cards, token);
          if (token !== s.token) return;
        } else {
          this.doPass(0);
          await this.sleep(0.42);
          if (token !== s.token) return;
        }
      } else {
        this.hideActions();
        this.setHandInfo(`${p.name} 正在思考…`, `剩余 ${p.hand.length} 张`);
        this.quoteLater(current, 'turn_start', 300, 0.55);
        await this.sleep(0.78 + Math.random() * 0.42);
        if (token !== s.token) return;
        const move = chooseAIMove(
          p.hand,
          prev ? { player: prev.player, cards: prev.cards, combo: prev.combo } : null,
          {
            player: current,
            landlord: s.landlord,
            counts: s.players.map((x) => x.hand.length),
            handSize: p.hand.length,
            rng: Math.random,
            // 星级越低，这只宝可梦打牌越容易犯糊涂
            skill: p.mon?.strength?.skill ?? 1,
            playedRanks: s.playedRanks,
          },
        );
        if (move && move.length && parseCombo(move)) {
          await this.doPlay(current, move, token);
          if (token !== s.token) return;
        } else {
          this.doPass(current);
          await this.sleep(0.55);
          if (token !== s.token) return;
        }
      }

      const winner = s.players.findIndex((x) => x.hand.length === 0);
      if (winner >= 0) {
        await this.endRound(winner, token);
        return;
      }
      current = (current + 1) % 3;
      await this.sleep(0.16);
    }
  }

  humanTurn(prev, token) {
    const s = this.state;
    return new Promise((resolve) => {
      s.selected.clear();
      s.hintIndex = 0;
      this.renderHand();
      this.pendingPlay = { resolve, prev, token };
      if (!this.paused) sfx('yourTurn');
      this.showPlayActions(!!prev);
      this.startTurnTimer('play', token);
      this.updateSelectionState();
    });
  }

  selectedCards() {
    const s = this.state;
    const p = s.players[0];
    if (!p) return [];
    return p.hand.filter((c) => s.selected.has(c.id));
  }

  showPlayActions(canPass) {
    const bid = $('bidActions'); bid.classList.remove('show');
    const play = $('playActions'); play.classList.add('show');
    $('hud').classList.add('actions-open');
    $('btnPass').classList.toggle('hidden', !canPass);
    $('btnHint').classList.remove('hidden');
    $('btnHint').disabled = false;
    $('btnPass').disabled = false;
    $('btnPlay').disabled = true;
    $('btnPlay').classList.remove('ready');
    this.handEl.classList.remove('locked');
    this.updateZoneGhost();
  }

  // 轮到你时「提示条 + 按钮」所在的 UI 带会压到人类出牌区上一次出的牌：
  // 把牌面淡成半透明，让 UI 站在前面（出牌 / 不出后恢复原样）
  updateZoneGhost() {
    if (!this.scene) return;
    const open = $('hud').classList.contains('actions-open');
    if (!globalThis.__PK_IOS) this.scene.setZoneGhost(0, open && this.humanZoneUnderUi());
  }

  // 人类出牌区的牌在屏幕上是否伸进了 UI 带（按钮底边 + 按钮高 + 8px 间隙 + 提示条高）
  humanZoneUnderUi() {
    const sc = this.scene;
    const meshes = sc.zones?.[0] || [];
    if (!meshes.length || !sc.camera) return false;
    const c = sc.canvas.getBoundingClientRect();
    const v = new THREE.Vector3();
    let y1 = -Infinity;
    for (const m of meshes) {
      m.updateWorldMatrix(true, false);
      const hw = m.scale.x / 2, hh = m.scale.y / 2;
      for (const [lx, ly] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) {
        v.set(lx, ly, 0).applyMatrix4(m.matrixWorld).project(sc.camera);
        y1 = Math.max(y1, c.top + (-v.y * 0.5 + 0.5) * c.height);
      }
    }
    if (!Number.isFinite(y1)) return false;
    // 用探针解析 CSS 变量（clamp / 媒体查询交给浏览器算）
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:-9999px;bottom:var(--ui-bottom);width:1px;height:var(--act-h);visibility:hidden;pointer-events:none;';
    document.body.appendChild(probe);
    const pr = probe.getBoundingClientRect();
    probe.remove();
    if (pr.height < 1) return false;
    const hintH = $('handInfo').getBoundingClientRect().height;
    return y1 - (pr.top - 8 - hintH) > 6;
  }

  updateSelectionState() {
    const sub = $('handInfoSub');
    const btnPlay = $('btnPlay');
    const pending = this.pendingPlay;
    if (!pending) return;
    const prev = pending.prev;
    const sel = this.selectedCards();
    if (!sel.length) {
      sub.textContent = prev ? `需要压过：${COMBO_NAMES[prev.combo.type] || '上家'}` : '请选择要出的牌';
      sub.className = '';
      btnPlay.disabled = true;
      btnPlay.classList.remove('ready');
      return;
    }
    const combo = parseCombo(sel);
    if (!combo) {
      sub.textContent = `已选 ${sel.length} 张 · 不是合法牌型`;
      sub.className = 'warn';
      btnPlay.disabled = true;
      btnPlay.classList.remove('ready');
    } else if (prev && !canBeat(combo, prev.combo)) {
      sub.textContent = `已选 ${sel.length} 张 · ${combo.name} 压不过上家`;
      sub.className = 'warn';
      btnPlay.disabled = true;
      btnPlay.classList.remove('ready');
    } else {
      sub.textContent = `已选 ${sel.length} 张 · ${combo.name}`;
      sub.className = 'good';
      btnPlay.disabled = false;
      btnPlay.classList.add('ready');
    }
  }

  onCardClick(cid) {
    const s = this.state;
    const pending = this.pendingPlay;
    if (!pending || pending.token !== s.token) return;
    if (s.phase !== 'playing' || s.current !== 0) return;
    if (s.selected.has(cid)) s.selected.delete(cid); else s.selected.add(cid);
    const el = this.handEl.querySelector(`[data-cid="${cid}"]`);
    sfx(s.selected.has(cid) ? 'pick' : 'drop');
    if (el) el.classList.toggle('selected', s.selected.has(cid));
    this.updateSelectionState();
  }

  onPlayClick() {
    const pending = this.pendingPlay;
    if (!pending || pending.token !== this.state.token) return;
    const sel = this.selectedCards();
    const combo = parseCombo(sel);
    if (!combo) return;
    if (pending.prev && !canBeat(combo, pending.prev.combo)) return;
    this.stopTurnTimer();
    this.pendingPlay = null;
    this.hideActions();
    pending.resolve({ cards: sel });
  }

  onPassClick() {
    const pending = this.pendingPlay;
    if (!pending || !pending.prev || pending.token !== this.state.token) return;
    this.stopTurnTimer();
    this.pendingPlay = null;
    this.hideActions();
    pending.resolve(null);
  }

  // ---------- 叫地主 / 抢地主 / 出牌倒计时 ----------
  startTurnTimer(kind, token, seconds) {
    this.turnTimer = createTurnTimer(kind, token, seconds);
    if (!this.turnTimer) return this.stopTurnTimer();
    const el = $('turnTimer');
    if (el) el.title = `操作倒计时（${this.turnTimer.total} 秒）`;
    this.renderTurnTimer();
  }

  stopTurnTimer() {
    this.turnTimer = null;
    const el = $('turnTimer');
    if (el) {
      el.classList.add('hidden');
      el.classList.remove('urgent');
    }
  }

  renderTurnTimer() {
    const el = $('turnTimer');
    const secEl = $('turnTimerSec');
    const arcEl = $('turnTimerArc');
    const t = this.turnTimer;
    if (!el || !t) return;
    el.classList.remove('hidden');
    const sec = Math.max(0, Math.ceil(t.left));
    if (secEl && secEl.textContent !== String(sec)) secEl.textContent = String(sec);
    if (arcEl) {
      const ratio = Math.max(0, Math.min(1, t.left / Math.max(0.1, t.total)));
      arcEl.setAttribute('stroke-dashoffset', (94.25 * (1 - ratio)).toFixed(2));
    }
    el.classList.toggle('urgent', sec <= 5 && sec > 0);
  }

  tickTurnTimer(dt) {
    const t = this.turnTimer;
    if (!t || this.settingsOpen) return;
    if (t.token !== this.state.token) { this.stopTurnTimer(); return; }
    t.left = Math.max(0, t.left - dt);
    const sec = Math.ceil(t.left);
    if (sec < t.lastSec && sec <= 5 && sec > 0 && !this.paused) {
      sfx('dial', 1.18 + (5 - sec) * 0.05);
    }
    if (!globalThis.__PK_MOBILE_LANDSCAPE || sec !== t.lastSec || Math.floor(t.left*6) !== t.arcTick) {
      t.arcTick = Math.floor(t.left*6);
      this.renderTurnTimer();
    }
    t.lastSec = sec;
    if (t.left <= 0) {
      const kind = t.kind;
      this.stopTurnTimer();
      if (kind === 'bid' && this.pendingBid) {
        const isCall = this.pendingBid.kind === 'call';
        this.toast(isCall ? '超时自动不叫' : '超时自动不抢', 1400);
        this.answerBid(false);
      } else if (kind === 'play' && this.pendingPlay) {
        const pending = this.pendingPlay;
        if (pending.prev) {
          this.toast('超时自动不出', 1400);
          this.onPassClick();
        } else {
          const hand = this.state.players[0]?.hand || [];
          const auto = hintMove(hand, null, 0, Math.random) || (hand.length ? [hand[hand.length - 1]] : null);
          this.pendingPlay = null;
          this.hideActions();
          this.toast('超时自动出牌', 1400);
          pending.resolve(auto && auto.length ? { cards: auto } : null);
        }
      }
    }
  }

  onHintClick() {
    const s = this.state;
    const pending = this.pendingPlay;
    if (!pending || pending.token !== s.token) return;
    const hand = s.players[0].hand;
    const prev = pending.prev;
    const hint = hintMove(
      hand,
      prev ? { player: prev.player, cards: prev.cards, combo: prev.combo } : null,
      s.hintIndex++,
      Math.random,
    );
    if (!hint || !hint.length) {
      sfx('invalid');
      this.toast(prev ? '没有能压过上家的牌，可以点「不出」' : '暂时没有可提示的牌', 1700);
      return;
    }
    s.selected = new Set(hint.map((c) => c.id));
    this.renderHand();
    this.updateSelectionState();
  }

  async doPlay(playerId, cards, token) {
    const s = this.state;
    const p = s.players[playerId];
    const combo = parseCombo(cards);
    if (!combo) return;
    const ids = new Set(cards.map((c) => c.id));
    p.hand = p.hand.filter((c) => !ids.has(c.id));
    if (playerId === 0) p.hand = sortHand(p.hand);
    const shown = sortHand(cards);
    s.lastMove = { player: playerId, cards: shown, combo };
    s.passes = 0;
    s.playCounts[playerId]++;
    s.playedCards[playerId] += cards.length;
    if (s.playedRanks) for (const c of cards) if (c.rank >= 3 && c.rank <= 17) s.playedRanks[c.rank]++;
    s.hintIndex = 0;

    const isRocket = combo.type === 'rocket';
    const isFourBomb = combo.type === 'bomb';
    const isBomb = isFourBomb || isRocket;
    const isBigJoker = combo.type === 'single' && cards[0]?.rank === 17;
    const isSmallJoker = combo.type === 'single' && cards[0]?.rank === 16;
    const isSkillMove = isBomb || isBigJoker || isSmallJoker;
    const pan = playerId === 1 ? .4 : playerId === 2 ? -.4 : 0;
    if (!this.paused) {
      const cue = isBomb ? combo.type : combo.type.includes('straight') ? 'run'
        : combo.type.startsWith('airplane') ? 'plane' : cards.length >= 3 ? 'combo' : cards.length === 2 ? 'pair' : 'play';
      sfx(cue, isBomb ? 1 : cards.length === 1 ? 1.08 : .95, pan);
      if (p.hand.length === 1) sfx('alert',1,pan);
    }
    if (isBomb) {
      s.bombMult *= 2;
      s.multiplier = s.robMult * s.bombMult;
      this.updateChips('出牌阶段', s.multiplier, this.landlordLabel());
      this.pulseMulti();
      this.say(playerId, `${isRocket ? '王炸' : '炸弹'} ×2`, 'bomb', 1400);
    } else if (isBigJoker || isSmallJoker) {
      this.say(playerId, isBigJoker ? '大王' : '小王', 'call', 1150);
    } else {
      this.say(playerId, combo.name, '', 1000);
    }

    if (playerId === 0) {
      s.selected.clear();
      this.renderHand();
      this.hideActions();
      this.setHandInfo(`你出了 ${combo.name}`, `剩余 ${p.hand.length} 张`, 'good');
    } else {
      const side = p.side;
      if (!isSkillMove) this.scene.playSeatAction(side);
      this.scene.setFanCount(side, p.hand.length);
      this.setHandInfo(`${p.name} 出了 ${combo.name}`, `剩余 ${p.hand.length} 张`);
    }
    this.scene.showPlayedCards(playerId, playerId === 0 ? null : p.side, shown);
    this.showPlayBanner(playerId, combo, shown, isBomb);
    this.updateOppPanels();
    this.renderFanBadges();

    // 专属特效区分：
    // - 对手宝可梦出炸弹 / 王炸 / 小王 / 大王 → 释放该宝可梦自己的 3D 必杀大招 + 技能播报
    // - 玩家自己出炸弹 / 王炸 / 小王 / 大王 → 不触发宝可梦技能，仅播放精致的炸弹与日月王牌专属特效
    if (isSkillMove) {
      if (playerId !== 0) {
        const skill = skillOf(p.mon?.id, p.mon);
        const power = isRocket ? 1.45 : isFourBomb ? 1.26 : isBigJoker ? 1.12 : 0.96;
        const tag = isRocket ? '王炸奥义' : isFourBomb ? '炸弹奥义' : isBigJoker ? '大王奥义' : '小王奥义';
        this.scene.playSeatSkill?.(p.side, skill, power);
        if (!this.paused) sfx(skill.sfx || 'skillImpact', isRocket ? 1.06 : 1, pan);
        this.showSkillBanner(p.name, skill, tag);
      } else {
        const cardFxKind = isRocket ? 'rocket' : isFourBomb ? 'bomb' : isBigJoker ? 'bigJoker' : 'smallJoker';
        this.scene.playHumanCardFx?.(cardFxKind);
        if (!this.paused && (isBigJoker || isSmallJoker)) {
          sfx('shine', isBigJoker ? 1.08 : 0.96, 0);
        }
      }
    }

    // 语录：对手出牌后自夸 / 人类出牌后对手的反应；对手手牌见底时放话
    if (playerId !== 0) {
      let ev = 'play_single';
      if (combo.type === 'rocket') ev = 'play_rocket';
      else if (combo.type === 'bomb') ev = 'play_bomb';
      else if (combo.type === 'straight') ev = 'play_straight';
      else if (combo.type === 'pair_straight' || combo.type === 'airplane' || combo.type === 'airplane_single' || combo.type === 'airplane_pair') ev = 'play_chain';
      else if (combo.type === 'pair') ev = 'play_pair';
      else if (combo.type === 'triple' || combo.type === 'triple_single' || combo.type === 'triple_pair') ev = 'play_triple';
      const prob = isBomb ? 1 : (ev === 'play_straight' || ev === 'play_chain') ? 0.85 : 0.72;
      this.quoteLater(playerId, ev, isBomb ? 1460 : 1120, prob);
      const left = p.hand.length;
      if (left === 1) this.quoteLater(playerId, 'one_card', 2900, 0.95);
      else if (left > 1 && left <= 4) this.quoteLater(playerId, 'low_cards', 2900, 0.85);
    } else {
      const opp = this.randomOpponent();
      if (opp) {
        if (isBomb) this.quoteLater(opp.id, 'human_bomb', 620, 0.95);
        else this.quoteLater(opp.id, 'play_attack', 760, 0.6);
        const left = p.hand.length;
        const talker = this.randomOpponent(opp.id) || opp;
        if (left === 1) this.quoteLater(talker.id, 'human_one', 1180, 0.9);
        else if (left > 1 && left <= 4) this.quoteLater(talker.id, 'human_low', 1180, 0.7);
      }
    }

    if (isBomb) {
      // 桌心星芒
      this.scene.spawnBurst(this.scene.camera.localToWorld(new THREE.Vector3(0, -0.35, -2.1)), 0xffd98a, 1.2, 0.65, 9);
    }
    await this.sleep(0.52 + (isBomb ? 0.62 : isSkillMove ? 0.48 : 0) + Math.min(0.18, cards.length * 0.018));
  }

  doPass(playerId) {
    const s = this.state;
    s.passes++;
    s.hintIndex = 0;
    this.say(playerId, '不出', 'pass', 1000);
    if (playerId !== 0) {
      this.quoteLater(playerId, 'pass', 1080, 0.85);
      if (s.players[playerId].hand.length === 1) this.quoteLater(playerId, 'one_card', 2700, 0.95);
    } else {
      const opp = this.randomOpponent();
      if (opp) this.quoteLater(opp.id, 'mock_pass', 540, 0.75);
    }
    if (playerId === 0) {
      s.selected.clear();
      this.renderHand();
      this.hideActions();
      this.setHandInfo('你选择不出', this.pendingPlay ? '' : '');
    } else {
      this.setHandInfo(`${s.players[playerId].name} 不出`, '');
    }
  }

  // ================================================================== 结算
  // 记一局打完的牌局：保留最近的对局记录；中途重新开局 / 关页面都走不到这里，所以不计入
  recordMatch() {
    const s = this.state;
    const t = Date.now();
    const uid = `${t}-${Math.random().toString(36).slice(2, 8)}`;
    const opps = [1, 2].map((pid) => {
      const p = s.players[pid];
      return { id: p?.mon?.id ?? null, name: p?.name || '', stars: p?.mon?.strength?.stars ?? 1 };
    });
    const data = addMatch({
      uid,
      t,
      mode: s.mode ?? this.mode,
      win: !!s.humanWon,
      role: s.landlord === 0 ? 'landlord' : 'farmer',
      mult: s.totalMult,
      spring: s.spring,
      opps,
      xpDelta: s.xpResult?.actualDelta ?? 0,
      captured: [],
    });
    this.lastMatchUid = uid;
    this.results = fateStats(data);
    if (this.settingsOpen) this.showDifficulty();
    this.warmOpponents();
  }

  // ---------- 输牌被夺卡 ----------
  // 「卡包里的 SR / UR 卡」= 开包得到的（cardvault.pack.v1 里 r = 2 / 3）+ 收复得到的 UR 卡（pk_ddz_captures_v1）。
  // 地主在对面 → 地主拿一张；你是地主 → 对面两只各拿一张。只动 SR / UR，其余稀有度一张都不碰。
  describeLootCard(pick) {
    const R = RARITY[pick.rarity] || RARITY[0];
    const name = this.byId.get(pick.id)?.name || '未知宝可梦';
    const rank = pick.rank ? `（编号「${pick.rank}」）` : '';
    return {
      src: pick.src, index: pick.index, id: pick.id, rarity: pick.rarity, rank: pick.rank, name, shiny: pick.shiny,
      label: `${pick.shiny ? '闪光 ' : ''}${R.key} · ${R.name}「${name}」${rank}`,
    };
  }

  // 输牌结算：按规矩从卡包里随机拿走 SR / UR 卡并立刻落盘，返回 [{ pid, name, card | null }]（card 为 null = 没抢到）
  takeLoot(winner) {
    syncAlbum(this.cards);
    const s = this.state;
    const takers = s.landlord === 0 ? [1, 2] : [s.landlord];
    takers.sort((a, b) => (b === winner ? 1 : 0) - (a === winner ? 1 : 0)); // 赢家先挑
    const pack = loadPack();
    const caps = loadCaptures();
    const pool = lootPool(pack, caps);
    const out = [];
    for (const pid of takers) {
      const pick = pool.length ? pool.splice(Math.floor(Math.random() * pool.length), 1)[0] : null;
      out.push({ pid, name: s.players[pid]?.name || '', card: pick ? this.describeLootCard(pick) : null });
    }
    // 只有整组写回成功才显示夺卡动画。写失败不能误报丢卡或覆盖收服状态。
    for (const src of ['pack', 'capture']) {
      const picks = out.filter(x => x.card?.src === src);
      if (!picks.length) continue;
      const indices = new Set(picks.map(x => x.card.index));
      const entries = src === 'pack' ? pack : caps;
      const remaining = entries.filter((_, i) => !indices.has(i));
      const saved = src === 'pack' ? savePack(remaining) : saveCaptures(remaining);
      if (!saved) {
        for (const x of picks) { x.card = null; x.unsaved = true; }
        this.toast('本地存储不可用，未能更新背包');
      } else if (src === 'capture') {
        this.syncCaptureOverrides(remaining, picks.map(x => x.card.id));
      }
    }
    return out;
  }

  // 收复记录少了几条之后，藏馆展厅里由收复带出来的 UR / 编号覆盖要跟着重算：
  // 这只宝可梦还有别的收复记录 → 用最近那条的编号；一条都不剩 → 覆盖删掉，展厅还原成默认稀有度
  syncCaptureOverrides(caps, removedIds) {
    try {
      const store = loadStore();
      const ov = store.rarityOverride || {};
      const rk = store.rankOverride || {};
      const latest = new Map();
      for (const c of caps.slice().sort((a, b) => (a.t || 0) - (b.t || 0))) {
        const id = Number(c && c.id);
        if (!Number.isFinite(id)) continue;
        latest.set(id, c.rank === '月' || c.rank === '日' ? c.rank : '日');
      }
      for (const id of removedIds) {
        if (latest.has(id)) { ov[id] = 3; rk[`${id}:3`] = latest.get(id); }
        else { delete ov[id]; delete rk[`${id}:3`]; }
      }
      store.rarityOverride = ov;
      store.rankOverride = rk;
      saveStore(store);
    } catch (err) {
      console.warn('[game] 同步藏馆稀有度覆盖失败', err);
    }
  }

  // ---------- 输牌夺卡动画 ----------
  // 卡包里被选中的那张卡从画面下方升起 → 停在牌桌上亮一下 → 飞到对面宝可梦身上（到达时爆出一团星光）。
  // 动画本身用 Web Animations 关键帧驱动；起飞前的等待用可暂停的 sleep（打开图鉴 / 藏馆时跟着牌局一起停）。
  clearLootCards() {
    const layer = $('lootLayer');
    if (!layer) return;
    for (const el of Array.from(layer.children)) {
      for (const a of el.getAnimations?.() || []) { try { a.cancel(); } catch { /* 已经结束 */ } }
      el.remove();
    }
  }

  // 用卡包 / 藏馆同一套 CardView 着色器渲染被拿走的卡面，保证与卡牌藏馆（图鉴陈列）里的卡牌完全一致
  async renderLootFace(card) {
    if (!card) return null;
    try {
      const vault = this.pages?.pages?.vault;
      if (vault) {
        const app = vault.app || await vault.ensureApp();
        if (app) {
          if (!app.lightReady) await app.loadLight();
          const vCard = app.cards?.find((c) => c.id === card.id);
          if (vCard && app.binder) {
            const rank = card.rank ?? (card.rarity === 3 ? '日' : (app.rankOf ? app.rankOf(vCard, card.rarity) : 'J'));
            const cached = app.binder.thumbs?.get(`${card.id}:${card.rarity}:${rank}${card.shiny ? ':S' : ''}`);
            if (cached) return cached;
            const url = await app.binder.renderCard(vCard, card.rarity, rank, 380, 532, card.shiny);
            if (url) return url;
          }
        }
      }
    } catch (err) {
      console.warn('[game] 藏馆渲染夺卡卡面失败，回退至烘焙器', err);
    }
    const mon = this.byId.get(card.id);
    if (!mon) return null;
    let baker = null;
    try {
      baker = new FlatCardBaker();
      const cv = await baker.bake(mon, card.rarity, card.rank || undefined);
      return cv ? cv.toDataURL('image/png') : null;
    } catch (err) {
      console.warn('[game] 夺卡卡面烘焙失败', err);
      return null;
    } finally {
      if (baker) {
        baker.renderer.dispose();
        baker.renderer.forceContextLoss();
      }
    }
  }

  // 被拿走的卡的卡面：优先使用与卡包 / 藏馆一致的完整卡面贴图；兜底才用文字版样式
  lootCardNode(card, faceUrl = null) {
    const mon = this.byId.get(card.id);
    const R = RARITY[card.rarity] || RARITY[0];
    const el = document.createElement('div');
    el.className = `loot-card r${card.rarity}${faceUrl ? ' has-face' : ''}`;
    el.style.setProperty('--lc', R.color);
    el.style.setProperty('--lc-a', mon?.color || R.color);
    el.dataset.id = String(card.id);
    el.dataset.rarity = String(card.rarity);
    if (faceUrl) {
      const img = new Image();
      img.className = 'lc-face';
      img.src = faceUrl;
      img.alt = card.name || mon?.name || '';
      img.draggable = false;
      el.appendChild(img);
      return el;
    }
    const top = document.createElement('div');
    top.className = 'lc-top';
    const name = document.createElement('b');
    name.textContent = card.name || mon?.name || '未知宝可梦';
    const no = document.createElement('i');
    no.textContent = mon?.setNo ? `NO.${mon.setNo}` : '';
    top.append(name, no);
    const art = document.createElement('div');
    art.className = 'lc-art';
    if (mon?.image) {
      const img = new Image();
      img.src = globalThis.__PK_MOBILE_LANDSCAPE ? '/mobile/art/' + String(mon.id).padStart(4, '0') + '.webp' : mon.image;
      img.alt = '';
      img.draggable = false;
      art.appendChild(img);
    }
    const bottom = document.createElement('div');
    bottom.className = 'lc-bottom';
    const rar = document.createElement('span');
    rar.textContent = `${R.key} · ${R.name}`;
    bottom.appendChild(rar);
    if (card.rank) {
      const rank = document.createElement('em');
      rank.textContent = `编号「${card.rank}」`;
      bottom.appendChild(rank);
    }
    el.append(top, art, bottom);
    return el;
  }

  async playLootCard(pid, card, delaySec = 0) {
    const s = this.state;
    const token = s.token;
    const layer = $('lootLayer');
    if (!layer || !this.scene || !card) return;
    // 在起飞前的等待期间提前把真实卡面渲染好，升起时不闪烁、不延迟
    const facePromise = this.renderLootFace(card);
    await this.sleep(delaySec);
    const faceUrl = await facePromise;
    if (token !== s.token || s.phase !== 'settle') return;
    const side = pid === 1 ? 'right' : 'left';
    if (!this.paused) sfx('flip', .8);
    const el = this.lootCardNode(card, faceUrl);
    layer.appendChild(el);
    const vw = window.innerWidth, vh = window.innerHeight;
    const h = el.offsetHeight || 240;
    const showX = vw * 0.5;
    // 停在牌桌正中上方；别压住下面那条结算字幕
    const infoTop = $('handInfo')?.getBoundingClientRect().top ?? vh;
    const showY = Math.max(h * 0.5 + 110, Math.min(vh * 0.56, infoTop - h * 0.5 - 12));
    const startY = vh + h * 0.5 + 24;                      // 画面下方之外
    const tgt = this.scene.projectSeatBody(side);          // 对面宝可梦身体中部的屏幕位置
    const flyX = tgt.visible ? tgt.x : vw * (side === 'left' ? 0.25 : 0.75);
    const flyY = tgt.visible ? tgt.y : vh * 0.3;
    const RISE = 680, HOLD = 560, FLY = 820;
    const total = RISE + HOLD + FLY;
    const o1 = RISE / total, o2 = (RISE + HOLD) / total, o3 = o2 + (1 - o2) * 0.55;
    const dir = flyX < showX ? -1 : 1;
    const midX = showX + (flyX - showX) * 0.55;
    const midY = Math.min(showY, flyY) - Math.min(110, Math.abs(flyX - showX) * 0.16);
    const tr = (x, y, sc, rot) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${sc}) rotate(${rot}deg)`;
    const anim = el.animate([
      // 升起：前半段平缓地滑上来（太快的曲线会在 0.1 秒内就窜到牌桌上），收尾带一点回弹
      { transform: tr(showX, startY, 0.6, -10 * dir), offset: 0, easing: 'cubic-bezier(.35,.4,.3,1)' },
      { transform: tr(showX, showY - 12, 1.05, 2 * dir), offset: o1 * 0.85, easing: 'cubic-bezier(.3,.6,.4,1)' },
      { transform: tr(showX, showY, 1, 0), offset: o1 },
      // 亮一下
      { transform: tr(showX, showY - 8, 1.04, 0), offset: o2, easing: 'cubic-bezier(.6,0,.8,.4)' },
      // 沿一道弧线加速飞向对面宝可梦
      { transform: tr(midX, midY, 0.6, 9 * dir), offset: o3, easing: 'cubic-bezier(.2,.6,.4,1)' },
      { transform: tr(flyX, flyY, 0.14, 16 * dir), offset: 1 },
    ], { duration: total, fill: 'both' });
    // 不透明度单独一条：升起时淡入，飞到跟前才消失（和位移的缓动互不干扰）
    el.animate([
      { opacity: 0, offset: 0 },
      { opacity: 1, offset: 0.08 },
      { opacity: 1, offset: 0.92 },
      { opacity: 0, offset: 1 },
    ], { duration: total, fill: 'both' });
    anim.onfinish = () => {
      el.remove();
      if (token !== s.token || !this.scene) return;
      const R = RARITY[card.rarity] || RARITY[0];
      const world = this.scene.seatBodyWorld(side);
      if (!this.paused) sfx('shine',1,dir*.4);
      // 星芒要让人看清：平缓一点的曲线 + 长一点的时长（默认的 outCubic 0.1 秒就淡没了）
      if (world) this.scene.spawnBurst(world, R.color, 1.35, 0.85, 14, (t) => 1 - Math.pow(1 - t, 1.3));
      this.scene.playSeatAction(side);
    };
    anim.oncancel = () => el.remove();
  }

  async endRound(winner, token) {
    const s = this.state;
    // 牌局结束 → 亮出对面底牌 → 点「继续」→ 结算（phase 依次是 reveal → settle）
    s.phase = 'reveal';
    s.winner = winner;
    this.pendingPlay = null;
    this.pendingBid = null;
    this.hideActions();
    this.hidePlayBanner();
    this.hideSkillBanner();
    this.scene.setActiveSeat(null);
    if (!this.paused) sfx('clear');
    this.highlightPanel(null);
    const landlordWon = winner === s.landlord;
    const spring = springMultiplier({
      landlord: s.landlord, landlordWon, playCounts: s.playCounts, playedCards: s.playedCards,
    });
    s.spring = spring;
    s.landlordWon = landlordWon;
    s.totalMult = s.multiplier * spring;
    if (spring > 1 && !this.paused) sfx('multi',1.15);
    s.humanWon = s.landlord === 0 ? landlordWon : !landlordWon;
    // 训练家等级经验结算（Lv. 1 ~ 100）：按对手宝可梦实力、地主/农民身份与倍数加减经验
    const xpRes = applyRoundXp({
      win: !!s.humanWon,
      isLandlord: s.landlord === 0,
      opponents: [s.players[1]?.mon, s.players[2]?.mon],
      landlordOpp: s.landlord !== 0 ? s.players[s.landlord]?.mon : null,
      totalMult: s.totalMult,
      spring: s.spring,
    });
    s.xpResult = xpRes;
    this.trainer = xpRes.after;
    this.renderTrainerBadge(xpRes.leveledUp);
    // 牌局已经分出胜负 → 计入对局记录（随缘模式据此调整下一局对手的星级分布）
    this.recordMatch();
    // 输牌：按对手星级扣除水晶球积分（农民只扣地主那一只；地主扣对面两只之和），同时按规矩抢卡。
    // 先落盘再亮牌：看完底牌却中途关页面 / 重新开局也赖不掉。
    s.crystalLoss = null;
    if (!s.humanWon) {
      const lossRes = deductLossPoints({
        isLandlord: s.landlord === 0,
        landlordOpp: s.landlord !== 0 ? s.players[s.landlord]?.mon : null,
        opponents: [s.players[1]?.mon, s.players[2]?.mon],
      });
      s.crystalLoss = lossRes;
      this.renderCrystalBadge({ loss: lossRes.totalLoss, actualDeducted: lossRes.actualDeducted });
    }
    if (!s.humanWon && winner !== 0) {
      const loot = this.takeLoot(winner);
      s.lootList = loot;
      if (this.lastMatchUid) {
        patchMatch(this.lastMatchUid, {
          looted: loot.filter((x) => x.card).map((x) => ({ by: x.name, id: x.card.id, name: x.card.name, rarity: x.card.rarity, rank: x.card.rank, shiny: !!x.card.shiny })),
        });
      }
    }
    const w = s.players[winner];
    if (!this.paused) sfx(s.humanWon ? 'win' : 'loss');
    this.say(winner, '胜利', 'call', 1150);
    this.setHandInfo(
      `${w.name === '你' ? '你' : w.name} 走完了所有手牌`,
      `${landlordWon ? '地主胜利' : '农民胜利'} · 总倍数 ×${s.totalMult}`,
      s.humanWon ? 'good' : '',
    );
    this.updateChips('亮底牌', s.totalMult, this.landlordLabel());

    // 对局结束：先亮出对面宝可梦的底牌并出现「继续」按钮；玩家点了「继续」才进入结算
    this.showReveal();
    const go = await this.waitContinue(token);
    if (!go || token !== s.token) return;
    this.hideReveal();
    s.phase = 'settle';
    this.updateChips('结算', s.totalMult, this.landlordLabel());

    // 胜负语录：赢家放狠话，输家找台阶（先让台词打完，再亮出结算大字）
    let waitMs = 1.05;
    if (s.humanWon) {
      const opp = this.randomOpponent(winner);
      if (opp) { this.quoteLater(opp.id, 'concede', 460, 1, { ms: 3200 }); waitMs = 2.45; }
    } else if (winner !== 0) {
      const loot = s.lootList || [];
      // 赢家先开口：抢到卡就点名那张卡，没抢到就吐槽你的卡包；两只都拿时另一只稍后再说
      let at = 1160;
      loot.forEach((x, i) => {
        this.quoteLater(x.pid, x.card ? 'loot' : 'loot_none', at, 1, {
          ms: 3400, eventOnly: true, vars: x.card ? { card: x.card.name, rar: RARITY[x.card.rarity].key } : null,
        });
        // 被选中的那张卡从画面下方升起，再飞到这只宝可梦身上（比它的台词早一点出场）
        if (x.card) {
          this.playLootCard(x.pid, x.card, 0.7 + i * 2.6).catch((err) => console.warn('[game] 夺卡动画失败', err));
        }
        at += 2600;
      });
      waitMs = 2.95 + Math.max(0, loot.length - 1) * 2.6;
    }
    await this.sleep(waitMs);
    if (token !== s.token) return;
    this.showResult();
  }

  // ---------- 亮底牌 + 「继续」按钮（牌局结束、结算之前） ----------
  // 等玩家点「继续」：点了返回 true；重新开局 / 换局（token 变了）返回 false
  waitContinue(token) {
    return new Promise((resolve) => {
      this.pendingContinue = { resolve, token };
      this.showContinueActions();
    });
  }

  showContinueActions() {
    if (!this.paused) sfx('yourTurn');
    const box = $('continueActions');
    const btn = $('btnContinue');
    if (!box || !btn) return;
    $('playActions').classList.remove('show');
    $('bidActions').classList.remove('show');
    box.classList.add('show');
    $('hud').classList.add('actions-open');
    btn.disabled = false;
    btn.classList.add('ready');
  }

  onContinueClick() {
    const p = this.pendingContinue;
    if (!p || p.token !== this.state.token) return;
    this.pendingContinue = null;
    this.hideActions();
    p.resolve(true);
  }

  // 对局结束后把对面宝可梦手里剩下的牌亮出来：3D 扇面收起，原地换成一把翻开的牌面（大牌在左，和手牌一致）
  showReveal() {
    const s = this.state;
    const layer = $('revealLayer');
    if (!layer) return;
    clearTimeout(this.revealTimer);
    layer.innerHTML = '';
    this.revealShown = [];
    for (const pid of [1, 2]) {
      const p = s.players[pid];
      if (!p || !p.mon || p.captured || !p.hand.length) continue;
      const cards = sortHand(p.hand);
      const strip = document.createElement('div');
      strip.className = `rv-strip ${p.side}`;
      strip.dataset.side = p.side;
      const rack = document.createElement('div');
      rack.className = 'rv-cards';
      cards.forEach((c, i) => {
        const el = document.createElement('div');
        el.className = `rv-card${c.rank === 16 ? ' joker-small' : c.rank === 17 ? ' joker-big' : ''}`;
        el.style.setProperty('--i', String(i));
        const inner = document.createElement('div');
        inner.className = 'rv-inner';
        const back = document.createElement('div');
        back.className = 'rv-face back';
        if (this.back?.dataUrl) {
          const im = new Image(); im.src = this.back.dataUrl; im.alt = ''; im.draggable = false; back.appendChild(im);
        }
        const front = document.createElement('div');
        front.className = 'rv-face front';
        const face = this.faces.get(c.faceKey);
        if (face) {
          const im = new Image(); im.src = face.dataUrl; im.alt = `${c.label}${c.suitSymbol || ''}`; im.draggable = false; front.appendChild(im);
        }
        inner.append(back, front);
        el.appendChild(inner);
        rack.appendChild(el);
      });
      const cap = document.createElement('div');
      cap.className = 'rv-cap';
      const who = document.createElement('b');
      who.textContent = p.name;
      const what = document.createElement('span');
      what.textContent = '的底牌';
      cap.append(who, what);
      strip.append(rack, cap);
      layer.appendChild(strip);
      this.revealShown.push({ side: p.side, pid, strip, cards: cards.map((c) => c.id) });
    }
    this.layoutReveals();
    // 3D 扇面让位给亮出来的牌面
    for (const rv of this.revealShown) this.scene?.setFanRevealed?.(rv.side, true);
    // 先以「收拢的背面」出现，下一帧展开成扇形，再从左到右依次翻面（翻面的延迟写在 CSS 里）
    void layer.offsetWidth;
    layer.classList.add('show');
    for (const rv of this.revealShown) {
      rv.strip.classList.add('spread');
      if (!this.paused) sfx('flip');
      for (const el of rv.strip.querySelectorAll('.rv-card')) el.classList.add('revealed');
    }
  }

  // 亮出来的牌面跟着 3D 扇面的位置走：每把牌居中在自己那只宝可梦的扇面上，
  // 不压两侧的对手信息面板、互不越过屏幕中线，也不压提示条和「继续」按钮。
  // 一行排不下（每张露出的宽度不足 26%，点数会被盖住）就对半分成两行；
  // 扇面离信息面板太近、居中放不下时，牌条在自己那半边里往空处挪到刚好放得下；
  // 窗口太窄、左右并排怎么分行都放不下时，两把牌改成上下两行：排在两块信息面板之间，面板压到中线时排到面板下方、占满屏宽；
  // 高度不够时把牌面整体缩小一档重排。
  layoutReveals(shrunk = false) {
    const layer = $('revealLayer');
    const list = this.revealShown;
    if (!layer || !list || !list.length) return;
    // 每次重排都从 CSS 的尺寸出发：窗口放大后要回到正常大小（缩小一档的值只在下面那一次递归里用）
    if (!shrunk) layer.style.removeProperty('--rv-h');
    const W = window.innerWidth, H = window.innerHeight;
    // 用探针元素解析 CSS 变量 / 量「继续」按钮的顶边：clamp / 媒体查询都交给浏览器算，避免 JS 与实际尺寸对不上
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;height:var(--rv-h);width:var(--rv-w)';
    const band = document.createElement('div');
    band.style.cssText = 'position:absolute;left:0;visibility:hidden;pointer-events:none;bottom:var(--ui-bottom);height:var(--act-h);width:1px';
    layer.append(probe, band);
    const pcs = getComputedStyle(probe);
    const cardH = parseFloat(pcs.height) || 100;
    const cardW = parseFloat(pcs.width) || cardH * (5 / 7);
    const btnTop = band.getBoundingClientRect().top || H - 260;
    probe.remove(); band.remove();
    const ROW_GAP = 6;                 // 同一把牌的两行之间
    const CAP_H = 33;                  // 牌面下方「谁的底牌」小字（顶边在牌面下方 9px，字高约 23.5px）
    const MIN_STEP = cardW * 0.26;     // 每张牌至少露出 26%（点数在牌的左上角，约占牌宽的 7%~19%）
    const MAX_STEP = cardW * 0.62;
    const half = W / 2;
    const pl = $('panelLeft')?.getBoundingClientRect();
    const pr = $('panelRight')?.getBoundingClientRect();
    const hasL = !!pl && pl.width > 2, hasR = !!pr && pr.width > 2;
    const leftMin = (hasL ? pl.right : 0) + 14;
    const rightMax = (hasR ? pr.left : W) - 14;
    const topMin = (document.querySelector('.topbar')?.getBoundingClientRect().bottom || 56) + 8;
    const rowsHOf = (rows) => rows.length * cardH + (rows.length - 1) * ROW_GAP;
    const widthOf = (rows) => rows.reduce((m, row) => Math.max(m, row.step * (row.k - 1) + cardW), cardW);

    // 提示条（「谁走完了所有手牌」）在「继续」按钮出现后会升到按钮上方（0.28s 过渡）：
    // 牌条按它最终的位置避让，否则「谁的底牌」小字会被它盖住。
    // 量的时候临时加上 actions-open 并关掉过渡，同一帧内还原，不会闪
    let hint = null;
    const hud = $('hud'), hintEl = $('handInfo');
    if (hud && hintEl && hintEl.offsetWidth > 2) {
      const hadOpen = hud.classList.contains('actions-open');
      const prev = hintEl.style.transition;
      hintEl.style.transition = 'none';
      hud.classList.add('actions-open');
      hint = hintEl.getBoundingClientRect();
      if (!hadOpen) hud.classList.remove('actions-open');
      hintEl.style.transition = prev;
    }
    // 横向压到提示条的牌条，底边（含小字）最多到提示条上沿；否则到「继续」按钮上沿
    const limitOf = (x0, x1) => (hint && x0 < hint.right && hint.left < x1 ? Math.min(btnTop, hint.top) : btnTop) - 10;

    // 一把牌在 avail 宽度内怎么分行：一行排得下就一行，排不下对半分成两行
    const splitRows = (n, avail) => {
      const fits = (k) => k <= 1 || (avail - cardW) / (k - 1) >= MIN_STEP;
      const parts = fits(n) ? [n] : [Math.ceil(n / 2), n - Math.ceil(n / 2)];
      return parts.filter((k) => k > 0).map((k) => ({
        k,
        step: k > 1 ? Math.min(MAX_STEP, (avail - cardW) / (k - 1)) : 0,
      }));
    };
    const fitsAll = (rows) => rows.every((row) => row.k <= 1 || row.step >= MIN_STEP - 0.01);

    // 先按「贴着 3D 扇面、左右并排」排
    const plans = list.map((rv) => {
      const r = this.scene?.fanScreenRect?.(rv.side, true, true);
      const cx0 = r ? (r.x0 + r.x1) / 2 : W * (rv.side === 'left' ? 0.36 : 0.64);
      const xMin = rv.side === 'left' ? leftMin : half + 10;
      const xMax = rv.side === 'left' ? half - 10 : rightMax;
      const n = rv.cards.length;
      const lo = xMin + cardW / 2, hi = xMax - cardW / 2;
      // ① 居中在扇面上
      let cx = hi >= lo ? Math.min(hi, Math.max(lo, cx0)) : (xMin + xMax) / 2;
      let rows = splitRows(n, Math.max(cardW, 2 * Math.min(cx - xMin, xMax - cx)));
      // ② 居中放不下（扇面离信息面板太近）→ 在自己那半边里挪到刚好放得下
      if (!fitsAll(rows) && xMax - xMin > cardW) {
        const rows2 = splitRows(n, xMax - xMin);
        if (fitsAll(rows2)) {
          const lo2 = xMin + widthOf(rows2) / 2, hi2 = xMax - widthOf(rows2) / 2;
          rows = rows2;
          cx = hi2 >= lo2 ? Math.min(hi2, Math.max(lo2, cx0)) : (xMin + xMax) / 2;
        }
      }
      const w = widthOf(rows);
      const limit = limitOf(cx - w / 2, cx + w / 2);
      const top0 = r ? r.y0 : H * 0.24;
      return {
        cx, rows, limit,
        top: Math.max(topMin, Math.min(top0, limit - rowsHOf(rows) - CAP_H)),
        ok: fitsAll(rows),
        // 顶到顶栏还放不下时的溢出高度（> 0 → 需要把牌面缩小一档）
        over: topMin + rowsHOf(rows) + CAP_H - limit,
      };
    });
    const stacked = plans.some((p) => !p.ok);

    // 并排时顶到顶栏还放不下 → 牌面整体缩小一档重排
    if (!stacked && !shrunk) {
      let h2 = cardH;
      for (const p of plans) {
        if (p.over <= 0) continue;
        const fit = (p.limit - topMin - CAP_H - (p.rows.length - 1) * ROW_GAP) / p.rows.length;
        h2 = Math.min(h2, Math.max(40, Math.floor(fit) - 1));
      }
      if (h2 < cardH) {
        layer.style.setProperty('--rv-h', `${h2}px`);
        return this.layoutReveals(true);
      }
    }

    // 上下两行：两块信息面板之间放得下就排在中间，放不下（窄窗口）就排到面板下方、占满屏宽
    let stackRows = null;
    let stackY = 0;
    if (stacked) {
      const gapW = hasL && hasR ? pr.left - pl.right - 28 : W - 16;
      stackRows = list.map((rv) => splitRows(rv.cards.length, gapW));
      const gapOk = gapW >= cardW && fitsAll(stackRows.flat());
      const stackW = gapOk ? gapW : W - 16;
      if (!gapOk) stackRows = list.map((rv) => splitRows(rv.cards.length, stackW));
      stackY = gapOk
        ? Math.max(Math.round(H * 0.2), topMin)
        : Math.max(Math.round(H * 0.2), Math.round(Math.max(hasL ? pl.bottom : 0, hasR ? pr.bottom : 0) + 12));
      const limit = limitOf(half - stackW / 2, half + stackW / 2);
      // 两把牌 + 小字排不进「提示条 / 继续按钮」上方的空间时，把牌面整体缩小一档再排
      // （小字高度、两把牌之间的间隔是固定的，只有牌面本身能缩）
      const fixedH = list.length * CAP_H + (list.length - 1) * 8 + stackRows.reduce((acc, rows) => acc + (rows.length - 1) * ROW_GAP, 0);
      const cardRows = stackRows.reduce((acc, rows) => acc + rows.length, 0);
      const needH = fixedH + cardRows * cardH;
      const availH = limit - stackY;
      if (!shrunk && needH > availH) {
        const h2 = Math.max(40, Math.floor((availH - fixedH) / cardRows) - 1);
        if (h2 < cardH) {
          layer.style.setProperty('--rv-h', `${h2}px`);
          return this.layoutReveals(true);
        }
      }
    }

    list.forEach((rv, idx) => {
      let cx, top, rows, limit;
      if (stacked) {
        cx = half; top = stackY; rows = stackRows[idx];
        const w = widthOf(rows);
        limit = limitOf(cx - w / 2, cx + w / 2);
      } else {
        ({ cx, top, rows, limit } = plans[idx]);
      }
      const rowsH = rowsHOf(rows);
      if (stacked) stackY += rowsH + CAP_H + 8;
      // 牌条不能压到提示条 / 「继续」按钮所在的 UI 带，也不能顶到顶栏
      top = Math.max(topMin, Math.min(top, limit - rowsH - CAP_H));
      const els = rv.strip.querySelectorAll('.rv-card');
      let width = cardW;
      let i = 0;
      rows.forEach((row, ri) => {
        const total = row.step * (row.k - 1) + cardW;
        width = Math.max(width, total);
        const startX = -total / 2 + cardW / 2;
        const maxRot = Math.min(5, (row.k - 1) * 0.5);
        const edgeDrop = Math.max(2, 7 - row.k * 0.3);
        const rowY = ri * (cardH + ROW_GAP);
        for (let j = 0; j < row.k && i < els.length; j++, i++) {
          const el = els[i];
          const u = row.k === 1 ? 0 : (j / (row.k - 1)) * 2 - 1;
          el.style.setProperty('--dx', (startX + j * row.step).toFixed(2));
          el.style.setProperty('--dy', (rowY + u * u * edgeDrop - 2).toFixed(2));
          el.style.setProperty('--rot', (u * maxRot).toFixed(2));
          // 收拢状态（展开前）：同一行的牌挤在正中、竖起来的一小把
          el.style.setProperty('--dx0', ((j - (row.k - 1) / 2) * 5).toFixed(2));
          el.style.setProperty('--dy0', rowY.toFixed(2));
          el.style.setProperty('--rot0', ((j - (row.k - 1) / 2) * 2.4).toFixed(2));
          el.style.zIndex = String(10 + i);
        }
      });
      rv.strip.style.left = `${cx.toFixed(1)}px`;
      rv.strip.style.top = `${top.toFixed(1)}px`;
      rv.strip.style.width = `${width.toFixed(1)}px`;
      rv.strip.style.setProperty('--rows-h', `${rowsH.toFixed(1)}px`);
    });
  }

  hideReveal() {
    const layer = $('revealLayer');
    for (const rv of this.revealShown || []) this.scene?.setFanRevealed?.(rv.side, false);
    this.revealShown = [];
    if (!layer) return;
    layer.classList.remove('show');
    layer.style.removeProperty('--rv-h');
    clearTimeout(this.revealTimer);
    this.revealTimer = setTimeout(() => { if (!this.revealShown.length) layer.innerHTML = ''; }, 320);
  }

  resCell(label, value, cls = '') {
    return `<div class="res-cell ${cls}"><span>${label}</span><b>${value}</b></div>`;
  }

  showResult() {
    const s = this.state;
    const modal = $('modalResult');
    const card = modal.querySelector('.result-card');
    const win = !!s.humanWon;
    card.classList.toggle('win', win);
    card.classList.toggle('lose', !win);
    card.dataset.kind = win ? 'win' : 'lose';
    modal.classList.remove('hidden');
    // 结算遮罩是全屏的：把顶栏提到遮罩之上，右上角「重新开局」才点得到
    document.body.classList.add('result-open');
    const springName = s.landlordWon ? '春天' : '反春天';
    $('resKicker').textContent = win
      ? `${s.spring > 1 ? `${springName} · ` : ''}VICTORY · ROUND OVER`
      : 'DEFEAT · ROUND OVER';
    // 透明底大字只呈现「胜利 / 惜败」；春天 / 反春天写进上方小字与副标题
    const title = win ? '胜利' : '惜败';
    $('resTitle').textContent = title;
    $('resTitle').dataset.text = title;
    const myRole = s.landlord === 0 ? '地主' : '农民';
    const winSide = s.landlordWon ? `地主（${s.players[s.landlord].name}）` : '农民';
    $('resSub').textContent = `你是${myRole} · 获胜方：${winSide}${s.spring > 1 ? ` · ${springName} ×${s.spring}` : ''}`;
    this.spawnResultFx(win);
    $('resGrid').innerHTML = this.resCell('底分', '1')
      + this.resCell('抢地主', `×${s.robMult}`)
      + this.resCell('炸弹 / 王炸', `×${s.bombMult}`)
      + this.resCell('总倍数', `×${s.totalMult}`, 'total');
    this.renderResultXp(true);

    const capBox = $('resCaptures');
    const actions = $('resActions');
    actions.innerHTML = '';
    const again = document.createElement('button');
    again.type = 'button'; again.className = 'btn btn-ghost'; again.textContent = '再来一局';
    again.addEventListener('click', () => this.restart());

    if (s.humanWon) {
      const targets = s.landlord === 0 ? [1, 2] : [s.landlord];
      s.captureTargets = targets;
      // Prepare the first card while the result panel is visible.
      const firstMon = s.players[targets[0]].mon;
      const first = this.byId.get(firstMon.id);
      if (first) this.captureStage.warm(first, targets.length > 1 ? '月' : '日', !!firstMon.shiny)
        .catch(err => console.warn('[capture] 预加载失败', err));
      capBox.classList.remove('hidden');
      capBox.innerHTML = `<b>精灵球已就绪</b> · 你作为${myRole}赢得了牌局，可以用精灵球收复 ${targets.map((i) => s.players[i].name).join('、')}。`
        + `被收复的宝可梦会化为 <b>UR 传说卡</b>（编号「${targets.length >= 2 ? '月 / 日' : '日'}」），并自动收入卡牌藏馆。`;
      const capBtn = document.createElement('button');
      capBtn.type = 'button'; capBtn.className = 'btn btn-gold';
      capBtn.textContent = `用精灵球收复（${targets.length} 只）`;
      capBtn.addEventListener('click', () => this.startCaptureFlow());
      actions.append(capBtn, again);
    } else {
      s.captureTargets = [];
      capBox.classList.remove('hidden');
      const loot = s.lootList || [];
      const got = loot.filter((x) => x.card);
      const mobile = globalThis.__PK_MOBILE_LANDSCAPE;
      const lines = got.map((x) => mobile
        ? `<div><b>${x.name}</b> 赢走 ${x.card.shiny ? '闪光 ' : ''}${RARITY[x.card.rarity]?.key}「${x.card.name}」 · ${x.card.rank || ''}</div>`
        : `<div>· <b>${x.name}</b> 拿走了你的 <b>${x.card.label}</b></div>`);
      if (loot.some(x => x.unsaved)) lines.push('<div>本地存储不可用，写入失败的卡牌仍留在背包。</div>');
      else if (!got.length) lines.push('<div>没有可被拿走的未锁定 SR / UR 卡，本局未失去卡牌。</div>');
      if (s.crystalLoss && s.crystalLoss.totalLoss > 0) {
        const who = s.crystalLoss.breakdown.map((b) => `${b.name}(-${b.loss})`).join('、');
        const zeroNote = s.crystalLoss.actualDeducted < s.crystalLoss.totalLoss ? '（当前积分已扣至 0）' : '';
        if (mobile) lines.push(`<div>水晶球积分 <b>−${s.crystalLoss.actualDeducted}</b>${zeroNote}</div>`);
        else lines.push(`<div>· 水晶球积分 <span style="color:#ff8aa2;font-weight:700">-${s.crystalLoss.totalLoss}</span>（输给 ${who}）${zeroNote}</div>`);
      }
      if (!mobile) lines.push('<div>本局未能收复宝可梦。再赢一次，就能用精灵球把地主宝可梦变成 <b>UR 传说卡</b>。</div>');
      capBox.innerHTML = lines.join('');
      const vaultBtn = document.createElement('button');
      vaultBtn.type = 'button'; vaultBtn.className = 'btn btn-gold'; vaultBtn.textContent = '打开卡牌藏馆';
      vaultBtn.addEventListener('click', () => { this.hideResult(); this.openPage('vault'); });
      actions.append(vaultBtn, again);
    }
  }

  showCapturedResult() {
    const s = this.state;
    const modal = $('modalResult');
    const card = modal.querySelector('.result-card');
    card.classList.remove('lose');
    card.classList.add('win');
    card.dataset.kind = 'capture';
    modal.classList.remove('hidden');
    document.body.classList.add('result-open');
    $('resKicker').textContent = 'CAPTURE COMPLETE · UR';
    $('resTitle').textContent = '收复成功';
    $('resTitle').dataset.text = '收复成功';
    this.spawnResultFx(true);
    $('resSub').textContent = `共收复 ${s.capturedList.length} 只宝可梦 · 已转化为 UR 传说卡并收入卡牌藏馆`;
    $('resGrid').innerHTML = this.resCell('底分', '1')
      + this.resCell('抢地主', `×${s.robMult}`)
      + this.resCell('炸弹 / 王炸', `×${s.bombMult}`)
      + this.resCell('总倍数', `×${s.totalMult}`, 'total');
    this.renderResultXp(false);
    const capBox = $('resCaptures');
    capBox.classList.remove('hidden');
    capBox.innerHTML = s.capturedList
      .map((r) => {
        const c = r.crystal;
        const ptsTxt = c
          ? ` · <span style="color:#7ceeff;font-weight:700">+${c.added} 水晶积分</span>${c.gainedOrbs > 0 ? ` <span style="color:#ffe86e;font-weight:800">（获 +${c.gainedOrbs} 颗水晶球！）</span>` : ''}`
          : '';
        const label = r.shiny ? '闪光 UR · 传说' : 'UR · 传说';
        return `<div>· <b>${r.name}</b> — ${label}（编号「${r.rank}」）已收入卡牌藏馆${ptsTxt}</div>`;
      })
      .join('');
    const actions = $('resActions');
    actions.innerHTML = '';
    const vaultBtn = document.createElement('button');
    vaultBtn.type = 'button'; vaultBtn.className = 'btn btn-gold'; vaultBtn.textContent = '打开卡牌藏馆';
    const last = s.capturedList[s.capturedList.length - 1];
    vaultBtn.addEventListener('click', () => {
      this.hideResult();
      this.openPage('vault', { id: last ? last.id : null });
    });
    const again = document.createElement('button');
    again.type = 'button'; again.className = 'btn btn-ghost'; again.textContent = '再来一局';
    again.addEventListener('click', () => this.restart());
    actions.append(vaultBtn, again);
  }

  hideResult() {
    const modal = $('modalResult');
    modal.classList.add('hidden');
    document.body.classList.remove('result-open');
    const card = modal.querySelector('.result-card');
    card.classList.remove('win', 'lose');
    const parts = $('resParts');
    if (parts) parts.innerHTML = '';
  }

  // 结算特效粒子：胜利爆出金色碎光 + 环绕大字的闪烁星点 + 抛起的彩带；惜败飘落冷色数字雨 + 翻转的碎冰
  spawnResultFx(win) {
    sfx(win ? 'resultWin' : 'resultLoss');
    const box = $('resParts');
    if (!box) return;
    box.innerHTML = '';
    const mobile = globalThis.__PK_MOBILE_LANDSCAPE;
    const count = mobile ? (win ? 12 : 8) : (win ? 40 : 28);
    for (let i = 0; i < count; i++) {
      const sp = document.createElement('i');
      sp.className = `rf-part${win && i % 4 === 0 ? ' star' : ''}`;
      if (win) {
        const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.42;
        const d = 22 + Math.random() * 30;
        sp.style.setProperty('--s', `${(2.5 + Math.random() * 4).toFixed(1)}px`);
        sp.style.setProperty('--dx', `${(Math.cos(a) * d).toFixed(1)}vmin`);
        sp.style.setProperty('--dy', `${(Math.sin(a) * d * 0.72 - 4).toFixed(1)}vmin`);
        sp.style.setProperty('--dur', `${(1.0 + Math.random() * 0.85).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(Math.random() * 0.3).toFixed(2)}s`);
        sp.style.setProperty('--pc', ['#fff3d2', '#ffd98a', '#ffb95c', '#ff9a3c'][i % 4]);
      } else {
        sp.style.setProperty('--x', `${((Math.random() - 0.5) * 100).toFixed(1)}vmin`);
        sp.style.setProperty('--drift', `${((Math.random() - 0.5) * 14).toFixed(1)}vmin`);
        sp.style.setProperty('--h', `${(8 + Math.random() * 16).toFixed(1)}px`);
        sp.style.setProperty('--dur', `${(1.8 + Math.random() * 1.8).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(Math.random() * 1.6).toFixed(2)}s`);
        sp.style.setProperty('--pc', ['#9cc8ff', '#6fa8ff', '#cfe4ff'][i % 3]);
      }
      box.appendChild(sp);
    }
    if (mobile) return;
    if (win) {
      const cols = ['#fff3d2', '#ffd98a', '#ffb95c', '#ff9a3c', '#ff86d8', '#ffffff'];
      for (let i = 0; i < 12; i++) {
        const sp = document.createElement('i');
        sp.className = 'rf-part rb';
        sp.style.setProperty('--pc', cols[i % cols.length]);
        sp.style.setProperty('--x0', `${((Math.random() - 0.5) * 60).toFixed(1)}vmin`);
        sp.style.setProperty('--x1', `${((Math.random() - 0.5) * 90).toFixed(1)}vmin`);
        sp.style.setProperty('--rot', `${(360 + Math.random() * 540).toFixed(0)}deg`);
        sp.style.setProperty('--dur', `${(2.0 + Math.random() * 1.4).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(0.1 + Math.random() * 0.7).toFixed(2)}s`);
        box.appendChild(sp);
      }
      for (let i = 0; i < 16; i++) {
        const sp = document.createElement('i');
        sp.className = 'rf-part tw';
        const a = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
        const r = 20 + Math.random() * 16;
        sp.style.setProperty('--s', `${(6 + Math.random() * 9).toFixed(1)}px`);
        sp.style.setProperty('--x', `${(Math.cos(a) * r * 1.5).toFixed(1)}vmin`);
        sp.style.setProperty('--y', `${(Math.sin(a) * r * 0.62).toFixed(1)}vmin`);
        sp.style.setProperty('--dur', `${(1.6 + Math.random() * 1.6).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(Math.random() * 2).toFixed(2)}s`);
        box.appendChild(sp);
      }
    } else {
      for (let i = 0; i < 12; i++) {
        const sp = document.createElement('i');
        sp.className = 'rf-part sh';
        sp.style.setProperty('--x', `${((Math.random() - 0.5) * 110).toFixed(1)}vmin`);
        sp.style.setProperty('--drift', `${((Math.random() - 0.5) * 24).toFixed(1)}vmin`);
        sp.style.setProperty('--dur', `${(2.6 + Math.random() * 2.4).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(Math.random() * 2.4).toFixed(2)}s`);
        sp.style.setProperty('--pc', ['#9cc8ff', '#cfe4ff', '#6fa8ff'][i % 3]);
        box.appendChild(sp);
      }
    }

    // 标题专属：环绕大字的红黄蓝星点 + 沿字面升起的光点（胜利 / 惜败 / 收复成功 都有）
    const titleEl = $('resTitle');
    const fx = document.querySelector('#modalResult .result-fx');
    if (titleEl && fx) {
      const text = titleEl.dataset.text || titleEl.textContent || '';
      // 量标题的真实宽度与中心（h2 正在做入场缩放 / 字距动画，用同样字号的探针量，不受 transform 影响）
      const cs = getComputedStyle(titleEl);
      const probe = document.createElement('span');
      probe.style.cssText = `position:absolute;left:-9999px;top:0;white-space:nowrap;visibility:hidden;`
        + `font-family:${cs.fontFamily};font-size:${cs.fontSize};letter-spacing:0.06em;`;
      probe.textContent = text;
      (titleEl.closest('.result-card') || document.body).appendChild(probe);
      const tw = probe.getBoundingClientRect().width;
      probe.remove();
      const vmin = Math.min(window.innerWidth, window.innerHeight) / 100;
      const fs = parseFloat(cs.fontSize) || 120;
      const halfW = (tw / 2) / vmin;
      const halfH = (fs * 0.5) / vmin;
      const fr = fx.getBoundingClientRect();
      const tr = titleEl.getBoundingClientRect();
      const oy = `${(tr.top + tr.height / 2 - (fr.top + fr.height / 2)).toFixed(1)}px`;
      const cols = ['#ff3355', '#ff7a2a', '#ffd23a', '#fff27a', '#58d6ff', '#3b7dff'];
      // 标题出现时从字心炸开的一圈光点（只播一次）
      for (let i = 0; i < 28; i++) {
        const sp = document.createElement('i');
        sp.className = 'rf-part bt';
        const a = (i / 28) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
        const d = 12 + Math.random() * 24;
        sp.style.setProperty('--s', `${(4.5 + Math.random() * 6).toFixed(1)}px`);
        sp.style.setProperty('--dx', `${(Math.cos(a) * d * 1.45).toFixed(1)}vmin`);
        sp.style.setProperty('--dy', `${(Math.sin(a) * d * 0.7 - 3).toFixed(1)}vmin`);
        sp.style.setProperty('--oy', oy);
        sp.style.setProperty('--dur', `${(1.0 + Math.random() * 0.9).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(Math.random() * 0.28).toFixed(2)}s`);
        sp.style.setProperty('--pc', cols[i % cols.length]);
        box.appendChild(sp);
      }
      // 环绕大字、常驻闪烁的星点
      for (let i = 0; i < 24; i++) {
        const sp = document.createElement('i');
        sp.className = 'rf-part tt';
        const a = (i / 24) * Math.PI * 2 + Math.random() * 0.4;
        sp.style.setProperty('--s', `${(13 + Math.random() * 16).toFixed(1)}px`);
        sp.style.setProperty('--x', `${(Math.cos(a) * halfW * (0.92 + Math.random() * 0.4)).toFixed(1)}vmin`);
        sp.style.setProperty('--y', `${(Math.sin(a) * halfH * (1.5 + Math.random() * 0.9)).toFixed(1)}vmin`);
        sp.style.setProperty('--oy', oy);
        sp.style.setProperty('--dur', `${(1.8 + Math.random() * 1.6).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(Math.random() * 2.2).toFixed(2)}s`);
        sp.style.setProperty('--pc', cols[i % cols.length]);
        box.appendChild(sp);
      }
      // 沿字面不断升起的光点
      for (let i = 0; i < 32; i++) {
        const sp = document.createElement('i');
        sp.className = 'rf-part em';
        sp.style.setProperty('--s', `${(5 + Math.random() * 7).toFixed(1)}px`);
        sp.style.setProperty('--x', `${((Math.random() * 2 - 1) * halfW * 0.95).toFixed(1)}vmin`);
        sp.style.setProperty('--y', `${((Math.random() * 2 - 1) * halfH * 0.7).toFixed(1)}vmin`);
        sp.style.setProperty('--oy', oy);
        sp.style.setProperty('--drift', `${((Math.random() - 0.5) * 6).toFixed(1)}vmin`);
        sp.style.setProperty('--rise', `${(8 + Math.random() * 14).toFixed(1)}vmin`);
        sp.style.setProperty('--dur', `${(1.6 + Math.random() * 1.8).toFixed(2)}s`);
        sp.style.setProperty('--dl', `${(Math.random() * 2.4).toFixed(2)}s`);
        sp.style.setProperty('--pc', cols[i % cols.length]);
        box.appendChild(sp);
      }
    }
  }

  showRules() {
    $('modalRules').classList.remove('hidden');
  }

  hideRules() {
    $('modalRules').classList.add('hidden');
  }

  // ================================================================== 难度模式
  // 模式只决定「按星级抽到对手的权重」；抽到谁，就由谁的星级决定它打牌的智力。
  syncDuelBgm(opts = {}) {
    if (this.pageMode) return;
    bgm.setScene('duel');
    const opp = [this.state?.players?.[1]?.mon, this.state?.players?.[2]?.mon];
    const intro = opts.intro || entrance(opp, this.starById, this.state?.mode ?? this.mode);
    bgm.setTrack(intro.track, { restart: !!opts.newRound && intro.bosses.length > 0 });
  }

  setMode(key) {
    if (key === this.mode || !MODE_KEYS.includes(key) || (this.preDeal && this.preparing)) return;
    this.mode = key;
    saveMode(key);
    this.warmOpponents();
    if (this.preDeal) void this.prepareTable();
  }

  // ================================================================== 对局记录
  showMatches() {
    this.closeSettings();
    this.renderMatches();
    $('modalMatches').classList.remove('hidden');
    $('btnCloseMatches').focus({preventScroll:true});
  }

  hideMatches() {
    const modal = $('modalMatches');
    if (modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    $('btnMatches').focus({preventScroll:true});
  }

  renderMatches() {
    const data = loadMatches();
    const { count, list } = data;
    const { wins, losses, total } = matchStats(data);
    const box = $('matchesList');
    const ratio = total ? wins / total : 0;
    $('matchRate').textContent = total ? formatRate(ratio) : '—';
    $('matchWins').textContent = wins;
    $('matchLosses').textContent = losses;
    $('matchCount').textContent = count + ' 局';
    $('matchMode').textContent = modeInfo(this.mode).name;
    const matching = fateStats(data);
    const rate = fateWinRate(matching);
    $('matchIntensity').textContent = this.mode !== 'fate' ? ''
      : rate === null ? '随机 ' + matching.total + '/' + FATE_RANDOM_GAMES
      : matching.total < FATE_WINDOW ? '按累计胜率' : '近' + FATE_WINDOW + '局 ' + formatRate(rate);
    const meter = $('matchesSum').querySelector('.match-meter');
    meter.classList.toggle('no-results', !total);
    meter.firstElementChild.style.width = ratio * 100 + '%';

    // 旧存档可能只有最近 60 局的输赢。只用能确认的结果作分母。
    const scope = [];
    if (count > total) scope.push(total
      ? '胜率按有记录的 ' + total + ' 局计算，另有 ' + (count - total) + ' 局胜负未知'
      : '旧存档未记录胜负，暂无胜率');
    if (data.archivedWins + data.archivedLosses && list.length) {
      const recent = matchStats({ list });
      scope.push('最近 ' + list.length + ' 局 · ' + recent.wins + ' 胜 ' + recent.losses + ' 负');
    }
    $('matchScope').textContent = scope.join('　');
    $('matchScope').hidden = !scope.length;
    box.scrollTop = 0;
    box.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'matches-empty';
      empty.textContent = count ? '暂无对局明细' : '还没有打完的对局';
      box.appendChild(empty);
      return;
    }
    for (const r of list) box.appendChild(this.matchRow(r));
  }

  matchRow(r) {
    const row = document.createElement('div');
    const result = r.win === true ? 'win' : r.win === false ? 'lose' : 'unknown';
    row.className = 'match-row ' + result;
    const head = document.createElement('div');
    head.className = 'mr-head';
    const res = document.createElement('span');
    res.className = 'mr-res';
    res.textContent = { win: '胜利', lose: '惜败', unknown: '未知' }[result];
    head.appendChild(res);
    const add = (text) => {
      const s = document.createElement('span');
      s.textContent = text;
      head.appendChild(s);
    };
    add(modeInfo(r.mode).name);
    add(r.role === 'landlord' ? '地主' : '农民');
    add(`×${r.mult || 1}${r.spring > 1 ? ' · 春天' : ''}`);
    if (typeof r.xpDelta === 'number') {
      const xpEl = document.createElement('span');
      xpEl.className = `mr-xp${r.xpDelta < 0 ? ' neg' : ''}`;
      xpEl.textContent = `${r.xpDelta >= 0 ? '+' : ''}${r.xpDelta} EXP`;
      head.appendChild(xpEl);
    }
    add(fmtTime(r.t));
    row.appendChild(head);

    const opps = document.createElement('div');
    opps.className = 'mr-opps';
    for (const o of (r.opps || [])) {
      const s = document.createElement('span');
      s.textContent = o.name || '—';
      const em = document.createElement('em');
      em.textContent = starsText(o.stars);
      s.appendChild(em);
      opps.appendChild(s);
    }
    row.appendChild(opps);

    if (r.captured && r.captured.length) {
      const cap = document.createElement('div');
      cap.className = 'mr-cap';
      cap.textContent = `收复了 ${r.captured.map((c) => c.name).join('、')}`;
      row.appendChild(cap);
    }
    if (r.looted && r.looted.length) {
      const lt = document.createElement('div');
      lt.className = 'mr-cap mr-loot';
      lt.textContent = `被 ${r.looted.map((c) => `${c.by} 拿走了 ${(RARITY[c.rarity] || RARITY[0]).key}「${c.name}」`).join('、')}`;
      row.appendChild(lt);
    }
    return row;
  }

  // ================================================================== 精灵球收复
  writeCapture(rec) {
    const arr = loadCaptures();
    arr.push(rec);
    if (!saveCaptures(arr)) this.toast('本地存储不可用，未能保存收服记录');
    else Object.defineProperty(rec, 'albumFirst', { value: unlockAlbum(rec) });
  }

  async startCaptureFlow() {
    const s = this.state;
    if (this.captureBusy) return;
    const targets = s.captureTargets && s.captureTargets.length ? s.captureTargets : (s.landlord === 0 ? [1, 2] : [s.landlord]);
    s.phase = 'capture';
    this.captureBusy = true;
    this.hideResult();
    this.hideBubbles();
    this.hidePlayBanner();
    this.scene.setActiveSeat(null);
    this.scene.clearAllZones();
    const records = [];
    for (let i = 0; i < targets.length; i++) {
      const pid = targets[i];
      const p = s.players[pid];
      const side = p.side;
      if (!side || !this.scene.seats[side]) continue;
      const rank = targets.length >= 2 ? (i === 0 ? '月' : '日') : '日';
      const t = Date.now();
      const rec = {
        uid: `${p.mon.id}-${t}-${i}`,
        id: p.mon.id,
        name: p.name,
        rarity: 3,
        rank,
        shiny: !!p.mon.shiny,
        t,
        source: 'capture',
      };
      // 先记录到藏馆：即使玩家中途关闭页面，收复的 UR 卡也已经入藏
      this.writeCapture(rec);
      // 发放收服水晶积分（1~5星：500/900/1600/3000/5000，神兽：9000；满 10000 获 1 颗水晶球）
      const crysRes = addCapturePoints(p.mon);
      rec.crystal = crysRes;
      this.renderCrystalBadge(crysRes);
      records.push(rec);
      this.setHandInfo(`投出精灵球 · 收复 ${p.name}…`, `${i + 1} / ${targets.length}`);
      $('chipPhase').textContent = '收复中';
      this.sayQuote(pid, 'capture', { ms: 3200 });
      const card = this.byId.get(p.mon.id);
      const isShiny = !!p.mon.shiny;
      if (card) this.captureStage.warm(card, rank, isShiny)
        .catch(err => console.warn('[capture] 预加载失败', err));
      try {
        await this.scene.captureSeat(side);
      } catch (err) {
        // 演出脚本出错也不能卡住收复流程：直接把该对手标记为已收复
        console.warn('[game] 精灵球收复演出失败', err);
      }
      p.captured = true;
      this.renderOppPanel(pid);
      this.renderFanBadges();
      this.currentCapId = p.mon.id;
      this.captureIndex = { index: i, total: targets.length };
      if (card) await this.showCaptureStage(card, rank, i, targets.length, crysRes, isShiny, rec);
    }
    s.capturedList = records;
    s.phase = 'captured';
    // 收复发生在牌局结束之后：把「收复了谁」补回刚才那条对局记录
    if (this.lastMatchUid) {
      patchMatch(this.lastMatchUid, { captured: records.map((r) => ({ id: r.id, name: r.name, rarity: 3, rank: r.rank, shiny: !!r.shiny })) });
    }
    this.captureBusy = false;
    this.updateChips('已收复', s.totalMult, this.landlordLabel());
    this.setHandInfo('收复完成，UR 卡牌已收入卡牌藏馆', `共 ${records.length} 张`, 'good');
    this.showCapturedResult();
  }

  async showCaptureStage(card, rank, index, total, crysRes = null, shiny = false, rec = null) {
    const layer = $('captureLayer');
    showCaptureLock(layer, rec);
    const idxEl = $('capIndex');
    const isLast = index >= total - 1;
    // 多只收复时，前几只只提供「下一只」；最后一只才允许直接打开卡牌藏馆
    $('btnCapVault').classList.toggle('hidden', !isLast);
    $('btnCapNext').textContent = isLast ? '继续' : '下一只';
    idxEl.textContent = `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')} · 正在冲印${shiny ? '闪光 ' : ''}UR 卡…`;
    $('capName').textContent = card.name;
    $('capEn').textContent = (card.nameEn || '').toUpperCase();
    $('capGenus').textContent = card.genus || '';
    const tags = $('capTags');
    tags.innerHTML = '';
    const ur = document.createElement('span');
    ur.className = 'tag rarity';
    ur.style.setProperty('--c', '#ff86d8');
    ur.textContent = `UR · 传说 · 编号「${rank}」`;
    tags.appendChild(ur);
    if (shiny) {
      const sh = document.createElement('span');
      sh.className = 'tag rarity';
      sh.style.setProperty('--c', '#98ecff');
      sh.textContent = '闪光';
      tags.appendChild(sh);
    }
    if (crysRes && crysRes.added > 0) {
      const cTag = document.createElement('span');
      cTag.className = 'tag rarity';
      cTag.style.setProperty('--c', '#5cecff');
      cTag.textContent = crysRes.gainedOrbs > 0
        ? `水晶积分 +${crysRes.added} · 获 +${crysRes.gainedOrbs} 颗水晶球!`
        : `水晶积分 +${crysRes.added}`;
      tags.appendChild(cTag);
    }
    const dexEntry = this.dexById.get(card.id);
    const tier = document.createElement('span');
    tier.className = 'tag tier';
    tier.textContent = TIER_CFG[dexEntry?.tier]?.label || dexEntry?.tier || '中体型';
    tags.appendChild(tier);
    const numTag = document.createElement('span');
    numTag.className = 'tag plain';
    numTag.textContent = `No.${pad3(card.id)}`;
    tags.appendChild(numTag);
    // 斗地主实力（按基础稀有度算，不随这张 UR 卡变化）
    const powerTag = document.createElement('span');
    powerTag.className = 'tag power';
    powerTag.textContent = strengthLabel(this.starById.get(card.id) ?? strengthOf(card).stars);
    tags.appendChild(powerTag);
    for (const [i, t] of (card.types || []).entries()) {
      const el = document.createElement('span');
      el.className = 'tag type';
      el.style.setProperty('--tc', typeInfo(t.en).color);
      el.textContent = t.zh || typeInfo(t.en).zh;
      tags.appendChild(el);
    }
    $('capDesc').textContent = card.desc || this.dexById.get(card.id)?.desc_zh || '';

    // 六维（与卡牌藏馆聚焦页同款：黑条里的六列小数值条，逐条展开）
    const statsEl = $('capStats');
    if (statsEl) {
      statsEl.innerHTML = '';
      const stats = card.stats || this.dexById.get(card.id)?.stats || {};
      const bars = [];
      for (const [key, label] of CAP_STAT_LABELS) {
        const v = Number(stats[key] ?? 0);
        const cell = document.createElement('div');
        cell.className = 'stat';
        const name = document.createElement('span');
        name.textContent = label;
        const num = document.createElement('b');
        num.textContent = String(v);
        const track = document.createElement('u');
        const fill = document.createElement('s');
        fill.style.setProperty('--v', '0%');
        track.appendChild(fill);
        cell.append(name, num, track);
        statsEl.appendChild(cell);
        bars.push([fill, `${Math.min(100, (v / 160) * 100)}%`]);
      }
      requestAnimationFrame(() => requestAnimationFrame(() => {
        bars.forEach(([el, val], k) => {
          if (!el.isConnected) return;
          el.style.transitionDelay = `${60 * k}ms`;
          el.style.setProperty('--v', val);
        });
      }));
    }

    await this.captureStage.warm(card, rank, shiny);
    setCardViewing(true);
    layer.classList.remove('hidden');
    layer.setAttribute('aria-hidden', 'false');
    this.paused = true;
    await this.captureStage.show(card, rank, shiny);
    // 每次打开都从平面视差卡开始，按钮同步回「转为 3D」
    this.captureStage.setMode3d(false);
    this.syncCap3d();
    idxEl.textContent = `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')} · 已收入卡牌藏馆`;
    await new Promise((resolve) => {
      this.pendingCapture = { resolve, isLast };
    });
  }

  // 平面视差 ↔ 3D 卡牌（与卡牌藏馆聚焦页的「转为 3D / 转回平面」同一套交互）
  syncCap3d() {
    const on = !!(this.captureStage && this.captureStage.mode3d);
    const btn = $('btnCap3d');
    if (btn) {
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? '转回平面' : '转为 3D';
    }
    const hint = $('capHint');
    if (hint) {
      hint.textContent = on
        ? '按住左键拖拽转动卡牌 · 点击「转回平面」回到平面视差卡'
        : '按住左键拖拽转动卡牌 · 点击「转为 3D」查看卡内模型';
    }
  }

  toggleCap3d() {
    if (!this.captureStage || !this.pendingCapture) return;
    this.captureStage.setMode3d();
    this.syncCap3d();
  }

  answerCapture(openVault) {
    const pending = this.pendingCapture;
    if (!pending) return;
    this.pendingCapture = null;
    $('captureLayer').classList.add('hidden');
    $('captureLayer').setAttribute('aria-hidden', 'true');
    this.captureStage.hide();
    if (!(openVault && pending.isLast)) setCardViewing(false);
    this.paused = false;
    this.clockLast = performance.now();
    pending.resolve();
    if (openVault && pending.isLast) {
      // 等收复流程收尾（写结果弹窗）后再打开藏馆
      const id = this.currentCapId || null;
      const token = this.state.token;
      setTimeout(() => {
        if (token === this.state.token && !this.pageMode) this.openPage('vault', { id });
      }, 60);
    }
  }

  // ================================================================== 图鉴 / 藏馆覆盖层
  // 子页嵌在同一个网页里（Shadow DOM + 懒加载 + 缓存），实现见 pages.js。
  // opts.binder：直接打开卡牌藏馆（卡牌陈列），不经过展厅；opts.id：展厅里聚焦到这只宝可梦。
  openPage(mode, opts = {}) {
    this.pages.open(mode, opts);
  }

  closePage() {
    this.pages.close();
  }

  // ================================================================== 界面渲染
  updateChips(phaseText, mult, landlordText) {
    $('chipPhase').textContent = phaseText;
    $('chipMulti').textContent = `×${mult}`;
    $('chipLandlord').textContent = landlordText ?? this.landlordLabel();
  }

  landlordLabel() {
    const s = this.state;
    if (s.landlord == null) return '未定';
    return s.players[s.landlord].name === '你' ? '你' : s.players[s.landlord].name;
  }

  pulseMulti() {
    if (!this.paused) sfx('multi');
    const el = $('chipMultiBox');
    if (!el) return;
    el.classList.remove('pulse');
    void el.offsetWidth;
    el.classList.add('pulse');
  }

  highlightPanel(playerId) {
    this.activePanel = playerId;
    $('panelRight').classList.toggle('active', playerId === 1);
    $('panelLeft').classList.toggle('active', playerId === 2);
  }

  updateOppPanels() {
    this.renderOppPanel(1);
    this.renderOppPanel(2);
    this.highlightPanel(this.activePanel);
  }

  renderOppPanel(playerId) {
    const s = this.state;
    const p = s.players[playerId];
    const el = $(playerId === 1 ? 'panelRight' : 'panelLeft');
    if (!el) return;
    if (!p || !p.mon) { el.innerHTML = ''; return; }
    const m = p.mon;
    const e = this.dexById.get(m.id) || {};
    const tierLabel = TIER_CFG[m.tier]?.label || m.tier;
    const hasLandlord = s.landlord != null;
    const roleCls = hasLandlord ? (p.isLandlord ? 'landlord' : 'farmer') : 'farmer';
    const roleText = hasLandlord ? (p.isLandlord ? '地主' : '农民') : '身份待定';
    const captured = !!p.captured;
    const count = this.shownCount(playerId);
    const inTurn = this.activePanel === playerId && ['playing', 'bidding'].includes(s.phase) && !captured;
    const types = (m.types || []).map((t, i) => {
      const info = typeInfo(t.en);
      const zh = (m.typesZh && m.typesZh[i]) || t.zh || info.zh;
      return `<span class="type-tag" style="--tc:${info.color}">${zh}</span>`;
    }).join('');
    const color = e.color || '#6a55e0';
    let stateCls = '', stateText = '';
    if (captured) { stateCls = 'captured'; stateText = '已收复 · UR'; }
    else if (inTurn) { stateCls = 'turn'; stateText = s.phase === 'bidding' ? '正在叫牌…' : '当前回合'; }
    else if (!hasLandlord) { stateText = '等待叫地主'; }
    else { stateText = p.isLandlord ? '地主' : '农民'; }
    const backUrl = this.back?.dataUrl || '';
    const en = (m.nameEn || '').toUpperCase();
    const tierCode = String(m.tier || 'M');
    const isDiv = isDivine(m);
    const isShiny = !!m.shiny;
    const isFiveStar = !isDiv && (m.strength?.stars ?? this.starById.get(m.id) ?? 0) >= 5;
    const isBoss = isDiv || isFiveStar;
    el.classList.toggle('captured', captured);
    el.classList.toggle('is-boss', isBoss);
    el.classList.toggle('is-divine', isDiv);
    el.classList.toggle('is-shiny', isShiny);
    el.style.setProperty('--mc', color);
    el.innerHTML = `
      <div class="op-head">
        <div class="op-avatar" style="--mc:${color}">
          <img src="${globalThis.__PK_MOBILE_LANDSCAPE ? '/mobile/thumbs/' + String(m.id).padStart(4, '0') + '.webp' : m.image}" alt="${m.name}" draggable="false">
        </div>
        <div class="op-title">
          <div class="op-no"><i></i><span>NO.${pad3(m.id)}</span><em>${tierCode}</em></div>
          <b>${m.name}</b>
          <span class="op-en">${en}${m.genus ? ` · ${m.genus}` : ''}</span>
        </div>
      </div>
      <div class="op-rule"></div>
      <div class="op-badges">
        <span class="op-tier">${tierLabel}</span>
        <span class="op-role ${hasLandlord ? roleCls : 'farmer'}">${roleText}</span>
        ${isDiv ? '<span class="op-boss-tag is-divine">神兽降临</span>' : (isFiveStar ? '<span class="op-boss-tag">强敌降临</span>' : '')}
        ${isShiny ? '<span class="op-boss-tag is-shiny">闪光</span>' : ''}
      </div>
      <div class="op-power" title="${strengthLabel(m.strength?.stars ?? 1)}"><span>实力：</span><b>${starsText(m.strength?.stars ?? 1)}</b></div>
      <div class="op-types">${types}</div>
      <p class="op-desc" title="${(m.desc || '').replace(/"/g, '&quot;')}">${m.desc || ''}</p>
      <div class="op-foot">
        <div class="op-remain">
          ${backUrl ? `<img class="op-cardicon" src="${backUrl}" alt="" draggable="false">` : ''}
          <span class="op-count"><b>${count}</b><span>剩余手牌</span></span>
        </div>
        <div class="op-state ${stateCls}">${stateText}</div>
      </div>
      <div class="op-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, (count / 20) * 100)).toFixed(1)}%"></i></div>`;
  }

  renderHand(opts = {}) {
    if (globalThis.__PK_MOBILE_LANDSCAPE) return drawHand(this, opts);
    const s = this.state;
    const el = this.handEl;
    // 发牌演出进行中（窗口尺寸变化等触发重绘）：保持「已发出的亮、还没发的藏」
    if (!opts.dealing && this.dealing) {
      return this.renderHand({ dealing: true, from: this.dealing.from, shown: this.dealing.shown });
    }
    const dealing = !!opts.dealing;
    const from = opts.from || null;
    const shown = opts.shown || 0;
    const hand = s.players[0]?.hand || [];
    el.innerHTML = '';
    const n = hand.length;
    if (!n) return;
    // 用探针元素解析 CSS 变量：clamp / 媒体查询都交给浏览器算，避免 JS 与实际卡牌尺寸对不上
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;height:var(--card-h);width:var(--card-w)';
    el.appendChild(probe);
    const pcs = getComputedStyle(probe);
    const cardH = parseFloat(pcs.height) || 168;
    const cardW = parseFloat(pcs.width) || cardH * (5 / 7);
    probe.remove();
    const w = window.innerWidth;
    const isML = !!window.__PK_MOBILE_LANDSCAPE;
    const maxRot = isML ? Math.min(4.2, (n - 1) * 0.28) : Math.min(11, (n - 1) * 0.78);
    const rad = (maxRot * Math.PI) / 180;
    // 扇面绕卡牌下方 135% 处的支点旋转：两端顶角会向外多伸出这么多视觉宽度
    const spread = (cardW / 2) * Math.cos(rad) + 1.35 * cardH * Math.sin(rad);
    // 手牌、提示条、操作按钮永远和顶部牌局信息同一条中轴（水平居中）。
    // 右下角「图鉴 / 卡牌藏馆」已经挪到手牌上方的 UI 带里（.to-links），不再靠左移手牌给它们让位。
    const pad = Math.max(12, Math.round(w * 0.012));
    // 手机端全屏横屏：在左右快捷区之间充裕展开，单张牌露出更宽更易点选与收牌（PC 端保持原参数不变）
    const fanMax = isML ? Math.min(820, Math.round(w * 0.72)) : 1340;
    const span = Math.max(cardW + 20, w - pad * 2);
    // 扇面最外缘到中轴的距离 = (avail - cardW) / 2 + spread，令它不超过 span / 2
    const availBySpace = span + cardW - spread * 2;
    const avail = Math.max(cardW + 20, Math.min(fanMax, availBySpace));
    document.documentElement.style.setProperty('--hand-cx', '50%');
    const maxStep = cardW * (isML ? 0.50 : 0.72);
    const step = n > 1 ? Math.min(maxStep, (avail - cardW) / (n - 1)) : 0;
    const total = step * (n - 1) + cardW;
    const startX = -total / 2 + cardW / 2;
    const edgeDrop = isML ? Math.max(1.5, 4 - n * 0.14) : Math.max(4, 12 - n * 0.35);
    for (let i = 0; i < n; i++) {
      const c = hand[i];
      const u = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      const dx = startX + i * step;
      const rot = u * maxRot;
      const dy = u * u * edgeDrop - 4;
      const btn = document.createElement('button');
      btn.type = 'button';
      const jokerCls = c.rank === 16 ? ' joker-small' : c.rank === 17 ? ' joker-big' : '';
      btn.className = `hcard${s.selected.has(c.id) ? ' selected' : ''}${jokerCls}`;
      btn.dataset.cid = c.id;
      btn.style.setProperty('--dx', dx.toFixed(2));
      btn.style.setProperty('--dy', dy.toFixed(2));
      btn.style.setProperty('--rot', rot.toFixed(2));
      btn.style.zIndex = String(10 + i);
      btn.setAttribute('aria-label', `${c.label}${c.suitSymbol || ''}`);
      const face = this.faces.get(c.faceKey);
      const img = new Image();
      img.alt = '';
      img.draggable = false;
      if (face) img.src = face.dataUrl;
      btn.appendChild(img);
      btn.addEventListener('click', () => {
        if (this._suppressCardClickUntil && performance.now() < this._suppressCardClickUntil) return;
        this.onCardClick(c.id);
      });
      el.appendChild(btn);
      if (dealing && i >= shown) {
        // 还没发到的牌：整张藏着，并记下它离牌堆的屏幕偏移（飞到时从这里出发）
        btn.classList.add('deal-wait');
        if (from) {
          const r = btn.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          btn.style.setProperty('--deal-x', `${(from.x - cx).toFixed(1)}px`);
          btn.style.setProperty('--deal-y', `${(from.y - cy).toFixed(1)}px`);
        }
        if (this.back?.dataUrl) {
          const backEl = document.createElement('span');
          backEl.className = 'hcard-back';
          backEl.style.backgroundImage = `url(${this.back.dataUrl})`;
          btn.appendChild(backEl);
        }
      }
    }
    el.classList.toggle('locked', !this.pendingPlay);
  }

  renderBottom(cards, reveal = false) {
    const list = $('bcList');
    list.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const card = cards ? cards[i] : null;
      const el = document.createElement('div');
      el.className = `bcard${card && card.rank === 16 ? ' joker-small' : card && card.rank === 17 ? ' joker-big' : ''}`;
      const inner = document.createElement('div');
      inner.className = 'bcard-inner';
      const backF = document.createElement('div');
      backF.className = 'bcard-face back';
      if (this.back) {
        const im = new Image(); im.src = this.back.dataUrl; im.alt = ''; im.draggable = false; backF.appendChild(im);
      }
      const frontF = document.createElement('div');
      frontF.className = 'bcard-face front';
      const face = card ? this.faces.get(card.faceKey) : null;
      if (face) {
        const im = new Image(); im.src = face.dataUrl; im.alt = card.label; im.draggable = false; frontF.appendChild(im);
      }
      inner.append(backF, frontF);
      el.appendChild(inner);
      list.appendChild(el);
      if (reveal && card) {
        setTimeout(() => {
          if (!el.isConnected) return;
          el.classList.add('revealed');
          if (!this.paused) sfx('flip', .93+i*.09, (i-1)*.18);
        }, 90 + i * 140);
      }
    }
  }

  showBidActions(kind) {
    $('playActions').classList.remove('show');
    const bid = $('bidActions');
    bid.classList.add('show');
    $('hud').classList.add('actions-open');
    const call = kind === 'call';
    $('btnBidCall').classList.toggle('hidden', !call);
    $('btnBidPass').classList.toggle('hidden', !call);
    $('btnBidRob').classList.toggle('hidden', call);
    $('btnBidNoRob').classList.toggle('hidden', call);
    for (const id of ['btnBidCall', 'btnBidPass', 'btnBidRob', 'btnBidNoRob']) $(id).disabled = false;
    this.handEl.classList.add('locked');
    this.updateZoneGhost();
  }

  hideActions() {
    this.stopTurnTimer();
    $('playActions').classList.remove('show');
    $('bidActions').classList.remove('show');
    $('continueActions').classList.remove('show');
    $('btnContinue').classList.remove('ready');
    $('hud').classList.remove('actions-open');
    $('btnPlay').disabled = true;
    $('btnPlay').classList.remove('ready');
    this.handEl.classList.add('locked');
    this.updateZoneGhost();
  }

  setHandInfo(main, sub = '', cls = '') {
    $('handInfoMain').textContent = main || '';
    const s = $('handInfoSub');
    s.textContent = sub || '';
    s.className = cls || '';
  }

  showBossBanner(bossMons, divine = false, shiny = false) {
    const el = $('bossBanner');
    if (!el || !bossMons || !bossMons.length) return;
    clearTimeout(this.bossBannerTimer);
    const primary = bossMons[0];
    const accent = shiny ? '#8cf6ff' : (primary.color || '#ffb84d');
    const names = bossMons.map((m) => (m.shiny ? `✦ ${m.name}` : m.name)).join('  ×  ');
    const ens = bossMons.map((m) => (m.nameEn || '').toUpperCase()).filter(Boolean).join(' · ');
    const avatars = bossMons.map((m) => `
      <span class="bb-crest" style="--bc:${m.shiny ? '#94f4ff' : (m.color || '#ffb84d')}">
        <img src="${globalThis.__PK_MOBILE_LANDSCAPE ? '/mobile/thumbs/' + String(m.id).padStart(4, '0') + '.webp' : m.image}" alt="${m.name}" draggable="false">
      </span>`).join('');
    const kicker = shiny
      ? (divine ? '✦ SHINY DIVINE · 闪光神兽降临 ✦' : '✦ SHINY ENCOUNTER · 闪光宝可梦降临 ✦')
      : (divine
        ? (bossMons.every((m) => m.strength?.mythical) ? '★★★★★ · MYTHICAL PRESENCE · 幻之神兽降临' : '★★★★★ · DIVINE LEGEND · 神兽降临')
        : '★★★★★ · ELITE CHALLENGER · 强敌降临');
    const sub = shiny
      ? `${ens || 'SHINY POKÉMON'} · 炫彩星辉全开 · 奇迹邂逅`
      : (divine
        ? `${ens || 'LEGENDARY POKÉMON'} · 传说气场全开 · 星辉共鸣`
        : `${ens || 'ULTIMATE POKÉMON'} · 实力 ★★★★★ · 气场全开`);
    const motes = (divine || shiny)
      ? `<div class="bb-motes" aria-hidden="true">${Array.from({ length: 22 }, (_, i) => {
          const x = ((i * 37 + 11) % 92) + 4;
          const y = ((i * 53 + 17) % 86) + 7;
          const s = (1.6 + (i % 4) * 0.7).toFixed(1);
          const dl = ((i % 7) * 0.16).toFixed(2);
          return `<i style="--mx:${x}%;--my:${y}%;--ms:${s}px;--md:${dl}s"></i>`;
        }).join('')}</div>`
      : '';
    el.style.setProperty('--bc', accent);
    el.classList.toggle('is-divine', !!(divine || shiny));
    el.classList.toggle('is-shiny', !!shiny);
    el.innerHTML = `
      <div class="bb-flare" aria-hidden="true"></div>
      ${motes}
      <div class="bb-slash s1" aria-hidden="true"></div>
      <div class="bb-slash s2" aria-hidden="true"></div>
      <div class="bb-card">
        <div class="bb-crests">${avatars}</div>
        <div class="bb-copy">
          <div class="bb-kicker"><i></i>${kicker}</div>
          <div class="bb-name">${names}</div>
          <div class="bb-sub">${sub}</div>
        </div>
      </div>`;
    el.classList.remove('hidden', 'out');
    el.setAttribute('aria-hidden', 'false');
    void el.offsetWidth;
    el.classList.add('show');
    document.body.classList.add('boss-arrival');
    document.body.classList.toggle('divine-arrival', !!(divine || shiny));
    document.body.classList.toggle('shiny-arrival', !!shiny);
    this.bossBannerTimer = setTimeout(() => {
      el.classList.add('out');
      document.body.classList.remove('boss-arrival', 'divine-arrival', 'shiny-arrival');
      this.bossBannerTimer = setTimeout(() => {
        el.classList.remove('show', 'out', 'is-divine', 'is-shiny');
        el.classList.add('hidden');
        el.setAttribute('aria-hidden', 'true');
      }, 480);
    }, (divine || shiny) ? 2850 : 2400);
  }

  hideBossBanner() {
    clearTimeout(this.bossBannerTimer);
    document.body.classList.remove('boss-arrival', 'divine-arrival', 'shiny-arrival');
    const el = $('bossBanner');
    if (!el) return;
    el.classList.remove('show', 'out', 'is-divine', 'is-shiny');
    el.classList.add('hidden');
    el.setAttribute('aria-hidden', 'true');
  }

  // ---------- 训练家等级徽章与结算经验条（Lv. 1 ~ 100） ----------
  renderTrainerBadge(pulseLevelUp = false) {
    const info = this.trainer || loadTrainer();
    const lvEl = $('trainerLv');
    const titleEl = $('trainerTitle');
    const xpEl = $('trainerXpText');
    const barEl = $('trainerBar');
    const badge = $('trainerBadge');
    if (lvEl) lvEl.textContent = String(info.level);
    if (titleEl) titleEl.textContent = info.title;
    if (xpEl) xpEl.textContent = info.isMax ? 'MAX' : `${info.curXp} / ${info.nextXp}`;
    if (barEl) barEl.style.width = `${(info.progress * 100).toFixed(1)}%`;
    if (badge) {
      badge.title = info.isMax
        ? `LV.${info.level} ${info.title} · 已满级（总经验 ${info.xp}）`
        : `LV.${info.level} ${info.title} · 距离下一级还差 ${info.nextXp - info.curXp} EXP`;
      if (pulseLevelUp) {
        badge.classList.remove('level-up');
        void badge.offsetWidth;
        badge.classList.add('level-up');
        clearTimeout(this.trainerPulseTimer);
        this.trainerPulseTimer = setTimeout(() => badge.classList.remove('level-up'), 2200);
      }
    }
  }

  renderCrystalBadge(gainRes = null) {
    const st = loadCrystal();
    const active = hasCrystalOrb(st);
    const countEl = $('crystalCount');
    const ptsEl = $('crystalPts');
    const ringEl = $('crystalRing');
    const badge = $('crystalBadge');
    const popEl = $('crystalPop');
    this.crystalOrb?.setActive?.(active);
    if (countEl) countEl.textContent = st.infinite ? '∞' : String(st.orbs);
    if (ptsEl) ptsEl.textContent = st.infinite ? '无限水晶球 · DEV' : `${st.points} / ${ORB_THRESHOLD}`;
    if (ringEl) {
      const C = 153.94;
      ringEl.style.strokeDashoffset = (C * (1 - st.progress)).toFixed(2);
    }
    if (badge) {
      badge.classList.toggle('has-orbs', active);
      badge.title = st.infinite
        ? '炫彩水晶球 ×∞（开发者模式：无限水晶球，开包零消耗；按 F12 切换）'
        : `炫彩水晶球 ×${st.orbs}（积分 ${st.points} / ${ORB_THRESHOLD}，满 ${ORB_THRESHOLD} 得 1 颗；可开 1 包卡）\n收服奖励：1星+500 / 2星+900 / 3星+1600 / 4星+3000 / 5星+5000 / 神兽+9000\n战败扣分：1星-300 / 2星-600 / 3星-1000 / 4星-2000 / 5星-3000 / 神兽-6000`;
    }
    if (gainRes && gainRes.added > 0) {
      this.crystalOrb?.triggerPulse?.(gainRes.gainedOrbs > 0 ? 1.45 : 0.85);
      if (badge) {
        badge.classList.remove('is-loss');
        badge.classList.add('is-gain');
        clearTimeout(this._crystalGainTimer);
        this._crystalGainTimer = setTimeout(() => badge.classList.remove('is-gain'), 1800);
      }
      if (popEl) {
        popEl.classList.remove('is-loss');
        popEl.textContent = gainRes.gainedOrbs > 0
          ? `+${gainRes.added} 积分 · 获 +${gainRes.gainedOrbs} 水晶球!`
          : `+${gainRes.added} 积分`;
        popEl.classList.add('show');
        clearTimeout(this._crystalPopTimer);
        this._crystalPopTimer = setTimeout(() => popEl.classList.remove('show'), 2400);
      }
    } else if (gainRes && gainRes.loss > 0) {
      if (badge) {
        badge.classList.remove('is-gain');
        badge.classList.add('is-loss');
        clearTimeout(this._crystalGainTimer);
        this._crystalGainTimer = setTimeout(() => badge.classList.remove('is-loss'), 1800);
      }
      if (popEl) {
        popEl.classList.add('is-loss');
        popEl.textContent = `-${gainRes.loss} 水晶积分`;
        popEl.classList.add('show');
        clearTimeout(this._crystalPopTimer);
        this._crystalPopTimer = setTimeout(() => {
          popEl.classList.remove('show', 'is-loss');
        }, 2400);
      }
    }
  }

  renderResultXp(animate = true) {
    const box = $('resXp');
    if (!box) return;
    const xr = this.state.xpResult;
    if (!xr) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const { before, after, actualDelta, delta, leveledUp, leveledDown } = xr;
    const isLoss = delta < 0;
    box.classList.remove('hidden');
    box.classList.toggle('is-loss', isLoss);
    const deltaSign = actualDelta > 0 ? `+${actualDelta}` : actualDelta < 0 ? `${actualDelta}` : (isLoss ? '0（已触底）' : '0（已满级）');
    const upTag = leveledUp
      ? `<span class="rx-up">LEVEL UP · LV.${before.level} → LV.${after.level}</span>`
      : leveledDown
        ? `<span class="rx-title">LV.${before.level} → LV.${after.level}</span>`
        : '';
    const rightText = after.isMax
      ? 'LV.100 满级达成'
      : `${after.curXp} / ${after.nextXp} EXP`;
    const roleHint = this.state.landlord === 0 ? '地主结算' : '农民结算';
    const startPct = animate
      ? (leveledUp ? 0 : before.progress * 100)
      : after.progress * 100;
    const endPct = after.progress * 100;
    box.innerHTML = `
      <div class="rx-row">
        <div class="rx-left">
          <span class="rx-lv">LV.${after.level}</span>
          <span class="rx-title">${after.title}</span>
          ${upTag}
        </div>
        <span class="rx-delta">${deltaSign} EXP</span>
      </div>
      <div class="rx-track"><i style="width:${startPct.toFixed(1)}%"></i></div>
      <div class="rx-sub">
        <span>训练家经验 · ${roleHint}</span>
        <span>${rightText}</span>
      </div>`;
    if (animate) {
      if (leveledUp && !this.paused) sfx('levelUp');
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const fill = box.querySelector('.rx-track i');
        if (fill) fill.style.width = `${endPct.toFixed(1)}%`;
      }));
    }
  }

  // ---------- 宝可梦专属技能释放浮空播报 ----------
  showSkillBanner(who, skill, tag = '奥义') {
    const el = $('skillBanner');
    if (!el || !skill) return;
    clearTimeout(this.skillBannerTimer);
    el.style.setProperty('--sc1', skill.c1 || '#ffd866');
    el.style.setProperty('--sc2', skill.c2 || '#fff4cc');
    el.innerHTML = `
      <span class="sb-flare" aria-hidden="true"></span>
      <span class="sb-who">${who} · ${tag}</span>
      <span class="sb-line" aria-hidden="true"></span>
      <div class="sb-name">${skill.name}</div>
      <span class="sb-en">${skill.en || ''}</span>`;
    el.classList.remove('hidden', 'show', 'out');
    el.setAttribute('aria-hidden', 'false');
    void el.offsetWidth;
    el.classList.add('show');
    this.skillBannerTimer = setTimeout(() => {
      el.classList.add('out');
      this.skillBannerTimer = setTimeout(() => {
        el.classList.remove('show', 'out');
        el.classList.add('hidden');
        el.setAttribute('aria-hidden', 'true');
      }, 360);
    }, 1550);
  }

  hideSkillBanner() {
    clearTimeout(this.skillBannerTimer);
    const el = $('skillBanner');
    if (!el) return;
    el.classList.remove('show', 'out');
    el.classList.add('hidden');
    el.setAttribute('aria-hidden', 'true');
  }

  toast(text, ms = 1600) {
    if (!this.paused) sfx('dial',.85);
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ---------- 气泡（透明底 + 老电脑打字机效果） ----------
  stopTyper(key) {
    const t = this.typers[key];
    if (!t) return;
    if (t.timer) clearTimeout(t.timer);
    t.onDone = null;
    this.typers[key] = null;
  }

  say(playerId, text, tone = '', ms = 1600, opts = {}) {
    const key = playerId === 0 ? 'human' : playerId === 1 ? 'right' : 'left';
    const el = $(playerId === 0 ? 'bubbleHuman' : playerId === 1 ? 'bubbleRight' : 'bubbleLeft');
    if (!el) return;
    const isQuote = tone === 'quote';
    const pan = playerId===1 ? .35 : playerId===2 ? -.35 : 0;
    // 语录还在逐字打出时，动作短句先排队等它打完，避免一句话被拦腰截断
    const prev = this.typers[key];
    if (!isQuote && prev && prev.quote && !prev.done) {
      prev.onDone = () => this.say(playerId, text, tone, ms, opts);
      return;
    }
    clearTimeout(this.speechDelay[key]);
    this.speechDelay[key] = null;
    this.stopTyper(key);

    const s = this.state;
    const p = s.players?.[playerId];
    const accent = playerId === 0 ? '#ff9a3c' : (p?.mon?.color || (playerId === 1 ? '#ffb347' : '#6cc8ff'));
    el.style.setProperty('--sp', accent);
    el.className = `speech ${key}${isQuote ? ' quote' : ` action${tone ? ` ${tone}` : ''}`}`;
    el.textContent = '';
    if (isQuote && playerId !== 0) {
      const prompt = document.createElement('span');
      prompt.className = 'tw-prompt';
      prompt.textContent = (p?.mon?.nameEn || p?.name || 'POKéMON').toString().toUpperCase();
      el.appendChild(prompt);
    }
    const body = document.createElement('span');
    body.className = 'tw-text';
    const caret = document.createElement('i');
    caret.className = 'tw-caret';
    el.append(body, caret);

    if (!this.paused && tone === 'pass') sfx('pass',1,pan);
    if (!this.paused && tone === 'call' && text !== '胜利') {
      sfx(text === '地主' ? 'landlord' : 'bid', text === '抢地主' ? 1.13 : 1,pan);
    }
    // Measure the completed line once so typing never pushes the anchor sideways.
    if (playerId !== 0) {
      if (window.__PK_MOBILE_LANDSCAPE && isQuote) {
        el.style.width = '';
      } else {
        body.textContent = text;
        el.style.width = '';
        el.style.width = Math.ceil(el.getBoundingClientRect().width + 1) + 'px';
        body.textContent = '';
      }
    }
    const chars = Array.from(String(text ?? ''));
    const typer = { timer: null, done: false, quote: isQuote, onDone: null };
    this.typers[key] = typer;
    let shown = 0;
    const pump = () => {
      shown++;
      body.textContent = chars.slice(0, shown).join('');
      if (isQuote && !this.paused && shown%3===1 && /[\p{L}\p{N}]/u.test(chars[shown-1])) {
        sfx('type', (.86 + ((p?.mon?.id || playerId)%7)*.054) * (shown%2 ? 1 : 1.1), pan);
      }
      if (shown >= chars.length) {
        typer.timer = null;
        typer.done = true;
        const next = typer.onDone;
        typer.onDone = null;
        if (next) {
          // 给打完的字留一点停顿，再接动作短句
          typer.timer = setTimeout(() => {
            if (this.typers[key] === typer) this.typers[key] = null;
            next();
          }, 320);
        }
        return;
      }
      // 老电脑打字机的不均匀节奏：每 3 个字顿一下
      const lag = shown % 3 === 0 ? 34 : 0;
      typer.timer = setTimeout(pump, 26 + Math.random() * 14 + lag);
    };
    if (chars.length) pump();

    void el.offsetWidth;
    el.classList.add('show');
    if (playerId !== 0) this.placeBubble(playerId === 1 ? 'right' : 'left');
    clearTimeout(this.bubbleTimers[key]);
    const stay = Math.max(ms, chars.length * 52 + 560);
    this.bubbleTimers[key] = setTimeout(() => {
      el.classList.remove('show');
      this.stopTyper(key);
    }, stay);
  }

  hideBubbles() {
    for (const [key, id] of [['human', 'bubbleHuman'], ['right', 'bubbleRight'], ['left', 'bubbleLeft']]) {
      clearTimeout(this.bubbleTimers[key]);
      this.bubbleTimers[key] = null;
      clearTimeout(this.speechDelay[key]);
      this.speechDelay[key] = null;
      this.stopTyper(key);
      const el = $(id);
      if (el) { el.classList.remove('show'); el.textContent = ''; }
    }
  }

  // ---------- 宝可梦语录调度 ----------
  randomOpponent(excludeId = -1) {
    const list = (this.state.players || []).filter(
      (p) => p && !p.isHuman && p.mon && !p.captured && p.id !== excludeId,
    );
    if (!list.length) return null;
    return list[Math.floor(Math.random() * list.length)];
  }

  cancelQuotes() {
    for (const t of this.quoteTimers) clearTimeout(t);
    this.quoteTimers.clear();
  }

  sayQuote(playerId, event, opts = {}) {
    const p = this.state.players?.[playerId];
    if (!p || p.isHuman || !p.mon) return;
    const key = playerId === 1 ? 'right' : 'left';
    if (!this.quoteRecent[key]) this.quoteRecent[key] = [];
    const recent = this.quoteRecent[key];
    const text = quoteFor(event, p.mon, recent, { vars: opts.vars, eventOnly: !!opts.eventOnly });
    if (!text) return;
    recent.push(text);
    if (recent.length > 12) recent.shift();
    this.lastQuoteAt = performance.now() / 1000;
    this.say(playerId, text, 'quote', opts.ms || 2400, { event });
  }

  quoteLater(playerId, event, delay = 900, prob = 1, opts = {}) {
    const p = this.state.players?.[playerId];
    if (!p || p.isHuman || !p.mon) return;
    if (prob < 1 && Math.random() > prob) return;
    const token = this.state.token;
    const timer = setTimeout(() => {
      this.quoteTimers.delete(timer);
      if (token !== this.state.token) return;
      const phase = this.state.phase;
      if (phase === 'settle') {
        if (!['win', 'concede', 'loot', 'loot_none'].includes(event)) return;
      } else if (phase !== 'bidding' && phase !== 'playing') {
        return;
      }
      const cur = this.state.players?.[playerId];
      if (!cur || cur.captured) return;
      this.sayQuote(playerId, event, opts);
    }, delay);
    this.quoteTimers.add(timer);
  }

  // 对局空档里宝可梦偶尔主动吐槽（气泡占用中 / 刚说过话时不抢话）
  tickBanter() {
    const s = this.state;
    if (s.phase !== 'bidding' && s.phase !== 'playing') return;
    const now = performance.now() / 1000;
    if (now < this.banterAt) return;
    const busy = ['bubbleHuman', 'bubbleRight', 'bubbleLeft'].some((id) => $(id)?.classList.contains('show'));
    if (busy || now - this.lastQuoteAt < 3.5) { this.banterAt = now + 1.2; return; }
    const list = (s.players || []).filter((p) => p && !p.isHuman && p.mon && !p.captured);
    if (!list.length) { this.banterAt = now + 2.5; return; }
    const target = list[Math.floor(Math.random() * list.length)];
    this.banterAt = now + 6 + Math.random() * 5;
    this.sayQuote(target.id, 'idle', { ms: 2700 });
  }

  // ---------- HUD 出牌播报 ----------
  showPlayBanner(playerId, combo, cards, isBomb) {
    const el = $('playBanner');
    if (!el) return;
    const s = this.state;
    const p = s.players[playerId];
    const accent = playerId === 0 ? '#ff9a3c' : (p?.mon?.color || '#3ea0ff');
    el.style.setProperty('--pb', accent);
    $('pbWho').textContent = playerId === 0 ? '你' : p.name;
    const label = combo.type === 'rocket' ? '王炸 ×2' : combo.type === 'bomb' ? '炸弹 ×2' : combo.name;
    $('pbCombo').textContent = label;
    const rack = $('pbCards');
    rack.innerHTML = '';
    const total = (cards || []).length;
    el.classList.toggle('many', total > 12);
    // The iPhone banner only repeats the combination name. Its card rack
    // would cover the three sets of full-resolution cards on the table.
    if (!globalThis.__PK_IOS) (cards || []).slice(0, 20).forEach((c, i) => {
      const face = this.faces.get(c.faceKey);
      const item = document.createElement('div');
      item.className = `pb-card${c.rank === 16 ? ' joker-small' : c.rank === 17 ? ' joker-big' : ''}`;
      item.style.setProperty('--i', i);
      if (face) {
        const im = new Image();
        im.src = face.dataUrl;
        im.alt = '';
        im.draggable = false;
        item.appendChild(im);
      }
      const tag = document.createElement('span');
      tag.textContent = c.label;
      item.appendChild(tag);
      rack.appendChild(item);
    });
    el.classList.toggle('bomb', !!isBomb);
    if (!globalThis.__PK_IOS) {
      el.classList.remove('show');
      void el.offsetWidth;
    }
    el.classList.add('show');
    el.setAttribute('aria-hidden', 'false');
    clearTimeout(this.bannerTimer);
    const stay = isBomb ? 3400 : Math.min(4200, 2300 + Math.max(0, total - 1) * 150);
    this.bannerTimer = setTimeout(() => this.hidePlayBanner(), stay);
  }

  hidePlayBanner() {
    clearTimeout(this.bannerTimer);
    const el = $('playBanner');
    if (!el) return;
    el.classList.remove('show', 'bomb');
    el.setAttribute('aria-hidden', 'true');
  }

  placeBubble(side, el) {
    const node = el || $(side === 'right' ? 'bubbleRight' : 'bubbleLeft');
    if (!node || !this.scene) return;
    // 手机端：固定锚定在对手头像卡片下方 / 内侧，彻底杜绝 3D 投影抖动、乱跳与撞顶栏（桌面端逻辑 100% 保持原样）
    if (window.__PK_MOBILE_LANDSCAPE) {
      const panelEl = $(side === 'right' ? 'panelRight' : 'panelLeft');
      const pRect = panelEl ? panelEl.getBoundingClientRect() : null;
      const isQuote = node.classList.contains('quote');
      if (isQuote) {
        const y = pRect ? Math.round(pRect.bottom + 8) : 186;
        node.style.maxWidth = globalThis.__PK_IOS ? '206px' : '248px';
        node.style.top = y + 'px';
        if (side === 'left') {
          node.style.left = (pRect ? Math.round(pRect.left) : 14) + 'px';
          node.style.right = 'auto';
        } else {
          node.style.left = 'auto';
          node.style.right = (pRect ? Math.max(12, Math.round(innerWidth - pRect.right)) : 14) + 'px';
        }
      } else {
        // 动作短句（叫地主 / 抢地主 / 不出 / 炸弹等）：稳定停在对手身旁清晰空位，不乱跳不压顶栏
        const x = pRect
          ? (side === 'left' ? pRect.right + 76 : pRect.left - 76)
          : (side === 'left' ? innerWidth * 0.28 : innerWidth * 0.72);
        const y = pRect ? Math.round(pRect.top + pRect.height * 0.72) : 158;
        node.style.maxWidth = '220px';
        node.style.right = 'auto';
        node.style.left = Math.round(x) + 'px';
        node.style.top = y + 'px';
      }
      return;
    }
    const pr = this.scene.projectSeatFan(side);
    if (!pr.visible) return;
    // Leave the whole caption on-screen even when a seat is near an edge.
    const portrait = innerHeight > innerWidth;
    const panel = portrait ? $('panelLeft').getBoundingClientRect() : null;
    const gap = portrait ? innerWidth - 2 * (panel.right + 12) : 0;
    const between = gap >= 260 && pr.y - 48 < panel.bottom + 96;
    const cap = between ? Math.floor(gap) + 'px' : '';
    if (node.style.maxWidth !== cap) node.style.maxWidth = cap;
    const half = node.offsetWidth / 2;
    const h = node.offsetHeight;
    let x = pr.x, y = Math.max(h + 8, pr.y - 48);
    const deck = $('bottomCards').getBoundingClientRect();
    if (between) {
      // In portrait there is a clear lane under the bottom cards between the two profiles.
      const inset = panel.right + 12 + half;
      x = Math.min(innerWidth - inset, Math.max(inset, pr.x));
      y = Math.max(y, deck.bottom + 8 + h);
      const other = $('bubbleRight');
      if (side === 'left' && other.classList.contains('show')) {
        const right = other.getBoundingClientRect();
        if (x + half + 8 > right.left && y > right.top - 4) {
          y = Math.max(deck.bottom + h + 6, right.top - 6);
        }
      }
    } else if (y - h < deck.bottom + 6) {
      // The vertical label occupies another 26 px on the left.
      const limit = side === 'right' ? deck.right + 10 + half : deck.left - 36 - half;
      if (limit < half + 8 || limit > innerWidth - half - 8) {
        y = deck.bottom + 8 + h;
      } else {
        x = side === 'right' ? Math.max(x, limit) : Math.min(x, limit);
      }
    }
    x = Math.min(innerWidth-half-8, Math.max(half+8,x));
    node.style.left = x.toFixed(1) + 'px';
    node.style.top = y.toFixed(1) + 'px';
  }

  updateBubblePositions() {
    for (const [side, id] of [['right', 'bubbleRight'], ['left', 'bubbleLeft']]) {
      const el = $(id);
      if (el && el.classList.contains('show')) this.placeBubble(side, el);
    }
  }

  // ---------- 扇面剩余牌徽标 ----------
  paintFanBadge(el, count) {
    const key = String(count);
    if (el.dataset.count === key && el.firstChild) return;
    el.dataset.count = key;
    el.innerHTML = `<i class="fb-pip"></i><span class="fb-label">剩余</span><b class="fb-num">${count}</b><span class="fb-unit">张</span>`;
  }

  renderFanBadges() {
    const s = this.state;
    for (const side of ['left', 'right']) {
      const pid = side === 'right' ? 1 : 2;
      const el = $(side === 'left' ? 'fanBadgeLeft' : 'fanBadgeRight');
      const p = s.players[pid];
      if (!el || !p) continue;
      this.paintFanBadge(el, this.shownCount(pid));
    }
  }

  updateFanBadges() {
    const s = this.state;
    const showPhase = s.phase === 'bidding' || s.phase === 'playing' || s.phase === 'dealing';
    for (const side of ['left', 'right']) {
      const pid = side === 'right' ? 1 : 2;
      const el = $(side === 'left' ? 'fanBadgeLeft' : 'fanBadgeRight');
      const p = s.players[pid];
      const seat = this.scene?.seats?.[side];
      if (!el) continue;
      // 手牌扇面还没出现（入场全息扫描期间）时，剩余张数的徽标也先不显示
      const visible = showPhase && p && seat && !p.captured && !seat.captured && seat.fanGroup.visible !== false;
      if (!visible) { el.classList.remove('show'); continue; }
      const pr = this.scene.projectSeatFan(side);
      if (!pr.visible) { el.classList.remove('show'); continue; }
      this.paintFanBadge(el, this.shownCount(pid));
      const x = globalThis.__PK_MOBILE_LANDSCAPE ? Math.round(pr.x) : pr.x.toFixed(1);
      const y = globalThis.__PK_MOBILE_LANDSCAPE ? Math.round(pr.y - 14) : (pr.y - 14).toFixed(1);
      if (el._x !== x) { el._x = x; el.style.left = x + 'px'; }
      if (el._y !== y) { el._y = y; el.style.top = y + 'px'; }
      el.classList.add('show');
    }
  }
}

initDevMode();
const game = new Game();
window.__game = game;
game.boot();
