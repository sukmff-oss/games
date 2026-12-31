import * as THREE from 'three';
import { ELEMENTS, seeded } from './warehouse-data.js';

const Y = new THREE.Vector3(0, 1, 0);
function material(color, options = {}) {
  return new THREE.MeshStandardMaterial({
    color, roughness: options.roughness ?? 0.58, metalness: options.metalness ?? 0.18,
    emissive: options.emissive || '#000000', emissiveIntensity: options.emissiveIntensity || 0,
    transparent: !!options.transparent, opacity: options.opacity ?? 1,
    side: options.side || THREE.FrontSide,
  });
}
function addMesh(parent, geometry, mat, position = [0, 0, 0], scale = [1, 1, 1], rotation = [0, 0, 0]) {
  const m = new THREE.Mesh(geometry, mat);
  m.position.set(...position); m.scale.set(...scale); m.rotation.set(...rotation);
  m.castShadow = true; m.receiveShadow = true;
  parent.add(m);
  return m;
}
function cylinderBetween(parent, a, b, radius, mat) {
  const av = new THREE.Vector3(...a), bv = new THREE.Vector3(...b);
  const d = bv.clone().sub(av), length = d.length();
  const m = addMesh(parent, new THREE.CylinderGeometry(radius * 0.82, radius, length, 7), mat);
  m.position.copy(av).add(bv).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(Y, d.normalize());
  return m;
}
function disposeGroup(group) {
  if (!group) return;
  group.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry?.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m?.dispose();
  });
}

/* ---------------------------------------------------------- 全年時裝與武器 */
function characterHeight(root) {
  root.updateWorldMatrix(true, true);
  const head = root.getObjectByName('head');
  if (head) {
    const p = head.getWorldPosition(new THREE.Vector3());
    root.worldToLocal(p);
    if (p.y > 0.3) return THREE.MathUtils.clamp(p.y / 0.845, 0.75, 1.35);
  }
  return Math.max(new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).y, 0.8);
}
function motifMesh(item, size, mat, accent) {
  const g = new THREE.Group();
  const s = size;
  switch (item.motif) {
    case 'bunny':
      addMesh(g, new THREE.CapsuleGeometry(s * 0.18, s * 0.85, 4, 8), mat, [-s * 0.28, s * 0.48, 0], [1, 1, 0.55], [0, 0, 0.16]);
      addMesh(g, new THREE.CapsuleGeometry(s * 0.18, s * 0.85, 4, 8), mat, [s * 0.28, s * 0.48, 0], [1, 1, 0.55], [0, 0, -0.16]);
      break;
    case 'heart':
      addMesh(g, new THREE.SphereGeometry(s * 0.42, 12, 8), mat, [-s * 0.26, s * 0.18, 0]);
      addMesh(g, new THREE.SphereGeometry(s * 0.42, 12, 8), mat, [s * 0.26, s * 0.18, 0]);
      addMesh(g, new THREE.ConeGeometry(s * 0.59, s * 0.9, 4), mat, [0, -s * 0.28, 0], [1, 1, 0.55], [0, Math.PI / 4, Math.PI]);
      break;
    case 'moon': {
      const moon = addMesh(g, new THREE.TorusGeometry(s * 0.55, s * 0.14, 8, 24, Math.PI * 1.55), mat);
      moon.rotation.z = -Math.PI * 0.77;
      break;
    }
    case 'pumpkin':
      addMesh(g, new THREE.SphereGeometry(s * 0.58, 16, 10), mat, [0, 0, 0], [1, 0.82, 0.85]);
      addMesh(g, new THREE.CylinderGeometry(s * 0.1, s * 0.13, s * 0.4, 7), accent, [0, s * 0.55, 0], [1, 1, 1], [0, 0, -0.18]);
      break;
    case 'flower':
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 2 / 5;
        addMesh(g, new THREE.SphereGeometry(s * 0.25, 10, 7), mat, [Math.cos(a) * s * 0.36, Math.sin(a) * s * 0.36, 0], [1.25, 0.75, 0.45], [0, 0, a]);
      }
      addMesh(g, new THREE.SphereGeometry(s * 0.18, 10, 7), accent);
      break;
    case 'snow':
      for (let i = 0; i < 3; i++) addMesh(g, new THREE.BoxGeometry(s * 1.25, s * 0.11, s * 0.11), mat, [0, 0, 0], [1, 1, 1], [0, 0, i * Math.PI / 3]);
      break;
    case 'leaf':
      for (let i = -1; i <= 1; i++) addMesh(g, new THREE.SphereGeometry(s * 0.32, 10, 7), i === 0 ? accent : mat, [i * s * 0.35, Math.abs(i) * s * 0.18, 0], [0.65, 1.45, 0.35], [0, 0, -i * 0.5]);
      break;
    case 'dragon':
      addMesh(g, new THREE.ConeGeometry(s * 0.18, s * 0.85, 7), accent, [-s * 0.3, s * 0.22, 0], [1, 1, 1], [0, 0, -0.35]);
      addMesh(g, new THREE.ConeGeometry(s * 0.18, s * 0.85, 7), accent, [s * 0.3, s * 0.22, 0], [1, 1, 1], [0, 0, 0.35]);
      break;
    case 'sun':
      addMesh(g, new THREE.SphereGeometry(s * 0.38, 12, 8), mat);
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        addMesh(g, new THREE.ConeGeometry(s * 0.09, s * 0.38, 5), accent, [Math.cos(a) * s * 0.64, Math.sin(a) * s * 0.64, 0], [1, 1, 1], [0, 0, a - Math.PI / 2]);
      }
      break;
    default:
      addMesh(g, new THREE.OctahedronGeometry(s * 0.58, 0), mat, [0, 0, 0], [0.65, 1.25, 0.4], [0, 0, Math.PI / 4]);
      addMesh(g, new THREE.TorusGeometry(s * 0.62, s * 0.055, 6, 24), accent);
  }
  return g;
}

