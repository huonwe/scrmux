import { UHIDKeyboardEnabled } from './state.js';
import { SendPacket } from '../connection.js';

const TYPE_KEY = 0x00;
const TYPE_KEY_ACTION_DOWN = 0;
const TYPE_KEY_ACTION_UP = 1;

// Android KeyEvent Meta 掩码常量 (与 Android AKeyEvent / scrcpy 一致)
const AMETA_SHIFT_ON       = 0x01;
const AMETA_ALT_ON         = 0x02;
const AMETA_ALT_LEFT_ON    = 0x10;
const AMETA_ALT_RIGHT_ON   = 0x20;
const AMETA_SHIFT_LEFT_ON  = 0x40;
const AMETA_SHIFT_RIGHT_ON = 0x80;
const AMETA_CTRL_ON        = 0x1000;
const AMETA_CTRL_LEFT_ON   = 0x2000;
const AMETA_CTRL_RIGHT_ON  = 0x4000;
const AMETA_META_ON        = 0x10000;
const AMETA_META_LEFT_ON   = 0x20000;
const AMETA_META_RIGHT_ON  = 0x40000;
const AMETA_CAPS_LOCK_ON   = 0x100000;

// 物理键位 (e.code) -> 协议键值映射表
const KEY_CODE_MAP = {
    "Enter": 66,
    "Backspace": 67,
    "Delete": 112,
    "Escape": 111,
    "Home": 122,
    "ArrowUp": 19,
    "ArrowDown": 20,
    "ArrowLeft": 21,
    "ArrowRight": 22,
    "Space": 62,
    "Tab": 61,
    "ShiftLeft": 59,
    "ShiftRight": 60,
    "ControlLeft": 113,
    "ControlRight": 114,
    "AltLeft": 57,
    "AltRight": 58,
    "MetaLeft": 117,
    "MetaRight": 118,
    "CapsLock": 115,
    "PageUp": 92,
    "PageDown": 93,
    "End": 123,
    "Insert": 124,
    "Minus": 69,
    "Equal": 70,
    "BracketLeft": 71,
    "BracketRight": 72,
    "Backslash": 73,
    "Semicolon": 74,
    "Quote": 75,
    "Backquote": 68,
    "Comma": 55,
    "Period": 56,
    "Slash": 76,
};

for (let i = 0; i < 26; i++) {
    KEY_CODE_MAP["Key" + String.fromCharCode(65 + i)] = 29 + i;
}
for (let i = 0; i < 10; i++) {
    KEY_CODE_MAP["Digit" + i] = 7 + i;
}
// 启用 F1-F12 映射（与 Go 后端 131..142 对齐）
for (let i = 1; i <= 12; i++) {
    KEY_CODE_MAP["F" + i] = 130 + i;
}

// 需要阻止浏览器默认行为的键位集合
const INTERCEPT_CODES = new Set([
    "Escape",
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
    "Space", "Tab", "Backspace",
    "F1", "F2", "F3", "F4", "F5", "F6",
    "F7", "F8", "F9", "F10", "F11", "F12",
]);

const pressedKeyCodes = new Set();
const repeatCounts = new Map(); // keyCode -> 连续重复次数

function getKeyCode(e) {
    if (e.code && KEY_CODE_MAP[e.code] !== undefined) {
        return KEY_CODE_MAP[e.code];
    }
    // 兜底：部分系统 / 输入法 / 远程桌面下左右修饰键的 e.code 可能为空
    const isRight = e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT;
    if (e.key === "Shift") {
        return isRight ? 60 : 59;
    }
    if (e.key === "Control") {
        return isRight ? 114 : 113;
    }
    if (e.key === "Alt") {
        return isRight ? 58 : 57;
    }
    if (e.key === "Meta") {
        return isRight ? 118 : 117;
    }
    return null;
}

