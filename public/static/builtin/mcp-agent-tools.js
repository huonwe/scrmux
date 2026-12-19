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

/**
 * 轻量级纯 JS 自引用模板匹配（积分图 O(1) 剪枝 + 粗精两级 RGB ZNCC + NMS）
 * @param {HTMLCanvasElement | null} canvas
 * @param {{ x1: number, y1: number, x2: number, y2: number }} template
 * @param {{
 *   searchRegion?: { x1: number, y1: number, x2: number, y2: number },
 *   threshold?: number,
 *   maxMatches?: number,
 *   maxSearchDim?: number
 * }} [options]
 */
export function findSimilarTemplates(canvas, template, options = {}) {
    if (!canvas || !canvas.width || !canvas.height) {
        return { error: 'Remote screen canvas is not active.' };
    }

    const clampNorm = (v) => Math.max(0, Math.min(1000, Number(v) || 0));
    const normalizeBox = (box) => {
        let x1 = clampNorm(box?.x1);
        let y1 = clampNorm(box?.y1);
        let x2 = clampNorm(box?.x2);
        let y2 = clampNorm(box?.y2);
        if (x1 > x2) [x1, x2] = [x2, x1];
        if (y1 > y2) [y1, y2] = [y2, y1];
        return { x1, y1, x2, y2 };
    };

    const tplBox = normalizeBox(template);
    if (tplBox.x2 - tplBox.x1 < 4 || tplBox.y2 - tplBox.y1 < 4) {
        return { error: 'Template box is too small (minimum span is 4 in 0-1000 space).' };
    }

    const searchBox = options.searchRegion
        ? normalizeBox(options.searchRegion)
        : { x1: 0, y1: 0, x2: 1000, y2: 1000 };
    if (searchBox.x2 - searchBox.x1 < 10 || searchBox.y2 - searchBox.y1 < 10) {
        return { error: 'Search region is too small.' };
    }

    const threshold = Math.max(0.5, Math.min(0.99, Number(options.threshold) || 0.85));
    const maxMatches = Math.max(1, Math.min(50, Math.round(Number(options.maxMatches) || 20)));
    const maxSearchDim = options.maxSearchDim || 640;

    // 1. 计算统一的缩放比例，确保搜索区与模板保持严格 1:1 像素比例
    const srRawX = (searchBox.x1 / 1000) * canvas.width;
    const srRawY = (searchBox.y1 / 1000) * canvas.height;
    const srRawW = ((searchBox.x2 - searchBox.x1) / 1000) * canvas.width;
    const srRawH = ((searchBox.y2 - searchBox.y1) / 1000) * canvas.height;

    const scale = Math.min(1, maxSearchDim / Math.max(srRawW, srRawH));
    const sw = Math.max(1, Math.round(srRawW * scale));
    const sh = Math.max(1, Math.round(srRawH * scale));

    const tplRawX = (tplBox.x1 / 1000) * canvas.width;
    const tplRawY = (tplBox.y1 / 1000) * canvas.height;
    const tplRawW = ((tplBox.x2 - tplBox.x1) / 1000) * canvas.width;
    const tplRawH = ((tplBox.y2 - tplBox.y1) / 1000) * canvas.height;

    const tw = Math.max(4, Math.round(tplRawW * scale));
    const th = Math.max(4, Math.round(tplRawH * scale));

    if (tw >= sw || th >= sh) {
        return { error: 'Template must be smaller than the search region.' };
    }

    // 2. GPU 硬件缩放后读取搜索区与模板像素
    const workCanvas = document.createElement('canvas');
    workCanvas.width = sw;
    workCanvas.height = sh;
    const wg = workCanvas.getContext('2d', { willReadFrequently: true });
    if (!wg) return { error: 'Failed to create 2D context.' };
    wg.drawImage(canvas, srRawX, srRawY, srRawW, srRawH, 0, 0, sw, sh);
    const searchData = wg.getImageData(0, 0, sw, sh).data;

    workCanvas.width = tw;
    workCanvas.height = th;
    wg.drawImage(canvas, tplRawX, tplRawY, tplRawW, tplRawH, 0, 0, tw, th);
    const tplData = wg.getImageData(0, 0, tw, th).data;

    // 3. 预处理模板特征（均值与零均值向量模长）
    const nPix = tw * th;
    const nChannels = nPix * 3;
    const tplZeroMean = new Float32Array(nChannels);
    let sumR = 0, sumG = 0, sumB = 0;

    for (let i = 0, p = 0; i < nPix; i++, p += 4) {
        sumR += tplData[p];
        sumG += tplData[p + 1];
        sumB += tplData[p + 2];
    }
    const meanR = sumR / nPix;
    const meanG = sumG / nPix;
    const meanB = sumB / nPix;

    let tplEnergy = 0;
    for (let i = 0, p = 0, c = 0; i < nPix; i++, p += 4, c += 3) {
        const dr = tplData[p] - meanR;
        const dg = tplData[p + 1] - meanG;
        const db = tplData[p + 2] - meanB;
        tplZeroMean[c] = dr;
        tplZeroMean[c + 1] = dg;
        tplZeroMean[c + 2] = db;
        tplEnergy += dr * dr + dg * dg + db * db;
    }

    // 拦截纯色无纹理模板，避免满屏误匹配
    if (tplEnergy / nChannels < 25) {
        return {
            error: 'Selected template region is nearly solid-colored and lacks visual features to match reliably.',
        };
    }
    const tplNorm = Math.sqrt(tplEnergy);

    // 4. 构建搜索区 RGB 积分图，用于 O(1) 颜色均值剪枝
    const strideW = sw + 1;
    const intR = new Uint32Array(strideW * (sh + 1));
    const intG = new Uint32Array(strideW * (sh + 1));
    const intB = new Uint32Array(strideW * (sh + 1));

    for (let y = 0; y < sh; y++) {
        let rowR = 0, rowG = 0, rowB = 0;
        const rowOffset = y * sw * 4;
        const curRow = (y + 1) * strideW;
        const prevRow = y * strideW;
        for (let x = 0; x < sw; x++) {
            const p = rowOffset + x * 4;
            rowR += searchData[p];
            rowG += searchData[p + 1];
            rowB += searchData[p + 2];
            intR[curRow + x + 1] = intR[prevRow + x + 1] + rowR;
            intG[curRow + x + 1] = intG[prevRow + x + 1] + rowG;
            intB[curRow + x + 1] = intB[prevRow + x + 1] + rowB;
        }
    }

    const maxX = sw - tw;
    const maxY = sh - th;
    const meanTolSum = 48 * nPix; // 平均单通道色差容忍上限

    const evalZNCC = (wx, wy) => {
        const topRow = wy * strideW;
        const botRow = (wy + th) * strideW;
        const x1Idx = wx;
        const x2Idx = wx + tw;

        const wSumR = intR[botRow + x2Idx] - intR[botRow + x1Idx] - intR[topRow + x2Idx] + intR[topRow + x1Idx];
        const wSumG = intG[botRow + x2Idx] - intG[botRow + x1Idx] - intG[topRow + x2Idx] + intG[topRow + x1Idx];
        const wSumB = intB[botRow + x2Idx] - intB[botRow + x1Idx] - intB[topRow + x2Idx] + intB[topRow + x1Idx];

        // O(1) 均值差异剪枝
        const meanDiff =
            Math.abs(wSumR - sumR) +
            Math.abs(wSumG - sumG) +
            Math.abs(wSumB - sumB);
        if (meanDiff > meanTolSum) return -1;

        const wMeanR = wSumR / nPix;
        const wMeanG = wSumG / nPix;
        const wMeanB = wSumB / nPix;

        let dot = 0;
        let winEnergy = 0;
        let c = 0;

        for (let ty = 0; ty < th; ty++) {
            let p = ((wy + ty) * sw + wx) * 4;
            for (let tx = 0; tx < tw; tx++, p += 4, c += 3) {
                const dr = searchData[p] - wMeanR;
                const dg = searchData[p + 1] - wMeanG;
                const db = searchData[p + 2] - wMeanB;
                dot += dr * tplZeroMean[c] + dg * tplZeroMean[c + 1] + db * tplZeroMean[c + 2];
                winEnergy += dr * dr + dg * dg + db * db;
            }
        }

        if (winEnergy <= 1e-5) return -1;
        return dot / (tplNorm * Math.sqrt(winEnergy));
    };

    // 5. 粗扫（小模板用 stride=1，常规用 stride=2）
    const coarseStep = Math.min(tw, th) >= 16 ? 2 : 1;
    const coarseThreshold = threshold - 0.08;
    /** @type {{ x: number, y: number, score: number }[]} */
    const rawCandidates = [];

    for (let y = 0; y <= maxY; y += coarseStep) {
        for (let x = 0; x <= maxX; x += coarseStep) {
            const score = evalZNCC(x, y);
            if (score >= coarseThreshold) {
                rawCandidates.push({ x, y, score });
            }
        }
    }

    // 6. 1 像素局部精修
    /** @type {{ x: number, y: number, score: number }[]} */
    const refined = [];
    if (coarseStep === 1) {
        for (const cand of rawCandidates) {
            if (cand.score >= threshold) refined.push(cand);
        }
    } else {
        const visited = new Uint8Array((maxX + 1) * (maxY + 1));
        for (const cand of rawCandidates) {
            let bestX = cand.x;
            let bestY = cand.y;
            let bestScore = cand.score;
            const yStart = Math.max(0, cand.y - 1);
            const yEnd = Math.min(maxY, cand.y + 1);
            const xStart = Math.max(0, cand.x - 1);
            const xEnd = Math.min(maxX, cand.x + 1);

            for (let ny = yStart; ny <= yEnd; ny++) {
                for (let nx = xStart; nx <= xEnd; nx++) {
                    const idx = ny * (maxX + 1) + nx;
                    if (visited[idx]) continue;
                    visited[idx] = 1;
                    const s = evalZNCC(nx, ny);
                    if (s > bestScore) {
                        bestScore = s;
                        bestX = nx;
                        bestY = ny;
                    }
                }
            }
            if (bestScore >= threshold) {
                refined.push({ x: bestX, y: bestY, score: bestScore });
            }
        }
    }

    refined.sort((a, b) => b.score - a.score);

    // 7. 非极大值抑制 (NMS) 去重并映射回全局 0-1000 坐标
    const minDistX = tw * 0.65;
    const minDistY = th * 0.65;
    /** @type {{ index: number, x: number, y: number, box: { x1: number, y1: number, x2: number, y2: number }, score: number }[]} */
    const matches = [];
    /** @type {{ x: number, y: number }[]} */
    const picked = [];

    const srSpanX = searchBox.x2 - searchBox.x1;
    const srSpanY = searchBox.y2 - searchBox.y1;

    for (const item of refined) {
        if (matches.length >= maxMatches) break;
        const overlapped = picked.some(
            (p) => Math.abs(p.x - item.x) < minDistX && Math.abs(p.y - item.y) < minDistY
        );
        if (overlapped) continue;
        picked.push({ x: item.x, y: item.y });

        const gx1 = Math.round(searchBox.x1 + (item.x / sw) * srSpanX);
        const gy1 = Math.round(searchBox.y1 + (item.y / sh) * srSpanY);
        const gx2 = Math.round(searchBox.x1 + ((item.x + tw) / sw) * srSpanX);
        const gy2 = Math.round(searchBox.y1 + ((item.y + th) / sh) * srSpanY);

        matches.push({
            index: matches.length + 1,
            x: Math.round((gx1 + gx2) / 2),
            y: Math.round((gy1 + gy2) / 2),
            box: { x1: gx1, y1: gy1, x2: gx2, y2: gy2 },
            score: Number(item.score.toFixed(3)),
        });
    }

    // 8. 生成带编号框选标注的预览图（供 VLM 直观核验）
    let annotatedImage = null;
    try {
        const previewScale = Math.min(1, 1280 / Math.max(canvas.width, canvas.height));
        const pw = Math.max(1, Math.round(canvas.width * previewScale));
        const ph = Math.max(1, Math.round(canvas.height * previewScale));
        const preview = document.createElement('canvas');
        preview.width = pw;
        preview.height = ph;
        const pg = preview.getContext('2d');
        if (pg) {
            pg.drawImage(canvas, 0, 0, pw, ph);
            pg.lineWidth = 2;
            pg.font = 'bold 12px monospace';

            // 蓝色虚线标出原始模板框
            pg.save();
            pg.strokeStyle = '#38bdf8';
            pg.setLineDash([4, 3]);
            pg.strokeRect(
                (tplBox.x1 / 1000) * pw,
                (tplBox.y1 / 1000) * ph,
                ((tplBox.x2 - tplBox.x1) / 1000) * pw,
                ((tplBox.y2 - tplBox.y1) / 1000) * ph
            );
            pg.restore();

            // 绿色实线标出所有匹配项及编号
            for (const m of matches) {
                const bx = (m.box.x1 / 1000) * pw;
                const by = (m.box.y1 / 1000) * ph;
                const bw = ((m.box.x2 - m.box.x1) / 1000) * pw;
                const bh = ((m.box.y2 - m.box.y1) / 1000) * ph;

                pg.strokeStyle = '#22c55e';
                pg.strokeRect(bx, by, bw, bh);

                const label = `#${m.index}`;
                const tagW = pg.measureText(label).width + 6;
                const tagY = by >= 16 ? by - 16 : by;
                pg.fillStyle = 'rgba(22, 163, 74, 0.9)';
                pg.fillRect(bx, tagY, tagW, 16);
                pg.fillStyle = '#ffffff';
                pg.fillText(label, bx + 3, tagY + 12);
            }
            annotatedImage = preview.toDataURL('image/jpeg', 0.82);
        }
    } catch (_) {
        // 标注图生成失败不影响纯坐标返回
    }

    return { matches, annotatedImage };
}