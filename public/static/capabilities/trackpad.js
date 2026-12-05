import { addControlButton, getRemoteCanvas } from '../screen.js';
import { ShowToast } from '../screen.js';
import { NormalizeCoords } from './coordinate.js';
import { SendPacket } from '../connection.js';
import { SendCtrlKey } from './keyboard.js';
import { GSTrackpadEnabled, toggleGSTrackpad } from './state.js';
import i18n from '../i18n.js';

const TYPE_MOUSE = 0x01;

export const INPUT_ACTION = {
    DOWN:   0,
    UP:     1,
    MOVE:   2,
    CANCEL: 3, // 断触/切后台/来电中断时释放手指，防止卡死
};

// =========================================================================
// 1. GameStream Trackpad (Default) & Touch Screen (Toggleable)
// =========================================================================

function sendMousePacket(action, dx, dy, buttons, wheelX, wheelY) {
    const buf = new ArrayBuffer(18);
    const v = new DataView(buf);
    v.setUint8(0, TYPE_MOUSE);
    v.setUint8(1, action);
    v.setInt32(2, Math.round(dx), false);
    v.setInt32(6, Math.round(dy), false);
    v.setUint32(10, buttons >>> 0, false);
    v.setInt16(14, Math.round(wheelX), false);
    v.setInt16(16, Math.round(wheelY), false);
    // console.log("[gamestream] sending mouse packet:", { action, dx, dy, buttons, wheelX, wheelY });
    SendPacket(buf);
}

