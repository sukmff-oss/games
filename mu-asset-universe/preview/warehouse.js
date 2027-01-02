import { BASE_WAREHOUSES, CHIBI_FAVORITES, PHOTO_MAGE_FAVORITES, CLASS_GENDERS, ELEMENTS, createCatalog, formatNumber } from './warehouse-data.js?v=20260111';
import { ModelThumbnailManager } from './model-thumbnails.js?v=20260111';
import { loadStudioCatalog, saveStudioAsset, applyStudioSaved, studioMeta, personStyle, hasRealSkeleton } from './studio-catalog.js?v=20260111';

const STORE_KEY = 'mu.asset.warehouse.v1';
const PAGE_SIZE = 24;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (id) => document.getElementById(id);

function readStore() {
  const base = { favorites: [...CHIBI_FAVORITES, ...PHOTO_MAGE_FAVORITES], locations: {}, deleted: [], customWarehouses: [], gold: 99999, purchases: [], chibiFavoritesV1: true, photoMageFavoritesV1: true, studioIssues: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return base;
    return {
      favorites: Array.isArray(raw.favorites) ? raw.favorites.filter((x) => typeof x === 'string' && !x.startsWith('BOSS-')) : [],
      locations: raw.locations && typeof raw.locations === 'object' ? raw.locations : {},
      deleted: Array.isArray(raw.deleted) ? raw.deleted.filter((x) => typeof x === 'string') : [],
      customWarehouses: Array.isArray(raw.customWarehouses) ? raw.customWarehouses.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && !['q版怪物', 'q版boss'].includes(x.name.replace(/\s/g, '').toLowerCase())).slice(0, 20) : [],
      gold: Number.isFinite(raw.gold) ? Math.max(0, Math.floor(raw.gold)) : 99999,
      purchases: Array.isArray(raw.purchases) ? raw.purchases.filter((x) => typeof x === 'string') : [],
      chibiFavoritesV1: raw.chibiFavoritesV1 === true,
      photoMageV1: raw.photoMageV1 === true,
      photoMageFavoritesV1: raw.photoMageFavoritesV1 === true,
      studioIssues: raw.studioIssues && typeof raw.studioIssues === 'object' ? raw.studioIssues : {},
    };
  } catch { return base; }
}

export class WarehouseManager {
  constructor(host) {
    this.host = host;
    this.catalog = createCatalog();
    this.byId = new Map(this.catalog.map((x) => [x.id, x]));
    this.store = readStore();
    this.favorites = new Set(this.store.favorites);
    this.deleted = new Set(this.store.deleted);
    setTimeout(() => this.purgeLegacyDeleted(), 900);   // 清理先前只移除卡片、沒刪檔的那些
    this.loadSharedPreset();                            // 套用共用倉庫設定（自訂分類 / 我的最愛 / 已刪除清單）
    this.purchases = new Set(this.store.purchases);
    if (!this.store.chibiFavoritesV1) {
      for (const id of CHIBI_FAVORITES) this.favorites.add(id);
      this.store.chibiFavoritesV1 = true;
      this.save();
    }
    if (!this.store.photoMageFavoritesV1) {
      for (const id of PHOTO_MAGE_FAVORITES) this.favorites.add(id);
      this.store.photoMageFavoritesV1 = true;
      this.save();
    }
    this.currentWarehouse = 'characters';
    this.current = null;
    this.previewClassKey = 'swordsman';
    this.search = '';
    this.sort = 'default';
    this.token = 0;
    this.page = 1;
    this.pageSize = PAGE_SIZE;
    this.sourceSubFilter = '';
    this.sourceStyle = 'all';
    this.sourceRig = 'all';
    this.sourceState = 'all';
    this.pendingStudio = new Set();
    this.viewerNavBusy = false;
    this.studioReady = false;
    this.studioError = '';
    this.studioLocalError = '';
    this.studioTotal = 0;
    this.thumbnails = new ModelThumbnailManager({ loadAsset: host.loadThumbnailAsset });
    this.els = {
      nav: $('warehouseNav'), grid: $('assetGrid'), title: $('warehouseTitle'), summary: $('warehouseSummary'),
      search: $('assetSearch'), sort: $('assetSort'), detail: $('assetDetail'),
      modal: $('muModal'), modalTitle: $('muModalTitle'), modalBody: $('muModalBody'), toast: $('muToast'),
      assetTotal: $('assetTotal'), gold: $('goldLabel'), count: $('resultCount'),
      filters: $('studioFilters'), sourceSub: $('sourceSub'), sourceState: $('sourceState'),
      localNote: $('studioLocalNote'), pagination: $('assetPagination'),
    };
    this.createExtraFilters();
    // 線上（沒有後端）→ 唯讀模式：只能檢視與下載，變更只能在標準版做，線上刷新即同步
    this.hasBackend = null;
    this.readOnly = false;
    this.detectBackend().then((ok) => {
      this.readOnly = !ok;
      const addBtn = $('addWarehouseBtn'), resetBtn = $('resetVaultBtn');
      if (addBtn) {
        addBtn.disabled = this.readOnly;
        // 線上版（唯讀）→ 直接隱藏「新增專屬倉庫」按鈕。
        // 只 disable 會讓按鈕仍以灰色可見，使用者以為能點；
        // 隱藏後線上版只保留瀏覽與下載，符合唯讀設計。
        if (this.readOnly) {
          addBtn.hidden = true;
          addBtn.style.display = 'none';
          addBtn.setAttribute('aria-hidden', 'true');
        } else {
          addBtn.hidden = false;
          addBtn.style.display = '';
          addBtn.removeAttribute('aria-hidden');
        }
      }
      if (resetBtn) resetBtn.disabled = this.readOnly;
      this.renderGrid();
      if (this.current) this.renderDetail();
    });
  }

  createExtraFilters() {
    if (!this.els.filters) return;
    const style = document.createElement('select');
    style.id = 'sourceStyle';
    style.setAttribute('aria-label', '人物類型');
    style.innerHTML = '<option value="all">全部人物類型</option><option value="chibi">Q 版／卡通人物</option><option value="blocky">方塊人物</option><option value="realistic">真實人物</option><option value="stylized">風格化人物</option><option value="parts">頭部／身體部件</option><option value="racer">賽車人物</option><option value="other">機器人／其他</option>';
    this.els.filters.prepend(style);
    this.els.sourceStyle = style;
    const rig = document.createElement('select');
    rig.id = 'sourceRig';
    rig.setAttribute('aria-label', '骨架狀態');
    rig.innerHTML = '<option value="all">全部骨架狀態</option><option value="verified">實際有骨骼（已檢查）</option><option value="tagged">目錄標示有骨架</option><option value="unmarked">目錄未標示骨架</option><option value="no-bones">已檢查・無蒙皮骨骼</option>';
    this.els.filters.append(rig);
    this.els.sourceRig = rig;
    this.els.sourceState?.add(new Option('下載／預覽失敗', 'issues'));
  }

