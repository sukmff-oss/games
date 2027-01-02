/* MU 五職業 3D 模組預覽（three.js r160 離線 vendor + WebAudio 節拍同步）
 *
 * 時鐘：動畫與音效共用一個錨點
 *     ctxTime(animT) = anchor.ctxT + (animT - anchor.animT) / speed
 *   打擊音在「要到那一拍之前」就排進 AudioContext（音訊硬體時鐘，精度遠高於 rAF），
 *   所以不受 16ms 幀抖動影響。HUD 上的偏移是 s.start() 的實際時刻減去該響的時刻，
 *   是實測值，不是推估值。
 *
 * 聲音只處理打擊：
 *   打擊（attack/skill/hit/death）= 一次性的拍，逐拍排程，測 jitter
 *   （走路原本有一層腳步鋪底 wav，用戶定案「走路音效不用」→ 連同鋪底相位機制
 *     一併移除；走路動作本身還在，只是不出聲）
 *
 * 音效兩種模式：
 *   合成層（預設）= 播 manifest 裡的成品 wav
 *   分層          = 把 spec 記錄的每個元件（挥/呼/命中/收招）各自掛在它該響的節拍上，
 *                   逐聲聽得出誰對誰，用來驗節拍表本身對不對
 */
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js?v=20260112';
import { GLTFLoader } from './vendor/GLTFLoader.js?v=20260112';
import { WarehouseManager } from './warehouse.js?v=20260112';
import { saveStudioAsset, applyStudioSaved } from './studio-catalog.js?v=20260112';
import { HeroCombatFX } from './hero-effects.js?v=20260112';

const ROOT = '..';                                   // preview/ 的上一層就是專案根
const CLASS_ORDER = ['swordsman', 'mage', 'archer', 'magicword', 'priest'];
// 職業提供四個戰鬥欄位；NPC／BOSS 維持原本兩個攻擊欄位。
// 其他職業的轉階先沿用現有 attack／skill，EVA 則使用正式 skill1／2／3 clips。
const BASE_ANIMS = ['idle', 'walk', 'attack', 'skill', 'death', 'victory'];
const CHARACTER_ANIMS = ['idle', 'walk', 'attack', 'skill1', 'skill2', 'skill3', 'death', 'victory'];
const COMBAT_ANIMS = ['attack', 'skill1', 'skill2', 'skill3'];
const LEGACY_CLIPS = { skill1: 'attack', skill2: 'skill', skill3: 'skill' };
const ANIM_ZH = { idle: '待機', walk: '走路', attack: '攻擊', skill: '技能',
                  skill1: '一轉', skill2: '二轉', skill3: '三轉', death: '死亡', victory: '勝利' };
const isEva = (m) => m?.summon_style === 'black-cat';
function sourceAnim(m, a) { return m?.clip_map?.[a] || (!isEva(m) && LEGACY_CLIPS[a]) || a; }
function fxAnim(m, a) {
  if (isEva(m)) return a === 'skill1' ? 'attack' : a === 'skill2' ? 'skill' : a;
  return sourceAnim(m, a);
}
function beatFor(m, a) { return (m?.beats || {})[a] || (m?.beats || {})[sourceAnim(m, a)]; }
function durationFor(m, a) { return (m?.anims || {})[a] ?? (m?.anims || {})[sourceAnim(m, a)] ?? 0; }
function isCombat(a) { return a === 'skill' || COMBAT_ANIMS.includes(a); }
const ACTIVE_ANIMS = () => state.career ? CHARACTER_ANIMS : BASE_ANIMS;


const ACCENT = { carmine: '#d94a3a', azure: '#4aa8ff', jade: '#49c07a',
                 violet: '#a666ff', holy: '#ffd257' };
const FRAME = 1 / 60;
const CFG = window.MU_PREVIEW || (window.MU_PREVIEW = {});
/* ------------------------------------------------------------- 離線單檔版
   tools/build_offline.py 打包出來的 dist/*.html 會帶 window.MU_OFFLINE
   （three.js、GLB、音效全 base64 内嵌），雙擊就能跑，不發任何 fetch。
   跑 tools/serve.py 的線上版沒有這個全域 → 下面所有離線分支都不觸發。 */
const OFF_RAW = (window.MU_OFFLINE && window.MU_OFFLINE.classes) || null;
const OFF = (OFF_RAW && Object.keys(OFF_RAW).length) ? OFF_RAW : null;   // 空物件也算沒有
const OFF_MANIFEST = (window.MU_OFFLINE && window.MU_OFFLINE.manifest) || null;
const OFF_SFX = (window.MU_OFFLINE && window.MU_OFFLINE.sfx) || {};   // 音效名 → base64（共用庫，只一份）
function offBytes(b64) {
  const s = atob(b64), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
const offText = (b64) => new TextDecoder().decode(offBytes(b64));
const offUrl = (b64, mime) => `data:${mime};base64,${b64}`;
const $ = (id) => document.getElementById(id);
const els = {
  list: $('classList'), anims: $('animList'), hud: $('hud'), pose: $('pose'),
  seek: $('seek'), fill: $('fill'), head: $('head'), marks: $('marks'),
  dur: $('durLabel'), beatline: $('beatline'), speed: $('speed'), loop: $('loop'),
  audio: $('audio'), layered: $('layered'), grid: $('grid'), canvas: $('c'),
  clsTitle: $('clsTitle'), clsTag: $('clsTag'), clsStats: $('clsStats'),
  beatTable: $('beatTable'), sfxList: $('sfxList'), notice: $('notice'),
  dlBox: $('dlBox'), dlNote: $('dlNote'),
};

/* --------------------------------------------------------------- 場景 */
const renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true, alpha: true });
// 角色動作不使用動態殘影或累積幀；每幀都明確清掉上一張畫面。
renderer.autoClear = true;
renderer.autoClearColor = true;
renderer.autoClearDepth = true;
renderer.autoClearStencil = true;
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(30, 4 / 3, 0.05, 60);
cam.position.set(1.5, 1.15, 2.35);

const controls = new OrbitControls(cam, els.canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 0.6;
controls.maxDistance = 9;
controls.maxPolarAngle = Math.PI * 0.53;
controls.target.set(0, 0.62, 0);

scene.add(new THREE.HemisphereLight(0x8fa4bd, 0x241a12, 1.05));
const key = new THREE.DirectionalLight(0xffe3bb, 2.4);
key.position.set(2.6, 3.4, 2.0);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
Object.assign(key.shadow.camera, { near: 0.5, far: 14, left: -1.6, right: 1.6, top: 2.6, bottom: -0.8 });
key.shadow.bias = -0.0016;
scene.add(key);
const rim = new THREE.DirectionalLight(0x6fa8ff, 1.1);
rim.position.set(-2.4, 1.8, -2.2);
scene.add(rim);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(3.2, 48).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x151920, roughness: 0.95 }));
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(6, 24, 0x2c3440, 0x1d232b);
grid.position.y = 0.002;
scene.add(grid);
const combatFX = new HeroCombatFX(scene);

/* --------------------------------------------------------------- 音效 */
class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.cache = new Map();
    this.live = [];
    this.manifest = {};
  }
  async init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('這個瀏覽器沒有 WebAudio');
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
  }
  async unlock() { if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume(); }
  buf(name) {
    if (!this.cache.has(name)) {
      const rel = this.manifest[name] && this.manifest[name].file;
      if (!rel && !OFF_SFX[name]) return Promise.reject(new Error('manifest 裡沒有 ' + name));
      const load = OFF_SFX[name]
        ? Promise.resolve(offBytes(OFF_SFX[name]).buffer)      // 離線版：内嵌 base64
        : fetch(`${ROOT}/${rel}`)
            .then((r) => { if (!r.ok) throw new Error(`${r.status} ${rel}`); return r.arrayBuffer(); });
      this.cache.set(name, load
        .then((b) => this.ctx.decodeAudioData(b))
        .catch((e) => { this.cache.delete(name); throw e; }));
    }
    return this.cache.get(name);
  }
  stopAll() {
    for (const s of this.live) { try { s.stop(); } catch (e) { /* 早就結束了 */ } }
    this.live = [];
  }
  /* 一次性音：at 是 AudioContext 軸上「該響」的絕對時刻；排太晚就立刻補響 */
  async one(name, at, gain = 1, rate = 1) {
    if (!this.ctx || !els.audio.checked) return null;
    await this.unlock();
    const b = await this.buf(name);                  // 首次下載+解碼的等待也算進偏移
    const t0 = Math.max(at, this.ctx.currentTime);
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    s.connect(g); g.connect(this.master);
    s.start(t0);
    s.onended = () => { const i = this.live.indexOf(s); if (i >= 0) this.live.splice(i, 1); };
    this.live.push(s);
    return { jitter: (t0 - at) * 1000, name };
  }
  /* 走路沒有腳步音（用戶定案），所以這裡不需要循環鋪底 source，
     一次性的 one() 就是全部的播放路徑。 */
}
const sfx = new Sfx();

/* --------------------------------------------------------------- 狀態 */
const state = {
  cls: '', meta: {}, gltf: null, mixer: null, actions: new Map(), bones: 0,
  metas: {},                                   // 五職業的 meta（一次下載五支時要用）
  anim: 'idle', fxAnim: 'idle', time: 0, playing: true, speed: 1, career: true,
  beats: [], anchor: { ctxT: 0, animT: 0 },
  jitterMax: 0,
  fps: 0, err: '', warehouseItem: null,
  transition: null,                             // 單一 mixer 內的短動作交叉淡化
};
let warehouse = null;

