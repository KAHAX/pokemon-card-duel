// Small local PCM bank. Parsing runs while the initial page is loading; no decoding,
// network, or procedural synthesis in the gesture / animation loop.
const cache = new Map();
let bank;
fetch('/native/effects.bin').then(r => {
  if (!r.ok) throw Error('Audio bank ' + r.status);
  return r.arrayBuffer();
}).then(buf => {
  const n = new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  bank = {...meta, pcm: new Int16Array(buf, 4 + n + n % 2)};
}).catch(e => console.warn('Offline SFX', e));

export function soundBuffer(ctx, name) {
  if (cache.has(name)) return cache.get(name);
  const entry = bank?.index[name];
  if (!entry) return null;  // Never play an old gesture after the scene has changed.
  const [start, n, scale] = entry;
  const b = ctx.createBuffer(1, n, bank.rate);
  const dst = b.getChannelData(0);
  for (let i=0; i<n; i++) dst[i] = bank.pcm[start+i] * scale;
  cache.set(name, b);
  return b;
}
