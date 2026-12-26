// Shared between the installer and the service worker. Cache only verified files.
(() => {
  const name = 'pk-duel-assets-v1';
  const currentKey = '/__pk_assets/current';
  const stagedKey = '/__pk_assets/staged';
  const key = file => '/__pk_assets/' + file.hash + '/' + file.type.split('/')[1];
  const canonical = path => path.replace(/\/index\.html$/, '/').replace(/^\/(dex|vault|install)$/, '/$1/');
  const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, '0')).join('');
  const valid = p => p?.schema === 1 && typeof p.stamp === 'string' && /^[a-f0-9]{16}$/.test(p.version)
    && Array.isArray(p.files) && p.files.length > 0 && p.files.every(f =>
      /^\/(?:[a-zA-Z0-9_./-]+)?$/.test(f.url) && !f.url.startsWith('//') && !f.url.includes('..')
      && Number.isSafeInteger(f.size) && f.size > 0 && /^[0-9a-f]{64}$/.test(f.hash)
      && /^[a-z]+\/[a-z0-9.+-]+$/.test(f.type))
    && p.files.reduce((n, f) => n + f.size, 0) === p.total && p.files.some(f => f.url === '/');
  const snapshot = async (cache, path = currentKey) => {
    const res = await cache.match(path);
    if (!res) return null;
    const data = await res.json().catch(() => null);
    return valid(data) ? data : null;
  };

  async function inventory(cache, pack) {
    const keys = new Set((await cache.keys()).map(req => new URL(req.url).pathname));
    const missing = pack.files.filter(f => !keys.has(key(f)));
    return { missing, count: pack.files.length - missing.length,
      bytes: pack.total - missing.reduce((n, f) => n + f.size, 0) };
  }

  async function verifiedResponse(res, file) {
    if (!res.ok || res.status !== 200) throw new Error('HTTP ' + res.status);
    let data = await res.arrayBuffer();
    // Git uses LF. A Windows dev server can deliver a CRLF checkout instead.
    if (data.byteLength !== file.size && /^text\/|json$/.test(file.type)) {
      data = new TextEncoder().encode(new TextDecoder('utf-8', { ignoreBOM: true }).decode(data).replace(/\r\n/g, '\n'));
    }
    if (data.byteLength !== file.size || hex(await crypto.subtle.digest('SHA-256', data)) !== file.hash) {
      throw new Error('Integrity mismatch: ' + file.url);
    }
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
    verifiedResponse, ranged };
})();
