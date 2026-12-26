// 3D 精灵球：经典红白款（上盖正红 + 下盖纯白 + 黑色腰带 + 黑色按钮环 + 白色按钮）。基准半径为 1。
import * as THREE from 'three';

let shared = null;
const FACE_BASE = 0xfff2dc; // 按钮常态的暖白自发光

function buildShared() {
  const topMat = new THREE.MeshStandardMaterial({
    color: 0xe5322b, metalness: 0.16, roughness: 0.3, envMapIntensity: 1.2,
    emissive: 0x6a0f0a, emissiveIntensity: 0.55,
  });
  const bottomMat = new THREE.MeshStandardMaterial({
    color: 0xf6f6f8, metalness: 0.06, roughness: 0.34, envMapIntensity: 1.1,
    emissive: 0x3c3e46, emissiveIntensity: 0.45,
  });
  const blackMat = new THREE.MeshStandardMaterial({
    color: 0x0a0b10, metalness: 0.4, roughness: 0.34, envMapIntensity: 1.1,
  });
  const whiteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, metalness: 0.04, roughness: 0.3, envMapIntensity: 1.1,
    emissive: 0x6a6c74, emissiveIntensity: 0.5,
  });
  // 按钮正面单独一份材质：收复演出时可以让它单独发光（暖白 / 红光）
  const faceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, metalness: 0.02, roughness: 0.26,
    emissive: FACE_BASE, emissiveIntensity: 0.55,
  });
  // 上盖内壁：盖子向后掀开后，镜头看到的是盖子内侧（外表面朝后上方、背面被剔除掉了），
  // 补一层深色内壁才看得出「盖子打开了、球口朝着宝可梦」
  const innerMat = new THREE.MeshStandardMaterial({
    color: 0x4a0d10, metalness: 0.08, roughness: 0.6, envMapIntensity: 0.5,
    emissive: 0x2a0608, emissiveIntensity: 0.7, side: THREE.BackSide,
  });
  // 描边球壳（反面绘制、比球大一圈）：收复演出里球悬在发光的宝可梦前面，
  // 白球压在白光上看不清，用一圈深色描边把球的轮廓勾出来
  const outlineMat = new THREE.MeshBasicMaterial({
    color: 0x120a1a, side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false,
  });
  outlineMat.userData.shared = true; // 所有精灵球共用一份：座位销毁时不要把它 dispose 掉
  return {
    topGeo: new THREE.SphereGeometry(1, 44, 22, 0, Math.PI * 2, 0, Math.PI / 2),
    bottomGeo: new THREE.SphereGeometry(1, 44, 22, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    bandGeo: new THREE.CylinderGeometry(1.014, 1.014, 0.2, 48, 1, true),
    ringGeo: new THREE.TorusGeometry(0.275, 0.058, 12, 40),
    btnGeo: new THREE.CylinderGeometry(0.22, 0.22, 0.12, 32),
    faceGeo: new THREE.CircleGeometry(0.15, 32),
    // 上盖的漆面高光小弧
    glintGeo: new THREE.SphereGeometry(0.995, 24, 12, Math.PI * 0.78, Math.PI * 0.34, Math.PI * 0.16, Math.PI * 0.16),
    innerGeo: new THREE.SphereGeometry(0.985, 44, 22, 0, Math.PI * 2, 0, Math.PI / 2),
    outlineGeo: new THREE.SphereGeometry(1, 32, 20),
    topMat, bottomMat, blackMat, whiteMat, faceMat, innerMat, outlineMat,
  };
}

export function createPokeball(radius = 0.2) {
  if (!shared) shared = buildShared();
  const g = new THREE.Group();
  const top = new THREE.Mesh(shared.topGeo, shared.topMat.clone());
  const bottom = new THREE.Mesh(shared.bottomGeo, shared.bottomMat.clone());
  const band = new THREE.Mesh(shared.bandGeo, shared.blackMat.clone());
  // 按钮：黑色外环 + 白色圆柱 + 白色正面（朝向 +z）
  const ring = new THREE.Mesh(shared.ringGeo, shared.blackMat.clone());
  ring.position.set(0, 0, 1.0);
  const btn = new THREE.Mesh(shared.btnGeo, shared.whiteMat.clone());
  btn.rotation.x = Math.PI / 2;
  btn.position.set(0, 0, 0.955);
  const faceMat = shared.faceMat.clone();
  const face = new THREE.Mesh(shared.faceGeo, faceMat);
  face.position.set(0, 0, 1.022);
  const glintMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const glint = new THREE.Mesh(shared.glintGeo, glintMat);
  // 上盖挂在后侧的铰链上：收复演出时整个上盖向后掀开（按钮留在下半球）
  const lid = new THREE.Group();
  lid.position.set(0, 0, -1);
  top.position.set(0, 0, 1);
  glint.position.set(0, 0, 1);
  const inner = new THREE.Mesh(shared.innerGeo, shared.innerMat.clone());
  inner.position.set(0, 0, 1);
  inner.userData.innerCup = true;
  inner.visible = false;
  lid.add(top, glint, inner);
  // 描边球壳：默认不显示，收复演出里球悬在发光的宝可梦前面时才打开
  const outline = new THREE.Mesh(shared.outlineGeo, shared.outlineMat);
  outline.scale.setScalar(1.14);
  outline.userData.hull = true;
  outline.visible = false;
  g.add(lid, bottom, band, ring, btn, face, outline);
  g.scale.setScalar(radius);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  outline.castShadow = false;
  g.userData.radius = radius;
  g.userData.mats = [top.material, bottom.material, band.material, ring.material, btn.material, faceMat, inner.material];
  g.userData.lid = lid;
  g.userData.outline = outline;
  // 按钮发光强度（0 = 常态，越大越亮）：暖白
  g.userData.setGlow = (v) => {
    faceMat.emissive.setHex(FACE_BASE);
    faceMat.emissiveIntensity = 0.55 + Math.max(0, v) * 2.6;
  };
  // 按钮换色发光（收复演出里晃动时闪红光）
  g.userData.setLight = (hex, k) => {
    faceMat.emissive.setHex(hex);
    faceMat.emissiveIntensity = 0.55 + Math.max(0, k) * 3.4;
  };
  // 上盖开合：0 = 合上，1 = 完全掀开
  g.userData.setOpen = (k) => {
    const v = Math.max(0, Math.min(1, k));
    lid.rotation.x = -v * 1.22;
    inner.visible = v > 0.03;
  };
  // 描边开关（球悬在发光的宝可梦前面时打开）
  g.userData.setOutline = (on) => { outline.visible = !!on; };
  return g;
}

/** 把精灵球恢复到初始姿态尺寸（对象池用） */
export function resetPokeball(ball, radius = 0.2) {
  ball.visible = true;
  ball.scale.setScalar(radius);
  ball.rotation.set(0, 0, 0);
  ball.userData.radius = radius;
  ball.userData.setOpen?.(0);
  ball.userData.setGlow?.(0);
  ball.userData.setOutline?.(false);
}
