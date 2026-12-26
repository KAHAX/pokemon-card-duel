// Shared between the installer and the service worker. Cache only verified files.
(() => {
  const name = 'pk-duel-assets-v1';
  const currentKey = '/__pk_assets/current';
  const stagedKey = '/__pk_assets/staged';
  const key = file => '/__pk_assets/' + file.hash + '/' + file.type.split('/')[1];
  const canonical = path => path.replace(/\/index\.html$/, '/').replace(/^\/(dex|vault|install)$/, '/$1/');
  const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, '0')).join('');
  const partKey = part => '/__pk_parts/' + part.hash;
  const validParts = f => {
    if (!('parts' in f)) return !('gzip' in f);
    if (!Array.isArray(f.parts) || !f.parts.length || f.parts.length > 512) return false;
    if (!f.parts.every(p => p && /^[a-f0-9]{64}$/.test(p.hash)
      && Number.isSafeInteger(p.size) && p.size > 0 && p.size <= 192 * 1024)) return false;
    const size = f.parts.reduce((n, part) => n + part.size, 0);
    return f.gzip === true ? size < f.size : !('gzip' in f) && size === f.size;
  };
  const validBundles = pack => {
    if (pack.bundles === undefined) return true; // Installed v1 and partial downloads.
    if (!Array.isArray(pack.bundles)) return false;
    const used = new Set();
    return pack.bundles.every(b => {
      if (!b || !/^[a-f0-9]{64}$/.test(b.hash) || !Array.isArray(b.items) || !b.items.length
          || !Number.isSafeInteger(b.size) || b.size < 1 || b.size > 8 * 1024 * 1024) return false;
      let size = 0;
      for (const i of b.items) {
        if (!Number.isSafeInteger(i) || !pack.files[i] || used.has(i)) return false;
        used.add(i);
        const f = pack.files[i];
        size += f.parts ? f.parts.reduce((sum, p) => sum + p.size, 0) : f.size;
      }
      return size === b.size;
    });
  };
  const valid = p => p?.schema === 1 && typeof p.stamp === 'string' && /^[a-f0-9]{16}$/.test(p.version)
    && Array.isArray(p.files) && p.files.length > 0 && p.files.every(f => f && typeof f.url === 'string' &&
      /^\/(?:[a-zA-Z0-9_./-]+)?$/.test(f.url) && !f.url.startsWith('//') && !f.url.includes('..')
      && Number.isSafeInteger(f.size) && f.size > 0 && /^[0-9a-f]{64}$/.test(f.hash)
      && /^[a-z]+\/[a-z0-9.+-]+$/.test(f.type) && validParts(f))
    && p.files.reduce((n, f) => n + f.size, 0) === p.total && p.files.some(f => f.url === '/') && validBundles(p);
  const snapshot = async (cache, path = currentKey) => {
    const res = await cache.match(path);
    if (!res) return null;
    const data = await res.json().catch(() => null);
    return valid(data) ? data : null;
  };

  const paths = async cache => new Set((await cache.keys()).map(req => new URL(req.url).pathname));
  async function inventory(cache, pack, keys) {
    keys ||= await paths(cache);
    const missing = pack.files.filter(f => !keys.has(key(f)));
    return { missing, count: pack.files.length - missing.length,
      bytes: pack.total - missing.reduce((n, f) => n + f.size, 0) };
  }

  async function check(data, file) {
    if (data.byteLength !== file.size || hex(await crypto.subtle.digest('SHA-256', data)) !== file.hash)
      throw new Error('Integrity mismatch: ' + (file.url || file.hash));
    return data;
  }

  async function verifiedResponse(res, file) {
    if (!res.ok || res.status !== 200) throw new Error('HTTP ' + res.status);
    let data = await res.arrayBuffer();
    // Git uses LF. A Windows dev server can deliver a CRLF checkout instead.
    if (data.byteLength !== file.size && /^text\/|json$/.test(file.type)) {
      data = new TextEncoder().encode(new TextDecoder('utf-8', { ignoreBOM: true }).decode(data).replace(/\r\n/g, '\n'));
    }
    await check(data, file);
    return new Response(data, { headers: {
      'Content-Type': file.type, 'Content-Length': String(file.size), 'Accept-Ranges': 'bytes',
    } });
  }

  async function ranged(res, range) {
    if (!range) return res;
    const m = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
    const len = Number(res.headers.get('Content-Length'));
    if (!m || !len || (!m[1] && !m[2])) return res;
    const first = m[1] ? Number(m[1]) : Math.max(0, len - Number(m[2]));
    const last = m[1] && m[2] ? Math.min(len - 1, Number(m[2])) : len - 1;
    if (first > last || first >= len) return new Response(null, {
      status: 416, headers: { 'Content-Range': 'bytes */' + len }
    });
    const headers = new Headers(res.headers);
    headers.set('Content-Range', 'bytes ' + first + '-' + last + '/' + len);
    headers.set('Content-Length', String(last - first + 1));
    headers.set('Accept-Ranges', 'bytes');
    const body = await res.blob();
    return new Response(body.slice(first, last + 1, body.type), { status: 206, headers });
  }

  globalThis.DuelPack = { name, currentKey, stagedKey, key, canonical, valid, snapshot, inventory,
    verifiedResponse, ranged, paths, partKey, check };
})();
