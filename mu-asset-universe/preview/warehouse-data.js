/* MU 資產倉庫：所有內容由固定種子產生，重新整理後編號、屬性與數值一致。 */

export const ELEMENTS = {
  light: { zh: '光', color: '#ffe89a', emissive: '#fff2b3', skill: '聖耀審判', damage: '聖光傷害' },
  earth: { zh: '地', color: '#b98a5a', emissive: '#d6a05f', skill: '大地崩鳴', damage: '震地傷害' },
  fire:  { zh: '火', color: '#ff6b3d', emissive: '#ff3f1f', skill: '煉獄隕爆', damage: '燃燒傷害' },
  ice:   { zh: '冰', color: '#75d9ff', emissive: '#65cfff', skill: '極寒封印', damage: '冰晶傷害' },
  wind:  { zh: '風', color: '#74edc2', emissive: '#62efbc', skill: '風暴裂刃', damage: '風刃傷害' },
  dark:  { zh: '暗', color: '#ad7aff', emissive: '#8b4dff', skill: '深淵蝕噬', damage: '暗影傷害' },
  poison:{ zh: '毒', color: '#9bdd45', emissive: '#8ed42d', skill: '萬毒霧界', damage: '劇毒傷害' },
};
export const ELEMENT_KEYS = Object.keys(ELEMENTS);

