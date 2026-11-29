import { addControlButton, ShowToast, getRemoteCanvas, getCanvasContainer } from './screen.js';
import { getSetting } from './global-settings.js';
import { CurrentVideoResolution, GetStreamWorker } from './connection.js';

const OCR_SAMPLE_INTERVAL_MS = 200;
const WORKER_SCRIPT_URL = new URL('./paddleocr/worker.js', import.meta.url);

// 状态: 'idle' | 'selecting' | 'running'
let translateState = 'idle';
let ocrWorker = null;
let boundStreamWorker = null;

// 用户框选的归一化区域 [0, 1]（相对于实际视频画面 ContentRect）
let roiNorm = null; // { nx, ny, nw, nh }

// DOM 引用
let selectorOverlay = null;
let subtitleOverlay = null;
let roiGuideBox = null;
let subtitleTextBox = null;

function getActiveStreamWorker() {
    return GetStreamWorker();
}

/**
 * 计算有效视频画面区域（扣除 object-fit: contain 黑边）
 * 布局盒子始终取常驻的 canvas-2d，视频原始比例优先取 CurrentVideoResolution()
 */
function getRenderedContentRect() {
    const canvas = getRemoteCanvas();
    if (!canvas) {
        return { left: 0, top: 0, width: 0, height: 0, rect: { left: 0, top: 0, width: 0, height: 0 } };
    }

    const rect = canvas.getBoundingClientRect();
    const res = (typeof CurrentVideoResolution === 'function' ? CurrentVideoResolution() : null) || {};
    const mediaW = res.width || canvas.width || 1920;
    const mediaH = res.height || canvas.height || 1080;

    if (rect.width <= 0 || rect.height <= 0) {
        return { left: 0, top: 0, width: 0, height: 0, rect };
    }

    const mediaRatio = mediaW / mediaH;
    const boxRatio = rect.width / rect.height;

    let contentW = rect.width;
    let contentH = rect.height;
    let offsetLeft = 0;
    let offsetTop = 0;

    if (boxRatio > mediaRatio) {
        contentW = rect.height * mediaRatio;
        offsetLeft = (rect.width - contentW) / 2;
    } else if (boxRatio < mediaRatio) {
        contentH = rect.width / mediaRatio;
        offsetTop = (rect.height - contentH) / 2;
    }

    return {
        left: offsetLeft,
        top: offsetTop,
        width: contentW,
        height: contentH,
        rect,
    };
}

function notifyToast(msg, duration = 1800) {
    ShowToast(msg, duration);
}

function setButtonActive(active) {
    const btn = document.getElementById('gamestreamTranslateToggleBtn');
    if (btn) {
        btn.classList.toggle('active', active);
    }
}

// =========================================================================
// 1. Worker 生命周期与 MessageChannel 直连管理
// =========================================================================

function bindChannelToStreamWorker(streamWorker) {
    if (!ocrWorker || !streamWorker) return;
    const channel = new MessageChannel();
    ocrWorker.postMessage({ type: 'SET_SOURCE_PORT', port: channel.port2 }, [channel.port2]);
    streamWorker.postMessage(
        { type: 'set-ocr-port', port: channel.port1, interval: OCR_SAMPLE_INTERVAL_MS },
        [channel.port1]
    );
    boundStreamWorker = streamWorker;
}

function ensureWorker() {
    if (!ocrWorker) {
        ocrWorker = new Worker(WORKER_SCRIPT_URL, { type: 'module' });
        ocrWorker.onmessage = (e) => {
            const msg = e.data || {};
            if (msg.type === 'RESULT') {
                renderTranslationResult(msg.translatedText);
            } else if (msg.type === 'ERROR') {
                console.warn('[OCR Worker]', msg.error);
                if (subtitleTextBox && !subtitleTextBox.dataset.hasText) {
                    subtitleTextBox.textContent = `[OCR Init] ${msg.error}`;
                    subtitleTextBox.style.display = 'block';
                }
            }
        };
        ocrWorker.onerror = (err) => {
            console.error('[OCR Worker Fatal]', err);
        };
    }

    // 每次启动时同步最新翻译配置
    ocrWorker.postMessage({
        type: 'UPDATE_SETTINGS',
        settings: {
            language_to_translate: getSetting('language_to_translate'),
            user_language: getSetting('user_language'),
            translate_llm_endpoint: getSetting('translate_llm_endpoint'),
            translate_llm_secret: getSetting('translate_llm_secret'),
            translate_llm_model: getSetting('translate_llm_model'),
            translate_llm_system_prompt: getSetting('translate_llm_system_prompt'),
        },
    });

    const streamWorker = getActiveStreamWorker();
    if (streamWorker && boundStreamWorker !== streamWorker) {
        bindChannelToStreamWorker(streamWorker);
    }

    return ocrWorker;
}

