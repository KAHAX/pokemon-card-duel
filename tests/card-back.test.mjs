import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three/build/three.module.js';

// Use the same Three.js version as the browser import map.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name !== 'three') return next(name, context);
    return { url: new URL('../vendor/three/build/three.module.js', import.meta.url).href, shortCircuit: true };
  },
});
const cards = await Promise.all([import('../vault/src/card.js'), import('../src/lib/card.js')]);
hooks.deregister();

for (const phone of [false, true]) {
  test((phone ? '手机' : '电脑') + '藏馆和牌局都按原始朝向区分卡背与正面文字层', t => {
    globalThis.__PK_MOBILE_LANDSCAPE = phone;
    t.after(() => { delete globalThis.__PK_MOBILE_LANDSCAPE; });
    for (const { CardView } of cards) {
      const view = new CardView();
      for (const mesh of [view.mesh, view.overlay]) {
        const mat = mesh.material;
        assert.equal(mat.side, THREE.DoubleSide);
        // Transparent two-pass rendering would report both sides as front-facing.
        assert.equal(mat.forceSinglePass, true);
        assert.match(mat.fragmentShader, /!gl_FrontFacing/);
      }
    }
  });
}
