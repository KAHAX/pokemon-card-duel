import * as THREE from 'three';

// Reuse the real table geometry's colour AND depth for the fixed mobile camera.
// Players, shadows, cards, the moving rim, particles and moves remain live meshes.
// Skill zoom and shake temporarily restore the full scene. Never read GPU pixels
// back to JS, or substitute screenshots / flat characters for 3D models.
const BASE = 28;
class TableBase {
  constructor(game) {
    this.game = game;
    this.items = [game.bg, game.floor];
    game.table.traverse(o => {
      if (o.isMesh && o !== game.tableFlow) this.items.push(o);
    });
    for (const o of this.items) o.layers.enable(BASE);
    game.scene.traverse(o => { if (o.isLight) o.layers.enable(BASE); });
    const mat = new THREE.ShaderMaterial({
      uniforms: {baseColor: {value: null}, baseDepth: {value: null}},
      depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth,
      vertexShader: `
        varying vec2 vUV;
        void main(){vUV = uv; gl_Position=vec4(position.xy, 0., 1.);}`,
      fragmentShader: `
        varying vec2 vUV;
        uniform sampler2D baseColor;
        uniform highp sampler2D baseDepth;
        void main(){
          gl_FragColor = texture(baseColor, vUV);
          gl_FragDepth = texture(baseDepth, vUV).r;
        }`
    });
    const quad = this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    quad.visible = false;
    quad.renderOrder = -1050;
    game.scene.add(quad);
  }
  enable(use) {
    if (use === this.quad.visible) return;
    this.quad.visible = use;
    for (const o of this.items) {
      if (use) o.layers.disable(0);
      else o.layers.enable(0);
    }
  }
  invalidate() { this.key = null; }
  release() {
    this.enable(false);
    this.invalidate();
    this.rt?.dispose();
    this.rt = null;
    const u = this.quad.material.uniforms;
    u.baseColor.value = u.baseDepth.value = null;
  }
  prepare(post) {
    const g = this.game, camera = g.camera;
    if (!g.restCamera || g.reflOn || g.ultDim > .004) {
      this.enable(false);
      return;
    }
    const w = post._W, h = post._H;
    const key = w + '/' + h + '/' + camera.fov + '/' + camera.aspect;
    if (key !== this.key) {
      this.release();
      const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      depth.minFilter = depth.magFilter = THREE.NearestFilter;
      this.rt = new THREE.WebGLRenderTarget(w, h, {
        type: post.type, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        depthTexture: depth, depthBuffer: true, stencilBuffer: false, generateMipmaps: false,
      });
      const u = this.quad.material.uniforms;
      u.baseColor.value = this.rt.texture;
      u.baseDepth.value = depth;
      const prev = camera.layers.mask;
      const r = g.renderer;
      try {
        camera.layers.set(BASE);
        r.setRenderTarget(this.rt);
        r.render(g.scene, camera);
        this.key = key;
      } finally {
        camera.layers.mask = prev;
      }
    }
    this.enable(true);
  }
}