// 三轉召喚物的五段攻擊各自播放雙音節喵喵聲；暫停、拖軸或關閉音效時不補播。
combatFX.onUltimateAttack = ({ attack }) => {
  if (!state.playing || !els.audio.checked) return;
  sfx.one('meow_starlight-mage', sfx.ctx ? sfx.ctx.currentTime : 0, 1, attack === 'bite' ? 1 : 1.06)
    .catch((error) => { state.err = `終極黑貓喵喵音效載入失敗：${error.message}`; });
};

function reAnchor() {
  state.anchor = { ctxT: sfx.ctx ? sfx.ctx.currentTime : 0, animT: state.time };
  state.jitterMax = 0;
}
function ctxTimeOf(animT) {
  if (!sfx.ctx) return Infinity;
  return state.anchor.ctxT + (animT - state.anchor.animT) / state.speed;
}

/* --------------------------------------------------------- 節拍表 */
/* 資料只認 meta.json（節拍）與 manifest.json（wav / 分層），頁面不寫死任何數值 */
function buildBeats() {
  const c = state.cls, a = state.anim, man = sfx.manifest;
  const out = [];
  const push = (name, at, gain, kind) => {
    if (!man[name]) return;
    out.push({ name, at: +at, gain, kind, fired: false, armed: false });
  };
  if (isCombat(a)) {
    const direct = ({ attack: 'atk_', skill: 'skill_', skill1: 'skill1_', skill2: 'skill2_', skill3: 'skill3_' })[a] + c;
    const legacy = sourceAnim(state.meta, a);
    const key = man[direct] ? direct : (legacy === 'attack' ? 'atk_' : 'skill_') + c;
    if (els.layered.checked && man[key] && man[key].layers) {
      for (const L of man[key].layers) {
        push(L.name, L.at, L.gain == null ? 1 : L.gain, /^impact/.test(L.name) ? 'hit' : 'rel');
      }
    } else if (man[key]) {
      push(key, 0, 1, 'rel');
    }
  } else if (a === 'hit') {
    push('hurt_' + c, 0, 1, 'hit');
  }
  // 死亡動作一律靜音；die_* 只保留在完整匯出資料中。
  out.sort((x, y) => x.at - y.at);
  return out;
}

function armBeats() {
  if (!sfx.ctx || !els.audio.checked) return;
  const horizon = sfx.ctx.currentTime + 0.25;        // 提前 0.25s 排程
  for (const b of state.beats) {
    if (b.armed) continue;
    const at = ctxTimeOf(b.at);
    if (at > horizon) continue;
    b.armed = true;
    sfx.one(b.name, at, b.gain, state.speed)
      .then((r) => {
        if (!r) return;
        b.fired = true;
        state.jitterMax = Math.max(state.jitterMax, Math.abs(r.jitter));
      })
      .catch((e) => { state.err = `音效 ${b.name} 載入失敗：${e.message}`; });
  }
}
function rearmBehind() {                             // 拖軸往回：後面的拍要能重排
  for (const b of state.beats) {
    if (b.at > state.time) { b.fired = false; b.armed = false; }
  }
}

/* --------------------------------------------------------------- 模型 */
function clearModel() {
  combatFX.reset();
  state.transition = null;
  if (!state.gltf) return;
  scene.remove(state.gltf.scene);
  state.gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    for (const m of (Array.isArray(o.material) ? o.material : [o.material])) m.dispose();
  });
  state.gltf = null;
  state.mixer = null;
  state.actions.clear();
}
function loadGltf(url) {
  return new Promise((res, rej) => new GLTFLoader().load(url, res, undefined,
    (e) => rej(new Error((e && e.message) || url + ' 載入失敗'))));
}
/* 素材檔案的 file 欄位有三種形式，必須統一轉成「相對於 preview/」的 URL，
   否則會重複疊加 '../'（→ 子路徑部署下多退一層而 404）：
     (a) 相對於 assets/ 的裸路徑      'assets/x.glb'
     (b) 已相對於 preview/ 的路徑      '../assets/x.glb'（studio local-index / meta.json）
     (c) 舊快取的絕對路徑              '/assets/x.glb'（會打到網域根目錄） */
function assetUrl(file, fallback) {
  if (!file) return fallback;
  if (/^(?:blob:|data:|https?:)/i.test(file)) return file;
  if (file.startsWith('/')) return `..${file}`;
  if (file.startsWith('./') || file.startsWith('../')) return file;
  return `${ROOT}/${file}`;
}
function modelUrl(file, key) {
  return assetUrl(file, `${ROOT}/assets/${key}/model.glb`);
}
async function loadThumbnailAsset(item) {
  if (item.studio) {
    if (!item.saved || !item.localUrl) {
      const saved = await saveStudioAsset(item, { allowExternal: true });
      if (saved.previewOnly) {
        // 含外部資源的 GLB：以來源 URL 直接預覽（相對 URI 由來源目錄解析），不落地保存。
        return { gltf: await loadGltf(saved.url), meta: item };
      }
      applyStudioSaved(item, saved);
      warehouse?.studioThumbnailSaved(item);
    }
    if (!item.saved || !item.localUrl) throw new Error('這個素材尚未保存 GLB');
    return { gltf: await loadGltf(item.localUrl), meta: item };
  }
  let meta;
  if (item.customMeta) {
    meta = item.customMeta.custom ? item.customMeta : await loadCustomMeta(item.customMeta.key);
  } else if (item.modelMeta) {
    meta = item.modelMeta;
  } else if (item.modelKey) {
    meta = await loadBuiltInMeta(item.modelKey);
  } else {
    meta = state.metas[item.classKey] || await loadBuiltInMeta(item.classKey);
  }
  const key = meta.key || item.classKey;
  const url = (OFF && OFF[key])
    ? offUrl(OFF[key].glb, 'model/gltf-binary')
    : assetUrl(meta.file, `${ROOT}/assets/${item.classKey}/model.glb`);
  return { gltf: await loadGltf(url), meta };
}

function frameCamera(root) {
  /* Box3.setFromObject 會採用 SkinnedMesh.computeBoundingBox()；Blender 匯入的
     骨架在初始 pose 可能讓這個動態包盒嚴重偏小。相機應依原始網格在模型空間的
     完整邊界取景，不能因骨架 bind pose 而把角色拍成只剩腿部。 */
  root.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const local = o.geometry.boundingBox;
    if (local && !local.isEmpty()) box.union(local.clone().applyMatrix4(o.matrixWorld));
  });
  if (box.isEmpty()) box.setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const h = Math.max(size.y, 0.001);
  // 蝙蝠展翼、野豬衝刺等寬體型也要完整入鏡，不能只依角色高度取景。
  const rabbitJump = state.meta?.boss_key === 'pink-rabbit';
  const boarCharge = state.meta?.boss_key === 'flame-boar';
  const starlightCats = state.meta?.summon_style === 'black-cat';
  const ultimateCats = starlightCats && (state.anim === 'skill3' || combatFX.hasUltimate?.());
  const catSpan = ultimateCats ? 5.8
    : state.anim === 'skill2' ? 2.35 : state.anim === 'skill1' ? 2.20
      : state.anim === 'attack' ? 2.75 : 1.65;
  const span = Math.max(h, size.x / Math.max(cam.aspect, 0.5), size.z * 0.85) * (rabbitJump ? 1.22 : boarCharge ? 1.55 : starlightCats ? catSpan : 1);
  const targetZ = boarCharge ? .55 : starlightCats ? .10 : 0;
  controls.target.set(0, h * (rabbitJump ? .58 : ultimateCats ? .82 : .52), targetZ);
  const d = span * 2.05;
  controls.maxDistance = Math.max(9, d * 1.4);
  cam.position.set(d * 0.62, Math.max(h * 0.98, d * 0.32), d + targetZ);
  cam.far = Math.max(20, span * 20);
  cam.updateProjectionMatrix();
  const s = Math.max(1, span * 2.6);
  ground.scale.setScalar(s);
  grid.scale.setScalar(s);
  controls.update();
}

/* key（內建職業）或一份 meta（自訂模組走 loadCustom）都能載。
   state.cls 一律存「音效用」的職業名：自訂模組沿用原職業的音效與節拍，
   少了這個對應，攻擊／受擊音效就會去撈一個不存在的 atk_xxx。 */
