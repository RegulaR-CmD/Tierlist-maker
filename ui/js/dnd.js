/**
 * Pointer-based drag & drop for tier items (with 30% opacity ghost preview in target slot)
 * plus OS file drag & drop onto the Items Panel for quick center-square add.
 */
window.TierApp = window.TierApp || {};

(function (ns) {
  let dragSession = null;
  let onAfterDrop = () => {};
  let onFilesAdded = () => {};
  let onToast = () => {};

  function getZoneElements() {
    return Array.from(document.querySelectorAll("[data-drop-zone]"));
  }

  function findDropZoneAt(clientX, clientY) {
    const zones = getZoneElements();
    for (const zone of zones) {
      const targetRectEl =
        zone.id === "itemsPoolGrid" ? zone.parentElement || zone : zone;
      const rect = targetRectEl.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return zone;
      }
    }
    return null;
  }

  function computeInsertIndex(zone, clientX, clientY) {
    const items = Array.from(zone.querySelectorAll(".tier-item:not(.is-hidden-source)"));
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect();
      if (clientY < r.top) {
        return i;
      }
      if (clientY <= r.bottom && clientX < r.left + r.width / 2) {
        return i;
      }
    }
    return items.length;
  }

  function placeGhostInZone(ghostEl, zone, index) {
    const emptyEl = zone.querySelector(".items-pool-empty");
    if (emptyEl) {
      emptyEl.style.display = "none";
    }
    const items = Array.from(zone.querySelectorAll(".tier-item:not(.is-hidden-source)"));
    if (index >= items.length) {
      zone.appendChild(ghostEl);
    } else {
      zone.insertBefore(ghostEl, items[index]);
    }
  }

  function updateEmptyPlaceholderVisibility() {
    const poolGrid = document.getElementById("itemsPoolGrid");
    if (!poolGrid) return;
    const emptyEl = poolGrid.querySelector(".items-pool-empty");
    if (!emptyEl) return;
    const hasVisibleItem =
      poolGrid.querySelector(".tier-item:not(.is-hidden-source)") !== null ||
      poolGrid.querySelector(".drop-ghost") !== null;
    emptyEl.style.display = hasVisibleItem ? "none" : "flex";
  }

  function clearZoneHighlights() {
    for (const zone of getZoneElements()) {
      zone.classList.remove("is-drag-target");
    }
  }

  function beginVisualDrag(session, clientX, clientY) {
    const itemData = ns.state.items[session.itemId];
    if (!itemData) return false;

    session.active = true;
    document.body.style.cursor = "grabbing";
    if (typeof ns.hideItemDescriptionTooltip === "function") {
      ns.hideItemDescriptionTooltip();
    }

    // Floating element following the cursor
    const floating = document.createElement("div");
    floating.className = "drag-floating-item";
    const floatImg = document.createElement("img");
    floatImg.src = itemData.dataUrl;
    floatImg.alt = "";
    floating.appendChild(floatImg);
    floating.style.left = `${clientX - session.offsetX}px`;
    floating.style.top = `${clientY - session.offsetY}px`;
    document.body.appendChild(floating);
    session.floatingEl = floating;

    // 30% opacity ghost copy placed in target slot
    const ghost = document.createElement("div");
    ghost.className = "drop-ghost";
    const ghostImg = document.createElement("img");
    ghostImg.src = itemData.dataUrl;
    ghostImg.alt = "";
    ghost.appendChild(ghostImg);
    session.ghostEl = ghost;

    // Hide original item and insert ghost at its initial location
    const originZone = session.sourceEl.closest("[data-drop-zone]");
    const originLoc = ns.findItemLocation(session.itemId);
    session.sourceEl.classList.add("is-hidden-source");
    if (originZone && originLoc) {
      session.targetContainerId = originLoc.containerId;
      session.targetIndex = originLoc.index;
      placeGhostInZone(ghost, originZone, originLoc.index);
      originZone.classList.add("is-drag-target");
    }
    updateEmptyPlaceholderVisibility();
    return true;
  }

  function onPointerMove(e) {
    if (!dragSession) return;

    if (!dragSession.active) {
      const dist = Math.hypot(e.clientX - dragSession.startX, e.clientY - dragSession.startY);
      if (dist < 4) return;
      if (!beginVisualDrag(dragSession, e.clientX, e.clientY)) {
        cleanupDrag();
        return;
      }
    }

    dragSession.floatingEl.style.left = `${e.clientX - dragSession.offsetX}px`;
    dragSession.floatingEl.style.top = `${e.clientY - dragSession.offsetY}px`;

    // Auto-scroll workspace when dragging near top/bottom edges
    const workspace = document.querySelector(".workspace");
    if (workspace) {
      const wr = workspace.getBoundingClientRect();
      if (e.clientY < wr.top + 48) {
        workspace.scrollTop -= 12;
      } else if (e.clientY > wr.bottom - 48) {
        workspace.scrollTop += 12;
      }
    }

    // If pointer is inside the current ghost slot, keep placement stable to prevent jitter
    const ghostRect = dragSession.ghostEl.getBoundingClientRect();
    if (
      e.clientX >= ghostRect.left &&
      e.clientX <= ghostRect.right &&
      e.clientY >= ghostRect.top &&
      e.clientY <= ghostRect.bottom
    ) {
      return;
    }

    const zone = findDropZoneAt(e.clientX, e.clientY);
    if (!zone) return;

    const containerId = zone.getAttribute("data-drop-zone");
    const targetIdx = computeInsertIndex(zone, e.clientX, e.clientY);

    if (
      containerId !== dragSession.targetContainerId ||
      targetIdx !== dragSession.targetIndex
    ) {
      dragSession.targetContainerId = containerId;
      dragSession.targetIndex = targetIdx;
      clearZoneHighlights();
      zone.classList.add("is-drag-target");
      placeGhostInZone(dragSession.ghostEl, zone, targetIdx);
      updateEmptyPlaceholderVisibility();
    }
  }

  function cleanupDrag() {
    if (!dragSession) return;
    document.body.style.cursor = "";
    clearZoneHighlights();
    if (dragSession.floatingEl && dragSession.floatingEl.parentNode) {
      dragSession.floatingEl.parentNode.removeChild(dragSession.floatingEl);
    }
    if (dragSession.ghostEl && dragSession.ghostEl.parentNode) {
      dragSession.ghostEl.parentNode.removeChild(dragSession.ghostEl);
    }
    if (dragSession.sourceEl) {
      dragSession.sourceEl.classList.remove("is-hidden-source");
    }
    dragSession = null;
    updateEmptyPlaceholderVisibility();
  }

  function onPointerUp() {
    if (!dragSession) return;
    const wasActive = dragSession.active;
    const itemId = dragSession.itemId;
    const targetContainerId = dragSession.targetContainerId;
    const targetIndex = dragSession.targetIndex;

    cleanupDrag();

    if (wasActive && targetContainerId !== null && targetIndex !== null) {
      ns.moveItem(itemId, targetContainerId, targetIndex);
      onAfterDrop();
    }
  }

  function onKeyDown(e) {
    if (e.key === "Escape" && dragSession) {
      cleanupDrag();
      onAfterDrop();
    }
  }

  function attachItemPointerDrag(itemEl, itemId) {
    itemEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const rect = itemEl.getBoundingClientRect();
      dragSession = {
        itemId,
        sourceEl: itemEl,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        active: false,
        floatingEl: null,
        ghostEl: null,
        targetContainerId: null,
        targetIndex: null,
      };
    });
  }

  function isImageFile(file) {
    if (file.type && file.type.startsWith("image/")) return true;
    return /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name || "");
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
      reader.readAsDataURL(file);
    });
  }

  function setupPanelFileDrop(panelEl) {
    let dragDepth = 0;

    function hasFiles(e) {
      return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
    }

    panelEl.addEventListener("dragenter", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth += 1;
      panelEl.classList.add("is-file-dragover");
    });

    panelEl.addEventListener("dragover", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    });

    panelEl.addEventListener("dragleave", (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        panelEl.classList.remove("is-file-dragover");
      }
    });

    panelEl.addEventListener("drop", async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      panelEl.classList.remove("is-file-dragover");

      const files = Array.from(e.dataTransfer.files || []).filter(isImageFile);
      if (files.length === 0) {
        onToast("Перетащите файлы изображений (PNG, JPG, WebP, BMP, GIF)", "error");
        return;
      }

      const added = [];
      let failed = 0;
      for (const file of files) {
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const res = await window.pywebview.api.quick_add_from_bytes(file.name, dataUrl);
          if (res && res.ok && res.item) {
            added.push(res.item);
          } else {
            failed += 1;
          }
        } catch (_err) {
          failed += 1;
        }
      }

      if (added.length > 0) {
        ns.addItemsToPool(added);
        onFilesAdded();
        onToast(`Добавлено элементов: ${added.length}`, "success");
      }
      if (failed > 0) {
        onToast(`Не удалось обработать файлов: ${failed}`, "error");
      }
    });
  }

  function initDnd(options) {
    onAfterDrop = options.onAfterDrop || onAfterDrop;
    onFilesAdded = options.onFilesAdded || onFilesAdded;
    onToast = options.onToast || onToast;

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);

    const itemsPanel = document.getElementById("itemsPanel");
    if (itemsPanel) {
      setupPanelFileDrop(itemsPanel);
    }
  }

  ns.initDnd = initDnd;
  ns.attachItemPointerDrag = attachItemPointerDrag;
})(window.TierApp);
