// /static/capabilities/mouse_uhid.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const SC_CONTROL_MSG_TYPE_UHID_CREATE = 12;
const SC_CONTROL_MSG_TYPE_UHID_INPUT = 13;
const SC_CONTROL_MSG_TYPE_UHID_DESTROY = 14;

// 自定义 UHID 设备 ID，避免与系统默认设备冲突
const UHID_DEVICE_ID = 2;
const UHID_DEVICE_NAME = 'Virtual Mouse';

// UHID Mouse HID Report Descriptor (5 buttons + X, Y, Wheel, AC Pan)
const MOUSE_REPORT_DESCRIPTOR = new Uint8Array([
    0x05, 0x01,       // Usage Page (Generic Desktop)
    0x09, 0x02,       // Usage (Mouse)
    0xA1, 0x01,       // Collection (Application)
    0x09, 0x01,       //   Usage (Pointer)
    0xA1, 0x00,       //   Collection (Physical)

    // 5 Buttons
    0x05, 0x09,       //     Usage Page (Buttons)
    0x19, 0x01,       //     Usage Minimum (1)
    0x29, 0x05,       //     Usage Maximum (5)
    0x15, 0x00,       //     Logical Minimum (0)
    0x25, 0x01,       //     Logical Maximum (1)
    0x95, 0x05,       //     Report Count (5)
    0x75, 0x01,       //     Report Size (1)
    0x81, 0x02,       //     Input (Data, Variable, Absolute)

    // 3 bits padding
    0x95, 0x01,       //     Report Count (1)
    0x75, 0x03,       //     Report Size (3)
    0x81, 0x01,       //     Input (Constant)

    // Relative X, Y, Wheel
    0x05, 0x01,       //     Usage Page (Generic Desktop)
    0x09, 0x30,       //     Usage (X)
    0x09, 0x31,       //     Usage (Y)
    0x09, 0x38,       //     Usage (Wheel)
    0x15, 0x81,       //     Logical Minimum (-127)
    0x25, 0x7F,       //     Logical Maximum (127)
    0x75, 0x08,       //     Report Size (8)
    0x95, 0x03,       //     Report Count (3)
    0x81, 0x06,       //     Input (Data, Variable, Relative)

    // Horizontal Wheel (AC Pan)
    0x05, 0x0C,       //     Usage Page (Consumer Page)
    0x0A, 0x38, 0x02, //     Usage (AC Pan)
    0x15, 0x81,       //     Logical Minimum (-127)
    0x25, 0x7F,       //     Logical Maximum (127)
    0x75, 0x08,       //     Report Size (8)
    0x95, 0x01,       //     Report Count (1)
    0x81, 0x06,       //     Input (Data, Variable, Relative)

    0xC0,             //   End Collection
    0xC0,             // End Collection
]);

function clampInt8(val) {
    return Math.max(-127, Math.min(127, val));
}