async function loadClass(keyOrMeta) {
  const isKey = typeof keyOrMeta === 'string';
  const key = isKey ? keyOrMeta : keyOrMeta.key;
  state.cls = isKey ? keyOrMeta : (keyOrMeta.sfx_key || keyOrMeta.class || keyOrMeta.key);
  state.err = '';
  for (const b of els.list.children) b.setAttribute('aria-selected', String(isKey && b.dataset.k === key));
  els.hud.textContent = `載入 ${key} …`;
  sfx.stopAll();
  warehouse?.clearEffects();
  clearModel();
  try {
    if (isKey) {
      if (OFF && OFF[key]) {                              // 離線版：meta 内嵌
        state.meta = JSON.parse(offText(OFF[key].meta));
      } else {
        const r = await fetch(`${ROOT}/assets/${key}/meta.json?v=20260112`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`meta.json ${r.status}`);
        state.meta = await r.json();
      }
    } else {
      state.meta = keyOrMeta;
    }
    const m = state.meta;
    state.career = !m.studio && !m.boss && state.warehouseItem?.type !== 'npc';
    const ac = m.accent || ACCENT[m.color] || '#d9a441';
    document.documentElement.style.setProperty('--accent', ac);
    document.documentElement.style.setProperty('--accent-soft', ac + '2b');
    const url = (OFF && OFF[m.key])
      ? offUrl(OFF[m.key].glb, 'model/gltf-binary')        // 離線版：GLB 内嵌
      : modelUrl(m.file, key);
    const gltf = await loadGltf(url);
    state.bones = 0;
    gltf.scene.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
      if (o.isSkinnedMesh) state.bones = Math.max(state.bones, o.skeleton.bones.length);
    });
    if (m.chibi || m.studio) {
      // Tripo 輸出的原點不固定；只調整整體位置，不複製或改寫人物網格。
      // 不可用 Box3.setFromObject()：它對 SkinnedMesh 會改用動態包盒
      // (computeBoundingBox)，骨架 bind pose 常回傳 NaN → Root_Scene.position
      // 變成 NaN，整個怪物模型就看不見（點選後視窗沒有預覽圖）。
      // 改用與 frameCamera() 相同的「原始網格空間」包盒，並檢查是否為有限值。
      gltf.scene.updateMatrixWorld(true);
      const box = new THREE.Box3();
      gltf.scene.traverse((o) => {
        if (!o.isMesh || !o.geometry?.attributes?.position) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const local = o.geometry.boundingBox;
        if (local && !local.isEmpty()) box.union(local.clone().applyMatrix4(o.matrixWorld));
      });
      if (!box.isEmpty()) {
        const c = box.getCenter(new THREE.Vector3());
        const finite = Number.isFinite(c.x) && Number.isFinite(c.y)
          && Number.isFinite(c.z) && Number.isFinite(box.min.y);
        if (finite) {
          gltf.scene.position.x -= c.x;
          gltf.scene.position.y -= box.min.y;
          gltf.scene.position.z -= c.z;
        }
      }
    }
    scene.add(gltf.scene);
    frameCamera(gltf.scene);
    state.gltf = gltf;
    if (m.summon_style === 'black-cat' && !OFF) {
      try { await combatFX.prepareStarlightCats(); }
      catch (e) { state.err = `黑貓模型載入失敗：${e.message}`; }
    }
    state.mixer = new THREE.AnimationMixer(gltf.scene);
    if (m.studio) {
      const used = new Set();
      gltf.animations.forEach((clip, index) => {
        const base = clip.name || `動作 ${index + 1}`;
        let name = base;
        for (let suffix = 2; used.has(name); suffix++) name = `${base} ${suffix}`;
        used.add(name);
        state.actions.set(name, state.mixer.clipAction(clip));
      });
    } else for (const name of ACTIVE_ANIMS()) {
      const source = gltf.animations.find((clip) => clip.name === sourceAnim(m, name));
      if (!source) continue;
      // 轉階共用舊 clip 時仍建立獨立 action，避免 skill2／skill3 互相停止或淡化。
      const clip = source.name === name ? source : source.clone();
      clip.name = name;
      state.actions.set(name, state.mixer.clipAction(clip));
    }
    buildPanel();
    if (state.actions.size) {
      const initial = m.studio
        ? [...state.actions.keys()].find((name) => /(?:^|[_\s-])idle(?:$|[_\s-])/i.test(name)) || state.actions.keys().next().value
        : 'idle';
      setAnim(initial);
    } else {
      // Tripo 單圖生成模型先以完整貼圖 GLB 收藏展示，不假裝有骨骼動作。
      state.anim = 'idle'; state.time = 0; state.playing = false; state.beats = [];
      els.pose.textContent = `${m.zh} · 靜態展示`;
      els.dur.textContent = '靜態'; els.marks.innerHTML = '';
      els.beatline.innerHTML = '<span class="legend">這個收藏模型尚未綁定動作</span>';
    }
  } catch (e) {
    state.err = e.message;
    els.hud.textContent = '✖ ' + e.message;
    if (location.protocol === 'file:') els.notice.hidden = false;
  }
}

/* --------------------------------------------------------------- 面板 */
const fmtList = (arr) => (arr || []).map((t) => (+t).toFixed(2) + 's').join('  ') || '—';

function buildStudioPanel(m) {
  const reconstructed = Boolean(m.reconstructed || state.warehouseItem?.reconstructed);
  const modelLabel = reconstructed ? '本地重建 GLB' : '原始 GLB';
  const item = state.warehouseItem;
  const escHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  els.clsTitle.textContent = `${m.zh} · ${modelLabel}`;
  els.clsTag.textContent = `${m.tag} · ${reconstructed ? '本地重建素材' : '原始動畫與骨架'}`;
  els.clsStats.innerHTML = [
    ['檔案', `model.glb（${((m.bytes || 0) / 1048576).toFixed(2)} MB）`],
    ['分類', m.tag],
    ['來源', m.source_name || item?.source || '素材頁'],
    ['授權', m.license_note || item?.license || '依原始專案授權'],
    ['動畫', state.actions.size ? `${state.actions.size} 段${modelLabel}動畫` : `靜態${reconstructed ? '重建' : ''}模型（GLB 無動畫）`],
    ['骨架', state.bones ? `實際 ${state.bones} 根蒙皮骨骼` : '實際 GLB 無蒙皮骨骼'],
    ['相容模式', `${reconstructed ? '重建模型' : '原始模型'}預覽・不套用職業特效或音效`],
  ].map(([key, value]) => `<dt>${escHtml(key)}</dt><dd>${escHtml(value)}</dd>`).join('');
  els.anims.innerHTML = [...state.actions.entries()].map(([name, action]) =>
    `<button data-a="${escHtml(name)}" aria-pressed="false">${escHtml(ANIM_ZH[name] || name)}` +
    `<br><span class="muted anim-time" style="font-size:10px">${action.getClip().duration.toFixed(2)}s</span>` +
    '<span class="cooldown" aria-live="polite"></span></button>').join('');
  for (const button of els.anims.querySelectorAll('button')) {
    button.addEventListener('click', () => setAnim(button.dataset.a));
  }
  els.beatTable.innerHTML = '<span class="muted">目前素材不建立職業命中節拍</span>';
  els.sfxList.innerHTML = '<span class="muted">目前素材沒有額外綁定音效</span>';
}

