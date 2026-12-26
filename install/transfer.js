// The byte count shown in the UI is installed size, including verified partial files.
(() => {
  'use strict';
  const lib = globalThis.DuelPack;
  const stop = () => new DOMException('Stopped', 'AbortError');
  const safe = signal => { if (signal.aborted) throw stop(); };
  const sizeOf = parts => parts.reduce((n, p) => n + p.size, 0);

  // Bound even fetch implementations that don't reject a stalled body on abort.
  // Reset on each chunk, so a slow but moving connection has no total time limit.
  async function bounded(task, ms = 15000, signal, name = 'TimeoutError') {
    if (signal) safe(signal);
    const controller = new AbortController();
    let timer, cancel, renew;
    const interruption = new Promise((_, reject) => {
      cancel = () => { reject(stop()); controller.abort(); };
      signal?.addEventListener('abort', cancel, {once: true});
      renew = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          reject(new DOMException('Timed out', name));
          controller.abort();
        }, ms);
      };
      renew();
    });
    try {
      return await Promise.race([interruption, task(controller.signal, renew)]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      controller.abort();
    }
  }

  async function readBytes(file, signal, timeout, moved, retry) {
    const path = file.url || '/mobile/parts/' + file.hash + '.bin';
    const url = path + '?pk_download=' + file.hash.slice(0, 16) + (retry ? '&retry=' + retry : '');
    return bounded(async (local, renew) => {
      const response = await fetch(url, {cache: 'no-store', credentials: 'same-origin', signal: local});
      if (response.status !== 200) throw new Error('HTTP ' + response.status);
      renew();
      const reader = response.body?.getReader?.();
      if (!reader) {
        const data = await response.arrayBuffer();
        if (!local.aborted) moved(data.byteLength);
        return data;
      }
      const chunks = [];
      let total = 0;
      const limit = file.size * (/^text\/|json$/.test(file.type) ? 2 : 1);
      try {
        for (;;) {
          const {value, done} = await reader.read();
          safe(local);
          if (done) break;
          if (!value.byteLength) continue;
          total += value.byteLength;
          if (total > limit) throw new Error('Integrity mismatch: invalid length');
          renew();
          moved(value.byteLength);
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      return new Blob(chunks).arrayBuffer();
    }, timeout, signal);
  }

  const usingParts = file => file.parts && (!file.gzip || typeof DecompressionStream === 'function');
  const logical = (job, bytes) => Math.min(job.file.size - 1, Math.floor(job.file.size * bytes / job.total));
  const localIO = (op, signal) => bounded(op, 15000, signal, 'StorageTimeout');

  async function plan(cache, pack) {
    const keys = await lib.paths(cache);
    const info = await lib.inventory(cache, pack, keys);
    let remaining = 0;
    const jobs = info.missing.map(file => {
      const parts = usingParts(file) ? file.parts : null;
      const total = parts ? sizeOf(parts) : file.size;
      const saved = parts ? sizeOf(parts.filter(p => keys.has(lib.partKey(p)))) : 0;
      remaining += total - saved;
      const job = {file, parts, total, saved, tries: 0, direct: false, loaded: 0};
      job.loaded = logical(job, saved);
      return job;
    });
    const bytes = info.bytes + jobs.reduce((sum, j) => sum + j.loaded, 0);
    return {...info, bytes, completedBytes: info.bytes, remaining, jobs, keys};
  }

  function label(file) {
    if (file.type === 'audio/mpeg') return '音乐 ' + file.url.split('/').pop().slice(0, -4);
    if (file.url.endsWith('.glb')) return '3D 模型 ' + file.url.slice(-8, -4);
    if (file.type.startsWith('font')) return '字体';
    if (file.type.startsWith('image')) return '图片';
    return '游戏文件';
  }

  async function run(cache, pack, {signal, notify = () => {}, idleMs = 12000}) {
    const info = await localIO(() => plan(cache, pack), signal);
    const {jobs, keys} = info;
    const lanes = [[], [], []];
    for (const job of jobs) {
      job.lane = job.file.type === 'audio/mpeg' ? 2 : job.parts ? 1 : 0;
      lanes[job.lane].push(job);
    }
    const session = new AbortController();
    const cancel = () => session.abort();
    const alive = session.signal;
    safe(signal);
    signal.addEventListener('abort', cancel, {once: true});
    let fatal, failures = 0, partFailures = 0, received = 0, lastData = Date.now();
    const active = new Set();
    const failed = [];
    const now = () => {
      const stalled = Math.floor((Date.now() - lastData) / 1000);
      const pending = Array.from(active);
      const current = pending.find(j => j.tries) || pending.find(j => j.step) || pending[0];
      const bytes = info.completedBytes + jobs.reduce((sum, j) => sum + j.loaded, 0);
      notify({bytes, count: info.count, received, stalled, pending: pending.length,
        name: current ? label(current.file) : '', retry: current?.tries || 0, step: current?.step || ''});
    };

    async function fetchJob(job) {
      const file = job.file;
      // If the server rejects the part route, try the original asset
      // before giving up on the connection.
      if (partFailures >= 4 && !job.saved) job.direct = true;
      const parts = !job.direct && job.parts;
      const list = parts || [file];
      let done = 0;
      const buffers = [];
      for (let i = 0; i < list.length; i++) {
        safe(alive);
        const item = list[i];
        const key = parts && parts.length > 1 ? lib.partKey(item) : null;
        job.step = parts ? (i + 1) + '/' + parts.length + ' 段' : '';
        let data;
        if (key && keys.has(key)) {
          const cached = await localIO(() => cache.match(key), alive);
          if (cached) {
            const bytes = await localIO(() => cached.arrayBuffer(), alive);
            data = await lib.check(bytes, item).catch(() => null);
          }
          if (!data) {
            keys.delete(key);
            job.saved = Math.max(0, job.saved - item.size);
            await localIO(() => cache.delete(key), alive);
          }
        }
        if (!data) {
          const update = n => {
            received += n;
            lastData = Date.now();
            done += n;
            const loaded = parts ? logical(job, done) : Math.min(file.size - 1, done);
            job.loaded = Math.max(job.loaded, loaded);
          };
          data = await readBytes(item, alive, idleMs, update, job.tries);
          safe(alive);
          if (parts) {
            await lib.check(data, item);
            partFailures = 0;
          }
          if (key) {
            await localIO(() => cache.put(key, new Response(data)), alive);
            keys.add(key);
            job.saved += item.size;
            job.tries = 0;
            failures = 0;
          }
        } else done += data.byteLength;
        buffers.push(data);
      }
      job.step = '校验中';
      const response = await localIO(async () => {
        const payload = new Blob(buffers);
        const body = parts && file.gzip ? payload.stream().pipeThrough(new DecompressionStream('gzip')) : payload;
        return lib.verifiedResponse(new Response(body), file);
      }, alive);
      safe(alive);
      await localIO(() => cache.put(lib.key(file), response), alive);
      job.loaded = file.size;
      info.count++;
      failures = 0;
      lastData = Date.now();
      if (job.parts) {
        const saved = job.parts.map(lib.partKey).filter(k => keys.delete(k));
        // An interrupted cleanup is harmless. The complete file takes precedence.
        await Promise.all(saved.map(k => localIO(() => cache.delete(k), alive).catch(() => {})));
      }
    }

    // Keep a lane free for small files, and only one music track in flight.
    // Failed transfers go to the back instead of holding all slots for retries.
    async function worker(lane) {
      while (!alive.aborted) {
        const job = lanes[lane].shift() || lanes[0].shift() || lanes[1].shift();
        if (!job) return;
        active.add(job);
        try {
          await fetchJob(job);
        } catch (err) {
          if (alive.aborted) return;
          if (job.parts && !job.direct) partFailures++;
          if (['QuotaExceededError','StorageTimeout','SecurityError'].includes(err.name)
              || globalThis.navigator?.onLine === false || ++failures >= 10) {
            fatal = err;
            cancel();
            return;
          }
          job.loaded = logical(job, job.saved);
          if (++job.tries <= 2) {
            if (job.tries === 2 || partFailures >= 4 || /^HTTP (403|404|410)/.test(err.message)) job.direct = true;
            lanes[job.lane].push(job);
            if (lanes[job.lane].length === 1) {
              await new Promise(resolve => setTimeout(resolve, 300 * job.tries));
            }
          } else {
            failed.push({file: job.file, error: err});
          }
        } finally {
          active.delete(job);
        }
      }
    }
    const pulse = setInterval(now, 300);
    try {
      now();
      await Promise.all([worker(0), worker(1), worker(2)]);
      if (fatal) throw fatal;
      return failed;
    } finally {
      cancel();
      clearInterval(pulse);
      signal.removeEventListener('abort', cancel);
    }
  }

  globalThis.DuelTransfer = {bounded, plan, run, label};
})();
