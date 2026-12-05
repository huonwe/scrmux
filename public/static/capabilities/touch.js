import { getRemoteCanvas, PointerLocked } from '../screen.js';
import { NormalizeCoords } from './coordinate.js';
import { SendPacket, RemoteCapabilities } from '../connection.js';
import { UHIDMouseEnabled, GSTrackpadEnabled } from './state.js';

const TYPE_TOUCH = 0x02;

export const INPUT_ACTION = {
    DOWN: 0,
    UP: 1,
    MOVE: 2,
    CANCEL: 3,
    HOVER: 4,
};

// 记录每根手指的按下状态与延迟抬起定时器（支持多点触控并发）
const touchHoldState = new Map(); // ptrId -> { downTime: number, upTimer: number | null }

const WIN_HOVER_PRE_DELAY_MS = 16; // Hover 到 Down 的预热间隔（约 1 帧）
const WIN_MIN_HOLD_MS = 45;        // 最小按压保持时间（约 2~3 帧），防止快速轻点被吞

let pendingMoveEvents = new Map(); // pointerId -> { x, y, pressure }
let rafScheduled = false;

function scheduleMoveSend() {
    if (!rafScheduled && pendingMoveEvents.size > 0) {
        rafScheduled = true;
        requestAnimationFrame(() => {
            rafScheduled = false;
            pendingMoveEvents.forEach((data, pointerId) => {
                sendTouchEvent(INPUT_ACTION.MOVE, pointerId, data.x, data.y, data.pressure, 1);
            });
            pendingMoveEvents.clear();
        });
    }
}

function getTouchPressure(touch) {
    const force = typeof touch.force === 'number' && touch.force > 0 ? touch.force : 1.0;
    return Math.max(0, Math.min(65535, Math.round(force * 65535)));
}

let activeMousePointer = null;
const activeTouches = new Map();   // touch.identifier -> pointerId (0~9)
const lastValidCoords = new Map(); // pointerId -> { x, y }

// 分配一个当前未被占用的 pointerId (0~9)，避免 touch.identifier 递增后 % 10 冲突
function allocatePointerId(identifier) {
    const used = new Set(activeTouches.values());
    for (let id = 0; id < 10; id++) {
        if (!used.has(id)) return id;
    }
    return identifier % 10;
}

