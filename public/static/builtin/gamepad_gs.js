// /static/capabilities/gamepad_gs.js
import { definePlugin } from '@scrmux/sdk';

// Moonlight / XInput button bitmasks
const GS_BTN = Object.freeze({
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
});

const PHYSICAL_BTN_MAP = [
    [0, GS_BTN.A],
    [1, GS_BTN.B],
    [2, GS_BTN.X],
    [3, GS_BTN.Y],
    [4, GS_BTN.LB],
    [5, GS_BTN.RB],
    [8, GS_BTN.BACK],
    [9, GS_BTN.START],
    [10, GS_BTN.L3],
    [11, GS_BTN.R3],
    [12, GS_BTN.UP],
    [13, GS_BTN.DOWN],
    [14, GS_BTN.LEFT],
    [15, GS_BTN.RIGHT],
    [16, GS_BTN.HOME],
];

const GAMEPAD_CSS = `
    .gs-virtual-gamepad {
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
    .gs-virtual-gamepad[hidden] {
        display: none;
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

export default definePlugin({
    id: 'scrmux.builtin.gamepad-gs',
    name: 'GameStream Virtual & Physical Gamepad',
    version: '1.0.0',
    description: 'XInput gamepad emulation supporting both on-screen virtual controls and physical Web Gamepad API controllers.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control'],
        platforms: ['windows'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:gamepad', 'ui:toolbar', 'ui:overlay'],

    setup(ctx) {
        let enabled = false;
        let physicalRaf = null;
        let lastPhysicalSig = '';
        let overlayRoot = null;
        const stickResetters = [];

        const padState = {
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

        function resetInputsToNeutral(sendNow = true) {
            padState.buttons = 0;
            padState.lt = 0;
            padState.rt = 0;
            padState.lx = 0;
            padState.ly = 0;
            padState.rx = 0;
            padState.ry = 0;
            lastPhysicalSig = '';

            for (const resetStick of stickResetters) {
                resetStick();
            }
            overlayRoot?.querySelectorAll('.gs-pad-btn.active').forEach((el) => {
                el.classList.remove('active');
            });

            if (sendNow && enabled) {
                ctx.net.sendGamepad(padState);
            }
        }

        function sendGamepadState() {
            if (!enabled) return;
            ctx.net.sendGamepad(padState);
        }

        function disconnectGamepad() {
            ctx.net.sendGamepad({
                controllerNumber: 0,
                activeMask: 0,
                buttons: 0,
                lt: 0,
                rt: 0,
                lx: 0,
                ly: 0,
                rx: 0,
                ry: 0,
            });
        }

        function bindPadButton(el, bit, triggerKey) {
            const down = (e) => {
                e.preventDefault();
                e.stopPropagation();
                el.classList.add('active');
                if (bit) padState.buttons |= bit;
                if (triggerKey) padState[triggerKey] = 255;
                sendGamepadState();
            };
            const up = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!el.classList.contains('active')) return;
                el.classList.remove('active');
                if (bit) padState.buttons &= ~bit;
                if (triggerKey) padState[triggerKey] = 0;
                sendGamepadState();
            };
            el.addEventListener('touchstart', down, { passive: false, signal: ctx.signal });
            el.addEventListener('touchend', up, { passive: false, signal: ctx.signal });
            el.addEventListener('touchcancel', up, { passive: false, signal: ctx.signal });
            el.addEventListener('mousedown', down, { signal: ctx.signal });
            el.addEventListener('mouseup', up, { signal: ctx.signal });
            el.addEventListener('mouseleave', up, { signal: ctx.signal });
        }

        function makePadBtn(label, className, bit, triggerKey) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `gs-pad-btn ${className || ''}`.trim();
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
                    padState.lx = nx;
                    padState.ly = ny;
                } else {
                    padState.rx = nx;
                    padState.ry = ny;
                }
                sendGamepadState();
            };

            const resetVisualAndAxis = () => {
                activeId = null;
                knob.style.transform = 'translate(-50%, -50%)';
                if (isLeft) {
                    padState.lx = 0;
                    padState.ly = 0;
                } else {
                    padState.rx = 0;
                    padState.ry = 0;
                }
            };

            const resetAndSend = () => {
                resetVisualAndAxis();
                sendGamepadState();
            };

            stickResetters.push(resetVisualAndAxis);

            base.addEventListener(
                'touchstart',
                (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.changedTouches.length > 0) {
                        activeId = e.changedTouches[0].identifier;
                        update(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
                    }
                },
                { passive: false, signal: ctx.signal }
            );

            base.addEventListener(
                'touchmove',
                (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    for (let i = 0; i < e.changedTouches.length; i++) {
                        if (e.changedTouches[i].identifier === activeId) {
                            update(e.changedTouches[i].clientX, e.changedTouches[i].clientY);
                        }
                    }
                },
                { passive: false, signal: ctx.signal }
            );

            const endTouch = (e) => {
                e.preventDefault();
                e.stopPropagation();
                for (let i = 0; i < e.changedTouches.length; i++) {
                    if (e.changedTouches[i].identifier === activeId) {
                        resetAndSend();
                    }
                }
            };
            base.addEventListener('touchend', endTouch, { passive: false, signal: ctx.signal });
            base.addEventListener('touchcancel', endTouch, { passive: false, signal: ctx.signal });

            return base;
        }

        function buildVirtualGamepadOverlay() {
            if (overlayRoot) return overlayRoot;

            ctx.ui.injectStyle(GAMEPAD_CSS);
            // 挂载到 #screen-container 内，进入全屏时虚拟手柄仍正常显示
            const root = ctx.ui.createOverlay('gs-virtual-gamepad');
            // 清除 createOverlay 默认内联样式，交由 .gs-virtual-gamepad 控制布局
            root.style.cssText = '';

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

            overlayRoot = root;
            return root;
        }

        function stopPhysicalPolling() {
            if (physicalRaf !== null) {
                cancelAnimationFrame(physicalRaf);
                physicalRaf = null;
            }
        }

        function pollPhysicalGamepads() {
            if (!enabled) return;
            if (typeof navigator.getGamepads === 'function') {
                const pads = navigator.getGamepads();
                const pad = pads && pads[0];
                if (pad && pad.connected) {
                    let buttons = 0;
                    for (const [idx, flag] of PHYSICAL_BTN_MAP) {
                        if (pad.buttons[idx] && pad.buttons[idx].pressed) {
                            buttons |= flag;
                        }
                    }
                    const lt = pad.buttons[6] ? Math.round(pad.buttons[6].value * 255) : 0;
                    const rt = pad.buttons[7] ? Math.round(pad.buttons[7].value * 255) : 0;
                    const axis = (v) =>
                        Math.abs(v || 0) < 0.08
                            ? 0
                            : Math.round(Math.max(-1, Math.min(1, v)) * 32767);
                    const lx = axis(pad.axes[0]);
                    const ly = axis(-(pad.axes[1] || 0));
                    const rx = axis(pad.axes[2]);
                    const ry = axis(-(pad.axes[3] || 0));

                    const sig = `${buttons},${lt},${rt},${lx},${ly},${rx},${ry}`;
                    if (sig !== lastPhysicalSig) {
                        lastPhysicalSig = sig;
                        padState.buttons = buttons;
                        padState.lt = lt;
                        padState.rt = rt;
                        padState.lx = lx;
                        padState.ly = ly;
                        padState.rx = rx;
                        padState.ry = ry;
                        sendGamepadState();
                    }
                }
            }
            physicalRaf = requestAnimationFrame(pollPhysicalGamepads);
        }

        // 1. 注册到 'gamepad' 互斥槽位（与后续其他手柄覆盖层或 UHID 手柄插件自动互斥）
        const gamepadMode = ctx.input.registerMode(
            'gamestream',
            {
                onActivate() {
                    enabled = true;
                    btn.classList.add('active');
                    padState.activeMask = 0x01;
                    resetInputsToNeutral(false);

                    const overlay = buildVirtualGamepadOverlay();
                    overlay.hidden = false;

                    sendGamepadState();
                    stopPhysicalPolling();
                    pollPhysicalGamepads();
                },
                onDeactivate() {
                    if (!enabled) return;
                    enabled = false;
                    btn.classList.remove('active');
                    stopPhysicalPolling();
                    resetInputsToNeutral(false);
                    if (overlayRoot) {
                        overlayRoot.hidden = true;
                    }
                    disconnectGamepad();
                },
            },
            'gamepad'
        );

        // 2. 暴露服务接口（例如供外部物理手柄用户隐藏虚拟按钮覆盖层）
        ctx.services.register('gamepad:setVirtualOverlayVisible', (visible) => {
            if (!overlayRoot) buildVirtualGamepadOverlay();
            overlayRoot.hidden = !visible;
        });

        // 3. 工具栏开关按钮
        const btn = ctx.ui.addButton({
            id: 'gamestreamGamepadToggleBtn',
            title: 'Gamepad',
            iconPath:
                'M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
            onClick: () => gamepadMode.toggle(),
        });

        // 切后台或失焦时自动归中摇杆与按键，防止持续漂移
        window.addEventListener('blur', () => resetInputsToNeutral(true), { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) resetInputsToNeutral(true);
            },
            { signal: ctx.signal }
        );

        // 4. 插件卸载兜底
        ctx.onCleanup(() => {
            stopPhysicalPolling();
            if (enabled) {
                enabled = false;
                disconnectGamepad();
            }
        });
    },
});