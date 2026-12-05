import { UHIDKeyboardEnabled } from './state.js';
import { SendPacket } from '../connection.js';

const TYPE_KEY = 0x00;
const TYPE_KEY_ACTION_DOWN = 0;
const TYPE_KEY_ACTION_UP = 1;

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
    return null;
}

function releaseAllKeys() {
    if (pressedKeyCodes.size === 0) return;
    for (const keyCode of pressedKeyCodes) {
        sendKeyboardEvent(TYPE_KEY_ACTION_UP, keyCode);
    }
    pressedKeyCodes.clear();
}

// 统一使用捕获阶段监听 keydown（删掉了原本重复的第二个 keydown 监听器）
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

    // 过滤长按自动重复，仅在首次按下时发送 DOWN
    if (e.repeat || pressedKeyCodes.has(keyCode)) return;

    pressedKeyCodes.add(keyCode);
    sendKeyboardEvent(TYPE_KEY_ACTION_DOWN, keyCode);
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
    sendKeyboardEvent(TYPE_KEY_ACTION_UP, keyCode);
}, true);

window.addEventListener('blur', releaseAllKeys);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAllKeys();
});
document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement) releaseAllKeys();
});

function sendKeyboardEvent(action, keyCode) {
    const packet = createKeyPacket(action, keyCode);
    SendPacket(packet);
}

function createKeyPacket(action, keyCode) {
    const buffer = new ArrayBuffer(4);
    const view = new DataView(buffer);
    view.setUint8(0, TYPE_KEY);
    view.setUint8(1, action);
    view.setUint16(2, keyCode, false);
    return buffer;
}

export function SendCtrlKey(isDown) {
    const keyCode = 113; // Control 左键
    if (isDown) {
        if (!pressedKeyCodes.has(keyCode)) {
            pressedKeyCodes.add(keyCode);
            sendKeyboardEvent(TYPE_KEY_ACTION_DOWN, keyCode);
        }
    } else {
        if (pressedKeyCodes.has(keyCode)) {
            pressedKeyCodes.delete(keyCode);
            sendKeyboardEvent(TYPE_KEY_ACTION_UP, keyCode);
        }
    }
}