// The gallery uses 2D art on the sides. Only the focused card needs a GLB.
// Keep the window cyclic and centre-first. A jump never loads intervening cards.
export function windowIndices(index, count, radius) {
  const out = new Set([index]);
  for (let step = 1; step <= radius; step++) {
    out.add((index + step) % count);
    out.add((index - step + count) % count);
  }
  return [...out];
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
    this.reset();
  }

  reset() {
    this.retry.onclick = () => this.reset();
    this.request = null;
    this.bar.hidden = true;
    clearTimeout(this.warm);
    this.app.assets?.reserved.clear();
  }

  plan(index, radius, model) {
    const { cards, assets } = this.app;
    const indices = windowIndices(index, cards.length, radius);
    const card = cards[index];
    const task = { index, radius, model, card, indices };
    this.request = task;
    clearTimeout(this.warm);
    assets.prioritize(cards, index, radius);
    assets.reserved = new Set(indices.map(i => cards[i].id));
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
    // Loading the images can overlap. SDF generation remains serialized.
    const jobs = task.indices.map((i, k) => retryAsset(
      () => assets.ensureArt(cards[i], k / 2), current, phone ? 0 : 1
    ).then(() => advance(1)));
    if (task.model) jobs.push(retryAsset(
      () => model3d.prepare(task.card), current, phone ? 0 : 1
    ).then(() => advance(2)));
    await Promise.all(jobs);
    if (current() && !this.ready(task)) throw new Error('卡牌纹理或模型尚未就绪');
  }

  // Run on changes only. The frame loop continues to receive wheel and touch
  // input while waiting, but cannot advance onto an unprepared card.
  allow(index, radius, model) {
    let task = this.request;
    if (task?.index === index && task.radius === radius && task.model === model) {
      if (task.waiting || task.failed) return false;
      if (this.ready(task)) return true;
    }
    task = this.plan(index, radius, model);
    if (this.ready(task)) {
      this.bar.hidden = true;
      return true;
    }
    task.waiting = true;
    this.label.textContent = '加载' + task.card.name + '…';
    this.meter.removeAttribute('value');
    const show = () => {
      if (this.request === task && task.waiting) this.bar.hidden = false;
    };
    setTimeout(show, 90);
    // Coalesce a burst of wheel events before decoding another model.
    delay(45).then(async () => {
      if (this.request !== task) return;
      await this.prepare(task, fraction => { this.meter.value = Math.floor(fraction * 96); });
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

  prefetch() {
    const task = this.request;
    if (!task || task.warmed) return;
    task.warmed = true;
    const app = this.app;
    this.warm = setTimeout(() => {
      if (this.request !== task || !app.active || app.binderOpen || document.hidden) return;
      const { cards, assets, model3d } = app;
      const n = cards.length;
      for (const dir of [1, -1]) {
        const next = cards[(task.index + n + dir * (task.radius + 1)) % n];
        assets.ensureArt(next, 9).catch(() => {});
      }
      if (app.mode3d && (!app.phone || task.model || navigator.serviceWorker?.controller || globalThis.__PK_NATIVE)) {
        model3d.preload(cards, task.index, task.model ? 1 : 0);
      }
    }, task.model ? 180 : 360);
  }
}
