import { getRemoteCanvas, PointerLocked } from '../screen.js';
import { NormalizeCoords } from './coordinate.js';
import { SendPacket } from '../connection.js';
import { UHIDMouseEnabled, GSTrackpadEnabled } from './state.js';

const TYPE_TOUCH = 0x02;

export const INPUT_ACTION = {
    DOWN: 0,
    UP: 1,
    MOVE: 2,
    CANCEL: 3,
};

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
    SendPacket(createTouchPacket(action, ptrId, x, y, pressure, buttons));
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