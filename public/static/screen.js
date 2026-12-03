const remoteCanvas = document.getElementById('canvas-2d');
const srCanvas = document.getElementById('canvas-sr');
const canvasContainer = document.getElementById('screen-container');

remoteCanvas.style.touchAction = 'none';
remoteCanvas.style.overscrollBehavior = 'none';


export function getRemoteCanvas() {
    return remoteCanvas;
}
export function getSrCanvas() {
    return srCanvas;
}
export function getCanvasContainer() {
    return canvasContainer;
}


// 指针锁定 API (Pointer Lock) - 用于更好的鼠标控制
export function RequestPointerLock() {
    // if (!UHIDMouseEnabled()) return;

    const remoteCanvas = getRemoteCanvas();
    const requestMethod = remoteCanvas.requestPointerLock ||
        remoteCanvas.mozRequestPointerLock ||
        remoteCanvas.webkitRequestPointerLock;

    if (requestMethod) {
        requestMethod.call(remoteCanvas);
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
    return document.pointerLockElement === getRemoteCanvas() ||
        document.mozPointerLockElement === getRemoteCanvas() ||
        document.webkitPointerLockElement === getRemoteCanvas();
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
    console.log(message)
    let toast = document.getElementById('scrmux-toast');

    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'scrmux-toast';

        // 注入样式
        Object.assign(toast.style, {
            position: 'fixed',
            top: '-60px', // 初始位置在屏幕外
            left: '50%',
            transform: 'translateX(-50%)',
            backgroundColor: 'rgba(33, 33, 33, 0.95)',
            color: '#ffffff',
            padding: '12px 24px',
            borderRadius: '8px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
            zIndex: '10000',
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
            gap: '8px'
        });

        document.body.appendChild(toast);
    }

    toast.textContent = message;

    // 显示动画
    requestAnimationFrame(() => {
        toast.style.top = '24px'; // 下滑出现
        toast.style.opacity = '1';
    });

    // 清除旧定时器
    if (toast.timeoutId) {
        clearTimeout(toast.timeoutId);
    }

    // 自动隐藏
    toast.timeoutId = setTimeout(() => {
        toast.style.top = '-60px'; // 上滑消失
        toast.style.opacity = '0';
    }, duration);
}

function getFullscreenElement() {
    return document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement ||
        null;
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

async function syncKeyboardLock(isFullscreen) {
    if (!navigator.keyboard || typeof navigator.keyboard.lock !== 'function') return;
    try {
        if (isFullscreen) {
            await navigator.keyboard.lock(['Escape', 'F11']);
        } else {
            navigator.keyboard.unlock();
        }
    } catch (err) {
        // 非 HTTPS 或部分浏览器策略拒绝时静默忽略
    }
}

function handleFullscreenChange() {
    const isFullscreen = !!getFullscreenElement();

    // 如果你其他地方没有用 JS 动态修改过 canvas 的内联宽高，下面这段样式重置其实可以直接删掉，完全交给 CSS（width: 100%; height: 100%; object-fit: contain）即可；
    // 如果确实有动态修改过，务必同时重置 canvas2D 和 canvasSR：
    // const canvases = [getRemoteCanvas(), getSRCanvas()].filter(Boolean);
    // canvases.forEach(canvas => {
    //     if (isFullscreen) {
    //         // canvas.style.width = '100%';
    //         // canvas.style.height = '100%';
    //         // canvas.style.objectFit = 'contain';
    //     } else {
    //         canvas.style.width = '';
    //         canvas.style.height = '';
    //         canvas.style.objectFit = '';
    //     }
    // });

    syncKeyboardLock(isFullscreen);

    // 等浏览器完成全屏布局重排后再刷新视频区域与触控坐标缓存
    requestAnimationFrame(() => {
        // updateVideoCache();
        window.dispatchEvent(new Event('resize'));
    });
}

export function addControlButton(id, title, path, className = '') {
    const existing = document.getElementById(id);
    if (existing) return existing;

    const controls = document.querySelector('.controls-container');
    if (!controls) throw new Error('Controls container is not available');

    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.className = `control-btn ${className}`.trim();
    button.title = title;
    button.setAttribute('aria-label', title);
    button.innerHTML = `
        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
            <path d="${path}"></path>
        </svg>`;
    controls.appendChild(button);
    return button;
}

export function addControlSeparator() {
    const controls = document.querySelector('.controls-container');
    if (!controls) throw new Error('Controls container is not available');

    const separator = document.createElement('div');
    separator.className = 'separator';
    controls.appendChild(separator);
    return separator;
}

export function addFoldableBtnContainer(id, title, buttons) {
    const existing = document.getElementById(id);
    if (existing) return existing;

    const controls = document.querySelector('.controls-container');
    if (!controls) throw new Error('Controls container is not available');
    if (!buttons.length || new Set(buttons).size !== buttons.length ||
        buttons.some(button => !button || button.tagName !== 'BUTTON' || button.parentElement !== controls)) {
        throw new Error('Foldable controls must be buttons in the controls container');
    }

    const container = document.createElement('div');
    container.id = id;
    container.className = 'foldable-controls';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'control-btn foldable-controls-toggle';
    toggle.title = title;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', `${id}-buttons`);
    toggle.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
        <path d="M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"></path>
    </svg>`;
    const label = document.createElement('span');
    label.className = 'visually-hidden';
    label.textContent = title;
    toggle.appendChild(label);

    const content = document.createElement('div');
    content.id = `${id}-buttons`;
    content.className = 'foldable-controls-buttons';
    content.hidden = true;
    toggle.addEventListener('click', () => {
        content.hidden = !content.hidden;
        toggle.setAttribute('aria-expanded', String(!content.hidden));
    });

    controls.insertBefore(container, buttons[0]);
    container.append(toggle, content);
    content.append(...buttons);
    return container;
}

addControlButton('fullscreen-btn', '全屏', 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z');
document.querySelector('#fullscreen-btn').addEventListener('click', RequestFullScreen)
document.addEventListener('fullscreenchange', handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
document.addEventListener('mozfullscreenchange', handleFullscreenChange);
document.addEventListener('MSFullscreenChange', handleFullscreenChange);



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

