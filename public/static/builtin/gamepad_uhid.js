// /static/capabilities/gamepad_uhid.js
import { definePlugin } from '@scrmux/sdk';

// --- 1. UHID 协议常量与 HID 报告描述符 ---

const UHID_GAMEPAD_MSG_CREATE = 12;
const UHID_GAMEPAD_MSG_INPUT = 13;
const UHID_GAMEPAD_MSG_DESTROY = 14;

const UHID_GAMEPAD_ID = 4;
const UHID_GAMEPAD_NAME = 'Virtual Gamepad';

// 摇杆 -> 方向键 (Hat) 的死区阈值 (像素, 相对摇杆中心)
const STICK_TO_HAT_DEADZONE = 8;

// 按键映射 (Bit positions)
const BTN_A = 0;
const BTN_B = 1;
const BTN_C = 2;
const BTN_X = 3;
const BTN_Y = 4;
const BTN_Z = 5;
const BTN_L1 = 6;
const BTN_R1 = 7;
const BTN_L2 = 8;
const BTN_R2 = 9;
const BTN_SELECT = 10;
const BTN_START = 11;
const BTN_MODE = 12;   // Home/Guide
const BTN_THUMBL = 13; // L3
const BTN_THUMBR = 14; // R3

// HID 描述符 (32 个按键 + 4 轴 + 8 向 Hat Switch)
const GAMEPAD_REPORT_DESCRIPTOR = new Uint8Array([
    0x05, 0x01,        // Usage Page (Generic Desktop Ctrls)
    0x09, 0x05,        // Usage (Game Pad)
    0xA1, 0x01,        // Collection (Application)
    0xA1, 0x00,        //   Collection (Physical)

    // Buttons (32 buttons)
    0x05, 0x09,        //     Usage Page (Button)
    0x19, 0x01,        //     Usage Minimum (0x01)
    0x29, 0x20,        //     Usage Maximum (0x20 = 32)
    0x15, 0x00,        //     Logical Minimum (0)
    0x25, 0x01,        //     Logical Maximum (1)
    0x75, 0x01,        //     Report Size (1)
    0x95, 0x20,        //     Report Count (32)
    0x81, 0x02,        //     Input (Data,Var,Abs)

    // Axes (4 axes: X, Y, Z, Rz)
    0x05, 0x01,        //     Usage Page (Generic Desktop Ctrls)
    0x09, 0x30,        //     Usage (X)
    0x09, 0x31,        //     Usage (Y)
    0x09, 0x32,        //     Usage (Z)
    0x09, 0x35,        //     Usage (Rz)
    0x15, 0x81,        //     Logical Minimum (-127)
    0x25, 0x7F,        //     Logical Maximum (127)
    0x75, 0x08,        //     Report Size (8)
    0x95, 0x04,        //     Report Count (4)
    0x81, 0x02,        //     Input (Data,Var,Abs)

    // Hat Switch (D-Pad) - 4 bits + 4 bits padding = 1 byte
    0x09, 0x39,        //     Usage (Hat switch)
    0x15, 0x00,        //     Logical Minimum (0)
    0x25, 0x07,        //     Logical Maximum (7)
    0x35, 0x00,        //     Physical Minimum (0)
    0x46, 0x3B, 0x01,  //     Physical Maximum (315)
    0x65, 0x14,        //     Unit (Eng Rot:Degrees)
    0x75, 0x04,        //     Report Size (4)
    0x95, 0x01,        //     Report Count (1)
    0x81, 0x42,        //     Input (Data,Var,Abs,Null State)
    // 4-bit padding 对齐到字节
    0x75, 0x04,        //     Report Size (4)
    0x95, 0x01,        //     Report Count (1)
    0x81, 0x03,        //     Input (Const,Var,Abs)
    0x65, 0x00,        //     Unit (None) - 复位单位

    0xC0,              //   End Collection
    0xC0               // End Collection
]);

