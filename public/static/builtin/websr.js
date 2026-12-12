// /static/builtin/websr.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import { syncInputSurfaceBounds } from '../screen.js';
const WEBSR_ICON_PATH =
    'm12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2zm7 13 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z';

const WORKER_URL = new URL('../websr/worker.js', import.meta.url);

export const WEBSR_TOOLBAR_BUTTONS = [
    {
        id: 'websrToggleButton',
        title: 'Super Resolution',
        titleKey: 'super_resolution',
        iconPath: WEBSR_ICON_PATH,
        toggle: true,
    },
];

export default definePlugin({
    id: 'scrmux.builtin.websr',
    name: 'WebSR Super Resolution',
    version: '1.0.0',
    description: 'Real-time WebGPU neural video upscaling for remote streams.',
    author: 'scrmux',
    scope: 'global',
    iconPath: WEBSR_ICON_PATH,
    permissions: [PERMISSIONS.UI_TOOLBAR, PERMISSIONS.SCREEN_READ, PERMISSIONS.SYSTEM],
    toolbarButtons: WEBSR_TOOLBAR_BUTTONS,

    setup(ctx) {
        let websrWorker = null;
        let boundStreamWorker = null;
        let renderGeneration = 0;
        let isReady = false;
        let isEnabled = false;
        let isShowingOutput = false;
        let fadeTimer = null;
        let outputResolution = null;
        let statisticsEnabled = false;
        let statisticsGeneration = 0;
        let previousStatistics = null;
        let outputFps = null;

        function resetStatistics() {
            statisticsGeneration++;
            previousStatistics = null;
            outputFps = null;
        }

        function getActiveStreamWorker() {
            return ctx.session.getStreamWorker() || null;
        }

        // 初始化双 Canvas 的层叠样式（canvas-sr 在上层纯展示，canvas-2d 在下层接管所有输入事件）
        function ensureCanvasLayers() {
            const container = ctx.screen.getContainer();
            const canvas2d = ctx.screen.getRemoteCanvas();
            const canvasSR = ctx.screen.getSrCanvas();
            if (!container || !canvas2d || !canvasSR) {
                throw new Error('缺少必要的视频容器或双 Canvas 节点');
            }

            if (getComputedStyle(container).position === 'static') {
                container.style.position = 'relative';
            }

            Object.assign(canvas2d.style, {
                position: 'relative',
                zIndex: '0',
                opacity: isShowingOutput ? '0' : '1',
            });

            Object.assign(canvasSR.style, {
                position: 'absolute',
                inset: '0',
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                pointerEvents: 'none',
                zIndex: '1',
                opacity: isShowingOutput ? '1' : '0',
            });
        }

        // 仅在 Worker 崩溃或插件卸载重建时替换已锁定 OffscreenCanvas 上下文的 canvas-sr
        function replaceDeadSrCanvas() {
            const oldSr = ctx.screen.getSrCanvas();
            if (!oldSr) return null;
            const freshSr = oldSr.cloneNode(false);
            oldSr.replaceWith(freshSr);
            return freshSr;
        }

        function bindChannelToStreamWorker(
            streamWorker,
            isInitialInit = false,
            offscreenSR = null,
            initPayload = null
        ) {
            const channel = new MessageChannel();

            if (isInitialInit) {
                websrWorker.postMessage(
                    {
                        type: 'init',
                        canvas: offscreenSR,
                        port: channel.port2,
                        ...initPayload,
                    },
                    [offscreenSR, channel.port2]
                );
            } else {
                websrWorker.postMessage({ type: 'set-source-port', port: channel.port2 }, [channel.port2]);
            }

            streamWorker.postMessage({ type: 'set-sr-port', port: channel.port1 }, [channel.port1]);
            boundStreamWorker = streamWorker;
        }

        function showSrLayer() {
            if (isShowingOutput) return;
            isShowingOutput = true;

            const canvas2d = ctx.screen.getRemoteCanvas();
            const canvasSR = ctx.screen.getSrCanvas();
            if (!canvas2d || !canvasSR) return;

            clearTimeout(fadeTimer);
            canvasSR.style.transition = 'opacity 180ms ease';
            canvasSR.style.opacity = '1';

            fadeTimer = setTimeout(() => {
                const current2d = ctx.screen.getRemoteCanvas();
                if (isShowingOutput && current2d) {
                    current2d.style.opacity = '0';
                }
            }, 190);
        }

        function show2dLayer() {
            isShowingOutput = false;
            outputResolution = null;
            resetStatistics();
            clearTimeout(fadeTimer);

            const canvas2d = ctx.screen.getRemoteCanvas();
            const canvasSR = ctx.screen.getSrCanvas();
            if (canvas2d) {
                canvas2d.style.transition = 'none';
                canvas2d.style.opacity = '1';
            }
            if (canvasSR) {
                canvasSR.style.transition = 'opacity 150ms ease';
                canvasSR.style.opacity = '0';
            }
        }

        const button = ctx.ui.addButton({
            id: 'websrToggleButton',
            onClick: async () => {
                if (isEnabled) {
                    disableUpscaling();
                    return;
                }

                button.disabled = true;
                try {
                    await enableUpscaling();
                } catch (error) {
                    console.error('[websr] Failed to enable WebSR:', error);
                } finally {
                    button.disabled = false;
                }
            },
        });
        button.setAttribute('aria-pressed', 'false');

        function updateToggleButton(active) {
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        }

        function handleFatalError(error) {
            console.error('[websr] Rendering failed:', error);
            renderGeneration++;
            isEnabled = false;
            isReady = false;
            boundStreamWorker = null;

            getActiveStreamWorker()?.postMessage({ type: 'toggle-sr', enabled: false });

            if (websrWorker) {
                websrWorker.terminate();
                websrWorker = null;
            }
            replaceDeadSrCanvas();
            show2dLayer();
            updateToggleButton(false);
            ctx.ui.toast(`超分辨率失败: ${error.message || error}`, 3000);
        }

        async function enableUpscaling() {
            const streamWorker = getActiveStreamWorker();
            if (!streamWorker) {
                throw new Error('视频流工作线程尚未就绪');
            }

            const { width: resolution_width, height: resolution_height } = ctx.screen.getVideoResolution() || {};
            if (!resolution_width || !resolution_height) {
                throw new Error('请等待视频画面加载后再开启超分辨率');
            }

            if (!('transferControlToOffscreen' in HTMLCanvasElement.prototype)) {
                throw new Error('当前浏览器不支持 OffscreenCanvas');
            }
            
            ensureCanvasLayers();
            const generation = ++renderGeneration;
            isEnabled = true;
            isShowingOutput = false;

            const attachWorkerHandlers = (targetWorker, onReadyResolve, onReadyReject) => {
                targetWorker.onmessage = (event) => {
                    const { type, message, width, height } = event.data;
                    if (generation !== renderGeneration || !isEnabled) return;

                    if (type === 'ready') {
                        isReady = true;
                        onReadyResolve?.();
                    } else if (type === 'done') {
                        if (!width || !height) {
                            handleFatalError(new Error('WebSR 输出画布为空'));
                            return;
                        }
                        outputResolution = { width, height };
                        showSrLayer();
                        ctx.screen.syncInputSurfaceBounds();
                    } else if (
                        type === 'statistics' &&
                        statisticsEnabled &&
                        event.data.generation === statisticsGeneration &&
                        isShowingOutput
                    ) {
                        const { frames, timestamp } = event.data;
                        if (
                            previousStatistics &&
                            timestamp > previousStatistics.timestamp &&
                            frames >= previousStatistics.frames
                        ) {
                            outputFps =
                                ((frames - previousStatistics.frames) * 1000) /
                                (timestamp - previousStatistics.timestamp);
                        }
                        previousStatistics = { frames, timestamp };
                    } else if (type === 'error') {
                        const err = new Error(message || 'Unknown WebSR worker error');
                        if (!isReady) onReadyReject?.(err);
                        else handleFatalError(err);
                    }
                };

                targetWorker.onerror = (event) => {
                    const err = new Error(event.message || 'WebSR worker crashed');
                    if (!isReady) onReadyReject?.(err);
                    else handleFatalError(err);
                };
            };

            try {
                if (!websrWorker) {
                    isReady = false;
                    const srCanvas = ctx.screen.getSrCanvas();
                    const offscreenSR = srCanvas.transferControlToOffscreen();

                    websrWorker = new Worker(WORKER_URL, { type: 'module' });

                    await new Promise((resolve, reject) => {
                        attachWorkerHandlers(websrWorker, resolve, reject);
                        bindChannelToStreamWorker(streamWorker, true, offscreenSR, {
                            resolution_width,
                            resolution_height,
                        });
                    });
                } else {
                    attachWorkerHandlers(websrWorker, null, null);
                    if (boundStreamWorker !== streamWorker) {
                        bindChannelToStreamWorker(streamWorker, false);
                    }
                }

                if (generation !== renderGeneration || !isEnabled) return;

                streamWorker.postMessage({ type: 'toggle-sr', enabled: true });
                updateToggleButton(true);
            } catch (error) {
                if (generation === renderGeneration) {
                    handleFatalError(error);
                }
                throw error;
            }
        }

        function disableUpscaling() {
            renderGeneration++;
            isEnabled = false;

            getActiveStreamWorker()?.postMessage({ type: 'toggle-sr', enabled: false });
            websrWorker?.postMessage({ type: 'reset' });

            show2dLayer();
            updateToggleButton(false);
        }

        // 1. 监听会话状态流转，重连创建新 streamWorker 时自动重绑通道并延续超分状态
        ctx.session.onStateChange(
            ({ state }) => {
                if (state === 'idle') {
                    boundStreamWorker = null;
                    show2dLayer();
                    return;
                }

                if (state === 'streaming') {
                    const newStreamWorker = getActiveStreamWorker();
                    if (!websrWorker || !isReady || !newStreamWorker) return;

                    if (boundStreamWorker !== newStreamWorker) {
                        bindChannelToStreamWorker(newStreamWorker, false);
                    }
                    if (isEnabled) {
                        ensureCanvasLayers();
                        isShowingOutput = false;
                        outputResolution = null;
                        resetStatistics();
                        websrWorker.postMessage({ type: 'reset' });
                        newStreamWorker.postMessage({ type: 'toggle-sr', enabled: true });
                    }
                }
            },
            { immediate: false }
        );

        // 2. 注册超分统计服务供 statistics 插件查询
        ctx.services.register('websr:getStats', () => ({
            fps: outputResolution ? outputFps : null,
            outputResolution,
        }));

        ctx.services.register('websr:setStatsEnabled', (enabled) => {
            statisticsEnabled = Boolean(enabled);
            resetStatistics();
        });

        ctx.services.register('websr:requestStats', () => {
            if (statisticsEnabled && isEnabled && isShowingOutput && websrWorker) {
                websrWorker.postMessage({
                    type: 'get-statistics',
                    generation: statisticsGeneration,
                });
            }
        });

        // 3. 插件禁用/卸载清理
        ctx.onCleanup(() => {
            renderGeneration++;
            isEnabled = false;
            isReady = false;
            boundStreamWorker = null;
            clearTimeout(fadeTimer);

            getActiveStreamWorker()?.postMessage({ type: 'toggle-sr', enabled: false });
            if (websrWorker) {
                websrWorker.terminate();
                websrWorker = null;
                replaceDeadSrCanvas();
            }
            show2dLayer();
        });
    },
});