export const BASE_WAREHOUSES = [
  { id: 'all', name: '全部資產', icon: '◆', virtual: true, description: '跨倉庫總覽' },
  { id: 'characters', name: '職業英雄', icon: '♙', description: '五位全新 3D 職業、自訂角色與已購人物' },
  { id: 'npcs', name: '商店 NPC', icon: '⚜', description: '角色商人與商店' },
  { id: 'src-chibi-monsters', name: 'Q 版怪物', icon: '♞', studio: true, topic: 'chibi-monsters', description: 'Q 版、卡通與可愛風格怪物 · 殭屍另有專屬倉庫' },
  { id: 'src-chibi-bosses', name: 'Q 版 BOSS', icon: '♛', studio: true, topic: 'chibi-bosses', description: 'Q 版、卡通與可愛風格 BOSS · Q 版機器人 BOSS 優先歸此' },
  { id: 'src-robots', name: '素材・機器人', icon: '♙', studio: true, topic: 'robots', description: '機器人、機甲、生化人與機械生命 · 不含載具、家電或維修人員' },

  { id: 'rig-real', name: '真實骨骼', icon: '♜', virtual: true, rig: 'real', description: '原目錄明確標示，或已保存 GLB 實際檢查到蒙皮骨架的素材；未確認者不誤標' },
  { id: 'rig-procedural', name: '程序骨骼', icon: '♗', virtual: true, rig: 'procedural', description: '本專案程序化生成骨架的職業角色、NPC 與 Q 版角色' },
  { id: 'src-people', name: '素材・人物', icon: '♙', studio: true, sourceCat: '人物', description: '素材頁人物目錄 · 點選後保存原始 GLB' },
  { id: 'src-monsters', name: '素材・怪物', icon: '♞', studio: true, sourceCat: '怪物', description: '一般怪物目錄 · Q 版怪物與殭屍另有專屬倉庫' },
  { id: 'src-zombies', name: '素材・殭屍', icon: '☠', studio: true, topic: 'zombies', description: '殭屍、活屍與亡靈行走角色 · 獨立專屬倉庫' },
  { id: 'src-animals', name: '素材・動物', icon: '♧', studio: true, sourceCat: '動物', description: '野生、農場、寵物、鳥類與恐龍；魚類和昆蟲另有專屬倉庫' },
  { id: 'src-fish', name: '素材・魚類', icon: '♓', studio: true, topic: 'fish', description: '魚類、海洋生物與水族素材 · 獨立專屬倉庫' },
  { id: 'src-insects', name: '素材・昆蟲', icon: '✾', studio: true, topic: 'insects', description: '昆蟲與節肢動物 · 排除板球選手等原目錄錯標' },
  { id: 'src-bosses', name: '素材・BOSS', icon: '♚', studio: true, sourceCat: 'BOSS', description: '一般 BOSS 目錄 · Q 版 BOSS 與機器人另有專屬倉庫' },
  { id: 'src-mounts', name: '素材・座騎', icon: '♘', studio: true, sourceCat: '座騎', description: '素材頁座騎目錄 · 點選後保存原始 GLB' },
  { id: 'src-vehicles', name: '素材・載具', icon: '▰', studio: true, sourceCat: '載具', description: '船艇與其他載具 · 汽車、飛機、坦克另有專屬倉庫' },
  { id: 'src-cars', name: '素材・汽車', icon: '▱', studio: true, topic: 'cars', description: '汽車、機車、道路載具與配件 · 坦克獨立分類' },
  { id: 'src-aircraft', name: '素材・飛機', icon: '✈', studio: true, topic: 'aircraft', description: '飛機、航空器與航空配件 · 不含飛行員或地勤人物' },
  { id: 'src-tanks', name: '素材・坦克', icon: '▣', studio: true, topic: 'tanks', description: '坦克與裝甲戰車 · 不含油箱、水塔或背心' },
  { id: 'src-weapons', name: '素材・武器', icon: '⚔', studio: true, sourceCat: '武器', description: '素材頁武器目錄 · 點選後保存原始 GLB' },
  { id: 'src-equipment', name: '素材・裝備', icon: '⬟', studio: true, sourceCat: '裝備', description: '素材頁裝備目錄 · 點選後保存原始 GLB' },
  { id: 'src-props', name: '素材・道具', icon: '◆', studio: true, sourceCat: '道具', description: '一般道具目錄 · 家具另有專屬倉庫' },
  { id: 'src-furniture', name: '素材・家具', icon: '▤', studio: true, topic: 'furniture', description: '桌椅、床櫃、沙發、層架與收納家具 · 家電獨立分類' },
  { id: 'src-appliances', name: '素材・家電', icon: '⌂', studio: true, topic: 'appliances', description: '家用電器、電子設備與個人護理電器 · 獨立專屬倉庫' },
  { id: 'src-environment', name: '素材・環境', icon: '▧', studio: true, sourceCat: '環境', description: '自然場景、建築、環境物件與露營用品 · 獨立專屬倉庫' },
  { id: 'src-plants', name: '素材・植物', icon: '♣', studio: true, sourceCat: '植物', description: '素材頁植物目錄 · 點選後保存原始 GLB' },
  { id: 'src-effects', name: '素材・特效', icon: '✦', studio: true, sourceCat: '特效', description: '素材頁特效目錄 · 點選後保存原始 GLB' },
  { id: 'favorites', name: '我的最愛', icon: '★', virtual: true, description: '收藏的模組' },
];

