import { ShowToast, getRemoteCanvas, getSrCanvas, getCanvasContainer } from '/static/screen.js';
import { CurrentVideoResolution, GetStreamWorker } from '/static/connection.js';

let websrWorker = null;
let boundStreamWorker = null; // 记录当前绑定 MessageChannel 的 streamWorker 实例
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

export function CurrentSROutputResolution() {
    return outputResolution;
}

export function CurrentSRFps() {
    return outputResolution ? outputFps : null;
}

function resetStatistics() {
    statisticsGeneration++;
    previousStatistics = null;
    outputFps = null;
}

export function SetSRStatisticsEnabled(enabled) {
    statisticsEnabled = enabled;
    resetStatistics();
}

export function RequestSRStatistics() {
    if (statisticsEnabled && isEnabled && isShowingOutput && websrWorker) {
        websrWorker.postMessage({ type: 'get-statistics', generation: statisticsGeneration });
    }
}

function getActiveStreamWorker() {
    return (typeof GetStreamWorker === 'function' ? GetStreamWorker() : null);
}

// 初始化双 Canvas 的基础层叠样式（canvas-sr 在上层纯展示，canvas-2d 在下层接管所有鼠标事件）
function ensureCanvasLayers() {
    const container = getCanvasContainer();
    const canvas2d = getRemoteCanvas();
    const canvasSR = getSrCanvas();
    if (!container || !canvas2d || !canvasSR) {
        throw new Error('缺少必要的视频容器或双 Canvas 节点');
    }

    if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
    }

    Object.assign(canvas2d.style, {
        position: 'relative',
        zIndex: '0',
        opacity: isShowingOutput ? '0' : '1'
    });

    Object.assign(canvasSR.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        objectFit: 'contain',
        pointerEvents: 'none', // 鼠标/触控事件全部穿透给下层的 canvas-2d
        zIndex: '1',
        opacity: isShowingOutput ? '1' : '0'
    });
}

// 仅在 Worker 崩溃重建时调用：替换已锁定上下文的 canvas-sr
function replaceDeadSrCanvas() {
    const oldSr = getSrCanvas();
    if (!oldSr) return null;
    const freshSr = oldSr.cloneNode(false);
    oldSr.replaceWith(freshSr);
    return freshSr;
}

// 建立或重新绑定 streamWorker <-> websrWorker 的直连通道
function bindChannelToStreamWorker(streamWorker, isInitialInit = false, offscreenSR = null, initPayload = null) {
    const channel = new MessageChannel();

    if (isInitialInit) {
        websrWorker.postMessage(
            {
                type: 'init',
                canvas: offscreenSR,
                port: channel.port2,
                ...initPayload
            },
            [offscreenSR, channel.port2]
        );
    } else {
        websrWorker.postMessage({ type: 'set-source-port', port: channel.port2 }, [channel.port2]);
    }

    streamWorker.postMessage({ type: 'set-sr-port', port: channel.port1 }, [channel.port1]);
    boundStreamWorker = streamWorker;
}

// 无黑屏切换显示层
function showSrLayer() {
    if (isShowingOutput) return;
    isShowingOutput = true;

    const canvas2d = getRemoteCanvas();
    const canvasSR = getSrCanvas();
    if (!canvas2d || !canvasSR) return;

    clearTimeout(fadeTimer);
    // 1. canvas-2d 保持 opacity: 1 垫底，canvas-sr 在上层平滑淡入
    canvasSR.style.transition = 'opacity 180ms ease';
    canvasSR.style.opacity = '1';

    // 2. 等上层完全不透明后再隐藏底层，避免交叉淡入期间透出背景黑底
    fadeTimer = setTimeout(() => {
        if (isShowingOutput && getRemoteCanvas()) {
            getRemoteCanvas().style.opacity = '0';
        }
    }, 190);
}

function show2dLayer() {
    isShowingOutput = false;
    outputResolution = null;
    resetStatistics();
    clearTimeout(fadeTimer);

    const canvas2d = getRemoteCanvas();
    const canvasSR = getSrCanvas();
    // 立即恢复底层 2D 显示，再淡出上层 SR
    if (canvas2d) {
        canvas2d.style.transition = 'none';
        canvas2d.style.opacity = '1';
    }
    if (canvasSR) {
        canvasSR.style.transition = 'opacity 150ms ease';
        canvasSR.style.opacity = '0';
    }
}