  async syncStudio() {
    const data = await loadStudioCatalog();
    for (const old of this.catalog.filter((x) => x.studio)) this.byId.delete(old.id);
    this.catalog = this.catalog.filter((x) => !x.studio);
    for (const item of data.items) {
      const issue = this.store.studioIssues[item.sourceId];
      if (issue?.kind === 'download' && !item.saved) item.downloadError = issue.message || '保存失敗';
      if (issue?.kind === 'preview') item.previewError = issue.message || '預覽失敗';
      this.catalog.push(item);
      this.byId.set(item.id, item);
    }
    this.studioReady = true;
    this.studioTotal = data.total;
    this.studioLocalError = data.localError;
    this.renderNav();
  }

  syncCustom(list) {
    for (const old of this.catalog.filter((x) => x.customMeta)) this.byId.delete(old.id);
    this.catalog = this.catalog.filter((x) => !x.customMeta);
    for (const meta of list || []) {
      if (!meta?.key) continue;
      const classKey = meta.sfx_key || meta.class || 'swordsman';
      const item = {
        id: `CUSTOM-${meta.key}`, type: 'character', warehouse: 'characters', classKey,
        name: meta.zh || meta.source_label || meta.key, en: 'Custom Module',
        subtitle: `自訂模組 · ${meta.source_label || '圖片生成'} · ${meta.key}`,
        gender: CLASS_GENDERS[classKey] || 'male', thumb: meta.thumb ? `../${meta.thumb}` : `pose_${classKey}_idle.png`,
        level: 1, price: 0, rarity: '自訂模組', attack: 150, defense: 110, seed: 5000 + this.catalog.length,
        customMeta: meta,
      };
      this.catalog.push(item); this.byId.set(item.id, item);
    }
    const customIds = new Set(this.catalog.filter((x) => x.customMeta).map((x) => x.id));
    const stale = (id) => id.startsWith('CUSTOM-') && !customIds.has(id);
    for (const id of [...this.favorites]) if (stale(id)) this.favorites.delete(id);
    for (const id of [...this.deleted]) if (stale(id)) this.deleted.delete(id);
    for (const id of Object.keys(this.store.locations)) if (stale(id)) delete this.store.locations[id];
    this.save();
    this.renderNav(); this.renderGrid();
  }

  save() {
    this.store.favorites = [...this.favorites]; this.store.deleted = [...this.deleted]; this.store.purchases = [...this.purchases];
    try { localStorage.setItem(STORE_KEY, JSON.stringify(this.store)); } catch { this.toast('瀏覽器儲存空間不足，這次變更未能保存。'); }
    this.pushSharedPreset();
  }

  // ---------------------------------------------------------------- 唯讀模式
  // 線上（GitHub Pages）沒有後端 → 只能檢視與下載；任何會改動倉庫狀態的動作
  // 都只能在標準版（localhost:7100）做，做完線上刷新就會透過共用設定同步。
  async detectBackend() {
    if (this.hasBackend !== null && this.hasBackend !== undefined) return this.hasBackend;
    // 同時只探測一次：標準版與線上版共用這段，避免重複打 /api/ping
    if (!this._backendProbe) {
      this._backendProbe = (async () => {
        try { const r = await fetch('/api/ping', { cache: 'no-store' }); this.hasBackend = !!r.ok; }
        catch { this.hasBackend = false; }
        return this.hasBackend;
      })();
    }
    return this._backendProbe;
  }

  async ensureWritable(action = '變更倉庫') {
    if (await this.detectBackend()) return true;
    this.toast(`線上版唯讀：只能檢視與下載。請到標準版（http://localhost:7100/preview/）${action}，完成後線上刷新就會同步。`);
    return false;
  }

  // ---------------------------------------------------------------- 共用倉庫設定
  // 自訂分類倉庫 / 資產位置 / 我的最愛 / 已刪除清單原本只存在瀏覽器 localStorage，
  // localhost 與 GitHub Pages 不同網域 → 各自一份，線上永遠看不到本機的自訂倉庫。
  // 改成讀 assets/studio/warehouse-preset.json（跟著程式部署，兩邊同一份），
  // 本機 localStorage 仍可覆寫，最後再回寫這份檔案。
  async loadSharedPreset() {
    let preset = null;
    try {
      const res = await fetch('../assets/studio/warehouse-preset.json', { cache: 'no-store' });
      if (!res.ok) return;
      preset = await res.json();
    } catch { return; }
    if (!preset || typeof preset !== 'object') return;
    let changed = false;
    // 線上版（GitHub Pages，沒有後端）→ 共用設定是唯一權威來源，必須「覆寫」而不是「只補缺」。
    // 否則舊的「勇者大陸地圖」等殘留倉庫會永遠留在瀏覽器裡，本機新增的「待改骨骼」也永遠看不到。
    if (!(await this.detectBackend())) {
      const baseFavorites = [...CHIBI_FAVORITES, ...PHOTO_MAGE_FAVORITES];
      const warehouses = (preset.customWarehouses || [])
        .filter((w) => w && typeof w.id === 'string' && typeof w.name === 'string')
        .map((w) => ({ id: w.id, name: w.name }));
      const locations = {};
      const presetLocs = preset.locations && typeof preset.locations === 'object' ? preset.locations : {};
      for (const [assetId, wh] of Object.entries(presetLocs)) {
        if (typeof assetId === 'string' && typeof wh === 'string') locations[assetId] = wh;
      }
      const favorites = [...new Set([...baseFavorites, ...(preset.favorites || []).filter((id) => typeof id === 'string')])];
      const deleted = [...new Set((preset.deleted || []).filter((id) => typeof id === 'string'))];
      const sameLoc = JSON.stringify(Object.entries(this.store.locations).sort()) === JSON.stringify(Object.entries(locations).sort());
      const sameFav = JSON.stringify([...this.favorites].sort()) === JSON.stringify([...favorites].sort());
      const sameDel = JSON.stringify([...this.deleted].sort()) === JSON.stringify([...deleted].sort());
      if (JSON.stringify(this.store.customWarehouses) !== JSON.stringify(warehouses)) { this.store.customWarehouses = warehouses; changed = true; }
      if (!sameLoc) { this.store.locations = locations; changed = true; }
      if (!sameFav) { this.favorites = new Set(favorites); changed = true; }
      if (!sameDel) { this.deleted = new Set(deleted); changed = true; }
      if (!changed) return;
      this.save();
      if (this.els) { this.renderNav(); this.renderGrid(); this.toast(`已同步共用倉庫設定（自訂分類 ${warehouses.length} 個）`); }
      return;
    }
    const known = new Set(this.store.customWarehouses.map((w) => w.id));
    for (const w of preset.customWarehouses || []) {
      if (!w || typeof w.id !== 'string' || typeof w.name !== 'string' || known.has(w.id)) continue;
      this.store.customWarehouses.push({ id: w.id, name: w.name });
      known.add(w.id); changed = true;
    }
    const locs = preset.locations && typeof preset.locations === 'object' ? preset.locations : {};
    for (const [assetId, wh] of Object.entries(locs)) {
      if (typeof assetId !== 'string' || typeof wh !== 'string') continue;
      if (this.store.locations[assetId] === undefined) { this.store.locations[assetId] = wh; changed = true; }
    }
    for (const id of preset.favorites || []) {
      if (typeof id === 'string' && !this.favorites.has(id)) { this.favorites.add(id); changed = true; }
    }
    for (const id of preset.deleted || []) {
      if (typeof id === 'string' && !this.deleted.has(id)) { this.deleted.add(id); changed = true; }
    }
    if (!changed) return;
    this.save();
    this.renderNav(); this.renderGrid();
    this.toast(`已套用共用倉庫設定（自訂分類 ${(preset.customWarehouses || []).length} 個）`);
  }

