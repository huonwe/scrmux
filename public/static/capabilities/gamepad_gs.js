import { addControlButton } from '../screen.js';
import { SendPacket } from '../connection.js';
const TYPE_GAMEPAD = 0x11;

export const INPUT_ACTION = {
    DOWN:   0,
    UP:     1,
    MOVE:   2,
    CANCEL: 3, // 断触/切后台/来电中断时释放手指，防止卡死
};

// Moonlight / XInput button bitmasks
const GS_BTN = {
    UP: 0x0001,
    DOWN: 0x0002,
    LEFT: 0x0004,
    RIGHT: 0x0008,
    START: 0x0010,
    BACK: 0x0020,
    L3: 0x0040,
    R3: 0x0080,
    LB: 0x0100,
    RB: 0x0200,
    HOME: 0x0400,
    A: 0x1000,
    B: 0x2000,
    X: 0x4000,
    Y: 0x8000,
};

let gsGamepadEnabled = false;
let gsPhysicalRaf = null;
let gsLastPhysicalSig = '';

const gsPadState = {
    controllerNumber: 0,
    activeMask: 0x01,
    buttons: 0,
    lt: 0,
    rt: 0,
    lx: 0,
    ly: 0,
    rx: 0,
    ry: 0,
};

// =========================================================================
// 1. GameStream Gamepad (Virtual Overlay + Physical Gamepad API)
// =========================================================================

function createGamepadPacket(state) {
    const buf = new ArrayBuffer(18);
    const v = new DataView(buf);
    v.setUint8(0, TYPE_GAMEPAD);
    v.setUint8(1, state.controllerNumber & 0x03);
    v.setUint16(2, state.activeMask, false);
    v.setUint32(4, state.buttons >>> 0, false);
    v.setUint8(8, state.lt & 0xFF);
    v.setUint8(9, state.rt & 0xFF);
    v.setInt16(10, state.lx, false);
    v.setInt16(12, state.ly, false);
    v.setInt16(14, state.rx, false);
    v.setInt16(16, state.ry, false);
    return buf;
}

function sendGamepadState() {
    if (!gsGamepadEnabled) return;
    const pkt = createGamepadPacket(gsPadState);
    SendPacket(pkt);
}

function disconnectGamepad() {
    const offState = {
        controllerNumber: 0,
        activeMask: 0,
        buttons: 0,
        lt: 0,
        rt: 0,
        lx: 0,
        ly: 0,
        rx: 0,
        ry: 0,
    };
    SendPacket(createGamepadPacket(offState));
}

function injectGamepadStyles() {
    if (document.getElementById('gs-gamepad-styles')) return;
    const style = document.createElement('style');
    style.id = 'gs-gamepad-styles';
    style.textContent = `
        #gs-virtual-gamepad {
            position: absolute;
            inset: 0;
            pointer-events: none;
            z-index: 25;
            display: flex;
            justify-content: space-between;
            align-items: flex-end;
            padding: 20px 28px;
            user-select: none;
            touch-action: none;
        }
        .gs-pad-group {
            pointer-events: auto;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 14px;
        }
        .gs-pad-row {
            display: flex;
            gap: 10px;
            align-items: center;
        }
        .gs-pad-btn {
            width: 50px;
            height: 50px;
            border-radius: 50%;
            background: rgba(20, 22, 26, 0.65);
            border: 1.5px solid rgba(255, 255, 255, 0.25);
            color: #fff;
            font-size: 13px;
            font-weight: 700;
            display: flex;
            align-items: center;
            justify-content: center;
            backdrop-filter: blur(4px);
            touch-action: none;
        }
        .gs-pad-btn.active {
            background: rgba(168, 199, 250, 0.75);
            color: #062e6f;
            transform: scale(0.94);
        }
        .gs-pad-shoulder {
            width: 64px;
            height: 34px;
            border-radius: 17px;
            font-size: 12px;
        }
        .gs-pad-small {
            width: 54px;
            height: 28px;
            border-radius: 14px;
            font-size: 11px;
        }
        .gs-pad-abxy {
            display: grid;
            grid-template-columns: repeat(3, 46px);
            grid-template-rows: repeat(3, 46px);
            gap: 4px;
            place-items: center;
        }
        .gs-stick-base {
            width: 112px;
            height: 112px;
            border-radius: 50%;
            background: rgba(20, 22, 26, 0.45);
            border: 1.5px solid rgba(255, 255, 255, 0.22);
            position: relative;
            touch-action: none;
        }
        .gs-stick-knob {
            width: 46px;
            height: 46px;
            border-radius: 50%;
            background: rgba(255, 255, 255, 0.45);
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            pointer-events: none;
        }
        .gs-dpad {
            display: grid;
            grid-template-columns: repeat(3, 38px);
            grid-template-rows: repeat(3, 38px);
            gap: 3px;
            place-items: center;
        }
        .gs-dpad .gs-pad-btn {
            width: 38px;
            height: 38px;
            border-radius: 10px;
            font-size: 12px;
        }
    `;
    document.head.appendChild(style);
}

