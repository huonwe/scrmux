// /static/capabilities/keyboard.js
import { definePlugin, INPUT_ACTION } from '@scrmux/sdk';

const ACTION_DOWN = INPUT_ACTION.DOWN; // 0
const ACTION_UP = INPUT_ACTION.UP;     // 1

// Android KeyEvent Meta 掩码常量 (与 Android AKeyEvent / scrcpy / Go 后端一致)
const AMETA_SHIFT_ON = 0x01;
const AMETA_ALT_ON = 0x02;
const AMETA_ALT_LEFT_ON = 0x10;
const AMETA_ALT_RIGHT_ON = 0x20;
const AMETA_SHIFT_LEFT_ON = 0x40;
const AMETA_SHIFT_RIGHT_ON = 0x80;
const AMETA_CTRL_ON = 0x1000;
const AMETA_CTRL_LEFT_ON = 0x2000;
const AMETA_CTRL_RIGHT_ON = 0x4000;
const AMETA_META_ON = 0x10000;
const AMETA_META_LEFT_ON = 0x20000;
const AMETA_META_RIGHT_ON = 0x40000;
const AMETA_CAPS_LOCK_ON = 0x100000;

// 物理键位 (e.code) -> 协议键值映射表
const KEY_CODE_MAP = {
    Enter: 66,
    Backspace: 67,
    Delete: 112,
    Escape: 111,
    Home: 122,
    ArrowUp: 19,
    ArrowDown: 20,
    ArrowLeft: 21,
    ArrowRight: 22,
    Space: 62,
    Tab: 61,
    ShiftLeft: 59,
    ShiftRight: 60,
    ControlLeft: 113,
    ControlRight: 114,
    AltLeft: 57,
    AltRight: 58,
    MetaLeft: 117,
    MetaRight: 118,
    CapsLock: 115,
    PageUp: 92,
    PageDown: 93,
    End: 123,
    Insert: 124,
    Minus: 69,
    Equal: 70,
    BracketLeft: 71,
    BracketRight: 72,
    Backslash: 73,
    Semicolon: 74,
    Quote: 75,
    Backquote: 68,
    Comma: 55,
    Period: 56,
    Slash: 76,
};

for (let i = 0; i < 26; i++) {
    KEY_CODE_MAP['Key' + String.fromCharCode(65 + i)] = 29 + i;
}
for (let i = 0; i < 10; i++) {
    KEY_CODE_MAP['Digit' + i] = 7 + i;
}
for (let i = 1; i <= 12; i++) {
    KEY_CODE_MAP['F' + i] = 130 + i;
}

// 修饰键名称到协议键值的映射（供跨插件服务调用）
const MODIFIER_CODE_MAP = {
    ShiftLeft: 59,
    ShiftRight: 60,
    ControlLeft: 113,
    ControlRight: 114,
    AltLeft: 57,
    AltRight: 58,
    MetaLeft: 117,
    MetaRight: 118,
};

// 需要阻止浏览器默认行为的键位集合
const INTERCEPT_CODES = new Set([
    'Escape',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'Space', 'Tab', 'Backspace',
    'F1', 'F2', 'F3', 'F4', 'F5', 'F6',
    'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
]);

function getKeyCode(e) {
    if (e.code && KEY_CODE_MAP[e.code] !== undefined) {
        return KEY_CODE_MAP[e.code];
    }
    const isRight = e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT;
    if (e.key === 'Shift') return isRight ? 60 : 59;
    if (e.key === 'Control') return isRight ? 114 : 113;
    if (e.key === 'Alt') return isRight ? 58 : 57;
    if (e.key === 'Meta') return isRight ? 118 : 117;
    return null;
}

