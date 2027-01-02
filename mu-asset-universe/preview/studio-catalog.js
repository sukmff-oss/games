const CATALOG_URL = '../assets/studio/catalog.json?v=20260111';
const LOCAL_INDEX_URL = '../assets/studio/local-index.json?v=20260111';
const MAX_BYTES = 160 * 1024 * 1024;
const DB_NAME = 'mu-studio-assets-v1';
const DB_STORE = 'models';
const ALLOWED_HOSTS = new Set(['raw.githubusercontent.com', 'cdn.mint.gg', 'cdn.3dassets.dev']);
const downloads = new Map();
let serviceAvailable = true;

export const STUDIO_CATEGORY_WAREHOUSES = {
  人物: 'src-people', 怪物: 'src-monsters', 動物: 'src-animals', BOSS: 'src-bosses',
  座騎: 'src-mounts', 載具: 'src-vehicles', 武器: 'src-weapons', 裝備: 'src-equipment',
  道具: 'src-props', 環境: 'src-environment', 植物: 'src-plants', 特效: 'src-effects',
};

const APPLIANCE_NAME = /hair[ -]dryer|electric[ -](?:shaver|toothbrush)|washing[ -]machine|dishwasher|microwave|refrigerator|vacuum[ -]cleaner|water[ -]heater|electric[ -]kettle|rice[ -]cooker|coffee[ -](?:machine|maker)|food[ -]processor/i;
const FISH_NAME = /(?:^|[\s-])(?:fish|goldfish|guppy|betta|discus|angelfish|clownfish|shark|octopus|squid|eel|salmon|tuna|koi|shrimp|prawn|crab|lobster|jellyfish|seahorse|whale|dolphin|orca|walrus|seal|turtle)(?:$|[\s-])/i;
const INSECT_NAME = /(?:^|[\s-])(?:bee|caterpillar|ant|butterfly|moth|beetle|weevil|mosquito|dragonfly|ladybug|cockroach|spider|tarantula|cricket|grasshopper|worm|fly|wasp|mantis|centipede|scorpion)(?:$|[\s-])/i;
const ANIMAL_NAMESPACES = ['mint-farm-animals-', 'mint-wild-', 'mint-pets-', 'mint-birds-', 'mint-dinosaurs-'];
const AIRCRAFT_IDS = new Set(['old-acrobaticPlane_variants', 'old-aerobatic_plane', 'old-aerobatic_plane_neural', 'old-ufo']);
const FISH_IDS = new Set(['old-fish', 'old-fish_neural', 'old-shark', 'old-octopus_customRig', 'rig-shark-113']);
const ZOMBIE_NAME = /zombie|living[ -]dead|殭屍|活屍/i;
const CHIBI_MONSTER_NAME = /chibi|cartoon|cute|toon|stylized/i;
const ROBOT_NAME = /robot|android|cyborg|機器人|機甲|(?:^|[\s-])mecha?(?:$|[\s-])/i;
const ROBOT_CATEGORIES = new Set(['人物', 'BOSS', '動物', '環境']);
const FURNITURE_WORDS = new Set('armchair bookshelf cabinet chair couch desk dresser furniture lamp nightstand shelf sofa stool table wardrobe bed bench cupboard drawer vanity ottoman'.split(' '));

// 原目錄的 cat/sub 有已知錯標；主題倉庫以素材群組優先，名稱只作明確規則補足。
export function studioWarehouse(raw) {
  const id = String(raw.id || '');
  const name = String(raw.name || '');
  const words = new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const furnitureName = [...words].some((word) => FURNITURE_WORDS.has(word));
  if (ZOMBIE_NAME.test(name)) return 'src-zombies';
  if (raw.cat === 'BOSS' && CHIBI_MONSTER_NAME.test(name)) return 'src-chibi-bosses';
  if (ROBOT_CATEGORIES.has(raw.cat) && (raw.sub === 'human_robot' || ROBOT_NAME.test(name))) return 'src-robots';
  if (raw.cat === '怪物' && CHIBI_MONSTER_NAME.test(name)) return 'src-chibi-monsters';
  const vehicleNamespace = id.startsWith('mint-cars-') || id.startsWith('mint-aircraft-') || raw.cat === '載具';
  if (vehicleNamespace && /(?:^|[\s-])tank(?:$|[\s-])/i.test(name)) return 'src-tanks';
  if (id.startsWith('mint-aircraft-') || AIRCRAFT_IDS.has(id)) return 'src-aircraft';
  if (id.startsWith('mint-cars-') || id === 'toycar') return 'src-cars';
  if (id.startsWith('mint-sea-') || FISH_IDS.has(id) || raw.sub === 'animal_fish' || (!id.startsWith('mint-characters-') && FISH_NAME.test(name))) return 'src-fish';
  if (id.startsWith('mint-insects-') || (raw.sub === 'animal_insect' && !id.startsWith('mint-characters-')) || (!id.startsWith('mint-characters-') && INSECT_NAME.test(name))) return 'src-insects';
  if (id.startsWith('mint-electronics-') || (id.startsWith('mint-bathroom-') && APPLIANCE_NAME.test(name)) || /desktop[ -]computer/i.test(name)) return 'src-appliances';
  if (raw.cat === '道具' && !id.startsWith('mint-buildings-') && !id.startsWith('mint-camping-') && (raw.sub === 'prop_furniture' || furnitureName)) return 'src-furniture';
  if (ANIMAL_NAMESPACES.some((prefix) => id.startsWith(prefix)) || (raw.cat === '動物' && !id.startsWith('mint-characters-'))) return 'src-animals';
  if (id.startsWith('mint-buildings-') || id.startsWith('mint-camping-') || raw.cat === '環境') return 'src-environment';
  if (id.startsWith('mint-characters-') && raw.cat === '動物') return 'src-people';
  return STUDIO_CATEGORY_WAREHOUSES[raw.cat];
}

