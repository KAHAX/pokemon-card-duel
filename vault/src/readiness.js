// The gallery uses 2D art on the sides. Only the focused card needs a GLB.
// Keep the window cyclic and centre-first. A jump never loads intervening cards.
const wrap = (i, n) => ((i % n) + n) % n;

export function windowIndices(index, count, radius) {
  if (!count) return [];
  const out = new Set([wrap(index, count)]);
  for (let step = 1; step <= radius && out.size < count; step++) {
    out.add(wrap(index + step, count));
    out.add(wrap(index - step, count));
  }
  return [...out];
}

// Reserve a runway outside the visible window, favouring the direction
// of travel. Keep a few behind too, for reversals and wrap-around at 0.
export function runway(index, count, radius, direction, phone) {
  const ring = new Set(windowIndices(index, count, radius));
  const extra = phone ? 4 : 10;
  const ahead = direction ? (phone ? 3 : 7) : extra / 2;
  const step = direction || 1;
  for (let k = 1; k <= ahead && ring.size < count; ++k) {
    ring.add(wrap(index + step * (radius + k), count));
    if (k <= extra - ahead) ring.add(wrap(index - step * (radius + k), count));
  }
  return [...ring];
}

// The last card in the window is fully transparent at the outer edge.
// Use available travel up to that boundary instead of waiting for a new
// offscreen neighbour. Never allow a hole to move into view.
export function reachable(pos, target, extent, has) {
  const dir = Math.sign(target - pos);
  if (!dir) return pos;
  const start = Math.ceil(pos * dir + extent - 1e-6);
  const end = target * dir + extent;
  for (let i = start; i < end; ++i) {
    if (!has(i * dir)) return dir * Math.max(pos * dir, i - extent);
  }
  return target;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function retryAsset(job, current, retries = 1) {
  for (let n = 0; current(); n++) {
    try {
      const value = await job();
      if (value) return value;
      if (!current()) return;
      throw new Error('未取得卡牌资源');
    } catch (err) {
      if (!current()) return;
      if (n >= retries) throw err;
      await delay(260);
    }
  }
}

export class GalleryWindow {
  constructor(app) {
    this.app = app;
    this.bar = app.$('cardWait');
    this.meter = this.bar.querySelector('progress');
    this.label = this.bar.querySelector('span');
    this.retry = this.bar.querySelector('button');
    this.uploaded = new WeakSet();
    this.reset();
  }

  reset() {
    this.retry.onclick = () => this.reset();
    this.request = null;
    this.bar.hidden = true;
    clearTimeout(this.warm);
    clearTimeout(this.idle);
    this.direction = 0;
    this.app.assets?.reserved.clear();
    this.app.assets?.prioritize(this.app.cards, []);
    this.app.model3d?.cancelPreload?.();
  }

  plan(index, radius, model, direction = 0) {
    const { cards, assets } = this.app;
    const indices = windowIndices(index, cards.length, radius);
    const card = cards[index];
    const order = runway(index, cards.length, radius, direction, this.app.phone);
    const task = { index, radius, model, card, indices, order, direction };
    this.request = task;
    this.direction = direction;
    clearTimeout(this.warm);
    clearTimeout(this.idle);
    assets.prioritize(cards, order);
    assets.reserved = new Set(order.map(i => cards[i].id));
    this.app.model3d.requestedId = model ? card.id : null;
    this.retry.hidden = true;
    return task;
  }

  ready(task) {
    const { cards, assets, model3d } = this.app;
    return (!task.model || model3d.cached(task.card.id))
      && task.indices.every(i => assets.art.has(cards[i].id));
  }

  async prepare(task, progress) {
    const { cards, assets, model3d, phone } = this.app;
    const current = () => this.request === task;
    const total = task.indices.length + (task.model ? 2 : 0);
    let done = 0;
    const advance = n => { if (current()) progress((done += n) / total); };
    // Network and processing queues deduplicate pending work across plans.
    const jobs = task.indices.map((i, k) => retryAsset(
      () => assets.ensureArt(cards[i], k / 2), current, phone ? 0 : 1
    ).then(() => advance(1)));
    if (task.model) jobs.push(retryAsset(
      () => model3d.prepare(task.card), current, phone ? 0 : 1
    ).then(() => advance(2)));
    await Promise.all(jobs);
    if (current() && !this.ready(task)) throw new Error('卡牌纹理或模型尚未就绪');
  }

  // A change of target starts work immediately, even while still gliding.
  // The first open still uses prepare() directly and waits for the full window.
  allow(index, radius, model, direction = 0) {
    let task = this.request;
    if (task?.index === index && task.radius === radius && task.model === model) {
      if (task.waiting || task.failed) return false;
      if (this.ready(task)) return true;
    }
    task = this.plan(index, radius, model, direction);
    this.bar.hidden = true;
    if (this.ready(task)) return true;
    task.waiting = true;
    this.label.textContent = '加载' + task.card.name + '…';
    this.meter.removeAttribute('value');
    this.prepare(task, fraction => { this.meter.value = Math.floor(fraction * 96); }).then(() => {
      if (this.request !== task) return;
      task.waiting = false;
      this.bar.hidden = true;
    }).catch(err => {
      if (this.request !== task) return;
      console.warn('[vault] 切换未完成', err);
      task.failed = true;
      task.waiting = false;
      this.label.textContent = '卡牌加载失败';
      this.retry.hidden = this.bar.hidden = false;
    });
    return false;
  }

  // Only signal a real stall. Waiting for a fully invisible edge is not a stall.
  blocked(waiting) {
    const task = this.request;
    if (!task?.waiting) return;
    if (!waiting) {
      task.since = null;
      this.bar.hidden = true;
      return;
    }
    const now = performance.now();
    task.since ??= now;
    if (now - task.since > 180) this.bar.hidden = false;
  }

  prefetch() {
    const task = this.request;
    if (!task || task.warmed || task.failed) return;
    task.warmed = true;
    const { cards, assets, model3d, phone, mode3d } = this.app;
    for (let k = task.indices.length; k < task.order.length; k++) {
      const card = cards[task.order[k]];
      if (!assets.art.has(card.id)) assets.ensureArt(card, k).catch(() => {});
    }
    if (task.model) {
      model3d.preload(cards, task.index, phone ? 1 : 2, task.direction);
    } else if (mode3d && (!phone || navigator.serviceWorker?.controller || globalThis.__PK_NATIVE)) {
      // In 2D only the resting centre is a likely 3D target.
      this.warm = setTimeout(() => {
        if (this.request === task && (this.app.active || this.app.opening) && !this.app.binderOpen && !document.hidden)
          model3d.preload(cards, task.index, 0, task.direction);
      }, 300);
    }
  }

  // Rasterize and upload ahead of the visible edge, one job per frame.
  // Use the gallery WebGL context, not the binder's offscreen renderer.
  warmTexture() {
    const task = this.request;
    if (!task || task.failed || task.uploaded) return;
    const { assets, views, renderer, phone } = this.app;
    const first = Math.max(1, task.indices.length - 2);
    const end = Math.min(task.indices.length + (phone ? 2 : 5), task.order.length);
    let pending = false;
    for (let k = first; k < end; ++k) {
      const view = views[task.order[k]];
      const art = assets.art.get(view.card.id);
      if (!art) { pending = true; continue; }
      const label = assets.getText(view.card.id, view.frameRarity, view.rank, view.shiny);
      if (!label) {
        assets.ensureText(view.card, view.frameRarity, 5, view.rank, view.shiny);
        return;
      }
      for (const tex of [art.color, art.sdf, label.tex, label.mask]) {
        if (!tex || this.uploaded.has(tex)) continue;
        renderer.initTexture(tex);
        this.uploaded.add(tex);
        return;
      }
    }
    task.uploaded = !pending;
    // After a pause on a capable desktop, fill only the bounded CPU cache.
    // A new plan takes priority immediately and stops this walk.
    if (task.uploaded && assets.spareLimit && !phone && this.app.mode === 'gallery') {
      this.idle = setTimeout(() => this.warmRest(task), 750);
    }
  }

  async warmRest(task) {
    const { assets, cards } = this.app;
    const net = navigator.connection;
    if (net?.saveData || (net?.effectiveType && net.effectiveType !== '4g')) return;
    const radius = Math.min(Math.floor(cards.length / 2), Math.floor((assets.limit + assets.spareLimit - 1) / 2));
    for (const i of windowIndices(task.index, cards.length, radius)) {
      if (this.request !== task || !this.app.active || this.app.opening || this.app.binderOpen ||
          this.app.mode !== 'gallery' || document.hidden) return;
      const card = cards[i];
      if (assets.art.has(card.id) || assets.spare.has(card.id)) continue;
      // This is speculative. Failures are retried by prepare() when needed.
      await assets.ensureArt(card, 100).catch(() => {});
    }
  }
}