function initGameStreamTrackpad() {
    const canvas = getRemoteCanvas();
    if (!canvas) return;

    const TRACKPAD_SENSITIVITY = 1.5;
    const DOUBLE_TAP_WINDOW_MS = 280;
    const DOUBLE_TAP_MAX_DIST = 40;
    const TWO_FINGER_LOCK_THRESHOLD = 10; // 区分“双指滚动”与“双指缩放”的判定阈值(px)
    const PINCH_SENSITIVITY = 18;         // 缩放灵敏度，数值越小缩放越快

    let tpMode = 'idle'; // 'idle' | 'one' | 'two'
    let twoFingerIntent = 'undecided'; // 'undecided' | 'scroll' | 'pinch'
    let tpStartTime = 0;
    let tpMovedDist = 0;
    let tpLastX = 0;
    let tpLastY = 0;
    let tpLastDist = 0;
    let tpAccumX = 0;
    let tpAccumY = 0;
    let tpScrollAccumX = 0;
    let tpScrollAccumY = 0;
    let tpPinchAccum = 0;
    let tpPanTotal = 0;
    let tpPinchTotal = 0;

    // 双击按住拖拽 & Ctrl 键状态
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let isLeftDragging = false;
    let isCtrlHeld = false;

    const releaseLeftDrag = () => {
        if (isLeftDragging) {
            isLeftDragging = false;
            sendMousePacket(INPUT_ACTION.UP, 0, 0, 1, 0, 0);
        }
    };

    const setCtrlHeld = (held) => {
        if (isCtrlHeld !== held) {
            isCtrlHeld = held;
            SendCtrlKey(held);
        }
    };

    const getTwoFingerMetrics = (touches) => {
        const dx = touches[1].clientX - touches[0].clientX;
        const dy = touches[1].clientY - touches[0].clientY;
        return {
            x: (touches[0].clientX + touches[1].clientX) / 2,
            y: (touches[0].clientY + touches[1].clientY) / 2,
            dist: Math.hypot(dx, dy),
        };
    };

    canvas.addEventListener('touchstart', (e) => {
        if (!GSTrackpadEnabled()) return;
        if (e.cancelable) e.preventDefault();

        const now = Date.now();

        if (e.touches.length === 1) {
            setCtrlHeld(false);
            const x = e.touches[0].clientX;
            const y = e.touches[0].clientY;

            tpMode = 'one';
            tpStartTime = now;
            tpMovedDist = 0;
            tpAccumX = 0;
            tpAccumY = 0;
            tpLastX = x;
            tpLastY = y;

            const distFromLastTap = Math.hypot(x - lastTapX, y - lastTapY);
            if (now - lastTapTime <= DOUBLE_TAP_WINDOW_MS && distFromLastTap <= DOUBLE_TAP_MAX_DIST) {
                lastTapTime = 0;
                isLeftDragging = true;
                sendMousePacket(INPUT_ACTION.DOWN, 0, 0, 1, 0, 0);
            }
        } else if (e.touches.length === 2) {
            releaseLeftDrag();
            lastTapTime = 0;

            tpMode = 'two';
            twoFingerIntent = 'undecided';
            tpStartTime = now;
            tpMovedDist = 0;
            tpScrollAccumX = 0;
            tpScrollAccumY = 0;
            tpPinchAccum = 0;
            tpPanTotal = 0;
            tpPinchTotal = 0;

            const m = getTwoFingerMetrics(e.touches);
            tpLastX = m.x;
            tpLastY = m.y;
            tpLastDist = m.dist;
        }
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
        if (!GSTrackpadEnabled()) return;
        if (e.cancelable) e.preventDefault();

        if (tpMode === 'one' && e.touches.length === 1) {
            const dx = e.touches[0].clientX - tpLastX;
            const dy = e.touches[0].clientY - tpLastY;
            tpLastX = e.touches[0].clientX;
            tpLastY = e.touches[0].clientY;
            tpMovedDist += Math.hypot(dx, dy);

            tpAccumX += dx * TRACKPAD_SENSITIVITY;
            tpAccumY += dy * TRACKPAD_SENSITIVITY;
            const sendX = Math.trunc(tpAccumX);
            const sendY = Math.trunc(tpAccumY);
            if (sendX !== 0 || sendY !== 0) {
                tpAccumX -= sendX;
                tpAccumY -= sendY;
                const buttons = isLeftDragging ? 1 : 0;
                sendMousePacket(INPUT_ACTION.MOVE, sendX, sendY, buttons, 0, 0);
            }
        } else if (tpMode === 'two' && e.touches.length >= 2) {
            const m = getTwoFingerMetrics(e.touches);
            const dx = m.x - tpLastX;
            const dy = m.y - tpLastY;
            const dDist = m.dist - tpLastDist; // > 0 为双指张开(放大)，< 0 为双指捏合(缩小)

            tpLastX = m.x;
            tpLastY = m.y;
            tpLastDist = m.dist;

            const panStep = Math.hypot(dx, dy);
            tpMovedDist += panStep;
            tpPanTotal += panStep;
            tpPinchTotal += Math.abs(dDist);

            // 1. 尚未锁定意图时，根据累计位移判断是“同向滚动”还是“双指缩放”
            if (twoFingerIntent === 'undecided') {
                if (tpPinchTotal > TWO_FINGER_LOCK_THRESHOLD && tpPinchTotal > tpPanTotal) {
                    twoFingerIntent = 'pinch';
                    setCtrlHeld(true); // 进入缩放模式，按下 Ctrl
                } else if (tpPanTotal > TWO_FINGER_LOCK_THRESHOLD) {
                    twoFingerIntent = 'scroll';
                }
            }

            // 2. 执行对应的滚动或缩放
            if (twoFingerIntent === 'pinch') {
                tpPinchAccum -= dDist / PINCH_SENSITIVITY; // 缩放方向
                const zoomStep = Math.trunc(tpPinchAccum);
                if (zoomStep !== 0) {
                    tpPinchAccum -= zoomStep;
                    // 张开(zoomStep > 0)发送向上滚轮，在 Ctrl 按住时即触发放大
                    sendMousePacket(INPUT_ACTION.MOVE, 0, 0, 0, 0, zoomStep);
                }
            } else if (twoFingerIntent === 'scroll') {
                tpScrollAccumX += dx / 24;
                tpScrollAccumY -= dy / 24; // 已保持你上一轮要求的 Y 轴反向滚动
                const sx = Math.trunc(tpScrollAccumX);
                const sy = Math.trunc(tpScrollAccumY);
                if (sx !== 0 || sy !== 0) {
                    tpScrollAccumX -= sx;
                    tpScrollAccumY -= sy;
                    sendMousePacket(INPUT_ACTION.MOVE, 0, 0, 0, sx, sy);
                }
            }
        }
    }, { passive: false });

    const endTrackpad = (e) => {
        if (!GSTrackpadEnabled()) return;
        if (e.cancelable) e.preventDefault();

        const now = Date.now();
        const elapsed = now - tpStartTime;

        if (e.touches.length === 0) {
            setCtrlHeld(false); // 无论如何，手指全离开时必须确保释放 Ctrl

            if (isLeftDragging) {
                releaseLeftDrag();
            } else if (tpMode === 'one' && elapsed < 250 && tpMovedDist < 8) {
                sendMousePacket(INPUT_ACTION.DOWN, 0, 0, 1, 0, 0);
                sendMousePacket(INPUT_ACTION.UP, 0, 0, 1, 0, 0);
                lastTapTime = now;
                lastTapX = tpLastX;
                lastTapY = tpLastY;
            } else if (tpMode === 'two' && twoFingerIntent === 'undecided' && elapsed < 300 && tpMovedDist < 12) {
                // 未触发滚动或缩放的双指轻触 -> 鼠标右键
                lastTapTime = 0;
                sendMousePacket(INPUT_ACTION.DOWN, 0, 0, 2, 0, 0);
                sendMousePacket(INPUT_ACTION.UP, 0, 0, 2, 0, 0);
            }
            tpMode = 'idle';
            twoFingerIntent = 'undecided';
        }
    };

    canvas.addEventListener('touchend', endTrackpad, { passive: false });
    canvas.addEventListener('touchcancel', endTrackpad, { passive: false });

    window.addEventListener('blur', () => {
        releaseLeftDrag();
        setCtrlHeld(false);
        lastTapTime = 0;
        tpMode = 'idle';
        twoFingerIntent = 'undecided';
    });
}
initGameStreamTrackpad();

// =========================================================================
// 2. Toolbar Controls
// =========================================================================

function toggleTrackpad() {
    toggleGSTrackpad();
    const btn = document.getElementById('gamestreamTrackpadToggleBtn');
    if (btn) btn.classList.toggle('active', GSTrackpadEnabled());
    ShowToast(
        GSTrackpadEnabled()
            ? (i18n.t('gamestream_trackpad_on') || '触摸板模式已开启')
            : (i18n.t('gamestream_trackpad_off') || '触摸板模式已关闭'),
        1500
    );
}

// 触摸板切换按钮
addControlButton(
    'gamestreamTrackpadToggleBtn',
    'Trackpad',
    'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 11H4V6h16v9zM4 18v-1h7v1H4zm9 0v-1h7v1h-7z'
).addEventListener('click', toggleTrackpad);

// 默认开启
toggleTrackpad();