export const phoneScene = Base => class AndroidTable extends Base {
  constructor(...args) {
    super(...args);
    this.post.tableBase = new TableBase(this);
  }
  _buildTable() {
    super._buildTable();
    // Skill camera moves temporarily bypass the static cache. The 28 identical
    // rim studs can still share one draw then, without changing their shape.
    const studs = this.table.children.filter(m => m.geometry?.type === 'SphereGeometry' &&
      m.material === this.matGold);
    if (!studs.length || !studs.every(m => m.geometry===studs[0].geometry)) return;
    const rim = new THREE.InstancedMesh(studs[0].geometry, this.matGold, studs.length);
    studs.forEach((s,i) => {
      s.updateMatrix();
      rim.setMatrixAt(i, s.matrix);
      this.table.remove(s);
    });
    this.table.add(rim);
  }
  setCardTextures(...args) {
    super.setCardTextures(...args);
    // Each face is planar, so it has no overlapping front/back triangles.
    for (const m of [this.fanMaterial,this.backMaterial,...this.faceMaterials.values()]) {
      if (m) m.forceSinglePass = true;
    }
  }
  rebuildFan(seat, count) {
    const group = seat.fanGroup;
    if (!group || !this.fanMaterial) return super.rebuildFan(seat,count);
    // Keep the original local transforms for projected badge / speech bounds.
    // Draw the flat cards in their existing order in a single instanced call.
    const n = Math.max(0,Math.min(count,7));
    let deck = seat.androidDeck;
    if (deck && deck.count === n) { seat.fanCount = count; return; }
    group.clear();
    super.rebuildFan(seat, count);
    if (!deck) {
      this.fanMaterial.forceSinglePass = true;
      deck = seat.androidDeck = new THREE.InstancedMesh(this.planeGeo,this.fanMaterial,7);
      deck.frustumCulled = false;
      deck.renderOrder = 520;
    }
    deck.count = group.children.length;
    for (let i=0; i<deck.count; i++) {
      const slot = group.children[i];
      slot.updateMatrix();
      deck.setMatrixAt(i, slot.matrix);
      slot.visible = false;
    }
    deck.instanceMatrix.needsUpdate = true;
    if (deck.count) group.add(deck);
  }
  disposeSeat(seat) {
    seat?.androidDeck?.dispose();
    super.disposeSeat(seat);
  }
  // Adapt the intermediate render target only after a sustained overload.
  // The output, UI and hand stay at fixed resolution. Use hysteresis and
  // exclude app resumes, loading, deal and skill camera transitions.
  tunePhone(dt) {
    if (!this.restCamera || this.deal || this.holdIntro || dt <= 0 || dt > .75) return;
    this.phoneSeconds += Math.min(dt,.12);
    this.phoneFrames++;
    const limit = globalThis.__PK_PHONE_RATIO(1.16, 820000);
    const reduced = this.pixelRatio < limit - .04;
    // A slow device should not have to wait 240 frames to recover or slow down.
    // Use staggered levels and a much longer recovery window to avoid reallocating
    // render targets on every burst. Card labels and portraits on the table never rescale.
    if (this.phoneFrames < 36 && this.phoneSeconds < 1.6) return;
    const avg = this.phoneSeconds / this.phoneFrames;
    this.phoneFrames = this.phoneSeconds = 0;
    let scale = this.pixelRatio;
    if (avg > .049) scale = Math.min(scale, .88);
    else if (avg > .029) scale = Math.min(scale, 1);
    this.stableWindows = avg < .020 && reduced ? (this.stableWindows || 0) + 1 : 0;
    if (this.stableWindows >= 6) scale = scale < .98 ? 1 : limit;
    scale = Math.min(limit,scale);
    if (Math.abs(scale-this.pixelRatio) < .04) return;
    this.stableWindows = 0;
    this.pixelRatio = scale;
    this.post.setSize(this.width, this.height, scale);
  }
  updateCamera(dt, time) {
    const moving = this.ultTimer > 0 || this.ultZoomTarget > 0 ||
      this.ultZoom > .003 || this.ultDim > .003 || this.bossShake > .001;
    const tall = this.seats.left?.footSamples || this.seats.right?.footSamples;
    const fov = tall ? 48.9 : 44;
    this.restCamera = !moving;
    // A touch used to select a card must not also steer the camera.
    this.pointer.x = this.pointer.y = this.pointer.sx = this.pointer.sy = 0;
    if (moving) {
      super.updateCamera(dt, this.bossShake > .001 ? time : 0);
      return;
    }
    if (this.camera.fov !== fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.ultZoom = this.ultDim = 0;
    this.camTarget.y = tall ? .86 : .66;
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camTarget);
    this.camera.updateMatrixWorld(true);
  }
};