export function applyFashion(root, item) {
  if (!root || !item) return null;
  if (root.userData.muFashion) {
    root.remove(root.userData.muFashion); disposeGroup(root.userData.muFashion);
  }
  const h = characterHeight(root);
  const g = new THREE.Group(); g.name = 'MU_Fashion';
  const main = material(item.primary || '#8a5cf6', { roughness: 0.42, metalness: 0.28 });
  const trim = material(item.secondary || '#f5d77e', { roughness: 0.3, metalness: 0.62, emissive: item.secondary || '#f5d77e', emissiveIntensity: 0.08 });
  const dark = material('#1a202b', { roughness: 0.8 });
  addMesh(g, new THREE.CylinderGeometry(h * 0.16, h * 0.19, h * 0.28, 16, 1, true), main, [0, h * 0.60, 0]);
  addMesh(g, new THREE.TorusGeometry(h * 0.185, h * 0.018, 7, 20), trim, [0, h * 0.47, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.PlaneGeometry(h * 0.42, h * 0.52), material(item.primary || '#8a5cf6', { side: THREE.DoubleSide, roughness: 0.78 }), [0, h * 0.48, -h * 0.19], [1, 1, 1], [-0.08, 0, 0]);
  for (const side of [-1, 1]) {
    addMesh(g, new THREE.SphereGeometry(h * 0.07, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), trim, [side * h * 0.215, h * 0.72, 0], [1.25, 0.8, 1]);
  }
  if (item.gender === 'female') {
    addMesh(g, new THREE.ConeGeometry(h * 0.235, h * 0.36, 20, 1, true), main, [0, h * 0.29, 0]);
    addMesh(g, new THREE.TorusGeometry(h * 0.225, h * 0.014, 6, 24), trim, [0, h * 0.115, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  } else {
    for (const side of [-1, 1]) addMesh(g, new THREE.BoxGeometry(h * 0.16, h * 0.36, h * 0.055), main, [side * h * 0.105, h * 0.34, -h * 0.12], [1, 1, 1], [0.06, 0, side * -0.06]);
    addMesh(g, new THREE.BoxGeometry(h * 0.34, h * 0.065, h * 0.28), dark, [0, h * 0.42, 0]);
  }
  addMesh(g, new THREE.TorusGeometry(h * 0.145, h * 0.035, 8, 24), main, [0, h * 0.99, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  const ornament = motifMesh(item, h * 0.16, trim, main);
  ornament.position.set(0, h * 1.12, 0); g.add(ornament);
  root.add(g); root.userData.muFashion = g;
  return g;
}

export function createWeapon(item, height = 1) {
  const g = new THREE.Group(); g.name = 'MU_Weapon';
  const main = material(item.primary || '#e9c46a', { metalness: 0.72, roughness: 0.22, emissive: item.primary || '#e9c46a', emissiveIntensity: 0.12 });
  const trim = material(item.secondary || '#f1faee', { metalness: 0.55, roughness: 0.25, emissive: item.secondary || '#f1faee', emissiveIntensity: 0.16 });
  const grip = material('#251d22', { roughness: 0.88 });
  const h = height;
  addMesh(g, new THREE.CylinderGeometry(h * 0.025, h * 0.032, h * 0.43, 9), grip, [0, h * 0.215, 0]);
  addMesh(g, new THREE.TorusGeometry(h * 0.09, h * 0.018, 7, 18), main, [0, h * 0.43, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  if (item.gender === 'female') {
    addMesh(g, new THREE.CylinderGeometry(h * 0.018, h * 0.028, h * 0.55, 8), main, [0, h * 0.69, 0]);
    const top = motifMesh(item, h * 0.18, trim, main); top.position.y = h * 1.01; g.add(top);
    addMesh(g, new THREE.TorusGeometry(h * 0.14, h * 0.018, 7, 24), trim, [0, h * 0.91, 0]);
  } else {
    addMesh(g, new THREE.BoxGeometry(h * 0.105, h * 0.54, h * 0.035), trim, [0, h * 0.72, 0], [1, 1, 1], [0, 0, 0.03]);
    addMesh(g, new THREE.ConeGeometry(h * 0.074, h * 0.18, 4), trim, [0, h * 1.07, 0], [1, 1, 1], [0, Math.PI / 4, 0]);
    const gem = motifMesh(item, h * 0.105, main, trim); gem.position.set(0, h * 0.45, h * 0.03); g.add(gem);
  }
  return g;
}

export function applyWeapon(root, item) {
  if (!root || !item) return null;
  if (root.userData.muWeapon) {
    const old = root.userData.muWeapon; old.parent?.remove(old); disposeGroup(old);
  }
  const h = characterHeight(root);
  const weapon = createWeapon(item, h * 0.64);
  const hand = root.getObjectByName('handR');
  if (hand) {
    hand.add(weapon);
    weapon.position.set(0.12, 0, 0.16);
    weapon.rotation.set(0.3, 0.2, 0.85);
  } else {
    root.add(weapon); weapon.position.set(h * 0.3, h * 0.25, 0); weapon.rotation.z = -0.25;
  }
  root.userData.muWeapon = weapon;
  return weapon;
}

/* ---------------------------------------------------------- 程序化怪物與 BOSS */
export function createCreature(item) {
  const boss = item.type === 'boss';
  const r = seeded(item.seed);
  const g = new THREE.Group(); g.name = item.id;
  const element = item.elements[0];
  const ec = ELEMENTS[element].color;
  const baseColor = new THREE.Color(ec).offsetHSL((r() - 0.5) * 0.09, -0.12, boss ? -0.12 : -0.2);
  const skin = material(baseColor, { roughness: item.family === 'mech' ? 0.3 : 0.7, metalness: item.family === 'mech' ? 0.75 : 0.12 });
  const armor = material(baseColor.clone().offsetHSL(0.03, 0.08, -0.16), { roughness: 0.38, metalness: 0.6 });
  const glow = material(ec, { roughness: 0.25, metalness: 0.2, emissive: ec, emissiveIntensity: boss ? 2.1 : 1.35 });
  const bone = material('#d8cfb8', { roughness: 0.82 });
  const dark = material('#11141c', { roughness: 0.75 });
  const parts = [];
  const eye = (x, y, z, size = 0.055) => addMesh(g, new THREE.SphereGeometry(size, 9, 7), glow, [x, y, z], [1, 0.72, 0.55]);
  const horn = (x, y, z, size, tilt = 0) => addMesh(g, new THREE.ConeGeometry(size * 0.24, size, 7), bone, [x, y, z], [1, 1, 1], [0.18, 0, tilt]);
  const limb = (x, y, z, length, radius, phase = 0) => {
    const p = addMesh(g, new THREE.CapsuleGeometry(radius, length, 4, 7), skin, [x, y, z]);
    p.userData.baseX = p.rotation.x; p.userData.phase = phase; p.userData.kind = 'limb'; parts.push(p); return p;
  };
  const wing = (side, y, size) => {
    const p = addMesh(g, new THREE.ConeGeometry(size * 0.6, size * 1.35, 3), armor, [side * size * 0.62, y, -size * 0.16], [1, 1, 0.22], [0.2, 0, side * 1.0]);
    p.userData.baseZ = p.rotation.z; p.userData.phase = side; p.userData.kind = 'wing'; parts.push(p);
  };

  switch (item.family) {
    case 'beast': {
      addMesh(g, new THREE.SphereGeometry(0.58, 18, 12), skin, [0, 0.82, 0], [1, 0.82, 1.25]);
      addMesh(g, new THREE.SphereGeometry(0.39, 16, 11), armor, [0, 1.06, 0.62], [1, 0.88, 0.95]);
      addMesh(g, new THREE.BoxGeometry(0.38, 0.2, 0.38), skin, [0, 0.94, 0.91]);
      eye(-0.15, 1.15, 0.93); eye(0.15, 1.15, 0.93);
      horn(-0.24, 1.43, 0.53, 0.46, 0.35); horn(0.24, 1.43, 0.53, 0.46, -0.35);
      for (const x of [-0.34, 0.34]) for (const z of [-0.35, 0.37]) limb(x, 0.35, z, 0.38, 0.105, x + z);
      const tail = addMesh(g, new THREE.ConeGeometry(0.13, 0.85, 8), skin, [0, 0.84, -0.82], [1, 1, 1], [Math.PI * 0.65, 0, 0]);
      tail.userData.kind = 'tail'; tail.userData.baseZ = 0; parts.push(tail);
      break;
    }
    case 'undead': {
      addMesh(g, new THREE.ConeGeometry(0.54, 1.15, 12, 1, true), dark, [0, 0.62, 0]);
      for (let i = 0; i < 4; i++) addMesh(g, new THREE.TorusGeometry(0.28 - i * 0.02, 0.035, 6, 14, Math.PI), bone, [0, 0.75 + i * 0.11, 0.12], [1, 1, 1], [Math.PI / 2, 0, 0]);
      addMesh(g, new THREE.SphereGeometry(0.32, 14, 10), bone, [0, 1.36, 0], [0.85, 1, 0.88]);
      addMesh(g, new THREE.BoxGeometry(0.34, 0.17, 0.29), bone, [0, 1.19, 0.04]);
      eye(-0.12, 1.41, 0.26); eye(0.12, 1.41, 0.26);
      limb(-0.42, 0.93, 0, 0.62, 0.055, 0); limb(0.42, 0.93, 0, 0.62, 0.055, Math.PI);
      horn(0, 1.77, 0, 0.25, 0);
      break;
    }
    case 'golem': {
      addMesh(g, new THREE.DodecahedronGeometry(0.58, 0), armor, [0, 0.9, 0], [1, 1.18, 0.75]);
      addMesh(g, new THREE.BoxGeometry(0.52, 0.44, 0.45), skin, [0, 1.52, 0.05]);
      eye(-0.13, 1.57, 0.29, 0.05); eye(0.13, 1.57, 0.29, 0.05);
      addMesh(g, new THREE.OctahedronGeometry(0.2, 0), glow, [0, 0.95, 0.49]);
      for (const side of [-1, 1]) {
        addMesh(g, new THREE.DodecahedronGeometry(0.28, 0), armor, [side * 0.65, 1.13, 0]);
        limb(side * 0.66, 0.67, 0, 0.48, 0.16, side);
        limb(side * 0.28, 0.27, 0, 0.25, 0.17, side * 2);
      }
      break;
    }
    case 'dragon': {
      addMesh(g, new THREE.SphereGeometry(0.52, 18, 12), skin, [0, 0.88, 0], [0.9, 1, 1.25]);
      cylinderBetween(g, [0, 1.05, 0.35], [0, 1.48, 0.65], 0.2, armor);
      addMesh(g, new THREE.SphereGeometry(0.32, 15, 10), armor, [0, 1.5, 0.75], [0.85, 0.75, 1.25]);
      eye(-0.13, 1.58, 1.02); eye(0.13, 1.58, 1.02);
      horn(-0.18, 1.81, 0.59, 0.45, 0.25); horn(0.18, 1.81, 0.59, 0.45, -0.25);
      wing(-1, 1.12, 0.95); wing(1, 1.12, 0.95);
      for (const x of [-0.3, 0.3]) limb(x, 0.35, 0.15, 0.42, 0.11, x);
      addMesh(g, new THREE.ConeGeometry(0.16, 1.15, 8), skin, [0, 0.69, -0.93], [1, 1, 1], [Math.PI * 0.63, 0, 0]);
      break;
    }
    case 'insect': {
      addMesh(g, new THREE.SphereGeometry(0.48, 16, 11), armor, [0, 0.73, -0.33], [0.9, 0.75, 1.35]);
      addMesh(g, new THREE.SphereGeometry(0.35, 15, 10), skin, [0, 0.8, 0.4]);
      eye(-0.18, 0.91, 0.68, 0.075); eye(0.18, 0.91, 0.68, 0.075);
      horn(-0.15, 1.17, 0.46, 0.5, 0.45); horn(0.15, 1.17, 0.46, 0.5, -0.45);
      for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
        const leg = cylinderBetween(g, [side * 0.3, 0.7, -0.3 + i * 0.3], [side * (0.74 + i * 0.06), 0.08, -0.48 + i * 0.42], 0.045, dark);
        leg.userData.kind = 'leg'; leg.userData.baseZ = leg.rotation.z; leg.userData.phase = i + side; parts.push(leg);
      }
      wing(-1, 1.05, 0.55); wing(1, 1.05, 0.55);
      break;
    }
    case 'elemental': {
      addMesh(g, new THREE.IcosahedronGeometry(0.49, 1), glow, [0, 1.0, 0]);
      addMesh(g, new THREE.IcosahedronGeometry(0.67, 1), material(ec, { transparent: true, opacity: 0.18, emissive: ec, emissiveIntensity: 0.8 }), [0, 1.0, 0]);
      for (let i = 0; i < 3; i++) {
        const ring = addMesh(g, new THREE.TorusGeometry(0.7 + i * 0.09, 0.025, 6, 32), glow, [0, 1, 0], [1, 1, 1], [i * 0.7, i * 0.9, 0]);
        ring.userData.kind = 'ring'; ring.userData.phase = i; parts.push(ring);
      }
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        const shard = addMesh(g, new THREE.OctahedronGeometry(0.13, 0), armor, [Math.cos(a) * 0.83, 1 + Math.sin(a * 2) * 0.25, Math.sin(a) * 0.83]);
        shard.userData.kind = 'orbit'; shard.userData.phase = a; parts.push(shard);
      }
      break;
    }
    case 'demon': {
      addMesh(g, new THREE.CapsuleGeometry(0.34, 0.58, 6, 12), skin, [0, 0.95, 0]);
      addMesh(g, new THREE.SphereGeometry(0.29, 15, 10), armor, [0, 1.53, 0]);
      eye(-0.11, 1.58, 0.25); eye(0.11, 1.58, 0.25);
      horn(-0.19, 1.91, 0, 0.55, 0.38); horn(0.19, 1.91, 0, 0.55, -0.38);
      wing(-1, 1.18, 0.85); wing(1, 1.18, 0.85);
      limb(-0.43, 0.94, 0, 0.55, 0.09, 0); limb(0.43, 0.94, 0, 0.55, 0.09, Math.PI);
      limb(-0.2, 0.3, 0, 0.38, 0.11, 1); limb(0.2, 0.3, 0, 0.38, 0.11, -1);
      break;
    }
    case 'abyss': {
      addMesh(g, new THREE.SphereGeometry(0.57, 18, 12), skin, [0, 0.9, 0], [1, 0.82, 1.1]);
      addMesh(g, new THREE.SphereGeometry(0.34, 15, 10), armor, [0, 1.03, 0.52]);
      eye(-0.16, 1.14, 0.78, 0.075); eye(0.16, 1.14, 0.78, 0.075);
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        const t = addMesh(g, new THREE.CapsuleGeometry(0.065, 0.62, 4, 7), skin, [Math.cos(a) * 0.38, 0.3, Math.sin(a) * 0.38], [1, 1, 1], [Math.sin(a) * 0.35, 0, Math.cos(a) * 0.35]);
        t.userData.kind = 'limb'; t.userData.phase = a; t.userData.baseX = t.rotation.x; parts.push(t);
      }
      addMesh(g, new THREE.ConeGeometry(0.36, 0.75, 3), glow, [0, 1.25, -0.27], [1, 1, 0.25], [0.7, 0, 0]);
      break;
    }
    case 'plant': {
      addMesh(g, new THREE.CylinderGeometry(0.32, 0.48, 1.12, 10), skin, [0, 0.67, 0]);
      addMesh(g, new THREE.SphereGeometry(0.41, 14, 10), armor, [0, 1.35, 0]);
      eye(-0.14, 1.4, 0.34); eye(0.14, 1.4, 0.34);
      for (let i = 0; i < 7; i++) {
        const a = i * Math.PI * 2 / 7;
        addMesh(g, new THREE.SphereGeometry(0.23, 10, 7), i % 2 ? glow : armor, [Math.cos(a) * 0.44, 1.53 + Math.sin(a * 2) * 0.1, Math.sin(a) * 0.44], [0.55, 1.35, 0.32], [0, a, a]);
      }
      for (const side of [-1, 1]) limb(side * 0.5, 0.78, 0, 0.58, 0.07, side);
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 0.4;
        cylinderBetween(g, [0, 0.22, 0], [Math.cos(a) * 0.65, 0.04, Math.sin(a) * 0.65], 0.07, skin);
      }
      break;
    }
    default: {
      addMesh(g, new THREE.BoxGeometry(0.85, 0.86, 0.58), armor, [0, 0.96, 0]);
      addMesh(g, new THREE.BoxGeometry(0.53, 0.39, 0.46), skin, [0, 1.58, 0]);
      addMesh(g, new THREE.BoxGeometry(0.31, 0.065, 0.04), glow, [0, 1.61, 0.25]);
      addMesh(g, new THREE.CylinderGeometry(0.17, 0.17, 0.09, 18), glow, [0, 1.0, 0.34], [1, 1, 1], [Math.PI / 2, 0, 0]);
      for (const side of [-1, 1]) {
        limb(side * 0.57, 0.9, 0, 0.48, 0.13, side);
        limb(side * 0.26, 0.29, 0, 0.27, 0.15, -side);
        addMesh(g, new THREE.CylinderGeometry(0.09, 0.12, 0.65, 8), armor, [side * 0.51, 1.46, -0.1], [1, 1, 1], [0.5, 0, side * 0.15]);
      }
      addMesh(g, new THREE.TorusGeometry(0.52, 0.035, 7, 24), glow, [0, 0.98, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
    }
  }
  if (boss) {
    g.scale.setScalar(1.28);
    item.elements.forEach((el, i) => {
      const a = i * Math.PI * 2 / item.elements.length;
      const mat = material(ELEMENTS[el].color, { emissive: ELEMENTS[el].color, emissiveIntensity: 1.8, metalness: 0.45 });
      const crystal = addMesh(g, new THREE.OctahedronGeometry(0.18, 0), mat, [Math.cos(a) * 0.95, 1.75, Math.sin(a) * 0.95], [0.75, 1.55, 0.75]);
      crystal.userData.kind = 'orbit'; crystal.userData.phase = a; parts.push(crystal);
    });
    addMesh(g, new THREE.TorusGeometry(0.43, 0.055, 7, 28), glow, [0, 2.0, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 2 / 5;
      horn(Math.cos(a) * 0.36, 2.12, Math.sin(a) * 0.36, 0.34, Math.cos(a) * 0.25);
    }
  }
  const baseY = g.position.y;
  g.userData.update = (time, attacking = false) => {
    g.position.y = baseY + Math.sin(time * 2.1 + item.seed) * (boss ? 0.045 : 0.028);
    for (const p of parts) {
      const phase = p.userData.phase || 0;
      if (p.userData.kind === 'wing') p.rotation.z = p.userData.baseZ + Math.sin(time * (attacking ? 12 : 4) + phase) * 0.22;
      else if (p.userData.kind === 'limb') p.rotation.x = p.userData.baseX + Math.sin(time * (attacking ? 10 : 2.7) + phase) * (attacking ? 0.38 : 0.1);
      else if (p.userData.kind === 'ring') { p.rotation.y += attacking ? 0.09 : 0.012; p.rotation.x += 0.004; }
      else if (p.userData.kind === 'orbit') {
        const a = time * (attacking ? 2.6 : 0.65) + phase;
        p.position.x = Math.cos(a) * (boss ? 0.95 : 0.83);
        p.position.z = Math.sin(a) * (boss ? 0.95 : 0.83);
        p.rotation.y += 0.025;
      } else if (p.userData.kind === 'tail') p.rotation.z = Math.sin(time * 2.2) * 0.22;
    }
  };
  return g;
}

/* ---------------------------------------------------------- 2–3 秒屬性技能 */
export function createElementEffect(root, element, boss = false) {
  const cfg = ELEMENTS[element];
  const duration = boss ? 2.8 : 2.4;
  const g = new THREE.Group(); g.name = `FX_${element}`;
  const color = new THREE.Color(cfg.color);
  const fxMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const softMat = fxMat.clone(); softMat.opacity = 0.25;
  const ring = addMesh(g, new THREE.TorusGeometry(0.72, boss ? 0.055 : 0.035, 8, 48), fxMat, [0, 0.07, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  const ring2 = addMesh(g, new THREE.TorusGeometry(0.48, 0.025, 7, 40), softMat, [0, 0.13, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  const beam = addMesh(g, new THREE.CylinderGeometry(boss ? 0.34 : 0.22, 0.58, 2.8, 24, 1, true), softMat, [0, 1.35, 0]);
  const count = boss ? 42 : 30;
  const particleGeo = element === 'ice' ? new THREE.OctahedronGeometry(0.09, 0)
    : element === 'earth' ? new THREE.DodecahedronGeometry(0.09, 0)
      : new THREE.SphereGeometry(0.055, 7, 5);
  const particles = [];
  for (let i = 0; i < count; i++) {
    const a = i * 2.399963229728653;
    const p = addMesh(g, particleGeo, fxMat, [0, 0.2, 0]);
    p.userData.angle = a; p.userData.radius = 0.25 + (i % 9) * 0.085;
    p.userData.speed = 0.7 + (i % 7) * 0.12; p.userData.offset = (i % 10) / 10;
    p.castShadow = false; p.receiveShadow = false; particles.push(p);
  }
  const light = new THREE.PointLight(color, 0, boss ? 5.5 : 3.8, 2);
  light.position.set(0, 1.0, 0); g.add(light);
  root.add(g);
  let disposed = false;
  return {
    group: g, duration, element,
    update(elapsed) {
      const t = Math.min(elapsed, duration), p = t / duration;
      const fade = Math.sin(Math.min(1, p) * Math.PI);
      fxMat.opacity = 0.88 * fade; softMat.opacity = 0.28 * fade;
      ring.scale.setScalar(0.35 + p * (boss ? 3.2 : 2.4)); ring.rotation.z = t * 1.8;
      ring2.scale.setScalar(0.5 + p * 2.0); ring2.rotation.z = -t * 2.6;
      beam.scale.set(0.35 + fade * 0.85, 0.25 + fade, 0.35 + fade * 0.85);
      beam.rotation.y = t * 1.4; light.intensity = fade * (boss ? 24 : 14);
      for (const part of particles) {
        const d = part.userData;
        const local = (p * d.speed + d.offset) % 1;
        let radius = d.radius * (0.4 + p * 2.0), y = 0.15 + local * 2.1;
        if (element === 'dark') radius = d.radius * (2.2 - p * 1.8);
        if (element === 'earth') y = 0.08 + Math.sin(local * Math.PI) * 0.65;
        if (element === 'ice') y = 0.18 + d.offset * 1.8;
        if (element === 'poison') y = 0.12 + local * 1.25;
        const a = d.angle + t * (element === 'wind' ? 6 : 1.6) * d.speed;
        part.position.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
        part.rotation.set(a, a * 0.7, t * 2);
        part.scale.setScalar((0.4 + fade * 1.25) * (element === 'ice' ? 1.6 : 1));
      }
      return elapsed < duration;
    },
    dispose() { if (disposed) return; disposed = true; root.remove(g); disposeGroup(g); },
  };
}

export function playElementAudio(ctx, destination, element, boss = false) {
  if (!ctx || !destination) return;
  const cfg = {
    light: [520, 780, 1040], earth: [72, 96, 130], fire: [130, 196, 260], ice: [880, 1174, 1568],
    wind: [260, 390, 520], dark: [82, 123, 164], poison: [180, 226, 302],
  }[element] || [220, 330, 440];
  const now = ctx.currentTime, duration = boss ? 2.8 : 2.4;
  const master = ctx.createGain(); master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(boss ? 0.24 : 0.17, now + 0.08);
  master.gain.setValueAtTime(boss ? 0.24 : 0.17, now + duration * 0.55);
  master.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  master.connect(destination);
  cfg.forEach((freq, i) => {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = element === 'light' || element === 'ice' ? 'sine' : element === 'dark' || element === 'earth' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(freq, now + i * 0.06);
    osc.frequency.exponentialRampToValueAtTime(Math.max(35, freq * (element === 'dark' ? 0.45 : 1.6)), now + duration * 0.8);
    gain.gain.value = 0.22 / (i + 1);
    osc.connect(gain); gain.connect(master); osc.start(now + i * 0.06); osc.stop(now + duration);
  });
  const frames = Math.floor(ctx.sampleRate * duration), buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < frames; i++) {
    const white = Math.random() * 2 - 1;
    last = last * 0.93 + white * 0.07;
    data[i] = (element === 'wind' || element === 'poison' ? last : white) * (1 - i / frames);
  }
  const noise = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), ng = ctx.createGain();
  noise.buffer = buffer; filter.type = element === 'earth' || element === 'dark' ? 'lowpass' : 'bandpass';
  filter.frequency.value = element === 'ice' || element === 'light' ? 2800 : element === 'earth' ? 240 : 900;
  ng.gain.value = element === 'wind' ? 0.65 : 0.25;
  noise.connect(filter); filter.connect(ng); ng.connect(master); noise.start(now); noise.stop(now + duration);
}
