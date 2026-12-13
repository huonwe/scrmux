import { toolbarManager } from './sdk/toolbar-manager.js';

const remoteCanvas = document.getElementById('canvas-2d');
const srCanvas = document.getElementById('canvas-sr');
const inputSurface = document.getElementById('input-surface');
const canvasContainer = document.getElementById('screen-container');

const toolbarContainer = document.querySelector('.controls-container');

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

// 指针锁定 API (Pointer Lock) - 用于更好的鼠标控制
export function RequestPointerLock() {
    // if (!UHIDMouseEnabled()) return;

    const inputSurface = getInputSurface();
    const requestMethod = inputSurface.requestPointerLock ||
        inputSurface.mozRequestPointerLock ||
        inputSurface.webkitRequestPointerLock;

    if (requestMethod) {
        requestMethod.call(inputSurface);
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


/**
 * 显示顶部 Toast 提示消息
 * @param {string} message 消息文本
 * @param {number} duration 持续时间(ms)
 */
export function ShowToast(message, duration = 1000) {
    console.log(message);
    const host = document.fullscreenElement || document.body;
    let toast = document.getElementById('scrmux-toast');

    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'scrmux-toast';

        Object.assign(toast.style, {
            position: 'fixed',
            top: '-60px',
            left: '50%',
            transform: 'translateX(-50%)',
            backgroundColor: 'rgba(33, 33, 33, 0.95)',
            color: '#ffffff',
            padding: '12px 24px',
            borderRadius: '8px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
            zIndex: '2147483647',
            fontSize: '14px',
            fontWeight: '500',
            pointerEvents: 'none',
            transition: 'top 0.4s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.4s ease',
            opacity: '0',
            whiteSpace: 'nowrap',
            maxWidth: '90%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
        });

        host.appendChild(toast);
        // 触发一次重排，确保首次创建时的下滑过渡动画正常生效
        void toast.offsetHeight;
    } else if (toast.parentElement !== host) {
        host.appendChild(toast);
    }

    toast.style.zIndex = '2147483647';
    toast.textContent = message;

    requestAnimationFrame(() => {
        toast.style.top = '24px';
        toast.style.opacity = '1';
    });

    if (toast.timeoutId) {
        clearTimeout(toast.timeoutId);
    }

    toast.timeoutId = setTimeout(() => {
        toast.style.top = '-60px';
        toast.style.opacity = '0';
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


// 保留 addControlButton 作为宿主内部桥接（system 按钮排在 sep:system 之后）：
const SYSTEM_HOST_BUTTON_IDS = new Set([
    'pluginStoreToggleBtn',
    'toolbarLayoutBtn',
    'fullscreen-btn',
    'OCRTranslateToggleBtn',
    'websrToggleButton',
    'share-btn',

]);


export function addControlButton(id, title, iconPath) {
    return toolbarManager.bindButton(
        'scrmux.host',
        { id, title, iconPath },
        { isSystem: SYSTEM_HOST_BUTTON_IDS.has(id) }
    );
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

