/**
 * Central application state, theme tokens helper, and auto-cached session persistence.
 */
window.TierApp = window.TierApp || {};

(function (ns) {
  const TIER_PRESET_COLORS = [
    "#FF7F7F",
    "#FFBF7F",
    "#FFDF7F",
    "#FFFF7F",
    "#BFFF7F",
    "#7FFF7F",
    "#7FFFFF",
    "#7FBFFF",
    "#7F7FFF",
    "#BF7FFF",
    "#FF7FBF",
    "#9CA3AF",
  ];

  const state = {
    theme: "dark",
    itemsPerRow: 8,
    itemMasterSize: 160,
    tiers: [],
    items: {},
    unplacedItemIds: [],
    cachedConfigs: [],
  };

  let saveSessionTimer = null;

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function getContrastTextColor(hexColor) {
    const clean = String(hexColor || "#FF7F7F").replace("#", "").trim();
    let r = 255;
    let g = 127;
    let b = 127;
    if (clean.length === 3) {
      r = parseInt(clean[0] + clean[0], 16);
      g = parseInt(clean[1] + clean[1], 16);
      b = parseInt(clean[2] + clean[2], 16);
    } else if (clean.length >= 6) {
      r = parseInt(clean.slice(0, 2), 16);
      g = parseInt(clean.slice(2, 4), 16);
      b = parseInt(clean.slice(4, 6), 16);
    }
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
      return "#111318";
    }
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.54 ? "#111318" : "#FFFFFF";
  }

  function cloneEditorData(raw) {
    if (!raw || typeof raw !== "object") return null;
    const crop = raw.crop && typeof raw.crop === "object"
      ? { x: Number(raw.crop.x) || 0, y: Number(raw.crop.y) || 0, size: Number(raw.crop.size) || 160 }
      : { x: 0, y: 0, size: 160 };
    const src = raw.sourceImage && typeof raw.sourceImage === "object" && raw.sourceImage.dataUrl
      ? {
          dataUrl: String(raw.sourceImage.dataUrl),
          width: Number(raw.sourceImage.width) || 160,
          height: Number(raw.sourceImage.height) || 160,
        }
      : null;
    return {
      sourceImage: src,
      crop,
      bgTransparent: Boolean(raw.bgTransparent),
      bgColor: String(raw.bgColor || "#1e222e"),
      text: String(raw.text ?? ""),
      fontFamily: String(raw.fontFamily || "Inter, Segoe UI, Arial, sans-serif"),
      fontSize: Number(raw.fontSize) || 24,
      bold: raw.bold !== undefined ? Boolean(raw.bold) : true,
      italic: Boolean(raw.italic),
      textColor: String(raw.textColor || "#ffffff"),
      strokeColor: String(raw.strokeColor || "#000000"),
      strokeWidth: Number.isFinite(Number(raw.strokeWidth)) ? Number(raw.strokeWidth) : 3,
      textOpacity: Number.isFinite(Number(raw.textOpacity)) ? Number(raw.textOpacity) : 100,
      textX: Number.isFinite(Number(raw.textX)) ? Number(raw.textX) : 80,
      textY: Number.isFinite(Number(raw.textY)) ? Number(raw.textY) : 80,
    };
  }

  function normalizeItemObject(entry) {
    const itemObj = { id: entry.id, dataUrl: entry.dataUrl };
    const desc = String(entry.description || "").trim();
    if (desc) itemObj.description = desc;
    const ed = cloneEditorData(entry.editorData);
    if (ed) itemObj.editorData = ed;
    return itemObj;
  }

  function exportWorkspaceSnapshot() {
    const itemsCopy = {};
    for (const [k, entry] of Object.entries(state.items)) {
      if (!entry || !entry.id || !entry.dataUrl) continue;
      itemsCopy[k] = normalizeItemObject(entry);
    }
    return {
      itemsPerRow: state.itemsPerRow,
      tiers: state.tiers.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        itemIds: [...t.itemIds],
      })),
      items: itemsCopy,
      unplacedItemIds: [...state.unplacedItemIds],
    };
  }

  function loadWorkspaceSnapshot(ws) {
    state.itemsPerRow = Math.max(1, Math.min(24, Number(ws.itemsPerRow) || 8));
    state.tiers = Array.isArray(ws.tiers)
      ? ws.tiers.map((t) => ({
          id: t.id || uid("tier"),
          name: String(t.name ?? ""),
          color: t.color || "#FF7F7F",
          itemIds: Array.isArray(t.itemIds) ? [...t.itemIds] : [],
        }))
      : [];
    const normalizedItems = {};
    if (ws.items && typeof ws.items === "object") {
      for (const [k, entry] of Object.entries(ws.items)) {
        if (!entry || !entry.id || !entry.dataUrl) continue;
        normalizedItems[k] = normalizeItemObject(entry);
      }
    }
    state.items = normalizedItems;
    state.unplacedItemIds = Array.isArray(ws.unplacedItemIds) ? [...ws.unplacedItemIds] : [];
  }

  function scheduleSessionSave() {
    clearTimeout(saveSessionTimer);
    saveSessionTimer = setTimeout(() => {
      if (window.pywebview && window.pywebview.api) {
        window.pywebview.api.save_session(exportWorkspaceSnapshot()).catch(() => {});
      }
    }, 180);
  }

  function saveSettings() {
    if (window.pywebview && window.pywebview.api) {
      window.pywebview.api
        .save_settings({
          theme: state.theme,
          itemsPerRow: state.itemsPerRow,
        })
        .catch(() => {});
    }
  }

  function findItemLocation(itemId) {
    for (const tier of state.tiers) {
      const idx = tier.itemIds.indexOf(itemId);
      if (idx !== -1) {
        return { containerId: tier.id, index: idx };
      }
    }
    const poolIdx = state.unplacedItemIds.indexOf(itemId);
    if (poolIdx !== -1) {
      return { containerId: "pool", index: poolIdx };
    }
    return null;
  }

  function getContainerList(containerId) {
    if (containerId === "pool") {
      return state.unplacedItemIds;
    }
    const tier = state.tiers.find((t) => t.id === containerId);
    return tier ? tier.itemIds : null;
  }

  function moveItem(itemId, targetContainerId, targetIndex) {
    if (!state.items[itemId]) return false;
    const source = findItemLocation(itemId);
    const targetList = getContainerList(targetContainerId);
    if (!source || !targetList) return false;

    const sourceList = getContainerList(source.containerId);
    sourceList.splice(source.index, 1);

    let insertAt = Math.max(0, Math.min(targetIndex, targetList.length));
    if (source.containerId === targetContainerId && source.index < targetIndex) {
      // targetIndex was measured without removing source or relative to current list;
      // our DnD measures against visible non-hidden items, so targetList.length already excludes source.
      insertAt = Math.max(0, Math.min(targetIndex, targetList.length));
    }
    targetList.splice(insertAt, 0, itemId);
    scheduleSessionSave();
    return true;
  }

  function addItemsToPool(newItems) {
    for (const item of newItems) {
      if (!item || !item.id || !item.dataUrl) continue;
      state.items[item.id] = normalizeItemObject(item);
      if (!state.unplacedItemIds.includes(item.id)) {
        state.unplacedItemIds.push(item.id);
      }
    }
    scheduleSessionSave();
  }

  function updateItem(itemId, updates) {
    const item = state.items[itemId];
    if (!item || !updates || !updates.dataUrl) return false;
    item.dataUrl = updates.dataUrl;
    if (updates.editorData) {
      item.editorData = cloneEditorData(updates.editorData);
    } else {
      delete item.editorData;
    }
    scheduleSessionSave();
    return true;
  }

  function addTier(name, color, insertIndex = null) {
    const tier = {
      id: uid("tier"),
      name: String(name || "New").trim() || "Tier",
      color: color || "#FF7F7F",
      itemIds: [],
    };
    if (insertIndex === null || insertIndex < 0 || insertIndex > state.tiers.length) {
      state.tiers.push(tier);
    } else {
      state.tiers.splice(insertIndex, 0, tier);
    }
    scheduleSessionSave();
    return tier;
  }

  function updateTier(tierId, name, color) {
    const tier = state.tiers.find((t) => t.id === tierId);
    if (!tier) return;
    tier.name = String(name ?? "").trim() || "Tier";
    tier.color = color || tier.color;
    scheduleSessionSave();
  }

  function moveTier(tierId, delta) {
    const idx = state.tiers.findIndex((t) => t.id === tierId);
    if (idx === -1) return false;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= state.tiers.length) return false;
    const [removed] = state.tiers.splice(idx, 1);
    state.tiers.splice(nextIdx, 0, removed);
    scheduleSessionSave();
    return true;
  }

  function clearTierItems(tierId) {
    const tier = state.tiers.find((t) => t.id === tierId);
    if (!tier || tier.itemIds.length === 0) return;
    for (const itemId of tier.itemIds) {
      if (!state.unplacedItemIds.includes(itemId)) {
        state.unplacedItemIds.push(itemId);
      }
    }
    tier.itemIds = [];
    scheduleSessionSave();
  }

  function deleteTier(tierId) {
    const idx = state.tiers.findIndex((t) => t.id === tierId);
    if (idx === -1) return false;
    const [removed] = state.tiers.splice(idx, 1);
    for (const itemId of removed.itemIds) {
      if (!state.unplacedItemIds.includes(itemId)) {
        state.unplacedItemIds.push(itemId);
      }
    }
    scheduleSessionSave();
    return true;
  }

  function returnItemToPool(itemId) {
    const loc = findItemLocation(itemId);
    if (!loc || loc.containerId === "pool") return false;
    return moveItem(itemId, "pool", state.unplacedItemIds.length);
  }

  function updateItemDescription(itemId, description) {
    const item = state.items[itemId];
    if (!item) return false;
    const clean = String(description ?? "").trim();
    if (clean) {
      item.description = clean;
    } else {
      delete item.description;
    }
    scheduleSessionSave();
    return true;
  }

  function deleteItem(itemId) {
    const loc = findItemLocation(itemId);
    if (loc) {
      const list = getContainerList(loc.containerId);
      list.splice(loc.index, 1);
    }
    delete state.items[itemId];
    scheduleSessionSave();
  }

  ns.TIER_PRESET_COLORS = TIER_PRESET_COLORS;
  ns.state = state;
  ns.uid = uid;
  ns.getContrastTextColor = getContrastTextColor;
  ns.exportWorkspaceSnapshot = exportWorkspaceSnapshot;
  ns.loadWorkspaceSnapshot = loadWorkspaceSnapshot;
  ns.scheduleSessionSave = scheduleSessionSave;
  ns.saveSettings = saveSettings;
  ns.findItemLocation = findItemLocation;
  ns.moveItem = moveItem;
  ns.addItemsToPool = addItemsToPool;
  ns.updateItem = updateItem;
  ns.addTier = addTier;
  ns.updateTier = updateTier;
  ns.moveTier = moveTier;
  ns.clearTierItems = clearTierItems;
  ns.deleteTier = deleteTier;
  ns.returnItemToPool = returnItemToPool;
  ns.updateItemDescription = updateItemDescription;
  ns.deleteItem = deleteItem;
})(window.TierApp);
