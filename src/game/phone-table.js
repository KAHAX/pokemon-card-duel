import { Matrix4 } from 'three';

// 手牌与落桌牌显示相同的高清角标。保留原牌面，大小王不用小字或颜色来区分。
export function setPhoneRank(node, card) {
  let tag = node.querySelector('.phone-rank');
  if (!tag) {
    tag = document.createElement('span');
    tag.className = 'phone-rank';
    tag.setAttribute('aria-hidden', 'true');
    node.append(tag);
  }
  if (tag.dataset.rank === String(card.rank)) return;
  tag.dataset.rank = String(card.rank);
  const joker = card.rank === 16 || card.rank === 17;
  tag.textContent = joker ? '' : card.faceKey;
  tag.classList.toggle('court', card.rank >= 11);
  tag.classList.toggle('joker', joker);
  tag.classList.toggle('sun', card.rank === 17);
  if (joker) {
    const icon = new Image();
    icon.alt = card.rank === 17 ? '大王' : '小王';
    icon.draggable = false;
    icon.src = '/assets/rank/' + (card.rank === 17 ? 'joker-big.png' : 'joker-small.png');
    tag.append(icon);
  }
}

// iOS 可用原生合成动画飞牌，其他平台沿用 WebGL。落地后，按原 Three.js 牌面四角精确投影原图，
// 跳过场景低分辨率缓冲、景深、色散和泛光。只在相机或牌面改变时写入样式。
export class PhoneTable {
  constructor(canvas) {
    this.root = document.createElement('div');
    this.root.className = 'phone-table';
    this.root.setAttribute('aria-hidden', 'true');
    canvas.after(this.root);
    this.nodes = new Map();
    this.pv = new Matrix4();
    this.screen = new Matrix4();
    this.cameraToScreen = new Matrix4();
    this.transform = new Matrix4();
    this.local = new Matrix4().makeScale(1/120, -1/168, 1).setPosition(-.5, .5, 0);
  }

  land(mesh, card, face) {
    if (!mesh.parent || !face?.dataUrl || this.nodes.has(mesh)) return;
    const node = document.createElement('div');
    node.className = 'played-face';
    node.style.zIndex = String(mesh.renderOrder);
    const img = new Image();
    img.alt = '';
    img.onerror = () => this.remove(mesh);
    img.src = face.dataUrl;
    node.append(img);
    setPhoneRank(node, card);
    this.root.append(node);
    this.nodes.set(mesh, { node, opacity: 1, placed: false });
    // 位置矩阵仍由场景图更新。禁止重复绘制底下低清的 WebGL 牌面。
    mesh.visible = false;
  }

  // Project a few samples of the original 3D trajectory once, then let
  // WebKit composite the same sharp face through flight and landing.
  fly(game, mesh, card, face, pose, duration, delay) {
    if (!game.restCamera || !face?.dataUrl || !Element.prototype.animate) return false;
    const view = this.view(game);
    const frames = [];
    for (let i = 0; i <= 8; i++) {
      pose(1 - (1-i/8)**3);
      mesh.updateWorldMatrix(false,false);
      const transform = this.project(view, mesh);
      if (!transform) { pose(0); return false; }
      frames.push({transform});
    }
    this.land(mesh, card, face);
    const entry = this.nodes.get(mesh);
    if (!entry) { pose(0); return false; }
    entry.node.style.transform = frames[8].transform;
    entry.flight = entry.node.animate(frames, {
      duration: duration*1000, delay: delay*1000, fill:'backwards',
    });
    entry.flight.onfinish = () => { entry.flight = null; };
    return true;
  }

  remove(mesh) {
    const entry = this.nodes.get(mesh);
    if (!entry) return;
    entry.flight?.cancel();
    entry.node.remove();
    this.nodes.delete(mesh);
    mesh.visible = true;
  }

  view(game) {
    const { camera, width, height } = game;
    const pv = this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.screen.set(width/2,0,0,width/2, 0,-height/2,0,height/2, 0,0,1,0, 0,0,0,1);
    return this.screen.multiply(pv);
  }

  project(view, mesh) {
    const m = this.transform.multiplyMatrices(view, mesh.matrixWorld).multiply(this.local);
    const e = m.elements;
    if (e[15] <= 0) return null;
    m.multiplyScalar(1/e[15]);
    // CSS uses local z=0. Keep the original render order without depth clipping.
    e[2] = e[6] = e[8] = e[9] = e[11] = e[14] = 0;
    e[10] = 1;
    return 'matrix3d(' + e.join(',') + ')';
  }

  update(game) {
    if (!this.nodes.size) return;
    const view = this.view(game);
    const moved = view.elements.some((n,i) => Math.abs(n-this.cameraToScreen.elements[i]) > .025);
    if (moved) this.cameraToScreen.copy(view);
    for (const [mesh, entry] of this.nodes) {
      const { node } = entry;
      const alpha = mesh.material.opacity;
      if (alpha !== entry.opacity) {
        entry.opacity = alpha;
        node.style.opacity = String(alpha);
      }
      if (!moved && entry.placed) continue;
      if (moved && entry.placed && entry.flight) {
        entry.flight.cancel();
        entry.flight = null;
      }
      const transform = this.project(view, mesh);
      node.hidden = !transform;
      if (!transform) continue;
      node.style.transform = transform;
      entry.placed = true;
    }
  }
}