export const FESTIVALS = [
  { month: 1, name: '元旦曙光', en: 'New Year', primary: '#e9c46a', secondary: '#4cc9f0', motif: 'star', weapon: '曙光' },
  { month: 2, name: '新春祥龍', en: 'Lunar New Year', primary: '#d92f3d', secondary: '#f4c95d', motif: 'dragon', weapon: '祥龍' },
  { month: 3, name: '戀心誓約', en: 'Valentine', primary: '#ff7f9f', secondary: '#ffe0e8', motif: 'heart', weapon: '戀心' },
  { month: 4, name: '復活月兔', en: 'Easter', primary: '#c8a2e8', secondary: '#f7e46b', motif: 'bunny', weapon: '月兔' },
  { month: 5, name: '櫻花漫舞', en: 'Sakura', primary: '#f5a6bd', secondary: '#fff1f4', motif: 'flower', weapon: '櫻吹雪' },
  { month: 6, name: '端午龍舟', en: 'Dragon Boat', primary: '#2a9d8f', secondary: '#e9c46a', motif: 'dragon', weapon: '破浪' },
  { month: 7, name: '七夕星河', en: 'Star Festival', primary: '#667eea', secondary: '#f8d7ff', motif: 'star', weapon: '星河' },
  { month: 8, name: '仲夏海風', en: 'Summer', primary: '#2ec4e6', secondary: '#ffe66d', motif: 'sun', weapon: '海潮' },
  { month: 9, name: '中秋月華', en: 'Moon Festival', primary: '#f4d35e', secondary: '#28356f', motif: 'moon', weapon: '月華' },
  { month: 10, name: '萬聖夜宴', en: 'Halloween', primary: '#f77f00', secondary: '#5f2c82', motif: 'pumpkin', weapon: '南瓜' },
  { month: 11, name: '感恩豐收', en: 'Harvest', primary: '#bc6c25', secondary: '#dda15e', motif: 'leaf', weapon: '豐收' },
  { month: 12, name: '聖誕雪頌', en: 'Christmas', primary: '#c1121f', secondary: '#f1faee', motif: 'snow', weapon: '雪頌' },
];

export const FAMILIES = [
  { id: 'beast', zh: '魔獸', prefix: ['赤牙', '裂角', '荒原', '鐵尾', '雷鬃'] },
  { id: 'undead', zh: '亡靈', prefix: ['枯骨', '哀嚎', '墓穴', '縛靈', '腐誓'] },
  { id: 'golem', zh: '魔像', prefix: ['玄岩', '重錘', '裂地', '古銅', '城塞'] },
  { id: 'dragon', zh: '龍族', prefix: ['燼翼', '霜鱗', '蒼穹', '深淵', '蝕骨'] },
  { id: 'insect', zh: '蟲族', prefix: ['毒針', '甲殼', '掘地', '飛鐮', '蜂刺'] },
  { id: 'elemental', zh: '元素', prefix: ['聖輝', '地脈', '焰心', '冰魄', '風靈'] },
  { id: 'demon', zh: '惡魔', prefix: ['夜角', '血翼', '咒瞳', '冥火', '暗裔'] },
  { id: 'abyss', zh: '深海', prefix: ['潮牙', '深鰭', '珊瑚', '漩渦', '墨觸'] },
  { id: 'plant', zh: '植靈', prefix: ['荊棘', '古木', '花冠', '藤蔓', '孢子'] },
  { id: 'mech', zh: '機械', prefix: ['鋼核', '磁軌', '齒輪', '爐心', '殲滅'] },
];

const CLASS_INFO = [
  { key: 'swordsman', name: '緋紅聖殿騎士', en: 'Swordsman', gender: 'male', role: '劍士・近戰防衛', weapon: '聖殿長劍', price: 12000 },
  { key: 'mage', name: '星詠秘法師', en: 'Mage', gender: 'female', role: '魔法師・元素輸出', weapon: '星詠長杖', price: 16000 },
  { key: 'archer', name: '蒼林風行者', en: 'Archer', gender: 'female', role: '弓箭手・遠程速射', weapon: '蒼林長弓', price: 18000 },
  { key: 'magicword', name: '闇月魔劍士', en: 'Magic Sword', gender: 'male', role: '魔劍士・魔武混合', weapon: '闇月雙刃', price: 22000 },
  { key: 'priest', name: '曦光聖導師', en: 'Priest', gender: 'female', role: '聖導師・治癒輔助', weapon: '曦光聖翼', price: 25000 },
];
export const CLASS_KEYS = CLASS_INFO.map((c) => c.key);
export const CLASS_GENDERS = Object.fromEntries(CLASS_INFO.map((c) => [c.key, c.gender]));