export function hasRealSkeleton(item) {
  if (!item.studio) return false;
  return item.saved ? item.bones > 0 : Boolean(item.sourceRigged);
}

export const SOURCE_SUB_ZH = {
  human_real: '真實人物', human_style: '風格化人物', human_cartoon: 'Q 版／卡通人物',
  human_blocky: '方塊人物', human_head: '頭部模型', human_body: '身體／手部',
  human_robot: '機器人／生化人', human_mascot: '吉祥物', human_animal: '擬人動物', human_racer: '賽車人物',
  mon_beast: '魔獸', mon_demon: '惡魔', mon_dragon: '龍族', mon_ooze: '軟泥',
  animal_wild: '野生動物', animal_bird: '鳥類', animal_fish: '水生動物', animal_insect: '昆蟲', animal_pet: '寵物',
  boss_beast: 'BOSS・魔獸', boss_human: 'BOSS・人形',
  mount_beast: '魔獸座騎', mount_horse: '馬匹座騎', mount_vehicle: '機械座騎', mount_bird: '飛行座騎',
  vehicle_car: '陸上載具', vehicle_boat: '船艇', vehicle_air: '飛行載具', vehicle_misc: '其他載具',
  wpn_blade: '刀劍', wpn_firearm: '槍械', wpn_axe: '斧錘', wpn_spear: '長柄武器',
  equip_cloth: '服裝裝備', equip_weapon: '武器配件',
  prop_food: '食物', prop_machine: '機械裝置', prop_container: '容器', prop_furniture: '家具', prop_misc: '其他道具',
  env_nature: '自然場景', env_building: '建築場景', env_prop: '環境物件', env_decor: '場景裝飾', env_plant: '環境植物',
  plant_veg: '花草植被', plant_tree: '樹木',
  fx_magic: '魔法特效', fx_particle: '粒子特效', fx_ele_chaos: '混沌特效', fx_ele_holy: '聖光特效',
  fx_ele_shadow: '暗影特效', fx_ele_uni: '通用元素特效', fx_ele_thunder: '雷電特效', fx_ele_ice: '冰霜特效',
  fx_ele_fire: '火焰元素特效', fx_fire: '火焰特效', uncategorized: '未分類',
};

export function personStyle(item) {
  if (item.sourceCat !== '人物') return '';
  if (item.sourceSub === 'human_blocky') return 'blocky';
  if (['human_cartoon', 'human_mascot', 'human_animal'].includes(item.sourceSub)) return 'chibi';
  if (item.sourceSub === 'human_real') return 'realistic';
  if (item.sourceSub === 'human_style') return 'stylized';
  if (['human_head', 'human_body'].includes(item.sourceSub)) return 'parts';
  if (item.sourceSub === 'human_racer') return 'racer';
  return 'other';
}

async function responseJson(response, fallback) {
  try { return await response.json(); } catch { return { error: fallback }; }
}

function openBrowserStore() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

async function readBrowserAssets() {
  const db = await openBrowserStore();
  if (!db) return new Map();
  try {
    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const request = tx.objectStore(DB_STORE).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const result = new Map();
    for (const record of records) {
      if (!record?.metadata?.id || !record.buffer?.byteLength) continue;
      const url = URL.createObjectURL(new Blob([record.buffer], { type: 'model/gltf-binary' }));
      result.set(record.metadata.id, { ...record.metadata, url, storage: 'browser' });
    }
    return result;
  } catch { return new Map(); }
  finally { db.close(); }
}

async function writeBrowserAsset(metadata, buffer) {
  const db = await openBrowserStore();
  if (!db) throw new Error('瀏覽器沒有可用的 IndexedDB 保存空間');
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put({ id: metadata.id, metadata, buffer });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('瀏覽器保存失敗'));
      tx.onabort = () => reject(tx.error || new Error('瀏覽器保存已中止'));
    });
  } finally { db.close(); }
}

