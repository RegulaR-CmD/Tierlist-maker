/**
 * Renders the finished tier list (excluding the unplaced items panel) to a crisp PNG data URL.
 * Strictly sharp corners (0px radius).
 */
window.TierApp = window.TierApp || {};

(function (ns) {
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Не удалось загрузить изображение элемента"));
      img.src = src;
    });
  }

  function wrapTierText(ctx, text, maxWidth) {
    const paragraphs = String(text || "").split(/\r?\n/);
    const lines = [];
    for (const para of paragraphs) {
      if (!para) {
        lines.push("");
        continue;
      }
      const words = para.split(/\s+/);
      let current = "";
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width <= maxWidth) {
          current = test;
        } else {
          if (current) lines.push(current);
          // Break single very long word if needed
          if (ctx.measureText(word).width > maxWidth) {
            let chunk = "";
            for (const ch of word) {
              if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
                lines.push(chunk);
                chunk = ch;
              } else {
                chunk += ch;
              }
            }
            current = chunk;
          } else {
            current = word;
          }
        }
      }
      if (current) lines.push(current);
    }
    return lines.length > 0 ? lines : [""];
  }

  async function renderTierListToPngDataUrl() {
    const tiers = ns.state.tiers;
    if (!tiers || tiers.length === 0) {
      throw new Error("Нет тиров для экспорта");
    }

    const styles = getComputedStyle(document.documentElement);
    const boardBg = styles.getPropertyValue("--tier-board-bg").trim() || "#101219";
    const rowBg = styles.getPropertyValue("--tier-row-bg").trim() || "#181b25";
    const borderColor = styles.getPropertyValue("--tier-border").trim() || "#2a2f3e";
    const fontFamily = styles.getPropertyValue("--font-sans").trim() || "sans-serif";

    const itemSize = ns.state.itemMasterSize || 160;
    const labelWidth = 220;
    const border = 3;
    const itemsPerRow = Math.max(2, ns.state.itemsPerRow || 8);

    const rowHeights = tiers.map((tier) => {
      const subRows = Math.max(1, Math.ceil(tier.itemIds.length / itemsPerRow));
      return subRows * itemSize;
    });

    const totalWidth = border * 3 + labelWidth + itemsPerRow * itemSize;
    const totalHeight =
      border * (tiers.length + 1) + rowHeights.reduce((acc, h) => acc + h, 0);

    // Preload all placed images
    const placedIds = new Set();
    for (const tier of tiers) {
      for (const id of tier.itemIds) {
        if (ns.state.items[id]) placedIds.add(id);
      }
    }
    const imageMap = {};
    await Promise.all(
      Array.from(placedIds).map(async (id) => {
        imageMap[id] = await loadImage(ns.state.items[id].dataUrl);
      })
    );

    const canvas = document.createElement("canvas");
    canvas.width = totalWidth;
    canvas.height = totalHeight;
    const ctx = canvas.getContext("2d");

    // Outer board border/background
    ctx.fillStyle = borderColor;
    ctx.fillRect(0, 0, totalWidth, totalHeight);

    let y = border;
    for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
      const tier = tiers[tIdx];
      const rowH = rowHeights[tIdx];
      const labelX = border;
      const zoneX = border * 2 + labelWidth;
      const zoneW = itemsPerRow * itemSize;

      // Label background
      ctx.fillStyle = tier.color || "#FF7F7F";
      ctx.fillRect(labelX, y, labelWidth, rowH);

      // Label text
      ctx.save();
      ctx.fillStyle = ns.getContrastTextColor(tier.color);
      ctx.font = `700 32px ${fontFamily}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lines = wrapTierText(ctx, tier.name, labelWidth - 28);
      const lineHeight = 38;
      const textBlockH = (lines.length - 1) * lineHeight;
      const startY = y + rowH / 2 - textBlockH / 2;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], labelX + labelWidth / 2, startY + i * lineHeight);
      }
      ctx.restore();

      // Items zone background
      ctx.fillStyle = rowBg || boardBg;
      ctx.fillRect(zoneX, y, zoneW, rowH);

      // Placed items (sharp 160x160 squares)
      for (let i = 0; i < tier.itemIds.length; i++) {
        const itemId = tier.itemIds[i];
        const img = imageMap[itemId];
        if (!img) continue;
        const col = i % itemsPerRow;
        const row = Math.floor(i / itemsPerRow);
        const ix = zoneX + col * itemSize;
        const iy = y + row * itemSize;
        ctx.drawImage(img, ix, iy, itemSize, itemSize);
      }

      y += rowH + border;
    }

    return canvas.toDataURL("image/png");
  }

  ns.renderTierListToPngDataUrl = renderTierListToPngDataUrl;
})(window.TierApp);