// =========================================================================
// 2. 矩形区域框选交互（支持鼠标与触控）
// =========================================================================

function startRegionSelection() {
    const canvas = getRemoteCanvas();
    if (!canvas) {
        notifyToast('Canvas not found');
        return;
    }

    if (document.pointerLockElement) {
        document.exitPointerLock();
    }

    cleanupOverlays();
    translateState = 'selecting';
    setButtonActive(true);

    const container = getCanvasContainer();
    if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
    }

    selectorOverlay = document.createElement('div');
    selectorOverlay.id = 'gs-ocr-selector';
    Object.assign(selectorOverlay.style, {
        position: 'absolute',
        inset: '0',
        zIndex: '40',
        cursor: 'crosshair',
        background: 'rgba(0, 0, 0, 0.35)',
        userSelect: 'none',
        touchAction: 'none',
    });

    const hint = document.createElement('div');
    hint.textContent = 'Please drag to select the text area (Esc or right-click to cancel)';
    Object.assign(hint.style, {
        position: 'absolute',
        top: '16px',
        left: '50%',
        transform: 'translateX(-50%)',
        padding: '6px 14px',
        borderRadius: '16px',
        background: 'rgba(20, 22, 26, 0.88)',
        border: '1px solid rgba(255, 255, 255, 0.25)',
        color: '#fff',
        fontSize: '13px',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
    });

    const selectionBox = document.createElement('div');
    Object.assign(selectionBox.style, {
        position: 'absolute',
        border: '2px solid #a8c7fa',
        background: 'rgba(168, 199, 250, 0.16)',
        boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.35)',
        display: 'none',
        pointerEvents: 'none',
    });

    selectorOverlay.appendChild(hint);
    selectorOverlay.appendChild(selectionBox);
    container.appendChild(selectorOverlay);

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let curX = 0;
    let curY = 0;

    const getLocalPoint = (clientX, clientY) => {
        const box = selectorOverlay.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(box.width, clientX - box.left)),
            y: Math.max(0, Math.min(box.height, clientY - box.top)),
        };
    };

    const updateBox = () => {
        const left = Math.min(startX, curX);
        const top = Math.min(startY, curY);
        const width = Math.abs(curX - startX);
        const height = Math.abs(curY - startY);
        Object.assign(selectionBox.style, {
            display: 'block',
            left: `${left}px`,
            top: `${top}px`,
            width: `${width}px`,
            height: `${height}px`,
        });
    };

    const finishDrag = () => {
        if (!dragging) return;
        dragging = false;

        const left = Math.min(startX, curX);
        const top = Math.min(startY, curY);
        const width = Math.abs(curX - startX);
        const height = Math.abs(curY - startY);

        if (width < 20 || height < 16) {
            notifyToast('Selection area is too small, please drag to select the dialogue box again');
            selectionBox.style.display = 'none';
            return;
        }

        const content = getRenderedContentRect();
        const containerRect = selectorOverlay.getBoundingClientRect();
        const absLeft = containerRect.left + left;
        const absTop = containerRect.top + top;

        const contentAbsLeft = content.rect.left + content.left;
        const contentAbsTop = content.rect.top + content.top;

        const x1 = Math.max(0, Math.min(content.width, absLeft - contentAbsLeft));
        const y1 = Math.max(0, Math.min(content.height, absTop - contentAbsTop));
        const x2 = Math.max(0, Math.min(content.width, absLeft + width - contentAbsLeft));
        const y2 = Math.max(0, Math.min(content.height, absTop + height - contentAbsTop));

        if (x2 - x1 < 16 || y2 - y1 < 12) {
            notifyToast('Please select the dialogue box within the valid area of the screen');
            selectionBox.style.display = 'none';
            return;
        }

        roiNorm = {
            nx: x1 / content.width,
            ny: y1 / content.height,
            nw: (x2 - x1) / content.width,
            nh: (y2 - y1) / content.height,
        };

        startAutoTranslate();
    };

    selectorOverlay.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.button === 2) {
            stopTranslation(true);
            return;
        }
        if (e.button !== 0) return;
        const pt = getLocalPoint(e.clientX, e.clientY);
        dragging = true;
        startX = curX = pt.x;
        startY = curY = pt.y;
        updateBox();
    });

    selectorOverlay.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        e.preventDefault();
        const pt = getLocalPoint(e.clientX, e.clientY);
        curX = pt.x;
        curY = pt.y;
        updateBox();
    });

    selectorOverlay.addEventListener('mouseup', (e) => {
        if (!dragging) return;
        e.preventDefault();
        e.stopPropagation();
        const pt = getLocalPoint(e.clientX, e.clientY);
        curX = pt.x;
        curY = pt.y;
        finishDrag();
    });

    selectorOverlay.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        stopTranslation(true);
    });

    selectorOverlay.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.touches.length === 0) return;
        const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
        dragging = true;
        startX = curX = pt.x;
        startY = curY = pt.y;
        updateBox();
    }, { passive: false });

    selectorOverlay.addEventListener('touchmove', (e) => {
        if (!dragging || e.touches.length === 0) return;
        e.preventDefault();
        const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
        curX = pt.x;
        curY = pt.y;
        updateBox();
    }, { passive: false });

    selectorOverlay.addEventListener('touchend', (e) => {
        if (!dragging) return;
        e.preventDefault();
        e.stopPropagation();
        finishDrag();
    }, { passive: false });
}