const UHID_GAMEPAD_CSS = `
    .uhid-virtual-gamepad {
        position: absolute; top: 0; left: 0; width: 100%; height: 100%;
        pointer-events: none; z-index: 100;
        display: flex; justify-content: space-between; align-items: flex-end;
        padding: 40px; box-sizing: border-box;
        user-select: none; touch-action: none;
    }
    .uhid-virtual-gamepad[hidden] {
        display: none;
    }
    .gamepad-controls { pointer-events: auto; position: relative; }
    .gamepad-controls.left {
        width: 180px; height: 180px;
        background: rgba(255, 255, 255, 0.1); border-radius: 50%;
        margin-bottom: 20px; backdrop-filter: blur(2px);
        border: 2px solid rgba(255,255,255,0.15);
        display: flex; justify-content: center; align-items: center;
    }
    .gamepad-controls.right { width: 180px; height: 180px; margin-bottom: 20px; }
    .gamepad-controls.center {
        position: absolute; bottom: 30px; left: 50%; transform: translateX(-50%);
        display: flex; gap: 14px; align-items: center; pointer-events: auto;
    }
    .joystick-stick {
        width: 80px; height: 80px;
        background: radial-gradient(circle at 30% 30%, #555, #222);
        border-radius: 50%; border: 2px solid rgba(255,255,255,0.3);
        box-shadow: 0 5px 15px rgba(0,0,0,0.5);
        position: absolute; transform: translate(0px, 0px); cursor: pointer;
        transition: transform 0.1s;
    }
    .joystick-stick.active { background: radial-gradient(circle at 30% 30%, #666, #333); transition: none; }
    .gp-btn {
        position: absolute; display: flex; justify-content: center; align-items: center;
        color: white; font-weight: bold; cursor: pointer;
        border: 1px solid rgba(255, 255, 255, 0.3);
        background-color: rgba(255, 255, 255, 0.15);
        border-radius: 50%; transition: transform 0.1s;
        box-shadow: 0 4px 6px rgba(0,0,0,0.3);
        text-shadow: 0 1px 2px rgba(0,0,0,0.5);
    }
    .gp-btn:active, .gp-btn.active { transform: scale(0.95); background-color: rgba(255, 255, 255, 0.4) !important; }
    .btn-y { background-color: rgba(255, 200, 0, 0.25); color: #ffd700; }
    .btn-a { background-color: rgba(0, 255, 100, 0.25); color: #00ff66; }
    .btn-x { background-color: rgba(0, 100, 255, 0.25); color: #00bfff; }
    .btn-b { background-color: rgba(255, 50, 50, 0.25); color: #ff4444; }
    .btn-home { background-color: rgba(255, 255, 255, 0.1); border-radius: 12px; font-size: 12px; }
    .btn-stick { background-color: rgba(200, 200, 200, 0.2); font-size: 12px; }
    .btn-system {
        background-color: rgba(200, 200, 200, 0.18);
        border-radius: 14px !important;
        font-size: 11px; letter-spacing: 0.5px;
    }
    .btn-shoulder {
        pointer-events: auto;
        border-radius: 10px !important;
        font-size: 16px; letter-spacing: 1px;
        background-color: rgba(150, 170, 220, 0.22);
    }
    .btn-shoulder.shoulder-l { top: 30px; left: 40px; }
    .btn-shoulder.shoulder-r { top: 30px; right: 40px; }
`;

// --- 2. 协议包构造函数 ---

function createUHIDGamepadCreatePacket() {
    const encoder = new TextEncoder();
    const nameBytes = encoder.encode(UHID_GAMEPAD_NAME).slice(0, 255);
    const descriptor = GAMEPAD_REPORT_DESCRIPTOR;

    // Type(1) + ID(2) + Vendor(2) + Product(2) + NameLen(1) + NameBytes + DescLen(2) + DescBytes
    const buffer = new ArrayBuffer(8 + nameBytes.length + 2 + descriptor.length);
    const view = new DataView(buffer);
    const uint8View = new Uint8Array(buffer);

    let offset = 0;
    view.setUint8(offset, UHID_GAMEPAD_MSG_CREATE); offset += 1;
    view.setUint16(offset, UHID_GAMEPAD_ID, false); offset += 2;
    view.setUint16(offset, 0x18d1, false); offset += 2; // Vendor: Google
    view.setUint16(offset, 0x0001, false); offset += 2; // Product
    view.setUint8(offset, nameBytes.length); offset += 1;

    if (nameBytes.length > 0) {
        uint8View.set(nameBytes, offset);
        offset += nameBytes.length;
    }

    view.setUint16(offset, descriptor.length, false); offset += 2;
    uint8View.set(descriptor, offset);

    return buffer;
}

