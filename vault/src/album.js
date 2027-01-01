import { syncAlbum, albumProgress, markAlbumSeen } from '../../src/lib/album.js?v=50';

const book = `<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
  <path d="M3 7q7-2 15 2 8-4 15-2v22q-7-2-15 1-8-3-15-1z M18 9v21"/>
  <path d="m10.5 11 1.4 4.3L16 17l-4.1 1.5-1.4 4.5-1.4-4.5L5 17l4.1-1.7Z" fill="#ffcf64" stroke="none"/>
  <path d="m22 14 7-1m-7 5 7-1m-7 5 4-1"/>
</svg>`;

// 照片使用轻量透明立绘，不生成 3D 卡牌或依赖玩家持有的副本。
async function loadArt(img, card) {
  const small = '/mobile/art/' + String(card.id).padStart(4, '0') + '.webp';
  for (const url of new Set([small, card.image])) {
    if (!url) continue;
    img.src = url;
    try {
      await img.decode();
      if (img.naturalWidth) return;
    } catch { /* 旧版离线包缺少 WebP 时回退到原图 */ }
  }
  throw new Error('图册立绘加载失败 #' + card.id);
}

export class Album {
  constructor(app) {
    this.app = app;
    this.isOpen = false;
    this.epoch = 0;
    const entry = document.createElement('button');
    entry.id = 'btnAlbum';
    entry.type = 'button';
    entry.className = 'binder-btn album-btn';
    entry.setAttribute('aria-label', '打开收藏图册');
    entry.innerHTML = '<span class="binder-btn-icon">' + book + '</span><span class="binder-btn-text">图册</span>';
    app.$('btnDex').before(entry);
    entry.addEventListener('click', () => {
      if (!app.opening) app.open({ album: true });
    });

    const panel = this.panel = document.createElement('section');
    panel.id = 'album';
    panel.className = 'album';
    panel.hidden = true;
    panel.setAttribute('aria-label', '收藏图册');
    panel.innerHTML = `
      <div class="album-inner">
        <header class="album-heading">
          <div class="album-title">${book}<div><small>COLLECTION ALBUM</small><h1>收藏图册</h1></div></div>
          <div class="album-progress">
            <div class="album-stat"><span>点亮进度</span><b></b><span class="album-percent"></span></div>
            <div class="album-meter"><i></i></div>
          </div>
          <nav><button type="button" data-go="vault">卡牌藏馆</button><button type="button" data-go="back"></button></nav>
        </header>
        <div class="album-tools">
          <div class="album-filters" role="group" aria-label="筛选收藏">
            <button type="button" data-filter="all">全部</button>
            <button type="button" data-filter="lit">已点亮</button>
            <button type="button" data-filter="missing">未点亮</button>
          </div>
          <p>首次获得即点亮，失去卡牌后仍永久保留</p>
        </div>
        <div class="album-scroll" tabindex="0" aria-label="图册列表">
          <div class="album-grid"></div>
          <p role="status" class="album-empty" hidden></p>
        </div>
      </div>`;
    (app.root === document ? document.body : app.root).append(panel);
    this.grid = panel.querySelector('.album-grid');
    this.scroll = panel.querySelector('.album-scroll');
    this.empty = panel.querySelector('.album-empty');
    panel.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
    panel.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn || !this.isOpen || app.opening) return;
      if (btn.dataset.filter) this.filter(btn.dataset.filter);
      if (btn.dataset.go === 'back') app.onNavigate('game');
      if (btn.dataset.go === 'vault') app.open({ gallery: true });
      if (btn.dataset.card) app.open({ id: Number(btn.dataset.card) });
    });
  }

  filter(mode) {
    const { panel, grid, scroll, empty } = this;
    for (const f of panel.querySelectorAll('[data-filter]')) {
      f.setAttribute('aria-pressed', String(f.dataset.filter === mode));
    }
    let count = 0;
    for (const tile of grid.children) {
      const lit = tile.classList.contains('is-lit');
      tile.hidden = mode === 'lit' ? !lit : mode === 'missing' && lit;
      if (!tile.hidden) count++;
    }
    empty.hidden = count > 0;
    empty.textContent = mode === 'missing' ? '全部点亮，收藏圆满！' : '收服宝可梦或打开卡包，点亮你的第一格。';
    scroll.scrollTop = 0;
  }

  async open(progress) {
    const run = ++this.epoch;
    const { panel, app } = this;
    const album = syncAlbum();
    const cards = [...app.cards].sort((a, b) =>
      Number(album.fresh.has(+b.id)) - Number(album.fresh.has(+a.id)) || a.id - b.id);
    const { count, total } = albumProgress(cards, album);
    const pct = total ? count / total * 100 : 0;
    panel.querySelector('.album-stat b').textContent = count + ' / ' + total;
    panel.querySelector('.album-percent').textContent = Math.round(pct) + '%';
    panel.querySelector('.album-meter i').style.width = pct + '%';
    panel.querySelector('[data-go="back"]').textContent = app.returnLabel || '返回牌局';
    const fragment = document.createDocumentFragment();
    let loaded = 0;
    await Promise.all(cards.map(async card => {
      const lit = album.lit.has(+card.id);
      const fresh = album.fresh.has(+card.id);
      const tile = document.createElement(lit ? 'button' : 'div');
      tile.className = 'album-tile' + (lit ? ' is-lit' : '') + (fresh ? ' is-new' : '');
      if (lit) {
        tile.type = 'button';
        tile.dataset.card = card.id;
        tile.title = '预览' + card.name + '卡牌工艺';
        tile.style.setProperty('--hue', card.color);
      }
      tile.innerHTML = `<small></small><i aria-hidden="true">${fresh ? 'NEW' : lit ? '✦' : ''}</i>
        <img alt="" draggable="false" decoding="async"><b></b>`;
      tile.querySelector('small').textContent = '#' + card.setNo;
      tile.querySelector('b').textContent = lit ? card.name : '未点亮';
      fragment.append(tile);
      await loadArt(tile.querySelector('img'), card);
      if (run === this.epoch) progress?.(++loaded / cards.length);
    }));
    if (run !== this.epoch) return;
    this.grid.replaceChildren(fragment);
    this.isOpen = true;
    panel.hidden = false;
    this.filter('all');
  }

  reveal() {
    if (!this.isOpen) return;
    this.panel.classList.add('album-live');
    // 未滚到的首次点亮项仍保留 NEW，下次打开会排在最前面。
    const fresh = [...this.grid.querySelectorAll('.is-new')];
    if (!fresh.length) return;
    if (!globalThis.IntersectionObserver) {
      markAlbumSeen(fresh.map(el => el.dataset.card));
      return;
    }
    this.observer?.disconnect();
    const run = this.epoch;
    this.observer = new IntersectionObserver(entries => {
      if (!this.isOpen || run !== this.epoch) return;
      const ids = [];
      for (const { intersectionRatio, target } of entries) {
        if (intersectionRatio < .35) continue;
        target.classList.add('album-light');
        ids.push(target.dataset.card);
        this.observer.unobserve(target);
      }
      if (ids.length) markAlbumSeen(ids);
    }, { root: this.scroll, threshold: .35 });
    for (const tile of fresh) this.observer.observe(tile);
  }

  close() {
    this.epoch++;
    this.isOpen = false;
    this.observer?.disconnect();
    this.panel.hidden = true;
    this.panel.classList.remove('album-live');
    this.grid.replaceChildren();
  }
}
