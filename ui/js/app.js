/**
 * Main UI controller: rendering, context menus, custom themed color picker,
 * confirmation modal, tier modal, config/cache modal, theme & row length.
 */
window.TierApp = window.TierApp || {};

(function (ns) {
  let activeTierCtxId = null;
  let activeItemCtxId = null;
  let tierModalState = {
    mode: "edit", // "edit" | "create"
    tierId: null,
    insertIndex: null,
    hsv: { h: 0, s: 0.5, v: 1 },
    hex: "#FF7F7F",
  };
  let confirmResolver = null;
  let pendingExportPngDataUrl = null;
  let editingDescItemId = null;
  const webState = {
    query: "",
    lastSearchedQuery: "",
    nextOffset: 1,
    results: [],
    selectedIndex: -1,
    actionToken: 0,
    savedScrollTop: 0,
  };
  let webAutoSearchTimer = null;
  let appMeta = {
    appVersion: "1.0.0",
    isFrozen: false,
    repoUrl: "https://github.com/RegulaR-CmD/Tierlist_maker",
  };
  let latestUpdateInfo = null;

  function el(id) {
    return document.getElementById(id);
  }

  function showToast(message, variant = "info") {
    const container = el("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = `toast${variant === "error" ? " is-error" : variant === "success" ? " is-success" : ""}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 3200);
  }

  function showConfirmModal({ title, message, confirmLabel = "Удалить" }) {
    return new Promise((resolve) => {
      if (confirmResolver) {
        confirmResolver(false);
      }
      confirmResolver = resolve;
      el("confirmModalTitle").textContent = title || "Подтверждение";
      el("confirmModalMessage").textContent = message || "";
      el("confirmModalOkBtn").textContent = confirmLabel;
      el("confirmModalBackdrop").classList.add("is-open");
    });
  }

  function resolveConfirmModal(answer) {
    el("confirmModalBackdrop").classList.remove("is-open");
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn(Boolean(answer));
    }
  }

  /* HSV <-> Hex helpers for theme-matched Tier Color Picker */
  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function hsvToRgb(h, s, v) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let rp = 0;
    let gp = 0;
    let bp = 0;
    if (h < 60) {
      rp = c; gp = x; bp = 0;
    } else if (h < 120) {
      rp = x; gp = c; bp = 0;
    } else if (h < 180) {
      rp = 0; gp = c; bp = x;
    } else if (h < 240) {
      rp = 0; gp = x; bp = c;
    } else if (h < 300) {
      rp = x; gp = 0; bp = c;
    } else {
      rp = c; gp = 0; bp = x;
    }
    return [
      Math.round((rp + m) * 255),
      Math.round((gp + m) * 255),
      Math.round((bp + m) * 255),
    ];
  }

  function rgbToHex(r, g, b) {
    return (
      "#" +
      [r, g, b]
        .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase()
    );
  }

  function hsvToHex(h, s, v) {
    const [r, g, b] = hsvToRgb(h, s, v);
    return rgbToHex(r, g, b);
  }

  function hexToHsv(hex) {
    const clean = String(hex || "#FF7F7F").replace("#", "").trim();
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { h: 0, s: 0.5, v: 1 };
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
  }

  function renderTierColorPicker() {
    const svCanvas = el("tierSvCanvas");
    const hueCanvas = el("tierHueCanvas");
    if (!svCanvas || !hueCanvas) return;

    const { h, s, v } = tierModalState.hsv;

    // Draw SV canvas
    const svCtx = svCanvas.getContext("2d");
    const sw = svCanvas.width;
    const sh = svCanvas.height;
    svCtx.fillStyle = hsvToHex(h, 1, 1);
    svCtx.fillRect(0, 0, sw, sh);

    const whiteGrad = svCtx.createLinearGradient(0, 0, sw, 0);
    whiteGrad.addColorStop(0, "rgba(255,255,255,1)");
    whiteGrad.addColorStop(1, "rgba(255,255,255,0)");
    svCtx.fillStyle = whiteGrad;
    svCtx.fillRect(0, 0, sw, sh);

    const blackGrad = svCtx.createLinearGradient(0, 0, 0, sh);
    blackGrad.addColorStop(0, "rgba(0,0,0,0)");
    blackGrad.addColorStop(1, "rgba(0,0,0,1)");
    svCtx.fillStyle = blackGrad;
    svCtx.fillRect(0, 0, sw, sh);

    el("tierSvThumb").style.left = `${s * 100}%`;
    el("tierSvThumb").style.top = `${(1 - v) * 100}%`;

    // Draw Hue canvas
    const hCtx = hueCanvas.getContext("2d");
    const hw = hueCanvas.width;
    const hh = hueCanvas.height;
    const hueGrad = hCtx.createLinearGradient(0, 0, hw, 0);
    hueGrad.addColorStop(0, "#FF0000");
    hueGrad.addColorStop(1 / 6, "#FFFF00");
    hueGrad.addColorStop(2 / 6, "#00FF00");
    hueGrad.addColorStop(3 / 6, "#00FFFF");
    hueGrad.addColorStop(4 / 6, "#0000FF");
    hueGrad.addColorStop(5 / 6, "#FF00FF");
    hueGrad.addColorStop(1, "#FF0000");
    hCtx.fillStyle = hueGrad;
    hCtx.fillRect(0, 0, hw, hh);

    el("tierHueThumb").style.left = `${(h / 360) * 100}%`;
  }

  function applyTheme(theme) {
    const clean = theme === "light" ? "light" : "dark";
    ns.state.theme = clean;
    document.documentElement.setAttribute("data-theme", clean);
    el("themeToggleBtn").textContent = clean === "dark" ? "Тёмная" : "Светлая";
  }

  function applyItemsPerRow(count) {
    const parsed = Number(count);
    const safe = Number.isFinite(parsed) && String(count).trim() !== "" ? parsed : 8;
    const clamped = Math.max(1, Math.min(24, Math.round(safe)));
    ns.state.itemsPerRow = clamped;
    document.documentElement.style.setProperty("--items-per-row", String(clamped));
    el("rowLenInput").value = String(clamped);
    const exportInput = el("exportRowLenInput");
    if (exportInput) exportInput.value = String(clamped);

    el("rowLenDecBtn").disabled = clamped <= 1;
    el("rowLenIncBtn").disabled = clamped >= 24;
    const expDec = el("exportRowLenDecBtn");
    const expInc = el("exportRowLenIncBtn");
    if (expDec) expDec.disabled = clamped <= 1;
    if (expInc) expInc.disabled = clamped >= 24;
  }

  function showItemDescriptionTooltip(itemEl, itemId) {
    const tooltip = el("itemDescTooltip");
    if (!tooltip) return;
    if (document.body.style.cursor === "grabbing") {
      tooltip.classList.remove("is-visible");
      return;
    }
    const item = ns.state.items[itemId];
    const desc = item && item.description ? String(item.description).trim() : "";
    if (!desc) {
      tooltip.classList.remove("is-visible");
      return;
    }

    tooltip.textContent = desc;
    tooltip.classList.add("is-visible");

    const itemRect = itemEl.getBoundingClientRect();
    const tipRect = tooltip.getBoundingClientRect();
    let left = itemRect.left + (itemRect.width - tipRect.width) / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8));

    let top = itemRect.bottom + 8;
    if (top + tipRect.height > window.innerHeight - 8) {
      top = itemRect.top - tipRect.height - 8;
    }
    top = Math.max(8, top);

    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
  }

  function hideItemDescriptionTooltip() {
    const tooltip = el("itemDescTooltip");
    if (tooltip) {
      tooltip.classList.remove("is-visible");
    }
  }

  function openItemDescriptionModal(itemId) {
    const item = ns.state.items[itemId];
    if (!item) return;
    editingDescItemId = itemId;
    el("itemDescThumb").src = item.dataUrl;
    const input = el("itemDescInput");
    input.value = item.description || "";
    el("clearItemDescBtn").style.display = item.description ? "inline-flex" : "none";
    el("itemDescModalBackdrop").classList.add("is-open");
    setTimeout(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }, 30);
  }

  function createItemElement(itemId) {
    const item = ns.state.items[itemId];
    if (!item) return null;

    const div = document.createElement("div");
    div.className = "tier-item";
    div.setAttribute("data-item-id", itemId);

    const img = document.createElement("img");
    img.src = item.dataUrl;
    img.alt = "";
    img.draggable = false;
    div.appendChild(img);

    ns.attachItemPointerDrag(div, itemId);

    div.addEventListener("pointerenter", () => {
      showItemDescriptionTooltip(div, itemId);
    });
    div.addEventListener("pointerleave", hideItemDescriptionTooltip);
    div.addEventListener("pointerdown", hideItemDescriptionTooltip);

    div.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideItemDescriptionTooltip();
      openItemContextMenu(itemId, e.clientX, e.clientY);
    });

    return div;
  }

  function renderTierBoard() {
    const board = el("tierBoard");
    if (!board) return;
    board.innerHTML = "";

    for (const tier of ns.state.tiers) {
      const row = document.createElement("div");
      row.className = "tier-row";
      row.setAttribute("data-tier-id", tier.id);

      const labelBox = document.createElement("div");
      labelBox.className = "tier-label-box";
      labelBox.tabIndex = 0;
      labelBox.title = "ЛКМ — редактировать тир, ПКМ — контекстное меню";
      labelBox.style.backgroundColor = tier.color;
      labelBox.style.color = ns.getContrastTextColor(tier.color);
      labelBox.textContent = tier.name;

      // Left-click opens tier edit modal
      labelBox.addEventListener("click", (e) => {
        e.stopPropagation();
        closeAllContextMenus();
        openTierModal({ mode: "edit", tierId: tier.id });
      });

      // Right-click opens tier context menu
      labelBox.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openTierContextMenu(tier.id, e.clientX, e.clientY);
      });

      const itemsZone = document.createElement("div");
      itemsZone.className = "tier-items-zone";
      itemsZone.setAttribute("data-drop-zone", tier.id);

      for (const itemId of tier.itemIds) {
        const itemEl = createItemElement(itemId);
        if (itemEl) itemsZone.appendChild(itemEl);
      }

      row.appendChild(labelBox);
      row.appendChild(itemsZone);
      board.appendChild(row);
    }
  }

  function renderItemsPool() {
    const grid = el("itemsPoolGrid");
    const badge = el("poolCountBadge");
    if (!grid) return;
    grid.innerHTML = "";

    const poolIds = ns.state.unplacedItemIds.filter((id) => Boolean(ns.state.items[id]));
    if (badge) badge.textContent = String(poolIds.length);

    const emptyHint = document.createElement("div");
    emptyHint.className = "items-pool-empty";
    emptyHint.innerHTML =
      "<strong>Здесь хранятся нераспределённые элементы</strong><span>Перетащите изображения мышкой или выберите через «Быстрое» / «Обычное добавление»</span>";
    emptyHint.style.display = poolIds.length === 0 ? "flex" : "none";
    grid.appendChild(emptyHint);

    for (const itemId of poolIds) {
      const itemEl = createItemElement(itemId);
      if (itemEl) grid.appendChild(itemEl);
    }
  }

  function renderWorkspace() {
    renderTierBoard();
    renderItemsPool();
  }

  function closeAllContextMenus() {
    el("tierContextMenu").classList.remove("is-open");
    el("itemContextMenu").classList.remove("is-open");
    activeTierCtxId = null;
    activeItemCtxId = null;
  }

  function positionMenu(menuEl, clientX, clientY) {
    menuEl.classList.add("is-open");
    const rect = menuEl.getBoundingClientRect();
    const x = Math.min(clientX, window.innerWidth - rect.width - 10);
    const y = Math.min(clientY, window.innerHeight - rect.height - 10);
    menuEl.style.left = `${Math.max(8, x)}px`;
    menuEl.style.top = `${Math.max(8, y)}px`;
  }

  function openTierContextMenu(tierId, clientX, clientY) {
    closeAllContextMenus();
    activeTierCtxId = tierId;
    const idx = ns.state.tiers.findIndex((t) => t.id === tierId);
    const menu = el("tierContextMenu");
    menu.querySelector('[data-action="move-up"]').disabled = idx <= 0;
    menu.querySelector('[data-action="move-down"]').disabled =
      idx === -1 || idx >= ns.state.tiers.length - 1;
    const tier = ns.state.tiers[idx];
    menu.querySelector('[data-action="clear-items"]').disabled =
      !tier || tier.itemIds.length === 0;
    positionMenu(menu, clientX, clientY);
  }

  function openItemContextMenu(itemId, clientX, clientY) {
    closeAllContextMenus();
    activeItemCtxId = itemId;
    const loc = ns.findItemLocation(itemId);
    const item = ns.state.items[itemId];
    const menu = el("itemContextMenu");
    const descBtn = menu.querySelector('[data-action="edit-description"]');
    if (descBtn) {
      descBtn.textContent =
        item && item.description ? "Изменить описание" : "Добавить описание";
    }
    menu.querySelector('[data-action="return-to-pool"]').disabled =
      !loc || loc.containerId === "pool";
    positionMenu(menu, clientX, clientY);
  }

  function buildTierColorSwatches() {
    const container = el("tierColorSwatches");
    if (!container) return;
    container.innerHTML = "";
    for (const color of ns.TIER_PRESET_COLORS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "color-swatch";
      btn.style.backgroundColor = color;
      btn.title = color;
      btn.addEventListener("click", () => {
        setTierModalColor(color, true);
      });
      container.appendChild(btn);
    }
  }

  function setTierModalColor(color, updateHsv = true) {
    const clean = String(color || "#FF7F7F").toUpperCase();
    tierModalState.hex = clean;
    if (updateHsv) {
      tierModalState.hsv = hexToHsv(clean);
    }
    el("tierColorHexInput").value = clean;
    el("tierActiveColorDot").style.backgroundColor = clean;
    const preview = el("tierColorPreview");
    preview.style.backgroundColor = clean;
    preview.style.color = ns.getContrastTextColor(clean);
    renderTierColorPicker();
  }

  function setupTierColorPickerEvents() {
    const svWrap = el("tierSvWrap");
    const hueWrap = el("tierHueWrap");

    let svDragging = false;
    const updateSvFromEvent = (e) => {
      const rect = svWrap.getBoundingClientRect();
      const s = clamp01((e.clientX - rect.left) / rect.width);
      const v = 1 - clamp01((e.clientY - rect.top) / rect.height);
      tierModalState.hsv.s = s;
      tierModalState.hsv.v = v;
      const hex = hsvToHex(tierModalState.hsv.h, s, v);
      setTierModalColor(hex, false);
    };

    svWrap.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      svDragging = true;
      svWrap.setPointerCapture(e.pointerId);
      updateSvFromEvent(e);
    });
    svWrap.addEventListener("pointermove", (e) => {
      if (svDragging) updateSvFromEvent(e);
    });
    const endSv = () => {
      svDragging = false;
    };
    svWrap.addEventListener("pointerup", endSv);
    svWrap.addEventListener("pointercancel", endSv);

    let hueDragging = false;
    const updateHueFromEvent = (e) => {
      const rect = hueWrap.getBoundingClientRect();
      const ratio = clamp01((e.clientX - rect.left) / rect.width);
      tierModalState.hsv.h = ratio * 360;
      const hex = hsvToHex(
        tierModalState.hsv.h,
        tierModalState.hsv.s,
        tierModalState.hsv.v
      );
      setTierModalColor(hex, false);
    };

    hueWrap.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      hueDragging = true;
      hueWrap.setPointerCapture(e.pointerId);
      updateHueFromEvent(e);
    });
    hueWrap.addEventListener("pointermove", (e) => {
      if (hueDragging) updateHueFromEvent(e);
    });
    const endHue = () => {
      hueDragging = false;
    };
    hueWrap.addEventListener("pointerup", endHue);
    hueWrap.addEventListener("pointercancel", endHue);
  }

  function openTierModal({ mode, tierId = null, insertIndex = null }) {
    tierModalState.mode = mode;
    tierModalState.tierId = tierId;
    tierModalState.insertIndex = insertIndex;

    const titleEl = el("tierModalTitle");
    const nameInput = el("tierNameInput");
    const preview = el("tierColorPreview");

    if (mode === "edit" && tierId) {
      const tier = ns.state.tiers.find((t) => t.id === tierId);
      if (!tier) return;
      titleEl.textContent = "Редактировать тир";
      nameInput.value = tier.name;
      preview.textContent = tier.name || "Tier";
      setTierModalColor(tier.color, true);
    } else {
      titleEl.textContent = "Новый тир";
      const nextNames = ["S", "A", "B", "C", "D", "E", "F"];
      const suggestedName = nextNames[ns.state.tiers.length] || `Тир ${ns.state.tiers.length + 1}`;
      const suggestedColor =
        ns.TIER_PRESET_COLORS[ns.state.tiers.length % ns.TIER_PRESET_COLORS.length];
      nameInput.value = suggestedName;
      preview.textContent = suggestedName;
      setTierModalColor(suggestedColor, true);
    }

    el("tierModalBackdrop").classList.add("is-open");
    requestAnimationFrame(() => renderTierColorPicker());
    setTimeout(() => {
      nameInput.focus();
      nameInput.select();
    }, 30);
  }

  function formatTimestamp(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      return d.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch (_err) {
      return iso;
    }
  }

  function renderCachedConfigsList() {
    const listEl = el("cachedConfigsList");
    const badge = el("cachedCountBadge");
    if (!listEl) return;

    const configs = ns.state.cachedConfigs || [];
    if (badge) badge.textContent = String(configs.length);
    listEl.innerHTML = "";

    if (configs.length === 0) {
      const empty = document.createElement("div");
      empty.className = "items-panel-hint";
      empty.style.padding = "12px 0";
      empty.textContent =
        "Кэш конфигураций пока пуст. Сохраните текущую конфигурацию или импортируйте из файла.";
      listEl.appendChild(empty);
      return;
    }

    for (const cfg of configs) {
      const card = document.createElement("div");
      card.className = "config-card";

      const info = document.createElement("div");
      info.className = "config-card-info";

      const titleRow = document.createElement("div");
      titleRow.className = "config-card-title";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = cfg.name;
      titleRow.appendChild(nameSpan);

      const modeBadge = document.createElement("span");
      modeBadge.className = `badge ${cfg.includePlacements ? "badge-accent" : ""}`;
      modeBadge.textContent = cfg.includePlacements ? "С расстановкой" : "Без расстановки";
      titleRow.appendChild(modeBadge);

      const meta = document.createElement("div");
      meta.className = "config-card-meta";
      meta.textContent = `Тиров: ${cfg.tierCount} · Элементов: ${cfg.itemCount} · Длина: ${cfg.itemsPerRow} · ${formatTimestamp(cfg.updatedAt)}`;

      const swatches = document.createElement("div");
      swatches.className = "config-swatches";
      for (const color of cfg.tierColors || []) {
        const dot = document.createElement("span");
        dot.className = "config-swatch-dot";
        dot.style.backgroundColor = color;
        swatches.appendChild(dot);
      }

      info.appendChild(titleRow);
      info.appendChild(swatches);
      info.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "config-card-actions";

      const loadBtn = document.createElement("button");
      loadBtn.type = "button";
      loadBtn.className = "btn btn-sm btn-primary";
      loadBtn.textContent = "Загрузить";
      loadBtn.addEventListener("click", async () => {
        try {
          const res = await window.pywebview.api.load_cached_config(cfg.id);
          if (res && res.state) {
            ns.loadWorkspaceSnapshot(res.state);
            applyItemsPerRow(ns.state.itemsPerRow);
            renderWorkspace();
            el("configModalBackdrop").classList.remove("is-open");
            showToast(`Загружена конфигурация «${cfg.name}»`, "success");
          }
        } catch (err) {
          showToast(`Ошибка загрузки: ${err}`, "error");
        }
      });

      const exportBtn = document.createElement("button");
      exportBtn.type = "button";
      exportBtn.className = "btn btn-sm";
      exportBtn.textContent = "Экспорт";
      exportBtn.addEventListener("click", async () => {
        try {
          const res = await window.pywebview.api.export_cached_config_dialog(cfg.id);
          if (res && !res.cancelled) {
            showToast("Конфигурация экспортирована", "success");
          }
        } catch (err) {
          showToast(`Ошибка экспорта: ${err}`, "error");
        }
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-sm btn-danger-soft";
      delBtn.textContent = "Удалить";
      delBtn.addEventListener("click", async () => {
        const confirmed = await showConfirmModal({
          title: "Удалить конфигурацию?",
          message: `Конфигурация «${cfg.name}» будет удалена из локального кэша.`,
          confirmLabel: "Удалить",
        });
        if (!confirmed) return;
        try {
          const res = await window.pywebview.api.delete_cached_config(cfg.id);
          ns.state.cachedConfigs = res.cachedConfigs || [];
          renderCachedConfigsList();
          showToast("Конфигурация удалена из кэша");
        } catch (err) {
          showToast(`Ошибка удаления: ${err}`, "error");
        }
      });

      actions.appendChild(loadBtn);
      actions.appendChild(exportBtn);
      actions.appendChild(delBtn);

      card.appendChild(info);
      card.appendChild(actions);
      listEl.appendChild(card);
    }
  }

  function setupEventListeners() {
    // Close context menus when clicking or right-clicking outside
    document.addEventListener("mousedown", (e) => {
      if (e.button === 0 && !e.target.closest(".context-menu")) {
        closeAllContextMenus();
      }
    });
    document.addEventListener("contextmenu", (e) => {
      if (!e.target.closest(".context-menu")) {
        e.preventDefault();
        closeAllContextMenus();
      }
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeAllContextMenus();
        if (el("confirmModalBackdrop").classList.contains("is-open")) {
          resolveConfirmModal(false);
          return;
        }
        for (const backdrop of document.querySelectorAll(".modal-backdrop.is-open")) {
          if (backdrop.id === "webBrowserModalBackdrop") {
            cancelWebBrowserModal();
          } else if (backdrop.id === "itemEditorBackdrop") {
            ns.closeItemEditor(false);
          } else {
            backdrop.classList.remove("is-open");
          }
        }
      }
    });

    // Confirm modal buttons
    el("confirmModalCancelBtn").addEventListener("click", () => resolveConfirmModal(false));
    el("confirmModalCloseBtn").addEventListener("click", () => resolveConfirmModal(false));
    el("confirmModalOkBtn").addEventListener("click", () => resolveConfirmModal(true));
    el("confirmModalBackdrop").addEventListener("mousedown", (e) => {
      if (e.target === el("confirmModalBackdrop")) {
        resolveConfirmModal(false);
      }
    });

    // Modal close buttons & backdrop click
    for (const btn of document.querySelectorAll("[data-close-modal]")) {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-close-modal");
        if (id === "webBrowserModalBackdrop") {
          cancelWebBrowserModal();
        } else if (id === "itemEditorBackdrop") {
          ns.closeItemEditor(false);
        } else {
          el(id).classList.remove("is-open");
        }
      });
    }
    for (const backdrop of document.querySelectorAll(".modal-backdrop:not(#confirmModalBackdrop)")) {
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) {
          if (backdrop.id === "webBrowserModalBackdrop") {
            cancelWebBrowserModal();
          } else if (backdrop.id === "itemEditorBackdrop") {
            ns.closeItemEditor(false);
          } else {
            backdrop.classList.remove("is-open");
          }
        }
      });
    }

    // Theme toggle
    el("themeToggleBtn").addEventListener("click", () => {
      const next = ns.state.theme === "dark" ? "light" : "dark";
      applyTheme(next);
      ns.saveSettings();
    });

    // Row length controls (min 1)
    const refreshExportPreview = async () => {
      const pngDataUrl = await ns.renderTierListToPngDataUrl();
      pendingExportPngDataUrl = pngDataUrl;
      const previewImg = el("exportPreviewImg");
      const resBadge = el("exportResolutionBadge");
      await new Promise((resolve) => {
        previewImg.onload = () => {
          resBadge.textContent = `${previewImg.naturalWidth} × ${previewImg.naturalHeight} px`;
          resolve();
        };
        previewImg.src = pngDataUrl;
      });
    };

    const updateRowLen = async (val) => {
      applyItemsPerRow(val);
      ns.saveSettings();
      ns.scheduleSessionSave();
      if (el("exportModalBackdrop").classList.contains("is-open")) {
        try {
          await refreshExportPreview();
        } catch (err) {
          showToast(`Ошибка обновления предпросмотра: ${err}`, "error");
        }
      }
    };
    el("rowLenDecBtn").addEventListener("click", () => updateRowLen(ns.state.itemsPerRow - 1));
    el("rowLenIncBtn").addEventListener("click", () => updateRowLen(ns.state.itemsPerRow + 1));
    el("rowLenInput").addEventListener("change", (e) => updateRowLen(e.target.value));
    el("exportRowLenDecBtn").addEventListener("click", () => updateRowLen(ns.state.itemsPerRow - 1));
    el("exportRowLenIncBtn").addEventListener("click", () => updateRowLen(ns.state.itemsPerRow + 1));
    el("exportRowLenInput").addEventListener("change", (e) => updateRowLen(e.target.value));

    // Add tier button
    el("addTierBtn").addEventListener("click", () => {
      openTierModal({ mode: "create", insertIndex: ns.state.tiers.length });
    });

    // Tier context menu actions
    el("tierContextMenu").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn || btn.disabled || !activeTierCtxId) return;
      const action = btn.getAttribute("data-action");
      const tierId = activeTierCtxId;
      const idx = ns.state.tiers.findIndex((t) => t.id === tierId);
      const tier = ns.state.tiers[idx];
      closeAllContextMenus();

      if (action === "edit") {
        openTierModal({ mode: "edit", tierId });
      } else if (action === "move-up") {
        if (ns.moveTier(tierId, -1)) renderTierBoard();
      } else if (action === "move-down") {
        if (ns.moveTier(tierId, 1)) renderTierBoard();
      } else if (action === "add-above") {
        openTierModal({ mode: "create", insertIndex: Math.max(0, idx) });
      } else if (action === "add-below") {
        openTierModal({ mode: "create", insertIndex: idx + 1 });
      } else if (action === "clear-items") {
        ns.clearTierItems(tierId);
        renderWorkspace();
      } else if (action === "delete") {
        const tierName = tier ? tier.name.replace(/\s+/g, " ").trim() : "";
        const confirmed = await showConfirmModal({
          title: "Удалить тир?",
          message: `Тир «${tierName}» будет удалён, а все его элементы вернутся на панель элементов.`,
          confirmLabel: "Удалить",
        });
        if (!confirmed) return;
        ns.deleteTier(tierId);
        renderWorkspace();
      }
    });

    // Item context menu actions
    el("itemContextMenu").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn || btn.disabled || !activeItemCtxId) return;
      const action = btn.getAttribute("data-action");
      const itemId = activeItemCtxId;
      closeAllContextMenus();

      if (action === "edit-item") {
        const item = ns.state.items[itemId];
        if (item) {
          ns.openItemEditor(null, { item });
        }
      } else if (action === "edit-description") {
        openItemDescriptionModal(itemId);
      } else if (action === "return-to-pool") {
        if (ns.returnItemToPool(itemId)) renderWorkspace();
      } else if (action === "delete-item") {
        const confirmed = await showConfirmModal({
          title: "Удалить элемент?",
          message: "Выбранный элемент будет безвозвратно удалён из текущего тирлиста.",
          confirmLabel: "Удалить",
        });
        if (!confirmed) return;
        ns.deleteItem(itemId);
        renderWorkspace();
      }
    });

    // Item description modal actions
    const saveItemDesc = () => {
      if (!editingDescItemId) return;
      ns.updateItemDescription(editingDescItemId, el("itemDescInput").value);
      el("itemDescModalBackdrop").classList.remove("is-open");
      editingDescItemId = null;
      showToast("Описание сохранено", "success");
    };
    el("saveItemDescBtn").addEventListener("click", saveItemDesc);
    el("clearItemDescBtn").addEventListener("click", () => {
      if (!editingDescItemId) return;
      ns.updateItemDescription(editingDescItemId, "");
      el("itemDescModalBackdrop").classList.remove("is-open");
      editingDescItemId = null;
      showToast("Описание удалено");
    });
    el("itemDescInput").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        saveItemDesc();
      }
    });
    const workspaceEl = document.querySelector(".workspace");
    if (workspaceEl) {
      workspaceEl.addEventListener("scroll", hideItemDescriptionTooltip);
    }

    // Tier modal controls
    buildTierColorSwatches();
    setupTierColorPickerEvents();
    el("tierNameInput").addEventListener("input", (e) => {
      el("tierColorPreview").textContent = e.target.value || "Tier";
    });
    el("tierColorHexInput").addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(val)) {
        setTierModalColor(val, true);
      }
    });
    el("saveTierModalBtn").addEventListener("click", () => {
      const name = el("tierNameInput").value;
      const color = tierModalState.hex;
      if (tierModalState.mode === "edit" && tierModalState.tierId) {
        ns.updateTier(tierModalState.tierId, name, color);
      } else {
        ns.addTier(name, color, tierModalState.insertIndex);
      }
      el("tierModalBackdrop").classList.remove("is-open");
      renderTierBoard();
    });

    // Web image browser modal ("Из интернета")
    const updateWebSelectionUi = () => {
      const quickBtn = el("webBrowserQuickAddBtn");
      const editorBtn = el("webBrowserSelectBtn");
      const info = el("webSearchSelectedInfo");
      const sel = webState.results[webState.selectedIndex];
      quickBtn.disabled = !sel;
      editorBtn.disabled = !sel;
      info.textContent = sel
        ? `Выбрано: ${sel.title || "Изображение"}`
        : "Картинка не выбрана";
      const cards = el("webSearchResultsGrid").querySelectorAll(".web-result-card");
      cards.forEach((card, idx) => {
        card.classList.toggle("is-selected", idx === webState.selectedIndex);
      });
    };

    function cancelWebBrowserModal() {
      webState.actionToken += 1;
      clearTimeout(webAutoSearchTimer);
      if (window.pywebview && window.pywebview.api && window.pywebview.api.cancel_web_download) {
        window.pywebview.api.cancel_web_download().catch(() => {});
      }
      el("webBrowserModalBackdrop").classList.remove("is-open");
      el("webBrowserQuickAddBtn").textContent = "Добавить";
      el("webBrowserSelectBtn").textContent = "Добавить через редактор";
      updateWebSelectionUi();
    }

    function reopenWebBrowserWithState() {
      el("webBrowserModalBackdrop").classList.add("is-open");
      updateWebSelectionUi();
      const area = el("webSearchResultsArea");
      if (area) {
        area.scrollTop = webState.savedScrollTop || 0;
        requestAnimationFrame(() => {
          area.scrollTop = webState.savedScrollTop || 0;
        });
      }
    }

    const quickAddSelectedWebImage = async () => {
      const sel = webState.results[webState.selectedIndex];
      if (!sel) return;
      const myToken = ++webState.actionToken;
      const quickBtn = el("webBrowserQuickAddBtn");
      const editorBtn = el("webBrowserSelectBtn");
      quickBtn.disabled = true;
      editorBtn.disabled = true;
      quickBtn.textContent = "Добавление...";
      try {
        const res = await window.pywebview.api.quick_add_web_image(
          sel.imageUrl,
          sel.thumbUrl || ""
        );
        if (
          myToken !== webState.actionToken ||
          !el("webBrowserModalBackdrop").classList.contains("is-open")
        ) {
          return;
        }
        if (res && res.cancelled) {
          return;
        }
        if (res && res.ok && res.item) {
          ns.addItemsToPool([res.item]);
          renderItemsPool();
          el("webBrowserModalBackdrop").classList.remove("is-open");
          showToast("Элемент добавлен на панель", "success");
        } else {
          showToast((res && res.error) || "Не удалось загрузить изображение", "error");
        }
      } catch (err) {
        if (myToken === webState.actionToken) {
          showToast(`Ошибка добавления: ${err}`, "error");
        }
      } finally {
        if (myToken === webState.actionToken) {
          quickBtn.textContent = "Добавить";
          updateWebSelectionUi();
        }
      }
    };

    const importSelectedWebImage = async () => {
      const sel = webState.results[webState.selectedIndex];
      if (!sel) return;
      const myToken = ++webState.actionToken;
      const area = el("webSearchResultsArea");
      webState.savedScrollTop = area ? area.scrollTop : 0;
      const quickBtn = el("webBrowserQuickAddBtn");
      const selectBtn = el("webBrowserSelectBtn");
      quickBtn.disabled = true;
      selectBtn.disabled = true;
      selectBtn.textContent = "Загрузка...";
      try {
        const res = await window.pywebview.api.download_web_image_for_editor(
          sel.imageUrl,
          sel.thumbUrl || ""
        );
        if (
          myToken !== webState.actionToken ||
          !el("webBrowserModalBackdrop").classList.contains("is-open")
        ) {
          return;
        }
        if (res && res.cancelled) {
          return;
        }
        if (res && res.ok && res.image) {
          el("webBrowserModalBackdrop").classList.remove("is-open");
          ns.openItemEditor(res.image, { onCancel: reopenWebBrowserWithState });
        } else {
          showToast((res && res.error) || "Не удалось загрузить изображение", "error");
        }
      } catch (err) {
        if (myToken === webState.actionToken) {
          showToast(`Ошибка загрузки: ${err}`, "error");
        }
      } finally {
        if (myToken === webState.actionToken) {
          selectBtn.textContent = "Добавить через редактор";
          updateWebSelectionUi();
        }
      }
    };

    const renderWebResults = (append = false) => {
      const grid = el("webSearchResultsGrid");
      const emptyEl = el("webSearchEmptyState");
      if (!append) {
        grid.innerHTML = "";
      }
      if (webState.results.length === 0) {
        emptyEl.style.display = "flex";
        el("webLoadMoreWrap").style.display = "none";
        updateWebSelectionUi();
        return;
      }
      emptyEl.style.display = "none";
      const startIndex = append ? grid.children.length : 0;
      for (let i = startIndex; i < webState.results.length; i++) {
        const item = webState.results[i];
        const card = document.createElement("button");
        card.type = "button";
        card.className = "web-result-card";
        card.title = item.title || "";

        const thumbWrap = document.createElement("div");
        thumbWrap.className = "web-result-thumb-wrap";
        const img = document.createElement("img");
        img.className = "web-result-thumb";
        img.src = item.thumbUrl || item.imageUrl;
        img.alt = "";
        img.decoding = "async";
        img.onerror = () => {
          if (img.src !== item.imageUrl) {
            img.src = item.imageUrl;
          }
        };
        thumbWrap.appendChild(img);

        const caption = document.createElement("div");
        caption.className = "web-result-title";
        caption.textContent = item.title || "Изображение";

        card.appendChild(thumbWrap);
        card.appendChild(caption);

        card.addEventListener("click", () => {
          webState.selectedIndex = i;
          updateWebSelectionUi();
        });
        card.addEventListener("dblclick", () => {
          webState.selectedIndex = i;
          updateWebSelectionUi();
          importSelectedWebImage();
        });
        grid.appendChild(card);
      }
      updateWebSelectionUi();
    };

    const runWebSearch = async (append = false) => {
      clearTimeout(webAutoSearchTimer);
      const query = el("webSearchInput").value.trim();
      if (!query) {
        showToast("Введите поисковый запрос", "error");
        return;
      }
      const submitBtn = el("webSearchSubmitBtn");
      const loadMoreBtn = el("webLoadMoreBtn");
      const emptyEl = el("webSearchEmptyState");
      submitBtn.disabled = true;
      loadMoreBtn.disabled = true;

      if (!append) {
        webState.query = query;
        webState.lastSearchedQuery = query;
        webState.nextOffset = 1;
        webState.results = [];
        webState.selectedIndex = -1;
        el("webSearchResultsGrid").innerHTML = "";
        el("webLoadMoreWrap").style.display = "none";
        emptyEl.textContent = "Поиск изображений...";
        emptyEl.style.display = "flex";
        updateWebSelectionUi();
      }

      try {
        const res = await window.pywebview.api.search_web_images(
          webState.query,
          append ? webState.nextOffset : 1
        );
        if (!res || !res.ok) {
          if (!append) {
            emptyEl.textContent = (res && res.error) || "Не удалось выполнить поиск";
            emptyEl.style.display = "flex";
          } else {
            showToast((res && res.error) || "Ошибка подгрузки результатов", "error");
          }
          return;
        }

        const incoming = Array.isArray(res.results) ? res.results : [];
        if (!append && incoming.length === 0) {
          emptyEl.textContent = "По вашему запросу ничего не найдено";
          emptyEl.style.display = "flex";
          return;
        }
        webState.results = append ? webState.results.concat(incoming) : incoming;
        webState.nextOffset = res.nextOffset || (webState.results.length + 1);
        el("webLoadMoreWrap").style.display = res.hasMore ? "flex" : "none";
        renderWebResults(append);
      } catch (err) {
        if (!append) {
          emptyEl.textContent = `Ошибка поиска: ${err}`;
          emptyEl.style.display = "flex";
        } else {
          showToast(`Ошибка поиска: ${err}`, "error");
        }
      } finally {
        submitBtn.disabled = false;
        loadMoreBtn.disabled = false;
      }
    };

    el("webSearchAddBtn").addEventListener("click", () => {
      el("webBrowserModalBackdrop").classList.add("is-open");
      setTimeout(() => {
        el("webSearchInput").focus();
        el("webSearchInput").select();
      }, 30);
    });
    el("webSearchSubmitBtn").addEventListener("click", () => runWebSearch(false));
    el("webLoadMoreBtn").addEventListener("click", () => runWebSearch(true));
    el("webSearchInput").addEventListener("input", () => {
      clearTimeout(webAutoSearchTimer);
      const q = el("webSearchInput").value.trim();
      if (!q || q === webState.lastSearchedQuery) {
        return;
      }
      webAutoSearchTimer = setTimeout(() => {
        if (!el("webBrowserModalBackdrop").classList.contains("is-open")) return;
        const current = el("webSearchInput").value.trim();
        if (current && current !== webState.lastSearchedQuery) {
          runWebSearch(false);
        }
      }, 550);
    });
    el("webSearchInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runWebSearch(false);
      }
    });
    el("webBrowserCancelBtn").addEventListener("click", cancelWebBrowserModal);
    el("webBrowserQuickAddBtn").addEventListener("click", quickAddSelectedWebImage);
    el("webBrowserSelectBtn").addEventListener("click", importSelectedWebImage);

    // Quick add button (standard dialog)
    el("quickAddBtn").addEventListener("click", async () => {
      try {
        const res = await window.pywebview.api.pick_and_quick_add_images();
        if (!res || res.cancelled) return;
        if (res.items && res.items.length > 0) {
          ns.addItemsToPool(res.items);
          renderItemsPool();
          showToast(`Добавлено элементов: ${res.items.length}`, "success");
        }
        if (res.errors && res.errors.length > 0) {
          showToast(`Ошибки: ${res.errors.join("; ")}`, "error");
        }
      } catch (err) {
        showToast(`Ошибка добавления: ${err}`, "error");
      }
    });

    // Normal add button (custom editor modal)
    el("normalAddBtn").addEventListener("click", () => {
      ns.openItemEditor();
    });

    // Configs & Cache Modal
    el("openConfigsBtn").addEventListener("click", async () => {
      try {
        ns.state.cachedConfigs = await window.pywebview.api.list_cached_configs();
      } catch (_err) {
        // use existing
      }
      renderCachedConfigsList();
      el("configModalBackdrop").classList.add("is-open");
    });

    el("saveConfigToCacheBtn").addEventListener("click", async () => {
      const name = el("configNameInput").value.trim() || "Мой тирлист";
      const includePlacements = el("includePlacementsToggle").checked;
      try {
        const res = await window.pywebview.api.save_config_to_cache(
          ns.exportWorkspaceSnapshot(),
          name,
          includePlacements,
          null
        );
        ns.state.cachedConfigs = res.cachedConfigs || [];
        renderCachedConfigsList();
        showToast(`Конфигурация «${name}» сохранена в кэш`, "success");
      } catch (err) {
        showToast(`Ошибка сохранения: ${err}`, "error");
      }
    });

    el("exportConfigFileBtn").addEventListener("click", async () => {
      const name = el("configNameInput").value.trim() || "tierlist-config";
      const includePlacements = el("includePlacementsToggle").checked;
      try {
        const res = await window.pywebview.api.export_config_dialog(
          ns.exportWorkspaceSnapshot(),
          name,
          includePlacements
        );
        if (res && !res.cancelled) {
          showToast("Конфигурация экспортирована в файл", "success");
        }
      } catch (err) {
        showToast(`Ошибка экспорта: ${err}`, "error");
      }
    });

    el("importConfigFileBtn").addEventListener("click", async () => {
      try {
        const res = await window.pywebview.api.import_config_dialog();
        if (!res || res.cancelled) return;
        if (res.state) {
          ns.loadWorkspaceSnapshot(res.state);
          applyItemsPerRow(ns.state.itemsPerRow);
          renderWorkspace();
        }
        ns.state.cachedConfigs = res.cachedConfigs || [];
        renderCachedConfigsList();
        el("configModalBackdrop").classList.remove("is-open");
        showToast(`Импортирована конфигурация «${res.meta ? res.meta.name : ""}»`, "success");
      } catch (err) {
        showToast(`Ошибка импорта: ${err}`, "error");
      }
    });

    // Reset workspace to initial default state
    el("resetWorkspaceBtn").addEventListener("click", async () => {
      const confirmed = await showConfirmModal({
        title: "Сбросить тирлист?",
        message:
          "Текущие тиры, элементы и расстановка будут сброшены к изначальному виду (S–D, длина строки 8). Кэшированные конфигурации сохранятся.",
        confirmLabel: "Сбросить",
      });
      if (!confirmed) return;

      try {
        const res = await window.pywebview.api.reset_workspace();
        if (res && res.state) {
          ns.loadWorkspaceSnapshot(res.state);
          applyItemsPerRow(ns.state.itemsPerRow);
          renderWorkspace();
          el("configModalBackdrop").classList.remove("is-open");
          showToast("Тирлист сброшен к изначальному виду", "success");
        }
      } catch (err) {
        showToast(`Ошибка сброса: ${err}`, "error");
      }
    });

    // Export PNG — opens preview modal first
    el("exportPngBtn").addEventListener("click", async () => {
      try {
        el("exportRowLenInput").value = String(ns.state.itemsPerRow);
        el("exportModalBackdrop").classList.add("is-open");
        await refreshExportPreview();
      } catch (err) {
        showToast(`Ошибка рендера PNG: ${err}`, "error");
      }
    });

    el("confirmExportPngBtn").addEventListener("click", async () => {
      if (!pendingExportPngDataUrl) return;
      try {
        const res = await window.pywebview.api.export_png_dialog(pendingExportPngDataUrl);
        if (res && !res.cancelled) {
          el("exportModalBackdrop").classList.remove("is-open");
          showToast("Тирлист экспортирован в PNG", "success");
        }
      } catch (err) {
        showToast(`Ошибка экспорта PNG: ${err}`, "error");
      }
    });

    // Updates Modal & Auto-Updater
    el("openUpdatesBtn").addEventListener("click", async () => {
      renderUpdateModal();
      el("updateModalBackdrop").classList.add("is-open");
      if (!latestUpdateInfo) {
        await runUpdateCheck(true);
      }
    });

    el("checkUpdatesBtn").addEventListener("click", () => runUpdateCheck(false));

    el("openReleaseUrlBtn").addEventListener("click", () => {
      const target = (latestUpdateInfo && latestUpdateInfo.htmlUrl) || appMeta.repoUrl;
      window.pywebview.api.open_release_url(target).catch(() => {});
    });

    el("installUpdateBtn").addEventListener("click", async () => {
      if (!latestUpdateInfo || !latestUpdateInfo.asset || !latestUpdateInfo.asset.url) return;
      const btn = el("installUpdateBtn");
      const checkBtn = el("checkUpdatesBtn");
      btn.disabled = true;
      checkBtn.disabled = true;
      btn.textContent = "Загрузка обновления...";
      try {
        await window.pywebview.api.save_session(ns.exportWorkspaceSnapshot());
        const res = await window.pywebview.api.apply_update(latestUpdateInfo.asset.url);
        if (res && res.ok) {
          btn.textContent = "Перезапуск...";
          showToast("Обновление загружено, перезапуск приложения...", "success");
        } else {
          btn.disabled = false;
          checkBtn.disabled = false;
          btn.textContent = "Обновить и перезапустить";
          showToast((res && res.error) || "Не удалось применить обновление", "error");
        }
      } catch (err) {
        btn.disabled = false;
        checkBtn.disabled = false;
        btn.textContent = "Обновить и перезапустить";
        showToast(`Ошибка обновления: ${err}`, "error");
      }
    });
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "";
    return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
  }

  function renderUpdateModal() {
    el("updateCurrentVersionBadge").textContent = `v${appMeta.appVersion}`;
    el("updateBuildModeBadge").textContent = appMeta.isFrozen ? "Собранный билд" : "Из исходников";

    const dot = el("updateAvailableDot");
    const statusTitle = el("updateStatusTitle");
    const statusDetails = el("updateStatusDetails");
    const notesEl = el("updateReleaseNotes");
    const openUrlBtn = el("openReleaseUrlBtn");
    const checkBtn = el("checkUpdatesBtn");
    const installBtn = el("installUpdateBtn");
    const setActionButtons = (showInstall) => {
      installBtn.style.display = showInstall ? "inline-flex" : "none";
      checkBtn.style.display = showInstall ? "none" : "inline-flex";
    };

    if (!latestUpdateInfo) {
      dot.classList.remove("is-visible");
      statusTitle.textContent = "Проверка обновлений";
      statusDetails.textContent = "Нажмите «Проверить», чтобы узнать о новых релизах.";
      notesEl.style.display = "none";
      openUrlBtn.style.display = "none";
      setActionButtons(false);
      return;
    }

    if (!latestUpdateInfo.ok) {
      dot.classList.remove("is-visible");
      statusTitle.textContent = "Не удалось проверить обновления";
      statusDetails.textContent = latestUpdateInfo.error || "Проверьте подключение к интернету.";
      notesEl.style.display = "none";
      openUrlBtn.style.display = "inline-flex";
      setActionButtons(false);
      return;
    }

    if (!latestUpdateInfo.hasRelease) {
      dot.classList.remove("is-visible");
      statusTitle.textContent = "Релизы не найдены";
      statusDetails.textContent = latestUpdateInfo.message || "На GitHub ещё нет опубликованных релизов.";
      notesEl.style.display = "none";
      openUrlBtn.style.display = "inline-flex";
      setActionButtons(false);
      return;
    }

    openUrlBtn.style.display = "inline-flex";
    if (latestUpdateInfo.notes) {
      notesEl.textContent = latestUpdateInfo.notes;
      notesEl.style.display = "block";
    } else {
      notesEl.style.display = "none";
    }

    if (latestUpdateInfo.updateAvailable) {
      dot.classList.add("is-visible");
      statusTitle.textContent = `Доступно обновление: ${latestUpdateInfo.tagName}`;
      if (latestUpdateInfo.asset) {
        const sizeStr = formatBytes(latestUpdateInfo.asset.size);
        const modeHint = appMeta.isFrozen
          ? "Все локальные данные и настройки в data/ будут сохранены."
          : "Автообновление работает в собранном билде; в исходниках используйте git pull.";
        statusDetails.textContent = `Архив: ${latestUpdateInfo.asset.name}${sizeStr ? ` (${sizeStr})` : ""}. ${modeHint}`;
        setActionButtons(Boolean(appMeta.isFrozen));
      } else {
        statusDetails.textContent = "В релизе нет архива для вашей ОС. Вы можете открыть страницу релиза на GitHub.";
        setActionButtons(false);
      }
    } else {
      dot.classList.remove("is-visible");
      statusTitle.textContent = "Установлена актуальная версия";
      statusDetails.textContent = `Последний релиз на GitHub: ${latestUpdateInfo.tagName}`;
      setActionButtons(false);
    }
  }

  async function runUpdateCheck(silent = false) {
    const checkBtn = el("checkUpdatesBtn");
    if (checkBtn) checkBtn.disabled = true;
    try {
      const info = await window.pywebview.api.check_for_updates();
      latestUpdateInfo = info;
      renderUpdateModal();
      if (info && info.ok && info.updateAvailable) {
        showToast(`Доступно обновление ${info.tagName}`, "info");
      } else if (!silent && info && info.ok) {
        showToast(
          info.hasRelease ? "Установлена актуальная версия" : "Опубликованных релизов пока нет",
          "success"
        );
      } else if (!silent && info && !info.ok) {
        showToast(info.error || "Ошибка проверки обновлений", "error");
      }
    } catch (err) {
      if (!silent) {
        showToast(`Ошибка проверки обновлений: ${err}`, "error");
      }
    } finally {
      if (checkBtn) checkBtn.disabled = false;
    }
  }

  async function bootstrap() {
    try {
      const data = await window.pywebview.api.get_initial_data();
      ns.state.itemMasterSize = data.itemMasterSize || 160;
      ns.state.cachedConfigs = data.cachedConfigs || [];
      appMeta = {
        appVersion: data.appVersion || "1.0.0",
        isFrozen: Boolean(data.isFrozen),
        repoUrl: data.repoUrl || appMeta.repoUrl,
      };
      applyTheme((data.settings && data.settings.theme) || "dark");
      ns.loadWorkspaceSnapshot(data.session || {});
      applyItemsPerRow(
        ns.state.itemsPerRow || (data.settings && data.settings.itemsPerRow) || 8
      );
      renderWorkspace();
      setTimeout(() => runUpdateCheck(true), 600);
    } catch (err) {
      showToast(`Ошибка инициализации: ${err}`, "error");
    }
  }

  let initialized = false;
  function startApp() {
    if (initialized) return;
    initialized = true;
    setupEventListeners();
    ns.initDnd({
      onAfterDrop: renderWorkspace,
      onFilesAdded: renderItemsPool,
      onToast: showToast,
    });
    ns.initEditor({
      onItemCreated: renderItemsPool,
      onItemUpdated: renderWorkspace,
      onToast: showToast,
    });
    bootstrap();
  }

  ns.hideItemDescriptionTooltip = hideItemDescriptionTooltip;

  window.addEventListener("pywebviewready", startApp);
  document.addEventListener("DOMContentLoaded", () => {
    if (window.pywebview && window.pywebview.api) {
      startApp();
    }
  });
})(window.TierApp);