  // 標準版（localhost 有後端）把變更回寫來源，讓部署版下次更新時一致
  async pushSharedPreset() {
    clearTimeout(this._presetTimer);
    this._presetTimer = setTimeout(async () => {
      if (!await this.detectBackend()) return;          // 線上靜態版沒有後端 → 不回寫
      try {
        await fetch('/api/warehouse/preset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customWarehouses: this.store.customWarehouses,
            locations: this.store.locations,
            favorites: [...this.favorites],
            deleted: [...this.deleted],
          }),
        });
      } catch { /* 線上靜態版沒有後端，忽略 */ }
    }, 1500);
  }

  location(item) { return this.store.locations[item.id] || item.warehouse; }
  thumbUrl(item) { return window.MU_OFFLINE?.thumbs?.[item.thumb] || item.thumb; }
  studioSavedLabel(item) {
    if (item.previewOnly && item.previewSourceUrl) return '來源網址預覽';
    return ({ project: '專案已保存', browser: '瀏覽器已保存', memory: '本次已載入' })[item.savedKind] || (item.saved ? '已保存' : '未保存');
  }
  studioDetailState(item) {
    if (item.pending) return '下載與檢查中';
    if (item.previewOnly && item.previewSourceUrl) return '貼圖外掛素材：以來源網址預覽（未落地保存）';
    if (item.savedKind === 'project') return '已保存到專案';
    if (item.savedKind === 'browser') return '已保存到這個瀏覽器';
    if (item.savedKind === 'memory') return '已載入（重新整理後需重新下載）';
    return item.saved ? '已保存' : '尚未保存（可見卡片會自動下載）';
  }
  studioModelSpec(item) {
    return `${esc(item.sourceSubLabel)}${item.saved ? ` · ${item.bones} 骨／${item.animationCount} 動畫` : ''}`;
  }
  studioThumbnailSaved(item) {
    this.clearStudioIssue(item);
    const card = [...this.els.grid.querySelectorAll('[data-asset]')].find((node) => node.dataset.asset === item.id);
    const specs = card?.querySelectorAll('.asset-card-meta > span');
    if (specs?.[0]) specs[0].innerHTML = this.studioModelSpec(item);
    if (specs?.[1]) specs[1].textContent = this.studioSavedLabel(item);
    this.renderSourceFilters(this.scopedItems());
    this.renderNav();
    if (this.current?.id === item.id) this.renderDetail();
  }
  warehouses() { return [...BASE_WAREHOUSES, ...this.store.customWarehouses.map((w) => ({ ...w, icon: '▣', description: '自訂分類倉庫' }))]; }
  physicalWarehouses() { return this.warehouses().filter((w) => !w.virtual && w.id !== 'favorites'); }
  activeItems() { return this.catalog.filter((x) => !this.deleted.has(x.id)); }
  itemsForWarehouse(id, items = this.activeItems()) {
    if (id === 'all') return items;
    if (id === 'favorites') return items.filter((x) => this.favorites.has(x.id));
    const warehouse = this.warehouses().find((w) => w.id === id);
    if (warehouse?.rig === 'real') return items.filter(hasRealSkeleton);
    if (warehouse?.rig === 'procedural') return items.filter((x) => !x.studio);
    return items.filter((x) => this.location(x) === id);
  }
  countFor(id) { return this.itemsForWarehouse(id).length; }
  toast(message) {
    this.els.toast.textContent = message; this.els.toast.hidden = false;
    clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => { this.els.toast.hidden = true; }, 4200);
  }

  async boot() {
    this.renderNav(); this.bind();
    try { await this.syncStudio(); }
    catch (error) {
      this.studioError = error.message;
      this.toast(`素材目錄載入失敗：${error.message}；原有角色仍可使用。`);
    }
    const first = this.activeItems().find((x) => x.id === 'CHR-swordsman') || this.activeItems().find((x) => !x.studio || x.saved) || null;
    if (first) await this.preview(first, false);
    else { this.renderDetail(); this.setPanels(false, false); }
    this.selectWarehouse('characters', false);
    this.els.gold.textContent = formatNumber(this.store.gold);
    window.MU_PREVIEW = window.MU_PREVIEW || {}; window.MU_PREVIEW.warehouse = this;
  }

  bind() {
    this.els.nav.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-warehouse]'); if (b) this.selectWarehouse(b.dataset.warehouse);
    });
    this.els.nav.addEventListener('dragover', (e) => { if (e.target.closest('[data-warehouse]')) e.preventDefault(); });
    this.els.nav.addEventListener('drop', (e) => {
      const b = e.target.closest('button[data-warehouse]'); if (!b) return;
      e.preventDefault(); const item = this.byId.get(e.dataTransfer.getData('text/mu-asset'));
      if (item) this.moveItem(item, b.dataset.warehouse);
    });
    this.els.grid.addEventListener('click', (e) => {
      const del = e.target.closest('[data-delete]');
      if (del) {
        e.preventDefault(); e.stopPropagation();
        const item = this.byId.get(del.dataset.delete);
        if (item) this.openDelete(item);
        return;
      }
      const fav = e.target.closest('[data-favorite]');
      if (fav) { e.stopPropagation(); this.toggleFavorite(this.byId.get(fav.dataset.favorite)); return; }
      const card = e.target.closest('[data-asset]'); if (card) this.preview(this.byId.get(card.dataset.asset));
    });
    this.els.grid.addEventListener('dragstart', (e) => {
      if (e.target.closest('[data-model-thumb]')) { e.preventDefault(); return; }
      const card = e.target.closest('[data-asset]'); if (!card) return;
      e.dataTransfer.setData('text/mu-asset', card.dataset.asset); e.dataTransfer.effectAllowed = 'move';
    });
    this.els.search.addEventListener('input', () => { this.search = this.els.search.value.trim().toLowerCase(); this.page = 1; this.renderGrid(); });
    this.els.sort.addEventListener('change', () => { this.sort = this.els.sort.value; this.page = 1; this.renderGrid(); });
    this.els.sourceSub?.addEventListener('change', () => { this.sourceSubFilter = this.els.sourceSub.value; this.page = 1; this.renderGrid(); });
    this.els.sourceStyle?.addEventListener('change', () => { this.sourceStyle = this.els.sourceStyle.value; this.page = 1; this.renderGrid(); });
    this.els.sourceRig?.addEventListener('change', () => { this.sourceRig = this.els.sourceRig.value; this.page = 1; this.renderGrid(); });
    this.els.sourceState?.addEventListener('change', () => { this.sourceState = this.els.sourceState.value; this.page = 1; this.renderGrid(); });
    this.els.pagination?.addEventListener('click', (e) => {
      const button = e.target.closest('button[data-page]');
      if (!button || button.disabled) return;
      this.page = Number(button.dataset.page) || 1;
      this.renderGrid();
      this.els.grid.scrollTop = 0;
    });
    this.els.detail.addEventListener('click', (e) => this.detailAction(e));
    $('viewerPrev').addEventListener('click', () => this.stepPreview(-1));
    $('viewerNext').addEventListener('click', () => this.stepPreview(1));
    $('addWarehouseBtn').addEventListener('click', () => this.openAddWarehouse());
    $('resetVaultBtn').addEventListener('click', () => this.openReset());
    $('muModalClose').addEventListener('click', () => this.closeModal());
    this.els.modal.addEventListener('click', (e) => { if (e.target === this.els.modal) this.closeModal(); });
    this.els.modalBody.addEventListener('click', (e) => this.modalAction(e));
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.els.modal.hidden) this.closeModal(); });
  }

  selectWarehouse(id, focus = true) {
    this.currentWarehouse = id;
    this.page = 1;
    this.sourceSubFilter = '';
    this.sourceStyle = 'all';
    this.sourceRig = 'all';
    this.sourceState = 'all';
    if (this.els.sourceSub) this.els.sourceSub.value = '';
    if (this.els.sourceRig) this.els.sourceRig.value = 'all';
    if (this.els.sourceState) this.els.sourceState.value = 'all';
    if (this.els.sourceStyle) this.els.sourceStyle.value = 'all';
    const w = this.warehouses().find((x) => x.id === id) || BASE_WAREHOUSES[0];
    this.els.title.textContent = w.name; this.els.summary.textContent = w.description || '自訂分類倉庫';
    this.renderNav(); this.renderGrid();
    if (focus) $('assetSearch').focus({ preventScroll: true });
  }

  renderNav() {
    this.els.nav.innerHTML = this.warehouses().map((w) => `<button class="warehouse-link" data-warehouse="${esc(w.id)}" aria-pressed="${w.id === this.currentWarehouse}" title="${w.virtual ? '自動分類檢視，資產仍保留在原倉庫' : '拖放資產到此處可移動分類'}"><span class="warehouse-icon">${w.icon}</span><span class="warehouse-name">${esc(w.name)}</span><span class="warehouse-count">${this.countFor(w.id)}</span></button>`).join('');
    this.els.assetTotal.textContent = `${this.activeItems().length} 個資產`;
    this.els.gold.textContent = formatNumber(this.store.gold);
  }

  scopedItems() { return this.itemsForWarehouse(this.currentWarehouse); }

  renderSourceFilters(scoped) {
    const sourceItems = scoped.filter((x) => x.studio);
    if (this.els.filters) this.els.filters.hidden = !sourceItems.length;
    if (this.els.localNote) this.els.localNote.hidden = !sourceItems.length;
    if (!sourceItems.length) return;
    const signature = `${this.currentWarehouse}:${sourceItems.length}`;
    if (this.subFilterSignature !== signature && this.els.sourceSub) {
      const groups = new Map();
      for (const item of sourceItems) {
        const key = `${item.sourceCat}|${item.sourceSub}`;
        if (!groups.has(key)) groups.set(key, { label: `${item.sourceCat}・${item.sourceSubLabel}`, value: item.sourceSub, count: 0 });
        groups.get(key).count += 1;
      }
      this.els.sourceSub.innerHTML = '<option value="">全部子分類</option>' + [...groups.values()].map((group) => `<option value="${esc(group.value)}">${esc(group.label)}（${group.count}）</option>`).join('');
      this.subFilterSignature = signature;
      this.sourceSubFilter = '';
    }
    if (this.els.sourceStyle) this.els.sourceStyle.hidden = !sourceItems.some((x) => x.sourceCat === '人物');
    if (this.els.localNote) {
      const saved = this.activeItems().filter((x) => x.studio && x.saved).length;
      const issues = this.activeItems().filter((x) => x.studio && (x.downloadError || x.previewError)).length;
      this.els.localNote.textContent = `${this.studioTotal.toLocaleString('zh-Hant-TW')} 筆完整目錄；已保存 ${saved} 個 GLB${issues ? `；${issues} 個問題素材` : ''}。可見卡片會自動下載並顯示 3D 預覽。${this.studioLocalError ? ` ${this.studioLocalError}` : ''}`;
    }
  }

  filteredItems() {
    let items = this.scopedItems();
    this.renderSourceFilters(items);
    if (this.search) items = items.filter((x) => [x.id, x.sourceId, x.name, x.en, x.subtitle, x.sourceCat, x.sourceSubLabel, x.source, x.license, x.note, ...(x.tags || [])].join(' ').toLowerCase().includes(this.search));
    if (this.sourceSubFilter) items = items.filter((x) => x.studio && x.sourceSub === this.sourceSubFilter);
    if (this.sourceStyle !== 'all') items = items.filter((x) => x.studio && personStyle(x) === this.sourceStyle);
    if (this.sourceRig !== 'all') items = items.filter((x) => {
      if (!x.studio) return false;
      if (this.sourceRig === 'verified') return x.saved && x.bones > 0;
      if (this.sourceRig === 'tagged') return hasRealSkeleton(x);
      if (this.sourceRig === 'unmarked') return !x.sourceRigged && !x.saved;
      if (this.sourceRig === 'no-bones') return x.saved && x.bones === 0;
      return true;
    });
    if (this.sourceState === 'saved') items = items.filter((x) => x.studio && x.saved);
    if (this.sourceState === 'unsaved') items = items.filter((x) => x.studio && !x.saved);
    if (this.sourceState === 'issues') items = items.filter((x) => x.studio && (x.downloadError || x.previewError));
    if (this.sort === 'name') items = [...items].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
    if (this.sort === 'level') items = [...items].sort((a, b) => (b.level || 0) - (a.level || 0));
    if (this.sort === 'attack') items = [...items].sort((a, b) => (b.attack || 0) - (a.attack || 0));
    return items;
  }

  pageButton(page, label = String(page), current = false) {
    return `<button type="button" data-page="${page}" ${current ? 'aria-current="page"' : ''}>${label}</button>`;
  }

  renderPagination(total) {
    if (!this.els.pagination) return;
    const pages = Math.max(1, Math.ceil(total / this.pageSize));
    if (pages <= 1) { this.els.pagination.innerHTML = ''; return; }
    const numbers = new Set([1, pages, this.page - 1, this.page, this.page + 1]);
    let last = 0;
    let html = `<button type="button" data-page="${this.page - 1}" ${this.page <= 1 ? 'disabled' : ''}>‹ 上一頁</button>`;
    for (const number of [...numbers].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)) {
      if (last && number - last > 1) html += '<span>…</span>';
      html += this.pageButton(number, String(number), number === this.page);
      last = number;
    }
    html += `<button type="button" data-page="${this.page + 1}" ${this.page >= pages ? 'disabled' : ''}>下一頁 ›</button>`;
    this.els.pagination.innerHTML = html;
  }

  updateViewerNav(items = this.filteredItems()) {
    const prev = $('viewerPrev');
    const next = $('viewerNext');
    if (!prev || !next) return;
    const index = items.findIndex((item) => item.id === this.current?.id);
    prev.disabled = this.viewerNavBusy || !items.length || index === 0;
    next.disabled = this.viewerNavBusy || !items.length || (index >= 0 && index === items.length - 1);
    const previousItem = index > 0 ? items[index - 1] : null;
    const nextItem = index >= 0 && index + 1 < items.length ? items[index + 1] : (index < 0 && items.length ? items[0] : null);
    prev.title = previousItem ? `上一項：${previousItem.name}` : (index < 0 && items.length ? `從最後一項開始：${items[items.length - 1].name}` : '上一項資產');
    next.title = nextItem ? `下一項：${nextItem.name}` : '下一項資產';
    prev.setAttribute('aria-label', prev.title);
    next.setAttribute('aria-label', next.title);
  }

  async stepPreview(direction) {
    if (this.viewerNavBusy) return;
    const items = this.filteredItems();
    if (!items.length) return;
    const index = items.findIndex((item) => item.id === this.current?.id);
    const nextIndex = index < 0 ? (direction > 0 ? 0 : items.length - 1) : index + direction;
    if (nextIndex < 0 || nextIndex >= items.length) return;
    const target = items[nextIndex];
    this.viewerNavBusy = true;
    this.updateViewerNav(items);
    try {
      this.page = Math.floor(nextIndex / this.pageSize) + 1;
      this.renderGrid();
      await this.preview(target);
      this.els.grid.querySelector(`[data-asset="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } finally {
      this.viewerNavBusy = false;
      this.updateViewerNav();
    }
  }

  sourceCardMedia(item) {
    const issue = item.downloadError || item.previewError;
    if (item.studio) {
      return `<canvas class="asset-model-canvas" data-model-thumb="${esc(item.id)}" draggable="false" aria-label="${esc(item.name)} 3D 模型，拖曳可旋轉" title="拖曳旋轉 3D 模型"></canvas><span class="model-thumb-status">準備 3D 模型…</span><span class="model-thumb-hint">3D · 拖曳旋轉</span>`;
    }
    const title = item.pending ? '正在保存 GLB…' : issue ? (item.saved ? '預覽不相容' : '下載失敗') : '尚未保存 GLB';
    const action = item.pending ? '請稍候，不要重複點擊' : issue ? '點選重試' : '點選保存並預覽';
    return `<span class="source-placeholder ${issue ? 'has-error' : ''}"><i>${issue ? '⚠' : esc(item.icon)}</i><b>${title}</b><small>${esc(item.sourceSubLabel)}</small><span>${action}</span></span>`;
  }

  renderGrid() {
    this.thumbnails.clear();
    const items = this.filteredItems();
    this.updateViewerNav(items);
    const pages = Math.max(1, Math.ceil(items.length / this.pageSize));
    this.page = Math.min(Math.max(1, this.page), pages);
    const visible = items.slice((this.page - 1) * this.pageSize, this.page * this.pageSize);
    this.els.count.textContent = `${items.length} 項${pages > 1 ? ` · 第 ${this.page}/${pages} 頁` : ''}`;
    this.renderPagination(items.length);
    if (!visible.length) {
      this.els.grid.innerHTML = '<div class="empty-vault"><b>這個倉庫目前是空的</b><span>可從其他資產卡片使用「移動倉庫」，或清除搜尋與篩選條件。</span></div>';
      return;
    }
    this.els.grid.innerHTML = visible.map((item) => {
      const liveModel = !item.studio && ['character', 'npc', 'boss'].includes(item.type) && Boolean(item.modelKey || item.customMeta || item.classKey);
      const img = item.studio ? this.sourceCardMedia(item) : liveModel
        ? `<canvas class="asset-model-canvas" data-model-thumb="${esc(item.id)}" draggable="false" aria-label="${esc(item.name)} 3D 模型，拖曳可旋轉" title="拖曳旋轉 3D 模型"></canvas><span class="model-thumb-status">準備 3D 模型…</span><span class="model-thumb-hint">3D · 拖曳旋轉</span>`
        : `<img src="${esc(this.thumbUrl(item))}" alt="${esc(item.name)}預覽圖" loading="lazy">`;
      const portrait = !item.studio && (item.type === 'character' || item.type === 'npc' || item.type === 'boss');
      const modelSpec = item.studio
        ? this.studioModelSpec(item)
        : item.boss ? '專用骨骼 · 2.20s 招式' : (item.chibi ? 'Q 版 · 21 骨 · 7 動作' : (item.type === 'character' && !item.customMeta ? '21 骨 · 7 動作' : esc(item.id)));
      const sideSpec = item.studio ? (item.pending ? '保存中' : (item.downloadError || item.previewError) ? '無法使用' : this.studioSavedLabel(item)) : item.level ? `Lv.${item.level}` : 'NPC';
      return `<article class="asset-card ${this.current?.id === item.id ? 'selected' : ''}" data-asset="${esc(item.id)}" draggable="true" tabindex="0" aria-busy="${Boolean(item.pending)}" aria-label="預覽${esc(item.name)}"><div class="asset-thumb ${portrait ? 'has-portrait' : ''} ${liveModel ? 'has-live-model' : ''}">${img}<span class="asset-type">${esc(item.rarity || item.type)}</span><button type="button" class="card-fav ${this.favorites.has(item.id) ? 'on' : ''}" data-favorite="${esc(item.id)}" aria-label="${this.favorites.has(item.id) ? '移出最愛' : '加入最愛'}">★</button><button type="button" class="card-delete" data-delete="${esc(item.id)}" aria-label="刪除${esc(item.name)}" title="刪除${esc(item.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg></button></div><div class="asset-card-body"><div class="asset-card-name" title="${esc(item.name)}">${esc(item.name)}</div><div class="asset-card-sub" title="${esc(item.subtitle)}">${esc(item.subtitle)}</div><div class="asset-card-meta"><span>${modelSpec}</span><span>${sideSpec}</span></div></div></article>`;
    }).join('');
    for (const card of this.els.grid.querySelectorAll('.asset-card')) card.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === card) this.preview(this.byId.get(card.dataset.asset)); });
    this.thumbnails.mount(this.els.grid, this.byId);
  }

  clearEffects() {}
  update() {}

  setPanels(characterBase, originalCharacter) {
    const studio = Boolean(this.current?.studio);
    const animated = characterBase && this.host.state.actions.size > 0;
    const animPanel = $('animPanel'); if (animPanel) animPanel.hidden = !animated;
    for (const id of ['beatsPanel', 'sfxPanel']) { const el = $(id); if (el) el.hidden = !animated || studio; }
    const ex = $('exportPanel'); if (ex) ex.hidden = !originalCharacter || studio;
    const classCard = $('classCard'); if (classCard) classCard.hidden = !characterBase;
    const transport = document.querySelector('.transport'); if (transport) transport.hidden = !animated;
  }

  recordStudioIssue(item, kind, message) {
    if (kind === 'download') { item.downloadError = message; item.previewError = ''; }
    else { item.previewError = message; item.downloadError = ''; }
    this.store.studioIssues[item.sourceId] = { kind, message };
    this.save();
  }

  clearStudioIssue(item) {
    delete this.store.studioIssues[item.sourceId];
    item.downloadError = '';
    item.previewError = '';
    this.save();
  }

  async ensureStudio(item) {
    if (item.saved && item.localUrl && !item.downloadError) return true;
    if (this.pendingStudio.has(item.id)) return false;
    this.pendingStudio.add(item.id);
    item.pending = true;
    this.renderDetail(); this.renderGrid();
    try {
      const saved = await saveStudioAsset(item);
      applyStudioSaved(item, saved);
      this.renderNav();
      this.clearStudioIssue(item);
      this.toast(`${this.studioSavedLabel(item)}「${item.name}」：${(saved.bytes / 1048576).toFixed(2)} MB · ${saved.bones || 0} 骨 · ${saved.animations || 0} 段${item.reconstructed ? '重建模型' : '原始'}動畫`);
      return true;
    } catch (error) {
      this.recordStudioIssue(item, 'download', error.message);
      this.toast(`無法保存「${item.name}」：${error.message}`);
      return false;
    } finally {
      this.pendingStudio.delete(item.id);
      item.pending = false;
      this.renderDetail(); this.renderGrid();
    }
  }

  async resolveStudioPreview(item) {
    // 已保存 → 直接用本機 GLB
    if (item.saved && item.localUrl && !item.downloadError) return item.localUrl;
    // 已用來源網址預覽過 → 直接重用（貼圖外掛的素材重整頁就失效）
    if (item.previewOnly && item.previewSourceUrl) return item.previewSourceUrl;
    if (this.pendingStudio.has(item.id)) return '';
    this.pendingStudio.add(item.id);
    item.pending = true;
    this.renderDetail(); this.renderGrid();
    try {
      try {
        // 1) 先嘗試真正保存到專案（貼圖外掛的素材也會一併存下來）
        const saved = await saveStudioAsset(item);
        applyStudioSaved(item, saved);
        this.renderNav();
        this.clearStudioIssue(item);
        return item.localUrl;
      } catch (error) {
        // 2) 保存不了（例如貼圖外掛）→ 改用來源網址直接預覽，不落地也能看
        const preview = await saveStudioAsset(item, { allowExternal: true });
        if (preview?.previewOnly && preview.url) {
          item.previewSourceUrl = preview.url;
          item.previewOnly = true;
          item.downloadError = '';
          item.previewError = '';
          return preview.url;
        }
        throw error;
      }
    } catch (error) {
      this.recordStudioIssue(item, 'download', error.message);
      this.toast(`無法預覽「${item.name}」：${error.message}`);
      return '';
    } finally {
      this.pendingStudio.delete(item.id);
      item.pending = false;
      this.renderDetail(); this.renderGrid();
    }
  }

  async preview(item, announce = true) {
    if (!item || this.deleted.has(item.id) || (item.studio && item.pending)) return;
    const token = ++this.token;
    this.current = item; this.clearEffects(); this.host.sfx.stopAll();
    this.updateViewerNav();
    this.renderDetail();
    if (item.studio) {
      const url = await this.resolveStudioPreview(item);
      if (!url || token !== this.token) return;
      this.host.state.err = ''; this.host.state.warehouseItem = item;
      await this.host.loadClass(studioMeta(item));
      if (token !== this.token) return;
      if (this.host.state.err || !this.host.state.gltf?.scene) {
        this.recordStudioIssue(item, 'preview', this.host.state.err || 'GLTFLoader 無法建立模型');
        this.renderDetail(); this.renderGrid();
        this.toast(`模型已保存，但預覽失敗：${item.previewError}`);
        return;
      }
      this.clearStudioIssue(item);
      this.host.els.pose.textContent = `${item.name} · ${item.reconstructed ? '本地重建 GLB' : '原始 GLB'}`;
      this.setPanels(true, false);
      this.renderDetail(); this.renderGrid();
      if (announce) this.toast(`已預覽：${item.name}（${item.animationCount} 段${item.reconstructed ? '重建模型' : '原始'}動畫，不套用職業特效）`);
      return;
    }
    const classKey = item.classKey || 'swordsman';
    this.previewClassKey = classKey;
    this.host.state.err = ''; this.host.state.warehouseItem = item;
    if (item.customMeta && !item.customMeta.custom) {
      item.customMeta = await this.host.loadCustomMeta(item.customMeta.key);
      if (token !== this.token) return;
    }
    if (item.modelKey && !item.modelMeta) {
      item.modelMeta = await this.host.loadBuiltInMeta(item.modelKey);
      if (token !== this.token) return;
    }
    await this.host.loadClass(item.customMeta || item.modelMeta || classKey);
    if (token !== this.token || !this.host.state.gltf?.scene) return;
    this.host.els.pose.textContent = `${item.name} · ${item.modelKey || item.customMeta?.key || classKey}`;
    this.setPanels(true, item.type === 'character' || item.type === 'boss');
    this.renderDetail(); this.renderGrid();
    if (announce) this.toast(`已預覽：${item.name}`);
  }

  renderDetail() {
    const item = this.current; if (!item) { this.els.detail.innerHTML = ''; return; }
    const stats = item.studio ? [
      ['原始分類', `${item.sourceCat}／${item.sourceSubLabel}`],
      ['保存狀態', this.studioDetailState(item)],
      ['實際骨骼', item.saved ? `${item.bones} 骨` : '保存後檢查'],
      [item.reconstructed ? '重建模型動畫' : '原始動畫', item.saved ? `${item.animationCount} 段` : '保存後檢查'],
      ['檔案大小', item.saved ? `${(item.bytes / 1048576).toFixed(2)} MB` : `目錄標示 ${item.sourceSize}`],
      ['素材來源', item.source], ['授權', item.license],
      ...(item.reconstructed ? [['版本', '本地重建版（非原站 GLB）']] : []),
      ['目前倉庫', this.warehouses().find((w) => w.id === this.location(item))?.name || this.location(item)],
    ] : [
      item.level && ['等級', item.level], item.attack && ['攻擊力', formatNumber(item.attack)],
      item.defense && ['防禦力', formatNumber(item.defense)],
      item.boss && ['屬性', item.elements.map((e) => ELEMENTS[e]?.zh || e).join('／')],
      item.boss && ['專用骨骼', `${item.boneCount} 骨`],
      item.boss && ['專屬招式', `${item.skill}（2.20 秒）`],
      ['目前倉庫', this.warehouses().find((w) => w.id === this.location(item))?.name || this.location(item)],
    ].filter(Boolean);
    const shop = item.type === 'npc' ? '<button class="primary-action" data-action="shop">開啟角色商店</button>' : '';
    const issue = item.downloadError || item.previewError;
    const issueHtml = issue ? `<div class="source-error"><b>${item.saved ? '預覽不相容' : '無法保存'}／問題素材</b><p>${esc(issue)}</p><span>點選卡片可重試；不會改用未驗證的遠端模型。</span></div>` : '';
    const sourceHtml = item.studio ? `<p class="source-note">只播放 GLB 內建動畫；不會假裝有職業技能、音效或轉階招式。</p><div class="source-links">${item.saved ? `<a href="${esc(item.localUrl)}" download="${esc(item.safeId)}.glb">下載已保存 GLB</a>` : ''}${item.reconstructed ? '' : `<a href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">原始模型來源</a>`}<a href="${esc(item.sourcePage)}" target="_blank" rel="noopener noreferrer">素材頁與授權</a></div>` : '';
    const ro = this.readOnly ? ' disabled' : '';
    const roNote = this.readOnly ? '<p class="detail-readonly">線上版唯讀：只能檢視與下載。刪除／移動／收藏請到標準版（http://localhost:7100/preview/）操作，線上刷新就會同步。</p>' : '';
    this.els.detail.innerHTML = `<div class="detail-kicker">${esc(item.id)} · ${esc(item.rarity || item.type)}</div><h2>${esc(item.name)}</h2><p>${esc(item.subtitle)}</p>${issueHtml}<dl class="detail-stats">${stats.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>${sourceHtml}${shop}<div class="asset-actions"><button data-action="favorite" class="${this.favorites.has(item.id) ? 'favorite-on' : ''}"${ro}>★ ${this.favorites.has(item.id) ? '移出最愛' : '加入最愛'}</button><button data-action="move"${ro}>⇄ 移動倉庫</button><button data-action="delete" class="danger"${ro}>刪除</button></div>${roNote}`;
  }

  async detailAction(e) {
    const b = e.target.closest('button[data-action]'); if (!b || !this.current) return;
    const item = this.current;
    if (b.dataset.action === 'favorite') this.toggleFavorite(item);
    else if (b.dataset.action === 'move') this.openMove(item);
    else if (b.dataset.action === 'delete') this.openDelete(item);
    else if (b.dataset.action === 'shop') this.openShop(item);
  }

  async toggleFavorite(item) {
    if (!item) return;
    if (!(await this.ensureWritable('收藏／取消收藏'))) return;
    if (this.favorites.has(item.id)) this.favorites.delete(item.id); else this.favorites.add(item.id);
    this.save(); this.renderNav(); this.renderGrid(); if (this.current?.id === item.id) this.renderDetail();
    this.toast(this.favorites.has(item.id) ? `已加入最愛：${item.name}` : `已移出最愛：${item.name}`);
  }

  async moveItem(item, warehouseId) {
    if (!(await this.ensureWritable('移動倉庫'))) return;
    const w = this.physicalWarehouses().find((x) => x.id === warehouseId);
    if (!w) { this.toast('最愛、總覽與骨骼分類是自動檢視，請選擇實體倉庫。'); return; }
    this.store.locations[item.id] = warehouseId; this.save(); this.closeModal(); this.renderNav(); this.renderGrid(); this.renderDetail();
    this.toast(`已將「${item.name}」移動到「${w.name}」。`);
  }

  openModal(title, html) { this.els.modalTitle.textContent = title; this.els.modalBody.innerHTML = html; this.els.modal.hidden = false; }
  closeModal() { this.els.modal.hidden = true; this.els.modalBody.innerHTML = ''; }
  async openMove(item) {
    if (!(await this.ensureWritable('移動倉庫'))) return;
    this.openModal('移動資產到其他倉庫', `<p class="modal-lead">移動 <b>${esc(item.name)}</b>，資產本身與所有屬性都會保留。</p><label class="modal-field">目的倉庫<select id="moveTarget">${this.physicalWarehouses().map((w) => `<option value="${esc(w.id)}" ${w.id === this.location(item) ? 'selected' : ''}>${esc(w.name)}（${this.countFor(w.id)}）</option>`).join('')}</select></label><div class="modal-actions"><button data-modal="cancel">取消</button><button class="primary-action" data-modal="move" data-id="${esc(item.id)}">確認移動</button></div>`);
  }
  // ── 真實刪除：把已保存的 GLB 檔案真的從磁碟刪掉（釋放空間）──────────
  async purgeSavedAsset(item) {
    if (!item) return;
    const sid = item.sourceId || item.id;          // 介面 id 是 SRC-xxx，後端要的是純 id
    const safe = item.safeId ? `&safeId=${encodeURIComponent(item.safeId)}` : '';
    try {
      const res = await fetch(`/api/studio/local?id=${encodeURIComponent(sid)}${safe}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const mb = (data.removed || 0) / 1048576;
      this.toast(mb > 0
        ? `已刪除「${item.name}」並釋放 ${mb.toFixed(1)} MB 磁碟空間`
        : `已從倉庫移除「${item.name}」（此素材本來就沒保存檔案）`);
    } catch {
      this.toast(`線上版唯讀：無法刪除「${item.name}」的實體檔案。請到標準版（http://localhost:7100/preview/）刪除，線上刷新就會同步。`);
    }
  }

  async purgeLegacyDeleted() {
    if (!await this.detectBackend()) return;              // 線上唯讀版不發任何刪除請求
    const ids = [...this.store.deleted];
    if (!ids.length) return;
    const key = `mu:purge-legacy:${ids.join(',')}`;
    try {
      if (localStorage.getItem(key)) return;            // 同一批清單已清過
      const res = await fetch('/api/studio/purge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      });
      if (!res.ok) return;
      const data = await res.json();
      localStorage.setItem(key, '1');
      const freed = (data.purged || []).reduce((a, x) => a + (x.removed || 0), 0);
      const n = (data.purged || []).filter((x) => x.ok && x.removed > 0).length;
      if (n > 0) setTimeout(() => this.toast(`已清理先前移除的 ${n} 個素材檔（釋放 ${(freed / 1048576).toFixed(1)} MB）`), 1200);
    } catch { /* 線上靜態版沒有後端 → 略過 */ }
  }

  async openDelete(item) {
    if (!(await this.ensureWritable('刪除素材'))) return;
    this.openModal('確認刪除資產', `<p class="modal-lead">要從倉庫移除 <b>${esc(item.name)}</b> 嗎？</p><p class="modal-note">會同時<b>實體刪除</b>這個素材已保存的 GLB 檔案（釋放磁碟空間），並從保存清單移除。其他重複素材不受影響。之後可用「重設倉庫」復原卡片列表，但已刪除的檔案無法復原。</p><div class="modal-actions"><button data-modal="cancel">取消</button><button class="danger solid" data-modal="delete" data-id="${esc(item.id)}">確認刪除</button></div>`);
  }
  async openAddWarehouse() {
    // 線上版（唯讀）→ 禁止建立新倉庫。按鈕已隱藏，這裡再擋一次防止被繞過。
    if (!(await this.ensureWritable('新增專屬倉庫'))) return;
    this.openModal('新增專屬倉庫', '<label class="modal-field">倉庫名稱<input id="newWarehouseName" maxlength="16" placeholder="例如：活動限定、待整理"></label><p class="modal-note">新增後可從資產詳情的「移動倉庫」，或直接拖放卡片到左側倉庫。</p><div class="modal-actions"><button data-modal="cancel">取消</button><button class="primary-action" data-modal="add">建立倉庫</button></div>');
    setTimeout(() => $('newWarehouseName')?.focus(), 0);
  }
  async openReset() {
    if (!(await this.ensureWritable('重設倉庫'))) return;
    this.openModal('重設所有倉庫', '<p class="modal-lead">恢復預設資產、最愛、倉庫位置與商店紀錄？</p><p class="modal-note">原始 GLB、音效、已保存素材與專案檔案不受影響；問題素材標記也會清除。</p><div class="modal-actions"><button data-modal="cancel">取消</button><button class="danger solid" data-modal="reset">確認重設</button></div>');
  }

  async modalAction(e) {
    const b = e.target.closest('button[data-modal]'); if (!b) return;
    const action = b.dataset.modal;
    if (action === 'cancel') this.closeModal();
    else if (action === 'move') {
      // 移動資產會改動倉庫狀態 → 線上版（唯讀）必須擋下
      if (!(await this.ensureWritable('移動資產'))) return;
      const item = this.byId.get(b.dataset.id); if (item) this.moveItem(item, $('moveTarget').value);
    }
    else if (action === 'delete') {
      if (!(await this.ensureWritable('刪除素材'))) return;
      const item = this.byId.get(b.dataset.id); if (!item) return;
      this.deleted.add(item.id); this.favorites.delete(item.id);
      if (item.id === `CHR-${item.classKey}`) document.querySelector(`#classList [data-k="${item.classKey}"]`)?.remove();
      this.save(); this.closeModal(); this.renderNav(); this.renderGrid();
      const next = this.filteredItems().find((x) => !x.studio || x.saved) || this.activeItems().find((x) => !x.studio || x.saved);
      if (next) this.preview(next, false);
      else {
        this.current = null; this.host.sfx.stopAll(); this.host.clearModel();
        this.host.state.warehouseItem = null; this.host.els.pose.textContent = '所有資產均已刪除';
        this.renderDetail(); this.setPanels(false, false);
      }
      this.toast(`已刪除：${item.name}`);
      this.purgeSavedAsset(item);          // 真的把磁碟上的 GLB 刪掉
    } else if (action === 'add') {
      if (!(await this.ensureWritable('新增專屬倉庫'))) return;
      const name = $('newWarehouseName').value.trim(); if (!name) { $('newWarehouseName').focus(); return; }
      const id = `custom-${Date.now().toString(36)}`; this.store.customWarehouses.push({ id, name }); this.save(); this.closeModal(); this.selectWarehouse(id); this.toast(`已建立「${name}」專屬倉庫。`);
    } else if (action === 'reset') {
      if (!(await this.ensureWritable('重設倉庫'))) return;
      localStorage.removeItem(STORE_KEY); location.reload();
    }
    else if (action === 'buy') {
      if (!(await this.ensureWritable('購買角色'))) return;
      const classKey = b.dataset.class; const product = this.catalog.find((x) => x.classKey === classKey && x.type === 'character');
      if (!product || this.purchases.has(classKey)) return;
      if (this.store.gold < product.price) { this.toast('金幣不足，無法購買。'); return; }
      this.store.gold -= product.price; this.purchases.add(classKey); this.save(); this.renderNav(); this.openShop(this.current);
      this.toast(`已購入${product.name}，角色購買紀錄已加入角色倉庫。`);
    }
  }

  openShop(npc) {
    const products = this.catalog.filter((x) => x.type === 'character' && !x.customMeta && !x.chibi && !x.studio);
    this.openModal(`${npc.name}・五職業角色商店`, `<div class="shop-balance">持有金幣 <b>${formatNumber(this.store.gold)}</b><span>購買紀錄會保存在此瀏覽器</span></div><div class="shop-grid">${products.map((p) => `<article><img src="${esc(this.thumbUrl(p))}" alt="${esc(p.name)}"><div><b>${esc(p.name)}・${esc(p.en)}</b><span>${esc(p.subtitle)}</span><strong>${formatNumber(p.price)} 金幣</strong></div><button data-modal="buy" data-class="${esc(p.classKey)}" ${this.purchases.has(p.classKey) ? 'disabled' : ''}>${this.purchases.has(p.classKey) ? '已購入' : '購買角色'}</button></article>`).join('')}</div><div class="modal-actions"><button data-modal="cancel">關閉商店</button></div>`);
  }
}