function updateToggleButton(active) {
    const button = document.getElementById('websrToggleButton');
    if (!button) return;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
}

function handleFatalError(error) {
    console.error('WebSR rendering failed:', error);
    renderGeneration++;
    isEnabled = false;
    isReady = false;
    boundStreamWorker = null;

    const streamWorker = getActiveStreamWorker();
    streamWorker?.postMessage({ type: 'toggle-sr', enabled: false });

    if (websrWorker) {
        websrWorker.terminate();
        websrWorker = null;
    }
    // 销毁 Worker 后替换新的 canvas-sr，保证下次点击仍可重新 transferControlToOffscreen
    replaceDeadSrCanvas();
    show2dLayer();
    updateToggleButton(false);
    ShowToast(`超分辨率失败: ${error.message || error}`, 3000);
}

async function enableUpscaling(button) {
    const streamWorker = getActiveStreamWorker();
    if (!streamWorker) {
        throw new Error('视频流工作线程尚未就绪');
    }

    const { width: resolution_width, height: resolution_height } = CurrentVideoResolution() || {};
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

    // 绑定消息监听（首次创建和热重启共用）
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
                // 真正拿到超分首帧后才切换画布，杜绝黑屏
                showSrLayer();
            } else if (type === 'statistics' && statisticsEnabled && event.data.generation === statisticsGeneration && isShowingOutput) {
                const { frames, timestamp } = event.data;
                if (previousStatistics && timestamp > previousStatistics.timestamp && frames >= previousStatistics.frames) {
                    outputFps = (frames - previousStatistics.frames) * 1000 / (timestamp - previousStatistics.timestamp);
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
        // 情况 A：首次启动，初始化 WebSR Worker
        if (!websrWorker) {
            isReady = false;
            const srCanvas = getSrCanvas();
            const offscreenSR = srCanvas.transferControlToOffscreen();

            websrWorker = new Worker(new URL('./websr/worker.js', import.meta.url), {
                type: 'module'
            });

            await new Promise((resolve, reject) => {
                attachWorkerHandlers(websrWorker, resolve, reject);
                bindChannelToStreamWorker(streamWorker, true, offscreenSR, {
                    resolution_width,
                    resolution_height
                });
            });
        } else {
            // 情况 B：热启动（Worker 已常驻），若中途重连换了 streamWorker 则自动重绑端口
            attachWorkerHandlers(websrWorker, null, null);
            if (boundStreamWorker !== streamWorker) {
                bindChannelToStreamWorker(streamWorker, false);
            }
        }

        if (generation !== renderGeneration || !isEnabled) return;

        // 通知 streamWorker 开始向超分端口送帧（画面会在收到首帧 'done' 时自动切过去）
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

    const streamWorker = getActiveStreamWorker();
    streamWorker?.postMessage({ type: 'toggle-sr', enabled: false });

    // 保留 websrWorker 和 WebGPU 上下文，仅清理排队帧并重置首帧通知标志
    websrWorker?.postMessage({ type: 'reset' });

    show2dLayer();
    updateToggleButton(false);
}

// 供 connection.js 在重连创建新的 streamWorker 时调用，保持超分状态无缝延续
export function SyncWebSRWithStreamWorker(newStreamWorker) {
    if (!websrWorker || !isReady || !newStreamWorker) return;
    bindChannelToStreamWorker(newStreamWorker, false);
    if (isEnabled) {
        isShowingOutput = false;
        outputResolution = null;
        resetStatistics();
        websrWorker.postMessage({ type: 'reset' });
        newStreamWorker.postMessage({ type: 'toggle-sr', enabled: true });
    }
}

function createWebSRButton() {
    const controls = document.querySelector('.controls-container');
    if (!controls || document.getElementById('websrToggleButton')) return;

    const button = document.createElement('button');
    button.id = 'websrToggleButton';
    button.className = 'control-btn';
    button.type = 'button';
    button.title = 'Toggle super resolution';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', 'false');
    button.innerHTML = `
        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
            <path d="m12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2zm7 13 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>
        </svg>`;
    button.addEventListener('click', async () => {
        if (isEnabled) {
            disableUpscaling();
            return;
        }

        button.disabled = true;
        try {
            await enableUpscaling(button);
        } catch (error) {
            console.error('Failed to enable WebSR:', error);
        } finally {
            button.disabled = false;
        }
    });
    controls.appendChild(button);
}

createWebSRButton();