// /static/capabilities/keyboard_uhid.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const UHID_KEYBOARD_MSG_CREATE = 12;
const UHID_KEYBOARD_MSG_INPUT = 13;
const UHID_KEYBOARD_MSG_DESTROY = 14;

const UHID_KEYBOARD_ID = 1;
const UHID_KEYBOARD_NAME = 'Virtual Keyboard';

// 键盘 HID 描述符 (Standard Boot/Report Keyboard)
const KEYBOARD_REPORT_DESCRIPTOR = new Uint8Array([
    0x05, 0x01,       // Usage Page (Generic Desktop)
    0x09, 0x06,       // Usage (Keyboard)
    0xA1, 0x01,       // Collection (Application)
    0x05, 0x07,       //   Usage Page (Key Codes)
    0x19, 0xE0,       //   Usage Minimum (224)
    0x29, 0xE7,       //   Usage Maximum (231)
    0x15, 0x00,       //   Logical Minimum (0)
    0x25, 0x01,       //   Logical Maximum (1)
    0x75, 0x01,       //   Report Size (1)
    0x95, 0x08,       //   Report Count (8)
    0x81, 0x02,       //   Input (Data, Variable, Absolute) ; Modifier byte
    0x95, 0x01,       //   Report Count (1)
    0x75, 0x08,       //   Report Size (8)
    0x81, 0x01,       //   Input (Constant) ; Reserved byte
    0x95, 0x05,       //   Report Count (5)
    0x75, 0x01,       //   Report Size (1)
    0x05, 0x08,       //   Usage Page (LEDs)
    0x19, 0x01,       //   Usage Minimum (1)
    0x29, 0x05,       //   Usage Maximum (5)
    0x91, 0x02,       //   Output (Data, Variable, Absolute) ; LED report
    0x95, 0x01,       //   Report Count (1)
    0x75, 0x03,       //   Report Size (3)
    0x91, 0x01,       //   Output (Constant) ; LED report padding
    0x95, 0x06,       //   Report Count (6)
    0x75, 0x08,       //   Report Size (8)
    0x15, 0x00,       //   Logical Minimum (0)
    0x25, 0x65,       //   Logical Maximum (101)
    0x05, 0x07,       //   Usage Page (Key Codes)
    0x19, 0x00,       //   Usage Minimum (0)
    0x29, 0x65,       //   Usage Maximum (101)
    0x81, 0x00,       //   Input (Data, Array) ; Key arrays (6 bytes)
    0xC0              // End Collection
]);

// JS Code -> HID Usage ID 映射
const KEY_MAP = {
    KeyA: 0x04, KeyB: 0x05, KeyC: 0x06, KeyD: 0x07, KeyE: 0x08,
    KeyF: 0x09, KeyG: 0x0A, KeyH: 0x0B, KeyI: 0x0C, KeyJ: 0x0D,
    KeyK: 0x0E, KeyL: 0x0F, KeyM: 0x10, KeyN: 0x11, KeyO: 0x12,
    KeyP: 0x13, KeyQ: 0x14, KeyR: 0x15, KeyS: 0x16, KeyT: 0x17,
    KeyU: 0x18, KeyV: 0x19, KeyW: 0x1A, KeyX: 0x1B, KeyY: 0x1C, KeyZ: 0x1D,
    Digit1: 0x1E, Digit2: 0x1F, Digit3: 0x20, Digit4: 0x21, Digit5: 0x22,
    Digit6: 0x23, Digit7: 0x24, Digit8: 0x25, Digit9: 0x26, Digit0: 0x27,
    Enter: 0x28, Escape: 0x29, Backspace: 0x2A, Tab: 0x2B, Space: 0x2C,
    Minus: 0x2D, Equal: 0x2E, BracketLeft: 0x2F, BracketRight: 0x30,
    Backslash: 0x31, Semicolon: 0x33, Quote: 0x34, Backquote: 0x35,
    Comma: 0x36, Period: 0x37, Slash: 0x38, CapsLock: 0x39,
    F1: 0x3A, F2: 0x3B, F3: 0x3C, F4: 0x3D, F5: 0x3E, F6: 0x3F,
    F7: 0x40, F8: 0x41, F9: 0x42, F10: 0x43, F11: 0x44, F12: 0x45,
    PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49,
    Home: 0x4A, PageUp: 0x4B, Delete: 0x4C, End: 0x4D, PageDown: 0x4E,
    ArrowRight: 0x4F, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52,
    NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56,
    NumpadAdd: 0x57, NumpadEnter: 0x58, Numpad1: 0x59, Numpad2: 0x5A,
    Numpad3: 0x5B, Numpad4: 0x5C, Numpad5: 0x5D, Numpad6: 0x5E,
    Numpad7: 0x5F, Numpad8: 0x60, Numpad9: 0x61, Numpad0: 0x62, NumpadDecimal: 0x63,
    ContextMenu: 0x65,
};