function initTouchInput() {
    const canvas = getRemoteCanvas();
    if (!canvas) return;

    // ========== 1. 鼠标模拟单点触控 ==========
    canvas.addEventListener('mousedown', (event) => {
        if (PointerLocked() || UHIDMouseEnabled()) return;
        if (event.button !== 0) return;

        const coords = NormalizeCoords(event.clientX, event.clientY);
        if (!coords) return;

        activeMousePointer = 0;
        lastValidCoords.set(0, coords);
        sendTouchEvent(INPUT_ACTION.DOWN, 0, coords.x, coords.y, 65535, 1);
    });

    canvas.addEventListener('mousemove', (event) => {
        if (PointerLocked() || UHIDMouseEnabled()) return;
        if (activeMousePointer !== null && (event.buttons & 1)) {
            const coords = NormalizeCoords(event.clientX, event.clientY);
            if (coords) {
                lastValidCoords.set(0, coords);
                pendingMoveEvents.set(0, { ...coords, pressure: 65535 });
                scheduleMoveSend();
            }
        }
    });

    // 绑在 window 上，确保拖出画布甚至拖出浏览器窗口外松开左键也能正常释放
    window.addEventListener('mouseup', (event) => {
        if (event.button !== 0 || activeMousePointer === null) return;

        pendingMoveEvents.delete(0);
        const coords = NormalizeCoords(event.clientX, event.clientY) || lastValidCoords.get(0);
        if (coords) {
            sendTouchEvent(INPUT_ACTION.UP, 0, coords.x, coords.y, 0, 0);
        }
        lastValidCoords.delete(0);
        activeMousePointer = null;
    });

    // ========== 2. 触屏多点触控 ==========
    canvas.addEventListener('touchstart', (event) => {
        if (GSTrackpadEnabled()) return;
        if (event.cancelable) event.preventDefault();

        for (let i = 0; i < event.changedTouches.length; i++) {
            const touch = event.changedTouches[i];
            const coords = NormalizeCoords(touch.clientX, touch.clientY);
            // 只有落点在有效画面内才建立触摸会话，避免脏状态
            if (!coords) continue;

            const pointerId = allocatePointerId(touch.identifier);
            activeTouches.set(touch.identifier, pointerId);
            lastValidCoords.set(pointerId, coords);

            const pressure = getTouchPressure(touch);
            sendTouchEvent(INPUT_ACTION.DOWN, pointerId, coords.x, coords.y, pressure, 1);
        }
    }, { passive: false });

    canvas.addEventListener('touchmove', (event) => {
        if (GSTrackpadEnabled()) return;
        if (event.cancelable) event.preventDefault();

        for (let i = 0; i < event.changedTouches.length; i++) {
            const touch = event.changedTouches[i];
            const pointerId = activeTouches.get(touch.identifier);
            if (pointerId === undefined) continue;

            const coords = NormalizeCoords(touch.clientX, touch.clientY);
            if (coords) {
                lastValidCoords.set(pointerId, coords);
                const pressure = getTouchPressure(touch);
                pendingMoveEvents.set(pointerId, { ...coords, pressure });
            }
        }
        scheduleMoveSend();
    }, { passive: false });

    const handleTouchRelease = (event, action) => {
        let handled = false;
        for (let i = 0; i < event.changedTouches.length; i++) {
            const touch = event.changedTouches[i];
            const pointerId = activeTouches.get(touch.identifier);
            if (pointerId === undefined) continue;

            handled = true;
            pendingMoveEvents.delete(pointerId);

            const coords = NormalizeCoords(touch.clientX, touch.clientY) || lastValidCoords.get(pointerId);
            if (coords) {
                sendTouchEvent(action, pointerId, coords.x, coords.y, 0, 0);
            }
            lastValidCoords.delete(pointerId);
            activeTouches.delete(touch.identifier);
        }
        if (handled && event.cancelable) {
            event.preventDefault();
        }
    };

    canvas.addEventListener('touchend', (event) => {
        handleTouchRelease(event, INPUT_ACTION.UP);
    }, { passive: false });

    canvas.addEventListener('touchcancel', (event) => {
        handleTouchRelease(event, INPUT_ACTION.CANCEL);
    }, { passive: false });

    // 切后台/失去焦点时强制释放所有按住的手指或鼠标，防止卡触
    window.addEventListener('blur', () => {
        pendingMoveEvents.clear();
        if (activeMousePointer !== null) {
            const coords = lastValidCoords.get(0);
            if (coords) sendTouchEvent(INPUT_ACTION.CANCEL, 0, coords.x, coords.y, 0, 0);
            lastValidCoords.delete(0);
            activeMousePointer = null;
        }
        activeTouches.forEach((pointerId) => {
            const coords = lastValidCoords.get(pointerId);
            if (coords) sendTouchEvent(INPUT_ACTION.CANCEL, pointerId, coords.x, coords.y, 0, 0);
            lastValidCoords.delete(pointerId);
        });
        activeTouches.clear();
    });
}