const CHIBI_INFO = [
  { key: 'red-swordsman', classKey: 'swordsman', name: 'Q 版・緋紅小劍士', en: 'Chibi Crimson Swordsman', gender: 'male', weapon: '銀刃巨劍', subtitle: '原圖復刻 · 棕髮紅甲與銀刃巨劍' },
  { key: 'blue-mage', classKey: 'mage', name: 'Q 版・蒼藍小法師', en: 'Chibi Azure Mage', gender: 'female', weapon: '藍晶法杖', subtitle: '原圖復刻 · 藍帽長髮與藍晶法杖' },
  { key: 'green-archer', classKey: 'archer', name: 'Q 版・翠影小弓手', en: 'Chibi Forest Archer', gender: 'male', weapon: '森林長弓', subtitle: '原圖復刻 · 綠兜帽、箭筒與長弓' },
  { key: 'arcane-gunner', classKey: 'mage', name: 'Q 版・星紫小砲手', en: 'Chibi Arcane Gunner', gender: 'female', weapon: '星輝魔導砲', subtitle: '原圖復刻 · 雙包紫髮與星輝魔導砲' },
];
export const CHIBI_FAVORITES = CHIBI_INFO.map((c) => `CHIBI-${c.key}`);

const PHOTO_MAGE_INFO = {
  id: 'CHR-mage-1221-q', key: 'mage-1221-q', classKey: 'mage',
  name: 'Q 版・暗黑版EVA', en: 'Chibi Dark EVA', gender: 'female',
  weapon: '星藍水晶法杖', subtitle: '原圖人物復刻 · 黑髮低髻、白口罩與星藍法杖',
};
export const PHOTO_MAGE_FAVORITES = [PHOTO_MAGE_INFO.id];

const BOSS_INFO = [
  { key: 'purple-bat', name: '紫翼蝙蝠', elements: ['wind', 'dark'], bones: 28, skill: '紫翼音波・蝙蝠旋陣', attack: 238, defense: 118 },
  { key: 'ember-dragon', name: '赤焰幼龍', elements: ['fire'], bones: 28, skill: '燼翼龍息・隕火', attack: 268, defense: 142 },
  { key: 'moss-golem', name: '苔岩巨像', elements: ['earth'], bones: 21, skill: '地裂岩崩・藤蔓', attack: 246, defense: 218 },
  { key: 'green-slime', name: '綠史萊姆', elements: ['poison'], bones: 3, skill: '酸液彈・毒沼', attack: 196, defense: 105 },
  { key: 'mushroom-sprite', name: '蘑菇精', elements: ['poison'], bones: 11, skill: '孢子彈幕・毒霧', attack: 208, defense: 112 },
  { key: 'flame-boar', name: '火焰野豬', elements: ['fire', 'earth'], bones: 21, skill: '火焰衝鋒・熔岩裂地', attack: 252, defense: 168 },
  { key: 'goblin', name: '哥布林', elements: ['wind'], bones: 21, skill: '風刃旋斬', attack: 226, defense: 126 },
  { key: 'skeleton-warrior', name: '骷髏戰士', elements: ['dark'], bones: 21, skill: '亡靈貫矛', attack: 244, defense: 154 },
  { key: 'pink-rabbit', name: '粉兔', elements: ['light'], bones: 23, skill: '聖光星彈', attack: 218, defense: 132 },
  { key: 'cyclops', name: '紫色獨眼怪', elements: ['ice'], bones: 11, skill: '魔眼冰晶光束', attack: 258, defense: 146 },
  { key: 'mimic', name: '寶箱怪', elements: ['dark', 'earth'], bones: 5, skill: '金幣漩渦・吞噬咬合', attack: 262, defense: 188 },
  { key: 'black-cat', name: '黑貓', elements: ['dark', 'wind'], bones: 20, skill: '夜影突進・交叉爪光', attack: 236, defense: 116 },
];
export const BOSS_FAVORITES = BOSS_INFO.map((b) => `BOSS-${b.key}`);