// 组装 Android AMETA 修饰键位掩码（兼容物理按键与 SendCtrlKey 等虚拟修饰键）
function getModifiers(e) {
    let meta = 0;

    const leftShift = pressedKeyCodes.has(59);
    const rightShift = pressedKeyCodes.has(60);
    if ((e && e.shiftKey) || leftShift || rightShift) {
        meta |= AMETA_SHIFT_ON;
        if (leftShift) meta |= AMETA_SHIFT_LEFT_ON;
        if (rightShift) meta |= AMETA_SHIFT_RIGHT_ON;
    }

    const leftAlt = pressedKeyCodes.has(57);
    const rightAlt = pressedKeyCodes.has(58);
    if ((e && e.altKey) || leftAlt || rightAlt) {
        meta |= AMETA_ALT_ON;
        if (leftAlt) meta |= AMETA_ALT_LEFT_ON;
        if (rightAlt) meta |= AMETA_ALT_RIGHT_ON;
    }

    const leftCtrl = pressedKeyCodes.has(113);
    const rightCtrl = pressedKeyCodes.has(114);
    if ((e && e.ctrlKey) || leftCtrl || rightCtrl) {
        meta |= AMETA_CTRL_ON;
        if (leftCtrl) meta |= AMETA_CTRL_LEFT_ON;
        if (rightCtrl) meta |= AMETA_CTRL_RIGHT_ON;
    }

    const leftMeta = pressedKeyCodes.has(117);
    const rightMeta = pressedKeyCodes.has(118);
    if ((e && e.metaKey) || leftMeta || rightMeta) {
        meta |= AMETA_META_ON;
        if (leftMeta) meta |= AMETA_META_LEFT_ON;
        if (rightMeta) meta |= AMETA_META_RIGHT_ON;
    }

    if (e && e.getModifierState && e.getModifierState("CapsLock")) {
        meta |= AMETA_CAPS_LOCK_ON;
    }

    return meta;
}

function releaseAllKeys() {
    if (pressedKeyCodes.size === 0) return;
    for (const keyCode of pressedKeyCodes) {
        sendKeyboardEvent(TYPE_KEY_ACTION_UP, keyCode, 0, 0);
    }
    pressedKeyCodes.clear();
    repeatCounts.clear();
}

// 统一使用捕获阶段监听 keydown
document.addEventListener('keydown', (e) => {
    if (UHIDKeyboardEnabled()) {
        return;
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) {
        return;
    }

    const keyCode = getKeyCode(e);
    if (keyCode === null) return;

    // 拦截 ESC、F1-F12、方向键及 Ctrl/Alt 组合键
    if (INTERCEPT_CODES.has(e.code) || INTERCEPT_CODES.has(e.key) || e.ctrlKey || e.altKey) {
        e.preventDefault();
        e.stopPropagation();
    }

    // 计算长按重复次数（首次按下为 0，长按连发递增 1, 2, 3...）
    let repeat = 0;
    if (e.repeat) {
        repeat = (repeatCounts.get(keyCode) || 0) + 1;
    } else if (pressedKeyCodes.has(keyCode)) {
        return;
    }

    repeatCounts.set(keyCode, repeat);
    pressedKeyCodes.add(keyCode);

    sendKeyboardEvent(TYPE_KEY_ACTION_DOWN, keyCode, repeat, getModifiers(e));
}, true);

document.addEventListener('keyup', (e) => {
    if (UHIDKeyboardEnabled()) {
        return;
    }

    const keyCode = getKeyCode(e);
    if (keyCode === null) return;

    // 只有之前确实发送过 DOWN 的键才发送 UP（避免输入框内打字抬起时误发 UP 包）
    if (!pressedKeyCodes.has(keyCode)) return;

    e.preventDefault();
    pressedKeyCodes.delete(keyCode);
    repeatCounts.delete(keyCode);

    sendKeyboardEvent(TYPE_KEY_ACTION_UP, keyCode, 0, getModifiers(e));
}, true);

window.addEventListener('blur', releaseAllKeys);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAllKeys();
});
document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement) releaseAllKeys();
});

function sendKeyboardEvent(action, keyCode, repeat = 0, modifiers = 0) {
    const packet = createKeyPacket(action, keyCode, repeat, modifiers);
    SendPacket(packet);
}

// 12 字节协议包:
// [0]    Type      (uint8,  1 byte)
// [1]    Action    (uint8,  1 byte)
// [2..3] KeyCode   (uint16, 2 bytes, BigEndian)
// [4..7] Repeat    (uint32, 4 bytes, BigEndian)
// [8..11]Modifiers (uint32, 4 bytes, BigEndian)
function createKeyPacket(action, keyCode, repeat, modifiers) {
    const buffer = new ArrayBuffer(12);
    const view = new DataView(buffer);
    view.setUint8(0, TYPE_KEY);
    view.setUint8(1, action);
    view.setUint16(2, keyCode, false);
    view.setUint32(4, repeat, false);
    view.setUint32(8, modifiers, false);
    return buffer;
}

export function SendCtrlKey(isDown) {
    const keyCode = 113; // Control 左键
    if (isDown) {
        if (!pressedKeyCodes.has(keyCode)) {
            pressedKeyCodes.add(keyCode);
            repeatCounts.set(keyCode, 0);
            sendKeyboardEvent(TYPE_KEY_ACTION_DOWN, keyCode, 0, getModifiers(null));
        }
    } else {
        if (pressedKeyCodes.has(keyCode)) {
            pressedKeyCodes.delete(keyCode);
            repeatCounts.delete(keyCode);
            sendKeyboardEvent(TYPE_KEY_ACTION_UP, keyCode, 0, getModifiers(null));
        }
    }
}