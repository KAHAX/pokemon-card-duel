(() => {
  'use strict';
  const lib = window.DuelPack;
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const auto = !params.has('manage') && (standalone || params.has('launch'));
  const mb = bytes => (bytes / 1e6).toFixed(1) + ' MB';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const play = () => location.replace('/');
  const show = () => document.documentElement.classList.remove('launching');
  const watchdog = setTimeout(show, 1800);
  let cache, target, current, previousOK = false;
  let running = false, aborted = false;
  const requests = new Set();
  const btn = $('action');
  const phoneBrowser = apple || /Android|Mobile/i.test(navigator.userAgent)
    || (matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) <= 768);
  if (!phoneBrowser) {
    clearTimeout(watchdog);
    show();
    $('mode').textContent = 'MOBILE';
    document.body.classList.add('desktop');
    $('scan').hidden = false;
    $('scan').querySelector('img').src = '/install/phone.png';
    return;
  }
  $('steps').hidden = !apple || !!standalone;
  $('mode').textContent = standalone ? 'APP' : 'MOBILE';

  function setAction(label, click) {
    btn.classList.toggle('pause', click === pause);
    btn.textContent = label;
    btn.onclick = click;
    btn.disabled = !click;
  }

  function progress(count, bytes) {
    const pct = count === target.files.length ? 100 : Math.min(99, Math.floor(bytes / target.total * 100));
    $('percent').textContent = pct + '%';
    $('meter').setAttribute('aria-valuenow', pct);
    $('bar').style.width = pct + '%';
    $('count').textContent = count + ' / ' + target.files.length + ' 个文件';
    $('size').textContent = mb(bytes) + ' / ' + mb(target.total);
  }

  function ready(note) {
    $('title').textContent = '离线资源已就绪';
    $('online').hidden = true;
    $('note').textContent = note || (standalone ? '下次从主屏幕进入游戏时会直接读取本机资源。' : '此浏览器中的资源已可离线使用。');
    progress(target.files.length, target.total);
    setAction('进入游戏', play);
  }

  function offer(info, message) {
    const update = previousOK && target.version !== current?.version;
    const remaining = target.total - info.bytes;
    $('online').hidden = false;
    $('online').textContent = previousOK ? '进入已下载的游戏' : '直接在线玩';
    progress(info.count, info.bytes);
    $('title').textContent = message || (update ? '发现更新' : info.count ? '下载未完成' : '下载到本机');
    const label = update ? '更新资源' : info.count ? '继续下载'
      : apple && !standalone ? '仅存到当前浏览器' : '下载全部资源';
    setAction(remaining ? label + ' · ' + mb(remaining) : '启用离线资源', download);
    $('note').textContent = apple && !standalone && !info.count
      ? '要在主屏幕使用，请先按上方步骤添加。'
      : '建议连接 Wi-Fi 并保持页面打开。中断后可继续。';
  }

  function fail(err) {
    console.warn('[offline]', err);
    $('title').textContent = '暂时无法下载';
    $('note').textContent = err.name === 'QuotaExceededError'
      ? '存储空间不足。请腾出空间后继续。'
      : err.name === 'SecurityError' || err.name === 'NotSupportedError'
        ? '请用系统浏览器打开 HTTPS 链接，并允许网站存储。'
        : '请检查网络和可用空间，已校验的文件会保留。';
    setAction('重新检查', () => location.reload());
  }

  // Only update the route table after every entry in the new release is present.
  async function activate(reg) {
    const active = navigator.serviceWorker.controller || reg.active;
    if (!active) throw new Error('Worker not ready');
    await new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => { channel.port1.close(); reject(new Error('Worker timeout')); }, 8000);
      channel.port1.onmessage = e => {
        clearTimeout(timer);
        channel.port1.close();
        if (e.data === target.version) resolve();
        else reject(new Error('Offline version not active'));
      };
      active.postMessage({ type: 'activate-pack' }, [channel.port2]);
    });
  }

  function pause() {
    aborted = true;
    setAction('正在暂停…', null);
    for (const ctrl of requests) ctrl.abort();
  }

  async function downloadFile(file) {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 30000);
    requests.add(ctrl);
    try {
      const res = await fetch(file.url + '?pk_download=' + file.hash.slice(0, 16), {
        cache: 'no-store', signal: ctrl.signal, credentials: 'same-origin'
      });
      const response = await lib.verifiedResponse(res, file);
      await cache.put(lib.key(file), response);
    } finally {
      clearTimeout(timeout);
      requests.delete(ctrl);
    }
  }

  async function fillCache() {
    const info = await lib.inventory(cache, target);
    const jobs = info.missing;
    let fatal;
    progress(info.count, info.bytes);
    const worker = async () => {
      while (!aborted && !fatal && jobs.length) {
        const file = jobs.shift();
        for (let attempt = 0; attempt < 3 && !aborted; attempt++) {
          try {
            await downloadFile(file);
            info.bytes += file.size;
            progress(++info.count, info.bytes);
            break;
          } catch (err) {
            if (aborted) return;
            if (err.name === 'QuotaExceededError') { fatal = err; break; }
            if (navigator.onLine === false) { fatal = err; break; }
            if (attempt === 2) console.warn('[offline] retry needed', file.url, err);
            else await wait(450 * (attempt + 1));
          }
        }
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    if (fatal) throw fatal;
  }

  async function commit(reg) {
    setAction('正在检查文件…', null);
    const info = await lib.inventory(cache, target);
    if (info.missing.length) {
      offer(info, aborted ? '已暂停' : '部分文件未通过校验');
      return;
    }
    await cache.put(lib.currentKey, new Response(JSON.stringify(target)));
    await activate(reg);
    // Old files are removed after the switch, so a partial update never breaks play.
    const valid = new Set(target.files.map(lib.key));
    for (const file of current?.files || []) {
      const path = lib.key(file);
      if (!valid.has(path)) await cache.delete(path).catch(() => false);
    }
    await cache.delete(lib.stagedKey);
    current = target;
    previousOK = true;
    ready();
  }

  async function download() {
    if (running) return;
    running = true;
    aborted = false;
    $('online').hidden = true;
    $('title').textContent = '正在保存到本机';
    $('note').textContent = '逐个校验文件，请保持页面打开。';
    setAction('暂停下载', pause);
    try {
      navigator.storage?.persist?.().catch(() => {});
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
      let timer;
      try {
        await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Service worker activation timed out')), 15000);
        })]);
      } finally { clearTimeout(timer); }
      await cache.put(lib.stagedKey, new Response(JSON.stringify(target)));
      await fillCache();
      await commit(reg);
    } catch (err) {
      const info = await lib.inventory(cache, target).catch(() => null);
      if (info) offer(info);
      fail(err);
      if (info) setAction('继续下载', download);
      $('online').hidden = false;
    } finally {
      running = false;
    }
  }

  async function latest() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch('/mobile/resources.json', { cache: 'no-store', signal: ctrl.signal });
      if (!res.ok) throw new Error('Manifest HTTP ' + res.status);
      const next = await res.json();
      if (!lib.valid(next)) throw new Error('Invalid manifest');
      return next;
    } finally { clearTimeout(timer); }
  }

  async function init() {
    if (!isSecureContext || !navigator.serviceWorker || !window.caches || !crypto.subtle)
      throw new DOMException('HTTPS and service workers required', 'NotSupportedError');
    cache = await caches.open(lib.name);
    current = await lib.snapshot(cache);
    if (current) {
      const info = await lib.inventory(cache, current);
      previousOK = !info.missing.length && !!navigator.serviceWorker.controller;
      if (previousOK && auto) { clearTimeout(watchdog); return play(); }
    }
    show();
    let network = true;
    target = await latest().catch(async () => {
      network = false;
      return (await lib.snapshot(cache, lib.stagedKey)) || current;
    });
    if (!target) throw new Error('Manifest unavailable');
    if (previousOK && target.version === current.version) {
      ready(network ? '已是最新版本，全部资源均可离线使用。' : '当前未联网，可以使用已下载的资源。');
      return;
    }
    offer(await lib.inventory(cache, target));
  }
  init().catch(err => { show(); fail(err); });
})();