function buildPanel() {
  const m = state.meta, man = sfx.manifest;
  if (m.studio) { buildStudioPanel(m); return; }
  els.clsTitle.textContent = m.design ? `${m.zh}｜${m.design}` : `${m.zh} · ${m.en}`;
  els.clsTag.textContent = `${m.tag} · ${m.weapon}`;
  els.clsStats.innerHTML = [
    ['檔案', `${String(m.file).split('/').pop()}（${(m.bytes / 1024).toFixed(0)} KB）`],
    ['頂點 / 三角面', `${m.verts.toLocaleString()} / ${m.tris.toLocaleString()}`],
    ['材質 / 貼圖', `${m.materials} / ${m.textures}`],
    ['動作', state.actions.size ? `${state.actions.size} 段介面 · ${Object.keys(m.anims || {}).length} 段 GLB（含受擊）` : '靜態展示（尚未綁骨）'],
    ['骨架', state.bones ? `${state.bones} 骨 · ${m.rig_type || 'humanoid + 武器骨'}` : '未綁骨 · 可旋轉檢視'],
    ...(m.boss ? [['專屬招式', `${m.skill_name} · ${m.skill_duration.toFixed(2)} 秒`]] : []),
    ...(m.design ? [
      ['模型版本', m.boss
        ? `Tripo API 貼圖 · Blender ${state.bones} 骨專用骨架 · 7 段動作`
        : (m.chibi
          ? (m.rigged ? `Tripo API 貼圖 · Blender 21 骨 · ${Object.keys(m.anims || {}).length} 段動作` : 'Tripo API v3.1 · 原圖生成貼圖 GLB')
          : 'Blender 英雄版 · 21 骨 · 7 段動作')],
      ['素材來源', `${m.source_name || '素材頁'} · ${m.license_note || '依素材頁標示'}`],
    ] : []),
    /* 自訂模組：把來源與換色範圍列出來，才知道這隻是照哪張圖生成的 */
    ...(m.custom ? [
      ['來源圖片', `${m.source_label || '（未命名）'} · ${m.thumb ? `<a href="${ROOT}/${m.thumb}" style="color:var(--accent)">${(m.image || {}).width}×${(m.image || {}).height}</a>` : '—'}`],
      ['換色範圍', `${Object.keys(m.tint || {}).length} 個調色位${m.sfx_key ? `（音效沿用 ${m.sfx_key}）` : ''}`],
      ['生成時間', `${m.generated || '—'} · ${m.build_s}s`],
    ] : []),
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

  buildExport();                        // 匯出列的檔名/大小跟著這個模組走

  const availableAnims = ACTIVE_ANIMS().filter((a) => state.actions.has(a));
  els.anims.innerHTML = availableAnims.map((a) =>
    `<button data-a="${a}" aria-pressed="false">${ANIM_ZH[a]}` +
    `<br><span class="muted anim-time" style="font-size:10px">${durationFor(m, a).toFixed(2)}s</span>` +
    `<span class="cooldown" aria-live="polite"></span></button>`).join('');
  for (const b of els.anims.querySelectorAll('button')) {
    b.addEventListener('click', () => { sfx.unlock(); setAnim(b.dataset.a); });
  }

  els.beatTable.innerHTML = (state.career ? COMBAT_ANIMS : ['attack', 'skill']).map((a) => {
    const b = beatFor(m, a);
    if (!b) return '';
    const n = b.singleTarget ? '單體追蹤' : b.kind === 'melee' ? `${b.combo} 連` : b.kind === 'bow' ? `${b.shots} 發` : (b.summonDuration ? `召喚 ${b.summonDuration}s` : '單發');
    const rel = Array.isArray(b.release) ? b.release : (b.release == null ? [] : [b.release]);
    return `<div class="beatrow"><b>${ANIM_ZH[a]}</b><div>${n} · ${b.kind} · 蓄力 ` +
      `${(b.windup == null ? 0 : b.windup).toFixed(2)}s<br>` +
      `<span class="r">出手 ${fmtList(rel)}</span><br>` +
      `<span class="t">命中 ${fmtList(b.hits)}</span></div></div>`;
  }).join('') || '<span class="muted">meta.json 裡沒有 beats</span>';

  // 受擊音仍保留在完整匯出資料中，但不作為介面試聽選項。
  const visibleSfx = ([name, v]) => !v.internal && v.kind !== 'hit' && v.kind !== 'death' && !name.startsWith('hurt_') && !name.startsWith('die_');
  const mine = Object.entries(man).filter(([name, v]) => v.cls === state.cls && visibleSfx([name, v]));
  const common = Object.entries(man).filter(([name, v]) => !v.cls && visibleSfx([name, v]));   // 通用：元件 / UI / 怪物
  const row = ([k, v]) => {
    const lay = v.layers
      ? v.layers.map((L) => `${L.name}@${L.at.toFixed(2)}s ×${L.gain}`).join(' ') : '';
    return `<button data-s="${k}"><span class="n">${v.label || k}</span>` +
      `<span class="d">${v.dur.toFixed(2)}s</span>` +
      `${lay ? `<span class="lay">${lay}</span>` : ''}</button>`;
  };
  els.sfxList.innerHTML =
    mine.map(row).join('') +
    `<details class="more"><summary>通用音效 ${common.length} 條（元件 / UI / 怪物）</summary>` +
    common.map(row).join('') + `</details>`;
  for (const b of els.sfxList.querySelectorAll('button')) {
    b.addEventListener('click', () => {
      sfx.init().then(() => sfx.unlock())
        .then(() => sfx.one(b.dataset.s, sfx.ctx.currentTime, 1))
        .catch((e) => { state.err = e.message; });
    });
  }
}

/** 讀取速度、每幀步數與循環開關（DOM → state，別讓各處各自去抓 DOM）
 *   select / range 被設成不在選項裡的值時會變空字串，parseFloat 得到 NaN，
 *   一旦乘進 dt，時間軸（含音效節拍）會整個變成 NaN 而卡死 → 退回預設值。 */
/* select 被設成不在選項裡的值時 value 會變空字串，parseFloat 得到 NaN；
   這個值會乘進每一幀的 dt，一旦是 NaN，時間軸與音效節拍會整個卡死 → 退回 1×。 */
function readUi() {
  const v = parseFloat(els.speed.value);
  state.speed = Number.isFinite(v) ? v : 1;
  state.loop = els.loop.checked;
}

function stopAction(act) {
  // three 的 stop() 只停用取樣，不會把 effectiveWeight 歸零；
  // 權重也清掉，後續拖軸、切角色或快速切動作才不會殘留舊狀態。
  act.stop();
  act.enabled = false;
  act.setEffectiveWeight(0);
}

function setAnim(name) {
  const act = state.actions.get(name);
  if (!act || !state.mixer) return;
  if (state.career && isCombat(name) && combatFX.getActionCooldown(name) > 0) return false;
  if (state.career && isCombat(name)) combatFX.startActionCooldown(name, state.meta);
  const previous = state.actions.get(state.anim);
  // 保留此刻所有有姿勢貢獻的 action，讓快速連切也從目前混合姿勢出發，
  // 不再 stopAllAction() 後突然跳回 bind pose，也不重設整個 mixer 時鐘。
  const sources = previous && previous !== act
    ? [...state.actions.values()].filter((a) => a !== act &&
        (a.isRunning() || a.paused) && a.getEffectiveWeight() > .0001)
      .map((a) => ({ action: a, weight: a.getEffectiveWeight() }))
    : [];
  for (const a of state.actions.values()) {
    if (a !== act && !sources.some((s) => s.action === a)) stopAction(a);
  }
  state.anim = name;
  state.fxAnim = fxAnim(state.meta, name);
  if (state.meta?.summon_style === 'black-cat' && state.gltf) frameCamera(state.gltf.scene);
  state.time = 0;
  readUi();                     // speed / step / loop 一律從 DOM 重讀（含 NaN 防護）
  state.playing = true;
  for (const b of els.anims.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.a === name));
  }
  els.pose.textContent = `${state.meta.zh} · ${ANIM_ZH[name] || name}`;
  act.reset();
  act.clampWhenFinished = true;
  act.loop = (name === 'idle' || name === 'walk' || els.loop.checked)
    ? THREE.LoopRepeat : THREE.LoopOnce;
  // 速度由 step() 折進 dt（state.speed 已經乘進去了），這裡必須保持 1，
  // 否則 mixer.update(dt) 會再乘一次 timeScale = 二次縮放，動畫秒與 HUD 秒就分家了。
  act.timeScale = 1;
  act.setEffectiveWeight(sources.length ? 0 : 1);
  act.play();
  state.transition = sources.length ? {
    from: sources, to: act, elapsed: 0,
    duration: isCombat(name) ? .10 : .18,
  } : null;
  state.mixer.update(0);         // 立即取樣目前混合姿勢，不重設全域 mixer.time
  state.beats = buildBeats();
  els.dur.textContent = `${act.getClip().duration.toFixed(2)}s`;
  drawMarks();
  sfx.stopAll();
  reAnchor();
  armBeats();
}

function settleActions(act) {
  // 拖時間軸需要單一、可重現的姿勢：取消淡化並清掉其他 action 的權重。
  state.transition = null;
  for (const a of state.actions.values()) if (a !== act) stopAction(a);
  act.enabled = true;
  act.paused = false;
  act.setEffectiveWeight(1);
}

function drawMarks() {
  const act = state.actions.get(state.anim);
  const dur = act ? act.getClip().duration : 1;
  const marks = [];
  if (state.anim === 'walk') {                       // 對腳：一輪 = dur，半步 = dur/2
    // 走路沒有腳步音，刻度改從動畫本身推（原本讀 manifest 的 step_gap）
    const gap = dur / 2;
    for (let t = 0, n = 0; t <= dur + 1e-6; t += gap, n++) {
      marks.push({ t, cls: 'hit', lab: (n % 2 ? '右腳' : '左腳') + `踏地 ${dur.toFixed(2)}s一週期` });
    }
  } else {
    const bt = beatFor(state.meta, state.anim);
    if (bt) {
      const rel = Array.isArray(bt.release) ? bt.release : (bt.release == null ? [] : [bt.release]);
      for (const t of rel) marks.push({ t: +t, cls: 'rel', lab: '出手' });
      for (const t of (bt.hits || [])) marks.push({ t: +t, cls: 'hit', lab: '命中' });
    }
  }
  els.marks.innerHTML = marks.filter((m) => m.t >= 0 && m.t <= dur).map((m) =>
    `<div class="mark ${m.cls}" style="left:${(m.t / dur * 100).toFixed(2)}%">` +
    `<span class="lab">${m.lab} ${m.t.toFixed(2)}</span></div>`).join('');
  els.beatline.innerHTML = state.beats.map((b, i) =>
    `<div class="lamp ${b.kind}" data-i="${i}" title="${b.name} @ ${b.at.toFixed(3)}s"></div>`).join('') +
    (state.beats.length
      ? `<span class="legend">${state.beats.length} 個觸發 · <i class="h"></i>命中 <i class="r"></i>出手</span>`
      : '<span class="legend">這個動作沒有聲音節拍</span>');
}

/* --------------------------------------------------------------- 播放 */
function setPlaying(on) {
  state.playing = on;
  if (!state.mixer) return;
  if (on) {
    // 單次動作（受擊／死亡）播完後再按播放 = 從頭再來，否則時間軸已經停在結尾，
    // 餵多少 dt 都會立刻被 clamp 回來，看起來像按了沒反應。
    const act = state.actions.get(state.anim);
    const dur = act ? act.getClip().duration : 0;
    if (act && act.loop === THREE.LoopOnce && dur && state.time >= dur - 1e-6) {
      setAnim(state.anim);
      return;
    }
    reAnchor(); armBeats();
  } else {
    sfx.stopAll();
  }
}

/* --------------------------------------------------------------- 播放
   three 的 AnimationMixer 是靠 update(deltaTime) 推進的：先把 mixer.time 設好、
   再 update(0)，action.time 永遠停在 0（deltaTime=0 時 _updateTime 直接回傳，
   不做任何取樣）。那樣 HUD 的秒數照走、音效節拍照響，但骨架卡在第一幀 ——
   所以這支一定要量「骨骼世界座標有沒有隨 t 變」（tools/check_motion.py）。
   seekMixer：把骨架對到時間軸的 t。
     · 播放中（delta > 0）：照實推進，timeScale 恆為 1，速度由呼叫端折進 dt，
       免得 dt 與 action.timeScale 二次縮放。
     · 往回拖：LoopRepeat 用 dt % dur 補成一圈正數（three 往回推進會走到 0 以下就
       停），LoopOnce 直接喂負 dt，讓受擊／死亡能倒著播回去。
     · dt = 0：不更新，維持當下姿勢（同一格重繪時不該讓動作往前跳）。*/
function seekMixer(act, dt) {
  const mixer = state.mixer;
  if (!mixer || !act || dt === 0) return;               // 同一格重繪不該讓動作往前跳
  if (act.paused) act.paused = false;                   // 曾拖過頭被 clamp 停住 → 解停
  const dur = act.getClip().duration;
  // 循環動作只需「模一圈後的姿勢」，往回拖時換成正向增量，three 就不會卡在 0 以下
  if (act.loop === THREE.LoopRepeat && dt < 0 && dur) dt = ((dt % dur) + dur) % dur;
  const transition = state.transition;
  if (transition) {
    transition.elapsed = Math.min(transition.duration, transition.elapsed + Math.max(0, dt));
    const linear = transition.duration ? transition.elapsed / transition.duration : 1;
    const blend = linear * linear * (3 - 2 * linear);       // smoothstep，避免線性交接的機械感
    transition.to.setEffectiveWeight(blend);
    for (const source of transition.from) source.action.setEffectiveWeight(source.weight * (1 - blend));
    if (linear >= 1) {
      for (const source of transition.from) stopAction(source.action);
      transition.to.setEffectiveWeight(1);
      state.transition = null;
    }
  }
  mixer.update(dt);
}