const CREATURE_TITLES = ['巡獵者', '守衛', '撕裂者', '潛伏者', '掠食者', '狂戰士', '術士', '統御者', '巨獸', '先鋒',
  '刺客', '咒靈', '追跡者', '毀滅者', '守望者', '突襲者', '腐化者', '執行者', '吞噬者', '君王'];
const BOSS_TITLES = ['災厄主宰', '深淵帝王', '遠古暴君', '終焉使者', '禁域之王'];
const NPC_NAMES = ['蕾雅', '卡恩', '米雅', '洛德', '艾琳', '賽恩', '諾拉', '維克', '露娜', '奧斯卡', '伊芙', '雷恩'];
const NPC_PLACES = ['勇者大陸', '仙蹤林', '冰風谷', '亞特蘭蒂斯', '死亡沙漠', '天空之城'];

export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function creatureStats(seed, level, boss) {
  const r = seeded(seed);
  const scale = boss ? 4.2 : 1;
  return {
    level,
    hp: Math.round((850 + level * 125 + r() * 450) * scale),
    attack: Math.round((75 + level * 9 + r() * 35) * (boss ? 2.3 : 1)),
    defense: Math.round((28 + level * 4.5 + r() * 20) * (boss ? 1.8 : 1)),
    speed: +(0.75 + r() * 1.5).toFixed(2),
    crit: +(3 + r() * (boss ? 18 : 10)).toFixed(1),
  };
}

export function createCatalog() {
  const items = [];
  for (const c of CLASS_INFO) {
    items.push({
      id: `CHR-${c.key}`, type: 'character', warehouse: 'characters', classKey: c.key,
      name: c.name, en: c.en, subtitle: `${c.role} · ${c.weapon}`, gender: c.gender,
      thumb: `pose_${c.key}_idle.png`, level: 1, price: c.price, rarity: '史詩',
      attack: c.key === 'swordsman' ? 168 : 142, defense: 120, seed: 100 + items.length,
    });
  }
  for (let i = 0; i < 12; i++) {
    const c = CLASS_INFO[i % CLASS_INFO.length];
    items.push({
      id: `NPC-${String(i + 1).padStart(2, '0')}`, type: 'npc', warehouse: 'npcs',
      classKey: c.key, name: `${NPC_NAMES[i]}・角色商人`, en: `Character Merchant ${i + 1}`,
      subtitle: `${NPC_PLACES[i % NPC_PLACES.length]} · 販賣五職業角色`, gender: c.gender,
      thumb: `pose_${c.key}_idle.png`, seed: 700 + i, price: 0, rarity: i % 4 === 0 ? '名人商人' : '旅行商人',
      primary: FESTIVALS[i].primary, secondary: FESTIVALS[i].secondary, motif: FESTIVALS[i].motif,
    });
  }
  for (const c of CHIBI_INFO) {
    items.push({
      id: `CHIBI-${c.key}`, type: 'character', warehouse: 'characters', classKey: c.classKey,
      modelKey: `chibi-${c.key}`, chibi: true, name: c.name, en: c.en, subtitle: c.subtitle,
      gender: c.gender, thumb: `chibi_${c.key}.png`, level: 1, price: 0, rarity: '原圖復刻',
      attack: 160, defense: 120, seed: 900 + items.length,
    });
  }
  {
    const c = PHOTO_MAGE_INFO;
    items.push({
      id: c.id, type: 'character', warehouse: 'characters', classKey: c.classKey,
      modelKey: c.key, chibi: true, photoChibi: true, name: c.name, en: c.en,
      subtitle: c.subtitle, gender: c.gender, thumb: 'mage_1221_q.png', level: 1,
      price: 0, rarity: '原圖人物復刻', attack: 172, defense: 124, seed: 1100,
    });
  }
  // 舊十二隻 Q 版 BOSS 已下架；磁碟模型保留，不再建立卡片。
  return items;
}

export function formatNumber(n) {
  return Number(n || 0).toLocaleString('zh-Hant-TW');
}
