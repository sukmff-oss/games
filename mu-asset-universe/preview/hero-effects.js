import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { clone as cloneSkeleton } from './vendor/utils/SkeletonUtils.js';

const CAT_MODEL_URL = new URL('../assets/boss-black-cat/model.glb', import.meta.url).href;

const FORWARD = new THREE.Vector3(0, 0, 1);
const CLASS_COLORS = {
  swordsman: '#ffb45e', mage: '#70c8ff', archer: '#75f2b0',
  magicword: '#c184ff', priest: '#ffe59a', gunner: '#d58aff',
};
const BOSS_STYLES = {
  'purple-bat': { name: '紫翼音波・蝙蝠旋陣', colors: ['#b98aff', '#70f2d0'] },
  'ember-dragon': { name: '燼翼龍息・隕火', colors: ['#ff7045', '#ffd06a'] },
  'moss-golem': { name: '地裂岩崩・藤蔓', colors: ['#c69a62', '#83d76c'] },
  'green-slime': { name: '酸液彈・毒沼', colors: ['#a8ef52', '#4ed39a'] },
  'mushroom-sprite': { name: '孢子彈幕・毒霧', colors: ['#d4ef72', '#df91ff'] },
  'flame-boar': { name: '火焰衝鋒・熔岩裂地', colors: ['#ff633d', '#e8aa58'] },
  goblin: { name: '風刃旋斬', colors: ['#74edc2', '#d8fff1'] },
  'skeleton-warrior': { name: '亡靈貫矛', colors: ['#a879ff', '#d9c5ff'] },
  'pink-rabbit': { name: '聖光星彈', colors: ['#ffe89a', '#ffabd2'] },
  cyclops: { name: '魔眼冰晶光束', colors: ['#75d9ff', '#d8f6ff'] },
  mimic: { name: '金幣漩渦・吞噬咬合', colors: ['#ffd05e', '#a879ff'] },
  'black-cat': { name: '夜影突進・交叉爪光', colors: ['#a879ff', '#74edc2'] },
};

function glow(color, opacity = 0.9, name = '攻擊特效 · 流光') {
  const m = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide,
  });
  m.name = name;
  return m;
}

function mesh(parent, geometry, material, position = [0, 0, 0]) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...position);
  m.castShadow = false;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