document.addEventListener('keydown', (e) => {
    if (translateState === 'selecting' && e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        stopTranslation(true);
    }
}, true);

// =========================================================================
// 3. 字幕浮层渲染与定位同步
// =========================================================================

function createSubtitleOverlay(container) {
    subtitleOverlay = document.createElement('div');
    subtitleOverlay.id = 'gs-ocr-overlay';
    Object.assign(subtitleOverlay.style, {
        position: 'absolute',
        inset: '0',
        zIndex: '22', // 位于 canvas-2d (0) 和 canvas-sr (1) 上方
        pointerEvents: 'none',
        overflow: 'hidden',
    });

    roiGuideBox = document.createElement('div');
    Object.assign(roiGuideBox.style, {
        position: 'absolute',
        border: '1px dashed rgba(168, 199, 250, 0.45)',
        borderRadius: '6px',
        boxSizing: 'border-box',
    });

    subtitleTextBox = document.createElement('div');
    Object.assign(subtitleTextBox.style, {
        position: 'absolute',
        padding: '10px 16px',
        borderRadius: '10px',
        background: 'rgba(12, 14, 18, 0.84)',
        border: '1px solid rgba(255, 255, 255, 0.16)',
        color: '#f8fafc',
        fontSize: 'clamp(14px, 1.5vw, 22px)',
        lineHeight: '1.55',
        letterSpacing: '0.02em',
        textShadow: '0 1px 2px rgba(0, 0, 0, 0.85)',
        backdropFilter: 'blur(6px)',
        boxSizing: 'border-box',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        display: 'none',
    });

    subtitleOverlay.appendChild(roiGuideBox);
    subtitleOverlay.appendChild(subtitleTextBox);
    container.appendChild(subtitleOverlay);
    SyncOverlayPosition();
}

