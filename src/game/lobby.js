import * as THREE from 'three';
import { MODES } from '../lib/strength.js';
import { albumProgress } from '../lib/album.js?v=50';
import { bgm } from '../lib/bgm.js?v=43';
import { sfx } from '../lib/sfx.js';
import { TURN_SECONDS, loadTurnSeconds, saveTurnSeconds } from './timing.js?v=50';

const $ = id => document.getElementById(id);

// The table, camera, lights and renderer belong to the game throughout.
// Only the title character is temporary. Neither seat gets a hand in the lobby.
export class Lobby {
  constructor(game) {
    this.game = game;
    this.root = $('lobby');
    this.controller = new AbortController();
    const { signal } = this.controller;
    const on = (el, event, fn) => el.addEventListener(event, fn, { signal });
    const click = (id, fn) => on($(id), 'click', fn);

    const mode = $('homeMode'), time = $('homeTime');
    for (const m of MODES) {
      const option = new Option(m.name, m.key);
      option.title = m.hint;
      mode.add(option);
    }
    mode.value = game.mode;
    on(mode, 'change', () => { game.setMode(mode.value); sfx('dial'); });
    for (const n of TURN_SECONDS) time.add(new Option(n ? n + ' 秒' : '不限时', n));
    time.add(new Option('自定义', 'custom'));
    const form = $('homeCustom'), input = $('homeSeconds');
    const showTime = () => {
      const n = loadTurnSeconds();
      time.querySelector('[data-user]')?.remove();
      if (!TURN_SECONDS.includes(n)) {
        const user = new Option(n + ' 秒', n);
        user.dataset.user = '';
        time.add(user, time.options.length - 1);
      }
      time.value = String(n);
      form.hidden = true;
      time.closest('.home-options').hidden = false;
    };
    showTime();
    on(time, 'change', () => {
      if (time.value === 'custom') {
        time.closest('.home-options').hidden = true;
        form.hidden = false;
        input.value = loadTurnSeconds() || 30;
        input.focus();
        input.select();
      } else {
        saveTurnSeconds(time.value);
        showTime();
      }
      sfx('dial');
    });
    on(form, 'submit', e => {
      e.preventDefault();
      saveTurnSeconds(input.valueAsNumber);
      showTime();
      time.focus();
    });
    click('homeCancel', showTime);
    on(form, 'keydown', e => { if (e.key === 'Escape') showTime(); });
    click('homeStart', () => {
      if (!form.hidden) form.requestSubmit();
      if (form.hidden) game.begin();
    });
    click('homeVault', () => game.openPage('vault', { gallery: true }));
    click('homeDex', () => game.openPage('dex'));
    click('homeAlbum', () => game.openPage('vault', { album: true }));

    const prefs = $('homePrefs'), gear = $('homeSettings');
    const toggle = open => {
      prefs.hidden = !open;
      gear.setAttribute('aria-expanded', String(open));
      if (open) this.refresh();
    };
    click('homeSettings', () => toggle(prefs.hidden));
    click('homeDismiss', () => { toggle(false); gear.focus(); });
    on(document, 'pointerdown', e => {
      if (!prefs.hidden && !gear.contains(e.target) && !prefs.contains(e.target)) toggle(false);
    });
    on(document, 'keydown', e => {
      if (e.key === 'Escape' && !prefs.hidden) { toggle(false); gear.focus(); }
      if (e.key.toLowerCase() === 'b' && !prefs.hidden) queueMicrotask(() => this.music());
    });
    on($('homeQuality'), 'change', e => game.scene.quality.select(e.target.value));
    click('homeMusic', () => { bgm.toggle(); this.music(); });
    click('homeRules', () => { toggle(false); game.showRules(); });
    this.refresh();
    this.loadMascot(signal).catch(err => {
      // Failure here must never block a game or a visit to the collection.
      if (!signal.aborted) console.warn('[lobby] 展示模型未就绪', err);
    });
  }

  music() {
    const enabled = bgm.getState().enabled;
    $('homeMusic').textContent = enabled ? '开启' : '关闭';
    $('homeMusic').setAttribute('aria-checked', String(enabled));
  }

  refresh() {
    const { trainer, cards, scene } = this.game;
    const { count, total } = albumProgress(cards);
    $('homeCount').textContent = count + ' / ' + total;
    $('homeTrainer').textContent = 'Lv.' + trainer.level + '　' + trainer.title;
    $('homeQuality').value = scene.quality.mode;
    this.music();
  }

  setBusy(busy) {
    this.busy = busy;
    this.root.setAttribute('aria-busy', String(busy));
    $('homePrefs').hidden = true;
    $('homeSettings').setAttribute('aria-expanded', 'false');
    for (const el of this.root.querySelectorAll('select,button')) el.disabled = busy;
    $('homeStart').firstElementChild.textContent = busy ? '正在准备牌局…' : '加载失败 · 点击重试';
  }

  progress(i, n) {
    if (this.busy) $('homeStart').firstElementChild.textContent = i >= n ? '对手入座中…' : '准备手牌 ' + Math.round(i * 100 / n) + '%';
  }

  async loadMascot(signal) {
    const { scene, byId } = this.game;
    const model = await scene.prepareOpponent(byId.get(25), signal);
    if (signal.aborted) return scene.releasePrepared(model);
    this.model = model;
    model.holoUniforms.uHolo.value = 0;
    for (const mesh of model.holoLate) mesh.visible = true;
    const { size, min, center, body } = model.sampled;
    const pivot = body || center;
    const holder = this.holder = new THREE.Group();
    const offset = new THREE.Group();
    offset.position.set(-pivot.x, -min.y, -pivot.z);
    offset.add(model.root);
    holder.add(offset);
    this.scale = 2.27 / size.y;
    holder.position.set(0, .85, 0);
    scene.scene.add(holder);
    this.root.querySelector('.home-caption').hidden = false;
  }

  update(dt, t) {
    const sc = this.game.scene;
    const aspect = sc.width / sc.height;
    const portrait = aspect < 1.08;
    if (this.w !== sc.width || this.h !== sc.height) {
      this.w = sc.width;
      this.h = sc.height;
      sc.camera.setViewOffset(sc.width, sc.height, portrait ? 0 : -sc.width * .215, portrait ? sc.height * .235 : 0, sc.width, sc.height);
    }
    // Frame the mascot without stretching the scene when the browser resizes.
    const z = portrait ? Math.max(7.9, 4.8 / aspect) : Math.max(4.95, 6.4 / aspect);
    sc.camBase.set(sc.phoneTable ? 0 : .12 * Math.sin(t * .28), 2.9, z);
    sc.camTarget.set(0, 1.82, 0);
    if (!this.model) return;
    this.model.mixer?.update(dt);
    this.holder.rotation.y = -.34 + Math.sin(t * .51) * .085 + sc.pointer.sx * .18;
    this.holder.scale.setScalar(this.scale);
  }

  dispose() {
    this.controller.abort();
    const sc = this.game.scene;
    if (this.model) {
      sc.scene.remove(this.holder);
      sc.releasePrepared(this.model);
    }
    sc.camera.clearViewOffset();
    sc.resize(sc.width, sc.height);
    document.body.classList.remove('at-home');
    this.root.remove();
  }
}
