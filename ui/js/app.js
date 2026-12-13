/**
 * Main UI controller: rendering, context menus, tier modal, config/cache modal, theme & row length.
 */
window.TierApp = window.TierApp || {};

(function (ns) {
  let activeTierCtxId = null;
  let activeItemCtxId = null;
  let tierModalState = {
    mode: "edit", // "edit" | "create"
    tierId: null,
    insertIndex: null,
  };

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

  function applyTheme(theme) {
    const clean = theme === "light" ? "light" : "dark";
    ns.state.theme = clean;
    document.documentElement.setAttribute("data-theme", clean);
    el("themeToggleIcon").textContent = clean === "dark" ? "🌙" : "☀️";
    el("themeToggleLabel").textContent = clean === "dark" ? "Тёмная" : "Светлая";
  }

  function applyItemsPerRow(count) {
    const clamped = Math.max(2, Math.min(24, Number(count) || 8));
    ns.state.itemsPerRow = clamped;
    document.documentElement.style.setProperty("--items-per-row", String(clamped));
    el("rowLenInput").value = String(clamped);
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

    div.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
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
      labelBox.title = "Нажмите для контекстного меню тира";
      labelBox.style.backgroundColor = tier.color;
      labelBox.style.color = ns.getContrastTextColor(tier.color);
      labelBox.textContent = tier.name;

      const openMenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const x = e.clientX || labelBox.getBoundingClientRect().left + 20;
        const y = e.clientY || labelBox.getBoundingClientRect().top + 20;
        openTierContextMenu(tier.id, x, y);
      };
      labelBox.addEventListener("click", openMenu);
      labelBox.addEventListener("contextmenu", openMenu);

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
    const menu = el("itemContextMenu");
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
        setTierModalColor(color);
      });
      container.appendChild(btn);
    }
  }

  function setTierModalColor(color) {
    el("tierColorInput").value = color;
    el("tierColorHexInput").value = color;
    const preview = el("tierColorPreview");
    preview.style.backgroundColor = color;
    preview.style.color = ns.getContrastTextColor(color);
  }

  function openTierModal({ mode, tierId = null, insertIndex = null }) {
    tierModalState = { mode, tierId, insertIndex };
    const titleEl = el("tierModalTitle");
    const nameInput = el("tierNameInput");
    const preview = el("tierColorPreview");

    if (mode === "edit" && tierId) {
      const tier = ns.state.tiers.find((t) => t.id === tierId);
      if (!tier) return;
      titleEl.textContent = "Редактировать тир";
      nameInput.value = tier.name;
      preview.textContent = tier.name || "Tier";
      setTierModalColor(tier.color);
    } else {
      titleEl.textContent = "Новый тир";
      const nextNames = ["S", "A", "B", "C", "D", "E", "F"];
      const suggestedName = nextNames[ns.state.tiers.length] || `Тир ${ns.state.tiers.length + 1}`;
      const suggestedColor =
        ns.TIER_PRESET_COLORS[ns.state.tiers.length % ns.TIER_PRESET_COLORS.length];
      nameInput.value = suggestedName;
      preview.textContent = suggestedName;
      setTierModalColor(suggestedColor);
    }

    el("tierModalBackdrop").classList.add("is-open");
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
      empty.textContent = "Кэш конфигураций пока пуст. Сохраните текущую конфигурацию или импортируйте из файла.";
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
      delBtn.className = "btn btn-sm btn-danger";
      delBtn.textContent = "Удалить";
      delBtn.addEventListener("click", async () => {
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
    // Close context menus on outside click / scroll / Escape
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".context-menu")) {
        closeAllContextMenus();
      }
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeAllContextMenus();
        for (const backdrop of document.querySelectorAll(".modal-backdrop.is-open")) {
          backdrop.classList.remove("is-open");
        }
      }
    });

    // Modal close buttons & backdrop click
    for (const btn of document.querySelectorAll("[data-close-modal]")) {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-close-modal");
        el(id).classList.remove("is-open");
      });
    }
    for (const backdrop of document.querySelectorAll(".modal-backdrop")) {
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) {
          backdrop.classList.remove("is-open");
        }
      });
    }

    // Theme toggle
    el("themeToggleBtn").addEventListener("click", () => {
      const next = ns.state.theme === "dark" ? "light" : "dark";
      applyTheme(next);
      ns.saveSettings();
    });

    // Row length controls
    const updateRowLen = (val) => {
      applyItemsPerRow(val);
      ns.saveSettings();
      ns.scheduleSessionSave();
    };
    el("rowLenDecBtn").addEventListener("click", () => updateRowLen(ns.state.itemsPerRow - 1));
    el("rowLenIncBtn").addEventListener("click", () => updateRowLen(ns.state.itemsPerRow + 1));
    el("rowLenInput").addEventListener("change", (e) => updateRowLen(e.target.value));

    // Add tier button
    el("addTierBtn").addEventListener("click", () => {
      openTierModal({ mode: "create", insertIndex: ns.state.tiers.length });
    });

    // Tier context menu actions
    el("tierContextMenu").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn || btn.disabled || !activeTierCtxId) return;
      const action = btn.getAttribute("data-action");
      const tierId = activeTierCtxId;
      const idx = ns.state.tiers.findIndex((t) => t.id === tierId);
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
        ns.deleteTier(tierId);
        renderWorkspace();
      }
    });

    // Item context menu actions
    el("itemContextMenu").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn || btn.disabled || !activeItemCtxId) return;
      const action = btn.getAttribute("data-action");
      const itemId = activeItemCtxId;
      closeAllContextMenus();

      if (action === "return-to-pool") {
        if (ns.returnItemToPool(itemId)) renderWorkspace();
      } else if (action === "duplicate") {
        if (ns.duplicateItem(itemId)) renderWorkspace();
      } else if (action === "delete-item") {
        ns.deleteItem(itemId);
        renderWorkspace();
      }
    });

    // Tier modal controls
    buildTierColorSwatches();
    el("tierNameInput").addEventListener("input", (e) => {
      el("tierColorPreview").textContent = e.target.value || "Tier";
    });
    el("tierColorInput").addEventListener("input", (e) => setTierModalColor(e.target.value));
    el("tierColorHexInput").addEventListener("change", (e) => {
      const val = e.target.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(val)) {
        setTierModalColor(val);
      }
    });
    el("saveTierModalBtn").addEventListener("click", () => {
      const name = el("tierNameInput").value;
      const color = el("tierColorInput").value;
      if (tierModalState.mode === "edit" && tierModalState.tierId) {
        ns.updateTier(tierModalState.tierId, name, color);
      } else {
        ns.addTier(name, color, tierModalState.insertIndex);
      }
      el("tierModalBackdrop").classList.remove("is-open");
      renderTierBoard();
    });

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

    // Export PNG
    el("exportPngBtn").addEventListener("click", async () => {
      try {
        const pngDataUrl = await ns.renderTierListToPngDataUrl();
        const res = await window.pywebview.api.export_png_dialog(pngDataUrl);
        if (res && !res.cancelled) {
          showToast("Тирлист экспортирован в PNG", "success");
        }
      } catch (err) {
        showToast(`Ошибка экспорта PNG: ${err}`, "error");
      }
    });
  }

  async function bootstrap() {
    try {
      const data = await window.pywebview.api.get_initial_data();
      ns.state.itemMasterSize = data.itemMasterSize || 160;
      ns.state.cachedConfigs = data.cachedConfigs || [];
      applyTheme((data.settings && data.settings.theme) || "dark");
      ns.loadWorkspaceSnapshot(data.session || {});
      applyItemsPerRow(
        ns.state.itemsPerRow || (data.settings && data.settings.itemsPerRow) || 8
      );
      renderWorkspace();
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
      onToast: showToast,
    });
    bootstrap();
  }

  window.addEventListener("pywebviewready", startApp);
  document.addEventListener("DOMContentLoaded", () => {
    if (window.pywebview && window.pywebview.api) {
      startApp();
    }
  });
})(window.TierApp);
