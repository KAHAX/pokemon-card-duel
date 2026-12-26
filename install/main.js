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
  const transfer = window.DuelTransfer;
  const play = () => location.replace('/');
  const show = () => document.documentElement.classList.remove('launching');
  const watchdog = setTimeout(show, 1800);
  let cache, target, current, previousOK = false;
  let running = false, session, resumeOnline = false;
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
    const pct = count === target.files.length ? 100 : Math.min(99.9, Math.floor(bytes / target.total * 1000) / 10);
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
    const remaining = info.remaining ?? (target.total - info.bytes);
    $('online').hidden = false;
    $('online').textContent = previousOK ? '进入已下载的游戏' : '直接在线玩';
    progress(info.count, info.bytes);
    $('title').textContent = message || (update ? '发现更新' : info.count ? '下载未完成' : '下载到本机');
    const label = update ? '更新资源' : info.count ? '继续下载'
      : apple && !standalone ? '仅存到当前浏览器' : '下载全部资源';
    const done = info.count === target.files.length;
    setAction(done ? '启用离线资源' : remaining ? label + ' · 约 ' + mb(remaining) : '继续校验', download);
    $('note').textContent = apple && !standalone && !info.count
      ? '要在主屏幕使用，请先按上方步骤添加。'
      : '上方为解压后大小。下载期间请保持页面打开。';
  }

  function fail(err) {
    console.warn('[offline]', err);
    $('title').textContent = '暂时无法下载';
    if (err.name === 'QuotaExceededError') $('note').textContent = '存储空间不足。请腾出空间后继续。';
    else if (err.name === 'StorageTimeout') $('note').textContent = '本机保存超时。请检查可用空间，关闭其他下载页再试。';
    else if (err.name === 'SecurityError' || err.name === 'NotSupportedError')
      $('note').textContent = '请用系统浏览器打开 HTTPS 链接，并允许网站存储。';
    else if (!navigator.onLine) $('note').textContent = '网络已断开。联网后可继续下载。';
    else $('note').textContent = '连接不稳定，请换个网络重试。已保存的资源会保留。';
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
    resumeOnline = false;
    setAction('正在暂停…', null);
    session?.abort();
  }

  function update({count, bytes, remaining, speed, stalled, name, retry, step}) {
    progress(count, bytes);
    $('title').textContent = retry ? '正在重试' : '正在下载并校验';
    const rate = speed > 1e6 ? mb(speed) + '/s' : Math.max(1, Math.round(speed / 1000)) + ' KB/s';
    const status = stalled >= 3 ? '等待响应 ' + stalled + ' 秒，超时自动重试'
      : !speed ? '正在连接…'
      : [rate, '剩余约 ' + mb(remaining), name].filter(Boolean).join(' · ');
    if ($('note').textContent !== status) $('note').textContent = status;
  }

  const storage = op => transfer.bounded(op, 15000, null, 'StorageTimeout');
  const inspect = () => storage(() => transfer.plan(cache, target));

  async function commit(reg, failed) {
    setAction('正在检查文件…', null);
    const info = await inspect();
    if (info.missing.length) {
      offer(info, session.signal.aborted ? '已暂停' : '还有 ' + info.missing.length + ' 个文件待补齐');
      if (!session.signal.aborted && failed.length) {
        const {file, error} = failed[0];
        const why = error.name === 'TimeoutError' ? '连接超时' :
          error.message.startsWith('Integrity') ? '校验失败' : '下载失败';
        $('note').textContent = transfer.label(file) + ' ' + why + '，继续时只补缺少的资源。';
      }
      return;
    }
    await storage(() => cache.put(lib.currentKey, new Response(JSON.stringify(target))));
    await activate(reg);
    // Old files are removed after the switch, so a partial update never breaks play.
    const valid = new Set(target.files.map(lib.key));
    const old = (current?.files || []).map(lib.key).filter(path => !valid.has(path));
    const extras = [...info.keys].filter(path => path.startsWith('/__pk_parts/'));
    await storage(() => Promise.all([...old, ...extras, lib.stagedKey].map(path => cache.delete(path))))
      .catch(() => {}); // Cleanup cannot invalidate an already activated pack.
    current = target;
    previousOK = true;
    ready();
  }

  async function download() {
    if (running) return;
    running = true;
    resumeOnline = false;
    session = new AbortController();
    $('online').hidden = true;
    $('title').textContent = '正在保存到本机';
    $('note').textContent = '逐个校验文件，请保持页面打开。';
    setAction('暂停下载', pause);
    try {
      navigator.storage?.persist?.().catch(() => {});
      const {signal} = session;
      const reg = await transfer.bounded(async () => {
        await navigator.serviceWorker.register('/sw.js', {scope: '/', updateViaCache: 'none'});
        return navigator.serviceWorker.ready;
      }, 18000, signal);
      await storage(() => cache.put(lib.stagedKey, new Response(JSON.stringify(target))));
      const failed = await transfer.run(cache, target, {signal, notify: update});
      await commit(reg, failed);
    } catch (err) {
      const info = await inspect().catch(() => null);
      if (info) offer(info, session.signal.aborted ? '已暂停' : undefined);
      if (info && session.signal.aborted) return;
      fail(err);
      if (info) {
        setAction('继续下载', download);
        if (!navigator.onLine) {
          resumeOnline = true;
          $('note').textContent = '网络已断开，保持页面打开，联网后将自动继续。';
        }
      }
      $('online').hidden = false;
    } finally {
      running = false;
    }
  }
  window.addEventListener('online', () => { if (resumeOnline && !running) download(); });

  async function latest() {
    return transfer.bounded(async signal => {
      const res = await fetch('/mobile/resources.json', { cache: 'no-store', signal });
      if (!res.ok) throw new Error('Manifest HTTP ' + res.status);
      const next = await res.json();
      if (!lib.valid(next)) throw new Error('Invalid manifest');
      return next;
    }, 12000);
  }

  async function init() {
    if (!isSecureContext || !navigator.serviceWorker || !window.caches || !crypto.subtle)
      throw new DOMException('HTTPS and service workers required', 'NotSupportedError');
    cache = await storage(() => caches.open(lib.name));
    current = await storage(() => lib.snapshot(cache));
    if (current) {
      const info = await storage(() => lib.inventory(cache, current));
      previousOK = !info.missing.length && !!navigator.serviceWorker.controller;
      if (previousOK && auto) { clearTimeout(watchdog); return play(); }
    }
    show();
    let network = true;
    target = await latest().catch(async () => {
      network = false;
      return (await storage(() => lib.snapshot(cache, lib.stagedKey))) || current;
    });
    if (!target) throw new Error('Manifest unavailable');
    if (previousOK && target.version === current.version) {
      ready(network ? '已是最新版本，全部资源均可离线使用。' : '当前未联网，可以使用已下载的资源。');
      return;
    }
    offer(await inspect());
  }
  init().catch(err => { show(); fail(err); });
})();