function disposeGroup(group) {
  const geometries = new Set(), materials = new Set();
  group.traverse((o) => {
    // 黑貓克隆共用快取模型的幾何與材質，只移除克隆節點，不銷毀快取資源。
    if (o.geometry && !o.userData.sharedCatResource) geometries.add(o.geometry);
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m && !o.userData.sharedCatResource) materials.add(m);
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  group.removeFromParent();
}

/** 五職業攻擊外觀：只有武器／法術特效，絕不複製角色網格做殘影。 */
export class HeroCombatFX {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'MU_HeroCombatFX';
    scene.add(this.group);
    this.active = [];
    this.lastRoot = null;
    this.lastAnim = '';
    this.lastTime = 0;
    this.stats = {
      arrows: 0, bolts: 0, slashes: 0, impacts: 0, bossReleases: 0, bossImpacts: 0,
      catReleases: 0, summonedCats: 0, catImpacts: 0, catClawTargets: 0,
      homingBolts: 0, purpleExplosions: 0, ultimateSummons: 0,
      ultimateBites: 0, ultimateClaws: 0, ultimateStuns: 0, ultimateMeows: 0,
    };
    this.catSource = null;
    this.catPromise = null;
    this.generation = 0;
    this.actionReadyAt = new Map();
    this.defaultCooldowns = { attack: 2, skill1: 8, skill2: 15 };
    this.ultimateReadyAt = 0;
    this.ultimateCooldown = 60;
    this.clock = () => performance.now() / 1000;
    this.random = () => Math.random();
    this.onUltimateAttack = null;
  }

  reset() {
    this.generation++;
    for (const fx of this.active) this.removeEffect(fx);
    this.active = [];
    this.lastRoot = null;
    this.lastAnim = '';
    this.lastTime = 0;
    this.actionReadyAt.clear();
    this.ultimateReadyAt = 0;
  }

  actionCooldownDuration(anim, meta) {
    const explicit = meta?.beats?.[anim]?.cooldown;
    return Number.isFinite(explicit) ? explicit : (this.defaultCooldowns[anim] || 0);
  }

  startActionCooldown(anim, meta) {
    const duration = this.actionCooldownDuration(anim, meta);
    if (duration <= 0) return 0;
    const readyAt = this.clock() + duration;
    this.actionReadyAt.set(anim, readyAt);
    if (anim === 'skill3') this.ultimateReadyAt = readyAt;
    return duration;
  }

  getActionCooldown(anim) {
    const readyAt = Math.max(this.actionReadyAt.get(anim) || 0, anim === 'skill3' ? this.ultimateReadyAt : 0);
    return Math.max(0, readyAt - this.clock());
  }

  getUltimateCooldown() { return this.getActionCooldown('skill3'); }
  hasUltimate() { return this.active.some((fx) => fx.type === 'ultimate-cat'); }
  ultimateStatus() {
    const fx = this.active.find((entry) => entry.type === 'ultimate-cat');
    return fx ? { remaining: fx.group.userData.remaining || 0, phase: fx.group.userData.phase || '' }
      : { remaining: 0, phase: '' };
  }

  removeEffect(fx) {
    fx.cleanup?.();
    disposeGroup(fx.group);
  }

  hand(root, name) {
    root.updateWorldMatrix(true, true);
    const bone = root.getObjectByName(name);
    if (bone) return bone.getWorldPosition(new THREE.Vector3());
    return root.localToWorld(new THREE.Vector3(0, 1.1, 0.25));
  }

  target(root) {
    // 保留完整飛行距離，同時讓命中點留在三分之四視角的安全畫面內。
    return root.localToWorld(new THREE.Vector3(0, 1.02, 1.15));
  }

  add(group, duration, type, update, cleanup = null) {
    this.group.add(group);
    this.active.push({ group, duration, type, elapsed: 0, update, cleanup });
    return this.active[this.active.length - 1];
  }

  arrow(root, flight, weaponHand = 'handL') {
    const start = this.hand(root, weaponHand);
    const end = this.target(root);
    const direction = end.clone().sub(start).normalize();
    const g = new THREE.Group();
    g.name = '弓箭手 · 實體箭矢';
    const shaftMat = glow('#d9ffe9', 1, '弓箭手 · 箭桿流光');
    const headMat = glow('#75f2b0', 1, '弓箭手 · 箭頭');
    const shaft = mesh(g, new THREE.CylinderGeometry(0.011, 0.011, 0.38, 7), shaftMat);
    shaft.rotation.x = Math.PI / 2;
    const head = mesh(g, new THREE.ConeGeometry(0.035, 0.11, 7), headMat, [0, 0, 0.235]);
    head.rotation.x = Math.PI / 2;
    for (const side of [-1, 1]) {
      const feather = mesh(g, new THREE.BoxGeometry(0.055, 0.012, 0.075), headMat,
        [0, 0, -0.17 + side * 0.008]);
      feather.rotation.z = side * 0.45;
    }
    g.quaternion.setFromUnitVectors(FORWARD, direction);
    g.position.copy(start);
    this.stats.arrows++;
    this.add(g, Math.max(0.08, flight || 0.25), 'arrow', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      g.position.lerpVectors(start, end, p);
    });
  }

  bolt(root, cls, flight, weaponHand = 'handR') {
    const start = this.hand(root, weaponHand);
    const end = this.target(root);
    const color = CLASS_COLORS[cls] || '#ffffff';
    const g = new THREE.Group();
    g.name = cls === 'priest' ? '聖導師 · 聖光彈' : '秘法師 · 星詠法術彈';
    const coreMat = glow(color, 1, `${g.name} · 核心`);
    const shellMat = glow(color, 0.48, `${g.name} · 外環`);
    mesh(g, new THREE.IcosahedronGeometry(0.105, 1), coreMat);
    const ring = mesh(g, new THREE.TorusGeometry(0.18, 0.018, 7, 28), shellMat);
    const light = new THREE.PointLight(color, 3.5, 1.6, 2);
    g.add(light);
    g.position.copy(start);
    this.stats.bolts++;
    this.add(g, Math.max(0.10, flight || 0.25), 'bolt', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      g.position.lerpVectors(start, end, p);
      g.position.y += Math.sin(p * Math.PI) * 0.13;
      ring.rotation.x = p * Math.PI * 3;
      ring.rotation.y = p * Math.PI * 2;
      g.scale.setScalar(0.8 + Math.sin(p * Math.PI) * 0.45);
    });
  }

  slash(root, cls, combo) {
    const g = new THREE.Group();
    g.name = cls === 'magicword' ? '魔劍士 · 闇月斬' : cls === 'priest' ? '聖導師 · 聖杖光弧' : '劍士 · 聖殿斬光';
    const color = CLASS_COLORS[cls] || '#ffffff';
    const mat = glow(color, 0.95, `${g.name} · 斬擊光弧`);
    const arc = mesh(g, new THREE.TorusGeometry(0.50, 0.028, 7, 48, Math.PI * 1.22), mat);
    arc.rotation.z = (combo % 2 ? -0.35 : 0.65) + (combo % 2 ? Math.PI : 0);
    g.position.copy(root.localToWorld(new THREE.Vector3(0, 1.03, 0.35)));
    g.rotation.y = combo % 2 ? -0.32 : 0.25;
    this.stats.slashes++;
    this.add(g, 0.32, 'slash', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      g.scale.setScalar(0.58 + p * 0.72);
      g.rotation.z = (combo % 2 ? -1 : 1) * p * 0.65;
      mat.opacity = (1 - p) * 0.95;
    });
  }

  sweepSlash(root, combo = 0) {
    // Q 版劍士專用：斬光與右手的後拉、前劈同向，不在身前放空弧。
    const g = new THREE.Group();
    g.name = 'Q 版劍士 · 後起前落聖殿連斬';
    const color = '#ffb45e';
    const coreMat = glow('#fff1c7', .98, `${g.name} · 白金刃口`);
    const trailMat = glow(color, .72, `${g.name} · 琥珀拖光`);
    const outerMat = glow('#ff7048', .38, `${g.name} · 外層元素光`);
    const arcs = [
      mesh(g, new THREE.TorusGeometry(.48, .020, 7, 56, Math.PI * 1.28), coreMat),
      mesh(g, new THREE.TorusGeometry(.51, .042, 7, 56, Math.PI * 1.28), trailMat),
      mesh(g, new THREE.TorusGeometry(.56, .060, 7, 56, Math.PI * 1.28), outerMat),
    ];
    arcs[0].position.z = .025;
    arcs[2].position.z = -.025;
    const shards = [];
    for (let i = 0; i < 9; i++) {
      const a = i * Math.PI * 2 / 9;
      const shard = mesh(g, new THREE.OctahedronGeometry(.035 + (i % 3) * .008, 0), trailMat,
        [Math.cos(a) * .48, Math.sin(a) * .48, 0]);
      shard.rotation.z = a;
      shards.push(shard);
    }
    const light = new THREE.PointLight(color, 5.5, 2.4, 2);
    g.add(light);
    const rootQuat = root.getWorldQuaternion(new THREE.Quaternion());
    const local = new THREE.Vector3();
    const diagonal = combo % 2 ? -.32 : .32;
    this.stats.slashes++;
    this.add(g, .42, 'slash', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      const sweep = Math.min(1, p / .58);
      const eased = sweep * sweep * (3 - 2 * sweep);
      local.set((combo % 2 ? -.10 : .10), .88 + Math.sin(eased * Math.PI) * .16,
        -.65 + eased * 1.70);
      g.position.copy(root.localToWorld(local.clone()));
      g.quaternion.copy(rootQuat);
      g.rotateY(-.85 + eased * 1.18);
      g.rotateZ(-1.05 + eased * 1.45 + diagonal);
      g.scale.setScalar(.76 + Math.sin(eased * Math.PI) * .34);
      coreMat.opacity = (1 - p) * .98;
      trailMat.opacity = (1 - p) * .72;
      outerMat.opacity = (1 - p) * .38;
      light.intensity = (1 - p) * 5.5;
      for (let i = 0; i < shards.length; i++) {
        shards[i].position.z = (i - 4) * .035 - p * .12;
        shards[i].rotation.x = p * 5 + i;
      }
    });
  }

  cannon(root, flight, weaponHand = 'handL') {
    const start = this.hand(root, weaponHand);
    const end = this.target(root);
    const direction = end.clone().sub(start).normalize();
    const g = new THREE.Group();
    g.name = '星紫魔導砲 · 貫穿能量彈';
    const coreMat = glow('#8fe9ff', 1, '魔導砲 · 青藍核心');
    const shellMat = glow('#d58aff', 0.82, '魔導砲 · 星紫外環');
    const core = mesh(g, new THREE.CylinderGeometry(0.075, 0.115, 0.38, 16), coreMat);
    core.rotation.x = Math.PI / 2;
    const rings = [-0.15, 0, 0.15].map((z, i) => {
      const ring = mesh(g, new THREE.TorusGeometry(0.16 + i * 0.018, 0.016, 8, 36), shellMat, [0, 0, z]);
      ring.rotation.z = i * 0.55;
      return ring;
    });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      const shard = mesh(g, new THREE.OctahedronGeometry(0.045, 0), coreMat,
        [Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0]);
      shard.rotation.z = a;
    }
    const light = new THREE.PointLight('#b98cff', 5.2, 2.2, 2);
    g.add(light);
    g.quaternion.setFromUnitVectors(FORWARD, direction);
    g.position.copy(start);
    this.stats.bolts++;
    this.add(g, Math.max(0.16, flight || 0.3), 'bolt', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      g.position.lerpVectors(start, end, p);
      g.position.y += Math.sin(p * Math.PI) * 0.08;
      for (let i = 0; i < rings.length; i++) rings[i].rotation.z = p * Math.PI * (3 + i) + i * .55;
      g.scale.setScalar(0.82 + Math.sin(p * Math.PI) * 0.55);
      coreMat.opacity = 0.78 + Math.sin(p * Math.PI) * 0.22;
    });
  }

  skillAura(root, cls) {
    // Q 版技能加一層短暫元素法陣；只新增光效物件，不複製角色或蒙皮。
    const color = CLASS_COLORS[cls] || '#ffffff';
    const g = new THREE.Group();
    g.name = 'Q 版技能 · 元素環陣';
    const mat = glow(color, 0.78, `${g.name} · ${cls}`);
    const groundRing = mesh(g, new THREE.TorusGeometry(0.48, 0.018, 8, 64), mat, [0, -0.54, 0]);
    groundRing.rotation.x = Math.PI / 2;
    const verticalRing = mesh(g, new THREE.TorusGeometry(0.43, 0.014, 8, 56), mat);
    const shards = [];
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const shard = mesh(g, new THREE.OctahedronGeometry(0.045, 0), mat,
        [Math.cos(a) * 0.48, -0.50, Math.sin(a) * 0.48]);
      shard.rotation.z = a;
      shards.push(shard);
    }
    const light = new THREE.PointLight(color, 2.8, 2.2, 2);
    light.position.y = .1;
    g.add(light);
    g.position.copy(root.localToWorld(new THREE.Vector3(0, .65, 0)));
    this.add(g, 1.25, 'aura', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      groundRing.rotation.z = p * Math.PI * 2.4;
      verticalRing.rotation.y = p * Math.PI * 2;
      verticalRing.rotation.z = p * Math.PI * .8;
      for (let i = 0; i < shards.length; i++) shards[i].position.y = -.50 + Math.sin(p * Math.PI * 2 + i) * .07;
      g.scale.setScalar(0.88 + Math.sin(p * Math.PI) * .22);
      mat.opacity = (1 - p) * .78;
      light.intensity = (1 - p) * 2.8;
    });
  }

  impact(root, cls, bossKey = '', anim = '') {
    const g = new THREE.Group();
    const boss = BOSS_STYLES[bossKey];
    const heartImpact = bossKey === 'pink-rabbit' && anim === 'attack';
    g.name = heartImpact ? '紅心連舞 · 命中光圈' : (boss ? `${boss.name} · 命中光圈` : '攻擊命中 · 元素光圈');
    g.userData.bossKey = bossKey;
    const color = heartImpact ? '#ff3555' : (boss?.colors[0] || CLASS_COLORS[cls] || '#ffffff');
    const mat = glow(color, heartImpact ? .68 : 0.9, `${g.name} · ${bossKey || cls}`);
    if (heartImpact) mat.blending = THREE.NormalBlending;
    const ring = mesh(g, new THREE.TorusGeometry(heartImpact ? .16 : 0.20, heartImpact ? .018 : 0.025, 7, 32), mat);
    const core = mesh(g, new THREE.IcosahedronGeometry(heartImpact ? .07 : 0.10, 1), mat);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const shard = mesh(g, new THREE.OctahedronGeometry(0.045, 0), mat,
        [Math.cos(a) * 0.22, Math.sin(a) * 0.22, 0]);
      shard.rotation.z = a;
    }
    if (bossKey === 'flame-boar' && anim === 'skill') {
      // The baked root bone reaches +1.28 at 1.08s; the generic target would
      // otherwise remain behind the charging boar at its starting position.
      g.position.copy(root.localToWorld(new THREE.Vector3(0, 1.02, 1.28 + 1.15)));
    } else {
      g.position.copy(this.target(root));
    }
    this.stats.impacts++;
    if (boss) this.stats.bossImpacts++;
    this.add(g, 0.42, 'impact', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      ring.scale.setScalar(0.65 + p * (heartImpact ? 2.2 : 3.3));
      core.scale.setScalar(Math.max(0.01, 1.4 - p * 1.3));
      g.rotation.z = p * 0.8;
      mat.opacity = (1 - p) * (heartImpact ? .68 : 0.9);
    });
  }

  bossRelease(root, key, anim) {
    const style = BOSS_STYLES[key];
    if (!style) return;
    const skill = anim === 'skill';
    const duration = skill ? 1.42 : 0.62;
    const g = new THREE.Group();
    const attackName = key === 'pink-rabbit' && !skill ? '紅心連舞' : style.name;
    g.name = `${attackName} · ${skill ? '專屬招式' : '普通攻擊'}`;
    g.userData.bossKey = key;
    g.userData.bossAnim = anim;
    const mats = style.colors.map((color, i) => glow(color, .94 - i * .12, `${g.name} · 元素光 ${i + 1}`));
    const parts = [];
    const add = (geometry, material = 0, position = [0, 0, 0]) => {
      const part = mesh(g, geometry, mats[material], position);
      parts.push(part);
      return part;
    };
    const peakLight = key === 'flame-boar' && skill ? 3.4 : (skill ? 5.8 : 3.8);
    const light = new THREE.PointLight(style.colors[0], peakLight, 2.5, 2);
    light.position.set(0, .2, .45);
    g.add(light);
    g.position.copy(root.localToWorld(new THREE.Vector3(0, .64, .16)));
    g.quaternion.copy(root.getWorldQuaternion(new THREE.Quaternion()));
    let motion = () => {};

    if (key === 'purple-bat') {
      const rings = Array.from({ length: skill ? 6 : 3 }, (_, i) => {
        const ring = add(new THREE.TorusGeometry(.20 + i * .035, .013, 7, 40), i % 2, [0, 0, i * .08]);
        return ring;
      });
      const bats = Array.from({ length: skill ? 10 : 4 }, (_, i) => {
        const bat = add(new THREE.ConeGeometry(.055, .20, 3), i % 2);
        bat.scale.set(1.8, .55, 1);
        return bat;
      });
      motion = (p) => {
        rings.forEach((ring, i) => {
          ring.position.z = p * (1.0 + i * .08);
          ring.scale.setScalar(.55 + p * 1.45);
          ring.rotation.z = (i % 2 ? -1 : 1) * p * 2.2;
        });
        bats.forEach((bat, i) => {
          const a = i * Math.PI * 2 / bats.length + p * Math.PI * 3;
          const r = skill ? .38 + Math.sin(p * Math.PI) * .18 : .25;
          bat.position.set(Math.cos(a) * r, Math.sin(a * 2) * .15, .2 + Math.sin(a) * r + p * .55);
          bat.rotation.set(a, p * 5 + i, -a);
        });
      };
    } else if (key === 'ember-dragon') {
      const flames = Array.from({ length: skill ? 9 : 5 }, (_, i) => {
        const flame = add(new THREE.ConeGeometry(.07 + i * .012, .38, 9), i % 2, [0, 0, i * .12]);
        flame.rotation.x = Math.PI / 2;
        return flame;
      });
      const meteors = Array.from({ length: skill ? 7 : 0 }, (_, i) =>
        add(new THREE.IcosahedronGeometry(.075 + (i % 3) * .018, 0), i % 2));
      motion = (p) => {
        flames.forEach((flame, i) => {
          flame.position.set(Math.sin(p * 9 + i) * .10, Math.cos(p * 8 + i) * .07, p * (1.0 + i * .05));
          flame.scale.setScalar(.75 + Math.sin(p * Math.PI) * .7);
        });
        meteors.forEach((meteor, i) => {
          const a = i * Math.PI * 2 / meteors.length;
          meteor.position.set(Math.cos(a) * .48, .85 - p * 1.25, .65 + Math.sin(a) * .34 + p * .25);
          meteor.rotation.set(p * 7 + i, p * 5, a);
        });
      };
    } else if (key === 'moss-golem') {
      const rocks = Array.from({ length: skill ? 9 : 4 }, (_, i) =>
        add(new THREE.DodecahedronGeometry(.075 + (i % 3) * .018, 0), i % 2));
      const vines = Array.from({ length: skill ? 3 : 1 }, (_, i) => {
        const vine = add(new THREE.TorusGeometry(.28 + i * .10, .014, 6, 40), 1, [0, -.54, .70]);
        vine.rotation.x = Math.PI / 2;
        return vine;
      });
      motion = (p) => {
        rocks.forEach((rock, i) => {
          const a = i * Math.PI * 2 / rocks.length;
          rock.position.set(Math.cos(a) * (skill ? .48 : .16), skill ? -.38 + Math.sin(p * Math.PI) * .62 : Math.sin(a) * .12,
            skill ? .70 + Math.sin(a) * .42 : p * (1 + i * .12));
          rock.rotation.set(p * 4 + i, p * 3, a);
          rock.scale.y = skill ? .3 + Math.sin(p * Math.PI) * 1.8 : 1;
        });
        vines.forEach((vine, i) => { vine.rotation.z = p * (i + 1) * 1.7; vine.scale.setScalar(.5 + p); });
      };
    } else if (key === 'green-slime') {
      const pool = add(new THREE.CircleGeometry(skill ? .58 : .20, 40), 0, [0, -.55, skill ? .70 : .25]);
      pool.rotation.x = -Math.PI / 2;
      const drops = Array.from({ length: skill ? 18 : 6 }, (_, i) =>
        add(new THREE.SphereGeometry(.035 + (i % 4) * .009, 9, 7), i % 2));
      motion = (p) => {
        pool.scale.setScalar(.25 + p * 1.1);
        drops.forEach((drop, i) => {
          const a = i * 2.39996;
          if (skill) {
            const rise = (p * 1.4 + i / drops.length) % 1;
            drop.position.set(Math.cos(a) * .42, -.50 + rise * .72, .70 + Math.sin(a) * .34);
          } else {
            drop.position.set(Math.sin(i) * .10, Math.sin(p * Math.PI + i) * .08, p * (1 + i * .06));
          }
          drop.scale.setScalar(.6 + Math.sin(p * Math.PI) * .65);
        });
      };
    } else if (key === 'mushroom-sprite') {
      const spores = Array.from({ length: skill ? 24 : 8 }, (_, i) =>
        add(new THREE.IcosahedronGeometry(.025 + (i % 3) * .010, 1), i % 2));
      motion = (p) => {
        spores.forEach((spore, i) => {
          const a = i * 2.39996 + p * (skill ? 5 : 1);
          if (skill) {
            const r = .18 + (i % 5) * .07;
            spore.position.set(Math.cos(a) * r, -.35 + ((p + i / spores.length) % 1) * 1.05,
              .65 + Math.sin(a) * r);
          } else {
            spore.position.set(Math.sin(a) * .16, Math.cos(a) * .12, p * (1 + (i % 4) * .08));
          }
        });
      };
    } else if (key === 'flame-boar') {
      if (skill) {
        // 0.56–1.08s: a real root-bone dash is happening in the GLB.  These
        // world-space trails stay behind the charge instead of duplicating its mesh.
        mats[1].color.set('#ff9a38');
        g.userData.chargeSkill = true;
        g.userData.chargeDistance = 1.28;
        const flames = Array.from({ length: 14 }, (_, i) => {
          const flame = add(new THREE.ConeGeometry(.055 + (i % 3) * .012, .34 + (i % 4) * .06, 8), i % 2);
          flame.rotation.x = -Math.PI / 2;
          return flame;
        });
        const streaks = Array.from({ length: 16 }, (_, i) =>
          add(new THREE.BoxGeometry(.012 + (i % 2) * .008, .014, .48 + (i % 4) * .12), i % 2));
        const shockwaves = Array.from({ length: 3 }, (_, i) => {
          const ring = add(new THREE.TorusGeometry(.20 + i * .055, .018, 7, 42), i % 2, [0, -.54, 2.27]);
          ring.rotation.x = Math.PI / 2;
          return ring;
        });
        const cracks = Array.from({ length: 9 }, () =>
          add(new THREE.BoxGeometry(.028, .014, .56), 1, [0, -.55, 2.27]));
        const embers = Array.from({ length: 18 }, (_, i) =>
          add(new THREE.OctahedronGeometry(.026 + (i % 3) * .009, 0), i % 2));
        g.userData.speedStreaks = streaks.length;
        motion = (p) => {
          const dashP = Math.min(1, p / .36);
          const travel = 1.28 * dashP * dashP * (3 - 2 * dashP);
          const hitP = Math.max(0, Math.min(1, (p - .34) / .48));
          flames.forEach((flame, i) => {
            const lag = i * .085;
            flame.position.set(Math.sin(i * 2.1) * (.15 + (i % 3) * .035),
              -.12 + Math.cos(i * 1.7) * .13, travel - lag);
            const flare = Math.max(.08, 1 - lag / 1.35);
            flame.scale.set(flare, .75 + Math.sin(p * Math.PI) * .75, flare);
            flame.rotation.z = p * 4 + i;
          });
          streaks.forEach((streak, i) => {
            const lane = i % 8;
            streak.position.set(Math.sin(i * 2.4) * .40, -.18 + (i % 4) * .13,
              travel - lane * .19 + Math.floor(i / 8) * .07);
            streak.scale.z = .45 + Math.sin(Math.min(1, dashP) * Math.PI) * 1.8;
          });
          shockwaves.forEach((ring, i) => {
            const q = Math.max(0, Math.min(1, hitP * 1.35 - i * .12));
            ring.scale.setScalar(.12 + q * 3.0);
            ring.rotation.z = q * (i % 2 ? -1.4 : 1.4);
          });
          cracks.forEach((crack, i) => {
            const a = i * Math.PI * 2 / cracks.length;
            crack.position.set(Math.cos(a) * hitP * .48, -.55, 2.27 + Math.sin(a) * hitP * .48);
            crack.rotation.y = a;
            crack.scale.z = Math.max(.015, hitP * 1.55);
          });
          embers.forEach((ember, i) => {
            const a = i * 2.39996;
            const q = Math.max(0, Math.min(1, hitP * 1.25 - (i % 4) * .055));
            ember.position.set(Math.cos(a) * q * .65, -.40 + Math.sin(q * Math.PI) * (.38 + (i % 3) * .10),
              2.27 + Math.sin(a) * q * .65);
            ember.rotation.set(q * 7 + i, q * 5, a);
          });
          light.position.z = p < .34 ? travel + .25 : 2.27;
        };
      } else {
        const flames = Array.from({ length: 5 }, (_, i) => {
          const flame = add(new THREE.ConeGeometry(.065, .35, 8), 0, [0, 0, i * .09]);
          flame.rotation.x = Math.PI / 2;
          return flame;
        });
        const cracks = Array.from({ length: 3 }, () =>
          add(new THREE.BoxGeometry(.025, .012, .52), 1, [0, -.55, .65]));
        motion = (p) => {
          flames.forEach((flame, i) => {
            flame.position.set(Math.sin(i * 2.1) * .18, Math.cos(i) * .10, p * (1.1 + i * .04));
            flame.scale.setScalar(.7 + Math.sin(p * Math.PI) * .8);
          });
          cracks.forEach((crack, i) => {
            const a = i * Math.PI * 2 / cracks.length;
            crack.position.set(Math.cos(a) * p * .35, -.55, .65 + Math.sin(a) * p * .35);
            crack.rotation.y = a;
            crack.scale.z = Math.max(.02, p * 1.4);
          });
        };
      }
    } else if (key === 'goblin') {
      const blades = Array.from({ length: skill ? 10 : 4 }, (_, i) =>
        add(new THREE.TorusGeometry(.20 + (i % 3) * .035, .018, 7, 36, Math.PI * 1.15), i % 2));
      motion = (p) => {
        blades.forEach((blade, i) => {
          const a = i * Math.PI * 2 / blades.length + p * Math.PI * 4;
          if (skill) blade.position.set(Math.cos(a) * .43, Math.sin(a * 2) * .18, .58 + Math.sin(a) * .34);
          else blade.position.set(0, (i - 1.5) * .08, p * (1 + i * .1));
          blade.rotation.set(a * .3, p * 3 + i, a);
          blade.scale.setScalar(.65 + Math.sin(p * Math.PI) * .6);
        });
      };
    } else if (key === 'skeleton-warrior') {
      // A real spear-shaped projectile leaves the visible right fist.  The exported
      // socket follows handR but sits at the mesh fist, below the joint's head.
      root.updateWorldMatrix(true, true);
      const socket = root.getObjectByName('spearSocketR');
      g.position.copy(socket ? socket.getWorldPosition(new THREE.Vector3()) : this.hand(root, 'handR'));
      g.userData.spearSocket = socket ? 'spearSocketR' : '';
      const launch = add(new THREE.TorusGeometry(.12, .014, 7, 30), 1, [0, 0, -.04]);
      launch.name = '亡靈貫矛 · 單手發射環';
      const count = skill ? 3 : 1;
      const spears = Array.from({ length: count }, (_, i) => {
        const spear = new THREE.Group();
        spear.name = `亡靈貫矛 · 飛矛 ${i + 1}`;
        spear.userData.isSpear = true;
        g.add(spear);
        const shaft = mesh(spear, new THREE.CylinderGeometry(.014, .014, .62, 8), mats[0]);
        shaft.rotation.x = Math.PI / 2;
        const tip = mesh(spear, new THREE.ConeGeometry(.055, .22, 8), mats[1], [0, 0, .41]);
        tip.rotation.x = Math.PI / 2;
        const tail = mesh(spear, new THREE.ConeGeometry(.035, .15, 6), mats[0], [0, 0, -.37]);
        tail.rotation.x = -Math.PI / 2;
        const glowRing = mesh(spear, new THREE.TorusGeometry(.10, .012, 7, 28), mats[1], [0, 0, -.25]);
        glowRing.rotation.z = i * .5;
        return spear;
      });
      g.userData.spearHand = 'handR';
      g.userData.spearCount = count;
      motion = (p) => {
        launch.rotation.z = p * 2.4;
        launch.scale.setScalar(.45 + Math.sin(p * Math.PI) * 1.35);
        spears.forEach((spear, i) => {
          const flight = skill ? Math.max(0, Math.min(1, p * 1.28 - i * .10)) : p;
          spear.position.set((i - (count - 1) / 2) * .14, flight * .34,
            flight * (1.10 + i * .08));
          spear.rotation.z = Math.sin(flight * Math.PI) * .10 * (i - (count - 1) / 2);
          spear.scale.setScalar(.82 + Math.sin(flight * Math.PI) * .28);
        });
      };
    } else if (key === 'pink-rabbit' && !skill) {
      // Each beat emits a small volley from the jumping chest.  Ten exported beats
      // over three seconds make a continuous stream without moving old projectiles.
      mats[0].color.set('#ff2448'); mats[1].color.set('#ff7185');
      mats.forEach((mat) => { mat.blending = THREE.NormalBlending; });
      light.color.set('#ff3555');
      const chest = root.getObjectByName('chest');
      g.position.copy(chest ? chest.getWorldPosition(new THREE.Vector3()) : this.target(root));
      g.position.z += .28;
      const hearts = Array.from({ length: 3 }, (_, i) => {
        const shape = new THREE.Shape();
        for (let j = 0; j <= 32; j++) {
          const t = j / 32 * Math.PI * 2;
          const x = 16 * Math.sin(t) ** 3 / 18;
          const y = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 18;
          if (j === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
        }
        const geometry = new THREE.ExtrudeGeometry(shape, {
          depth: .025, bevelEnabled: true, bevelSegments: 1, bevelSize: .008, bevelThickness: .008,
        });
        geometry.center();
        const heart = mesh(g, geometry, mats[i % 2]);
        heart.name = `紅心連舞 · 紅色愛心 ${i + 1}`;
        heart.userData.isHeart = true;
        return heart;
      });
      g.userData.heartCount = hearts.length;
      g.userData.heartColor = '#ff2448';
      motion = (p) => {
        hearts.forEach((heart, i) => {
          const flight = Math.max(0, Math.min(1, p * 1.35 - i * .10));
          heart.visible = flight > .001 && flight < .999;
          heart.position.set((i - 1) * .14, flight * .24 + Math.sin(flight * Math.PI) * .05,
            flight * (.90 + i * .12));
          heart.rotation.z = (i - 1) * .12 + Math.sin(flight * Math.PI * 2) * .08;
          heart.scale.setScalar(.14 * Math.sin(flight * Math.PI));
        });
      };
    } else if (key === 'pink-rabbit') {
      const stars = Array.from({ length: skill ? 14 : 5 }, (_, i) =>
        add(new THREE.OctahedronGeometry(.045 + (i % 3) * .009, 0), i % 2));
      const halo = add(new THREE.TorusGeometry(.36, .018, 8, 48), 0, [0, 0, .45]);
      motion = (p) => {
        stars.forEach((star, i) => {
          const a = i * Math.PI * 2 / stars.length + p * (skill ? 6 : 1);
          if (skill) star.position.set(Math.cos(a) * .46, Math.sin(a * 2) * .30, .65 + Math.sin(a) * .36);
          else star.position.set(Math.sin(a) * .10, Math.cos(a) * .10, p * (1 + i * .08));
          star.rotation.set(p * 5 + i, p * 4, a);
          star.scale.setScalar(.6 + Math.sin(p * Math.PI) * .8);
        });
        halo.position.z = .35 + p * .6;
        halo.scale.setScalar(.5 + p * 1.4);
        halo.rotation.z = p * 2;
      };
    } else if (key === 'cyclops') {
      const beam = add(new THREE.CylinderGeometry(skill ? .055 : .032, skill ? .10 : .06, 1.35, 12), 0, [0, 0, .68]);
      beam.rotation.x = Math.PI / 2;
      const crystals = Array.from({ length: skill ? 12 : 5 }, (_, i) =>
        add(new THREE.OctahedronGeometry(.04 + (i % 3) * .012, 0), 1));
      motion = (p) => {
        beam.scale.y = Math.max(.05, p * 1.15);
        beam.position.z = p * .68;
        beam.scale.x = beam.scale.z = .5 + Math.sin(p * Math.PI) * .8;
        crystals.forEach((crystal, i) => {
          const a = i * Math.PI * 2 / crystals.length + p * 3;
          crystal.position.set(Math.cos(a) * .18, Math.sin(a) * .18, p * (1 + (i % 4) * .1));
          crystal.rotation.set(a, p * 4 + i, p * 2);
        });
      };
    } else if (key === 'mimic') {
      const coins = Array.from({ length: skill ? 22 : 7 }, (_, i) => {
        const coin = add(new THREE.CylinderGeometry(.045, .045, .012, 16), i % 3 === 0 ? 1 : 0);
        coin.rotation.x = Math.PI / 2;
        return coin;
      });
      const jaws = [-1, 1].map((side) => add(new THREE.TorusGeometry(.30, .035, 7, 36, Math.PI), 1, [0, side * .15, .85]));
      motion = (p) => {
        coins.forEach((coin, i) => {
          const a = i * 2.39996 + p * (skill ? 9 : 2);
          const r = skill ? .16 + (i % 6) * .055 : .13;
          coin.position.set(Math.cos(a) * r, Math.sin(a) * r, skill ? .55 + ((p + i / coins.length) % 1) * .65 : p * (1 + i * .04));
          coin.rotation.set(p * 8 + i, a, p * 5);
        });
        jaws.forEach((jaw, i) => {
          jaw.rotation.z = (i ? Math.PI : 0) + (i ? -1 : 1) * Math.sin(p * Math.PI * 3) * .65;
          jaw.scale.setScalar(.7 + Math.sin(p * Math.PI) * .45);
        });
      };
    } else if (key === 'black-cat') {
      const claws = Array.from({ length: skill ? 8 : 4 }, (_, i) =>
        add(new THREE.TorusGeometry(.25 + (i % 2) * .04, .018, 7, 38, Math.PI * .85), i % 2));
      const streaks = Array.from({ length: skill ? 7 : 3 }, (_, i) =>
        add(new THREE.BoxGeometry(.018, .018, .45), i % 2, [0, 0, .3]));
      motion = (p) => {
        claws.forEach((claw, i) => {
          const side = i % 2 ? -1 : 1;
          claw.position.set(side * (i % 4) * .055, (i - claws.length / 2) * .045, p * (1 + i * .05));
          claw.rotation.set(.15 * i, side * .35, side * (-.9 + p * 1.8));
          claw.scale.setScalar(.65 + Math.sin(p * Math.PI) * .55);
        });
        streaks.forEach((streak, i) => {
          streak.position.set(Math.sin(i * 2.4) * .28, Math.cos(i) * .18, p * (1.1 + i * .06));
          streak.scale.z = .4 + Math.sin(p * Math.PI) * 1.2;
        });
      };
    }

    this.stats.bossReleases++;
    this.add(g, duration, skill ? 'boss-skill' : 'boss-attack', (fx) => {
      const p = Math.min(1, fx.elapsed / fx.duration);
      motion(p);
      mats.forEach((mat, i) => {
        const peak = key === 'flame-boar' && skill ? (.76 - i * .18) : (.94 - i * .12);
        mat.opacity = (1 - p) * peak;
      });
      light.intensity = (1 - p) * peakLight;
    });
  }

  purpleHoming(root, flight = .55) {
    const start = this.hand(root, 'handR');
    const end = root.localToWorld(new THREE.Vector3(0, 1.02, 3));
    const g = new THREE.Group();
    g.name = '暗黑版EVA · 紫夜追蹤彈三米爆裂';
    Object.assign(g.userData, {
      homing: true, singleTarget: true, attackRange: 3,
      startPosition: start.toArray(), targetPosition: end.toArray(),
      flightDuration: flight, exploded: false,
    });
    const orb = new THREE.Group();
    orb.name = '紫色發光圓球 · 單體追蹤';
    const coreMat = glow('#f1d8ff', .98, '紫夜追蹤彈 · 白紫核心');
    const shellMat = glow('#a548ff', .72, '紫夜追蹤彈 · 夜紫外殼');
    const outerMat = glow('#6728c9', .42, '紫夜追蹤彈 · 外層光暈');
    mesh(orb, new THREE.IcosahedronGeometry(.095, 2), coreMat);
    mesh(orb, new THREE.IcosahedronGeometry(.155, 2), shellMat);
    const ringA = mesh(orb, new THREE.TorusGeometry(.20, .012, 7, 42), outerMat);
    const ringB = mesh(orb, new THREE.TorusGeometry(.16, .009, 7, 36), shellMat);
    ringB.rotation.x = Math.PI / 2;
    const light = new THREE.PointLight('#b15cff', 6.0, 2.4, 2);
    orb.add(light);
    orb.position.copy(start);
    g.add(orb);
    const trails = Array.from({ length: 9 }, (_, i) => {
      const trail = mesh(g, new THREE.IcosahedronGeometry(.055 - i * .0035, 1), i % 3 ? shellMat : coreMat);
      trail.position.copy(start);
      return trail;
    });
    const history = [];
    const target = new THREE.Group();
    target.name = '三米敵人 · 單體追蹤目標';
    target.position.copy(end);
    const targetMat = glow('#c385ff', .48, '三米單體目標 · 追蹤法陣');
    const targetRing = mesh(target, new THREE.TorusGeometry(.19, .011, 7, 40), targetMat);
    targetRing.rotation.x = Math.PI / 2;
    g.add(target);

    const blast = new THREE.Group();
    blast.name = '紫夜追蹤彈 · 命中爆炸';
    blast.position.copy(end);
    const blastCore = mesh(blast, new THREE.IcosahedronGeometry(.13, 1), coreMat);
    const blastRing = mesh(blast, new THREE.TorusGeometry(.20, .026, 8, 48), shellMat);
    const blastRingGround = mesh(blast, new THREE.TorusGeometry(.22, .016, 7, 44), outerMat);
    blastRingGround.rotation.x = Math.PI / 2;
    const shards = Array.from({ length: 14 }, (_, i) => {
      const a = i * Math.PI * 2 / 14;
      const shard = mesh(blast, new THREE.OctahedronGeometry(.035 + (i % 3) * .009, 0), i % 2 ? shellMat : coreMat);
      shard.userData.direction = [Math.cos(a), .25 + (i % 4) * .12, Math.sin(a)];
      return shard;
    });
    const blastLight = new THREE.PointLight('#c874ff', 0, 3.0, 2);
    blast.add(blastLight);
    blast.visible = false;
    g.add(blast);
    this.stats.homingBolts++;
    this.stats.bolts++;
    const duration = flight + .18;
    this.add(g, duration, 'purple-homing', (fx) => {
      const p = Math.min(1, fx.elapsed / flight);
      const eased = p * p * (3 - 2 * p);
      const movingTarget = end.clone();
      movingTarget.x += Math.sin(p * Math.PI * 2) * .13 * (1 - p);
      movingTarget.y += Math.sin(p * Math.PI) * .08;
      target.position.copy(movingTarget);
      targetRing.rotation.z = fx.elapsed * 4.5;
      orb.position.lerpVectors(start, movingTarget, eased);
      orb.position.y += Math.sin(p * Math.PI) * .32;
      orb.position.x += Math.sin(p * Math.PI * 2) * .10 * (1 - p);
      orb.scale.setScalar(.85 + Math.sin(p * Math.PI) * .38);
      ringA.rotation.set(fx.elapsed * 5.2, fx.elapsed * 3.7, fx.elapsed * 4.1);
      ringB.rotation.z = -fx.elapsed * 6.0;
      g.userData.currentPosition = orb.position.toArray();
      g.userData.homingError = orb.position.distanceTo(movingTarget);
      history.unshift(orb.position.clone());
      if (history.length > 36) history.pop();
      trails.forEach((trail, i) => {
        trail.visible = p < 1;
        trail.position.copy(history[Math.min(history.length - 1, (i + 1) * 3)] || start);
        trail.scale.setScalar(Math.max(.08, 1 - i * .09));
      });
      if (p >= 1) {
        orb.visible = false;
        blast.visible = true;
        if (!g.userData.exploded) {
          g.userData.exploded = true;
          this.stats.purpleExplosions++;
          this.stats.impacts++;
        }
        const q = Math.min(1, (fx.elapsed - flight) / .18);
        blastCore.scale.setScalar(Math.max(.02, 1.6 - q * 1.5));
        blastRing.scale.setScalar(.5 + q * 3.3);
        blastRingGround.scale.setScalar(.4 + q * 3.8);
        blastRing.rotation.z = q * 2.4;
        blastRingGround.rotation.z = -q * 2.0;
        shards.forEach((shard, i) => {
          const d = shard.userData.direction;
          shard.position.set(d[0] * q * .58, d[1] * q * .45, d[2] * q * .58);
          shard.rotation.set(q * 6 + i, q * 4, q * 5);
          shard.scale.setScalar(Math.max(.02, 1 - q));
        });
        blastLight.intensity = Math.sin(q * Math.PI) * 8;
        targetMat.opacity = (1 - q) * .48;
      }
    });
  }

  characterHeight(root) {
    root.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry?.attributes?.position) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
    });
    if (box.isEmpty()) box.setFromObject(root);
    return Math.max(.001, box.getSize(new THREE.Vector3()).y);
  }

  sampleUltimateActor(actor, t, bite, local, runDuration) {
    // 每幀先還原整副骨架的基準姿勢，再取樣三轉專用安全軌道；未參與招式的骨骼不會殘留走路或上一招姿勢。
    if (actor.restPose) for (const pose of actor.restPose.values()) {
      pose.bone.position.copy(pose.position);
      pose.bone.quaternion.copy(pose.quaternion);
      pose.bone.scale.copy(pose.scale);
    }
    const delta = Math.max(0, t - actor.lastMixerTime);
    actor.mixer.update(delta);
    actor.lastMixerTime = t;
    const head = actor.model.getObjectByName('head');
    const pawUpper = actor.model.getObjectByName('frontUpperR');
    const pawLower = actor.model.getObjectByName('frontLowerR');
    const pawUpperL = actor.model.getObjectByName('frontUpperL');
    const pawLowerL = actor.model.getObjectByName('frontLowerL');
    let bodyTwist = 0;
    for (const name of ['root', 'spine', 'chest', 'neck', 'tail1', 'tail2', 'tail3']) {
      const bone = actor.model.getObjectByName(name);
      const rest = actor.restPose?.get(name);
      if (bone && rest) bodyTwist = Math.max(bodyTwist, bone.quaternion.angleTo(rest.quaternion));
    }
    const attackP = Math.max(0, Math.min(1, (local - runDuration) / (3 - runDuration)));
    const headSway = bite && local >= runDuration ? Math.sin(attackP * Math.PI * 6) * .38 : 0;
    let pawRaise = 0;
    if (!bite && local >= runDuration) {
      if (attackP < .38) {
        const q = attackP / .38;
        pawRaise = q * q * (3 - 2 * q);
      } else if (attackP < .62) pawRaise = 1;
      else pawRaise = Math.max(0, 1 - (attackP - .62) / .20);
    }
    const rotateInHolderSpace = (bone, axis, angle) => {
      if (!bone || Math.abs(angle) < 1e-6) return;
      actor.holder.updateWorldMatrix(true, false);
      bone.parent.updateWorldMatrix(true, false);
      const holderQ = actor.holder.getWorldQuaternion(new THREE.Quaternion());
      const parentQ = bone.parent.getWorldQuaternion(new THREE.Quaternion());
      const axisWorld = axis.clone().applyQuaternion(holderQ);
      const axisParent = axisWorld.applyQuaternion(parentQ.invert()).normalize();
      bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axisParent, angle));
    };
    rotateInHolderSpace(head, new THREE.Vector3(0, 1, 0), headSway);
    // 三轉不讀取原 skill 的腳部旋轉；雙前腳從同一基準姿勢對稱抬起，避免蒙皮被疊加扭轉。
    rotateInHolderSpace(pawUpper, new THREE.Vector3(1, 0, 0), -pawRaise * .42);
    rotateInHolderSpace(pawLower, new THREE.Vector3(1, 0, 0), pawRaise * .16);
    rotateInHolderSpace(pawUpperL, new THREE.Vector3(1, 0, 0), -pawRaise * .42);
    rotateInHolderSpace(pawLowerL, new THREE.Vector3(1, 0, 0), pawRaise * .16);
    actor.model.updateMatrixWorld(true);
    Object.assign(actor.holder.userData, {
      headBone: 'head', pawBones: ['frontUpperR', 'frontLowerR', 'frontUpperL', 'frontLowerL'],
      headSway, pawRaise, bodyTwist, biteAttackProgress: bite ? attackP : 0,
      clawAttackProgress: bite ? 0 : attackP,
      frontPawHeight: actor.model.getObjectByName('frontFootR')?.getWorldPosition(new THREE.Vector3()).y || 0,
      frontPawHeightRight: actor.model.getObjectByName('frontFootR')?.getWorldPosition(new THREE.Vector3()).y || 0,
      frontPawHeightLeft: actor.model.getObjectByName('frontFootL')?.getWorldPosition(new THREE.Vector3()).y || 0,
    });
  }

  buildUltimateCat(root, source) {
    const g = new THREE.Group();
    g.name = '暗黑版EVA · 終極黑貓十五秒撕咬裂爪鎮域';
    g.position.copy(root.getWorldPosition(new THREE.Vector3()));
    g.quaternion.copy(root.getWorldQuaternion(new THREE.Quaternion()));
    const height = this.characterHeight(root);
    const desiredHeight = height * 2;
    const actor = this.makeCatActor(source, 'ultimate', 0, 0, desiredHeight);
    actor.basePosition = new THREE.Vector3(-.82, .015, -.72);
    actor.roamPosition = actor.basePosition.clone();
    actor.roamHistory = [];
    actor.holder.position.copy(actor.basePosition);
    actor.holder.rotation.y = 0;
    actor.holder.name = '暗黑版EVA · 終極黑貓BOSS（人物兩倍高）';
    Object.assign(actor.holder.userData, {
      ultimateBoss: true, characterHeight: height, requestedHeight: desiredHeight,
      heightMultiplier: 2, attackRange: 3, summonDuration: 15,
      biteDuration: 3, clawDuration: 3, stunDuration: 1,
      randomRoam: true, roamDirections: ['up', 'down', 'left', 'right'],
    });
    g.add(actor.holder);
    const violet = glow('#a74fff', .68, '終極黑貓 · 夜紫主光');
    const cyan = glow('#66d9ff', .70, '終極黑貓 · 星藍刃光');
    const white = glow('#f4eaff', .92, '終極黑貓 · 白金爪芯');
    const rangeMat = glow('#8b4de8', .13, '終極黑貓 · 三米領域');
    const range = mesh(g, new THREE.TorusGeometry(3, .016, 8, 128), rangeMat, [0, .018, 0]);
    range.rotation.x = Math.PI / 2;
    range.name = '終極黑貓 · 三米攻擊領域';
    const portal = mesh(g, new THREE.TorusGeometry(.60, .026, 8, 72), violet, [actor.basePosition.x, .025, actor.basePosition.z]);
    portal.rotation.x = Math.PI / 2;
    const portalInner = mesh(g, new THREE.TorusGeometry(.42, .015, 7, 60), cyan, [actor.basePosition.x, .035, actor.basePosition.z]);
    portalInner.rotation.x = Math.PI / 2;
    const light = new THREE.PointLight('#a55bff', 5.5, 5.0, 2);
    light.position.set(-.4, 1.5, .6);
    g.add(light);
    const summonPillars = Array.from({ length: 12 }, (_, i) => {
      const a = i * Math.PI * 2 / 12;
      const pillar = mesh(g, new THREE.ConeGeometry(.035, .65 + (i % 3) * .15, 6), i % 2 ? violet : cyan,
        [actor.basePosition.x + Math.cos(a) * .62, .32, actor.basePosition.z + Math.sin(a) * .62]);
      pillar.rotation.z = Math.cos(a) * .25;
      return pillar;
    });
    const runTrails = Array.from({ length: 10 }, (_, i) => {
      const trail = mesh(g, new THREE.BoxGeometry(.014 + (i % 2) * .006, .018, .30 + i * .035), i % 3 ? violet : cyan);
      trail.name = `終極黑貓 · 跑位速度線 ${i + 1}`;
      trail.visible = false;
      return trail;
    });

    const clawShape = new THREE.Shape();
    clawShape.moveTo(-.016, -.34);
    clawShape.quadraticCurveTo(-.09, -.03, -.024, .35);
    clawShape.lineTo(.026, .39);
    clawShape.quadraticCurveTo(.018, .01, .038, -.31);
    clawShape.closePath();
    const clawGeometry = new THREE.ShapeGeometry(clawShape, 6);
    const targets = Array.from({ length: 3 }, (_, targetIndex) => {
      const group = new THREE.Group();
      group.name = `終極黑貓 · 三米目標 ${targetIndex + 1}`;
      Object.assign(group.userData, { ultimateTarget: targetIndex + 1, attackRange: 3 });
      const marks = [];
      for (let j = 0; j < 3; j++) {
        const outer = mesh(group, clawGeometry, j % 2 ? cyan : violet, [(j - 1) * .14, 0, -.008]);
        outer.rotation.z = -.48;
        outer.scale.set(1.6, 1.12, 1);
        const core = mesh(group, clawGeometry, white, [(j - 1) * .14, 0, .008]);
        core.rotation.z = -.48;
        core.scale.set(.72, 1, 1);
        core.userData.clawCore = true;
        marks.push({ outer, core });
      }
      const biteRing = mesh(group, new THREE.TorusGeometry(.24, .025, 8, 44), violet, [0, 0, .02]);
      const stun = new THREE.Group();
      stun.name = `目標 ${targetIndex + 1} · 隨機暈眩一秒`;
      stun.position.y = .66;
      const stunRing = mesh(stun, new THREE.TorusGeometry(.20, .014, 7, 36), cyan);
      stunRing.rotation.x = Math.PI / 2;
      const stars = Array.from({ length: 3 }, (_, i) => mesh(stun, new THREE.OctahedronGeometry(.05, 0), white));
      stun.visible = false;
      group.add(stun);
      group.visible = false;
      g.add(group);
      return { group, marks, biteRing, stun, stunRing, stars, targetIndex };
    });

    Object.assign(g.userData, {
      ultimateEffect: true, characterHeight: height, catHeight: desiredHeight,
      heightMultiplier: 2, summonDuration: 15, cooldown: 60,
      attackRange: 3, biteDuration: 3, clawDuration: 3, stunDuration: 1,
      targetCount: 3, clawMarksPerTarget: 3, remaining: 15, phase: '撕咬（3 秒）',
      randomRoam: true, roamDirections: ['up', 'down', 'left', 'right'],
      roamHistory: actor.roamHistory, stunTarget: 0, stunWindows: [],
    });
    const directions = [
      { key: 'up', label: '上', vector: new THREE.Vector3(0, 0, 1) },
      { key: 'down', label: '下', vector: new THREE.Vector3(0, 0, -1) },
      { key: 'left', label: '左', vector: new THREE.Vector3(-1, 0, 0) },
      { key: 'right', label: '右', vector: new THREE.Vector3(1, 0, 0) },
    ];
    let directionBag = [];
    const nextDirection = () => {
      if (!directionBag.length) {
        directionBag = directions.slice();
        for (let i = directionBag.length - 1; i > 0; i--) {
          const j = Math.min(i, Math.floor(this.random() * (i + 1)));
          [directionBag[i], directionBag[j]] = [directionBag[j], directionBag[i]];
        }
      }
      return directionBag.pop();
    };
    const runDuration = .75;
    let lastSegment = -1;
    let lastMotion = '';
    let segmentDirection = directions[0];
    let segmentStart = actor.basePosition.clone();
    let segmentEnd = actor.basePosition.clone();
    let startYaw = 0;
    let endYaw = 0;
    const countedBites = new Set(), countedClaws = new Set(), countedStuns = new Set(), meowedSegments = new Set();
    const playMotion = (mode) => {
      if (mode === lastMotion) return;
      lastMotion = mode;
      const next = mode === 'run' ? actor.runAction : mode === 'bite' ? actor.action : actor.skillAction;
      for (const action of [actor.runAction, actor.action, actor.skillAction]) action?.stop();
      next?.reset().play();
      actor.holder.catAction = next;
      actor.holder.userData.motionMode = mode;
    };
    this.add(g, 15, 'ultimate-cat', (fx) => {
      const t = Math.min(15, fx.elapsed);
      const segment = Math.min(4, Math.floor(t / 3));
      const local = t - segment * 3;
      const bite = segment % 2 === 0;
      const phase = bite ? 'bite' : 'claw';
      if (segment !== lastSegment) {
        lastSegment = segment;
        segmentDirection = nextDirection();
        segmentStart = actor.roamPosition.clone();
        segmentEnd = segmentDirection.vector.clone().multiplyScalar(1.35).setY(.015);
        actor.roamPosition = segmentEnd.clone();
        startYaw = actor.holder.rotation.y;
        const travel = segmentEnd.clone().sub(segmentStart);
        endYaw = travel.lengthSq() > .001 ? Math.atan2(travel.x, travel.z)
          : Math.atan2(segmentDirection.vector.x, segmentDirection.vector.z);
        actor.roamHistory.push({
          segment: segment + 1, direction: segmentDirection.key,
          start: segmentStart.toArray(), end: segmentEnd.toArray(), attackRange: 3,
        });
        const side = new THREE.Vector3(-segmentDirection.vector.z, 0, segmentDirection.vector.x);
        const center = segmentDirection.vector.clone().multiplyScalar(2.25).setY(.62);
        targets.forEach((target, i) => {
          target.group.position.copy(center).addScaledVector(side, (i - 1) * .65);
          target.group.userData.direction = segmentDirection.key;
        });
        if (!bite) {
          g.userData.stunTarget = Math.min(2, Math.floor(this.random() * 3)) + 1;
          g.userData.stunWindows.push({ segment: segment + 1, target: g.userData.stunTarget, start: segment * 3, end: segment * 3 + 1 });
        }
      }
      const running = local < runDuration;
      playMotion(running ? 'run' : phase);
      if (!running && !meowedSegments.has(segment)) {
        meowedSegments.add(segment);
        this.stats.ultimateMeows++;
        this.onUltimateAttack?.({ segment: segment + 1, attack: phase });
      }
      this.sampleUltimateActor(actor, t, bite, local, runDuration);
      const runP = Math.max(0, Math.min(1, local / runDuration));
      const runEase = runP * runP * (3 - 2 * runP);
      const attackP = Math.max(0, Math.min(1, (local - runDuration) / (3 - runDuration)));
      actor.holder.position.lerpVectors(segmentStart, segmentEnd, runEase);
      const yawDelta = Math.atan2(Math.sin(endYaw - startYaw), Math.cos(endYaw - startYaw));
      actor.holder.rotation.y = startYaw + yawDelta * runEase;
      if (running) actor.holder.position.y += Math.abs(Math.sin(runP * Math.PI * 4)) * .055;
      else if (bite) actor.holder.position.addScaledVector(segmentDirection.vector, Math.sin(attackP * Math.PI * 3) * .18);
      else actor.holder.position.addScaledVector(segmentDirection.vector, Math.sin(attackP * Math.PI) * .25);
      const spawn = Math.min(1, t / .35);
      const vanish = Math.max(0, Math.min(1, (t - 14.65) / .35));
      actor.holder.scale.setScalar(actor.baseScale * spawn * (1 - vanish));
      actor.holder.visible = vanish < 1;
      Object.assign(actor.holder.userData, {
        direction: segmentDirection.key, roamStart: segmentStart.toArray(), roamEnd: segmentEnd.toArray(),
        roamProgress: runP, roamRunning: running, motionPhase: running ? 'run' : phase,
      });
      const travelDirection = segmentEnd.clone().sub(segmentStart).normalize();
      const perpendicular = new THREE.Vector3(-travelDirection.z, 0, travelDirection.x);
      runTrails.forEach((trail, i) => {
        trail.visible = running && t > .08 && vanish < 1;
        trail.position.copy(actor.holder.position)
          .addScaledVector(travelDirection, -(.28 + i * .10))
          .addScaledVector(perpendicular, (i - 4.5) * .04);
        trail.position.y += .10 + (i % 3) * .06;
        trail.quaternion.setFromUnitVectors(FORWARD, travelDirection);
        trail.scale.z = .35 + Math.sin(runP * Math.PI) * 1.15;
      });
      portal.rotation.z = t * 1.8;
      portalInner.rotation.z = -t * 2.4;
      portal.scale.setScalar(.75 + Math.sin(Math.min(1, t / .7) * Math.PI) * .55);
      range.rotation.z = t * .10;
      rangeMat.opacity = (.10 + Math.sin(t * 2.0) * .025) * (1 - vanish);
      summonPillars.forEach((pillar, i) => {
        pillar.scale.y = Math.max(.02, (1 - Math.min(1, t / .9)) * (1 + Math.sin(t * 5 + i) * .15));
        pillar.visible = t < .95;
      });
      light.position.copy(actor.holder.position).add(new THREE.Vector3(0, 1.1, .3));
      light.intensity = (3.0 + Math.sin(attackP * Math.PI) * 4.0) * (1 - vanish);
      const clawP = Math.max(0, Math.min(1, (attackP - .46) / .36));
      targets.forEach((target, i) => {
        target.group.visible = t > .30 && vanish < 1;
        target.biteRing.visible = bite && !running && i === 1;
        target.biteRing.scale.setScalar(.35 + Math.sin(attackP * Math.PI) * 2.0);
        target.biteRing.rotation.z = attackP * 5.5;
        target.marks.forEach(({ outer, core }, j) => {
          outer.visible = core.visible = !bite && attackP > .43;
          const q = Math.max(.01, Math.min(1, clawP * 1.35 - j * .08));
          outer.scale.y = q * 1.12;
          core.scale.y = q;
        });
        const stunned = !bite && local < 1 && g.userData.stunTarget === i + 1;
        target.stun.visible = stunned;
        target.stunRing.rotation.z = local * 4.0;
        target.stars.forEach((star, j) => {
          const a = local * 4 + j * Math.PI * 2 / 3;
          star.position.set(Math.cos(a) * .22, Math.sin(a * 1.3) * .06, Math.sin(a) * .22);
          star.rotation.set(local * 3, local * 4, a);
        });
      });
      if (bite && local >= 2.90 && !countedBites.has(segment)) {
        countedBites.add(segment);
        this.stats.ultimateBites++;
        this.stats.catImpacts++;
      }
      if (!bite && local >= runDuration && !countedStuns.has(segment)) {
        countedStuns.add(segment);
        this.stats.ultimateStuns++;
      }
      if (!bite && local >= 2.90 && !countedClaws.has(segment)) {
        countedClaws.add(segment);
        this.stats.ultimateClaws++;
        this.stats.catClawTargets += 3;
        this.stats.catImpacts += 3;
      }
      g.userData.remaining = Math.max(0, 15 - t);
      g.userData.phase = running ? `向${segmentDirection.label}跑位` : bite ? '搖頭撕咬（3 秒）' : '舉爪攻擊（3 秒）';
      g.userData.motionPhase = running ? 'run' : phase;
      g.userData.currentCycle = Math.floor(segment / 2) + 1;
      g.userData.currentSegment = segment + 1;
      g.userData.currentDirection = segmentDirection.key;
      g.userData.currentRoamProgress = runP;
      g.userData.currentStunRemaining = !bite && local < 1 ? 1 - local : 0;
    }, () => {
      actor.mixer.stopAllAction();
      actor.mixer.uncacheRoot(actor.model);
    });
    this.stats.ultimateSummons++;
    this.stats.summonedCats++;
  }

  ultimateCat(root, fromRelease = false) {
    if ((!fromRelease && this.getUltimateCooldown() > 0) || this.hasUltimate()) return;
    const ticket = this.generation;
    this.prepareStarlightCats().then((source) => {
      if (ticket !== this.generation || root !== this.lastRoot || this.lastAnim !== 'skill3') return;
      this.buildUltimateCat(root, source);
    }).catch((error) => { this.error = `終極黑貓模型載入失敗：${error.message}`; });
  }

  prepareStarlightCats() {
    if (this.catSource) return Promise.resolve(this.catSource);
    if (!this.catPromise) {
      this.catPromise = new GLTFLoader().loadAsync(CAT_MODEL_URL).then((gltf) => {
        this.catSource = gltf;
        return gltf;
      }).catch((error) => {
        this.catPromise = null;
        throw error;
      });
    }
    return this.catPromise;
  }

  makeCatActor(source, kind, side, index, requestedHeight = null) {
    const model = cloneSkeleton(source.scene);
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.sharedCatResource = true;
      o.castShadow = kind !== 'small';
      o.receiveShadow = false;
    });
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    model.position.add(new THREE.Vector3(-center.x, -box.min.y, -center.z));
    const holder = new THREE.Group();
    const label = kind === 'ultimate' ? '終極黑貓 BOSS' : kind === 'big' ? '大型 BOSS 黑貓' : '黑色小貓';
    holder.name = `暗黑版EVA · ${label} ${side < 0 ? '左' : '右'}${index + 1}`;
    holder.userData.catActor = true;
    holder.userData.catKind = kind;
    holder.userData.side = side < 0 ? 'left' : 'right';
    holder.userData.ordinal = index + 1;
    holder.add(model);
    const desiredHeight = requestedHeight ?? (kind === 'big' ? .572 : .3525);
    const baseScale = desiredHeight / Math.max(.001, size.y);
    holder.scale.setScalar(baseScale);
    holder.userData.requestedHeight = desiredHeight;
    holder.userData.sourceHeight = size.y;
    holder.userData.baseScale = baseScale;
    holder.userData.scaleMultiplier = kind === 'small' ? 1.5 : kind === 'ultimate' ? 2 : .65;
    holder.userData.motionPhase = kind === 'big' ? 'walk' : 'dash';
    holder.userData.walkStep = kind === 'big' ? 1 : 0;
    holder.userData.jumpHeight = 0;
    const restPose = new Map();
    model.traverse((bone) => {
      if (bone.isBone) restPose.set(bone.name, {
        bone, position: bone.position.clone(), quaternion: bone.quaternion.clone(), scale: bone.scale.clone(),
      });
    });
    const mixer = new THREE.AnimationMixer(model);
    const clipName = kind === 'ultimate' ? 'attack' : 'walk';
    let clip = source.animations.find((c) => c.name === clipName) || source.animations[0];
    if (kind === 'ultimate') {
      // 一般 attack 會同時扭轉根骨、胸脊與四肢；三轉撕咬只保留頭部軌道，避免多重旋轉拉扯蒙皮。
      clip = clip.clone();
      clip.tracks = clip.tracks.filter((track) => track.name.startsWith('head.'));
    }
    const action = mixer.clipAction(clip);
    action.loop = THREE.LoopRepeat;
    action.clampWhenFinished = true;
    if (kind === 'big') action.timeScale = 1.2;
    if (kind === 'ultimate') action.timeScale = clip.duration / 3;
    let runAction = action;
    if (kind === 'ultimate') {
      const walkClip = source.animations.find((c) => c.name === 'walk') || clip;
      runAction = mixer.clipAction(walkClip);
      runAction.loop = THREE.LoopRepeat;
      runAction.timeScale = 1.35;
      holder.catAction = runAction;
      runAction.play();
    } else {
      holder.catAction = action;
      action.play();
    }
    holder.catMixer = mixer;
    const skillClip = source.animations.find((c) => c.name === 'skill');
    let ultimateSkillClip = skillClip;
    if (kind === 'ultimate' && skillClip) {
      // 原 skill 軌完全停用；雙前腳由 sampleUltimateActor 從基準姿勢對稱驅動。
      ultimateSkillClip = skillClip.clone();
      ultimateSkillClip.tracks = [];

    }
    const skillAction = (kind === 'big' || kind === 'ultimate') && ultimateSkillClip ? mixer.clipAction(ultimateSkillClip) : null;
    if (skillAction) {
      skillAction.loop = THREE.LoopOnce;
      skillAction.clampWhenFinished = true;
      skillAction.timeScale = kind === 'ultimate' ? skillClip.duration / 3 : 2.2;
    }
    mixer.update(0);
    return { holder, model, mixer, action, walkAction: action, runAction, skillAction,
      baseScale, restPose, lastMixerTime: 0, hitCounted: false, skillStarted: false };
  }

  buildStarlightCats(root, anim, source) {
    const skill = anim === 'skill';
    const g = new THREE.Group();
    g.name = skill ? '暗黑版EVA · 四影貓神兩步起跳四向三米裂爪' : '暗黑版EVA · 八貓夜襲四向兩米慢速衝撞';
    g.userData.starlightCatEffect = skill ? 'skill' : 'attack';
    g.position.copy(root.getWorldPosition(new THREE.Vector3()));
    g.quaternion.copy(root.getWorldQuaternion(new THREE.Quaternion()));
    const violet = glow('#a96fff', .58, '黑貓召喚 · 夜紫外光');
    const cyan = glow('#72dfff', .70, '黑貓召喚 · 星藍刃光');
    const white = glow('#e8f4ff', .76, '黑貓召喚 · 白金核心');
    const fxMats = [violet, cyan, white];
    const mixers = [];
    const cats = [];
    const portals = [];
    const portalMats = [];
    let rangeRing = null;
    let rangeMat = null;
    const targets = [];
    let aoe = null;
    const light = new THREE.PointLight('#a879ff', 4.5, 3.2, 2);
    light.position.set(0, .65, .65);
    g.add(light);

    if (!skill) {
      // 前、後、左、右各兩隻，兩批間隔 0.36 秒，每隻以 1.08 秒飛向精確兩米終點。
      const directions = [
        { key: 'front', label: '前', side: 0, vector: new THREE.Vector3(0, 0, 1), color: '#72dfff', outer: '#358cff' },
        { key: 'back', label: '後', side: 0, vector: new THREE.Vector3(0, 0, -1), color: '#a96fff', outer: '#6842c9' },
        { key: 'left', label: '左', side: -1, vector: new THREE.Vector3(-1, 0, 0), color: '#d18aff', outer: '#843fd0' },
        { key: 'right', label: '右', side: 1, vector: new THREE.Vector3(1, 0, 0), color: '#65e8ff', outer: '#2779c7' },
      ];
      rangeMat = glow('#8b7de8', 0, '兩米攻擊範圍 · 四向微光');
      rangeRing = mesh(g, new THREE.TorusGeometry(2, .008, 7, 112), rangeMat, [0, .012, 0]);
      rangeRing.name = '兩米攻擊範圍 · 四向法陣';
      rangeRing.userData.attackRange = 2;
      rangeRing.rotation.x = Math.PI / 2;
      for (const direction of directions) {
        const perpendicular = new THREE.Vector3(-direction.vector.z, 0, direction.vector.x);
        const portalMat = glow(direction.outer, .58, `${direction.label}向召喚 · 外層元素光`);
        portalMats.push(portalMat);
        const portalPosition = direction.vector.clone().multiplyScalar(.38);
        const portal = mesh(g, new THREE.TorusGeometry(.20, .016, 7, 42), portalMat,
          [portalPosition.x, .025, portalPosition.z]);
        portal.name = `${direction.label}向 · 雙貓召喚陣`;
        portal.userData.direction = direction.key;
        portal.rotation.x = Math.PI / 2;
        portals.push(portal);
        for (let lane = 0; lane < 2; lane++) {
          const laneOffset = lane ? .12 : -.12;
          const actor = this.makeCatActor(source, 'small', direction.side, lane);
          const start = direction.vector.clone().multiplyScalar(.38 + lane * .05)
            .addScaledVector(perpendicular, laneOffset);
          start.y = .015;
          const end = direction.vector.clone().multiplyScalar(2)
            .addScaledVector(perpendicular, laneOffset);
          end.y = 0;
          end.normalize().multiplyScalar(2);
          end.y = .015;
          actor.side = direction.key;
          actor.direction = direction.key;
          actor.lane = lane;
          actor.start = start;
          actor.end = end;
          actor.travelDirection = end.clone().sub(start).normalize();
          actor.perpendicular = perpendicular.clone();
          actor.delay = lane * .36;
          actor.flight = 1.08;
          actor.holder.name = `暗黑版EVA · 黑色小貓 ${direction.label}${lane + 1}`;
          Object.assign(actor.holder.userData, {
            side: direction.key,
            direction: direction.key,
            startPosition: start.toArray(),
            targetPosition: end.toArray(),
            travelDirection: actor.travelDirection.toArray(),
            attackRange: 2,
            flightDuration: 1.08,
            releaseDelay: .45 + actor.delay,
            hitTime: .45 + actor.delay + actor.flight,
          });
          actor.holder.position.copy(start);
          actor.holder.rotation.y = Math.atan2(end.x - start.x, end.z - start.z);
          g.add(actor.holder);
          mixers.push(actor);
          cats.push(actor);
          this.stats.summonedCats++;

          const trailMat = glow(direction.color, .80, `小貓 ${direction.label}${lane + 1} · 衝刺拖光`);
          actor.trailMat = trailMat;
          const trailCoreMat = glow('#e8f8ff', .70, `小貓 ${direction.label}${lane + 1} · 細白金速度芯`);
          actor.trailCoreMat = trailCoreMat;
          actor.trails = Array.from({ length: 6 }, (_, i) => {
            const geometry = new THREE.ConeGeometry(.007 + i * .0014, .20 + i * .035, 5);
            geometry.rotateX(Math.PI / 2);
            const streak = mesh(g, geometry, i % 3 === 0 ? trailCoreMat : trailMat);
            streak.name = `小貓${direction.label}${lane + 1}衝刺速度線 ${i + 1}`;
            streak.userData.speedTrail = true;
            streak.userData.direction = direction.key;
            streak.userData.travelDirection = actor.travelDirection.toArray();
            return streak;
          });
          const impact = new THREE.Group();
          impact.name = `小貓${direction.label}${lane + 1} · 兩米衝撞命中`;
          impact.userData.catImpact = true;
          impact.userData.direction = direction.key;
          impact.userData.attackRange = 2;
          impact.position.copy(end).add(new THREE.Vector3(0, .14, 0));
          const impactPrimaryMat = glow(direction.color, .70, `${direction.label}向命中 · 星藍核心`);
          const impactOuterMat = glow(direction.outer, .58, `${direction.label}向命中 · 夜紫外環`);
          const ring = mesh(impact, new THREE.TorusGeometry(.085, .012, 6, 28), impactPrimaryMat);
          const outerRing = mesh(impact, new THREE.TorusGeometry(.13, .010, 6, 32), impactOuterMat);
          outerRing.rotation.x = Math.PI / 2;
          const core = mesh(impact, new THREE.OctahedronGeometry(.042, 0), white);
          const impactLight = new THREE.PointLight(direction.color, 0, 1.1, 2);
          impact.add(impactLight);
          for (let i = 0; i < 5; i++) {
            const a = i * Math.PI * 2 / 5;
            const shard = mesh(impact, new THREE.OctahedronGeometry(.022, 0), impactOuterMat,
              [Math.cos(a) * .10, Math.sin(a) * .10, 0]);
            shard.rotation.z = a;
          }
          impact.visible = false;
          g.add(impact);
          Object.assign(actor, {
            impact, impactRing: ring, impactCore: core, impactOuterRing: outerRing,
            impactLight, impactPrimaryMat, impactOuterMat,
          });
        }
      }
      Object.assign(g.userData, {
        smallCatCount: 8,
        frontCatCount: 2,
        backCatCount: 2,
        leftCatCount: 2,
        rightCatCount: 2,
        cardinalOrder: ['front', 'back', 'left', 'right'],
        smallCatScale: 1.5,
        smallCatHeight: .3525,
        flightDuration: 1.08,
        releaseInterval: .36,
        releaseTime: .45,
        hitTimes: [1.53, 1.89],
        attackRange: 2,
      });
    } else {
      // 四方向各一隻原尺寸 65% 的 BOSS 黑貓（較上一版放大 30%）：先走兩步，再起跳並以 1.08 秒衝向三米目標。
      const directions = [
        { key: 'front', label: '前', side: 0, vector: new THREE.Vector3(0, 0, 1), color: '#72dfff', outer: '#358cff' },
        { key: 'back', label: '後', side: 0, vector: new THREE.Vector3(0, 0, -1), color: '#a96fff', outer: '#6842c9' },
        { key: 'left', label: '左', side: -1, vector: new THREE.Vector3(-1, 0, 0), color: '#d18aff', outer: '#843fd0' },
        { key: 'right', label: '右', side: 1, vector: new THREE.Vector3(1, 0, 0), color: '#65e8ff', outer: '#2779c7' },
      ];
      rangeMat = glow('#8b7de8', 0, '三米攻擊範圍 · 四向微光');
      aoe = mesh(g, new THREE.TorusGeometry(3, .012, 7, 128), rangeMat, [0, .018, 0]);
      aoe.name = '三米四目標範圍攻擊 · 地面法陣';
      aoe.userData.attackRange = 3;
      aoe.rotation.x = Math.PI / 2;

      directions.forEach((direction, directionIndex) => {
        const actor = this.makeCatActor(source, 'big', direction.side, 0);
        actor.side = direction.side;
        actor.direction = direction.key;
        actor.spin = directionIndex % 2 ? -1 : 1;
        actor.travelDirection = direction.vector.clone();
        actor.perpendicular = new THREE.Vector3(-direction.vector.z, 0, direction.vector.x);
        actor.start = direction.vector.clone().multiplyScalar(.52).setY(.01);
        actor.step1 = direction.vector.clone().multiplyScalar(.62).setY(.01);
        actor.step2 = direction.vector.clone().multiplyScalar(.72).setY(.01);
        actor.end = direction.vector.clone().multiplyScalar(3).setY(.01);
        actor.flight = 1.08;
        actor.holder.name = `暗黑版EVA · 大型 BOSS 黑貓 ${direction.label}`;
        Object.assign(actor.holder.userData, {
          side: direction.key, direction: direction.key,
          startPosition: actor.start.toArray(), targetPosition: actor.end.toArray(),
          travelDirection: actor.travelDirection.toArray(),
          attackRange: 3, flightDuration: 1.08, releaseDelay: .10,
          hitTime: 2.61, effectHitTime: 2.505,
        });
        actor.stepRings = [actor.step1, actor.step2].map((position, stepIndex) => {
          const ring = mesh(g, new THREE.TorusGeometry(.13, .010, 7, 36),
            stepIndex ? cyan : violet, [position.x, .030, position.z]);
          ring.rotation.x = Math.PI / 2;
          ring.visible = false;
          return ring;
        });
        actor.jumpRing = mesh(g, new THREE.TorusGeometry(.19, .012, 7, 40), cyan,
          [actor.step2.x, .25, actor.step2.z]);
        actor.jumpRing.visible = false;
        actor.holder.position.copy(actor.start);
        actor.holder.rotation.y = Math.atan2(direction.vector.x, direction.vector.z);
        g.add(actor.holder);
        mixers.push(actor);
        cats.push(actor);
        this.stats.summonedCats++;

        const portal = new THREE.Group();
        portal.name = `${direction.label}向 · 單貓召喚陣`;
        portal.userData.direction = direction.key;
        portal.position.copy(actor.start);
        const portalMat = glow(direction.outer, .58, `${direction.label}向大貓召喚 · 外層元素光`);
        const innerMat = glow(direction.color, .68, `${direction.label}向大貓召喚 · 星藍內環`);
        portalMats.push(portalMat, innerMat);
        const ring = mesh(portal, new THREE.TorusGeometry(.23, .016, 8, 48), portalMat, [0, .02, 0]);
        ring.rotation.x = Math.PI / 2;
        const inner = mesh(portal, new THREE.TorusGeometry(.15, .010, 7, 40), innerMat, [0, .025, 0]);
        inner.rotation.x = Math.PI / 2;
        for (let i = 0; i < 7; i++) {
          const a = i * Math.PI * 2 / 7;
          mesh(portal, new THREE.OctahedronGeometry(.018, 0), white,
            [Math.cos(a) * .20, .035, Math.sin(a) * .20]);
        }
        g.add(portal);
        portals.push(portal);

        const trailMat = glow(direction.color, .58, `大貓 ${direction.label} · 1.08 秒衝刺拖光`);
        const trailCoreMat = glow('#e8f8ff', .62, `大貓 ${direction.label} · 白金速度芯`);
        actor.trailMat = trailMat;
        actor.trailCoreMat = trailCoreMat;
        actor.trails = Array.from({ length: 6 }, (_, i) => {
          const streak = mesh(g, new THREE.BoxGeometry(.009 + (i % 2) * .004, .012, .26 + i * .035),
            i % 3 === 0 ? trailCoreMat : trailMat);
          streak.name = `大貓${direction.label}衝刺速度線 ${i + 1}`;
          streak.userData.speedTrail = true;
          streak.userData.direction = direction.key;
          streak.userData.travelDirection = actor.travelDirection.toArray();
          streak.visible = false;
          return streak;
        });
      });

      // 四個方向各一個三米目標；每個目標都有獨立三道核心爪痕、外光與命中粒子。
      const clawShape = new THREE.Shape();
      clawShape.moveTo(-.010, -.22);
      clawShape.quadraticCurveTo(-.060, -.02, -.018, .23);
      clawShape.lineTo(.018, .26);
      clawShape.quadraticCurveTo(.010, .01, .024, -.20);
      clawShape.closePath();
      const clawGeometry = new THREE.ShapeGeometry(clawShape, 5);
      directions.forEach((direction, targetIndex) => {
        const target = new THREE.Group();
        target.name = `範圍貓爪 · ${direction.label}向目標`;
        target.userData.clawTarget = targetIndex + 1;
        target.userData.direction = direction.key;
        target.userData.attackRange = 3;
        target.position.copy(direction.vector).multiplyScalar(3).setY(.53);
        target.rotation.y = Math.atan2(direction.vector.x, direction.vector.z);
        const coreMat = glow('#f7f2ff', .90, `${direction.label}向目標 · 爪痕核心`);
        const outerMat = glow(direction.color, .68, `${direction.label}向目標 · 爪痕外光`);
        const slashes = [];
        for (let j = 0; j < 3; j++) {
          const outer = mesh(target, clawGeometry, outerMat,
            [(j - 1) * .085, (j % 2) * .025, -.004]);
          outer.rotation.z = -.52;
          outer.scale.set(1.45, 1.08, 1);
          const core = mesh(target, clawGeometry, coreMat,
            [(j - 1) * .085, (j % 2) * .025, .004]);
          core.rotation.z = -.52;
          core.userData.clawCore = true;
          outer.userData.clawOuter = true;
          core.scale.set(.64, 1, 1);
          slashes.push({ outer, core });
        }
        const hitRing = mesh(target, new THREE.TorusGeometry(.20, .015, 7, 36), outerMat, [0, -.48, 0]);
        hitRing.rotation.x = Math.PI / 2;
        const sparks = Array.from({ length: 8 }, (_, i) => {
          const a = i * Math.PI / 4;
          return mesh(target, new THREE.OctahedronGeometry(.025 + (i % 2) * .01, 0), coreMat,
            [Math.cos(a) * .23, Math.sin(a) * .23, .02]);
        });
        const hitLight = new THREE.PointLight(direction.color, 0, 1.25, 2);
        hitLight.position.z = .10;
        target.add(hitLight);
        target.visible = false;
        g.add(target);
        targets.push({ group: target, coreMat, outerMat, slashes, hitRing, sparks, hitLight, counted: false });
      });
      Object.assign(g.userData, {
        bigCatCount: 4, bigCatHeight: .572, bigCatScale: .65,
        frontBigCatCount: 1, backBigCatCount: 1, leftBigCatCount: 1, rightBigCatCount: 1,
        cardinalOrder: ['front', 'back', 'left', 'right'],
        clawTargetCount: 4, clawMarksPerTarget: 3, aoeTargetCount: 4, attackRange: 3,
        dashDuration: 1.08, dashStart: 1.50, dashEnd: 2.58,
        clawStart: 2.34, effectHitTime: 2.505, globalHitTime: 2.61,
        walkSteps: 2, walkDuration: 1.5, stepDuration: .75, jumpDuration: .4, jumpHeight: .42,
      });
    }

    // 在 LoopOnce 收招前完成消散；暫停時凍結，播完也不會留下貓或 mixer。
    const duration = skill ? 2.66 : 1.88;
    this.add(g, duration, skill ? 'starlight-cat-skill' : 'starlight-cat-attack', (fx) => {
      const t = fx.elapsed;
      for (const actor of mixers) {
        const delta = Math.max(0, t - actor.lastMixerTime);
        actor.mixer.update(delta);
        actor.lastMixerTime = t;
      }
      if (!skill) {
        for (const actor of cats) {
          const q = (t - actor.delay) / actor.flight;
          const cq = Math.max(0, Math.min(1, q));
          const dash = cq * cq * (3 - 2 * cq);
          const spawn = Math.max(.05, Math.min(1, (t - actor.delay + .10) / .13));
          const hitP = Math.max(0, Math.min(1, (t - actor.delay - actor.flight) / .42));
          actor.holder.visible = q > -.16 && hitP < 1;
          actor.holder.position.lerpVectors(actor.start, actor.end, dash);
          actor.holder.position.y += Math.sin(cq * Math.PI) * .075;
          actor.holder.scale.setScalar(actor.baseScale * spawn * (1 - hitP * .82));
          for (let i = 0; i < actor.trails.length; i++) {
            const streak = actor.trails[i];
            streak.visible = q > .02 && q < 1;
            streak.position.copy(actor.holder.position)
              .addScaledVector(actor.travelDirection, -(.18 + i * .09))
              .addScaledVector(actor.perpendicular, (i - 2.5) * .027);
            streak.position.y += .07 + (i % 2) * .045;
            streak.quaternion.setFromUnitVectors(FORWARD, actor.travelDirection);
            streak.scale.z = .38 + Math.sin(cq * Math.PI) * .95;
          }
          actor.trailMat.opacity = (1 - hitP) * (.12 + Math.sin(cq * Math.PI) * .32);
          actor.trailCoreMat.opacity = (1 - hitP) * (.08 + Math.sin(cq * Math.PI) * .18);
          actor.impact.visible = q >= 1 && hitP < 1;
          actor.impactRing.scale.setScalar(.5 + hitP * 2.6);
          actor.impactOuterRing.scale.setScalar(.35 + hitP * 3.4);
          actor.impactOuterRing.rotation.z = -hitP * 1.8;
          actor.impactLight.intensity = Math.sin(hitP * Math.PI) * 3.2;
          actor.impactPrimaryMat.opacity = (1 - hitP) * .70;
          actor.impactOuterMat.opacity = (1 - hitP) * .58;
          actor.impactCore.scale.setScalar(Math.max(.02, 1.2 - hitP));
          actor.impact.rotation.z = hitP * 1.4;
          if (q >= 1 && !actor.hitCounted) {
            actor.hitCounted = true;
            this.stats.catImpacts++;
          }
        }
        rangeRing.rotation.set(Math.PI / 2, 0, t * .12);
        rangeRing.scale.setScalar(.985 + Math.sin(t * 3) * .015);
        rangeMat.opacity = Math.sin(Math.min(1, t / duration) * Math.PI) * .18;
        portals.forEach((portal, i) => {
          portal.rotation.z = t * (i % 2 ? -2.8 : 2.8);
          portal.scale.setScalar(.65 + Math.sin(Math.min(1, t / .65) * Math.PI) * .75);
        });
      } else {
        for (const actor of cats) {
          const summon = Math.max(.02, Math.min(1, t / .38));
          if (t >= 1.50 && !actor.skillStarted && actor.skillAction) {
            actor.skillStarted = true;
            actor.walkAction.stop();
            actor.skillAction.reset().play();
            actor.holder.catAction = actor.skillAction;
          }
          const walkT = Math.min(1.5, t);
          const stepIndex = Math.min(1, Math.floor(walkT / .75));
          const stepP = Math.max(0, Math.min(1, (walkT - stepIndex * .75) / .75));
          const easedStep = stepP * stepP * (3 - 2 * stepP);
          const from = stepIndex === 0 ? actor.start : actor.step1;
          const to = stepIndex === 0 ? actor.step1 : actor.step2;
          const jumpP = Math.max(0, Math.min(1, (t - 1.50) / .40));
          const dashP = Math.max(0, Math.min(1, (t - 1.50) / 1.08));
          const easedDash = dashP * dashP * (3 - 2 * dashP);
          const jumpHeight = Math.sin(jumpP * Math.PI) * .42;
          actor.holder.userData.motionPhase = t < 1.50 ? 'walk' : (t < 1.90 ? 'jump' : (t < 2.58 ? 'dash' : 'claw'));
          actor.holder.userData.walkStep = t < .75 ? 1 : 2;
          actor.holder.userData.dashProgress = dashP;
          actor.holder.userData.dashDuration = 1.08;
          const vanish = Math.max(0, Math.min(1, (t - 2.50) / .16));
          if (t < 1.50) {
            actor.holder.position.lerpVectors(from, to, easedStep);
            actor.holder.position.y += Math.sin(stepP * Math.PI) * .035;
          } else {
            actor.holder.position.lerpVectors(actor.step2, actor.end, easedDash);
            actor.holder.position.y += jumpHeight;
          }
          actor.holder.userData.jumpHeight = jumpHeight;
          actor.stepRings.forEach((ring, i) => {
            const q = Math.max(0, Math.min(1, (t - .58 - i * .75) / .34));
            ring.visible = q > 0 && q < 1;
            ring.scale.setScalar(.45 + q * 1.85);
            ring.rotation.z = q * (i ? -1.8 : 1.8);
          });
          actor.jumpRing.visible = t >= 1.46 && t < 1.94;
          actor.jumpRing.scale.setScalar(.55 + Math.sin(jumpP * Math.PI) * 1.35);
          actor.jumpRing.rotation.z = jumpP * 2.8 * actor.spin;

          actor.holder.scale.setScalar(actor.baseScale * summon * (1 - vanish * .96));
          actor.holder.visible = vanish < 1;
          for (let i = 0; i < actor.trails.length; i++) {
            const streak = actor.trails[i];
            streak.visible = dashP > .015 && dashP < 1 && vanish < 1;
            streak.position.copy(actor.holder.position)
              .addScaledVector(actor.travelDirection, -(.18 + i * .10))
              .addScaledVector(actor.perpendicular, (i - 2.5) * .035);
            streak.position.y += .08 + (i % 2) * .05;
            streak.quaternion.setFromUnitVectors(FORWARD, actor.travelDirection);
            streak.scale.z = .35 + Math.sin(dashP * Math.PI) * 1.25;
          }
          actor.trailMat.opacity = (1 - vanish) * (.10 + Math.sin(dashP * Math.PI) * .42);
          actor.trailCoreMat.opacity = (1 - vanish) * (.08 + Math.sin(dashP * Math.PI) * .30);
        }
        portals.forEach((portal, i) => {
          portal.rotation.y = t * (i % 2 ? -1.7 : 1.7);
          portal.scale.setScalar(.45 + Math.sin(Math.min(1, t / .55) * Math.PI) * .75);
          portal.visible = t < 1.45;
        });
        aoe.rotation.z = t * .12;
        aoe.scale.setScalar(.985 + Math.sin(t * 2.2) * .015);
        rangeMat.opacity = Math.sin(Math.min(1, t / duration) * Math.PI) * .14;
        const clawP = Math.max(0, Math.min(1, (t - 2.34) / .30));
        for (const target of targets) {
          target.group.visible = t > 2.34 && t < 2.64;
          target.slashes.forEach(({ outer, core }, i) => {
            const q = Math.max(.01, Math.min(1, clawP * 1.3 - i * .075));
            outer.scale.y = q * 1.08;
            core.scale.y = q;
          });
          target.hitRing.scale.setScalar(.35 + clawP * 2.1);
          target.sparks.forEach((spark, i) => {
            const a = i * Math.PI / 4;
            const r = .08 + clawP * (.20 + (i % 3) * .035);
            spark.position.set(Math.cos(a) * r, Math.sin(a) * r, .02 + clawP * .06);
            spark.scale.setScalar(Math.max(.02, Math.sin(clawP * Math.PI)));
          });
          const targetFade = Math.max(0, Math.min(1, (t - 2.52) / .12));
          target.coreMat.opacity = (1 - targetFade) * .82;
          target.outerMat.opacity = (1 - targetFade) * .62;
          target.hitLight.intensity = Math.sin(clawP * Math.PI) * 2.4;
          if (clawP >= .55 && !target.counted) {
            target.counted = true;
            this.stats.catImpacts++;
            this.stats.catClawTargets++;
          }
        }
      }
      const fadeStart = skill ? 2.50 : 1.62;
      const fade = Math.max(0, Math.min(1, (t - fadeStart) / (duration - fadeStart)));
      const fxPeaks = [.58, .70, .76];
      fxMats.forEach((mat, i) => { mat.opacity = fxPeaks[i] * (1 - fade); });
      portalMats.forEach((mat) => { mat.opacity = .58 * (1 - fade); });
      light.intensity = 1.4 + Math.sin(Math.min(1, t / duration) * Math.PI) * 3.2;
    }, () => {
      for (const actor of mixers) {
        actor.mixer.stopAllAction();
        actor.mixer.uncacheRoot(actor.model);
      }
    });
  }

  starlightCats(root, anim) {
    this.stats.catReleases++;
    const ticket = this.generation;
    this.prepareStarlightCats().then((source) => {
      const expectedAnim = anim === 'skill' ? 'skill2' : 'skill1';
      if (ticket !== this.generation || root !== this.lastRoot || expectedAnim !== this.lastAnim) return;
      this.buildStarlightCats(root, anim, source);
    }).catch((error) => {
      this.error = `黑貓模型載入失敗：${error.message}`;
    });
  }

  release(root, cls, beat, index, weaponHand, chibi = false) {
    if (cls === 'archer') this.arrow(root, beat.flight, weaponHand);
    else if (cls === 'gunner') this.cannon(root, beat.flight, weaponHand);
    else if (beat.kind === 'cast') this.bolt(root, cls, beat.flight, weaponHand);
    else if (chibi && cls === 'swordsman') this.sweepSlash(root, index);
    else this.slash(root, cls, index);
  }

  update(state, dt) {
    const root = state.gltf?.scene;
    if (!root || !state.actions?.size) {
      if (this.active.length) this.reset();
      return;
    }
    if (root !== this.lastRoot) {
      this.reset();
      this.lastRoot = root;
      this.lastAnim = state.anim;
      this.lastTime = state.time;
    } else if (state.anim !== this.lastAnim) {
      // 三轉召喚物可跨人物動作存活；其餘短特效仍在切動作時完整清除。
      this.generation++;
      for (const fx of this.active) if (fx.type !== 'ultimate-cat') this.removeEffect(fx);
      this.active = this.active.filter((fx) => fx.type === 'ultimate-cat');
      this.lastAnim = state.anim;
      this.lastTime = state.time;
    }
    if (state.time < this.lastTime) this.lastTime = 0;
    const mapped = state.meta?.clip_map?.[state.anim]
      || ({ skill1: 'attack', skill2: 'skill', skill3: 'skill' }[state.anim])
      || state.anim;
    const beat = state.meta?.beats?.[state.anim] || state.meta?.beats?.[mapped];
    const effectAnim = state.fxAnim || mapped;
    const fxClass = state.meta?.fx_class || state.cls;
    const bossKey = state.meta?.boss_key || '';
    const summonStyle = state.meta?.summon_style || '';
    const weaponHand = state.meta?.weapon_hand || (fxClass === 'archer' ? 'handL' : 'handR');
    const combat = ['attack', 'skill', 'skill1', 'skill2', 'skill3'].includes(state.anim);
    if (beat && combat) {
      const releases = Array.isArray(beat.release) ? beat.release : [beat.release];
      releases.forEach((at, i) => {
        if (Number.isFinite(at) && this.lastTime < at && state.time >= at) {
          if (summonStyle === 'black-cat' && state.anim === 'attack') this.purpleHoming(root, beat.flight);
          else if (summonStyle === 'black-cat' && (state.anim === 'skill1' || state.anim === 'skill2')) this.starlightCats(root, effectAnim);
          else if (summonStyle === 'black-cat' && state.anim === 'skill3') this.ultimateCat(root, true);
          else if (summonStyle === 'black-cat') this.starlightCats(root, effectAnim);
          else if (bossKey) this.bossRelease(root, bossKey, effectAnim);
          else this.release(root, fxClass, beat, i, weaponHand, Boolean(state.meta?.chibi));
          if (!summonStyle && !bossKey && state.meta?.chibi && effectAnim === 'skill') this.skillAura(root, fxClass);
        }
      });
      for (const at of beat.hits || []) {
        if (!summonStyle && this.lastTime < at && state.time >= at) this.impact(root, fxClass, bossKey, effectAnim);
      }
    }
    this.lastTime = state.time;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const fx = this.active[i];
      const fxDt = state.playing ? Math.min(dt, 0.05) * state.speed : 0;
      fx.elapsed += fxDt;
      fx.update(fx);
      if (fx.elapsed >= fx.duration) {
        this.removeEffect(fx);
        this.active.splice(i, 1);
      }
    }
  }

  snapshot() {
    return {
      active: this.active.map((fx) => ({ type: fx.type, elapsed: fx.elapsed, duration: fx.duration })),
      ultimateCooldown: this.getUltimateCooldown(), ultimate: this.ultimateStatus(),
      cooldowns: Object.fromEntries(['attack', 'skill1', 'skill2', 'skill3'].map((name) => [name, this.getActionCooldown(name)])),
      ...this.stats,
    };
  }
}