function createUHIDGamepadInputPacket(state) {
    // Report Size: Buttons(4 bytes) + Axes(4 bytes) + Hat+padding(1 byte) = 9 bytes
    const reportSize = 9;
    const buffer = new ArrayBuffer(1 + 2 + 2 + reportSize);
    const view = new DataView(buffer);

    let offset = 0;
    view.setUint8(offset, UHID_GAMEPAD_MSG_INPUT); offset += 1;
    view.setUint16(offset, UHID_GAMEPAD_ID, false); offset += 2;
    view.setUint16(offset, reportSize, false); offset += 2;

    // HID Report Data
    view.setUint32(offset, state.buttons >>> 0, true); offset += 4; // Little-Endian
    view.setInt8(offset, state.x); offset += 1;
    view.setInt8(offset, state.y); offset += 1;
    view.setInt8(offset, state.z); offset += 1;
    view.setInt8(offset, state.rz); offset += 1;
    view.setUint8(offset, state.hat & 0x0f); offset += 1;

    return buffer;
}

function createUHIDGamepadDestroyPacket() {
    const buffer = new ArrayBuffer(3);
    const view = new DataView(buffer);
    view.setUint8(0, UHID_GAMEPAD_MSG_DESTROY);
    view.setUint16(1, UHID_GAMEPAD_ID, false);
    return buffer;
}

function computeHatFromStick(dx, dy) {
    const dist = Math.hypot(dx, dy);
    if (dist < STICK_TO_HAT_DEADZONE) return 8; // Null state

    let deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return Math.floor(((deg + 22.5) % 360) / 45);
}

// --- 3. 插件定义 ---

