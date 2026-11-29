import { addControlButton, getRemoteCanvas } from '../screen.js';
import { ShowToast } from '../screen.js';
import { NormalizeCoords } from './coordinate.js';
import { SendPacket } from '../connection.js';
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
    let tpMode = 'idle'; // 'idle' | 'one' | 'two'
    let tpStartTime = 0;
    let tpMovedDist = 0;
    let tpLastX = 0;
    let tpLastY = 0;
    let tpAccumX = 0;
    let tpAccumY = 0;
    let tpScrollAccumX = 0;
    let tpScrollAccumY = 0;

    const avgTwoFingers = (touches) => ({
        x: (touches[0].clientX + touches[1].clientX) / 2,
        y: (touches[0].clientY + touches[1].clientY) / 2,
    });

    canvas.addEventListener('touchstart', (e) => {
        if (!GSTrackpadEnabled()) return;
        if (e.cancelable) e.preventDefault();

        if (e.touches.length === 1) {
            tpMode = 'one';
            tpStartTime = Date.now();
            tpMovedDist = 0;
            tpAccumX = 0;
            tpAccumY = 0;
            tpLastX = e.touches[0].clientX;
            tpLastY = e.touches[0].clientY;
        } else if (e.touches.length === 2) {
            tpMode = 'two';
            tpStartTime = Date.now();
            tpMovedDist = 0;
            tpScrollAccumX = 0;
            tpScrollAccumY = 0;
            const avg = avgTwoFingers(e.touches);
            tpLastX = avg.x;
            tpLastY = avg.y;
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
                sendMousePacket(INPUT_ACTION.MOVE, sendX, sendY, 0, 0, 0);
            }
        } else if (tpMode === 'two' && e.touches.length >= 2) {
            const avg = avgTwoFingers(e.touches);
            const dx = avg.x - tpLastX;
            const dy = avg.y - tpLastY;
            tpLastX = avg.x;
            tpLastY = avg.y;
            tpMovedDist += Math.hypot(dx, dy);

            tpScrollAccumX += dx / 24;
            tpScrollAccumY += dy / 24;
            const sx = Math.trunc(tpScrollAccumX);
            const sy = Math.trunc(tpScrollAccumY);
            if (sx !== 0 || sy !== 0) {
                tpScrollAccumX -= sx;
                tpScrollAccumY -= sy;
                sendMousePacket(INPUT_ACTION.MOVE, 0, 0, 0, sx, sy);
            }
        }
    }, { passive: false });

    const endTrackpad = (e) => {
        if (!GSTrackpadEnabled()) return;
        if (e.cancelable) e.preventDefault();

        const elapsed = Date.now() - tpStartTime;
        if (e.touches.length === 0) {
            if (tpMode === 'one' && elapsed < 250 && tpMovedDist < 8) {
                // 单指轻触 -> 鼠标左键
                sendMousePacket(INPUT_ACTION.DOWN, 0, 0, 1, 0, 0);
                sendMousePacket(INPUT_ACTION.UP, 0, 0, 1, 0, 0);
            } else if (tpMode === 'two' && elapsed < 300 && tpMovedDist < 12) {
                // 双指轻触 -> 鼠标右键
                sendMousePacket(INPUT_ACTION.DOWN, 0, 0, 2, 0, 0);
                sendMousePacket(INPUT_ACTION.UP, 0, 0, 2, 0, 0);
            }
            tpMode = 'idle';
        }
    };

    canvas.addEventListener('touchend', endTrackpad, { passive: false });
    canvas.addEventListener('touchcancel', endTrackpad, { passive: false });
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