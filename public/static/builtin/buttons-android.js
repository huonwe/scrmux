// /static/builtin/buttons_android.js
import { definePlugin, INPUT_ACTION } from '@scrmux/sdk';

const KEYCODE_HOME = 3;
const KEYCODE_BACK = 4;
const KEYCODE_VOLUME_UP = 24;
const KEYCODE_VOLUME_DOWN = 25;
const KEYCODE_POWER = 26;
const KEYCODE_APP_SWITCH = 187;

const ROTATE_COOLDOWN_MS = 1000; // 冷却时间：等待 Android 完成旋转并回传新分辨率帧
const RESIZE_DEBOUNCE_MS = 250;

export const ANDROID_TOOLBAR_BUTTONS = [
    {
        id: 'volumeUpButton',
        title: 'Volume Up',
        iconPath: 'M3 9v6h4l5 5V4L7 9H3zm13 2h2V9h2v2h2v2h-2v2h-2v-2h-2z',
    },
    {
        id: 'volumeDownButton',
        title: 'Volume Down',
        iconPath: 'M3 9v6h4l5 5V4L7 9H3zm13 2h5v2h-5z',
    },
    {
        id: 'powerButton',
        title: 'Power',
        iconPath:
            'M13 3h-2v10h2V3zm4.83 2.17-1.42 1.42C17.99 7.86 19 9.81 19 12c0 3.87-3.13 7-7 7s-7-3.13-7-7c0-2.19 1.01-4.14 2.58-5.42L6.17 5.17C4.23 6.82 3 9.26 3 12c0 4.97 4.03 9 9 9s9-4.03 9-9c0-2.74-1.23-5.18-3.17-6.83z',
    },
    {
        id: 'backButton',
        title: 'Back',
        iconPath: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
    },
    {
        id: 'homeButton',
        title: 'Home',
        iconPath: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
    },
    {
        id: 'menuButton',
        title: 'Overview',
        iconPath: 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z',
    },
    {
        id: 'rotateButton',
        title: 'Rotate Screen',
        iconPath:
            'M5 10a7 7 0 0 1 7-7v3l4-4-4-4v3a9 9 0 0 0-9 9h2zm14 4a7 7 0 0 1-7 7v-3l-4 4 4 4v-3a9 9 0 0 0 9-9h-2z',
    },
];

export default definePlugin({
    id: 'scrmux.builtin.buttons-android',
    name: 'Android Navigation & Hardware Buttons',
    version: '1.0.0',
    description:
        'Toolbar hardware controls (Volume, Power, Back, Home, Overview, Rotate) and portrait auto-rotation for Android.',
    author: 'scrmux',
    iconPath: 'M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24c-2.86-1.21-6.08-1.21-8.94 0L5.65 5.67c-.19-.28-.54-.37-.83-.22-.3.16-.42.54-.26.85l1.84 3.18C4.8 10.85 3.5 12.62 3.5 14.5h17c0-1.88-1.3-3.65-2.9-5.02zM7 12.75c-.41 0-.75-.34-.75-.75s.34-.75.75-.75.75.34.75.75-.34.75-.75.75zm10 0c-.41 0-.75-.34-.75-.75s.34-.75.75-.75.75.34.75.75-.34.75-.75.75z',
    match: {
        abilities: ['can_input'],
        platforms: ['android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:keyboard', 'ui:toolbar'],
    toolbarButtons: ANDROID_TOOLBAR_BUTTONS,

    setup(ctx) {
        let manualRotated = false;
        let resizeTimer = null;
        let lastRotateAt = 0;
        let isPowerPressed = false;

        function pressButton(keyCode) {
            ctx.net.sendKeyboard(INPUT_ACTION.DOWN, keyCode, 0, 0);
        }

        function releaseButton(keyCode) {
            ctx.net.sendKeyboard(INPUT_ACTION.UP, keyCode, 0, 0);
        }

        function clickButton(keyCode) {
            pressButton(keyCode);
            releaseButton(keyCode);
        }

        function pressPower() {
            if (isPowerPressed) return;
            isPowerPressed = true;
            pressButton(KEYCODE_POWER);
        }

        function releasePower() {
            if (!isPowerPressed) return;
            isPowerPressed = false;
            releaseButton(KEYCODE_POWER);
        }

        function triggerManualRotate() {
            ctx.net.sendRotate();
            manualRotated = true;
        }

        function checkOrientation() {
            const caps = ctx.net.getCapabilities();
            if (manualRotated || !caps?.canInput() || !caps?.isAndroid()) return;

            // 冷却期内跳过检测，防止新分辨率尚未生效时重复发送旋转指令
            if (Date.now() - lastRotateAt < ROTATE_COOLDOWN_MS) return;

            const res = ctx.screen.getVideoResolution();
            if (!res || !res.width || !res.height) return;

            // 排除正方形窗口边界情况
            if (window.innerWidth === window.innerHeight) return;

            const isPagePortrait = window.innerHeight > window.innerWidth;
            const isVideoLandscape = res.width > res.height;

            // 仅在“浏览器调成竖屏”且“Android 仍是横屏”时发送旋转
            if (isPagePortrait === isVideoLandscape) {
                lastRotateAt = Date.now();
                ctx.net.sendRotate();
            }
        }

        // 1. 窗口尺寸防抖监听（绑定 ctx.signal，卸载时自动销毁）
        window.addEventListener(
            'resize',
            () => {
                clearTimeout(resizeTimer);
                resizeTimer = setTimeout(checkOrientation, RESIZE_DEBOUNCE_MS);
            },
            { signal: ctx.signal }
        );

        window.addEventListener('blur', releasePower, { signal: ctx.signal });

        // 2. 按 id 认领 manifest.toolbarButtons 中声明的按钮并绑定事件
        ctx.ui.addButton({
            id: 'volumeUpButton',
            onClick: () => clickButton(KEYCODE_VOLUME_UP),
        });

        ctx.ui.addButton({
            id: 'volumeDownButton',
            onClick: () => clickButton(KEYCODE_VOLUME_DOWN),
        });

        const powerBtn = ctx.ui.addButton({
            id: 'powerButton',
        });
        // 使用 pointer 事件兼容触屏长按与鼠标长按，并防止未按下时 pointerleave 误发 UP 包
        powerBtn.addEventListener('pointerdown', pressPower, { signal: ctx.signal });
        powerBtn.addEventListener('pointerup', releasePower, { signal: ctx.signal });
        powerBtn.addEventListener('pointerleave', releasePower, { signal: ctx.signal });
        powerBtn.addEventListener('pointercancel', releasePower, { signal: ctx.signal });

        ctx.ui.addButton({
            id: 'backButton',
            onClick: () => clickButton(KEYCODE_BACK),
        });

        ctx.ui.addButton({
            id: 'homeButton',
            onClick: () => clickButton(KEYCODE_HOME),
        });

        ctx.ui.addButton({
            id: 'menuButton',
            onClick: () => clickButton(KEYCODE_APP_SWITCH),
        });

        ctx.ui.addButton({
            id: 'rotateButton',
            onClick: triggerManualRotate,
        });

        // 3. 插件卸载清理：释放未抬起的电源键并清除防抖定时器
        ctx.onCleanup(() => {
            clearTimeout(resizeTimer);
            releasePower();
        });
    },
});