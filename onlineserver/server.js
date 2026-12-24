'use strict';
/* =====================================================================
   OnLine — 多人連線遊戲伺服器
   ---------------------------------------------------------------------
   與前端 bundle 的協議完全相容：
     POST /actions   {action, args, actionCallId}  ->  {data: ...}
   帳號：前端 clientKey（crypto.randomUUID，存在 localStorage）就是帳號 id，
        角色資料落地成 JSON，退出遊戲再進入會完整保留。
   房間同步：前端每秒呼叫 sync()，伺服器回最新房間狀態，因此不需要 WebSocket。
   ===================================================================== */

const http = require('http');
const fs = require('fs');
const path = require('path');

const DATA = require('./gameData.json');
const MONSTER_SEED = require('./monstersSeed.json');
const LOOKS = require('./looks.json');

const PORT = process.env.PORT || 3000;
const SAVE_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(__dirname, 'public');

/* ---------------- 帳號 / 存檔 ----------------
   存檔位置優先序：
     1) SAVE_URL + SAVE_TOKEN  -> 外部 HTTP 儲存（例如 jsonbin.io）
        （Render 免費方案沒有 Persistent Disk，必須用外部儲存，
          否則服務一重啟/重新部署就會遺失角色資料）
     2) 本機檔案系統（開發用）                                        */
const SAVE_URL = process.env.SAVE_URL || '';
const SAVE_TOKEN = process.env.SAVE_TOKEN || '';
const CACHE = new Map();          // clientKey -> char
const DIRTY = new Set();
let flushTimer = null;

function key2file(k) {
  return path.join(SAVE_DIR, String(k).replace(/[^A-Za-z0-9_-]/g, '') + '.json');
}
function loadChar(key) {
  if (CACHE.has(key)) return CACHE.get(key);
  try {
    const raw = fs.readFileSync(key2file(key), 'utf8');
    const ch = JSON.parse(raw);
    CACHE.set(key, ch);
    return ch;
  } catch (e) { return null; }
}
function saveChar(key, ch) {
  CACHE.set(key, ch);
  DIRTY.add(key);
  if (!flushTimer) {
    flushTimer = setTimeout(flush, 1500);
    if (flushTimer.unref) flushTimer.unref();
  }
}
function writeLocal(key, ch) {
  try {
    fs.mkdirSync(SAVE_DIR, { recursive: true });
    fs.writeFileSync(key2file(key), JSON.stringify(ch));
  } catch (e) { console.error('[save] ' + e.message); }
}

/* 外部儲存（jsonbin.io 風格：GET /latest 取、PUT 整包） */
async function remoteAll() {
  if (!SAVE_URL) return null;
  const sep = SAVE_URL.includes('?') ? '&' : '?';
  const url = SAVE_URL + sep + 'ts=' + Date.now();
  const r = await fetch(url, { headers: { 'X-Master-Key': SAVE_TOKEN } });
  if (!r.ok) throw new Error('remote GET ' + r.status);
  const j = await r.json();
  return (j && typeof j === 'object') ? j : {};
}
async function remotePut(all) {
  if (!SAVE_URL) return;
  const r = await fetch(SAVE_URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Master-Key': SAVE_TOKEN },
    body: JSON.stringify(all),
  });
  if (!r.ok) throw new Error('remote PUT ' + r.status);
}
let remoteCache = null;
async function loadRemote(key) {
  if (!SAVE_URL) return null;
  try {
    if (!remoteCache) remoteCache = await remoteAll();
    const ch = remoteCache[key];
    if (ch) CACHE.set(key, ch);
    return ch || null;
  } catch (e) {
    console.error('[load-remote] ' + e.message);
    return null;
  }
}
async function loadCharAsync(key) {
  if (CACHE.has(key)) return CACHE.get(key);
  const r = await loadRemote(key);
  if (r) return r;
  try {
    const raw = fs.readFileSync(key2file(key), 'utf8');
    const ch = JSON.parse(raw);
    CACHE.set(key, ch);
    return ch;
  } catch (e) { return null; }
}
async function flush() {
  flushTimer = null;
  if (!DIRTY.size) return;
  const keys = [...DIRTY];
  DIRTY.clear();
  if (SAVE_URL) {
    try {
      if (!remoteCache) remoteCache = await remoteAll();
      for (const k of keys) remoteCache[k] = CACHE.get(k);
      await remotePut(remoteCache);
      console.log('[flush] ' + keys.length + ' 個角色已寫入外部儲存');
    } catch (e) {
      // 寫入失敗就把 dirty 標記放回去，下次再試
      keys.forEach(k => DIRTY.add(k));
      console.error('[flush] ' + e.message);
      setTimeout(flush, 5000);
    }
  } else {
    keys.forEach(k => writeLocal(k, CACHE.get(k)));
  }
}
function expNeed(lv) { return Math.round(80 * Math.pow(1.18, lv - 1)); }