function inspectBrowserGlb(buffer) {
  if (buffer.byteLength < 20) throw new Error('下載的 GLB 檔案不完整');
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('來源不是有效的 GLB 檔案');
  const version = view.getUint32(4, true);
  const declared = view.getUint32(8, true);
  const chunkLength = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (version !== 2 || declared !== buffer.byteLength || chunkType !== 0x4e4f534a) throw new Error('GLB 標頭或 JSON chunk 不完整');
  if (chunkLength < 2 || chunkLength > buffer.byteLength - 20) throw new Error('GLB JSON chunk 長度異常');
  let document;
  try { document = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, chunkLength))); }
  catch { throw new Error('GLB JSON 無法解析'); }
  const external = [];
  for (const kind of ['buffers', 'images']) {
    for (const resource of document[kind] || []) {
      if (resource.uri && !String(resource.uri).startsWith('data:')) external.push(String(resource.uri));
    }
  }
  const skins = document.skins || [];
  return {
    bones: Math.max(0, ...skins.map((skin) => (skin.joints || []).length)),
    skins: skins.length,
    animations: (document.animations || []).length,
    meshes: (document.meshes || []).length,
    extensionsRequired: document.extensionsRequired || [],
    external,   // 外部資源清單：預覽可保留（相對 URI 以來源目錄解析），但無法存成單一 GLB
  };
}

async function downloadInBrowser(item, options = {}) {
  const source = new URL(item.sourceUrl);
  if (source.protocol !== 'https:' || !ALLOWED_HOSTS.has(source.hostname)) throw new Error('下載主機不在允許清單');
  let response;
  try { response = await fetch(source.href, { credentials: 'omit', cache: 'force-cache' }); }
  catch (error) { throw new Error(`瀏覽器無法連接素材來源：${error.message}`); }
  if (!response.ok) throw new Error(`素材來源回應 HTTP ${response.status}`);
  const length = Number(response.headers.get('Content-Length') || 0);
  if (length > MAX_BYTES) throw new Error('模型超過 160 MB 上限');
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_BYTES) throw new Error('模型超過 160 MB 上限');
  const info = inspectBrowserGlb(buffer);
  if (info.external.length && !options.allowExternal) {
    throw new Error(`這個 GLB 還需要 ${info.external.length} 個外部資源，單檔保存無法完整預覽`);
  }
  let sha256 = '';
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buffer.slice(0));
    sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  const metadata = {
    id: item.sourceId, safeId: item.safeId, name: item.name, cat: item.sourceCat, sub: item.sourceSub,
    source: item.source, license: item.license, sourceUrl: item.sourceUrl,
    bytes: buffer.byteLength, sha256, ...info, downloadedAt: new Date().toISOString(), finalUrl: response.url,
  };
  if (info.external.length) {
    // 外部資源（貼圖／bin）必須以來源目錄為基準解析；blob: URL 沒有目錄脈絡，
    // 落地會變成缺資源的壞檔。預覽情境直接用來源 URL 載入，不落地保存。
    return { ...metadata, url: source.href, storage: 'memory', previewOnly: true };
  }
  let storage = 'browser';
  try { await writeBrowserAsset(metadata, buffer); }
  catch { storage = 'memory'; }
  return { ...metadata, url: URL.createObjectURL(new Blob([buffer], { type: 'model/gltf-binary' })), storage };
}

/* 舊快取的 local-index.json 可能是絕對路徑（'/assets/...'），在子路徑部署下
   會解析成網域根目錄而 404 → 一律正規化成相對於 preview/ 的路徑。 */
function normalizeLocalUrl(url) {
  if (typeof url !== 'string') return url;
  if (url.startsWith('/assets/')) return `../${url.slice(1)}`;
  return url;
}

