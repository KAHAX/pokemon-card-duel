// Integrate the existing card material's five softboxes into one tiny table of
// reflectance vs. direction. It contains neither scene imagery nor card artwork.
import {Vector3 as V} from '../vendor/three/build/three.module.js';
const lights = [
  [[-.46,.50,.73],[0,1,0],.30,.20,.12,[3,2.88,2.70]],
  [[.72,.06,.69],[0,1,0],.09,.55,.07,[1.47,1.722,2.10]],
  [[.06,-.74,.67],[0,0,1],.75,.06,.06,[.75,.66,.57]],
  [[.22,.86,.46],[0,0,1],.62,.08,.07,[.99,1.045,1.10]],
  [[-.22,.34,.91],[0,1,0],.55,.38,.35,[.30,.294,.285]]
].map(([v,up,w,h,soft,rgb])=>{
  const n = new V(...v).normalize(), r = new V(...up).cross(n).normalize();
  return {n, r, t:n.clone().cross(r), w, h, soft, rgb};
});
const sz=192, rgba=Buffer.alloc(sz*sz*4);
function smooth(x) { const p=Math.max(0,Math.min(1,x)); return p*p*(3-2*p); }
for(let j=0; j<sz; j++) for(let i=0; i<sz; i++) {
  const x=2*(i+.5)/sz-1, y=2*(j+.5)/sz-1, z=1-Math.abs(x)-Math.abs(y);
  const v=(z>=0 ? new V(x,y,z) :
    new V((1-Math.abs(y))*Math.sign(x),(1-Math.abs(x))*Math.sign(y),z)).normalize();
  const a=smooth((v.y+.30)/1.30), c=[.010+a*.060, .011+a*.065, .016+a*.084];
  for(const l of lights) {
    const d=v.dot(l.n);
    if (d<=0) continue;
    const edge=Math.max(Math.abs(v.dot(l.r)/d)-l.w,Math.abs(v.dot(l.t)/d)-l.h);
    const k=1-smooth(.5+.5*edge/l.soft);
    for(let b=0; b<3; b++) c[b]+=l.rgb[b]*k;
  }
  const at=(i+j*sz)*4;
  for(let b=0; b<3; b++) rgba[at+b]=Math.min(255,Math.round(127.5*Math.sqrt(c[b])));
  rgba[at+3]=255;
}
process.stdout.write("export const side="+sz+", pixels='"+rgba.toString('base64')+"';\n");
