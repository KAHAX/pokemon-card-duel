// Run the project's own procedural synth at build time, never on a touch callback.
// Input is the sample() function from the verified site manifest, without browser code.
import {readFileSync} from 'node:fs';
const synth = readFileSync(0, 'utf8');
const names = [...new Set(Array.from(synth.matchAll(/case '([a-zA-Z0-9]+)'/g), m => m[1]))];
const source = `
const samples = new Map();
const ctx = {createBuffer(_, n) {
  const f = new Float32Array(n);
  return {f, copyToChannel(a) { f.set(a); }};
}};
${synth}
export { sample, rate };`;
const {sample, rate} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
if (!names.includes('deal') || !names.includes('skillImpact')) throw Error('Invalid project synth');
const index = {};
let offset = 0;
const chunks = [];
for (const name of names) {
  const f = sample(name).f;
  let peak = 1;
  for (const s of f) peak = Math.max(peak, Math.abs(s));
  if (!Number.isFinite(peak) || f.length === 0) throw Error('Invalid audio ' + name);
  const pcm = Buffer.alloc(f.length * 2);
  for (let i=0; i<f.length; i++) pcm.writeInt16LE(Math.round(f[i] * 32767 / peak), 2*i);
  chunks.push(pcm);
  index[name] = [offset, f.length, peak / 32767];
  offset += f.length;
}
const meta = Buffer.from(JSON.stringify({rate, index}));
const head = Buffer.alloc(4);
head.writeUInt32LE(meta.length);
process.stdout.write(Buffer.concat([head, meta, Buffer.alloc(meta.length % 2), ...chunks]));