export async function loadStudioCatalog() {
  const response = await fetch(CATALOG_URL, { cache: 'no-store' });
  if (!response.ok) throw new Error(`素材目錄讀取失敗（HTTP ${response.status}）`);
  const data = await response.json();
  let local = { items: [] };
  let localError = '';
  try {
    const localResponse = await fetch('/api/studio/local');
    const payload = await responseJson(localResponse, '本地保存服務沒有回應 JSON');
    if (!localResponse.ok) throw new Error(payload.error || `HTTP ${localResponse.status}`);
    local = payload;
    serviceAvailable = true;
  } catch {
    serviceAvailable = false;
    try {
      const localResponse = await fetch(LOCAL_INDEX_URL, { cache: 'no-store' });
      if (localResponse.ok) local = await localResponse.json();
    } catch { /* 目錄與瀏覽器保存仍可使用 */ }
    localError = '目前使用瀏覽器保存模式：可見卡片會自動下載並顯示 3D 預覽，模型保存在此瀏覽器。';
  }
  const browser = await readBrowserAssets();
  const project = new Map((local.items || []).map((item) => [item.id,
    { ...item, storage: 'project', url: normalizeLocalUrl(item.url) }]));
  const items = data.items.map((raw) => {
    const disk = project.get(raw.id) || browser.get(raw.id);
    const sourceRigged = Boolean(raw.rigged) || (raw.tags || []).some((tag) => String(tag).includes('骨架'));
    const subLabel = SOURCE_SUB_ZH[raw.sub] || raw.sub;
    return {
      id: `SRC-${raw.id}`, sourceId: raw.id, safeId: raw.safeId,
      type: 'source', studio: true, warehouse: studioWarehouse(raw),
      sourceCat: raw.cat, sourceSub: raw.sub, sourceSubLabel: subLabel,
      source: raw.source, sourceUrl: raw.url,
      sourcePage: raw.referencePage || disk?.referencePage || data.sourcePage,
      license: raw.license, note: raw.note, name: raw.name, en: raw.source,
      reconstructed: Boolean(raw.reconstructed || disk?.reconstructed),
      subtitle: `${raw.cat}／${subLabel} · ${raw.source}`,
      rarity: (raw.reconstructed || disk?.reconstructed) ? '本地重建版' : sourceRigged ? '目錄標示有骨架' : '原始 GLB 素材', icon: raw.icon || '◈',
      tags: Array.isArray(raw.tags) ? raw.tags : [], sourceSize: raw.size || '—',
      sourceRigged, triangles: raw.triangles || '—',
      saved: Boolean(disk), savedKind: disk?.storage || '', localUrl: disk?.url || '', bytes: disk?.bytes || 0,
      sha256: disk?.sha256 || '', bones: disk?.bones || 0,
      animationCount: disk?.animations || 0, meshCount: disk?.meshes || 0,
    };
  });
  if (items.some((item) => !item.warehouse)) throw new Error('素材目錄含有未對應的分類');
  return { items, total: data.total, savedCount: project.size + browser.size, localError };
}

export function applyStudioSaved(item, saved) {
  if (item.localUrl?.startsWith('blob:') && item.localUrl !== saved.url) URL.revokeObjectURL(item.localUrl);
  Object.assign(item, {
    saved: true, savedKind: saved.storage || 'project', localUrl: saved.url, bytes: saved.bytes,
    sha256: saved.sha256 || '', bones: saved.bones || 0,
    animationCount: saved.animations || 0, meshCount: saved.meshes || 0,
    pending: false, downloadError: '', previewError: '',
  });
  return item;
}

export async function saveStudioAsset(item, options = {}) {
  const cacheKey = options.allowExternal ? `${item.sourceId}:preview` : item.sourceId;
  if (downloads.has(cacheKey)) return downloads.get(cacheKey);
  const task = (async () => {
    if (serviceAvailable) {
      try {
        const response = await fetch(`/api/studio/download?id=${encodeURIComponent(item.sourceId)}`, { method: 'POST' });
        const payload = await responseJson(response, '下載服務沒有回應 JSON');
        if (!response.ok) throw new Error(payload.error || `模型保存失敗（HTTP ${response.status}）`);
        if (!payload.url || !payload.bytes) throw new Error('下載服務沒有回傳有效的本地 GLB');
        return { ...payload, storage: 'project' };
      } catch (error) {
        // 只有「服務不存在／連不上」才停用後端保存；內容層級錯誤（例如 400 素材本身
        // 有外部資源）不能讓後端保存整個失效，否則後續素材都只能存到瀏覽器。
        if (/HTTP 404|HTTP 405|HTTP 502|HTTP 503|Failed to fetch|NetworkError|Load failed|沒有回應 JSON/i.test(error.message)) {
          serviceAvailable = false;
        }
      }
    }
    return downloadInBrowser(item, options);
  })();
  downloads.set(cacheKey, task);
  try { return await task; }
  finally { downloads.delete(cacheKey); }
}

export function studioMeta(item) {
  return {
    key: item.safeId, studio: true, reconstructed: Boolean(item.reconstructed), zh: item.name, en: item.source,
    // 貼圖外掛、無法單檔保存的素材：改用來源網址直接預覽（相對 URI 由來源目錄解析）。
    file: item.previewSourceUrl || item.localUrl, bytes: item.bytes,
    tag: `${item.sourceCat}／${item.sourceSubLabel}`,
    weapon: item.reconstructed ? '本地重建素材，不套用職業武器' : '原始素材，不套用職業武器',
    source_name: item.source, license_note: item.license,
    rig_type: item.bones ? `GLB 實際 ${item.bones} 骨` : 'GLB 未含蒙皮骨架',
  };
}
