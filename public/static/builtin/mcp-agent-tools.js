/**
 * 绘制双色高对比度网格线（适配亮色与暗色背景）
 * @param {CanvasRenderingContext2D} g
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {boolean} isMajor
 */
function drawContrastLine(g, x1, y1, x2, y2, isMajor) {
    g.save();
    if (!isMajor) g.setLineDash([4, 4]);

    // 3px 深色描边 + 1px 亮芯，配合 .5 坐标对齐可形成对称 1px 描边
    g.strokeStyle = isMajor ? 'rgba(0, 0, 0, 0.35)' : 'rgba(0, 0, 0, 0.20)';
    g.lineWidth = isMajor ? 3 : 2;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();

    g.strokeStyle = isMajor ? 'rgba(56, 189, 248, 0.60)' : 'rgba(255, 255, 255, 0.32)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
    g.restore();
}

/**
 * 绘制半透明黑底白字坐标标签
 * @param {CanvasRenderingContext2D} g
 * @param {number} boxX
 * @param {number} boxY
 * @param {string} label
 * @param {number} [boxH]
 */
function drawInnerBadge(g, boxX, boxY, label, boxH = 16) {
    const tw = g.measureText(label).width;
    const padX = 4;
    const boxW = Math.ceil(tw) + padX * 2;

    g.fillStyle = 'rgba(15, 23, 42, 0.68)';
    g.fillRect(boxX, boxY, boxW, boxH);
    g.fillStyle = '#f8fafc';
    g.fillText(label, boxX + padX, boxY + boxH / 2 + 0.5);
}

/**
 * 将远程画布缩放并编码为 JPEG Data URL（坐标系严格对应整图 0-1000）
 * @param {HTMLCanvasElement | null} canvas
 * @param {number} [maxDim]
 * @param {boolean} [grid]
 * @returns {string | null}
 */
export function captureCanvasSnapshot(canvas, maxDim = 1280, grid = false) {
    if (!canvas || !canvas.width || !canvas.height) return null;

    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const drawW = Math.max(1, Math.round(canvas.width * scale));
    const drawH = Math.max(1, Math.round(canvas.height * scale));

    const offscreen = document.createElement('canvas');
    offscreen.width = drawW;
    offscreen.height = drawH;
    const g = offscreen.getContext('2d');
    if (!g) return null;

    g.drawImage(canvas, 0, 0, drawW, drawH);

    if (grid) {
        // 1. 内部网格线（每 50 单位次虚线，每 100 单位主实线）
        for (let v = 50; v < 1000; v += 50) {
            const isMajor = v % 100 === 0;
            const px = Math.round((v / 1000) * drawW) + 0.5;
            const py = Math.round((v / 1000) * drawH) + 0.5;
            drawContrastLine(g, px, 0, px, drawH, isMajor);
            drawContrastLine(g, 0, py, drawW, py, isMajor);
        }

        // 2. 顶部内侧 X 轴刻度标签（100..900）
        const edgeBoxH = 16;
        g.font = 'bold 12px monospace';
        g.textAlign = 'left';
        g.textBaseline = 'middle';

        for (let x = 100; x <= 900; x += 100) {
            const px = (x / 1000) * drawW;
            const label = String(x);
            const boxW = Math.ceil(g.measureText(label).width) + 8;
            const boxX = Math.round(Math.max(2, Math.min(drawW - boxW - 2, px - boxW / 2)));
            drawInnerBadge(g, boxX, 2, label, edgeBoxH);
        }

        // 3. 左侧内侧 Y 轴刻度标签（100..900）
        for (let y = 100; y <= 900; y += 100) {
            const py = (y / 1000) * drawH;
            const label = String(y);
            const boxY = Math.round(Math.max(2, Math.min(drawH - edgeBoxH - 2, py - edgeBoxH / 2)));
            drawInnerBadge(g, 2, boxY, label, edgeBoxH);
        }

        // 4. 中部主交叉点（200/400/600/800）坐标提示，方便屏幕中央直接读数
        const innerBoxH = 15;
        g.font = 'bold 11px monospace';
        for (let y = 200; y <= 800; y += 200) {
            for (let x = 200; x <= 800; x += 200) {
                const label = `${x},${y}`;
                const boxW = Math.ceil(g.measureText(label).width) + 8;
                const px = Math.round(Math.min(drawW - boxW - 2, (x / 1000) * drawW + 3));
                const py = Math.round(Math.min(drawH - innerBoxH - 2, (y / 1000) * drawH + 3));
                drawInnerBadge(g, px, py, label, innerBoxH);
            }
        }
    }

    try {
        return offscreen.toDataURL('image/jpeg', 0.84);
    } catch (err) {
        console.warn('[Scrmux Agent] Canvas capture failed:', err);
        return null;
    }
}

