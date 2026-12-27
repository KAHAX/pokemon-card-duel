(() => {
  'use strict';

  const platforms = document.querySelector('.platforms');
  const device = document.documentElement.dataset.device;
  if (device) {
    const first = document.getElementById(device);
    if (first?.parentElement === platforms) platforms.prepend(first);
  }

  // The large-screen hand follows the pointer only inside the hero.
  // Never start a render loop, request a model or capture a swipe.
  const hero = document.querySelector('.hero');
  const fan = hero.querySelector('.fan');
  const motion = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  const cards = Array.from(fan.children);
  let pending;
  function reset() {
    cancelAnimationFrame(pending);
    fan.removeAttribute('style');
    for (const card of cards) card.style.removeProperty('--shine');
  }
  hero.addEventListener('pointermove', event => {
    if (!motion.matches || event.pointerType === 'touch') return;
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {
      const rect = hero.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const u = Math.max(-1, Math.min(1, (x / rect.width - .72) * 3));
      const v = (event.clientY - rect.top) / rect.height - .5;
      fan.style.setProperty('--yaw', (u * 8).toFixed(1) + 'deg');
      fan.style.setProperty('--pitch', (-v * 15).toFixed(1) + 'deg');
      cards.forEach((card, index) => {
        const shine = [68, 28, 52][index] + 33 * u + 15 * v;
        card.style.setProperty('--shine', Math.round(shine) + '%');
      });
    });
  }, {passive: true});
  hero.addEventListener('pointerleave', reset);
  motion.addEventListener?.('change', reset);

  const modal = document.getElementById('qr-panel');
  if (typeof modal.showModal !== 'function') return;
  const entries = {
    share: {
      title: '分享游戏与源码',
      alt: '游戏与源码入口二维码',
      hint: '扫码打开本页，也可以复制链接发给朋友。',
      image: './share-qr.png',
      url: document.querySelector('link[rel="canonical"]').href,
    },
    android: {
      title: '扫码下载安卓 APK',
      alt: '安卓安装包下载二维码',
      hint: '在安卓浏览器中打开。安装包约 69.9 MB，首次启动即可离线玩。请直接覆盖安装以保留进度。APK 与浏览器分别存档。',
      image: './android-qr.png',
      url: document.querySelector('#android .primary').href,
    },
    iphone: {
      title: '用 iPhone 相机扫码',
      alt: 'iPhone 安装页面二维码',
      hint: '在 Safari 点「共享」→「添加到主屏幕」。从新图标进入，点「下载全部资源」，等到「离线资源已就绪」。',
      image: '/install/phone.png',
      url: new URL(document.querySelector('#iphone .primary').getAttribute('href'), document.querySelector('link[rel="canonical"]').href).href,
    },
  };
  const qr = document.getElementById('qr-image');
  const link = document.getElementById('qr-link');
  const status = document.getElementById('result');

  for (const button of document.querySelectorAll('[data-qr]')) {
    const id = button.dataset.qr;
    const item = entries[id];
    button.addEventListener('click', () => {
      modal.dataset.variant = id;
      document.getElementById('qr-title').textContent = item.title;
      document.getElementById('qr-hint').textContent = item.hint;
      qr.hidden = false;
      qr.alt = item.alt;
      qr.src = item.image;
      link.href = link.textContent = item.url;
      status.textContent = '';
      modal.showModal();
    });
    button.hidden = false;
  }
  qr.addEventListener('error', () => {
    qr.hidden = true;
    status.textContent = '二维码暂时无法加载，请使用链接。';
  });
  modal.addEventListener('click', event => {
    if (event.target !== modal) return;
    const b = modal.getBoundingClientRect();
    if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) modal.close();
  });
  document.getElementById('copy-link').addEventListener('click', async () => {
    const url = link.href;
    try {
      await navigator.clipboard.writeText(url);
      if (link.href === url) status.textContent = '链接已复制';
    } catch {
      if (!modal.open || link.href !== url) return;
      const range = document.createRange();
      range.selectNodeContents(link);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = '已选中链接，请手动复制';
    }
  });
})();
