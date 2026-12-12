// /static/builtin/ocr-translate.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const TRANSLATE_ICON_PATH =
    'M12.87 15.07l-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z';

const DEFAULT_SAMPLE_INTERVAL_MS = 200;
const WORKER_SCRIPT_URL = new URL('../paddleocr/worker.js', import.meta.url);

export const TRANSLATE_TOOLBAR_BUTTONS = [
    {
        id: 'gamestreamTranslateToggleBtn',
        title: 'Translate',
        titleKey: 'translate',
        iconPath: TRANSLATE_ICON_PATH,
        toggle: true,
    },
];

export default definePlugin({
    id: 'scrmux.builtin.ocr-translate',
    name: 'Screen OCR & Translate',
    version: '1.0.0',
    description: 'Select any screen region for real-time PaddleOCR recognition and LLM translation overlay.',
    author: 'scrmux',
    scope: 'global',
    iconPath: TRANSLATE_ICON_PATH,
    permissions: [
        PERMISSIONS.UI_TOOLBAR,
        PERMISSIONS.UI_OVERLAY,
        PERMISSIONS.SCREEN_READ,
        PERMISSIONS.STORAGE,
    ],
    toolbarButtons: TRANSLATE_TOOLBAR_BUTTONS,
    settings: [
        {
            key: 'user_language',
            label: 'Target Language',
            description: 'Target language for translated subtitles (e.g. English, Simplified Chinese, Japanese).',
            type: 'text',
            default: 'English',
        },
        {
            key: 'translate_llm_endpoint',
            label: 'LLM API Endpoint',
            description: 'OpenAI-compatible chat completions endpoint URL.',
            type: 'text',
            default: '',
        },
        {
            key: 'translate_llm_secret',
            label: 'LLM API Key',
            description: 'Bearer token / API secret key for the translation LLM service.',
            type: 'password',
            default: '',
        },
        {
            key: 'translate_llm_model',
            label: 'LLM Model',
            description: 'Model name used for translation (e.g. gpt-4o-mini, deepseek-chat).',
            type: 'text',
            default: '',
        },
        {
            key: 'translate_llm_system_prompt',
            label: 'Custom System Prompt',
            description: 'Optional system prompt override for translation style and terminology.',
            type: 'textarea',
            default: `你是一个专业的本地化翻译专家。请将用户输入的文本准确翻译成自然、贴合语境的用户指定语言。
                    严格遵守以下规则：
                    1. 只输出最终的译文，绝对不要输出任何解释、注释、拼音、原文对照或多余的标点符号。
                    2. 输入文本来自 OCR 识别，若存在明显的个别错别字、多余空格或识别噪点，请结合语境自动修正后再翻译。
                    3. 保留原文中的特殊符号（如「」、……、！？、♪ 等）。`,
        },
        {
            key: 'ocr_sample_interval_ms',
            label: 'OCR Sample Interval (ms)',
            description: 'Frame sampling interval for OCR detection. Lower values respond faster; higher values reduce load.',
            type: 'number',
            default: DEFAULT_SAMPLE_INTERVAL_MS,
            min: 100,
            max: 2000,
            step: 50,
        },
    ],

    setup(ctx) {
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

        const t = (key, fallback) => ctx.i18n.t(key, fallback);

        function getActiveStreamWorker() {
            return ctx.session.getStreamWorker() || null;
        }

        function getSampleIntervalMs() {
            const val = Number(ctx.storage.get('ocr_sample_interval_ms', DEFAULT_SAMPLE_INTERVAL_MS));
            return Number.isFinite(val) ? Math.max(50, Math.min(5000, val)) : DEFAULT_SAMPLE_INTERVAL_MS;
        }

        function getTranslatorSettings() {
            return {
                user_language: String(ctx.storage.get('user_language', 'English') || 'English').trim(),
                translate_llm_endpoint: String(ctx.storage.get('translate_llm_endpoint', '') || '').trim(),
                translate_llm_secret: String(ctx.storage.get('translate_llm_secret', '') || '').trim(),
                translate_llm_model: String(ctx.storage.get('translate_llm_model', '') || '').trim(),
                translate_llm_system_prompt: String(ctx.storage.get('translate_llm_system_prompt', '') || ''),
            };
        }

        function syncWorkerSettings() {
            if (!ocrWorker) return;
            ocrWorker.postMessage({
                type: 'UPDATE_SETTINGS',
                settings: getTranslatorSettings(),
            });
        }

        /**
         * 计算有效视频画面区域（扣除 object-fit: contain 黑边）
         * 布局盒子始终取常驻的 canvas-2d，视频原始比例优先取 getVideoResolution()
         */
        function getRenderedContentRect() {
            const canvas = ctx.screen.getRemoteCanvas();
            if (!canvas) {
                return { left: 0, top: 0, width: 0, height: 0, rect: { left: 0, top: 0, width: 0, height: 0 } };
            }

            const rect = canvas.getBoundingClientRect();
            const res = ctx.screen.getVideoResolution() || {};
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

        const translateBtn = ctx.ui.addButton({
            id: 'gamestreamTranslateToggleBtn',
            onClick: () => {
                if (translateState === 'idle') {
                    const { translate_llm_endpoint, translate_llm_model } = getTranslatorSettings();
                    if (!translate_llm_endpoint || !translate_llm_model) {
                        ctx.ui.toast(
                            t(
                                'ocr_translate_missing_config',
                                'Please configure the translation LLM endpoint and model in Plugin Settings'
                            ),
                            2600
                        );
                    } else {
                        startRegionSelection();
                    }
                } else {
                    stopTranslation(true);
                }
            },
        });
        translateBtn.setAttribute('aria-pressed', 'false');

        function setButtonActive(active) {
            translateBtn.classList.toggle('active', active);
            translateBtn.setAttribute('aria-pressed', String(active));
        }

        // =====================================================================
        // 1. Worker 生命周期与 MessageChannel 直连管理
        // =====================================================================

        function bindChannelToStreamWorker(streamWorker) {
            if (!ocrWorker || !streamWorker) return;
            const channel = new MessageChannel();
            ocrWorker.postMessage({ type: 'SET_SOURCE_PORT', port: channel.port2 }, [channel.port2]);
            streamWorker.postMessage(
                { type: 'set-ocr-port', port: channel.port1, interval: getSampleIntervalMs() },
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

            syncWorkerSettings();

            const streamWorker = getActiveStreamWorker();
            if (streamWorker && boundStreamWorker !== streamWorker) {
                bindChannelToStreamWorker(streamWorker);
            }

            return ocrWorker;
        }

        // =====================================================================
        // 2. 矩形区域框选交互（支持鼠标与触控）
        // =====================================================================

        function startRegionSelection() {
            const canvas = ctx.screen.getRemoteCanvas();
            const container = ctx.screen.getContainer();
            if (!canvas || !container) {
                ctx.ui.toast(t('canvas_not_found', 'Canvas not found'), 1800);
                return;
            }

            if (document.pointerLockElement) {
                document.exitPointerLock();
            }

            cleanupOverlays();
            translateState = 'selecting';
            setButtonActive(true);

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
            hint.textContent = t(
                'ocr_select_hint',
                'Please drag to select the text area (Esc or right-click to cancel)'
            );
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
                    ctx.ui.toast(
                        t(
                            'ocr_select_too_small',
                            'Selection area is too small, please drag to select the dialogue box again'
                        ),
                        1800
                    );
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
                    ctx.ui.toast(
                        t(
                            'ocr_select_outside_video',
                            'Please select the dialogue box within the valid area of the screen'
                        ),
                        1800
                    );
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

            selectorOverlay.addEventListener(
                'touchstart',
                (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.touches.length === 0) return;
                    const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
                    dragging = true;
                    startX = curX = pt.x;
                    startY = curY = pt.y;
                    updateBox();
                },
                { passive: false }
            );

            selectorOverlay.addEventListener(
                'touchmove',
                (e) => {
                    if (!dragging || e.touches.length === 0) return;
                    e.preventDefault();
                    const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
                    curX = pt.x;
                    curY = pt.y;
                    updateBox();
                },
                { passive: false }
            );

            selectorOverlay.addEventListener(
                'touchend',
                (e) => {
                    if (!dragging) return;
                    e.preventDefault();
                    e.stopPropagation();
                    finishDrag();
                },
                { passive: false }
            );
        }

        document.addEventListener(
            'keydown',
            (e) => {
                if (translateState === 'selecting' && e.code === 'Escape') {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    stopTranslation(true);
                }
            },
            { capture: true, signal: ctx.signal }
        );

        // =====================================================================
        // 3. 字幕浮层渲染与定位同步
        // =====================================================================

        function createSubtitleOverlay(container) {
            if (!container) return;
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
            syncOverlayPosition();
        }

        function syncOverlayPosition() {
            if (!subtitleOverlay || !roiNorm) return;

            const content = getRenderedContentRect();
            const containerRect = subtitleOverlay.getBoundingClientRect();

            const baseLeft = content.rect.left - containerRect.left + content.left;
            const baseTop = content.rect.top - containerRect.top + content.top;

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

            const placeAbove = roiNorm.ny + roiNorm.nh / 2 > 0.45;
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
            syncOverlayPosition();
        }

        function startAutoTranslate() {
            const streamWorker = getActiveStreamWorker();
            if (!streamWorker) {
                ctx.ui.toast(t('video_worker_not_ready', 'Video stream worker not ready'), 1800);
                stopTranslation(false);
                return;
            }

            cleanupOverlays();
            translateState = 'running';
            setButtonActive(true);

            const interval = getSampleIntervalMs();
            const worker = ensureWorker();
            worker.postMessage({ type: 'SET_ROI', roi: roiNorm });
            streamWorker.postMessage({ type: 'toggle-ocr', enabled: true, interval });

            createSubtitleOverlay(ctx.screen.getContainer());
            ctx.ui.toast(
                t('ocr_translate_started', 'Auto-translate started (click the toolbar button to stop)'),
                1800
            );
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
                ctx.ui.toast(t('ocr_translate_stopped', 'Auto-translate stopped'), 1800);
            }
        }

        // =====================================================================
        // 4. 会话生命周期、插件配置变更与视口同步
        // =====================================================================

        ctx.session.onStateChange(
            ({ state }) => {
                if (state === 'idle') {
                    boundStreamWorker = null;
                    if (translateState !== 'idle') {
                        stopTranslation(false);
                    }
                    return;
                }

                if (state === 'streaming') {
                    const newStreamWorker = getActiveStreamWorker();
                    if (ocrWorker && newStreamWorker && boundStreamWorker !== newStreamWorker) {
                        bindChannelToStreamWorker(newStreamWorker);
                    }
                    if (translateState === 'running' && roiNorm && newStreamWorker) {
                        ocrWorker.postMessage({ type: 'SET_ROI', roi: roiNorm });
                        newStreamWorker.postMessage({
                            type: 'toggle-ocr',
                            enabled: true,
                            interval: getSampleIntervalMs(),
                        });
                        requestAnimationFrame(syncOverlayPosition);
                    }
                }
            },
            { immediate: false }
        );

        ctx.storage.onChange(({ key }) => {
            syncWorkerSettings();
            if ((key === 'ocr_sample_interval_ms' || key === null) && translateState === 'running') {
                getActiveStreamWorker()?.postMessage({
                    type: 'toggle-ocr',
                    enabled: true,
                    interval: getSampleIntervalMs(),
                });
            }
        });

        window.addEventListener('resize', syncOverlayPosition, { signal: ctx.signal });
        for (const evt of [
            'fullscreenchange',
            'webkitfullscreenchange',
            'mozfullscreenchange',
            'MSFullscreenChange',
        ]) {
            document.addEventListener(evt, () => requestAnimationFrame(syncOverlayPosition), {
                signal: ctx.signal,
            });
        }

        let canvasResizeObserver = null;
        const remoteCanvas = ctx.screen.getRemoteCanvas();
        if (remoteCanvas && typeof ResizeObserver !== 'undefined') {
            canvasResizeObserver = new ResizeObserver(() => syncOverlayPosition());
            canvasResizeObserver.observe(remoteCanvas);
        }

        // 注册服务供其他插件调用
        ctx.services.register('ocr-translate:start', () => {
            const { translate_llm_endpoint, translate_llm_model } = getTranslatorSettings();
            if (!translate_llm_endpoint || !translate_llm_model) return false;
            startRegionSelection();
            return true;
        });
        ctx.services.register('ocr-translate:stop', () => stopTranslation(false));

        ctx.onCleanup(() => {
            canvasResizeObserver?.disconnect();
            canvasResizeObserver = null;
            stopTranslation(false);
            if (ocrWorker) {
                ocrWorker.terminate();
                ocrWorker = null;
            }
            boundStreamWorker = null;
        });
    },
});