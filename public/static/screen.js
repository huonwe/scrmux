import { toolbarManager } from './sdk/toolbar-manager.js';

const remoteCanvas = document.getElementById('canvas-2d');
const srCanvas = document.getElementById('canvas-sr');
const inputSurface = document.getElementById('input-surface');
const canvasContainer = document.getElementById('screen-container');

const toolbarContainer = document.getElementById('toolbar-container');

remoteCanvas.style.touchAction = 'none';
remoteCanvas.style.overscrollBehavior = 'none';

toolbarManager.attachContainer(toolbarContainer);

export function getRemoteCanvas() {
    return remoteCanvas;
}
export function getSrCanvas() {
    return srCanvas;
}
export function getCanvasContainer() {
    return canvasContainer;
}

// 同步 #input-surface 的几何盒子与当前活跃画布完全重合
export function syncInputSurfaceBounds() {
    if (!canvasContainer || !inputSurface) return;
    const activeCanvas = srCanvas && !srCanvas.hidden ? srCanvas : remoteCanvas;
    if (!activeCanvas) return;

    const containerRect = canvasContainer.getBoundingClientRect();
    const canvasRect = activeCanvas.getBoundingClientRect();

    inputSurface.style.left = `${canvasRect.left - containerRect.left}px`;
    inputSurface.style.top = `${canvasRect.top - containerRect.top}px`;
    inputSurface.style.width = `${canvasRect.width}px`;
    inputSurface.style.height = `${canvasRect.height}px`;
}

// 监听容器与画布尺寸变化自动同步
if (canvasContainer && typeof ResizeObserver !== 'undefined') {
    const surfaceObserver = new ResizeObserver(() => syncInputSurfaceBounds());
    surfaceObserver.observe(canvasContainer);
    if (remoteCanvas) surfaceObserver.observe(remoteCanvas);
    if (srCanvas) surfaceObserver.observe(srCanvas);
}

// 导出给 SDK 使用的输入表面获取器
export function getInputSurface() {
    return inputSurface;
}

// 指针锁定 API (Pointer Lock) - 优先启用无加速原始输入
export function RequestPointerLock() {
    const inputSurface = getInputSurface();
    if (!inputSurface) return;

    if (inputSurface.requestPointerLock) {
        try {
            const result = inputSurface.requestPointerLock({ unadjustedMovement: true });
            // 现代浏览器返回 Promise，捕获不支持时的 reject 并回退
            if (result && typeof result.catch === 'function') {
                result.catch((err) => {
                    if (err?.name === 'NotSupportedError') {
                        const fallback = inputSurface.requestPointerLock();
                        if (fallback && typeof fallback.catch === 'function') {
                            fallback.catch((e) => console.error('Pointer lock failed:', e));
                        }
                    } else {
                        console.error('Pointer lock failed:', err);
                    }
                });
            }
        } catch {
            // 极旧版本浏览器若对 options 参数同步抛错，直接回退
            inputSurface.requestPointerLock();
        }
        return;
    }

    // 旧版带前缀 API 不接受 options 参数
    const legacyMethod =
        inputSurface.mozRequestPointerLock ||
        inputSurface.webkitRequestPointerLock;

    if (legacyMethod) {
        legacyMethod.call(inputSurface);
    }
}

export function ExitPointerLock() {
    const exitMethod = document.exitPointerLock ||
        document.mozExitPointerLock ||
        document.webkitExitPointerLock;

    if (exitMethod) {
        exitMethod.call(document);
    }
}

export function PointerLocked() {
    return document.pointerLockElement === getInputSurface() ||
        document.mozPointerLockElement === getInputSurface() ||
        document.webkitPointerLockElement === getInputSurface();
}

// 这里WebRTC会自动通过RTCP请求关键帧，但我们也可以手动请求
const TYPE_RKF = 0x63; // request key frame

function createRequestKeyFramePacket() {
    const buffer = new ArrayBuffer(2);
    const view = new DataView(buffer);
    view.setUint8(0, TYPE_RKF);
    view.setUint8(1, 0);

    return buffer;
}


const toastQueue = [];
let isShowing = false;
const GAP_DURATION = 200; // 两条消息之间的收起过渡间隔(ms)，建议与 CSS transition 时长一致
const MAX_QUEUE_SIZE = 5; // 队列上限，防止短时间海量消息导致长时间积压

/**
 * 显示顶部 Toast 提示消息（支持队列依次展示）
 * @param {string} message 消息文本
 * @param {number} duration 持续时间(ms)
 */
export function ShowToast(message, duration = 1000) {
    console.log(message);

    // 积压保护：超出上限时丢弃队列中最旧的未展示消息，保留最新动态
    if (toastQueue.length >= MAX_QUEUE_SIZE) {
        toastQueue.shift();
    }

    toastQueue.push({ message, duration });

    if (!isShowing) {
        processQueue();
    }
}

function processQueue() {
    if (toastQueue.length === 0) {
        isShowing = false;
        return;
    }

    isShowing = true;
    const { message, duration } = toastQueue.shift();

    const host = document.fullscreenElement || document.body;
    let toast = document.getElementById('scrmux-toast');

    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'scrmux-toast';
        toast.className = 'scrmux-toast';
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        host.appendChild(toast);
        void toast.offsetHeight;
    } else if (toast.parentElement !== host) {
        host.appendChild(toast);
        void toast.offsetHeight;
    }

    toast.textContent = message;

    requestAnimationFrame(() => {
        toast.classList.add('is-visible');
    });

    setTimeout(() => {
        toast.classList.remove('is-visible');

        // 等待收起动画完成后，再展示下一条
        setTimeout(() => {
            processQueue();
        }, toastQueue.length > 0 ? GAP_DURATION : 0);
    }, duration);
}

export function RequestFullScreen() {
    console.log("Attempting to toggle fullscreen");
    // ⚠️ 关键：必须让包裹两个 canvas 的外层容器进入全屏，不能只让 canvas2D 全屏
    const target = canvasContainer; 
    if (!target) return;

    const requestMethod = target.requestFullscreen ||
        target.webkitRequestFullscreen ||
        target.mozRequestFullScreen ||
        target.msRequestFullscreen;

    if (requestMethod) {
        const ret = requestMethod.call(target);
        if (ret && typeof ret.catch === 'function') {
            ret.catch(err => {
                console.error(`Error attempting to enable full-screen mode: ${err.message} (${err.name})`);
            });
        }
    }
}


let wakeLock = null;

// 申请常亮
async function requestWakeLock() {
    try {
        wakeLock = await navigator.wakeLock.request('screen');
        console.log('Screen Wake Lock is active');

        // 监听释放事件
        wakeLock.addEventListener('release', () => {
            console.log('Screen Wake Lock is released');
        });
    } catch (err) {
        console.error(`${err.name}, ${err.message}`);
    }
}

// 释放常亮
function releaseWakeLock() {
    if (wakeLock !== null) {
        wakeLock.release();
        wakeLock = null;
    }
}

// 当页面不再需要常亮或页面切换到后台时释放
document.addEventListener('visibilitychange', () => {
    if (wakeLock !== null && document.visibilityState === 'visible') {
        requestWakeLock();
    }
    else if (wakeLock !== null && document.visibilityState === 'hidden') {
        releaseWakeLock();
    }
});