function bindPadButton(el, bit, triggerKey) {
    const down = (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.add('active');
        if (bit) gsPadState.buttons |= bit;
        if (triggerKey) gsPadState[triggerKey] = 255;
        sendGamepadState();
    };
    const up = (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.remove('active');
        if (bit) gsPadState.buttons &= ~bit;
        if (triggerKey) gsPadState[triggerKey] = 0;
        sendGamepadState();
    };
    el.addEventListener('touchstart', down, { passive: false });
    el.addEventListener('touchend', up, { passive: false });
    el.addEventListener('touchcancel', up, { passive: false });
    el.addEventListener('mousedown', down);
    el.addEventListener('mouseup', up);
    el.addEventListener('mouseleave', up);
}

function makePadBtn(label, className, bit, triggerKey) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `gs-pad-btn ${className || ''}`;
    b.textContent = label;
    bindPadButton(b, bit, triggerKey);
    return b;
}

function makeStick(isLeft) {
    const base = document.createElement('div');
    base.className = 'gs-stick-base';
    const knob = document.createElement('div');
    knob.className = 'gs-stick-knob';
    base.appendChild(knob);

    let activeId = null;
    const maxDist = 36;

    const update = (clientX, clientY) => {
        const rect = base.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxDist) {
            dx = (dx / dist) * maxDist;
            dy = (dy / dist) * maxDist;
        }
        knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;

        const nx = Math.round((dx / maxDist) * 32767);
        // GameStream / XInput Y axis is positive UP
        const ny = Math.round((-dy / maxDist) * 32767);
        if (isLeft) {
            gsPadState.lx = nx;
            gsPadState.ly = ny;
        } else {
            gsPadState.rx = nx;
            gsPadState.ry = ny;
        }
        sendGamepadState();
    };

    const reset = () => {
        activeId = null;
        knob.style.transform = 'translate(-50%, -50%)';
        if (isLeft) {
            gsPadState.lx = 0;
            gsPadState.ly = 0;
        } else {
            gsPadState.rx = 0;
            gsPadState.ry = 0;
        }
        sendGamepadState();
    };

    base.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.changedTouches.length > 0) {
            activeId = e.changedTouches[0].identifier;
            update(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        }
    }, { passive: false });

    base.addEventListener('touchmove', (e) => {
        e.preventDefault();
        e.stopPropagation();
        for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i].identifier === activeId) {
                update(e.changedTouches[i].clientX, e.changedTouches[i].clientY);
            }
        }
    }, { passive: false });

    const endTouch = (e) => {
        e.preventDefault();
        e.stopPropagation();
        for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i].identifier === activeId) {
                reset();
            }
        }
    };
    base.addEventListener('touchend', endTouch, { passive: false });
    base.addEventListener('touchcancel', endTouch, { passive: false });

    return base;
}

function showVirtualGamepad() {
    if (document.getElementById('gs-virtual-gamepad')) return;
    injectGamepadStyles();
    const container = document.querySelector('.canvas-container') || document.body;

    const root = document.createElement('div');
    root.id = 'gs-virtual-gamepad';

    // Left group: LT/LB + D-Pad + Left Stick
    const leftGroup = document.createElement('div');
    leftGroup.className = 'gs-pad-group';
    const leftShoulders = document.createElement('div');
    leftShoulders.className = 'gs-pad-row';
    leftShoulders.appendChild(makePadBtn('LT', 'gs-pad-shoulder', 0, 'lt'));
    leftShoulders.appendChild(makePadBtn('LB', 'gs-pad-shoulder', GS_BTN.LB));

    const dpad = document.createElement('div');
    dpad.className = 'gs-dpad';
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(makePadBtn('▲', '', GS_BTN.UP));
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(makePadBtn('◀', '', GS_BTN.LEFT));
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(makePadBtn('▶', '', GS_BTN.RIGHT));
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(makePadBtn('▼', '', GS_BTN.DOWN));
    dpad.appendChild(document.createElement('div'));

    leftGroup.appendChild(leftShoulders);
    leftGroup.appendChild(dpad);
    leftGroup.appendChild(makeStick(true));

    // Center group: Back / Home / Start
    const centerGroup = document.createElement('div');
    centerGroup.className = 'gs-pad-group';
    const centerRow = document.createElement('div');
    centerRow.className = 'gs-pad-row';
    centerRow.appendChild(makePadBtn('Back', 'gs-pad-small', GS_BTN.BACK));
    centerRow.appendChild(makePadBtn('Home', 'gs-pad-small', GS_BTN.HOME));
    centerRow.appendChild(makePadBtn('Start', 'gs-pad-small', GS_BTN.START));
    centerGroup.appendChild(centerRow);

    // Right group: RB/RT + ABXY + Right Stick
    const rightGroup = document.createElement('div');
    rightGroup.className = 'gs-pad-group';
    const rightShoulders = document.createElement('div');
    rightShoulders.className = 'gs-pad-row';
    rightShoulders.appendChild(makePadBtn('RB', 'gs-pad-shoulder', GS_BTN.RB));
    rightShoulders.appendChild(makePadBtn('RT', 'gs-pad-shoulder', 0, 'rt'));

    const abxy = document.createElement('div');
    abxy.className = 'gs-pad-abxy';
    abxy.appendChild(document.createElement('div'));
    abxy.appendChild(makePadBtn('Y', '', GS_BTN.Y));
    abxy.appendChild(document.createElement('div'));
    abxy.appendChild(makePadBtn('X', '', GS_BTN.X));
    abxy.appendChild(document.createElement('div'));
    abxy.appendChild(makePadBtn('B', '', GS_BTN.B));
    abxy.appendChild(document.createElement('div'));
    abxy.appendChild(makePadBtn('A', '', GS_BTN.A));
    abxy.appendChild(document.createElement('div'));

    rightGroup.appendChild(rightShoulders);
    rightGroup.appendChild(abxy);
    rightGroup.appendChild(makeStick(false));

    root.appendChild(leftGroup);
    root.appendChild(centerGroup);
    root.appendChild(rightGroup);
    container.appendChild(root);
}