export default definePlugin({
    id: 'scrmux.builtin.keyboard',
    name: 'Standard Keyboard',
    version: '1.0.0',
    description: 'Physical keyboard input forwarding with Android AMETA modifier tracking.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control'],
        platforms: ['linux', 'windows', 'android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    // 最小权限原则：不创建 UI，仅申请键盘发包权限
    permissions: ['input:keyboard'],

    setup(ctx) {
        let enabled = false;
        let isUnmounting = false;

        ctx.input.onSlotChange('keyboard', (activeFullId) => {
            if (!activeFullId && !isUnmounting) {
                keyboardMode.activate();
            }
        });

        const pressedKeyCodes = new Set();
        const repeatCounts = new Map(); // keyCode -> 连续重复次数

        // 组装 Android AMETA 修饰键位掩码（兼容物理按键与虚拟修饰键）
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

            if (e && e.getModifierState && e.getModifierState('CapsLock')) {
                meta |= AMETA_CAPS_LOCK_ON;
            }

            return meta;
        }

        function sendKey(action, keyCode, repeat = 0, modifiers = 0) {
            ctx.net.sendKeyboard(action, keyCode, repeat, modifiers);
        }

        function releaseAllKeys() {
            if (pressedKeyCodes.size === 0) return;
            for (const keyCode of pressedKeyCodes) {
                sendKey(ACTION_UP, keyCode, 0, 0);
            }
            pressedKeyCodes.clear();
            repeatCounts.clear();
        }

        // 1. 注册到 'keyboard' 互斥槽位（替代原 UHIDKeyboardEnabled() 全局判断）
        //    后续 keyboard_uhid 插件激活时，宿主会自动触发这里的 onDeactivate() 并释放所有按键
        const keyboardMode = ctx.input.registerMode(
            'standard',
            {
                onActivate() {
                    enabled = true;
                },
                onDeactivate() {
                    enabled = false;
                    releaseAllKeys();
                },
            },
            'keyboard'
        );

        // 2. 注册跨插件服务（替代原先 export SendCtrlKey，供 trackpad 双指缩放或宏插件调用）
        ctx.services.register('keyboard:setModifier', (modifierName, isDown) => {
            if (!enabled) return false;
            const keyCode =
                typeof modifierName === 'number'
                    ? modifierName
                    : MODIFIER_CODE_MAP[modifierName];
            if (!keyCode) return false;

            if (isDown) {
                if (!pressedKeyCodes.has(keyCode)) {
                    pressedKeyCodes.add(keyCode);
                    repeatCounts.set(keyCode, 0);
                    sendKey(ACTION_DOWN, keyCode, 0, getModifiers(null));
                }
            } else if (pressedKeyCodes.has(keyCode)) {
                pressedKeyCodes.delete(keyCode);
                repeatCounts.delete(keyCode);
                sendKey(ACTION_UP, keyCode, 0, getModifiers(null));
            }
            return true;
        });

        ctx.services.register('keyboard:releaseAll', () => {
            releaseAllKeys();
        });

        // 3. 绑定全局事件（全部绑定 ctx.signal，卸载或禁用时自动销毁监听）
        document.addEventListener(
            'keydown',
            (e) => {
                if (!enabled) return;
                const target = e.target;
                if (
                    target instanceof HTMLElement &&
                    (target.tagName === 'INPUT' ||
                        target.tagName === 'TEXTAREA' ||
                        target.isContentEditable)
                ) {
                    return;
                }

                const keyCode = getKeyCode(e);
                if (keyCode === null) return;

                if (
                    INTERCEPT_CODES.has(e.code) ||
                    INTERCEPT_CODES.has(e.key) ||
                    e.ctrlKey ||
                    e.altKey
                ) {
                    e.preventDefault();
                    e.stopPropagation();
                }

                let repeat = 0;
                if (e.repeat) {
                    repeat = (repeatCounts.get(keyCode) || 0) + 1;
                } else if (pressedKeyCodes.has(keyCode)) {
                    return;
                }

                repeatCounts.set(keyCode, repeat);
                pressedKeyCodes.add(keyCode);

                sendKey(ACTION_DOWN, keyCode, repeat, getModifiers(e));
            },
            { capture: true, signal: ctx.signal }
        );

        document.addEventListener(
            'keyup',
            (e) => {
                if (!enabled) return;

                const keyCode = getKeyCode(e);
                if (keyCode === null) return;
                if (!pressedKeyCodes.has(keyCode)) return;

                e.preventDefault();
                pressedKeyCodes.delete(keyCode);
                repeatCounts.delete(keyCode);

                sendKey(ACTION_UP, keyCode, 0, getModifiers(e));
            },
            { capture: true, signal: ctx.signal }
        );

        window.addEventListener('blur', releaseAllKeys, { signal: ctx.signal });

        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) releaseAllKeys();
            },
            { signal: ctx.signal }
        );

        document.addEventListener(
            'pointerlockchange',
            () => {
                if (!ctx.screen.isPointerLocked()) releaseAllKeys();
            },
            { signal: ctx.signal }
        );

        // 4. 插件卸载兜底：防止用户在商店关闭插件瞬间仍有按键处于按下状态
        ctx.onCleanup(() => {
            isUnmounting = true;
            releaseAllKeys();
        });

        // 默认激活标准键盘模式（若 UHID 键盘插件随后激活，会自动接管该槽位）
        keyboardMode.activate();
    },
});