// 全局背景音乐管理器（Web Audio 双通道等功率丝滑淡入淡出 + 参考 v166-scene3 的底部实时音频可视化 + 开关按钮）
// 供主牌局（index.html）、卡牌展厅/藏馆/抽卡（vault）与宝可梦图鉴（dex）共用同一套单例，跨页切换丝滑不中断。

const STORAGE_KEY = 'pk.bgm.enabled';
const MASTER_VOL = 0.21; // 整体音量降至原来的 50%（0.42 → 0.21），清脆舒适不盖过牌局音效
const CROSSFADE_SEC = 2.1; // 换界面/切模式采用更舒缓自然的 2.1s 等功率 + 低通柔化过渡
const TOGGLE_FADE_SEC = 0.55;

const TRACKS = {
  'duel-serious': {
    file: 'duel-serious.mp3',
    title: 'ブルーベリー学園 · 足立美奈子',
    label: '强敌降临 / 认真模式',
  },
  'duel-casual': {
    file: 'duel-casual.mp3',
    title: 'スイリョクタウン · 足立美奈子',
    label: '休闲 / 随缘',
    startAt: 0.45, // 跳过原曲片头 0.45s 纯静音段，开局即出声
  },
  'duel-boss': {
    file: 'duel-boss.mp3',
    title: '宝可梦 剑盾 · 道馆馆主 BGM',
    label: '神兽降临',
  },
  dex: {
    file: 'dex.mp3',
    title: 'みずうみ · 一之瀬剛',
    label: '宝可梦图鉴',
  },
  vault: {
    file: 'vault.mp3',
    title: 'まどろみの森 · 一之瀬剛',
    label: '卡牌藏馆',
  },
  binder: {
    file: 'vault.mp3',
    title: 'まどろみの森 · 一之瀬剛',
    label: '卡牌藏馆',
  },
  pack: {
    file: 'vault.mp3',
    title: 'まどろみの森 · 一之瀬剛',
    label: '卡牌藏馆',
  },
};

function trackUrl(key) {
  const t = TRACKS[key];
  if (!t) return '';
  if (globalThis.__PK_MOBILE_LANDSCAPE) return new URL('/mobile/bgm/' + t.file, location.origin).href;
  return new URL(`../../assets/bgm/${t.file}`, import.meta.url).href;
}

// 预生成 64 点平滑 S 曲线等功率淡入 / 淡出曲线（sin² / cos² 平缓起落，切歌衔接如电影配乐般自然）
const CURVE_N = 20;
function makeCurve(from, to, isFadeIn) {
  const arr = new Float32Array(CURVE_N);
  for (let i = 0; i < CURVE_N; i++) {
    const u = i / (CURVE_N - 1);
    // smoothstep 缓动 + 等功率响应：首尾斜率为 0，完全消除切入突兀感与音量凹陷
    const sm = u * u * (3 - 2 * u);
    const k = isFadeIn ? Math.sin(sm * Math.PI * 0.5) : (1 - Math.cos(sm * Math.PI * 0.5));
    arr[i] = Math.max(0.0001, from + (to - from) * k);
  }
  return arr;
}