function hideVirtualGamepad() {
    const el = document.getElementById('gs-virtual-gamepad');
    if (el) el.remove();
}

function pollPhysicalGamepads() {
    if (!gsGamepadEnabled) return;
    if (typeof navigator.getGamepads === 'function') {
        const pads = navigator.getGamepads();
        const pad = pads && pads[0];
        if (pad && pad.connected) {
            const btnMap = [
                [0, GS_BTN.A], [1, GS_BTN.B], [2, GS_BTN.X], [3, GS_BTN.Y],
                [4, GS_BTN.LB], [5, GS_BTN.RB],
                [8, GS_BTN.BACK], [9, GS_BTN.START],
                [10, GS_BTN.L3], [11, GS_BTN.R3],
                [12, GS_BTN.UP], [13, GS_BTN.DOWN], [14, GS_BTN.LEFT], [15, GS_BTN.RIGHT],
                [16, GS_BTN.HOME],
            ];
            let buttons = 0;
            for (const [idx, flag] of btnMap) {
                if (pad.buttons[idx] && pad.buttons[idx].pressed) {
                    buttons |= flag;
                }
            }
            const lt = pad.buttons[6] ? Math.round(pad.buttons[6].value * 255) : 0;
            const rt = pad.buttons[7] ? Math.round(pad.buttons[7].value * 255) : 0;
            const axis = (v) => (Math.abs(v || 0) < 0.08 ? 0 : Math.round(Math.max(-1, Math.min(1, v)) * 32767));
            const lx = axis(pad.axes[0]);
            const ly = axis(-(pad.axes[1] || 0));
            const rx = axis(pad.axes[2]);
            const ry = axis(-(pad.axes[3] || 0));

            const sig = `${buttons},${lt},${rt},${lx},${ly},${rx},${ry}`;
            if (sig !== gsLastPhysicalSig) {
                gsLastPhysicalSig = sig;
                gsPadState.buttons = buttons;
                gsPadState.lt = lt;
                gsPadState.rt = rt;
                gsPadState.lx = lx;
                gsPadState.ly = ly;
                gsPadState.rx = rx;
                gsPadState.ry = ry;
                sendGamepadState();
            }
        }
    }
    gsPhysicalRaf = requestAnimationFrame(pollPhysicalGamepads);
}

// =========================================================================
// 2. Toolbar Controls
// =========================================================================

addControlButton(
    'gamestreamGamepadToggleBtn',
    'Gamepad',
    'M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z'
).addEventListener('click', () => {
    gsGamepadEnabled = !gsGamepadEnabled;
    const btn = document.getElementById('gamestreamGamepadToggleBtn');
    if (btn) btn.classList.toggle('active', gsGamepadEnabled);
    if (gsGamepadEnabled) {
        gsPadState.activeMask = 0x01;
        showVirtualGamepad();
        sendGamepadState(true);
        pollPhysicalGamepads();
    } else {
        if (gsPhysicalRaf) {
            cancelAnimationFrame(gsPhysicalRaf);
            gsPhysicalRaf = null;
        }
        hideVirtualGamepad();
        disconnectGamepad();
    }
});