/**
 * 将远程画布（完整画面或指定归一化区域）缩放并编码为 JPEG Data URL
 * @param {HTMLCanvasElement | null} canvas
 * @param {number} [maxDim]
 * @param {boolean} [grid]
 * @param {{ x1: number, y1: number, x2: number, y2: number } | null} [region]
 * @returns {string | null}
 */
export function captureCanvasSnapshotRegion(canvas, maxDim = 1280, grid = false, region = null) {
    if (!canvas || !canvas.width || !canvas.height) return null;

    let nx1 = 0;
    let ny1 = 0;
    let nx2 = 1000;
    let ny2 = 1000;
    let sx = 0;
    let sy = 0;
    let sw = canvas.width;
    let sh = canvas.height;

    const hasRegion = region != null;
    if (hasRegion) {
        const clampNorm = (v) => Math.max(0, Math.min(1000, Number(v) || 0));
        nx1 = Math.round(clampNorm(region.x1));
        ny1 = Math.round(clampNorm(region.y1));
        nx2 = Math.round(clampNorm(region.x2));
        ny2 = Math.round(clampNorm(region.y2));
        if (nx1 > nx2) [nx1, nx2] = [nx2, nx1];
        if (ny1 > ny2) [ny1, ny2] = [ny2, ny1];
        if (nx2 - nx1 < 5 || ny2 - ny1 < 5) return null;

        sx = Math.max(0, Math.min(canvas.width - 1, Math.floor((nx1 / 1000) * canvas.width)));
        sy = Math.max(0, Math.min(canvas.height - 1, Math.floor((ny1 / 1000) * canvas.height)));
        sw = Math.max(1, Math.min(canvas.width - sx, Math.round(((nx2 - nx1) / 1000) * canvas.width)));
        sh = Math.max(1, Math.min(canvas.height - sy, Math.round(((ny2 - ny1) / 1000) * canvas.height)));
    }

    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const drawW = Math.max(1, Math.round(sw * scale));
    const drawH = Math.max(1, Math.round(sh * scale));

    const showRulers = grid || hasRegion;
    const padLeft = showRulers ? 34 : 0;
    const padTop = showRulers ? 22 : 0;
    const padRight = showRulers ? 14 : 0;
    const padBottom = showRulers ? 10 : 0;

    const offscreen = document.createElement('canvas');
    offscreen.width = padLeft + drawW + padRight;
    offscreen.height = padTop + drawH + padBottom;
    const g = offscreen.getContext('2d');
    if (!g) return null;

    if (showRulers) {
        g.fillStyle = '#18181b';
        g.fillRect(0, 0, offscreen.width, offscreen.height);
    }
    g.drawImage(canvas, sx, sy, sw, sh, padLeft, padTop, drawW, drawH);

    if (showRulers) {
        const spanX = nx2 - nx1;
        const spanY = ny2 - ny1;
        const stepX = chooseGridSteps(spanX);
        const stepY = chooseGridSteps(spanY);

        // 1. 外围边框与实际全局 0-1000 刻度标尺
        g.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        g.lineWidth = 1;
        g.strokeRect(padLeft - 0.5, padTop - 0.5, drawW + 1, drawH + 1);

        g.fillStyle = '#e4e4e7';
        g.font = '10px monospace';

        const xTicks = new Set([nx1, nx2]);
        for (let x = Math.ceil(nx1 / stepX.major) * stepX.major; x < nx2; x += stepX.major) {
            if (x - nx1 > stepX.major * 0.35 && nx2 - x > stepX.major * 0.35) xTicks.add(x);
        }
        g.textAlign = 'center';
        g.textBaseline = 'bottom';
        for (const x of xTicks) {
            const px = padLeft + ((x - nx1) / spanX) * drawW;
            g.beginPath();
            g.moveTo(px, padTop - 4);
            g.lineTo(px, padTop);
            g.stroke();
            g.fillText(String(x), px, padTop - 5);
        }

        const yTicks = new Set([ny1, ny2]);
        for (let y = Math.ceil(ny1 / stepY.major) * stepY.major; y < ny2; y += stepY.major) {
            if (y - ny1 > stepY.major * 0.35 && ny2 - y > stepY.major * 0.35) yTicks.add(y);
        }
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        for (const y of yTicks) {
            const py = padTop + ((y - ny1) / spanY) * drawH;
            g.beginPath();
            g.moveTo(padLeft - 4, py);
            g.lineTo(padLeft, py);
            g.stroke();
            g.fillText(String(y), padLeft - 6, py);
        }

        // 2. 内部高对比度网格与实际全局 (x, y) 坐标标签
        if (grid) {
            for (let x = Math.ceil((nx1 + 1e-6) / stepX.minor) * stepX.minor; x < nx2; x += stepX.minor) {
                const isMajor = x % stepX.major === 0;
                const px = padLeft + ((x - nx1) / spanX) * drawW;
                drawContrastLine(g, px, padTop, px, padTop + drawH, isMajor);
            }
            for (let y = Math.ceil((ny1 + 1e-6) / stepY.minor) * stepY.minor; y < ny2; y += stepY.minor) {
                const isMajor = y % stepY.major === 0;
                const py = padTop + ((y - ny1) / spanY) * drawH;
                drawContrastLine(g, padLeft, py, padLeft + drawW, py, isMajor);
            }

            g.font = 'bold 9px monospace';
            g.textAlign = 'left';
            g.textBaseline = 'top';

            // 固定在区域左上角标注当前视口的实际全局起点 (nx1, ny1)
            const originLabel = `${nx1},${ny1}`;
            const originW = g.measureText(originLabel).width + 8;
            drawCoordBadge(g, padLeft + 3, padTop + 2, originLabel, true);

            // 根据像素间距自适应选择每 1 个或每 2 个主刻度打一个全局坐标标签
            const majorPxW = (stepX.major / spanX) * drawW;
            const majorPxH = (stepY.major / spanY) * drawH;
            const labelStepX = majorPxW >= 68 ? stepX.major : stepX.major * 2;
            const labelStepY = majorPxH >= 40 ? stepY.major : stepY.major * 2;

            const startX = Math.ceil((nx1 + 1e-6) / labelStepX) * labelStepX;
            const startY = Math.ceil((ny1 + 1e-6) / labelStepY) * labelStepY;

            for (let y = startY; y < ny2; y += labelStepY) {
                const py = padTop + ((y - ny1) / spanY) * drawH + 2;
                if (py + 12 > padTop + drawH) continue;

                for (let x = startX; x < nx2; x += labelStepX) {
                    const px = padLeft + ((x - nx1) / spanX) * drawW + 3;
                    const label = `${x},${y}`;
                    const tw = g.measureText(label).width;

                    // 避免与左上角原点标签重叠或超出右边界
                    if (px - padLeft < originW + 4 && py - padTop < 15) continue;
                    if (px + tw + 4 > padLeft + drawW) continue;

                    drawCoordBadge(g, px, py, label, false);
                }
            }
        }
    }

    try {
        return offscreen.toDataURL('image/jpeg', hasRegion ? 0.88 : 0.84);
    } catch (err) {
        console.warn('[Scrmux Agent] Canvas capture failed:', err);
        return null;
    }
}