function createUHIDCreatePacket(deviceID = UHID_DEVICE_ID) {
    const encoder = new TextEncoder();
    const nameBytes = encoder.encode(UHID_DEVICE_NAME).slice(0, 255);
    const descriptor = MOUSE_REPORT_DESCRIPTOR;

    // Header: Type(1) + ID(2) + Vendor(2) + Prod(2) + NameSize(1) + Name + DescSize(2) + Desc
    const buffer = new ArrayBuffer(8 + nameBytes.length + 2 + descriptor.length);
    const view = new DataView(buffer);
    const uint8View = new Uint8Array(buffer);

    let offset = 0;
    view.setUint8(offset, SC_CONTROL_MSG_TYPE_UHID_CREATE); offset += 1;
    view.setUint16(offset, deviceID, false); offset += 2;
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

function createUHIDInputPacket(buttons, deltaX, deltaY, wheel = 0, hWheel = 0, deviceID = UHID_DEVICE_ID) {
    // [0] Type(1B) | [1..2] DeviceID(2B) | [3..4] ReportSize(2B) | [5..9] HID Report(5B)
    const reportSize = 5;
    const buffer = new ArrayBuffer(1 + 2 + 2 + reportSize);
    const view = new DataView(buffer);

    let offset = 0;
    view.setUint8(offset, SC_CONTROL_MSG_TYPE_UHID_INPUT); offset += 1;
    view.setUint16(offset, deviceID, false); offset += 2;
    view.setUint16(offset, reportSize, false); offset += 2;

    view.setUint8(offset, buttons); offset += 1;
    view.setInt8(offset, clampInt8(deltaX)); offset += 1;
    view.setInt8(offset, clampInt8(deltaY)); offset += 1;
    view.setInt8(offset, clampInt8(wheel)); offset += 1;
    view.setInt8(offset, clampInt8(hWheel)); offset += 1;

    return buffer;
}

function createUHIDDestroyPacket(deviceID = UHID_DEVICE_ID) {
    const buffer = new ArrayBuffer(3);
    const view = new DataView(buffer);
    view.setUint8(0, SC_CONTROL_MSG_TYPE_UHID_DESTROY);
    view.setUint16(1, deviceID, false);
    return buffer;
}

export default definePlugin({
    id: 'scrmux.builtin.mouse-uhid',
    name: 'Android UHID Virtual Mouse',
    version: '1.0.0',
    description: 'Kernel-level UHID relative mouse with Pointer Lock, multi-button clicks, and wheel forwarding for Android.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control', 'can_uhid'],
        platforms: ['android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:mouse', 'ui:toolbar'],

    setup(ctx) {
        const remoteCanvas = ctx.screen.getRemoteCanvas();
        if (!remoteCanvas) return;

        let enabled = false;
        let mouseButtons = 0; // bit 0=左键, bit 1=右键, bit 2=中键
        const pendingMouseMove = { deltaX: 0, deltaY: 0, wheel: 0 };
        let rafId = null;

        function sendUHID(packet) {
            ctx.net.sendUHID(packet, PERMISSIONS.INPUT_MOUSE);
        }

        function resetMovementAndButtons(sendReleaseReport = false) {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            pendingMouseMove.deltaX = 0;
            pendingMouseMove.deltaY = 0;
            pendingMouseMove.wheel = 0;

            if (mouseButtons !== 0) {
                mouseButtons = 0;
                if (sendReleaseReport && enabled) {
                    sendUHID(createUHIDInputPacket(0, 0, 0, 0, 0));
                }
            }
        }

        function sendMouseMove() {
            if (!enabled) return;

            const sendWheel = Math.trunc(pendingMouseMove.wheel);
            const sendDx = Math.trunc(pendingMouseMove.deltaX);
            const sendDy = Math.trunc(pendingMouseMove.deltaY);

            if (sendDx !== 0 || sendDy !== 0 || sendWheel !== 0) {
                const clampedDx = clampInt8(sendDx);
                const clampedDy = clampInt8(sendDy);
                const clampedWheel = clampInt8(sendWheel);

                sendUHID(createUHIDInputPacket(mouseButtons, clampedDx, clampedDy, clampedWheel));

                pendingMouseMove.deltaX -= clampedDx;
                pendingMouseMove.deltaY -= clampedDy;
                pendingMouseMove.wheel -= clampedWheel;

                if (
                    Math.trunc(pendingMouseMove.deltaX) !== 0 ||
                    Math.trunc(pendingMouseMove.deltaY) !== 0 ||
                    Math.trunc(pendingMouseMove.wheel) !== 0
                ) {
                    scheduleMouseSend();
                }
            }
        }

        function scheduleMouseSend() {
            if (rafId === null) {
                rafId = requestAnimationFrame(() => {
                    rafId = null;
                    sendMouseMove();
                });
            }
        }

        // 1. 注册到 'mouse' 互斥槽位（激活时自动通知 touch.js 与 scroll.js 让出鼠标/滚轮控制权）
        const uhidMouseMode = ctx.input.registerMode(
            'uhid',
            {
                onActivate() {
                    enabled = true;
                    btn.classList.add('active');
                    resetMovementAndButtons(false);
                    sendUHID(createUHIDDestroyPacket());
                    sendUHID(createUHIDCreatePacket());
                    ctx.screen.requestPointerLock();
                },
                onDeactivate() {
                    if (!enabled) return;
                    resetMovementAndButtons(false);
                    enabled = false;
                    btn.classList.remove('active');
                    sendUHID(createUHIDDestroyPacket());
                    if (ctx.screen.isPointerLocked()) {
                        ctx.screen.exitPointerLock();
                    }
                },
            },
            'mouse'
        );

        // 2. 工具栏分隔符与开关按钮（卸载时由 ctx.ui 自动移除）
        ctx.ui.addSeparator();
        const btn = ctx.ui.addButton({
            id: 'uhidToggleBtn',
            title: 'UHID Mouse',
            iconPath:
                'M13 1.07V9h7c0-4.08-3.05-7.44-7-7.93zM4 15c0 4.42 3.58 8 8 8s8-3.58 8-8v-4H4v4zm7-13.93C7.05 1.56 4 4.92 4 9h7V1.07z',
            onClick: () => uhidMouseMode.toggle(),
        });

        // 3. 画布与指针锁定事件监听（全部绑定 ctx.signal，卸载时自动销毁）
        remoteCanvas.addEventListener(
            'mousedown',
            (event) => {
                if (!enabled) return;
                event.preventDefault();
                event.stopPropagation();

                // 若刚按过 Esc 退出指针锁定，本次点击仅重新捕获光标，不触发远程误点击
                if (!ctx.screen.isPointerLocked()) {
                    ctx.screen.requestPointerLock();
                    return;
                }

                if (event.button === 0) mouseButtons |= 0x01; // 左键
                if (event.button === 1) mouseButtons |= 0x04; // 中键
                if (event.button === 2) mouseButtons |= 0x02; // 右键

                sendUHID(createUHIDInputPacket(mouseButtons, 0, 0, 0));
            },
            { signal: ctx.signal }
        );

        remoteCanvas.addEventListener(
            'mouseup',
            (event) => {
                if (!enabled) return;
                event.preventDefault();
                event.stopPropagation();

                if (event.button === 0) mouseButtons &= ~0x01;
                if (event.button === 1) mouseButtons &= ~0x04;
                if (event.button === 2) mouseButtons &= ~0x02;

                sendUHID(createUHIDInputPacket(mouseButtons, 0, 0, 0));
            },
            { signal: ctx.signal }
        );

        remoteCanvas.addEventListener(
            'mousemove',
            (event) => {
                if (!enabled || !ctx.screen.isPointerLocked()) return;
                pendingMouseMove.deltaX += event.movementX || 0;
                pendingMouseMove.deltaY += event.movementY || 0;
                scheduleMouseSend();
            },
            { signal: ctx.signal }
        );

        remoteCanvas.addEventListener(
            'contextmenu',
            (event) => {
                if (enabled) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            },
            { signal: ctx.signal }
        );

        remoteCanvas.addEventListener(
            'wheel',
            (event) => {
                if (!enabled) return;
                event.preventDefault();
                event.stopPropagation();

                pendingMouseMove.wheel += -event.deltaY / 100;
                scheduleMouseSend();
            },
            { passive: false, signal: ctx.signal }
        );

        // 用户按 Esc 退出指针锁定时，若仍有按键处于按下状态，补发释放包防止卡键
        document.addEventListener(
            'pointerlockchange',
            () => {
                if (enabled && !ctx.screen.isPointerLocked()) {
                    resetMovementAndButtons(true);
                }
            },
            { signal: ctx.signal }
        );

        document.addEventListener(
            'pointerlockerror',
            (e) => {
                console.error('Pointer lock failed', e);
            },
            { signal: ctx.signal }
        );

        // 4. 插件禁用或卸载兜底
        ctx.onCleanup(() => {
            resetMovementAndButtons(false);
            if (enabled) {
                enabled = false;
                sendUHID(createUHIDDestroyPacket());
                if (ctx.screen.isPointerLocked()) {
                    ctx.screen.exitPointerLock();
                }
            }
        });
    },
});