export default definePlugin({
    id: 'scrmux.builtin.gamepad-uhid',
    name: 'Android UHID Virtual Gamepad',
    version: '1.0.0',
    description: 'Kernel-level UHID virtual gamepad with analog stick, 8-way hat switch, and full button layout for Android.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control', 'can_uhid'],
        platforms: ['android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:gamepad', 'ui:toolbar', 'ui:overlay'],

    setup(ctx) {
        const container = ctx.screen.getContainer();
        if (container && getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
        }

        let enabled = false;
        let overlayRoot = null;
        let resetStickUI = null;

        // 手柄状态 (Buttons: 32 bits, Axes: 4 bytes, Hat: 4 bits)
        const gamepadState = {
            buttons: 0,
            x: 0,
            y: 0,
            z: 0,
            rz: 0,
            hat: 8,
        };

        function sendGamepadReport() {
            if (!enabled) return;
            ctx.net.sendUHID(createUHIDGamepadInputPacket(gamepadState));
        }

        function resetNeutralState(sendNow = true) {
            gamepadState.buttons = 0;
            gamepadState.x = 0;
            gamepadState.y = 0;
            gamepadState.z = 0;
            gamepadState.rz = 0;
            gamepadState.hat = 8;

            resetStickUI?.();
            overlayRoot?.querySelectorAll('.gp-btn.active').forEach((el) => {
                el.classList.remove('active');
            });

            if (sendNow && enabled) {
                sendGamepadReport();
            }
        }

        function initUHIDDevice() {
            ctx.net.sendUHID(createUHIDGamepadDestroyPacket());
            ctx.net.sendUHID(createUHIDGamepadCreatePacket());
        }

        function destroyUHIDDevice() {
            ctx.net.sendUHID(createUHIDGamepadDestroyPacket());
        }

        function createButton(text, className, w, h, keyName, relativePosition = false) {
            const btn = document.createElement('div');
            btn.innerText = text;
            btn.className = className;
            btn.style.width = w;
            btn.style.height = h;
            if (relativePosition) {
                btn.style.position = 'relative';
            }
            if (keyName) btn.setAttribute('data-key', keyName);
            return btn;
        }

        function setupActionButton(element, btnIndex) {
            const handleDown = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (element.classList.contains('active')) return;
                element.classList.add('active');
                if (navigator.vibrate) navigator.vibrate(10);

                gamepadState.buttons |= 1 << btnIndex;
                sendGamepadReport();
            };

            const handleUp = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!element.classList.contains('active')) return;
                element.classList.remove('active');

                gamepadState.buttons &= ~(1 << btnIndex);
                sendGamepadReport();
            };

            element.addEventListener('mousedown', handleDown, { signal: ctx.signal });
            element.addEventListener('mouseup', handleUp, { signal: ctx.signal });
            element.addEventListener('mouseleave', handleUp, { signal: ctx.signal });
            element.addEventListener('touchstart', handleDown, { passive: false, signal: ctx.signal });
            element.addEventListener('touchend', handleUp, { passive: false, signal: ctx.signal });
            element.addEventListener('touchcancel', handleUp, { passive: false, signal: ctx.signal });
        }

        function initJoystickLogic(base, stick) {
            let isDragging = false;
            const maxDistance = 50; // px

            function getCoords(e) {
                if (e.touches && e.touches.length > 0) {
                    return { x: e.touches[0].clientX, y: e.touches[0].clientY };
                }
                return { x: e.clientX, y: e.clientY };
            }

            function updateJoystick(e, centerX, centerY) {
                const coords = getCoords(e);
                let dx = coords.x - centerX;
                let dy = coords.y - centerY;

                const distance = Math.hypot(dx, dy);
                if (distance > maxDistance) {
                    const ratio = maxDistance / distance;
                    dx *= ratio;
                    dy *= ratio;
                }

                stick.style.transform = `translate(${dx}px, ${dy}px)`;

                // 线性摇杆轴: -127 ~ 127 (Y 轴向下为正, 与屏幕坐标一致)
                gamepadState.x = Math.round((dx / maxDistance) * 127);
                gamepadState.y = Math.round((dy / maxDistance) * 127);
                gamepadState.hat = computeHatFromStick(dx, dy);

                sendGamepadReport();
            }

            function resetVisual() {
                isDragging = false;
                stick.classList.remove('active');
                stick.style.transform = 'translate(0px, 0px)';
            }

            resetStickUI = resetVisual;

            function start(e) {
                e.preventDefault();
                e.stopPropagation();
                isDragging = true;
                stick.classList.add('active');
                const rect = base.getBoundingClientRect();
                updateJoystick(e, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }

            function move(e) {
                if (!isDragging) return;
                if (e.cancelable) e.preventDefault();
                const rect = base.getBoundingClientRect();
                updateJoystick(e, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }

            function end(e) {
                if (!isDragging) return;
                if (e.cancelable) e.preventDefault();
                resetVisual();

                gamepadState.x = 0;
                gamepadState.y = 0;
                gamepadState.hat = 8; // Null state
                sendGamepadReport();
            }

            // 所有全局与局部事件均绑定 ctx.signal，卸载时自动销毁（修复原版 document 监听泄漏）
            base.addEventListener('mousedown', start, { signal: ctx.signal });
            document.addEventListener('mousemove', move, { signal: ctx.signal });
            document.addEventListener('mouseup', end, { signal: ctx.signal });

            base.addEventListener('touchstart', start, { passive: false, signal: ctx.signal });
            base.addEventListener('touchmove', move, { passive: false, signal: ctx.signal });
            base.addEventListener('touchend', end, { passive: false, signal: ctx.signal });
            base.addEventListener('touchcancel', end, { passive: false, signal: ctx.signal });
        }

        function buildVirtualGamepadOverlay() {
            if (overlayRoot) return overlayRoot;

            ctx.ui.injectStyle(UHID_GAMEPAD_CSS);
            const gamepadDiv = ctx.ui.createOverlay('uhid-virtual-gamepad');
            gamepadDiv.id = 'virtual-gamepad';
            // 清除 createOverlay 默认内联样式，交由 .uhid-virtual-gamepad 类控制布局
            gamepadDiv.style.cssText = '';

            // 0. 顶部肩键 L / R
            const btnL = createButton('L', 'gp-btn btn-shoulder shoulder-l', '70px', '32px', 'L');
            const btnR = createButton('R', 'gp-btn btn-shoulder shoulder-r', '70px', '32px', 'R');
            setupActionButton(btnL, BTN_L1);
            setupActionButton(btnR, BTN_R1);

            // 1. 左侧摇杆
            const leftControls = document.createElement('div');
            leftControls.className = 'gamepad-controls left';
            leftControls.id = 'joystick-base';
            const stick = document.createElement('div');
            stick.className = 'joystick-stick';
            stick.id = 'joystick-stick';
            leftControls.appendChild(stick);

            // 2. 中间功能键 (SELECT, L3, MENU, R3, START)
            const centerControls = document.createElement('div');
            centerControls.className = 'gamepad-controls center';

            const btnSelect = createButton('SELECT', 'gp-btn btn-system', '60px', '28px', 'SELECT', true);
            const btnL3 = createButton('L3', 'gp-btn btn-stick', '44px', '44px', 'L3', true);
            const btnHome = createButton('MENU', 'gp-btn btn-home', '54px', '36px', 'HOME', true);
            const btnR3 = createButton('R3', 'gp-btn btn-stick', '44px', '44px', 'R3', true);
            const btnStart = createButton('START', 'gp-btn btn-system', '60px', '28px', 'START', true);

            setupActionButton(btnSelect, BTN_SELECT);
            setupActionButton(btnL3, BTN_THUMBL);
            setupActionButton(btnHome, BTN_MODE);
            setupActionButton(btnR3, BTN_THUMBR);
            setupActionButton(btnStart, BTN_START);

            centerControls.appendChild(btnSelect);
            centerControls.appendChild(btnL3);
            centerControls.appendChild(btnHome);
            centerControls.appendChild(btnR3);
            centerControls.appendChild(btnStart);

            // 3. 右侧 ABXY
            const rightControls = document.createElement('div');
            rightControls.className = 'gamepad-controls right';

            const btnY = createButton('Y', 'gp-btn btn-y', '60px', '60px', 'Y');
            Object.assign(btnY.style, { top: '0', left: '60px' });

            const btnA = createButton('A', 'gp-btn btn-a', '60px', '60px', 'A');
            Object.assign(btnA.style, { top: '120px', left: '60px' });

            const btnX = createButton('X', 'gp-btn btn-x', '60px', '60px', 'X');
            Object.assign(btnX.style, { top: '60px', left: '0' });

            const btnB = createButton('B', 'gp-btn btn-b', '60px', '60px', 'B');
            Object.assign(btnB.style, { top: '60px', left: '120px' });

            setupActionButton(btnA, BTN_A);
            setupActionButton(btnB, BTN_B);
            setupActionButton(btnX, BTN_X);
            setupActionButton(btnY, BTN_Y);

            rightControls.appendChild(btnY);
            rightControls.appendChild(btnA);
            rightControls.appendChild(btnX);
            rightControls.appendChild(btnB);

            gamepadDiv.appendChild(btnL);
            gamepadDiv.appendChild(btnR);
            gamepadDiv.appendChild(leftControls);
            gamepadDiv.appendChild(centerControls);
            gamepadDiv.appendChild(rightControls);

            initJoystickLogic(leftControls, stick);
            overlayRoot = gamepadDiv;
            return gamepadDiv;
        }

        // 1. 注册到 'gamepad' 互斥槽位
        const gamepadMode = ctx.input.registerMode(
            'uhid',
            {
                onActivate() {
                    enabled = true;
                    btn.classList.add('active');
                    initUHIDDevice();
                    resetNeutralState(false);

                    const overlay = buildVirtualGamepadOverlay();
                    overlay.hidden = false;
                },
                onDeactivate() {
                    if (!enabled) return;
                    resetNeutralState(false);
                    enabled = false;
                    btn.classList.remove('active');
                    if (overlayRoot) {
                        overlayRoot.hidden = true;
                    }
                    destroyUHIDDevice();
                },
            },
            'gamepad'
        );

        // 2. 工具栏开关按钮
        const btn = ctx.ui.addButton({
            id: 'uhidGamepadToggleBtn',
            title: 'UHID Gamepad',
            iconPath:
                'M21 6H3c-1.1 0-1.99.9-1.99 2L1 16c0 1.1.9 2 2 2h18c1.1 0 1.99-.9 1.99-2V8c0-1.1-.89-2-1.99-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5S14.67 12 15.5 12s1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
            onClick: () => gamepadMode.toggle(),
        });

        // 切后台或窗口失焦时归中摇杆与按键，防止字符持续跑偏
        window.addEventListener('blur', () => resetNeutralState(true), { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) resetNeutralState(true);
            },
            { signal: ctx.signal }
        );

        // 3. 插件卸载兜底：销毁远端 UHID 虚拟设备
        ctx.onCleanup(() => {
            if (enabled) {
                enabled = false;
                destroyUHIDDevice();
            }
        });
    },
});