function createBgmManager() {
  if (typeof window === 'undefined') {
    return {
      setTrack() {},
      toggle() {},
      setEnabled() {},
      setScene() {},
      getState: () => ({ enabled: false, playing: false, trackKey: null, trackTitle: '' }),
    };
  }
  if (window.__PK_BGM) return window.__PK_BGM;

  let enabled = true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === '0') enabled = false;
  } catch {}

  let ctx = null;
  let analyser = null;
  let masterGain = null;
  const decks = [];
  let activeIdx = -1;
  let currentKey = null;
  let desiredKey = null;
  let playing = false;
  let needsGesture = false;
  let switchToken = 0;
  let inFlightKey = null;
  let fadeTimers = [];
  const savedTimes = new Map();

  // ---- 实时频谱 & 波形分析状态（对齐 v166-scene3 底部音乐可视化算法） ----
  const FFT_SIZE = 2048;
  const BIN_COUNT = FFT_SIZE / 2;
  const BAR_COUNT = 96;
  const WAVE_POINTS = 128;
  const spectrum = new Uint8Array(BIN_COUNT);
  const prevSpectrum = new Float32Array(BIN_COUNT);
  const waveform = new Uint8Array(FFT_SIZE);
  waveform.fill(128);
  const rawBars = new Float32Array(BAR_COUNT);
  const levels = new Float32Array(BAR_COUNT);
  const smoothed = new Float32Array(BAR_COUNT);
  const zonePeaks = new Float32Array(4).fill(0.35);
  const ribbon = new Float32Array(WAVE_POINTS);
  const prevRibbon = new Float32Array(WAVE_POINTS);

  const barBands = Array.from({ length: BAR_COUNT }, (_, i) => {
    const u = i / (BAR_COUNT - 1);
    const minBin = 2.8;
    const maxBin = 205;
    const fBin = minBin * Math.pow(maxBin / minBin, u);
    const tilt = 0.72 + 1.85 * Math.pow(u, 0.80);
    const dCenter = u - 0.5;
    const centerCrown = Math.exp(-(dCenter * dCenter) / 0.042);
    const flankTaper = Math.pow(Math.sin(Math.PI * (0.03 + 0.94 * u)), 0.55);
    const env = (0.28 + 0.72 * centerCrown) * flankTaper;
    const zoneIdx = Math.min(3, Math.floor(u * 4));
    return { fBin, u, tilt, env, centerCrown, zoneIdx };
  });

  let energy = 0;
  let beatPulse = 0;
  let runningPeak = 0.38;
  let waveRms = 0.12;
  let lastDraw = 0;
  let visualDirty = false;
  let rafId = 0;
  let peakBar = 0;

  // ---- 注入底部居中音乐可视化 + 开关按钮 UI（跨所有页面统一显示） ----
  let dockEl = null;
  let canvasEl = null;
  let toggleBtn = null;
  let titleEl = null;
  let iconEl = null;
  let sceneMode = 'duel';

  function injectStyles() {
    if (document.getElementById('pk-bgm-style')) return;
    const style = document.createElement('style');
    style.id = 'pk-bgm-style';
    style.textContent = `
      #pkBgmDock {
        position: fixed;
        left: 50%;
        bottom: 6px;
        transform: translateX(-50%);
        z-index: 145;
        display: flex;
        flex-direction: column;
        align-items: center;
        pointer-events: none;
        user-select: none;
        -webkit-user-select: none;
        transition: opacity 0.35s ease, bottom 0.35s ease;
      }
      #pkBgmDock.is-duel {
        bottom: 2px;
      }
      #pkBgmDock.is-dex {
        bottom: 4px;
      }
      #pkBgmDock.is-vault,
      #pkBgmDock.is-binder,
      #pkBgmDock.is-pack {
        bottom: 8px;
      }
      #music-waveform {
        display: block;
        width: min(28vw, 330px);
        height: 54px;
        margin-bottom: -8px;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.45s ease;
        mask-image: linear-gradient(to right, transparent, black 14%, black 86%, transparent);
        -webkit-mask-image: linear-gradient(to right, transparent, black 14%, black 86%, transparent);
      }
      #music-waveform.playing {
        opacity: 0.96;
      }
      #pkBgmDock.is-duel #music-waveform {
        height: 46px;
        width: min(26vw, 310px);
        margin-bottom: -6px;
      }
      #bgmToggle {
        pointer-events: auto;
        appearance: none;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        height: 24px;
        max-width: min(82vw, 380px);
        padding: 0 11px 0 9px;
        border-radius: 999px;
        border: 1px solid rgba(255, 198, 138, 0.28);
        background: rgba(8, 10, 18, 0.72);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        color: #f3f0eb;
        font: 500 10.5px/1 ui-monospace, "Cascadia Mono", "SF Mono", "PingFang SC", "Microsoft YaHei", monospace;
        letter-spacing: 0.08em;
        text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.42), 0 0 14px rgba(255, 118, 181, 0.12);
        transition: border-color 0.22s ease, background 0.22s ease, transform 0.2s ease, box-shadow 0.25s ease, opacity 0.25s ease;
        -webkit-tap-highlight-color: transparent;
      }
      #bgmToggle:hover {
        border-color: rgba(255, 210, 150, 0.72);
        background: rgba(16, 18, 30, 0.88);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.52), 0 0 18px rgba(255, 118, 181, 0.26);
        transform: translateY(-1px);
      }
      #bgmToggle:active {
        transform: scale(0.96);
      }
      #bgmToggle.is-off {
        border-color: rgba(255, 255, 255, 0.16);
        background: rgba(8, 10, 18, 0.58);
        color: rgba(243, 240, 235, 0.56);
        box-shadow: 0 3px 12px rgba(0, 0, 0, 0.35);
      }
      #bgmToggle .bgm-ico {
        flex: none;
        width: 13px;
        height: 13px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #ffe6a0;
      }
      #bgmToggle.is-off .bgm-ico {
        color: rgba(255, 255, 255, 0.45);
      }
      #bgmToggle .bgm-dot {
        flex: none;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: #ff76b5;
        box-shadow: 0 0 8px #ff76b5;
        transition: background 0.25s, box-shadow 0.25s, transform 0.12s;
      }
      html.ml-land #pkBgmDock { bottom: 3px; }
      html.ml-land #music-waveform { width: 220px; height: 34px; margin-bottom: -4px; }
      html.ml-land #bgmToggle {
        height: 28px;
        padding: 0 12px 0 10px;
        font-size: 11px;
        background: rgba(10, 12, 22, 0.88);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
      }
      #bgmToggle.is-off .bgm-dot {
        background: rgba(255, 255, 255, 0.25);
        box-shadow: none;
      }
      #bgmToggle.is-waiting .bgm-dot {
        background: #ffe6a0;
        box-shadow: 0 0 8px #ffe6a0;
        animation: pkBgmPulse 1.3s ease-in-out infinite;
      }
      @keyframes pkBgmPulse {
        0%, 100% { opacity: 0.45; transform: scale(0.85); }
        50% { opacity: 1; transform: scale(1.25); }
      }
      #music-track-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 240px;
      }
      #bgmToggle .bgm-state {
        flex: none;
        padding-left: 6px;
        margin-left: 1px;
        border-left: 1px solid rgba(255, 255, 255, 0.16);
        font-size: 9.5px;
        letter-spacing: 0.12em;
        color: #ffd89b;
      }
      #bgmToggle.is-off .bgm-state {
        color: rgba(255, 255, 255, 0.45);
      }
      /* 手机端横屏手游模式：底部居中低轮廓波形 + 顶左便携大按钮，避免挡住手牌与拇指快捷区 */
      html.ml-land #pkBgmDock {
        bottom: 2px;
      }
      html.ml-land #music-waveform {
        width: 240px;
        height: 32px;
        margin-bottom: -4px;
      }
      html.ml-land #bgmToggle {
        height: 26px;
        padding: 0 12px;
        font-size: 11px;
      }
      html.ml-land #pkBgmDock.is-duel #music-waveform {
        width: 220px;
        height: 28px;
      }
    `;
    document.head.appendChild(style);
  }

  function speakerSvg(on) {
    if (on) {
      return '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2h2.7L8.8 3.2v9.6L5.2 9.8H2.5z" fill="currentColor" stroke="none"/><path d="M11 5.4a3.6 3.6 0 0 1 0 5.2"/><path d="M13 3.6a6.2 6.2 0 0 1 0 8.8"/></svg>';
    }
    return '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2h2.7L8.8 3.2v9.6L5.2 9.8H2.5z" fill="currentColor" stroke="none"/><path d="M11 6l3.4 4M14.4 6L11 10"/></svg>';
  }

  function ensureUI() {
    if (dockEl) return;
    if (!document.body) return;
    injectStyles();
    dockEl = document.createElement('div');
    dockEl.id = 'pkBgmDock';
    dockEl.className = `is-${sceneMode}`;

    canvasEl = document.createElement('canvas');
    canvasEl.id = 'music-waveform';
    canvasEl.width = 1200;
    canvasEl.height = 144;
    canvasEl.setAttribute('aria-hidden', 'true');

    toggleBtn = document.createElement('button');
    toggleBtn.id = 'bgmToggle';
    toggleBtn.type = 'button';
    toggleBtn.title = '开启 / 关闭背景音乐（快捷键 B）';
    toggleBtn.setAttribute('aria-label', '开启或关闭背景音乐');
    toggleBtn.innerHTML = `<span class="bgm-dot" aria-hidden="true"></span><span class="bgm-ico">${speakerSvg(enabled)}</span><span id="music-track-name" role="status"></span><span class="bgm-state"></span>`;

    iconEl = toggleBtn.querySelector('.bgm-ico');
    titleEl = toggleBtn.querySelector('#music-track-name');

    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });

    dockEl.append(canvasEl, toggleBtn);
    document.body.appendChild(dockEl);
    updateUI();
  }

  function updateUI() {
    if (!dockEl) return;
    const info = TRACKS[desiredKey || currentKey];
    const isPlayingNow = enabled && playing && !document.hidden;
    canvasEl.classList.toggle('playing', isPlayingNow);
    toggleBtn.classList.toggle('is-off', !enabled);
    toggleBtn.classList.toggle('is-waiting', enabled && !playing && needsGesture);
    toggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    if (iconEl) iconEl.innerHTML = speakerSvg(enabled);
    if (titleEl) {
      if (!enabled) titleEl.textContent = info ? info.title : '背景音乐';
      else if (needsGesture && !playing) titleEl.textContent = `${info ? info.title : '背景音乐'} · 点任意处开启`;
      else titleEl.textContent = info ? info.title : '背景音乐';
    }
    const stateEl = toggleBtn.querySelector('.bgm-state');
    if (stateEl) stateEl.textContent = enabled ? '音乐开' : '音乐关';
  }

  // ---- Web Audio 双通道引擎 ----
  function prepareAudio() {
    if (ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      ctx = new AudioCtx({ latencyHint: 'playback' });
      analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.48;
      analyser.minDecibels = -84;
      analyser.maxDecibels = -16;

      masterGain = ctx.createGain();
      masterGain.gain.value = enabled ? MASTER_VOL : 0.0001;

      for (let i = 0; i < 2; i++) {
        const audio = new Audio();
        audio.loop = true;
        audio.preload = globalThis.__PK_MOBILE_LANDSCAPE ? 'metadata' : 'auto';
        audio.crossOrigin = 'anonymous';
        audio.volume = 1;
        const src = ctx.createMediaElementSource(audio);
        // 每个通道带柔和低通滤波器：淡出时高频自然柔化远去，淡入时平滑打开，过渡极度自然
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 18000;
        filter.Q.value = 0.65;
        const gain = ctx.createGain();
        gain.gain.value = 0.0001;
        src.connect(filter);
        filter.connect(gain);
        gain.connect(analyser);
        decks.push({ audio, filter, gain, key: null, src });
      }
      analyser.connect(masterGain);
      masterGain.connect(ctx.destination);
      // 若浏览器在初始化稍晚后才把 AudioContext 切到 running，立刻自动续播，不再停在「点击开启」
      ctx.addEventListener('statechange', () => {
        if (ctx && ctx.state === 'running' && enabled && !document.hidden && !playing && !inFlightKey && (desiredKey || currentKey)) {
          void startOrCrossfade(desiredKey || currentKey, 0.35, true);
        }
      });
      return true;
    } catch (err) {
      console.warn('[bgm] Web Audio 初始化失败', err);
      ctx = null;
      return false;
    }
  }

  function clearFadeTimers() {
    for (const id of fadeTimers) clearTimeout(id);
    fadeTimers = [];
  }

  function scheduleFilter(filter, fromHz, toHz, sec, delay = 0) {
    if (!filter || !ctx) return;
    const now = ctx.currentTime + delay;
    const p = filter.frequency;
    try {
      if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(ctx.currentTime);
      else p.cancelScheduledValues(ctx.currentTime);
      const start = Math.max(200, Math.min(20000, fromHz ?? p.value));
      p.setValueAtTime(start, now);
      p.exponentialRampToValueAtTime(Math.max(200, Math.min(20000, toHz)), now + Math.max(0.05, sec));
    } catch {}
  }

  function scheduleCurve(param, target, sec, isFadeIn, delay = 0) {
    // All events use one clock reading. Interruptible ramps also work in WebViews
    // that reject a replacement event inside a running setValueCurveAtTime.
    const start = ctx.currentTime;
    const now = start + delay;
    const cur = Math.max(.0001, Number.isFinite(param.value) ? param.value : (isFadeIn ? .0001 : 1));
    param.cancelScheduledValues(start);
    param.setValueAtTime(cur, start);
    if (delay > 0) param.setValueAtTime(cur, now);
    const end = Math.max(.0001, target);
    if (sec <= .02 || Math.abs(cur - end) < .00001) {
      param.setValueAtTime(end, now);
      return;
    }
    const curve = makeCurve(cur, end, isFadeIn);
    for (let i = 1; i < curve.length; i++) {
      param.linearRampToValueAtTime(curve[i], now + sec * i / (curve.length - 1));
    }
  }

  async function startOrCrossfade(key, fadeSec = CROSSFADE_SEC, force = false, restart = false) {
    if (!key || !TRACKS[key]) return;
    desiredKey = key;
    ensureUI();
    updateUI();

    if (restart) {
      savedTimes.delete(key);
    }

    if (!enabled || document.hidden) return;
    if (!prepareAudio()) return;

    // 同一首曲子已经在起播流程中（如 index.html 早启动与 game.boot / pointerdown + click 重叠）：
    // 不打断正在进行的同曲请求，避免互相取消导致静音（除非明确要求从头重启）
    if (!force && !restart && inFlightKey === key) {
      return;
    }

    // 已经在播（或正在淡入）同一首且 AudioContext / 音频均正常运行：不打断正在进行的淡入曲线（除非明确要求从头重启）
    if (
      !restart &&
      currentKey === key &&
      playing &&
      activeIdx >= 0 &&
      ctx.state === 'running' &&
      !decks[activeIdx].audio.paused
    ) {
      needsGesture = false;
      updateUI();
      ensureLoop();
      return;
    }

    const token = ++switchToken;
    inFlightKey = key;
    const prevIdx = activeIdx;
    const prevDeck = prevIdx >= 0 ? decks[prevIdx] : null;
    // 后台返回或暂停后恢复同一首曲子：直接复用同一个音频通道，精确从刚才暂停的毫秒继续播；
    // 若明确要求 restart（例如每局新出现神兽时），切到另一通道从 0:00 重新开始并丝滑交错淡入淡出！
    const reuseSame = !restart && !!(prevDeck && prevDeck.key === key && prevDeck.audio.dataset.bgmKey === key);
    const nextIdx = reuseSame ? prevIdx : (prevIdx === 0 ? 1 : 0);
    const nextDeck = decks[nextIdx];
    const url = trackUrl(key);
    nextDeck.ownerToken = token;

    // 无论是否切歌，先同步记下上一通道当前进度（若要求 restart 同曲则不覆盖已清空的进度）
    if (prevDeck && prevDeck.key && !(restart && prevDeck.key === key) && Number.isFinite(prevDeck.audio.currentTime) && prevDeck.audio.currentTime > 0.05) {
      savedTimes.set(prevDeck.key, prevDeck.audio.currentTime);
    }

    const startOffset = TRACKS[key].startAt || 0;
    if (nextDeck.audio.dataset.bgmKey !== key) {
      nextDeck.audio.pause();
      nextDeck.audio.src = url;
      nextDeck.audio.dataset.bgmKey = key;
      nextDeck.key = key;
      const resumeAt = restart ? startOffset : (savedTimes.get(key) ?? startOffset);
      if (resumeAt && resumeAt > 0.05) {
        const applySeek = () => {
          if (nextDeck.audio.dataset.bgmKey !== key) return;
          if (Number.isFinite(nextDeck.audio.duration) && resumeAt < nextDeck.audio.duration - 2) {
            try { nextDeck.audio.currentTime = resumeAt; } catch {}
          }
        };
        if (nextDeck.audio.readyState >= 1) applySeek();
        else nextDeck.audio.addEventListener('loadedmetadata', applySeek, { once: true });
      }
    } else if (restart) {
      // 该通道之前已经加载过同一首歌，强制从头（startOffset）重播
      try { nextDeck.audio.currentTime = startOffset; } catch {}
    } else if (reuseSame) {
      // 同一通道恢复播放：若浏览器意外把进度归零，兜底恢复到上次保存的进度
      const saved = savedTimes.get(key);
      if (saved && saved > 0.5 && nextDeck.audio.currentTime < 0.2 && Number.isFinite(nextDeck.audio.duration) && saved < nextDeck.audio.duration - 1) {
        try { nextDeck.audio.currentTime = saved; } catch {}
      }
    }

    // 准备淡入通道从 0 起步
    const now = ctx.currentTime;
    try {
      nextDeck.gain.gain.cancelScheduledValues(now);
      nextDeck.gain.gain.setValueAtTime(0.0001, now);
    } catch {}

    // 关键修复：分开判断 AudioContext 解锁与音频缓冲；
    // 1) 给 ctx.resume() 留足 650ms，避免主线程初始化 3D 场景时误超时；
    // 2) 冷启动拉取 MP3 缓冲放宽至 4000ms（若真被浏览器策略拦截，audio.play() 会立刻 reject NotAllowedError）。
    let resumeP = Promise.resolve();
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      resumeP = Promise.race([
        ctx.resume().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 650)),
      ]);
    }
    const playP = Promise.race([
      nextDeck.audio.play(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('play-buffer-timeout')), 4000)),
    ]);

    try {
      await Promise.all([resumeP, playP]);
      // 某些浏览器允许 <audio>.play() 但 AudioContext 仍停在 suspended（导致无声）：等待首次手势恢复
      if (ctx.state !== 'running') {
        throw new Error('ctx-suspended');
      }
    } catch {
      if (token === switchToken) inFlightKey = null;
      if (token !== switchToken) return;
      if (nextDeck.ownerToken === token) {
        try { nextDeck.audio.pause(); } catch {}
      }
      needsGesture = true;
      playing = false;
      updateUI();
      return;
    }

    if (token === switchToken) inFlightKey = null;
    if (token !== switchToken || !enabled || document.hidden) {
      if (nextDeck.ownerToken === token) {
        try { nextDeck.audio.pause(); } catch {}
      }
      return;
    }

    clearFadeTimers();
    activeIdx = nextIdx;
    currentKey = key;
    playing = true;
    needsGesture = false;
    visualDirty = true;

    const hasPrev = !!(prevDeck && prevDeck !== nextDeck && !prevDeck.audio.paused);
    // 首次开播采用利落自然的 0.32s 快起淡入；跨曲/切页保留 2.1s 丝滑交错淡入淡出
    const dur = hasPrev ? fadeSec : Math.min(0.32, fadeSec);
    const inDelay = hasPrev ? 0.16 : 0; // 切页时给新曲留出 0.16s 呼吸间隙，先柔化退场再自然涌入
    scheduleCurve(masterGain.gain, MASTER_VOL, Math.min(hasPrev ? 0.65 : 0.22, dur), true);
    scheduleCurve(nextDeck.gain.gain, 1, Math.max(0.22, dur - inDelay), true, inDelay);
    scheduleFilter(nextDeck.filter, hasPrev ? 1100 : 9000, 18000, Math.max(0.25, dur * 0.85), inDelay);

    if (hasPrev) {
      scheduleCurve(prevDeck.gain.gain, 0.0001, dur * 0.92, false, 0);
      scheduleFilter(prevDeck.filter, prevDeck.filter?.frequency?.value || 18000, 720, dur * 0.85, 0);
      const tid = setTimeout(() => {
        if (token !== switchToken) return;
        if (prevDeck.ownerToken && prevDeck.ownerToken > token) return;
        if (prevDeck.key && prevDeck.key !== key && Number.isFinite(prevDeck.audio.currentTime)) {
          savedTimes.set(prevDeck.key, prevDeck.audio.currentTime);
        }
        prevDeck.audio.pause();
        if (prevDeck.filter) {
          try { prevDeck.filter.frequency.setValueAtTime(18000, ctx.currentTime); } catch {}
        }
      }, Math.round((dur + 0.16) * 1000));
      fadeTimers.push(tid);
    }

    updateUI();
    ensureLoop();
  }

  function pauseAll(fadeSec = TOGGLE_FADE_SEC) {
    ++switchToken;
    inFlightKey = null;
    clearFadeTimers();
    visualDirty = playing || visualDirty;
    // 立即同步保存当前播放位置，防止网页切到后台时定时器被浏览器节流导致丢进度
    for (const d of decks) {
      if (d.key && Number.isFinite(d.audio.currentTime) && d.audio.currentTime > 0.05) {
        savedTimes.set(d.key, d.audio.currentTime);
      }
    }
    if (!ctx || !masterGain) {
      for (const d of decks) { try { d.audio.pause(); } catch {} }
      playing = false;
      updateUI();
      return;
    }
    const doStop = () => {
      for (const d of decks) {
        if (d.key && Number.isFinite(d.audio.currentTime) && d.audio.currentTime > 0.05) {
          savedTimes.set(d.key, d.audio.currentTime);
        }
        d.audio.pause();
        try {
          d.gain.gain.cancelScheduledValues(ctx.currentTime);
          d.gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        } catch {}
      }
      playing = false;
      visualDirty = true;
      updateUI();
    };
    if (fadeSec <= 0.02 || document.hidden) {
      try {
        masterGain.gain.cancelScheduledValues(ctx.currentTime);
        masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
      } catch {}
      doStop();
      return;
    }
    const token = switchToken;
    scheduleCurve(masterGain.gain, 0.0001, fadeSec, false);
    const tid = setTimeout(() => {
      if (token !== switchToken) return;
      doStop();
    }, Math.round((fadeSec + 0.06) * 1000));
    fadeTimers.push(tid);
    playing = false;
    updateUI();
  }

  function setTrack(key, opts = {}) {
    if (!key || !TRACKS[key]) return;
    const restart = !!opts.restart;
    if (restart) savedTimes.delete(key);
    desiredKey = key;
    ensureUI();
    if (!enabled) {
      updateUI();
      return;
    }
    const fadeSec = Number.isFinite(opts.fadeSec) ? opts.fadeSec : (restart ? 0.9 : CROSSFADE_SEC);
    void startOrCrossfade(key, fadeSec, false, restart);
  }

  function setScene(scene) {
    sceneMode = scene || 'duel';
    ensureUI();
    if (dockEl) {
      dockEl.className = `is-${sceneMode}`;
    }
  }

  function setEnabled(next) {
    const val = !!next;
    if (enabled === val) {
      if (val && !playing && desiredKey) void startOrCrossfade(desiredKey, 0.7);
      return;
    }
    enabled = val;
    try { localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0'); } catch {}
    if (enabled) {
      const target = desiredKey || currentKey || 'duel-casual';
      void startOrCrossfade(target, 0.75);
    } else {
      needsGesture = false;
      pauseAll(TOGGLE_FADE_SEC);
    }
    updateUI();
  }

  function toggle() {
    // 若开启状态但因浏览器自动播放策略仍在等待首次手势解锁，点按钮直接解锁开播而非关掉
    if (enabled && (!playing || (ctx && ctx.state !== 'running'))) {
      const target = desiredKey || currentKey || 'duel-casual';
      void startOrCrossfade(target, 0.65);
      return;
    }
    setEnabled(!enabled);
  }

  // ---- 实时频谱 & 波形绘制（完全对齐 v166-scene3 底部音乐可视化） ----
  function readSpectrum(fBin) {
    const idx = Math.floor(fBin);
    const frac = fBin - idx;
    const a = spectrum[Math.min(BIN_COUNT - 1, Math.max(0, idx))] / 255;
    const b = spectrum[Math.min(BIN_COUNT - 1, Math.max(0, idx + 1))] / 255;
    return a + (b - a) * frac;
  }

  function drawVisualizer() {
    if (!canvasEl) return;
    const c = canvasEl.getContext('2d');
    const w = canvasEl.width;
    const h = canvasEl.height;
    c.clearRect(0, 0, w, h);
    if (!playing || !enabled) return;

    const mid = h * 0.60;
    const step = w / BAR_COUNT;
    const size = Math.min(step * 0.66, h * 0.036);
    const gap = size * 0.46;

    // 像素点阵频谱柱（紫 → 粉橙 → 暖金渐变 + 随节拍跳动的柔光）
    const bars = c.createLinearGradient(0, mid, 0, 0);
    bars.addColorStop(0, '#ae38d1');
    bars.addColorStop(0.52, '#ff76b5');
    bars.addColorStop(1, '#ffe6a0');
    c.fillStyle = bars;
    c.shadowColor = '#ff4e9e';
    c.shadowBlur = 11 + beatPulse * 7;

    for (let i = 0; i < BAR_COUNT; i++) {
      const v = smoothed[i];
      const n = Math.max(1, Math.floor((v * h * 0.56) / (size + gap)));
      for (let j = 0; j < n; j++) {
        c.fillRect(i * step + (step - size) / 2, mid - (j + 1) * (size + gap), size, size);
      }
    }

    // 共享发光基线 + 双层实时音频波形飘带（主线 + 残影线）
    const baseline = mid;
    const grad = c.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#ffe7a1');
    grad.addColorStop(0.45, '#ff89b9');
    grad.addColorStop(1, '#b66dff');
    c.strokeStyle = grad;
    c.shadowBlur = 15 + beatPulse * 8;
    c.lineWidth = 1.2;
    c.globalAlpha = 0.62;
    c.beginPath();
    c.moveTo(0, mid);
    c.lineTo(w, mid);
    c.stroke();

    c.globalAlpha = 1;
    c.lineWidth = 2.6;
    const ampScale = h * 0.36;
    for (let layer = 0; layer < 2; layer++) {
      const src = layer ? prevRibbon : ribbon;
      c.globalAlpha = layer ? 0.30 : 1;
      c.beginPath();
      for (let i = 0; i < WAVE_POINTS; i++) {
        const u = i / (WAVE_POINTS - 1);
        const env = Math.pow(Math.sin(Math.PI * u), 0.75);
        const y = baseline + src[i] * env * ampScale;
        if (i === 0) {
          c.moveTo(0, y);
        } else {
          const pu = (i - 1) / (WAVE_POINTS - 1);
          const penv = Math.pow(Math.sin(Math.PI * pu), 0.75);
          const py = baseline + src[i - 1] * penv * ampScale;
          c.quadraticCurveTo(pu * w, py, ((pu + u) * 0.5) * w, (py + y) * 0.5);
        }
      }
      c.lineTo(w, baseline);
      c.stroke();
    }
    c.globalAlpha = 1;
    c.shadowBlur = 0;
  }

  function tick(nowMs) {
    rafId = 0;
    if (!playing && !visualDirty) return;
    const minMs = window.__PK_MOBILE_LANDSCAPE ? 33 : 15;
    if (nowMs - lastDraw >= minMs) {
      lastDraw = nowMs;
      if (playing && enabled && analyser) {
        analyser.getByteFrequencyData(spectrum);
        const hasTimeDomain = typeof analyser.getByteTimeDomainData === 'function';
        if (hasTimeDomain) analyser.getByteTimeDomainData(waveform);

        let bass = 0, mid = 0, high = 0;
        let bassFlux = 0, midFlux = 0, highFlux = 0, framePeak = 0;
        for (let b = 2; b < 320; b++) {
          const cur = spectrum[b] / 255;
          const diff = Math.max(0, cur - prevSpectrum[b]);
          prevSpectrum[b] = cur;
          if (cur > framePeak) framePeak = cur;
          if (b <= 14) { bass += cur; bassFlux += diff; }
          else if (b <= 88) { mid += cur; midFlux += diff; }
          else { high += cur; highFlux += diff; }
        }
        bass /= 13; mid /= 74; high /= 232;
        bassFlux /= 13; midFlux /= 74; highFlux /= 232;

        const instantEnergy = bass * 0.44 + mid * 0.38 + high * 0.18;
        energy += (instantEnergy - energy) * (instantEnergy > energy ? 0.42 : 0.16);
        const fluxTotal = Math.min(1, bassFlux * 5.8 + midFlux * 3.8 + highFlux * 2.6);
        beatPulse = Math.max(fluxTotal, beatPulse * 0.82);
        runningPeak = Math.max(0.26, Math.min(0.94, Math.max(framePeak, runningPeak * 0.992)));
        const gainComp = 0.32 + 0.68 / runningPeak;

        const zMax = [0, 0, 0, 0];
        for (let i = 0; i < BAR_COUNT; i++) {
          const { fBin, tilt, zoneIdx } = barBands[i];
          const v = (readSpectrum(fBin) * 0.64 + readSpectrum(fBin * 1.035) * 0.22 + readSpectrum(fBin * 0.965) * 0.14) * tilt;
          rawBars[i] = v;
          if (v > zMax[zoneIdx]) zMax[zoneIdx] = v;
        }
        for (let z = 0; z < 4; z++) zonePeaks[z] = Math.max(0.20, Math.min(0.98, Math.max(zMax[z], zonePeaks[z] * 0.994)));
        for (let i = 0; i < BAR_COUNT; i++) {
          const z = barBands[i].zoneIdx;
          rawBars[i] *= 0.38 * gainComp + 0.62 / zonePeaks[z];
        }

        let targetMax = 0;
        for (let i = 0; i < BAR_COUNT; i++) {
          let neigh = 0, cnt = 0;
          for (let k = -6; k <= 6; k++) {
            const j = i + k;
            if (j >= 0 && j < BAR_COUNT) { neigh += rawBars[j]; cnt++; }
          }
          const localMean = neigh / cnt;
          const { u, env, centerCrown } = barBands[i];
          const prominence = Math.max(0, rawBars[i] - localMean * 0.58);
          const bandFlux = u < 0.25 ? bassFlux : u < 0.68 ? midFlux : highFlux;
          const corePulse = (bass * 0.55 + mid * 0.45) * gainComp * centerCrown * 0.62;
          const base = rawBars[i] * 0.40 + prominence * 1.32 + corePulse;
          const shaped = Math.pow(Math.max(0, base), 1.52) + bandFlux * 1.35 * (0.35 + prominence * 1.2) + beatPulse * centerCrown * 0.26;
          const val = shaped * env;
          smoothed[i] = val;
          if (val > targetMax) targetMax = val;
        }

        const headroom = targetMax > 0.94 ? (0.94 / targetMax) : 1;
        let frameBarPeak = 0;
        for (let i = 0; i < BAR_COUNT; i++) {
          const { u } = barBands[i];
          const target = smoothed[i] * headroom;
          const rate = target > levels[i] ? 0.68 : (0.15 + 0.10 * u);
          levels[i] += (target - levels[i]) * rate;
        }
        for (let i = 0; i < BAR_COUNT; i++) {
          const l = levels[i > 0 ? i - 1 : 0];
          const m = levels[i];
          const r = levels[i < BAR_COUNT - 1 ? i + 1 : BAR_COUNT - 1];
          smoothed[i] = l * 0.12 + m * 0.76 + r * 0.12;
          if (smoothed[i] > frameBarPeak) frameBarPeak = smoothed[i];
        }
        peakBar = frameBarPeak;

        prevRibbon.set(ribbon);
        if (hasTimeDomain) {
          let trigger = 0, sq = 0;
          for (let k = 1; k < 384; k++) {
            if (waveform[k - 1] < 128 && waveform[k] >= 128) { trigger = k; break; }
          }
          const span = Math.min(FFT_SIZE - trigger, 768);
          for (let k = 0; k < span; k += 4) {
            const d = (waveform[trigger + k] - 128) / 128;
            sq += d * d;
          }
          const curRms = Math.sqrt(sq / (span / 4));
          waveRms += (curRms - waveRms) * (curRms > waveRms ? 0.35 : 0.08);
          const autoWaveGain = curRms < 0.004 ? 0 : Math.min(5.2, 0.44 / Math.max(0.055, waveRms)) * (0.82 + beatPulse * 0.48);
          for (let i = 0; i < WAVE_POINTS; i++) {
            const idx = trigger + Math.floor((i / (WAVE_POINTS - 1)) * (span - 1));
            const s = ((waveform[idx] - 128) / 128) * autoWaveGain;
            const clamped = Math.max(-0.95, Math.min(0.95, s));
            ribbon[i] += (clamped - ribbon[i]) * 0.42;
          }
        }
        // 让开关左侧圆点随节拍轻微脉动
        const dot = toggleBtn?.querySelector('.bgm-dot');
        if (dot) dot.style.transform = `scale(${(1 + beatPulse * 0.45).toFixed(2)})`;
      } else {
        levels.fill(0);
        smoothed.fill(0);
        rawBars.fill(0);
        zonePeaks.fill(0.35);
        ribbon.fill(0);
        prevRibbon.fill(0);
        prevSpectrum.fill(0);
        energy = 0;
        beatPulse = 0;
        peakBar = 0;
        waveRms = 0.12;
      }
      drawVisualizer();
      visualDirty = false;
    }
    if (playing) rafId = requestAnimationFrame(tick);
  }

  function ensureLoop() {
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  // ---- 自动解锁（绕过浏览器首次打开静音限制）、切页休眠、快捷键 B ----
  const onGesture = (e) => {
    if (!enabled || document.hidden) return;
    // 点在音乐开关按钮本身时交给按钮自身的 click 处理，避免 pointerdown 先抢跑导致点一下反而关掉
    if (toggleBtn && e && e.target && toggleBtn.contains(e.target)) return;
    const activeAudio = activeIdx >= 0 ? decks[activeIdx]?.audio : null;
    if (playing && ctx && ctx.state === 'running' && activeAudio && !activeAudio.paused) return;
    // 在真实用户手势同步调用栈内立刻唤醒 AudioContext，确保拿到浏览器的用户激活凭证
    if (ctx && ctx.state !== 'running') {
      try { ctx.resume().catch(() => {}); } catch {}
    }
    const target = desiredKey || currentKey;
    if (target) void startOrCrossfade(target, 0.45, false);
  };
  for (const evt of ['pointerdown', 'keydown', 'touchend', 'click']) {
    window.addEventListener(evt, onGesture, { capture: true, passive: true });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      // 切到后台立刻暂停并锁住当前播放秒数；回到前台时从原进度无缝续播
      if (playing || (activeIdx >= 0 && decks[activeIdx] && !decks[activeIdx].audio.paused)) {
        pauseAll(0);
      }
    } else if (enabled && (desiredKey || currentKey)) {
      void startOrCrossfade(desiredKey || currentKey, 0.45);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyB' || e.composedPath()[0]?.isContentEditable) return;
    toggle();
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureUI, { once: true });
  } else {
    ensureUI();
  }

  function readyOnce(maxMs = 280) {
    if (!enabled || playing || needsGesture) return Promise.resolve();
    return new Promise((resolve) => {
      const deadline = performance.now() + maxMs;
      const poll = () => {
        if (!enabled || playing || needsGesture || performance.now() >= deadline) resolve();
        else setTimeout(poll, 16);
      };
      setTimeout(poll, 16);
    });
  }

  const api = {
    TRACKS,
    setTrack,
    setScene,
    toggle,
    setEnabled,
    readyOnce,
    getState() {
      return {
        enabled,
        playing,
        needsGesture,
        trackKey: currentKey,
        desiredKey,
        trackTitle: TRACKS[currentKey || desiredKey]?.title || '',
        currentTime: Number(((activeIdx >= 0 && decks[activeIdx] ? decks[activeIdx].audio.currentTime : 0) || 0).toFixed(2)),
        ctxState: ctx ? ctx.state : 'none',
        masterGain: masterGain ? Number(masterGain.gain.value.toFixed(4)) : 0,
        deckGain: activeIdx >= 0 && decks[activeIdx] ? Number(decks[activeIdx].gain.gain.value.toFixed(4)) : 0,
        energy: Number(energy.toFixed(4)),
        beatPulse: Number(beatPulse.toFixed(4)),
        peakBar: Number(peakBar.toFixed(4)),
        sceneMode,
      };
    },
  };
  window.__PK_BGM = api;
  return api;
}

export const bgm = createBgmManager();
