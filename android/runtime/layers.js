// Read directly into Three.js typed arrays. Never flatten the card layers,
// or substitute an illustration for an animated model.
export async function readLayer(id) {
  const key = String(id).padStart(4, '0');
  const r = await fetch('/native/layers/' + key + '.bin');
  if (!r.ok) throw Error('Card layer ' + id + ': ' + r.status);
  const stream = r.body.pipeThrough(new DecompressionStream('deflate'));
  const b = await new Response(stream).arrayBuffer();
  const h = new DataView(b);
  const size = h.getUint32(4, true), n = size * size;
  if (h.getUint32(0) !== 0x41525431 || size !== 640 || b.byteLength !== 24 + 8 * n) {
    throw Error('Invalid card layer ' + id);
  }
  const [x,y,w,hgt] = new Float32Array(b, 8, 4);
  return {fit: {x,y,w,h:hgt}, size, colorData: new Uint8Array(b, 24, n*4),
    sdfData: new Uint16Array(b, 24 + n*4, n*2)};
}
