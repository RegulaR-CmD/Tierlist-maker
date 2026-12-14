/**
 * Normal Add Item Editor ("Обычное добавление"):
 * - Item background color or transparent
 * - Interactive draggable & corner-resizable square crop frame synced with X / Y / Size inputs
 * - Draggable text overlay with style (font, size, bold, italic), color, stroke, and opacity
 * - Outputs uniform 160x160 PNG data URL
 */
window.TierApp = window.TierApp || {};

(function (ns) {
  const BG_SWATCHES = [
    "#1e222e",
    "#000000",
    "#ffffff",
    "#ef4444",
    "#f97316",
    "#eab308",
    "#22c55e",
    "#3b82f6",
    "#8b5cf6",
    "#ec4899",
  ];

  const editorState = {
    image: null, // HTMLImageElement
    sourceDataUrl: "",
    imgWidth: 0,
    imgHeight: 0,
    crop: { x: 0, y: 0, size: 160 },
    bgTransparent: false,
    bgColor: "#1e222e",
    text: "",
    fontFamily: "Inter, Segoe UI, Arial, sans-serif",
    fontSize: 24,
    bold: true,
    italic: false,
    textColor: "#ffffff",
    strokeColor: "#000000",
    strokeWidth: 3,
    textOpacity: 100,
    textX: 80,
    textY: 80,
  };

  let stageTransform = {
    canvasW: 480,
    canvasH: 320,
    drawX: 0,
    drawY: 0,
    scale: 1,
  };

  let stageInteraction = null;
  let textDragActive = false;
  let textDragOffset = { x: 0, y: 0 };
  let editingItemId = null;
  let imageLoadToken = 0;
  let currentOnCancel = null;
  let onItemCreated = () => {};
  let onItemUpdated = () => {};
  let onToast = () => {};

  function el(id) {
    return document.getElementById(id);
  }

  function clampCrop(x, y, size) {
    if (!editorState.image) {
      return { x: 0, y: 0, size: 160 };
    }
    const maxW = editorState.imgWidth;
    const maxH = editorState.imgHeight;
    const maxPossible = Math.max(16, Math.min(maxW, maxH));
    const clampedSize = Math.max(16, Math.min(maxPossible, Math.round(size)));
    const clampedX = Math.max(0, Math.min(maxW - clampedSize, Math.round(x)));
    const clampedY = Math.max(0, Math.min(maxH - clampedSize, Math.round(y)));
    return { x: clampedX, y: clampedY, size: clampedSize };
  }

  function resetCropMaxCenter() {
    if (!editorState.image) return;
    const side = Math.max(16, Math.min(editorState.imgWidth, editorState.imgHeight));
    const x = Math.floor((editorState.imgWidth - side) / 2);
    const y = Math.floor((editorState.imgHeight - side) / 2);
    editorState.crop = clampCrop(x, y, side);
    syncCropInputs();
    renderAll();
  }

  function centerCurrentCrop() {
    if (!editorState.image) return;
    const size = editorState.crop.size;
    const x = Math.floor((editorState.imgWidth - size) / 2);
    const y = Math.floor((editorState.imgHeight - size) / 2);
    editorState.crop = clampCrop(x, y, size);
    syncCropInputs();
    renderAll();
  }

  function syncCropInputs() {
    const xIn = el("cropXInput");
    const yIn = el("cropYInput");
    const sIn = el("cropSizeInput");
    const hasImg = Boolean(editorState.image);
    xIn.disabled = !hasImg;
    yIn.disabled = !hasImg;
    sIn.disabled = !hasImg;

    if (hasImg) {
      const maxSide = Math.min(editorState.imgWidth, editorState.imgHeight);
      sIn.max = String(maxSide);
      xIn.max = String(Math.max(0, editorState.imgWidth - editorState.crop.size));
      yIn.max = String(Math.max(0, editorState.imgHeight - editorState.crop.size));
      xIn.value = String(editorState.crop.x);
      yIn.value = String(editorState.crop.y);
      sIn.value = String(editorState.crop.size);
    } else {
      xIn.value = "0";
      yIn.value = "0";
      sIn.value = "160";
    }
  }

  function loadEditorImageFromPayload(imgPayload, options = {}) {
    const token = ++imageLoadToken;
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        if (token !== imageLoadToken) {
          resolve();
          return;
        }
        editorState.image = image;
        editorState.sourceDataUrl = imgPayload.dataUrl || "";
        editorState.imgWidth = imgPayload.width || image.naturalWidth;
        editorState.imgHeight = imgPayload.height || image.naturalHeight;
        el("cropEmptyHint").style.display = "none";
        if (options && options.initialCrop) {
          editorState.crop = clampCrop(
            options.initialCrop.x,
            options.initialCrop.y,
            options.initialCrop.size
          );
          syncCropInputs();
          renderAll();
        } else {
          resetCropMaxCenter();
        }
        resolve();
      };
      image.onerror = () => reject(new Error("Не удалось загрузить изображение"));
      image.src = imgPayload.dataUrl;
    });
  }

  function clearEditorImage() {
    imageLoadToken += 1;
    editorState.image = null;
    editorState.sourceDataUrl = "";
    editorState.imgWidth = 0;
    editorState.imgHeight = 0;
    editorState.crop = { x: 0, y: 0, size: 160 };
    el("cropEmptyHint").style.display = "flex";
    syncCropInputs();
    renderAll();
  }

  function renderCropStage() {
    const canvas = el("cropStageCanvas");
    const wrap = el("cropStageWrap");
    if (!canvas || !wrap) return;

    const wrapRect = wrap.getBoundingClientRect();
    const cw = Math.max(300, Math.floor(wrapRect.width || 480));
    const ch = Math.max(240, Math.floor(wrapRect.height || 330));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, cw, ch);

    if (!editorState.image) {
      return;
    }

    const pad = 16;
    const availW = cw - pad * 2;
    const availH = ch - pad * 2;
    const scale = Math.min(availW / editorState.imgWidth, availH / editorState.imgHeight);
    const drawW = editorState.imgWidth * scale;
    const drawH = editorState.imgHeight * scale;
    const drawX = (cw - drawW) / 2;
    const drawY = (ch - drawH) / 2;

    stageTransform = { canvasW: cw, canvasH: ch, drawX, drawY, scale };

    // Full image
    ctx.drawImage(editorState.image, drawX, drawY, drawW, drawH);

    // Crop rect in canvas coordinates
    const fx = drawX + editorState.crop.x * scale;
    const fy = drawY + editorState.crop.y * scale;
    const fsize = editorState.crop.size * scale;

    // Darken outside crop frame
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.56)";
    ctx.beginPath();
    ctx.rect(drawX, drawY, drawW, drawH);
    ctx.rect(fx + fsize, fy, -fsize, fsize);
    ctx.fill("evenodd");
    ctx.restore();

    // Crop frame border
    ctx.save();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.strokeRect(fx, fy, fsize, fsize);

    // Rule of thirds subtle lines
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(fx + fsize / 3, fy);
    ctx.lineTo(fx + fsize / 3, fy + fsize);
    ctx.moveTo(fx + (2 * fsize) / 3, fy);
    ctx.lineTo(fx + (2 * fsize) / 3, fy + fsize);
    ctx.moveTo(fx, fy + fsize / 3);
    ctx.lineTo(fx + fsize, fy + fsize / 3);
    ctx.moveTo(fx, fy + (2 * fsize) / 3);
    ctx.lineTo(fx + fsize, fy + (2 * fsize) / 3);
    ctx.stroke();

    // Corner handles
    const hs = 10;
    const corners = [
      [fx, fy],
      [fx + fsize, fy],
      [fx, fy + fsize],
      [fx + fsize, fy + fsize],
    ];
    for (const [cx, cy] of corners) {
      ctx.fillStyle = "#6366f1";
      ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
    }
    ctx.restore();
  }

  function renderResultCanvas(targetCanvas) {
    const size = ns.state.itemMasterSize || 160;
    if (targetCanvas.width !== size || targetCanvas.height !== size) {
      targetCanvas.width = size;
      targetCanvas.height = size;
    }
    const ctx = targetCanvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);

    if (!editorState.bgTransparent) {
      ctx.fillStyle = editorState.bgColor;
      ctx.fillRect(0, 0, size, size);
    }

    if (editorState.image) {
      const { x, y, size: cropSize } = editorState.crop;
      ctx.drawImage(editorState.image, x, y, cropSize, cropSize, 0, 0, size, size);
    }

    const textVal = editorState.text;
    if (textVal && textVal.trim().length > 0) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, editorState.textOpacity / 100));
      const weight = editorState.bold ? "bold " : "";
      const style = editorState.italic ? "italic " : "";
      ctx.font = `${style}${weight}${editorState.fontSize}px ${editorState.fontFamily}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;

      const lines = textVal.split(/\r?\n/);
      const lineHeight = editorState.fontSize * 1.15;
      const totalH = (lines.length - 1) * lineHeight;
      const startY = editorState.textY - totalH / 2;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const ly = startY + i * lineHeight;
        if (editorState.strokeWidth > 0) {
          ctx.lineWidth = editorState.strokeWidth * 2;
          ctx.strokeStyle = editorState.strokeColor;
          ctx.strokeText(line, editorState.textX, ly);
        }
        ctx.fillStyle = editorState.textColor;
        ctx.fillText(line, editorState.textX, ly);
      }
      ctx.restore();
    }
  }

  function renderAll() {
    renderCropStage();
    const previewCanvas = el("resultPreviewCanvas");
    if (previewCanvas) {
      renderResultCanvas(previewCanvas);
    }
  }

  function getCanvasPointerCoords(canvas, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function hitTestCropStage(cx, cy) {
    if (!editorState.image) return null;
    const { drawX, drawY, scale } = stageTransform;
    const fx = drawX + editorState.crop.x * scale;
    const fy = drawY + editorState.crop.y * scale;
    const fsize = editorState.crop.size * scale;
    const tol = 12;

    const corners = [
      { mode: "nw", x: fx, y: fy },
      { mode: "ne", x: fx + fsize, y: fy },
      { mode: "sw", x: fx, y: fy + fsize },
      { mode: "se", x: fx + fsize, y: fy + fsize },
    ];
    for (const c of corners) {
      if (Math.abs(cx - c.x) <= tol && Math.abs(cy - c.y) <= tol) {
        return c.mode;
      }
    }
    if (cx >= fx && cx <= fx + fsize && cy >= fy && cy <= fy + fsize) {
      return "move";
    }
    if (
      cx >= drawX &&
      cx <= drawX + editorState.imgWidth * scale &&
      cy >= drawY &&
      cy <= drawY + editorState.imgHeight * scale
    ) {
      return "recenter";
    }
    return null;
  }

  function setupCropStageEvents() {
    const canvas = el("cropStageCanvas");
    if (!canvas) return;

    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !editorState.image) return;
      const pt = getCanvasPointerCoords(canvas, e.clientX, e.clientY);
      const hit = hitTestCropStage(pt.x, pt.y);
      if (!hit) return;

      if (hit === "recenter") {
        const imgX = (pt.x - stageTransform.drawX) / stageTransform.scale;
        const imgY = (pt.y - stageTransform.drawY) / stageTransform.scale;
        const size = editorState.crop.size;
        editorState.crop = clampCrop(imgX - size / 2, imgY - size / 2, size);
        syncCropInputs();
        renderAll();
        return;
      }

      canvas.setPointerCapture(e.pointerId);
      stageInteraction = {
        mode: hit,
        startCanvasPt: pt,
        startCrop: { ...editorState.crop },
      };
    });

    canvas.addEventListener("pointermove", (e) => {
      const pt = getCanvasPointerCoords(canvas, e.clientX, e.clientY);
      if (!stageInteraction) {
        const hit = hitTestCropStage(pt.x, pt.y);
        if (hit === "nw" || hit === "se") canvas.style.cursor = "nwse-resize";
        else if (hit === "ne" || hit === "sw") canvas.style.cursor = "nesw-resize";
        else if (hit === "move") canvas.style.cursor = "move";
        else if (hit === "recenter") canvas.style.cursor = "crosshair";
        else canvas.style.cursor = "default";
        return;
      }

      const dxImg = (pt.x - stageInteraction.startCanvasPt.x) / stageTransform.scale;
      const dyImg = (pt.y - stageInteraction.startCanvasPt.y) / stageTransform.scale;
      const sc = stageInteraction.startCrop;
      const maxW = editorState.imgWidth;
      const maxH = editorState.imgHeight;

      if (stageInteraction.mode === "move") {
        editorState.crop = clampCrop(sc.x + dxImg, sc.y + dyImg, sc.size);
      } else if (stageInteraction.mode === "se") {
        const maxSide = Math.min(maxW - sc.x, maxH - sc.y);
        const delta = Math.abs(dxImg) > Math.abs(dyImg) ? dxImg : dyImg;
        const nextSize = Math.max(16, Math.min(maxSide, Math.round(sc.size + delta)));
        editorState.crop = clampCrop(sc.x, sc.y, nextSize);
      } else if (stageInteraction.mode === "nw") {
        const anchorX = sc.x + sc.size;
        const anchorY = sc.y + sc.size;
        const maxSide = Math.min(anchorX, anchorY);
        const delta = Math.abs(dxImg) > Math.abs(dyImg) ? -dxImg : -dyImg;
        const nextSize = Math.max(16, Math.min(maxSide, Math.round(sc.size + delta)));
        editorState.crop = clampCrop(anchorX - nextSize, anchorY - nextSize, nextSize);
      } else if (stageInteraction.mode === "ne") {
        const anchorX = sc.x;
        const anchorY = sc.y + sc.size;
        const maxSide = Math.min(maxW - anchorX, anchorY);
        const delta = Math.abs(dxImg) > Math.abs(dyImg) ? dxImg : -dyImg;
        const nextSize = Math.max(16, Math.min(maxSide, Math.round(sc.size + delta)));
        editorState.crop = clampCrop(anchorX, anchorY - nextSize, nextSize);
      } else if (stageInteraction.mode === "sw") {
        const anchorX = sc.x + sc.size;
        const anchorY = sc.y;
        const maxSide = Math.min(anchorX, maxH - anchorY);
        const delta = Math.abs(dxImg) > Math.abs(dyImg) ? -dxImg : dyImg;
        const nextSize = Math.max(16, Math.min(maxSide, Math.round(sc.size + delta)));
        editorState.crop = clampCrop(anchorX - nextSize, anchorY, nextSize);
      }

      syncCropInputs();
      renderAll();
    });

    const endInteraction = () => {
      stageInteraction = null;
    };
    canvas.addEventListener("pointerup", endInteraction);
    canvas.addEventListener("pointercancel", endInteraction);
  }

  function setupPreviewTextDrag() {
    const previewCanvas = el("resultPreviewCanvas");
    if (!previewCanvas) return;

    previewCanvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !editorState.text.trim()) return;
      const pt = getCanvasPointerCoords(previewCanvas, e.clientX, e.clientY);
      textDragActive = true;
      textDragOffset = {
        x: editorState.textX - pt.x,
        y: editorState.textY - pt.y,
      };
      previewCanvas.setPointerCapture(e.pointerId);
    });

    previewCanvas.addEventListener("pointermove", (e) => {
      if (!textDragActive) return;
      const pt = getCanvasPointerCoords(previewCanvas, e.clientX, e.clientY);
      const size = ns.state.itemMasterSize || 160;
      editorState.textX = Math.max(0, Math.min(size, Math.round(pt.x + textDragOffset.x)));
      editorState.textY = Math.max(0, Math.min(size, Math.round(pt.y + textDragOffset.y)));
      renderResultCanvas(previewCanvas);
    });

    const endTextDrag = () => {
      textDragActive = false;
    };
    previewCanvas.addEventListener("pointerup", endTextDrag);
    previewCanvas.addEventListener("pointercancel", endTextDrag);
  }

  function setupStageFileDrop() {
    const wrap = el("cropStageWrap");
    if (!wrap) return;

    wrap.addEventListener("dragover", (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
        e.preventDefault();
        wrap.classList.add("is-dragover");
      }
    });

    wrap.addEventListener("dragleave", () => {
      wrap.classList.remove("is-dragover");
    });

    wrap.addEventListener("drop", (e) => {
      wrap.classList.remove("is-dragover");
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      const imgFile = files.find(
        (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name || "")
      );
      if (!imgFile) return;
      e.preventDefault();
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const res = await window.pywebview.api.load_image_bytes_for_editor(reader.result);
          if (res && res.ok && res.image) {
            await loadEditorImageFromPayload(res.image);
          } else {
            onToast(res.error || "Ошибка загрузки изображения", "error");
          }
        } catch (err) {
          onToast(String(err), "error");
        }
      };
      reader.readAsDataURL(imgFile);
    });
  }

  function buildBgSwatches() {
    const container = el("editorBgSwatches");
    if (!container) return;
    container.innerHTML = "";
    for (const color of BG_SWATCHES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "color-swatch";
      btn.style.background = color;
      btn.title = color;
      btn.addEventListener("click", () => {
        editorState.bgColor = color;
        editorState.bgTransparent = false;
        el("editorBgTransparent").checked = false;
        el("editorBgColor").value = color;
        el("editorBgColorWrap").style.opacity = "1";
        renderResultCanvas(el("resultPreviewCanvas"));
      });
      container.appendChild(btn);
    }
  }

  function resetEditorDefaults(bgTransparent = false) {
    imageLoadToken += 1;
    editorState.image = null;
    editorState.sourceDataUrl = "";
    editorState.imgWidth = 0;
    editorState.imgHeight = 0;
    editorState.crop = { x: 0, y: 0, size: 160 };
    editorState.bgTransparent = Boolean(bgTransparent);
    editorState.bgColor = "#1e222e";
    editorState.text = "";
    editorState.fontFamily = "Inter, Segoe UI, Arial, sans-serif";
    editorState.fontSize = 24;
    editorState.bold = true;
    editorState.italic = false;
    editorState.textColor = "#ffffff";
    editorState.strokeColor = "#000000";
    editorState.strokeWidth = 3;
    editorState.textOpacity = 100;
    editorState.textX = 80;
    editorState.textY = 80;
  }

  function applySavedEditorData(ed) {
    resetEditorDefaults(Boolean(ed.bgTransparent));
    editorState.bgColor = ed.bgColor || "#1e222e";
    editorState.text = String(ed.text ?? "");
    editorState.fontFamily = ed.fontFamily || "Inter, Segoe UI, Arial, sans-serif";
    editorState.fontSize = Math.max(8, Math.min(96, Number(ed.fontSize) || 24));
    editorState.bold = ed.bold !== undefined ? Boolean(ed.bold) : true;
    editorState.italic = Boolean(ed.italic);
    editorState.textColor = ed.textColor || "#ffffff";
    editorState.strokeColor = ed.strokeColor || "#000000";
    editorState.strokeWidth = Number.isFinite(Number(ed.strokeWidth)) ? Number(ed.strokeWidth) : 3;
    editorState.textOpacity = Number.isFinite(Number(ed.textOpacity))
      ? Number(ed.textOpacity)
      : 100;
    editorState.textX = Number.isFinite(Number(ed.textX)) ? Number(ed.textX) : 80;
    editorState.textY = Number.isFinite(Number(ed.textY)) ? Number(ed.textY) : 80;
    if (ed.crop && typeof ed.crop === "object") {
      editorState.crop = {
        x: Number(ed.crop.x) || 0,
        y: Number(ed.crop.y) || 0,
        size: Number(ed.crop.size) || 160,
      };
    }
  }

  function syncUiControlsFromEditorState() {
    el("cropEmptyHint").style.display = editorState.image ? "none" : "flex";
    el("editorBgTransparent").checked = editorState.bgTransparent;
    el("editorBgColor").value = editorState.bgColor;
    el("editorBgColorWrap").style.opacity = editorState.bgTransparent ? "0.45" : "1";
    el("editorTextInput").value = editorState.text;
    el("editorFontFamily").value = editorState.fontFamily;
    el("editorFontSize").value = String(editorState.fontSize);
    el("editorBoldBtn").classList.toggle("is-active", editorState.bold);
    el("editorItalicBtn").classList.toggle("is-active", editorState.italic);
    el("editorTextColor").value = editorState.textColor;
    el("editorTextColorHex").value = editorState.textColor;
    el("editorStrokeColor").value = editorState.strokeColor;
    el("editorStrokeColorHex").value = editorState.strokeColor;
    el("editorStrokeWidth").value = String(editorState.strokeWidth);
    el("editorStrokeWidthVal").textContent = String(editorState.strokeWidth);
    el("editorTextOpacity").value = String(editorState.textOpacity);
    el("editorTextOpacityVal").textContent = String(editorState.textOpacity);
    syncCropInputs();
  }

  function snapshotEditorData() {
    return {
      sourceImage:
        editorState.image && editorState.sourceDataUrl
          ? {
              dataUrl: editorState.sourceDataUrl,
              width: editorState.imgWidth,
              height: editorState.imgHeight,
            }
          : null,
      crop: { ...editorState.crop },
      bgTransparent: editorState.bgTransparent,
      bgColor: editorState.bgColor,
      text: editorState.text,
      fontFamily: editorState.fontFamily,
      fontSize: editorState.fontSize,
      bold: editorState.bold,
      italic: editorState.italic,
      textColor: editorState.textColor,
      strokeColor: editorState.strokeColor,
      strokeWidth: editorState.strokeWidth,
      textOpacity: editorState.textOpacity,
      textX: editorState.textX,
      textY: editorState.textY,
    };
  }

  function closeItemEditor(triggerCancel = false) {
    imageLoadToken += 1;
    el("itemEditorBackdrop").classList.remove("is-open");
    editingItemId = null;
    const onCancel = currentOnCancel;
    currentOnCancel = null;
    if (triggerCancel && onCancel) {
      onCancel();
    }
  }

  function openItemEditor(initialImagePayload = null, editorOptions = {}) {
    currentOnCancel =
      editorOptions && typeof editorOptions.onCancel === "function"
        ? editorOptions.onCancel
        : null;
    const itemToEdit =
      editorOptions && editorOptions.item && editorOptions.item.id
        ? editorOptions.item
        : null;

    let imageToLoad = initialImagePayload;
    let loadOptions = {};

    if (itemToEdit) {
      editingItemId = itemToEdit.id;
      el("itemEditorTitle").textContent = "Редактирование элемента";
      el("editorAddItemBtn").textContent = "Сохранить изменения";
      if (itemToEdit.editorData) {
        applySavedEditorData(itemToEdit.editorData);
        if (itemToEdit.editorData.sourceImage && itemToEdit.editorData.sourceImage.dataUrl) {
          imageToLoad = itemToEdit.editorData.sourceImage;
          loadOptions = { initialCrop: itemToEdit.editorData.crop };
        }
      } else {
        // Legacy or quick-added items have no separate source/settings: open their image with transparent bg default.
        resetEditorDefaults(true);
        imageToLoad = { dataUrl: itemToEdit.dataUrl };
      }
    } else {
      editingItemId = null;
      el("itemEditorTitle").textContent = "Обычное добавление элемента";
      el("editorAddItemBtn").textContent = "Добавить в панель";
      resetEditorDefaults(false);
    }

    syncUiControlsFromEditorState();
    el("itemEditorBackdrop").classList.add("is-open");
    if (imageToLoad) {
      loadEditorImageFromPayload(imageToLoad, loadOptions)
        .then(() => requestAnimationFrame(() => renderAll()))
        .catch((err) => {
          onToast(`Ошибка загрузки изображения: ${err}`, "error");
        });
    } else {
      renderAll();
      requestAnimationFrame(() => renderAll());
    }
  }

  function initEditor(options) {
    onItemCreated = options.onItemCreated || onItemCreated;
    onItemUpdated = options.onItemUpdated || onItemUpdated;
    onToast = options.onToast || onToast;

    buildBgSwatches();
    setupCropStageEvents();
    setupPreviewTextDrag();
    setupStageFileDrop();

    el("editorPickImgBtn").addEventListener("click", async () => {
      try {
        const res = await window.pywebview.api.pick_image_for_editor();
        if (res && !res.cancelled && res.image) {
          await loadEditorImageFromPayload(res.image);
        }
      } catch (err) {
        onToast(`Ошибка выбора файла: ${err}`, "error");
      }
    });

    el("editorClearImgBtn").addEventListener("click", clearEditorImage);
    el("editorCenterCropBtn").addEventListener("click", centerCurrentCrop);
    el("editorMaxCropBtn").addEventListener("click", resetCropMaxCenter);

    el("editorBgTransparent").addEventListener("change", (e) => {
      editorState.bgTransparent = e.target.checked;
      el("editorBgColorWrap").style.opacity = editorState.bgTransparent ? "0.45" : "1";
      renderResultCanvas(el("resultPreviewCanvas"));
    });

    el("editorBgColor").addEventListener("input", (e) => {
      editorState.bgColor = e.target.value;
      editorState.bgTransparent = false;
      el("editorBgTransparent").checked = false;
      el("editorBgColorWrap").style.opacity = "1";
      renderResultCanvas(el("resultPreviewCanvas"));
    });

    // Right-hand crop coordinate inputs
    const onCropInputChange = () => {
      if (!editorState.image) return;
      const x = Number(el("cropXInput").value);
      const y = Number(el("cropYInput").value);
      const s = Number(el("cropSizeInput").value);
      editorState.crop = clampCrop(
        Number.isFinite(x) ? x : editorState.crop.x,
        Number.isFinite(y) ? y : editorState.crop.y,
        Number.isFinite(s) ? s : editorState.crop.size
      );
      syncCropInputs();
      renderAll();
    };
    el("cropXInput").addEventListener("input", onCropInputChange);
    el("cropYInput").addEventListener("input", onCropInputChange);
    el("cropSizeInput").addEventListener("input", onCropInputChange);

    // Text overlay controls
    el("editorTextInput").addEventListener("input", (e) => {
      editorState.text = e.target.value;
      renderResultCanvas(el("resultPreviewCanvas"));
    });
    el("editorFontFamily").addEventListener("change", (e) => {
      editorState.fontFamily = e.target.value;
      renderResultCanvas(el("resultPreviewCanvas"));
    });
    el("editorFontSize").addEventListener("input", (e) => {
      const val = Math.max(8, Math.min(96, Number(e.target.value) || 24));
      editorState.fontSize = val;
      renderResultCanvas(el("resultPreviewCanvas"));
    });
    el("editorBoldBtn").addEventListener("click", () => {
      editorState.bold = !editorState.bold;
      el("editorBoldBtn").classList.toggle("is-active", editorState.bold);
      renderResultCanvas(el("resultPreviewCanvas"));
    });
    el("editorItalicBtn").addEventListener("click", () => {
      editorState.italic = !editorState.italic;
      el("editorItalicBtn").classList.toggle("is-active", editorState.italic);
      renderResultCanvas(el("resultPreviewCanvas"));
    });

    el("editorTextColor").addEventListener("input", (e) => {
      editorState.textColor = e.target.value;
      el("editorTextColorHex").value = e.target.value;
      renderResultCanvas(el("resultPreviewCanvas"));
    });
    el("editorTextColorHex").addEventListener("change", (e) => {
      const val = e.target.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(val)) {
        editorState.textColor = val;
        el("editorTextColor").value = val;
        renderResultCanvas(el("resultPreviewCanvas"));
      }
    });

    el("editorStrokeColor").addEventListener("input", (e) => {
      editorState.strokeColor = e.target.value;
      el("editorStrokeColorHex").value = e.target.value;
      renderResultCanvas(el("resultPreviewCanvas"));
    });
    el("editorStrokeColorHex").addEventListener("change", (e) => {
      const val = e.target.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(val)) {
        editorState.strokeColor = val;
        el("editorStrokeColor").value = val;
        renderResultCanvas(el("resultPreviewCanvas"));
      }
    });

    el("editorStrokeWidth").addEventListener("input", (e) => {
      editorState.strokeWidth = Number(e.target.value) || 0;
      el("editorStrokeWidthVal").textContent = String(editorState.strokeWidth);
      renderResultCanvas(el("resultPreviewCanvas"));
    });

    el("editorTextOpacity").addEventListener("input", (e) => {
      editorState.textOpacity = Number(e.target.value);
      el("editorTextOpacityVal").textContent = String(editorState.textOpacity);
      renderResultCanvas(el("resultPreviewCanvas"));
    });

    for (const btn of document.querySelectorAll("[data-text-pos]")) {
      btn.addEventListener("click", () => {
        const pos = btn.getAttribute("data-text-pos");
        const size = ns.state.itemMasterSize || 160;
        editorState.textX = size / 2;
        if (pos === "top") editorState.textY = Math.round(size * 0.18);
        else if (pos === "bottom") editorState.textY = Math.round(size * 0.82);
        else editorState.textY = Math.round(size * 0.5);
        renderResultCanvas(el("resultPreviewCanvas"));
      });
    }

    el("editorCancelBtn").addEventListener("click", () => {
      closeItemEditor(true);
    });

    el("editorAddItemBtn").addEventListener("click", () => {
      if (!editorState.image && !editorState.text.trim() && editorState.bgTransparent) {
        onToast("Выберите изображение, цвет фона или добавьте текст", "error");
        return;
      }
      const offscreen = document.createElement("canvas");
      renderResultCanvas(offscreen);
      const dataUrl = offscreen.toDataURL("image/png");
      const editorData = snapshotEditorData();

      if (editingItemId) {
        ns.updateItem(editingItemId, { dataUrl, editorData });
        closeItemEditor(false);
        onItemUpdated();
        onToast("Элемент обновлён", "success");
      } else {
        const item = {
          id: ns.uid("item"),
          dataUrl,
          editorData,
        };
        ns.addItemsToPool([item]);
        closeItemEditor(false);
        onItemCreated();
        onToast("Элемент добавлен на панель", "success");
      }
    });

    window.addEventListener("resize", () => {
      if (el("itemEditorBackdrop").classList.contains("is-open")) {
        renderCropStage();
      }
    });
  }

  ns.initEditor = initEditor;
  ns.openItemEditor = openItemEditor;
  ns.closeItemEditor = closeItemEditor;
})(window.TierApp);