export function SyncOverlayPosition() {
    if (!subtitleOverlay || !roiNorm) return;

    const content = getRenderedContentRect();
    const containerRect = subtitleOverlay.getBoundingClientRect();

    const baseLeft = (content.rect.left - containerRect.left) + content.left;
    const baseTop = (content.rect.top - containerRect.top) + content.top;

    const boxLeft = baseLeft + roiNorm.nx * content.width;
    const boxTop = baseTop + roiNorm.ny * content.height;
    const boxWidth = roiNorm.nw * content.width;
    const boxHeight = roiNorm.nh * content.height;

    Object.assign(roiGuideBox.style, {
        left: `${boxLeft}px`,
        top: `${boxTop}px`,
        width: `${boxWidth}px`,
        height: `${boxHeight}px`,
    });

    const placeAbove = (roiNorm.ny + roiNorm.nh / 2) > 0.45;
    Object.assign(subtitleTextBox.style, {
        left: `${boxLeft}px`,
        width: `${boxWidth}px`,
        top: placeAbove ? 'auto' : `${boxTop + boxHeight + 8}px`,
        bottom: placeAbove ? `${containerRect.height - boxTop + 8}px` : 'auto',
    });
}

function renderTranslationResult(translatedText) {
    if (!subtitleTextBox || translateState !== 'running') return;
    const text = (translatedText || '').trim();
    if (!text) {
        subtitleTextBox.style.display = 'none';
        delete subtitleTextBox.dataset.hasText;
        return;
    }
    subtitleTextBox.dataset.hasText = '1';
    subtitleTextBox.textContent = text;
    subtitleTextBox.style.display = 'block';
    SyncOverlayPosition();
}

function startAutoTranslate() {
    const streamWorker = getActiveStreamWorker();
    if (!streamWorker) {
        notifyToast('Video stream worker not ready');
        stopTranslation(false);
        return;
    }

    cleanupOverlays();
    translateState = 'running';
    setButtonActive(true);

    const worker = ensureWorker();
    worker.postMessage({ type: 'SET_ROI', roi: roiNorm });
    streamWorker.postMessage({ type: 'toggle-ocr', enabled: true, interval: OCR_SAMPLE_INTERVAL_MS });

    createSubtitleOverlay(getCanvasContainer());
    notifyToast('Auto-translate started (click the sidebar button to stop)');
}

function cleanupOverlays() {
    if (selectorOverlay) {
        selectorOverlay.remove();
        selectorOverlay = null;
    }
    if (subtitleOverlay) {
        subtitleOverlay.remove();
        subtitleOverlay = null;
        roiGuideBox = null;
        subtitleTextBox = null;
    }
}

function stopTranslation(showTip = true) {
    const streamWorker = getActiveStreamWorker();
    streamWorker?.postMessage({ type: 'toggle-ocr', enabled: false });
    ocrWorker?.postMessage({ type: 'SET_ROI', roi: null });

    cleanupOverlays();
    translateState = 'idle';
    roiNorm = null;
    setButtonActive(false);

    if (showTip) {
        notifyToast('Auto-translate stopped');
    }
}

// 供 connection.js 在重连重建 streamWorker 或收到 resolution 变化时同步状态
export function SyncOCRWithStreamWorker(newStreamWorker) {
    if (!ocrWorker || !newStreamWorker) return;
    bindChannelToStreamWorker(newStreamWorker);
    if (translateState === 'running' && roiNorm) {
        ocrWorker.postMessage({ type: 'SET_ROI', roi: roiNorm });
        newStreamWorker.postMessage({ type: 'toggle-ocr', enabled: true, interval: OCR_SAMPLE_INTERVAL_MS });
    }
}

window.addEventListener('resize', SyncOverlayPosition);
document.addEventListener('fullscreenchange', () => {
    requestAnimationFrame(SyncOverlayPosition);
});

// =========================================================================
// 4. 注册侧边栏控制按钮
// =========================================================================

const translateBtn = addControlButton(
    'gamestreamTranslateToggleBtn',
    'Translate',
    'M12.87 15.07l-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z'
);

if (translateBtn) {
    translateBtn.addEventListener('click', () => {
        if (translateState === 'idle') {
            const translate_llm_endpoint = getSetting('translate_llm_endpoint');
            const translate_llm_model = getSetting('translate_llm_model');

            if (!translate_llm_endpoint || !translate_llm_model) {
                notifyToast('Please configure the translation LLM endpoint and model in the settings');
            } else {
                startRegionSelection();
            }
        } else {
            stopTranslation(true);
        }
    });
}