const MODIFIER_MAP = {
    ControlLeft: 0x01,
    ShiftLeft: 0x02,
    AltLeft: 0x04,
    MetaLeft: 0x08,
    ControlRight: 0x10,
    ShiftRight: 0x20,
    AltRight: 0x40,
    MetaRight: 0x80,
};

function resolveKeyCode(event) {
    if (event.code) return event.code;

    // 当物理扫描码丢失（event.code === ""）时，用 event.key + event.location 兜底
    const isRight = event.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT;
    if (event.key === 'Shift') return isRight ? 'ShiftRight' : 'ShiftLeft';
    if (event.key === 'Control') return isRight ? 'ControlRight' : 'ControlLeft';
    if (event.key === 'Alt') return isRight ? 'AltRight' : 'AltLeft';
    if (event.key === 'Meta') return isRight ? 'MetaRight' : 'MetaLeft';
    return '';
}

function createUHIDKeyboardCreatePacket() {
    const encoder = new TextEncoder();
    const nameBytes = encoder.encode(UHID_KEYBOARD_NAME).slice(0, 255);
    const descriptor = KEYBOARD_REPORT_DESCRIPTOR;

    const buffer = new ArrayBuffer(8 + nameBytes.length + 2 + descriptor.length);
    const view = new DataView(buffer);
    const uint8View = new Uint8Array(buffer);

    let offset = 0;
    view.setUint8(offset, UHID_KEYBOARD_MSG_CREATE); offset += 1;
    view.setUint16(offset, UHID_KEYBOARD_ID, false); offset += 2;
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

function createUHIDKeyboardInputPacket(modifiers, keys) {
    // Report Size: 8 bytes -> [Modifiers(1B), Reserved(1B), Keys(6B)]
    const reportSize = 8;
    const buffer = new ArrayBuffer(1 + 2 + 2 + reportSize);
    const view = new DataView(buffer);

    let offset = 0;
    view.setUint8(offset, UHID_KEYBOARD_MSG_INPUT); offset += 1;
    view.setUint16(offset, UHID_KEYBOARD_ID, false); offset += 2;
    view.setUint16(offset, reportSize, false); offset += 2;

    view.setUint8(offset, modifiers); offset += 1;
    view.setUint8(offset, 0); offset += 1; // Reserved

    for (let i = 0; i < 6; i++) {
        view.setUint8(offset, i < keys.length ? keys[i] : 0);
        offset += 1;
    }

    return buffer;
}

function createUHIDKeyboardDestroyPacket() {
    const buffer = new ArrayBuffer(3);
    const view = new DataView(buffer);
    view.setUint8(0, UHID_KEYBOARD_MSG_DESTROY);
    view.setUint16(1, UHID_KEYBOARD_ID, false);
    return buffer;
}

export default definePlugin({
    id: 'scrmux.builtin.keyboard-uhid',
    name: 'Android UHID Virtual Keyboard',
    version: '1.0.0',
    description: 'Kernel-level UHID HID keyboard forwarding for Android with full modifier and F1-F12 support.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control', 'can_uhid'],
        platforms: ['android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:keyboard', 'ui:toolbar'],

    setup(ctx) {
        let enabled = false;
        // 每个会话实例独立维护按键集合，防止重连残留
        const pressedKeys = new Set();
        let currentModifiers = 0;

        function sendUHID(packet) {
            ctx.net.sendUHID(packet, PERMISSIONS.INPUT_KEYBOARD);
        }

        function sendKeyboardReport() {
            if (!enabled) return;
            sendUHID(createUHIDKeyboardInputPacket(currentModifiers, Array.from(pressedKeys)));
        }

        function releaseAllKeys(sendReport = true) {
            const hadActive = pressedKeys.size > 0 || currentModifiers !== 0;
            pressedKeys.clear();
            currentModifiers = 0;
            if (sendReport && hadActive && enabled) {
                sendKeyboardReport();
            }
        }

        // 1. 注册到 'keyboard' 互斥槽位（激活时自动停用 standard keyboard，关闭时交还）
        const uhidKeyboardMode = ctx.input.registerMode(
            'uhid',
            {
                onActivate() {
                    enabled = true;
                    btn.classList.add('active');
                    releaseAllKeys(false);
                    sendUHID(createUHIDKeyboardDestroyPacket());
                    sendUHID(createUHIDKeyboardCreatePacket());
                },
                onDeactivate() {
                    if (!enabled) return;
                    releaseAllKeys(true);
                    enabled = false;
                    btn.classList.remove('active');
                    sendUHID(createUHIDKeyboardDestroyPacket());
                },
            },
            'keyboard'
        );

        // 2. 工具栏开关按钮（卸载时由 ctx.ui 自动移除）
        const btn = ctx.ui.addButton({
            id: 'uhidKeyboardToggleBtn',
            title: 'UHID Keyboard',
            iconPath:
                'M20 5H4c-1.1 0-1.99.9-1.99 2L2 17c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm-9 3h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zm-1 2H5v-2h2v2zm0-3H5V8h2v2zm9 7H8v-2h8v2zm0-4h-2v-2h2v2zm0-3h-2V8h2v2zm3 3h-2v-2h2v2zm0-3h-2V8h2v2z',
            onClick: () => uhidKeyboardMode.toggle(),
        });

        // 3. 全局按键与焦点事件监听（绑定 ctx.signal，禁用或卸载时自动销毁）
        document.addEventListener(
            'keydown',
            (event) => {
                if (!enabled) return;
                event.preventDefault();

                const code = resolveKeyCode(event);
                let changed = false;

                if (MODIFIER_MAP[code]) {
                    const newMods = currentModifiers | MODIFIER_MAP[code];
                    if (newMods !== currentModifiers) {
                        currentModifiers = newMods;
                        changed = true;
                    }
                } else if (KEY_MAP[code]) {
                    const hidCode = KEY_MAP[code];
                    if (!pressedKeys.has(hidCode)) {
                        pressedKeys.add(hidCode);
                        changed = true;
                    }
                }

                if (changed) {
                    sendKeyboardReport();
                }
            },
            { signal: ctx.signal }
        );

        document.addEventListener(
            'keyup',
            (event) => {
                if (!enabled) return;
                event.preventDefault();

                const code = resolveKeyCode(event);
                let changed = false;

                if (MODIFIER_MAP[code]) {
                    const newMods = currentModifiers & ~MODIFIER_MAP[code];
                    if (newMods !== currentModifiers) {
                        currentModifiers = newMods;
                        changed = true;
                    }
                } else if (KEY_MAP[code]) {
                    const hidCode = KEY_MAP[code];
                    if (pressedKeys.has(hidCode)) {
                        pressedKeys.delete(hidCode);
                        changed = true;
                    }
                }

                if (changed) {
                    sendKeyboardReport();
                }
            },
            { signal: ctx.signal }
        );

        window.addEventListener('blur', () => releaseAllKeys(true), { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) releaseAllKeys(true);
            },
            { signal: ctx.signal }
        );

        // 4. 插件卸载兜底
        ctx.onCleanup(() => {
            releaseAllKeys(false);
            if (enabled) {
                enabled = false;
                sendUHID(createUHIDKeyboardDestroyPacket());
            }
        });
    },
});