function sendTouchEvent(action, ptrId, x, y, pressure = 65535, buttons = 1) {
    // 非 Windows 平台直接透传
    // console.log("cap:", RemoteCapabilities());
    if (!RemoteCapabilities()?.is_windows) {
        SendPacket(createTouchPacket(action, ptrId, x, y, pressure, buttons));
        return;
    }

    // ========== Windows DirectTouch 增强逻辑 ==========
    if (action === INPUT_ACTION.DOWN) {
        // 清理该手指可能残留的旧定时器
        const prev = touchHoldState.get(ptrId);
        if (prev?.upTimer) clearTimeout(prev.upTimer);

        const state = { downTime: performance.now(), upTimer: null, downSent: false };
        touchHoldState.set(ptrId, state);

        // 1. 先发送 HOVER 让目标控件获得焦点（如果后端暂未映射 HOVER，可注释掉这行，直接发 DOWN）
        SendPacket(createTouchPacket(INPUT_ACTION.HOVER, ptrId, x, y, 0, 0));
        // console.log(`Sent HOVER for pointerId ${ptrId} at (${x}, ${y})`);
        // 2. 延迟 1 帧后发送真正的触摸 DOWN
        setTimeout(() => {
            if (touchHoldState.get(ptrId) !== state) return;
            state.downSent = true;
            state.downTime = performance.now();
            // console.log(`Sent DOWN for pointerId ${ptrId} at (${x}, ${y})`);
            SendPacket(createTouchPacket(INPUT_ACTION.DOWN, ptrId, x, y, pressure, buttons));
        }, WIN_HOVER_PRE_DELAY_MS);
        return;
    }

    if (action === INPUT_ACTION.MOVE) {
        const state = touchHoldState.get(ptrId);
        // 还在等 Hover -> Down 的 16ms 期间，发 Hover 移动；已按下则发正常 Touch Move
        if (state && !state.downSent) {
            SendPacket(createTouchPacket(INPUT_ACTION.HOVER, ptrId, x, y, 0, 0));
            // console.log(`Sent HOVER MOVE for pointerId ${ptrId} at (${x}, ${y})`);
        } else {
            SendPacket(createTouchPacket(INPUT_ACTION.MOVE, ptrId, x, y, pressure, buttons));
            // console.log(`Sent MOVE for pointerId ${ptrId} at (${x}, ${y})`);
        }
        return;
    }

    if (action === INPUT_ACTION.UP || action === INPUT_ACTION.CANCEL) {
        const state = touchHoldState.get(ptrId);
        if (!state) {
            // console.log(`Sent ${action === INPUT_ACTION.UP ? 'UP' : 'CANCEL'} for pointerId ${ptrId} at (${x}, ${y})`);
            SendPacket(createTouchPacket(action, ptrId, x, y, 0, 0));
            return;
        }

        const sendRelease = () => {
            touchHoldState.delete(ptrId);
            // console.log(`Sent ${action === INPUT_ACTION.UP ? 'UP' : 'CANCEL'} for pointerId ${ptrId} at (${x}, ${y})`);
            SendPacket(createTouchPacket(action, ptrId, x, y, 0, 0));
        };

        // 如果 DOWN 还没发出（极快点击 < 16ms），等 DOWN 发出后再保持 MIN_HOLD_MS 抬起
        if (!state.downSent) {
            state.upTimer = setTimeout(sendRelease, WIN_HOVER_PRE_DELAY_MS + WIN_MIN_HOLD_MS);
            return;
        }

        // 计算已按住的时长，不足 WIN_MIN_HOLD_MS 则补足延迟后再发 UP
        const elapsed = performance.now() - state.downTime;
        const remaining = WIN_MIN_HOLD_MS - elapsed;

        if (remaining > 0) {
            state.upTimer = setTimeout(sendRelease, remaining);
        } else {
            // 长按或拖拽场景，已经超过 45ms，零延迟立即释放
            sendRelease();
        }
    }
}

function createTouchPacket(action, ptrId, x, y, pressure = 65535, buttons = 1) {
    const buffer = new ArrayBuffer(10);
    const view = new DataView(buffer);
    view.setUint8(0, TYPE_TOUCH);
    view.setUint8(1, action);
    view.setUint8(2, ptrId);
    view.setUint16(3, x);
    view.setUint16(5, y);
    view.setUint16(7, pressure);
    view.setUint8(9, buttons);
    return buffer;
}

initTouchInput();