function step(dt) {
  const act = state.actions.get(state.anim);
  if (!act) return;
  const dur = act.getClip().duration;
  const was = state.time;
  state.time = Math.max(0, state.time + dt);
  let mdt = dt;                                         // 要餵給 mixer 的增量（動畫秒）
  if (act.loop === THREE.LoopRepeat && dur && state.time >= dur) {
    state.time -= dur * Math.floor(state.time / dur);
    for (const b of state.beats) { b.fired = false; b.armed = false; }   // 下一輪重排
    reAnchor();
    mdt = dt - dur * Math.floor((was + dt) / dur);      // 跨接縫：扣掉整圈，姿勢才連續
  } else if (dur && state.time >= dur) {
    state.time = dur;
    if (state.anim === 'skill3' && isEva(state.meta)) { setAnim('idle'); return; }
    if (els.loop.checked) { setAnim(state.anim); return; }
    state.playing = false;
    sfx.stopAll();
    mdt = dur - was;                                    // 最後一步別餵超過 clip 長度
  }
  seekMixer(act, mdt);
  if (state.time < was) rearmBehind();
}

function paint() {
  const act = state.actions.get(state.anim);
  const dur = act ? act.getClip().duration : 0;
  const p = dur ? state.time / dur : 0;
  els.fill.style.width = (p * 100).toFixed(2) + '%';
  els.head.style.left = (p * 100).toFixed(2) + '%';
  els.beatline.querySelectorAll('.lamp').forEach((el) => {
    const b = state.beats[+el.dataset.i];
    el.classList.toggle('on', !!b && b.fired && state.time >= b.at - 0.15);
  });
  const cooldown = combatFX.getUltimateCooldown?.() || 0;
  for (const name of COMBAT_ANIMS) {
    const button = els.anims.querySelector(`[data-a="${name}"]`);
    if (!button) continue;
    const remaining = combatFX.getActionCooldown(name);
    const total = combatFX.actionCooldownDuration(name, state.meta);
    button.disabled = remaining > 0;
    button.querySelector('.cooldown').textContent = remaining > 0 ? `冷卻 ${Math.ceil(remaining)}s` : total > 0 ? `CD ${total}s` : '';
    button.title = remaining > 0 ? `${ANIM_ZH[name]}冷卻剩餘 ${remaining.toFixed(1)} 秒`
      : name === 'skill3' && isEva(state.meta) ? '召喚終極黑貓（出場 15 秒／冷卻 60 秒）'
        : total > 0 ? `${ANIM_ZH[name]}（冷卻 ${total} 秒）` : ANIM_ZH[name];
  }
  const lines = [
    `動作 ${ANIM_ZH[state.anim] || state.anim}  ${state.time.toFixed(3)}s / ${dur.toFixed(3)}s` +
      // 這裡的 60 是「逐幀步進率」(FRAME=1/60)，不是動畫取樣率：
      // 關鍵影格是 anims.py 的 FPS=24 取的（插值後照 60 格讀），兩者別混
      `  · 第 ${(state.time * 60).toFixed(0)} 幀（${1 / FRAME} 格/秒逐步進 · 動畫 24 格/秒）`,
    `速度 ${state.speed}×  ${state.playing ? '▶ 播放中' : '⏸ 暫停'}  ·  ${state.fps.toFixed(0)} fps`,
  ];
  if (state.anim === 'walk') {
    lines.push(`走路 ${dur.toFixed(3)}s 一輪（左/右各 ${(dur / 2).toFixed(3)}s）` +
      ` · ${Math.round(60 / (dur / 2))} 步/分 · 循環無接縫`);
    lines.push('走路不出聲（用戶定案：走路音效不用）');
  } else if (state.anim === 'death') {
    lines.push('死亡動作靜音（不排程、不提供死亡音試聽）');
  } else {
    lines.push(`排程抖動 ≤ ${state.jitterMax.toFixed(1)} ms（音訊排程實測，1 幀 = 16.7ms）`);
  }
  if (isCombat(state.anim)) {
    let fxName = state.meta.boss_key ? (state.anim === 'attack' && state.meta.attack_name ? state.meta.attack_name : state.meta.skill_name) : ({
      swordsman: '聖殿斬光', mage: '星詠法術彈', archer: '實體箭矢與命中光圈',
      magicword: '闇月斬光與闇紫法彈', priest: '聖光彈與命中光圈',
      gunner: '星紫能量砲與元素環陣',
    }[state.meta.fx_class || state.cls] || '職業武器特效');
    if (isEva(state.meta)) fxName = state.meta[`${state.anim}_name`] || fxName;
    lines.push(`外觀特效：${fxName} · 無角色殘影`);
  }
  if (combatFX.hasUltimate?.()) {
    const ultimate = combatFX.ultimateStatus();
    lines.push(`終極黑貓：剩餘 ${ultimate.remaining.toFixed(1)}s · ${ultimate.phase} · 冷卻 ${cooldown.toFixed(1)}s`);
  }
  lines.push(els.layered.checked ? '音效模式：分層 —— 每個元件各自掛在節拍上' : '音效模式：合成層 —— 直接播成品 wav');
  if (combatFX.error) lines.push('⚠ ' + combatFX.error);
  if (state.err) lines.push('⚠ ' + state.err);
  els.hud.textContent = lines.join('\n');
}

/* ------------------------------------------------------------ 離線截圖
   WebGL canvas 沒開 preserveDrawingBuffer，draw 完的像素只能在同一 tick 內讀，
   直接 toDataURL() 會拿到黑圖。所以截圖排程到下一次 render 之後執行。
   tools/check_pose_frames.py（逐幀比對）與 tools/pose_review.py（目視圖板）靠這個。
   ⚠ 呼叫前先停播放（state.playing=false），否則回調那一幀的姿势已經被 step 推走了。 */
let snapQueue = [];
function takeSnapshot(aspect = 4 / 3) {
  state.playing = false;                    // 暫停才不會被 step 推走姿势
  return new Promise((res) => snapQueue.push({ aspect: aspect || 4 / 3, res }));
}
function grabFrame(aspect) {
  const cv = renderer.domElement, gl = renderer.getContext();
  const W = cv.width, H = cv.height;
  const buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);      // GL 原點在左下
  const flip = new Uint8Array(buf.length);                        // 上下翻回 ImageData
  const row = W * 4;
  for (let y = 0; y < H; y++) flip.set(buf.subarray((H - 1 - y) * row, (H - y) * row), y * row);
  const tmp = document.createElement('canvas');
  tmp.width = W; tmp.height = H;
  tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(flip.buffer), W, H), 0, 0);
  let cw = W, ch = Math.round(W / aspect);                        // 上下裁切到目標比例
  if (ch > H) { ch = H; cw = Math.round(H * aspect); }
  const out = document.createElement('canvas');
  out.width = cw; out.height = ch;
  out.getContext('2d').drawImage(tmp, (W - cw) >> 1, (H - ch) >> 1, cw, ch, 0, 0, cw, ch);
  return out.toDataURL('image/png');
}

/* --------------------------------------------------------------- 迴圈 */
let prev = performance.now(), acc = 0, frames = 0;
let hadUltimate = false;
function loop(now) {
  const raw = (now - prev) / 1000;
  prev = now;
  const dt = Math.min(raw, 0.05);
  // 載入首幀與切背景分頁造成的超大間隔不算掉幀，也不進 fps 統計
  if (raw > 0 && raw < 0.5) {
    acc += raw; frames++;
    // 第一幀就出數（慢機器上等 0.5s 會一直顯示 0），之後每半秒用精確均值校正
    const inst = 1 / Math.max(raw, 1e-3);
    state.fps = state.fps > 0 ? state.fps * 0.8 + inst * 0.2 : inst;
  }
  if (acc >= 0.5 && frames >= 3) { state.fps = frames / acc; acc = 0; frames = 0; }
  if (state.playing) step(dt * state.speed);
  armBeats();
  controls.update();
  warehouse?.update(now / 1000, dt);
  combatFX.update(state, dt);
  const hasUltimate = combatFX.hasUltimate?.() || false;
  if (hadUltimate && !hasUltimate && state.gltf && state.meta?.summon_style === 'black-cat') frameCamera(state.gltf.scene);
  hadUltimate = hasUltimate;
  // 先更新本幀姿勢與特效，再清畫布並算繪；不能把上一幀角色殘留下來。
  renderer.clear(true, true, true);
  renderer.render(scene, cam);
  if (snapQueue.length) {                                     // 離線截圖：render 之後、清空之前
    const q = snapQueue; snapQueue = [];
    for (const s of q) s.res(grabFrame(s.aspect));
  }
  paint();
  requestAnimationFrame(loop);
}

