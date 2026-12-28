import * as THREE from 'three';

// Side cards use a small, GPU-only print taken from their own fully loaded
// material. The center card, inspection, 3D and packs keep the live shader.
export class PhonePrints {
  constructor(renderer) {
    this.renderer = renderer;
    this.entries = new Map();
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1.25, 1.25, 1.75, -1.75, .1, 10);
    this.camera.position.z = 4;
    this.clearColor = new THREE.Color();
    this.drawnAt = -1;
    renderer.domElement.addEventListener('webglcontextlost', () => this.clear());
  }

  restore(view) {
    if (view.mesh.material !== view.material) {
      view.mesh.material = view.material;
      view.overlay.visible = view.mode3d > .001;
    }
  }

  clear() {
    for (const entry of this.entries.values()) {
      this.restore(entry.view);
      entry.rt.dispose();
      entry.material.dispose();
    }
    this.entries.clear();
  }

  eligible(view, app) {
    return app.mode === 'gallery' && app.focus < .02 && !app.inspect &&
      !view.mode3d && !view.shiny && view.rarityValue === view.rarity && view.flash < .001;
  }

  canReuse(view, distance, app) {
    if (!this.eligible(view, app) || distance < .68) return false;
    const entry = this.entries.get(view.card.id);
    return entry && entry.key === view.frameRarity + '/' + view.rank;
  }

  update(view, distance, app, dt) {
    const use = this.eligible(view, app);
    if (!use) {
      this.restore(view);
      return view.update(dt, app.env);
    }
    const id = view.card.id;
    const key = view.frameRarity + '/' + view.rank;
    let entry = this.entries.get(id);
    if (entry && entry.key !== key) {
      this.restore(view);
      this.entries.delete(id);
      entry.rt.dispose();
      entry.material.dispose();
      entry = null;
    }
    // A side print only needs its transform for scissoring. Skip the inverse
    // matrices, parallax and three full material updates on a cache hit.
    // While swiping, reuse the cached print through the center as well.
    // Restore the live shader on the first settled frame or when focusing.
    const moving = app.drag?.moved > 8 || Math.abs(app.posVel) > 2 || Math.abs(app.target - app.pos) > .4;
    if (entry && (moving || distance >= .68 || !view.ready)) {
      view.mesh.updateWorldMatrix(true, false);
      view.mirrorHolder.visible = false;
    } else {
      this.restore(view);
      view.update(dt, app.env);
      if (entry) return;
      // During a swipe, leave time for the next frame and avoid generating
      // prints for the far edge of a row that is still scrolling.
      if (moving && (distance > 2.25 || app.time - this.drawnAt < .05)) return;
      const u = view.material.uniforms;
      if (!view.ready || !u.tChar.value || !u.tText.value ||
          (!moving && view.readyFade < 1) ||
          this.drawnAt === app.time || (distance < .68 && Math.abs(app.posVel) >= .08)) return;
      this.drawnAt = app.time;
      // The moving print is the complete illustration, never a snapshot
      // mid-fade. The live shader resumes with the same opacity on release.
      if (moving) view.readyFade = u.uCharFade.value = 1;
      entry = this.bake(view, key);
      this.entries.set(id, entry);
      if (distance < .68 && !moving) return;
    }
    // Touch the LRU item without retaining unrelated textures or character data.
    this.entries.delete(id);
    this.entries.set(id, entry);
    view.mesh.material = entry.material;
    view.overlay.visible = false;
    entry.material.uniforms.light.value.set(view.dim * view.fade, view.fade);
  }

  bake(view, key) {
    // Reuse the oldest target instead of allocating a new framebuffer every swipe.
    let entry;
    if (this.entries.size >= 10) {
      const oldest = this.entries.keys().next().value;
      entry = this.entries.get(oldest);
      this.entries.delete(oldest);
      this.restore(entry.view);
    } else {
      const rt = new THREE.WebGLRenderTarget(300,420,{
        depthBuffer:false, stencilBuffer:false, generateMipmaps:false,
        minFilter:THREE.LinearFilter, magFilter:THREE.LinearFilter
      });
      const material = new THREE.ShaderMaterial({
        uniforms:{print:{value:rt.texture},light:{value:new THREE.Vector2(1,1)}},
        vertexShader:`varying vec2 p;
          void main(){p=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader:`varying vec2 p; uniform sampler2D print; uniform vec2 light;
          void main(){gl_FragColor=texture2D(print,p)*vec4(vec3(light.x),light.y);}`,
        transparent:true, premultipliedAlpha:true, depthTest:false, depthWrite:false,
        side:THREE.DoubleSide, forceSinglePass:true,
      });
      entry = {rt,material};
    }
    const r = this.renderer, last = r.getRenderTarget(), alpha = r.getClearAlpha();
    r.getClearColor(this.clearColor);
    if (!this.base) {
      this.base = new THREE.Mesh(view.mesh.geometry, view.material);
      this.top = new THREE.Mesh(view.mesh.geometry, view.overlayMaterial);
      this.top.renderOrder = 1;
      this.scene.add(this.base, this.top);
    }
    this.base.material = view.material;
    this.top.material = view.overlayMaterial;
    this.top.visible = view.overlay.visible;
    const base = view.material.uniforms, top = view.overlayMaterial.uniforms;
    const dim = base.uDim.value, fade = base.uFade.value;
    try {
      base.uDim.value = top.uDim.value = 1;
      base.uFade.value = top.uFade.value = 1;
      r.setRenderTarget(entry.rt);
      r.setClearColor(0,0);
      r.render(this.scene,this.camera);
    } finally {
      base.uDim.value = top.uDim.value = dim;
      base.uFade.value = top.uFade.value = fade;
      r.setClearColor(this.clearColor,alpha);
      r.setRenderTarget(last);
    }
    entry.view = view;
    entry.key = key;
    return entry;
  }
}
