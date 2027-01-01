import { loadCaptures, loadPack, countLocked, setCardLock } from './collection.js';
import { loadTrainer, lockLimit } from './trainer.js';

// 与牌局失卡规则一致。N 和 R 永远安全，不占训练家的锁定位。
export function canLockReward(entry) {
  return !!entry?.uid && [2, 3].includes(Number(entry.r ?? entry.rarity));
}

export function lockReward(entry, locked) {
  if (!canLockReward(entry)) return 'unavailable';
  const copy = { ...entry, captured: entry.captured || entry.source === 'capture' };
  const result = setCardLock(copy, locked, lockLimit(loadTrainer().level));
  if (result === 'ok') entry.locked = copy.locked;
  return result;
}

function element(parent, tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function button(parent) {
  const el = element(parent, 'button', 'reward-button');
  el.type = 'button';
  el.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/><path d="M12 15v2"/></svg><span></span><small></small>';
  return el;
}

function draw(host, rewards, first, summary = false) {
  host.querySelector('.reward-lock')?.remove();
  if (!rewards.length && !first) return;
  const panel = element(host, 'div', 'reward-lock');
  if (summary) panel.classList.add('reward-summary');
  let menu, list = panel;
  panel.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
    if (e.key === 'Escape' && menu && !list.hidden) {
      e.stopPropagation();
      menu.click();
      menu.focus();
    }
  });
  if (first) {
    const label = summary ? '首次收集 ' + first + ' 款' : '首次收集';
    element(panel, 'div', 'reward-first', '✦  ' + label);
  }
  if (!rewards.length) return;

  if (rewards.length > 1) {
    menu = button(panel);
    menu.querySelector('span').textContent = '锁定稀有卡 · ' + rewards.length;
    menu.setAttribute('aria-expanded', 'false');
    list = element(panel, 'div', 'reward-list');
    list.addEventListener('wheel', e => e.stopPropagation());
    list.hidden = true;
    menu.onclick = () => {
      list.hidden = !list.hidden;
      menu.setAttribute('aria-expanded', String(!list.hidden));
      if (list.hidden) notice.textContent = '';
    };
  }
  const notice = element(panel, 'div', 'reward-status');
  notice.setAttribute('role', 'status');
  const controls = rewards.map(({ entry, name, slot }) => {
    const row = element(list, 'div', 'reward-row');
    if (summary) {
      const rarity = entry.r === 3 ? (entry.shiny ? '✦UR' : 'UR') : 'SR';
      element(row, 'b', 'reward-card', '#' + slot + '  ' + rarity + ' · ' + name);
    }
    const btn = button(row);
    btn.onclick = () => {
      const result = lockReward(entry, !entry.locked);
      if (result === 'ok') window.dispatchEvent(new CustomEvent('poke:collection'));
      refresh();
      notice.textContent = {
        ok: entry.locked ? '已保护，输牌不会失去此卡' : '已解除保护',
        full: '锁定位已满，可在卡包中解锁其他卡牌',
        stale: '卡牌状态有变化，请确认后重试',
        storage: '保存失败，请检查本地存储空间',
      }[result] || '此卡暂时无法锁定';
    };
    return { entry, btn, name, slot };
  });

  function refresh() {
    const pack = loadPack(), captures = loadCaptures();
    const quota = (countLocked(pack) + countLocked(captures)) + '/' + lockLimit(loadTrainer().level);
    if (menu) menu.querySelector('small').textContent = quota;
    for (const { entry, btn, name, slot } of controls) {
      const copies = entry.captured || entry.source === 'capture' ? captures : pack;
      const current = copies.find(e => e.uid === entry.uid && Number(e.id) === Number(entry.id));
      entry.locked = !!current?.locked;
      btn.disabled = !current;
      const action = entry.locked ? '解除锁定' : '锁定此卡';
      btn.title = entry.locked ? '点击解除锁定' : '锁定后，输牌不会失去此卡';
      btn.setAttribute('aria-pressed', String(entry.locked));
      btn.setAttribute('aria-label', action + ' · ' + (slot ? '第' + slot + '张 ' : '') + name + ' · 已锁定 ' + quota);
      btn.querySelector('path').setAttribute('d', entry.locked ? 'M7 10V7a5 5 0 0 1 10 0v3' : 'M7 10V6a5 5 0 0 1 10 0');
      btn.querySelector('span').textContent = !current ? '未保存' : entry.locked ? '已锁定' : action;
      btn.querySelector('small').textContent = menu ? '' : quota;
    }
  }
  refresh();
}

export function showCaptureLock(layer, rec) {
  draw(layer, canLockReward(rec) ? [{ entry: rec, name: rec.name }] : [], rec?.albumFirst);
}

// 展开全部可能略过 SR，到汇总页仍能按本包序号逐张锁定，包括同名同稀有度的副本。
export class PackLocks {
  constructor(host) {
    this.host = host;
    this.reset();
  }
  reset() {
    this.rewards = [];
    this.first = 0;
    this.host.querySelector('.reward-lock')?.remove();
  }
  reveal(entry, name, slot) {
    const reward = { entry, name, slot };
    const rare = canLockReward(entry);
    if (rare) this.rewards.push(reward);
    if (entry.albumFirst) this.first++;
    draw(this.host, rare ? [reward] : [], entry.albumFirst);
  }
  summary() {
    draw(this.host, this.rewards, this.first, true);
  }
}
