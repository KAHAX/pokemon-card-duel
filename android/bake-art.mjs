// Generate the exact colour, distance and ink layers used by the web shader.
// These are shader inputs, not flattened images: all foil, parallax, rarity
// controls and animated GLB rendering stay live on the phone.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {mkdirSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

globalThis.__PK_NATIVE = globalThis.__PK_MOBILE_LANDSCAPE = true;
globalThis.document = {createElement(tag) {
  if (tag !== 'canvas') throw Error('Unexpected DOM use: ' + tag);
  return createCanvas(1, 1);
}};
const {buildCharArt, ART_SIZE} = await import('../src/lib/art.js');
// Subpixel precision for distance, 8-bit ink. Preserve half-float GPU input and
// avoid decompressing or converting images in JavaScript while swiping.
const {DataUtils} = await import('../vendor/three/build/three.module.js');
const dist = new Uint16Array(65536), ink = new Uint16Array(65536);
for (let i=0; i<65536; i++) {
  const v = DataUtils.fromHalfFloat(i);
  if (!Number.isFinite(v) || Math.abs(v)>60) continue;
  dist[i] = DataUtils.toHalfFloat(Math.round(v*8)/8);
  if (v>=0 && v<=1) ink[i] = DataUtils.toHalfFloat(Math.round(v*255)/255);
}
const dir = fileURLToPath(new URL('../assets/official/', import.meta.url));
const out = resolve(process.argv[2]);
mkdirSync(out, {recursive:true});
const names = readdirSync(dir).filter(f => /^\d{4}\.png$/.test(f)).sort();
if (names.length !== 51 || ART_SIZE !== 640) throw Error('Unexpected character set / texture size');
for (const name of names) {
  const {colorData, sdfData, fit, size} = buildCharArt(await loadImage(join(dir,name)));
  if (!(fit.w > 1 && fit.h > 1) || size !== ART_SIZE) throw Error('Bad layer: ' + name);
  for (let i=0;i<sdfData.length;i+=2) {
    sdfData[i] = dist[sdfData[i]];
    sdfData[i+1] = ink[sdfData[i+1]];
  }
  const meta = Buffer.alloc(24);
  meta.write('ART1');
  meta.writeUInt32LE(size,4);
  [fit.x,fit.y,fit.w,fit.h].forEach((v,i) => meta.writeFloatLE(v,8+i*4));
  const file = Buffer.concat([meta, Buffer.from(colorData.buffer), Buffer.from(sdfData.buffer)]);
  writeFileSync(join(out, name.replace('.png','.bin')),file);
}