function resize() {
  const w = els.canvas.clientWidth, h = els.canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  cam.aspect = w / h;
  cam.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(els.canvas);

/* --------------------------------------------------------------- 互動 */
function scrub(time) {
  const act = state.actions.get(state.anim);
  if (!act) return;
  const dur = act.getClip().duration;
  time = Math.min(Math.max(0, time), dur);
  const dt = time - state.time;                          // 時間軸跳到的位置 → 餵給 mixer 的增量
  settleActions(act);
  state.time = time;
  for (const b of state.beats) { b.fired = false; b.armed = false; }
  sfx.stopAll();
  reAnchor();
  armBeats();
  seekMixer(act, dt);
  if (dt === 0) state.mixer.update(0);                  // 取消淡化後也要立即重取單一姿勢
}
let dragging = false;
function seekTo(clientX) {
  const r = els.seek.getBoundingClientRect();
  const act = state.actions.get(state.anim);
  if (!act) return;
  scrub(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * act.getClip().duration);
}
els.seek.addEventListener('pointerdown', (e) => {
  dragging = true;
  els.seek.setPointerCapture(e.pointerId);
  seekTo(e.clientX);
});
els.seek.addEventListener('pointermove', (e) => { if (dragging) seekTo(e.clientX); });
els.seek.addEventListener('pointerup', () => { dragging = false; });

els.speed.addEventListener('change', () => {          // 變速 = 重頭播（避免半途中換拍）
  // 速度只乘在 step() 的 dt 上（action.timeScale 恆為 1），這裡不需要動 action
  state.speed = parseFloat(els.speed.value);
  setAnim(state.anim);
});
els.loop.addEventListener('change', () => setAnim(state.anim));
els.layered.addEventListener('change', () => setAnim(state.anim));
els.grid.addEventListener('change', () => { grid.visible = ground.visible = els.grid.checked; });
els.audio.addEventListener('change', () => {
  if (!els.audio.checked) { sfx.stopAll(); return; }
  sfx.init().then(() => sfx.unlock())
    .then(() => { reAnchor(); armBeats(); })
    .catch((e) => { state.err = e.message; });
});

addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const act = state.actions.get(state.anim);
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!state.playing); }
  else if (e.key === 'ArrowRight') {
    e.preventDefault(); setPlaying(false);
    if (act) scrub(Math.min(act.getClip().duration, state.time + FRAME));
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault(); setPlaying(false);
    scrub(state.time - FRAME);
  } else if (e.altKey && /^[1-5]$/.test(e.key)) {
    e.preventDefault();
    const b = els.list.children[+e.key - 1];
    if (b && b.dataset.k) loadClass(b.dataset.k);
  } else if (/^[1-8]$/.test(e.key)) setAnim(ACTIVE_ANIMS()[+e.key - 1]);
});
els.canvas.addEventListener('pointerdown', () => {
  sfx.init().then(() => sfx.unlock()).catch(() => {});
}, { once: true });

/* 給驗證腳本用的鉤子：Playwright / Node 可以直接切動作、把時間軸拖到指定秒，
   再讀骨骼的世界矩陣。少了這些就只能靠點擊與看 HUD 文字，量不到「畫面真的有沒有動」。
   注意只掛參考進去的物件，不複製狀態，所以測試讀到的就是頁面當下那一幀。 */
CFG.model = {
  state, els, scene, cam, controls, renderer, sfx, combatFX, seekMixer, scrub, setAnim, setPlaying, loadClass,
  takeSnapshot,                                   // 離線截圖（tools/pose_review.py 用）
  boneWorld(name) {
    const o = state.gltf && state.gltf.scene.getObjectByName(name);
    if (!o) return null;
    // matrixWorld 只在 render() 時更新；驗證腳本在同一個 JS 巨集任務裡連續拖好幾個
    // 時間點，中間不會插進 rAF，非主動更新就會讀到上一幀的舊值（看起來「完全沒動」）。
    o.updateWorldMatrix(true, false);
    const e = o.matrixWorld.elements;                     // 列主序：12/13/14 = x/y/z
    return [e[12], e[13], e[14]];
  },
  clipDur(name) {
    const act = state.actions.get(name || state.anim);
    return act ? act.getClip().duration : 0;
  },
  actionTime() {
    const act = state.actions.get(state.anim);
    return act ? act.time : -1;
  },
};

warehouse = new WarehouseManager({ state, scene, sfx, els, loadClass, loadCustomMeta, loadBuiltInMeta, loadThumbnailAsset, clearModel, frameCamera });

/* ------------------------------------------------------- 上傳圖片生成 */
/* 只有用 tools/serve.py 開才支援（file:// 開的頁面 POST 不回去，整區塊會隱藏）。
   生成 = 后端把圖片主色換到既有模組的調色盤上，骨架・7 段動作・節拍・音效整套沿用。 */
const studio = {
  els: {
    box: document.getElementById('studio'),
    drop: document.getElementById('drop'),
    pick: document.getElementById('pickFile'),
    thumb: document.getElementById('studioThumb'),
    swatches: document.getElementById('studioSwatches'),
    cls: document.getElementById('classSel'),
    label: document.getElementById('labelInput'),
    tint: document.getElementById('tintOn'),
    skin: document.getElementById('skinOn'),
    hair: document.getElementById('hairOn'),
    btn: document.getElementById('genBtn'),
    status: document.getElementById('genStatus'),
    result: document.getElementById('genResult'),
    custom: document.getElementById('customList'),
  },
  file: null,                                   // 待生成的圖片（DataTransfer 物件活不久，先抓下來）
  busy: false,
  cur: '',                                      // 畫布上目前是哪個自訂模組（'' = 內建五職業）
  custom: [],
};

function studioStatus(msg, kind) {
  studio.els.status.textContent = msg;
  studio.els.status.className = 'genStatus' + (kind ? ' ' + kind : '');
}

/* 主色预览：canvas 抽 5 個色，第一格（最多個數）加框 = 会被當成主色的那個 */
function paintSwatches(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const n = 24;
    const cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, n, n);
    const d = ctx.getImageData(0, 0, n, n).data;
    URL.revokeObjectURL(url);
    const tally = new Map();
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      const k = (d[i] >> 3 << 10) | (d[i + 1] >> 3 << 5) | (d[i + 2] >> 3);
      const e = tally.get(k) || [0, 0, 0, 0];
      e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2];
      tally.set(k, e);
    }
    const top = [...tally.values()].sort((a, b) => b[0] - a[0]).slice(0, 5)
      .map((e) => `rgb(${Math.round(e[1] / e[0])},${Math.round(e[2] / e[0])},${Math.round(e[3] / e[0])})`);
    studio.els.swatches.innerHTML =
      top.map((c, i) => `<i class="${i === 0 ? 'main' : ''}" style="background:${c}" title="${c}"></i>`).join('')
      || '<i class="muted">讀不到顏色</i>';
  };
  img.onerror = () => { URL.revokeObjectURL(url); studio.els.swatches.innerHTML = '<i class="muted">讀不到顏色</i>'; };
  img.src = url;
}