function newChar(key, nickname, classId) {
  const st = DATA.classStats[classId] || DATA.classStats.knight;
  return {
    publicId: key, nickname: nickname || '玩家', classId: classId || 'knight',
    level: 1, exp: 0, expNeed: 80, gold: 300, gems: 0, fragments: 0,
    enhance: 0, enhanceFails: 0, potions: 10, mpPotions: 5,
    hp: st.hp, maxHp: st.hp, mp: st.mp, maxMp: st.mp, atk: st.atk, def: st.def,
    mapId: 'lorencia', x: 1200, y: 900, partyId: null, kills: 0,
    weaponName: null, equipAtk: 0, equipDef: 0, petAtk: 0,
    weaponRarity: -1, weaponLevel: 0, jobTier: 0,
    jobQuestProgress: 0, jobQuestNeed: 300, runeLevel: 0,
    awakenGrass: 0, awakenLevel: 0, costumesOwned: [], costumeEquipped: '',
    mountId: '', mountActive: false,
    siegeTickets: 0, siegeEntriesToday: 0, siegeEndsAt: 0,
    siegeKills: 0, siegeEliteKills: 0, siegeBossKills: 0,
    inventory: [], pets: [],
    questIdx: 0, questProgress: 0, questRound: 1,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/* ---------------- 房間 ---------------- */
const CHANNELS = [
  { code: 'ch1', name: '頻道 1 · 勇者' },
  { code: 'ch2', name: '頻道 2 · 仙蹤' },
  { code: 'ch3', name: '頻道 3 · 冰風' },
];
const rooms = new Map();
const clientRoom = new Map();   // clientKey -> room code

function getRoom(code, name) {
  let r = rooms.get(code);
  if (!r) {
    r = {
      code, name: name || code,
      players: new Map(),
      monsters: MONSTER_SEED.map(m => Object.assign({}, m, {
        color: (LOOKS.monsterLooks[m.kind] || {}).body || '#8a7fa8',
        color2: (LOOKS.monsterLooks[m.kind] || {}).belly || '#c9b6e8',
      })),
      boss: { hp: 50000, maxHp: 50000, respawnAt: 0, debuffUntil: 0, dotUntil: 0, dotDamage: 0 },
      chat: [], drops: [], invites: [],
      quest: { idx: 0, progress: 0, round: 1, shared: false },
    };
    rooms.set(code, r);
  }
  return r;
}
function roomOf(key) {
  const code = clientRoom.get(key);
  return code ? rooms.get(code) : null;
}
function charOf(key) {
  const r = roomOf(key);
  if (!r) return null;
  const p = r.players.get(key);
  return p ? p.char : null;
}
function playerView(p) {
  const c = p.char;
  return {
    publicId: c.publicId, nickname: c.nickname, classId: c.classId, level: c.level,
    mapId: c.mapId, x: c.x, y: c.y, hp: c.hp, maxHp: c.maxHp,
    partyId: c.partyId, enhance: c.enhance,
    lastSkill: p.lastSkill || null, lastSkillAt: p.lastSkillAt || 0,
    castTx: p.castTx === undefined ? null : p.castTx,
    castTy: p.castTy === undefined ? null : p.castTy,
    weaponRarity: c.weaponRarity, castTarget: p.castTarget || null,
    castSkill: p.castSkill || null,
    petKind: p.petKind || null, petName: p.petName || null,
    petGolden: !!p.petGolden, petBoss: !!p.petBoss, jobTier: c.jobTier,
    costumeEquipped: c.costumeEquipped, mountId: c.mountId,
    mountActive: !!c.mountActive, pets: c.pets || [],
  };
}
function roomState(r, key) {
  const c = charOf(key);
  const players = [];
  r.players.forEach(p => players.push(playerView(p)));
  return {
    me: c ? Object.assign({}, c) : null,
    pets: c ? (c.pets || []) : [],
    drops: r.drops,
    inventory: c ? (c.inventory || []) : [],
    room: { code: r.code, name: r.name },
    players,
    monsters: r.monsters,
    boss: r.boss,
    quest: r.quest,
    chat: r.chat.slice(-40),
    invite: r.invites.filter(i => i.to === key),
    pendingHeal: null,
    serverNow: Date.now(),
  };
}

/* ---------------- 戰鬥 ---------------- */
function hitDamage(skillId, ch, targetDef) {
  const sk = DATA.skills[skillId];
  const mult = sk ? sk.total / 1000 : 1;          // spin 3350 -> 3.35x
  let dmg = Math.max(1, Math.round(mult * ch.atk - (targetDef || 0) * 0.3));
  const crit = Math.random() < 0.12;
  if (crit) dmg = Math.round(dmg * 1.8);
  return { damage: dmg, crit };
}
function grantExp(ch, amount) {
  ch.exp += amount;
  let ups = 0;
  while (ch.exp >= ch.expNeed && ch.level < 200) {
    ch.exp -= ch.expNeed;
    ch.level++;
    ch.expNeed = expNeed(ch.level);
    ch.maxHp += 6; ch.maxMp += 2; ch.atk += 1; ch.def += 0.5 | 0;
    ch.hp = ch.maxHp; ch.mp = ch.maxMp;
    ups++;
  }
  return ups;
}
function resolveAttack(r, ch, args) {
  const sk = DATA.skills[args.skillId];
  const isBoss = args.monsterId === 'boss' || args.boss === true || args.boss === 'boss';
  if (isBoss) {
    const h = hitDamage(args.skillId, ch, 14);
    r.boss.hp = Math.max(0, r.boss.hp - h.damage);
    const killed = r.boss.hp <= 0;
    let expGain = Math.floor(h.damage / 2);
    if (killed) {
      r.boss.hp = r.boss.maxHp;
      r.boss.respawnAt = Date.now() + 180000;
      ch.siegeBossKills++; ch.kills++;
      expGain = 800;
      grantExp(ch, expGain);
    }
    return {
      damage: h.damage,
      /* hits 留空 -> 前端會用 ol(xe.damage, skill.hits) 自己生成 hit 物件，
         形狀才一定正確（伺服器給數字會讓前端讀不到 .color 而崩潰） */
      hits: [], crit: h.crit, killed,
      bossKilled: killed, expGain, grand: false, dotDamage: 0, dotTicks: 0,
      aoeHits: [], loot: null,
    };
  }
  const mon = r.monsters.find(m => String(m.id) === String(args.monsterId));
  if (!mon) return { damage: 0, hits: [], crit: false, killed: false, aoeHits: [], loot: null };
  const h = hitDamage(args.skillId, ch, 2);
  mon.hp = Math.max(0, mon.hp - h.damage);
  const killed = mon.hp <= 0;
  let expGain = 0, drop = null;
  if (killed) {
    mon.hp = mon.maxHp;
    mon.respawnAt = Date.now() + 45000;
    ch.kills++;
    expGain = 14 * mon.level;
    grantExp(ch, expGain);
    drop = {
      id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      kind: mon.kind, x: mon.x, y: mon.y, at: Date.now(), name: mon.name,
    };
    r.drops.push(drop);
    if (r.drops.length > 60) r.drops.shift();
    r.quest.progress++;
  }
  return {
    damage: h.damage, hits: [], crit: h.crit, killed,
    expGain, drop, grand: false, dotDamage: 0, dotTicks: 0, aoeHits: [], loot: null,
  };
}

/* ---------------- 動作 ---------------- */
function touch(ch) { ch.updatedAt = Date.now(); }

const ACTIONS = {
  /* --- 大廳 --- */
  async getLobby(args) {
    const key = args.clientKey;
    const saved = await loadCharAsync(key);
    const roomsOut = CHANNELS.map(c => {
      const r = rooms.get(c.code);
      return { code: c.code, name: c.name, online: r ? r.players.size : 0 };
    });
    // 玩家自己建立的房間也列出來
    rooms.forEach(r => {
      if (!CHANNELS.some(c => c.code === r.code)) {
        roomsOut.push({ code: r.code, name: r.name, online: r.players.size });
      }
    });
    return {
      me: saved ? { nickname: saved.nickname, classId: saved.classId } : null,
      rooms: roomsOut,
    };
  },

  async joinRoom(args) {
    const key = args.clientKey;
    const code = args.roomCode || 'ch1';
    const r = getRoom(code, args.roomName);
    let ch = await loadCharAsync(key);
    if (!ch) ch = newChar(key, args.nickname, args.classId);
    else {
      // 重新登入：保留等級金幣等，只更新暱稱與職業外觀
      if (args.nickname) ch.nickname = args.nickname;
      if (args.classId) ch.classId = args.classId;
      ch.hp = ch.maxHp; ch.mp = ch.maxMp;
    }
    // 換房間
    const prev = clientRoom.get(key);
    if (prev && prev !== code) {
      const pr = rooms.get(prev);
      if (pr) pr.players.delete(key);
    }
    clientRoom.set(key, code);
    const p = r.players.get(key) || {};
    p.char = ch;
    p.lastSkill = null; p.lastSkillAt = 0; p.castTx = null; p.castTy = null;
    p.castTarget = null; p.petKind = null; p.petName = null;
    r.players.set(key, p);
    touch(ch);
    saveChar(key, ch);
    r.chat.push({ id: 'm' + Date.now(), nickname: ch.nickname, classId: ch.classId, text: '加入了遊戲！', at: Date.now(), system: true });
    return roomState(r, key);
  },

  leaveRoom(args) {
    const key = args.clientKey;
    const r = roomOf(key);
    const ch = charOf(key);
    if (ch) { touch(ch); saveChar(key, ch); }
    if (r) {
      r.players.delete(key);
      if (ch) r.chat.push({ id: 'm' + Date.now(), nickname: ch.nickname, classId: ch.classId, text: '離開了遊戲', at: Date.now(), system: true });
    }
    clientRoom.delete(key);
    return {};
  },

  /* --- 每秒同步：這就是多人同步的核心 --- */
  sync(args) {
    const key = args.clientKey;
    const r = roomOf(key);
    if (!r) return {};
    const ch = charOf(key);
    if (ch) {
      if (typeof args.x === 'number') ch.x = args.x;
      if (typeof args.y === 'number') ch.y = args.y;
      if (typeof args.hp === 'number') ch.hp = Math.max(0, Math.min(ch.maxHp, args.hp));
      if (typeof args.mp === 'number') ch.mp = Math.max(0, Math.min(ch.maxMp, args.mp));
      if (args.mapId) ch.mapId = args.mapId;
    }
    return roomState(r, key);
  },

  /* --- 戰鬥 --- */
  attack(args) {
    const r = roomOf(args.clientKey); const ch = charOf(args.clientKey);
    if (!r || !ch) return { damage: 0, hits: [], crit: false, killed: false };
    const out = resolveAttack(r, ch, args);
    touch(ch); saveChar(args.clientKey, ch);
    return out;
  },
  attackBoss(args) {
    args.boss = 'boss';
    return ACTIONS.attack(args);
  },
  beginCast(args) {
    const r = roomOf(args.clientKey);
    if (r) {
      const p = r.players.get(args.clientKey);
      if (p) {
        p.castTx = args.tx === undefined ? null : args.tx;
        p.castTy = args.ty === undefined ? null : args.ty;
        p.castTarget = args.targetId === undefined ? null : args.targetId;
        p.lastSkill = args.skillId; p.lastSkillAt = Date.now();
        const sk = DATA.skills[args.skillId];
        const el = DATA.classes[p.char.classId] || 'light';
        p.castSkill = sk ? { id: sk.id, name: sk.name, color: sk.color,
          color2: sk.color2, deep: sk.color2, glyph: (LOOKS.elements[el] || {}).glyph || '*',
          el: el, hits: sk.hits, ult: !!sk.ult, self: !!sk.self } : null;
      }
    }
    return {};
  },
  castHeal(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return { healed: 0, hits: [] };
    const healed = Math.min(ch.maxHp - ch.hp, 30);
    ch.hp += healed;
    touch(ch); saveChar(args.clientKey, ch);
    return { healed, hits: [healed] };
  },
  petAttack(args) { return ACTIONS.attack(args); },
  pickupDrop(args) {
    const r = roomOf(args.clientKey); const ch = charOf(args.clientKey);
    if (!r || !ch) return {};
    const i = r.drops.findIndex(d => String(d.id) === String(args.dropId));
    if (i >= 0) {
      const d = r.drops.splice(i, 1)[0];
      ch.gold += 5;
      ch.inventory.push({ id: d.id, kind: d.kind, name: d.name, at: Date.now() });
      if (ch.inventory.length > 60) ch.inventory.shift();
    }
    touch(ch); saveChar(args.clientKey, ch);
    return { picked: 1 };
  },

  /* --- 道具 / 養成 --- */
  usePotion(args) {
    const ch = charOf(args.clientKey);
    if (!ch || ch.potions <= 0) return { healed: 0 };
    ch.potions--; const healed = Math.min(ch.maxHp - ch.hp, 60);
    ch.hp += healed; touch(ch); saveChar(args.clientKey, ch);
    return { healed, hits: [healed] };
  },
  useManaPotion(args) {
    const ch = charOf(args.clientKey);
    if (!ch || ch.mpPotions <= 0) return { healed: 0 };
    ch.mpPotions--; const healed = Math.min(ch.maxMp - ch.mp, 40);
    ch.mp += healed; touch(ch); saveChar(args.clientKey, ch);
    return { healed, hits: [healed] };
  },
  buyPotions(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    const n = Math.max(1, Math.min(99, args.count | 0));
    const cost = n * 20;
    if (ch.gold < cost) return { error: '金幣不足' };
    ch.gold -= cost; ch.potions += n; touch(ch); saveChar(args.clientKey, ch);
    return { bought: n, gold: ch.gold };
  },
  buyManaPotions(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    const n = Math.max(1, Math.min(99, args.count | 0));
    const cost = n * 25;
    if (ch.gold < cost) return { error: '金幣不足' };
    ch.gold -= cost; ch.mpPotions += n; touch(ch); saveChar(args.clientKey, ch);
    return { bought: n, gold: ch.gold };
  },
  autoEquipBest(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    ch.equipAtk = Math.max(ch.equipAtk, ch.enhance * 2);
    ch.equipDef = Math.max(ch.equipDef, ch.enhance);
    touch(ch); saveChar(args.clientKey, ch);
    return { equipAtk: ch.equipAtk, equipDef: ch.equipDef };
  },
  equipItem(args) { const ch = charOf(args.clientKey); if (ch) { touch(ch); saveChar(args.clientKey, ch); } return {}; },
  sellItem(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    ch.gold += 10; touch(ch); saveChar(args.clientKey, ch);
    return { gold: ch.gold };
  },
  sellJunk(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    ch.gold += 25; ch.inventory = []; touch(ch); saveChar(args.clientKey, ch);
    return { gold: ch.gold };
  },
  enhance(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    if (ch.gold < 500) return { error: '金幣不足' };
    ch.gold -= 500;
    const ok = Math.random() < 0.7;
    if (ok) { ch.enhance++; ch.equipAtk = ch.enhance * 3; ch.equipDef = ch.enhance * 2; }
    else { ch.enhanceFails++; }
    touch(ch); saveChar(args.clientKey, ch);
    return { enhance: ch.enhance, success: ok, equipAtk: ch.equipAtk, equipDef: ch.equipDef };
  },
  upgradeRune(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    if (ch.gold < 800) return { error: '金幣不足' };
    ch.gold -= 800; ch.runeLevel++; ch.atk += 2;
    touch(ch); saveChar(args.clientKey, ch);
    return { runeLevel: ch.runeLevel, atk: ch.atk };
  },
  awakenSkill(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    if (ch.awakenGrass < 10) return { error: '素材不足' };
    ch.awakenGrass -= 10; ch.awakenLevel++; ch.atk += 3; ch.maxHp += 10; ch.hp = ch.maxHp;
    touch(ch); saveChar(args.clientKey, ch);
    return { awakenLevel: ch.awakenLevel, atk: ch.atk };
  },
  claimJobAdvance(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    if (ch.jobQuestProgress < ch.jobQuestNeed) return { error: '任務未完成' };
    ch.jobQuestProgress = 0; ch.jobTier++;
    touch(ch); saveChar(args.clientKey, ch);
    return { jobTier: ch.jobTier };
  },
  claimQuest(args) {
    const r = roomOf(args.clientKey); const ch = charOf(args.clientKey);
    if (!r || !ch) return {};
    const gained = r.quest.progress;
    r.quest.progress = 0;
    r.quest.idx = (r.quest.idx + 1) % 3;
    ch.questIdx = r.quest.idx; ch.questProgress = 0; ch.questRound++;
    ch.gold += 100 * gained;
    grantExp(ch, 40 * gained);
    touch(ch); saveChar(args.clientKey, ch);
    return { progress: gained, gold: ch.gold, exp: ch.exp, level: ch.level, quest: r.quest };
  },
  toggleMount(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    ch.mountActive = !!args.active;
    if (ch.mountActive && !ch.mountId) ch.mountId = 'horse';
    touch(ch); saveChar(args.clientKey, ch);
    return { mountActive: ch.mountActive, mountId: ch.mountId };
  },
  setActivePet(args) { const ch = charOf(args.clientKey); if (ch) { touch(ch); saveChar(args.clientKey, ch); } return {}; },
  discardPet(args) { const ch = charOf(args.clientKey); if (ch) { touch(ch); saveChar(args.clientKey, ch); } return {}; },
  buyCostume(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    if (ch.gold < 1200) return { error: '金幣不足' };
    ch.gold -= 1200;
    const id = 'c' + Math.random().toString(36).slice(2, 8);
    ch.costumesOwned.push(id);
    touch(ch); saveChar(args.clientKey, ch);
    return { costumesOwned: ch.costumesOwned, gold: ch.gold };
  },
  equipCostume(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    ch.costumeEquipped = args.id || '';
    touch(ch); saveChar(args.clientKey, ch);
    return { costumeEquipped: ch.costumeEquipped };
  },
  buySiegeTicket(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    const n = Math.max(1, Math.min(20, args.count | 0));
    if (ch.gold < 300 * n) return { error: '金幣不足' };
    ch.gold -= 300 * n; ch.siegeTickets += n;
    touch(ch); saveChar(args.clientKey, ch);
    return { siegeTickets: ch.siegeTickets, gold: ch.gold };
  },
  enterSiege(args) {
    const ch = charOf(args.clientKey);
    if (!ch) return {};
    if (ch.siegeTickets <= 0) return { error: '沒有攻城票' };
    ch.siegeTickets--; ch.siegeEntriesToday++;
    touch(ch); saveChar(args.clientKey, ch);
    return { siegeEntriesToday: ch.siegeEntriesToday };
  },
  exitSiege(args) { const ch = charOf(args.clientKey); if (ch) { touch(ch); saveChar(args.clientKey, ch); } return {}; },

  /* --- 社交 --- */
  sendChat(args) {
    const r = roomOf(args.clientKey); const ch = charOf(args.clientKey);
    if (!r || !ch) return {};
    const msg = {
      id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      nickname: ch.nickname, classId: ch.classId, text: String(args.text || args.message || '').slice(0, 200),
      at: Date.now(), system: false,
    };
    r.chat.push(msg);
    if (r.chat.length > 200) r.chat.shift();
    return { chat: r.chat.slice(-40) };
  },
  inviteParty(args) {
    const r = roomOf(args.clientKey); const ch = charOf(args.clientKey);
    if (!r || !ch) return {};
    r.invites.push({ nickname: ch.nickname, to: args.target || args.nickname || '', at: Date.now() });
    return {};
  },
  acceptParty(args) {
    const r = roomOf(args.clientKey); const ch = charOf(args.clientKey);
    if (!r || !ch) return {};
    ch.partyId = args.from || 'party-' + Date.now();
    touch(ch); saveChar(args.clientKey, ch);
    return { partyId: ch.partyId };
  },
  declineParty(args) { return {}; },
  leaveParty(args) {
    const ch = charOf(args.clientKey);
    if (ch) { ch.partyId = null; touch(ch); saveChar(args.clientKey, ch); }
    return { partyId: null };
  },
};

/* ---------------- HTTP ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type,x-request-id',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  };

  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }

  if (req.method === 'POST' && (url === '/actions' || url.endsWith('/actions'))) {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(body || '{}'); } catch (e) { parsed = {}; }
      const act = String(parsed.action || '');
      const fn = ACTIONS[act];
      let out = { data: {} };
      const run = async () => {
        if (!fn) return { data: {} };
        return { data: await fn(parsed.args || {}, act) };
      };
      run().then(o => {
        res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, CORS));
        res.end(JSON.stringify(o));
      }).catch(e => {
        console.error('[action ' + act + '] ' + e.stack);
        res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, CORS));
        res.end(JSON.stringify({ error: { message: String(e.message) } }));
      });
    });
    return;
  }

  if (url === '/health') {
    res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, CORS));
    return res.end(JSON.stringify({
      ok: true, rooms: rooms.size,
      players: [...rooms.values()].reduce((a, r) => a + r.players.size, 0),
      saved: (() => { try { return fs.readdirSync(SAVE_DIR).length; } catch (e) { return 0; } })(),
      uptime: Math.round(process.uptime()),
    }));
  }

  // 附帶遊戲檔（可選：讓前端與後端同源）
  const file = url === '/' ? '/index.html' : url;
  const fp = path.join(PUBLIC_DIR, path.normalize(file).replace(/^([/\\])+/, ''));
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    res.writeHead(200, Object.assign({ 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' }, CORS));
    return fs.createReadStream(fp).pipe(res);
  }

  res.writeHead(404, Object.assign({ 'content-type': 'text/plain; charset=utf-8' }, CORS));
  res.end('not found');
});

server.listen(PORT, () => {
  console.log('[OnLine] listening on :' + PORT + '  saves -> ' + SAVE_DIR);
});
