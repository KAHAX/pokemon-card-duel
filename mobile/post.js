import * as THREE from 'three';

// One low-resolution bloom extraction instead of a chain of full-frame copies.
// The destination's linear filtering does the final upsampling. Keep the shared
// highlight knee, colour correction, grain, glitch and capture focus unchanged.
const GLOW = `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold, uKnee;
varying vec2 vUv;
vec3 radiance(vec2 p){
  vec3 c = min(texture(tSrc, p).rgb, vec3(64.));
  float b = max(c.x, max(c.y, c.z));
  float soft = clamp(b - uThreshold + uKnee, 0., 2. * uKnee);
  float w = max(soft * soft / (4. * uKnee + 1e-4), b - uThreshold) / max(b, 1e-4);
  return min(c * w, vec3(6.));
}
void main(){
  vec2 d = uTexel * .76;
  vec3 g = 4. * radiance(vUv);
  g += 2. * (radiance(vUv + vec2(d.x, 0.)) + radiance(vUv - vec2(d.x, 0.))
         + radiance(vUv + vec2(0., d.y)) + radiance(vUv - vec2(0., d.y)));
  g += radiance(vUv + d) + radiance(vUv - d)
     + radiance(vUv + vec2(-d.x,d.y)) + radiance(vUv + vec2(d.x,-d.y));
  gl_FragColor = vec4(g * .0625, 1.);
}`;

export const phonePost = Base => class AndroidPost extends Base {
  constructor(...args) {
    super(...args);
    this.mCompose.defines.PHONE_BLOOM = 1;
    this.mBright.fragmentShader = GLOW;
    if (!this.depthTex) {
      // The focused card covers only part of a landscape display. The remaining
      // pixels can sample the low-frequency sky directly in the final pass.
      this.corner = new THREE.Vector3();
      this.uniforms.tSky = {value:null};
      this.uniforms.uCrop = {value:new THREE.Vector4(0,0,1,1)};
    }
    this.mBright.needsUpdate = true;
    // Android never uses depth of field. A tile-local depth buffer suffices.
    if (this.depthTex) {
      this.scene.depthTexture = null;
      this.uniforms.tDepth.value = null;
    }
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.skyTime = undefined;
      this.tableBase?.invalidate();
    });
  }
  setSize(w, h, scale) {
    super.setSize(w, h, scale);
    this.bright.setSize(Math.max(2, Math.ceil(this._W/6)), Math.max(2, Math.ceil(this._H/6)));
    this.renderer.getDrawingBufferSize(this.uniforms.uRes.value);
  }
  cropCards(app) {
    const box = this.uniforms.uCrop?.value;
    if (!box) return;
    const a = this.scene, b = this.bright;
    a.scissorTest = b.scissorTest = false;
    box.set(0,0,1,1);
    if (app.mode === 'pack' || app.inspect || app.camera.view?.enabled) return;
    let l=1, r=0, bot=1, top=0;
    for (const view of app.views) {
      if (!view?.holder.visible) continue;
      for (let i=0; i<4; i++) {
        const v = this.corner.set(i&1 ? 1.25 : -1.25, i&2 ? 1.75 : -1.75, 0)
          .applyMatrix4(view.mesh.matrixWorld).project(app.camera);
        if (!Number.isFinite(v.x+v.y) || v.z > 1) return;
        const x=.5+.5*v.x, y=.5+.5*v.y;
        l=Math.min(l,x); r=Math.max(r,x); bot=Math.min(bot,y); top=Math.max(top,y);
      }
    }
    if (r<=l || top<=bot) return;
    // Leave room for foil and outline, plus another guard region for the
    // bilinear highlight kernel. Never sample uncleared pixels outside a tile.
    const x0=Math.max(0,Math.floor(l*b.width)-5), x1=Math.min(b.width,Math.ceil(r*b.width)+5);
    const y0=Math.max(0,Math.floor(bot*b.height)-5), y1=Math.min(b.height,Math.ceil(top*b.height)+5);
    if (x1<=x0 || y1<=y0 || (x1-x0)*(y1-y0)>.9*b.width*b.height) return;
    box.set(x0/b.width,y0/b.height,x1/b.width,y1/b.height);
    const left=Math.max(0,Math.floor(box.x*a.width)-18);
    const bottom=Math.max(0,Math.floor(box.y*a.height)-18);
    const right=Math.min(a.width,Math.ceil(box.z*a.width)+18);
    const upper=Math.min(a.height,Math.ceil(box.w*a.height)+18);
    a.scissor.set(left,bottom,right-left,upper-bottom);
    const bx=Math.max(0,x0-1), by=Math.max(0,y0-1);
    b.scissor.set(bx,by,Math.min(b.width,x1+1)-bx,Math.min(b.height,y1+1)-by);
    a.scissorTest=b.scissorTest=true;
  }
  phoneBackdrop(scene, material, time) {
    const h = Math.min(308, this._H), w = Math.round(h * this._W / this._H);
    if (!this.sky) {
      this.sky = new THREE.WebGLRenderTarget(w, h, {type: this.type,
        depthBuffer: false, stencilBuffer: false, generateMipmaps: false});
    }
    scene.background = this.sky.texture;
    this.uniforms.tSky.value = this.sky.texture;
    if (w !== this.sky.width || h !== this.sky.height) {
      this.sky.setSize(w, h);
      this.skyTime = undefined;
    }
    if (this.skyTime == null || time < this.skyTime || time - this.skyTime >= .10) {
      this._pass(material, this.sky);
      this.skyTime = time;
    }
  }
  render(world, camera, time=0) {
    const r = this.renderer, c = this.uniforms;
    if (c.uGlitch) {
      const step = Math.min(.2, Math.max(0, time - (this._lastTime ?? time)));
      this._lastTime = time;
      this.glitch *= Math.exp(-step * 7);
      if (this.glitch < .002) this.glitch = 0;
      c.uGlitch.value = this.glitch;
      c.uMaxBlur.value = 0;
    }
    this.tableBase?.prepare(this);
    r.setRenderTarget(this.scene);
    r.render(world, camera);
    const u = this.mBright.uniforms;
    u.tSrc.value = this.scene.texture;
    u.uTexel.value.set(1/this.bright.width, 1/this.bright.height);
    this._pass(this.mBright, this.bright);
    c.tScene.value = this.scene.texture;
    c.tBloom.value = c.tHalo.value = this.bright.texture;
    c.uTime.value = time;
    // The compose quad overwrites every output pixel and has no depth test.
    const clear = r.autoClear;
    r.autoClear = false;
    try { this._pass(this.mCompose, null); }
    finally { r.autoClear = clear; }
  }
  suspendPhone() {
    this.tableBase?.release();
    super.suspendPhone();
  }
  dispose() {
    this.tableBase?.release();
    this.sky?.dispose();
    super.dispose();
  }
};