function pickImage(file) {
  if (!file) return;
  if (!/^image\//.test(file.type || '')) { studioStatus('這不是圖片檔案', 'err'); return; }
  if (file.size > 12 * 1024 * 1024) { studioStatus('圖片超過 12MB，換小一點的', 'err'); return; }
  studio.file = file;
  /* 上一張的 blob URL 要先釋放：img.src 換掉之後舊 URL 就沒人用了，
     不 revoke 的話每換一張圖就洩一個檔案的大小在記憶體裡（12MB × N 張）。 */
  if (studio.thumbUrl) URL.revokeObjectURL(studio.thumbUrl);
  const url = URL.createObjectURL(file);
  studio.thumbUrl = url;
  studio.els.thumb.src = url;
  studio.els.thumb.hidden = false;
  studio.els.drop.classList.add('hasImg');
  studio.els.drop.title = '再拖一張會取代';
  studio.els.btn.disabled = false;
  studioStatus(`${file.name} ${(file.size / 1024).toFixed(0)} KB — 選職業後按生成`, '');
  paintSwatches(file);
}

/* 打 /api/generate：參數放 query、body 就是圖片 bytes（和 tools/check_api.py 驗的同一套）。
   成功時回傳的就是這個模組的 meta.json 內容（key / file / thumb / sfx_key / bytes…）。 */
async function doGenerate() {
  if (!studio.file || studio.busy) return;
  studio.busy = true;
  studio.els.btn.disabled = true;
  const q = new URLSearchParams({
    class: studio.els.cls.value,
    label: studio.els.label.value.trim(),
    tint: studio.els.tint.checked ? '1' : '0',
    skin: studio.els.skin.checked ? '1' : '0',
    hair: studio.els.hair.checked ? '1' : '0',
  });
  studioStatus('生成中…', 'busy');
  try {
    const r = await fetch('/api/generate?' + q, { method: 'POST', body: studio.file });
    const m = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(m.error || `HTTP ${r.status}`);
    studioStatus(((m.log || [])[0] || m.key) + ' — 已載入到畫布', '');
    const dir = `assets/custom/${m.key}`;
    studio.els.result.innerHTML =
      `<span class="chip">${m.key} <a href="${assetUrl(m.file, '')}" download="${m.key}.glb">GLB</a>` +
      `<a href="${ROOT}/${dir}/meta.json" download="meta.json">meta</a>` +
      (m.thumb ? `<a href="${ROOT}/${m.thumb}" download="source.png">縮圖</a>` : '') +
      ` ・${(m.bytes / 1024).toFixed(0)}KB・${m.build_s}s</span>`;
    await loadCustomList();
    await loadCustom(m.key);
  } catch (e) {
    studioStatus('生成失敗：' + e.message, 'err');
  } finally {
    studio.busy = false;
    studio.els.btn.disabled = !studio.file;
  }
}

/* label 是用戶自己打的字，會進 title="…"，不轉義會被 " 關掉屬性inject */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* 自訂模組清單：/api/custom 回傳陣列（最新的排最前），點一下就把那個模組換到畫布上 */
async function loadCustomList() {
  let ok = true;
  try {
    const r = await fetch('/api/custom');
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    studio.custom = Array.isArray(j) ? j : (j.items || []);
  } catch (e) {
    studio.custom = [];
    ok = false;
  }
  studio.els.custom.innerHTML = studio.custom.length
    ? `<span class="cap">已生成 ${studio.custom.length} 個 ▸ 點一下換裝</span>` +
      studio.custom.map((c) =>
        `<button data-k="${c.key}" aria-selected="${c.key === studio.cur}" ` +
        `title="${esc(c.zh)}｜${esc((c.generated || '').slice(0, 16))}｜${esc(c.source_label || '')}">` +
        (c.thumb ? `<img src="${ROOT}/${c.thumb}" alt="">` : '') +
        `<i class="sw" style="background:${esc(c.accent || '#8a8f96')}"></i>` +
        `<span>${esc(c.zh)}</span>` +
        `<span class="kb">${c.key.slice(-6)}・${(c.bytes / 1024).toFixed(0)}KB</span></button>`).join('')
    : '';
  warehouse.syncCustom(studio.custom);
  for (const b of studio.els.custom.querySelectorAll('button')) {
    b.addEventListener('click', () => {
      sfx.init().then(() => sfx.unlock()).catch(() => {});
      loadCustom(b.dataset.k);
    });
  }
  return ok;
}

async function loadBuiltInMeta(key) {
  if (OFF && OFF[key]) return JSON.parse(offText(OFF[key].meta));
  const r = await fetch(`${ROOT}/assets/${key}/meta.json?v=20260112`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${key}/meta.json ${r.status}`);
  return await r.json();
}

/* 自訂模組的 meta：音效沿用原職業（sfx_key），音效檔沒複製一份，還是指向 assets/sfx */
async function loadCustomMeta(key) {
  const r = await fetch(`${ROOT}/assets/custom/${key}/meta.json?v=20260112`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`custom/${key}/meta.json ${r.status}`);
  return await r.json();
}

async function loadCustom(key) {
  try {
    const item = warehouse.catalog.find((x) => x.customMeta && x.customMeta.key === key);
    if (item) await warehouse.preview(item, false);
    else await loadClass(await loadCustomMeta(key));
    studio.cur = key;
    for (const b of studio.els.custom.querySelectorAll('button')) {
      b.setAttribute('aria-selected', String(b.dataset.k === key));
    }
    return true;
  } catch (e) {
    state.err = e.message;
    studioStatus('載入失敗：' + e.message, 'err');
    return false;
  }
}

/* 拖放 + 點選兩條路都要有；拖進來不合法的東西就擋掉（防拖 HTML 連結进来生成出一個垃圾模組） */
function bindStudio() {
  const d = studio.els.drop;
  ['dragenter', 'dragover'].forEach((ev) => d.addEventListener(ev, (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    d.classList.add('hot');
  }));
  ['dragleave', 'drop'].forEach((ev) => d.addEventListener(ev, () => d.classList.remove('hot')));
  d.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = [...(e.dataTransfer.files || [])].find((x) => /^image\//.test(x.type));
    if (!f) { studioStatus('拖進來的不是圖片檔案', 'err'); return; }
    pickImage(f);
  });
  studio.els.pick.addEventListener('change', () => pickImage(studio.els.pick.files[0]));
  studio.els.btn.addEventListener('click', doGenerate);
  studio.els.box.addEventListener('dragover', (e) => e.preventDefault());   // 瀏覽器預設會把拖入導航成開圖
}

function studioUnavailable(msg) {
  studio.els.box.classList.add('off');
  studioStatus(msg || '這頁要用 python tools/serve.py 開才能上傳生成（現在是本地檔案開啟）', 'err');
}

/* 上傳生成這塊掛給驗證腳本：Playwright 得用 JS 塞檔案再觸發生成
   （<input type=file> 是 hidden 的，用 click 點它不會開檔案窗，也塞不進去）。 */
CFG.model.studio = studio;
CFG.model.loadCustom = loadCustom;
CFG.model.loadCustomList = loadCustomList;
CFG.model.pickImage = pickImage;
CFG.model.doGenerate = doGenerate;

/* --------------------------------------------------------------- 匯出
   把「畫布上這個模組」交回用戶：.glb 進引擎、JSON 記造型 / 節拍 / 音效對應。

   GLB 給的是原始檔案的位元組，不是用 GLTFExporter 從場景再存一份：
   場景裡那份是 GLTFLoader 解析過的結果，再 dump 會重排貼圖編碼、丢自訂
   joint 命名與 doubleSided 之類的標記，用戶拿去引擎會看到「跟 assets/
   裡那個檔長得不一樣」，還以為生成跑偏了。
   來源兩條路：線上版 fetch assets/…；離線單檔版直接解內嵌的 base64，
   所以雙擊 dist/*.html 也能匯出。 */
const dl = { blob: null, name: '', bytes: 0, src: '', err: '' };

/* 這個模組會用到哪些音效：主線五條（走/攻/技/受擊/死）＋ 分層元件。
   只認 manifest（頁面別處也是讀它），寫死的清單會和新加的音效脱節。 */
function sfxNames(c) {
  c = c || state.cls;
  const man = sfx.manifest || {}, out = [];
  const add = (n) => { if (man[n] && !out.includes(n)) out.push(n); };
  for (const n of ['atk_', 'skill_', 'skill1_', 'skill2_', 'skill3_', 'meow_', 'hurt_', 'die_']) add(n + c);
  for (const v of Object.values(man)) {
    if (v.cls === c) for (const L of (v.layers || [])) add(L.name);
  }
  return out;
}

/* 造型 JSON：把 meta.json 挑出「接進遊戲要用到的」那些欄位。
   刻意不塞 tint_report / clusters 那種生成過程的中间資料——太大、
   而且用戶要改的是 tint 表本身（rebuild_custom.py 吃它就是）。
   傳參數不直接讀 state：一次下載五職業時要照每個職業各自的 meta 各建一份。 */
function buildStyle(m, cls, bones) {
  const man = sfx.manifest || {};
  const sfxOut = {};
  for (const n of sfxNames(cls)) {
    const v = man[n] || {};
    sfxOut[n] = { file: v.file || `assets/sfx/${n}.wav` };
    if (v.dur != null) sfxOut[n].dur = v.dur;
    if (v.loop_cycle != null) sfxOut[n].loop_cycle = v.loop_cycle;
    if (v.step_gap != null) sfxOut[n].step_gap = v.step_gap;
    if (v.layers) sfxOut[n].layers = v.layers;
  }
  const key = m.key || cls;
  const anims = { ...(m.anims || {}) }, beats = { ...(m.beats || {}) }, clipMap = { ...(m.clip_map || {}) };
  if (!m.boss) {
    for (const a of COMBAT_ANIMS) {
      const source = sourceAnim(m, a);
      if (anims[a] == null && anims[source] != null) anims[a] = anims[source];
      if (!beats[a] && beats[source]) beats[a] = beats[source];
      clipMap[a] = source;
    }
  }
  const j = {
    format: 'mu-style/1',                 // 欄位名稱的約定版本，将来改結構好判斷
    exported: new Date().toISOString(),
    key,
    class: m.sfx_key || m.class || cls,   // 音效與節套用哪一職業的
    custom: !!m.custom,
    zh: m.zh, en: m.en, tag: m.tag, weapon: m.weapon,
    color: m.color, accent: m.accent || ACCENT[m.color] || null,
    model: {
      file: m.file || `assets/${key}/model.glb`,
      bytes: m.bytes, verts: m.verts, tris: m.tris,
      materials: m.materials, textures: m.textures,
      bones: bones || null,
      note: m.chibi
        ? (m.rigged ? `完整貼圖 GLB · ${bones} 骨與 ${Object.keys(m.anims || {}).length} 段動作全部內含，不是單一動作匯出` : 'Tripo API 單圖生成貼圖 GLB（靜態模型，尚未綁骨）')
        : `完整 GLB · 骨架、${Object.keys(m.anims || {}).length} 段動作與內嵌貼圖全部內含，不是單一動作匯出`,
    },
    anims, clip_map: clipMap,
    anim_stamp: m.anim_stamp || null,     // 動作內容指紋：比對模組新舊用
    anim_version: m.anim_version || null,
    beats,
    sfx: sfxOut,
  };
  if (m.custom) {
    j.tint = m.tint || {};                 // 拿這份就能用 rebuild_custom 原樣重現配色
    j.source_label = m.source_label || null;
    j.image = m.image || null;
    j.generated = m.generated || null;
  }
  return JSON.stringify(j, null, 2);
}
const styleJson = () => buildStyle(state.meta || {}, state.cls, state.bones);

function dlName() { return `${(state.meta || {}).key || state.cls || 'model'}.glb`; }

/* 取 GLB 原始位元組（同一次匯出內快取，重點不要重複抓 1MB） */
async function fetchBytes(rel) {
  const r = await fetch(`${ROOT}/${rel}`);
  if (!r.ok) throw new Error(`${r.status} ${rel}`);
  return new Uint8Array(await r.arrayBuffer());
}

/* 一份 meta → GLB 的原始位元組。內嵌版只有內建五職業有（自訂模組一定要用伺服器）。 */
async function glbBytes(m) {
  if (OFF && OFF[m.key] && OFF[m.key].glb) return offBytes(OFF[m.key].glb);
  return await fetchBytes(m.file || `assets/${m.key || state.cls}/model.glb`);
}

async function modelBytes() {
  const name = dlName();
  if (dl.blob && dl.name === name && dl.bytes) return dl;
  const m = state.meta || {};
  const bytes = await glbBytes(m);
  dl.blob = new Blob([bytes], { type: 'model/gltf-binary' });
  dl.name = name;
  dl.bytes = bytes.length;
  dl.src = (OFF && OFF[m.key]) ? '内嵌資料' : (m.file || `assets/${m.key}/model.glb`);
  dl.err = '';
  return dl;
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // blob URL 不會自己釋放，立刻 revoke 會掐斷剛開始的下載 → 隔幾秒再收
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function downloadGlb() {
  try {
    const d = await modelBytes();
    saveBlob(d.blob, d.name);
    // meta.bytes 是生成當時記的大小，對不上就是清單與檔案分家了（值得講一聲）
    const claim = (state.meta || {}).bytes;
    const same = !claim || claim === d.bytes;
    dlNote(`${d.name} ${(d.bytes / 1024).toFixed(0)} KB 已下載（完整模型與全部動作；來源：${d.src}）` +
      (same ? '' : ` ⚠ meta.json 記的是 ${(claim / 1024).toFixed(0)} KB，跑 rebuild_custom 刷一下`),
      same ? '' : 'err');
  } catch (e) {
    dl.err = e.message;
    dlNote('匯出失敗：' + e.message, 'err');
  }
  buildExport();
}

function downloadJson() {
  const m = state.meta || {};
  saveBlob(new Blob([styleJson()], { type: 'application/json' }),
           `${(m.key || state.cls || 'model')}.style.json`);
  dlNote('造型 JSON 已下載（動作長度 / 命中節拍 / 音效對應 / 配色）', '');
}

/* 完整套件：GLB、原始 meta、造型 JSON、音效清單與 WAV／MP3 本體一次打包。 */
async function sfxBytes(name) {
  const info = sfx.manifest[name];
  if (!info?.file) throw new Error(`音效清單缺少 ${name}`);
  if (OFF_SFX[name]) return offBytes(OFF_SFX[name]);
  return await fetchBytes(info.file);
}

async function addCompleteModel(zip, m, cls, bones, used) {
  const key = m.key || cls;
  const modelRel = m.file || `assets/${key}/model.glb`;
  const names = sfxNames(cls);
  if (!names.length) throw new Error(`${key} 沒有可打包的音效`);
  zip.file(modelRel, await glbBytes(m));
  const metaRel = m.custom ? modelRel.replace(/\/[^/]+$/, '/meta.json') : `assets/${key}/meta.json`;
  zip.file(metaRel, JSON.stringify(m, null, 2));
  zip.file(`${key}.style.json`, buildStyle(m, cls, bones));
  for (const name of names) {
    const info = sfx.manifest[name];
    zip.file(info.file, await sfxBytes(name));
    used[name] = info;
  }
  return { key, soundCount: names.length };
}

let allBusy = false;
async function downloadCompleteZip(all) {
  if (allBusy) return;
  if (!window.JSZip) { dlNote('ZIP 元件尚未載入，請重新整理後再試。', 'err'); return; }
  const keys = all ? CLASS_ORDER.filter((k) => (state.metas || {})[k]) : [];
  if (all && keys.length < 2) { dlNote('五職業資料尚未載入完成。', 'err'); return; }
  const models = all
    ? keys.map((key) => ({ m: state.metas[key], cls: key, bones: null }))
    : [{ m: state.meta || {}, cls: state.cls, bones: state.bones }];
  allBusy = true;
  dl.err = '';
  try {
    const zip = new JSZip();
    const used = {};
    const summary = [];
    for (let i = 0; i < models.length; i++) {
      const item = models[i];
      dlNote(`正在收集完整套件 ${i + 1}/${models.length}：${item.m.key || item.cls}（模型、JSON、音效）`, '');
      summary.push(await addCompleteModel(zip, item.m, item.cls, item.bones, used));
    }
    zip.file('assets/sfx/manifest.json', JSON.stringify({ count: Object.keys(used).length, sfx: used }, null, 2));
    dlNote(`正在壓縮 ${summary.length} 個角色與 ${Object.keys(used).length} 個音效…`, '');
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const filename = all ? 'mu-five-classes-complete.zip' : `${summary[0].key}-complete.zip`;
    saveBlob(blob, filename);
    dlNote(`${filename} 已下載：模型、全部動作、JSON 與 ${Object.keys(used).length} 個 WAV／MP3 音效本體都已內含。`, '');
  } catch (e) {
    dl.err = e.message;
    dlNote('完整套件匯出失敗：' + e.message, 'err');
  } finally {
    allBusy = false;
    buildExport();
  }
}

function downloadPackage() { return downloadCompleteZip(false); }
function downloadAllClasses() { return downloadCompleteZip(true); }

function dlNote(msg, kind) {
  if (!els.dlNote) return;
  els.dlNote.textContent = msg;
  els.dlNote.className = 'dlNote' + (kind ? ' ' + kind : '');
}

/* 面板每次重建都要重畫匯出列（換模組就要改檔名與大小） */
function buildExport() {
  if (!els.dlBox) return;
  const m = state.meta || {};
  const kb = (m.bytes || dl.bytes || 0) / 1024;
  const rows = [
    { k: 'glb', n: `⬇️ ${dlName()}`, d: `${kb.toFixed(0)} KB`,
      s: m.chibi
        ? (m.rigged ? `整套完整 GLB：${state.bones} 骨、${Object.keys(m.anims || {}).length} 段動作、蒙皮、武器綁定與內嵌貼圖；不是單一動作` : '單圖生成貼圖 GLB，靜態展示與遊戲後製使用')
        : `整套完整 GLB：骨架、${Object.keys(m.anims || {}).length} 段動作與材質貼圖全在內；不是單一動作` },
    { k: 'json', n: '📄 造型 JSON', d: `${(m.verts || 0).toLocaleString()} 頂點`,
      s: '動作長度、出手/命中節拍、音效檔對應、配色（可原樣重現）' },
    { k: 'package', n: '📦 完整套件 ZIP', d: `GLB + JSON + ${sfxNames(state.cls).length} 個音效`,
      s: '模型、全部動作、原始 meta、造型 JSON、音效清單與 WAV／MP3 本體全部一起打包' },
  ];
  if (!m.custom) {
    rows.push({ k: 'all', n: '📦 五職業完整 ZIP', d: '模型＋JSON＋全部對應音效',
      s: '單一 ZIP 收好五職業完整套件；骨架同名可共用同一套動作，不再只有音效路徑' });
  }
  els.dlBox.innerHTML = rows.map((r) =>
    `<button data-x="${r.k}"><span class="n">${esc(r.n)}</span>` +
    `<span class="d">${esc(r.d)}</span><span class="sub">${esc(r.s)}</span></button>`).join('');
  const act = { glb: downloadGlb, json: downloadJson, package: downloadPackage, all: downloadAllClasses };
  for (const b of els.dlBox.querySelectorAll('button')) {
    b.addEventListener('click', () => { (act[b.dataset.x] || (() => {}))(); });
  }
  if (dl.err) dlNote('上次匯出失敗：' + dl.err, 'err');
}

/* 給驗證腳本：不用真下載也能拿到要存的內容與檔名 */
CFG.model.exportJson = styleJson;
CFG.model.exportName = dlName;
CFG.model.exportBytes = () => (dl.blob ? dl.bytes : 0);
CFG.model.fetchModelBytes = modelBytes;
CFG.model.sfxNames = sfxNames;
CFG.model.downloadGlb = downloadGlb;
CFG.model.downloadJson = downloadJson;
CFG.model.downloadPackage = downloadPackage;
CFG.model.downloadAllClasses = downloadAllClasses;

/* --------------------------------------------------------------- 開機 */
(async function boot() {
  try { await sfx.init(); } catch (e) { state.err = e.message; }
  try {
    if (OFF_MANIFEST) {                                    // 離線版：manifest 也内嵌
      sfx.manifest = OFF_MANIFEST;
    } else {
      const r = await fetch(`${ROOT}/assets/sfx/manifest.json?v=20260112`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`manifest.json ${r.status}`);
      sfx.manifest = (await r.json()).sfx;
    }
  } catch (e) {
    els.hud.textContent = '✖ ' + e.message;
    els.notice.hidden = false;                       // 八成是直接雙擊 html（file://）開的
    return;
  }
  const metas = {};
  if (OFF) {                                             // 離線版：meta 全部内嵌
    for (const k of Object.keys(OFF)) {
      metas[k] = JSON.parse(offText(OFF[k].meta));
      metas[k].offline = true;
    }
  } else {
    for (const k of CLASS_ORDER) {
      try {
        const r = await fetch(`${ROOT}/assets/${k}/meta.json?v=20260112`, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        metas[k] = await r.json();
      } catch (err) {
        metas[k] = { zh: k, en: k, tag: `meta.json 讀不到（${err.message}）` };
      }
    }
  }
  // 讀不到 meta.json 的職業會變成只剩 zh/en/tag 的佔位，不能当成「可匯出」
  state.metas = Object.fromEntries(CLASS_ORDER.filter((k) => metas[k]?.file).map((k) => [k, metas[k]]));
  const classKeys = CLASS_ORDER.filter((k) => metas[k] && !warehouse.deleted.has(`CHR-${k}`));
  els.list.innerHTML = classKeys.map((k, i) =>
    `<button data-k="${k}" aria-selected="${i === 0}" title="${metas[k].tag}（Alt+${i + 1}）">` +
    `<span class="zh">${metas[k].zh}</span><span class="en">${metas[k].en}</span></button>`).join('');
  for (const b of els.list.querySelectorAll('button')) {
    b.addEventListener('click', () => {
      sfx.init().then(() => sfx.unlock()).catch(() => {});
      const item = warehouse.catalog.find((x) => x.type === 'character' && x.classKey === b.dataset.k);
      if (item) warehouse.preview(item); else loadClass(b.dataset.k);
    });
  }
  resize();
  // 由倉庫選擇第一個未刪除資產；不要先固定載入劍士再套用刪除名單。
  await warehouse.boot();
  requestAnimationFrame(loop);
  bindStudio();
  if (OFF) {
    studioUnavailable('離線版不需要伺服器：模型、動作、音效都已内嵌，雙擊 html 就能開。' +
                      '上傳圖片生成新模組請跑線上版（python tools/serve.py）');
  } else if (location.protocol === 'file:') {
    studioUnavailable();                                  // 雙擊 html 开的，POST 打不出去
  } else {
    loadCustomList().then((ok) => {
      if (!ok) {
        studioStatus('連不到 /api/custom — 生成要有後端（python tools/serve.py）', 'err');
      }
    });
  }
}());
