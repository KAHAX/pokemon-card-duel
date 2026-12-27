import * as THREE from 'three';
import {side,pixels} from './probe.js';

const str = atob(pixels);
const texels = new Uint8Array(str.length);
for(let i=0; i<str.length; i++) texels[i] = str.charCodeAt(i);
const reflectance = new THREE.DataTexture(texels,side,side);
const grain = new Uint8Array(256*256);
let seed = 1979;
for(let i=0; i<grain.length; i++) {
  seed = (Math.imul(seed,1664525)+1013904223)>>>0;
  grain[i] = seed>>>24;
}
const noise = new THREE.DataTexture(grain,256,256,THREE.RedFormat);
noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
for(const t of [reflectance,noise]) {
  t.minFilter=t.magFilter=THREE.LinearFilter;
  t.generateMipmaps=false;
  t.needsUpdate=true;
}
export function finishUniforms() {
  return {tProbe:{value:reflectance},tGrain:{value:noise}};
}

// Octahedral sampling keeps the reflection locked to the live camera vector.
// Hardware bilinear interpolation replaces four hashes per grain evaluation.
export const printFunctions = `
uniform sampler2D tProbe;
uniform sampler2D tGrain;
vec3 printEnv(vec3 v) {
  vec2 p = v.xy / max(1e-6,dot(abs(v),vec3(1.)));
  if (v.z < 0.) p = (1. - abs(p.yx)) * (step(vec2(0.), p) * 2. - 1.);
  vec3 g=textureLod(tProbe, .5+.5*p, 0.).rgb;
  return 4.*g*g;
}
float printNoise(vec2 x) {
  vec2 f=fract(x);
  return textureLod(tGrain,(floor(x)+f*f*(3.-2.*f)+.5)/256.,0.).r;
}
float printFbm(vec2 x) {
  float v=printNoise(x)*.5;
  x=x*2.03+11.7; v+=printNoise(x)*.25;
  x=x*2.03+11.7; v+=printNoise(x)*.125;
  return v+.0625*printNoise(x*2.03+11.7);
}
#define env printEnv
#define vnoise printNoise
#define fbm printFbm
`;
