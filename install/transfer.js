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

  async function readBytes(file, signal, timeout, moved, retry, target) {
    const path = file.url || '/mobile/parts/' + file.hash + '.bin';
    const url = path + '?pk_download=' + file.hash.slice(0, 16) + (retry ? '&retry=' + retry : '');
    return bounded(async (local, renew) => {
      const response = await fetch(url, {cache: 'no-store', credentials: 'same-origin', signal: local});
      if (response.status !== 200) throw new Error('HTTP ' + response.status);
      const limit = file.size * (/^text\/|json$/.test(file.type) ? 2 : 1);
      const bytes = target || new Uint8Array(limit);
      let size = 0;
      const append = value => {
        safe(local);
        if (!value.byteLength) return;
        if (size + value.byteLength > limit) throw new Error('Integrity mismatch: invalid length');
        bytes.set(value, size);
        size += value.byteLength;
        renew();
        moved(value.byteLength);
      };
      renew();
      const reader = response.body?.getReader?.();
      if (!reader) append(new Uint8Array(await response.arrayBuffer()));
      else {
        try {
          for (;;) {
            const {value, done} = await reader.read();
            if (done) break;
            append(value);
          }
        } finally { reader.releaseLock(); }
      }
      return bytes.subarray(0, size);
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
    // A bundle is eligible only if none of its bytes are on this device.
    // Partial installs keep the exact same file and 192 KiB resume keys as v1.
    const lanes = [[], [], []];
    const queue = job => {
      job.lane = job.file.type === 'audio/mpeg' ? 2 : job.parts ? 1 : 0;
      lanes[job.lane].push(job);
    };
    const unassigned = new Map(jobs.map(j => [j.file, j]));
    let groups = 0;
    for (const bundle of pack.bundles || []) {
      const entries = bundle.items.map(i => unassigned.get(pack.files[i]));
      if (entries.some(j => !j || j.saved || (j.file.parts && !j.parts))) continue;
      if (entries.reduce((n, j) => n + j.total, 0) !== bundle.size) continue;
      for (const j of entries) unassigned.delete(j.file);
      queue({bundle, entries, file: entries[0].file, parts: entries[0].parts});
      groups++;
    }
    for (const job of unassigned.values()) queue(job);
    const session = new AbortController();
    const cancel = () => session.abort();
    const alive = session.signal;
    safe(signal);
    signal.addEventListener('abort', cancel, {once: true});
    let fatal, failures = 0, partFailures = 0, received = 0, lastData = Date.now();
    const active = new Set();
    const failed = [];
    let bulkFailures = 0;
    const samples = [{at:lastData, bytes:0}];
    const now = () => {
      const at = Date.now();
      const stalled = Math.floor((at - lastData) / 1000);
      const pending = Array.from(active);
      const current = pending.find(j => j.tries) || pending.find(j => j.step) || pending[0];
      const bytes = info.completedBytes + jobs.reduce((sum, j) => sum + j.loaded, 0);
      const remaining = jobs.reduce((sum, j) =>
        sum + (j.direct ? j.file.size : j.total) * (1 - j.loaded / j.file.size), 0);
      samples.push({at, bytes:received});
      while (samples.length > 2 && at - samples[1].at > 4000) samples.shift();
      const speed = (received - samples[0].bytes) * 1000 / Math.max(300, at - samples[0].at);
      notify({bytes, count: info.count, received, remaining, speed, stalled,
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
        const key = parts && (parts.length > 1 || keys.has(lib.partKey(item))) ? lib.partKey(item) : null;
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
      await saveFile(job, buffers, parts && file.gzip);
    }

    async function saveFile(job, buffers, gzip) {
      const {file} = job;
      job.step = '校验中';
      const response = await localIO(async () => {
        const payload = new Blob(buffers);
        const body = gzip ? payload.stream().pipeThrough(new DecompressionStream('gzip')) : payload;
        return lib.verifiedResponse(new Response(body), file);
      });
      await localIO(() => cache.put(lib.key(file), response));
      job.complete = true;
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

    // On a healthy connection the combined streams can be decoded and stored
    // directly, avoiding hundreds of temporary CacheStorage writes and deletes.
    async function fetchBundle(group) {
      const {bundle, entries} = group;
      let written = 0, index = 0, pos = 0;
      const moved = n => {
        received += n;
        written += n;
        lastData = Date.now();
        while (n > 0 && index < entries.length) {
          const j = entries[index];
          group.file = j.file;
          const length = Math.min(n, j.total - pos);
          pos += length;
          n -= length;
          j.loaded = logical(j, pos);
          if (pos === j.total) { index++; pos = 0; }
        }
      };
      const buffer = new Uint8Array(bundle.size);
      const url = '/mobile/bundles/' + bundle.hash + '.bin';
      try {
        await readBytes({...bundle, url}, alive, Math.min(idleMs, 8500), moved, 0, buffer);
      } catch {
        // The valid prefix can survive a dropped response or a deliberate pause.
      }
      const good = written === bundle.size && await lib.check(buffer, bundle).then(() => true, () => false);
      bulkFailures = good ? 0 : bulkFailures + 1;
      let offset = 0;
      for (const j of entries) {
        if (fatal || offset >= written) break;
        const bytes = buffer.subarray(offset, Math.min(offset + j.total, written));
        offset += j.total;
        // Only a whole verified bundle may bypass per-part checks before inflation.
        if (good) {
          await saveFile(j, [bytes], j.file.gzip);
          continue;
        }
        if (!j.parts) {
          if (await lib.check(bytes, j.file).catch(() => null)) await saveFile(j, [bytes], false);
          continue;
        }
        let start = 0;
        for (const p of j.parts) {
          const slice = bytes.subarray(start, start + p.size);
          start += p.size;
          if (start > bytes.length) break;
          if (await lib.check(slice, p).catch(() => null)) {
            const key = lib.partKey(p);
            await localIO(() => cache.put(key, new Response(slice)));
            keys.add(key);
            j.saved += p.size;
          }
        }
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
          if (job.bundle) {
            if (bulkFailures < 3) await fetchBundle(job);
          } else await fetchJob(job);
        } catch (err) {
          if (alive.aborted) return;
          if (job.parts && !job.direct && !job.bundle) partFailures++;
          if (['QuotaExceededError','StorageTimeout','SecurityError'].includes(err.name)
              || globalThis.navigator?.onLine === false || ++failures >= 10) {
            fatal = err;
            cancel();
            return;
          }
          if (job.bundle) continue;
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
          if (job.bundle && !alive.aborted) {
            for (const j of job.entries) if (!j.complete) {
              j.loaded = logical(j, j.saved);
              queue(j);
            }
          }
          active.delete(job);
        }
      }
    }
    const pulse = setInterval(now, 300);
    try {
      now();
      const pool = [worker(0), worker(1), worker(2)];
      if (groups > 3) pool.push(worker(1));
      await Promise.all(pool);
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
