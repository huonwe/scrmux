import { ANDROID_TOOLBAR_BUTTONS } from './builtin/buttons-android.js';
import { CLIPBOARD_TOOLBAR_BUTTONS } from './builtin/clipboard.js';
import { FILES_ANDROID_TOOLBAR_BUTTONS } from './builtin/files-android.js';
import { SHARE_TOOLBAR_BUTTONS } from './builtin/share.js';
import { SHELL_ANDROID_TOOLBAR_BUTTONS } from './builtin/shell-android.js';
import { TRACKPAD_TOOLBAR_BUTTONS } from './builtin/trackpad.js';
import { TOOLBAR_LAYOUT_BUTTONS } from './builtin/toolbar-layout.js';
import { FULLSCREEN_TOOLBAR_BUTTONS } from './builtin/fullscreen.js';
import { WEBSR_TOOLBAR_BUTTONS } from './builtin/websr.js';
import { TRANSLATE_TOOLBAR_BUTTONS } from './builtin/ocr-translate.js';
export const BUILTIN_PLUGINS = [
    [
        {
            id: 'scrmux.builtin.fullscreen',
            name: 'Fullscreen & Keyboard Lock',
            description: 'Toggle container fullscreen mode with Escape/F11 keyboard lock support.',
            scope: 'global',
            iconPath: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
            permissions: ['ui:toolbar'],
            toolbarButtons: FULLSCREEN_TOOLBAR_BUTTONS,
        },
        '/static/builtin/fullscreen.js',
    ],
    [
        {
            id: 'scrmux.builtin.websr',
            name: 'WebSR Super Resolution',
            description: 'Real-time WebGPU neural video upscaling for remote streams.',
            scope: 'global',
            iconPath:
                'm12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2zm7 13 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z',
            permissions: ['ui:toolbar', 'screen:read'],
            toolbarButtons: WEBSR_TOOLBAR_BUTTONS,
        },
        '/static/builtin/websr.js',
    ],
    [
        {
            id: 'scrmux.builtin.ocr-translate',
            name: 'Screen OCR & Translate',
            description: 'Select any screen region for real-time PaddleOCR recognition and LLM translation overlay.',
            scope: 'global',
            iconPath:
                'M12.87 15.07l-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z',
            permissions: ['ui:toolbar', 'ui:overlay', 'screen:read', 'storage'],
            toolbarButtons: TRANSLATE_TOOLBAR_BUTTONS,
        },
        '/static/builtin/ocr-translate.js',
    ],
    [
        {
            id: 'scrmux.builtin.keyboard',
            name: 'Standard Keyboard',
            match: { abilities: ['can_input'], platforms: ['linux', 'windows', 'android'], requiredPermissionMask: 0b010 },
            permissions: ['input:keyboard'],
        },
        '/static/builtin/keyboard.js',
    ],
    [
        {
            id: 'scrmux.builtin.mouse',
            name: 'Pointer Lock Mouse',
            match: { abilities: ['can_input'], platforms: ['linux', 'windows'], requiredPermissionMask: 0b010 },
            permissions: ['input:mouse'],
        },
        '/static/builtin/mouse.js',
    ],
    [
        {
            id: 'scrmux.builtin.touch',
            name: 'Direct Touch Screen',
            match: { abilities: ['can_input'], platforms: ['linux', 'windows', 'android'], requiredPermissionMask: 0b010 },
            permissions: ['input:touch'],
        },
        '/static/builtin/touch.js',
    ],
    [
        {
            id: 'scrmux.builtin.scroll',
            name: 'Android Wheel Scroll',
            match: { abilities: ['can_input'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:touch'],
        },
        '/static/builtin/scroll.js',
    ],
    [
        {
            id: 'scrmux.builtin.clipboard',
            name: 'Clipboard Sync',
            description:
                'Synchronizes clipboard text between the browser and the remote device across all platforms.',
            match: { abilities: ['can_clipboard'], requiredPermissionMask: 0b010 },
            permissions: ['clipboard:read', 'clipboard:write', 'ui:toolbar'],
            toolbarButtons: CLIPBOARD_TOOLBAR_BUTTONS,
        },
        '/static/builtin/clipboard.js',
    ],
    [
        {
            id: 'scrmux.builtin.buttons-android',
            name: 'Android Navigation & Hardware Buttons',
            description: 'Toolbar hardware controls (Volume, Power, Back, Home, Overview, Rotate) and portrait auto-rotation for Android.',
            iconPath: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
            match: { abilities: ['can_input'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:buttons', 'ui:toolbar'],
            toolbarButtons: ANDROID_TOOLBAR_BUTTONS,
        },
        '/static/builtin/buttons-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.files-android',
            name: 'Android Files',
            description: 'Drag-and-drop file/APK push and remote /sdcard file browser for Android devices.',
            iconPath: 'M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z',
            match: { abilities: ['can_input'], platforms: ['android'], requiredPermissionMask: 0b011 },
            permissions: ['input:files'],
            toolbarButtons: FILES_ANDROID_TOOLBAR_BUTTONS,
        },
        '/static/builtin/files-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.terminal',
            name: 'Interactive Web Terminal',
            description: 'Floating interactive WebSocket PTY terminal for Android shell sessions.',
            iconPath:
                'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM7.5 15l-1.4-1.4L8.7 11 6.1 8.4 7.5 7l4 4-4 4zm7.5 0h-4v-2h4v2z',
            match: {
                abilities: ['can_input', 'can_shell'],
                platforms: ['android'],
                requiredPermissionMask: 0b011,
            },
            permissions: ['ui:toolbar', 'ui:overlay'],
            toolbarButtons: SHELL_ANDROID_TOOLBAR_BUTTONS,
        },
        '/static/builtin/shell-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.trackpad',
            name: 'Touchpad Mode',
            description:
                'Relative trackpad pointer control with two-finger scroll, pinch-to-zoom, and tap gestures.',
            iconPath:
                'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 11H4V6h16v9zM4 18v-1h7v1H4zm9 0v-1h7v1h-7z',
            match: {
                abilities: ['can_input'],
                platforms: ['linux', 'windows'],
                requiredPermissionMask: 0b010,
            },
            permissions: ['input:mouse', 'input:keyboard', 'ui:toolbar'],
            toolbarButtons: TRACKPAD_TOOLBAR_BUTTONS,
        },
        '/static/builtin/trackpad.js',
    ],
    [
        {
            id: 'scrmux.builtin.status-overlay',
            name: 'Session Status Overlay',
            scope: 'global',
            exclusiveSlot: 'status-overlay',
            permissions: ['ui:overlay'],
        },
        '/static/builtin/status-overlay-default.js',
    ],
    [
        {
            id: 'scrmux.builtin.statistics',
            name: 'Stream Statistics',
            description: 'Real-time bitrate, FPS, RTT, packet loss, and decode queue HUD.',
            iconPath: 'M3 3h2v18H3zm4 10h3v6H7zm5-5h3v11h-3zm5-4h3v15h-3z',
            permissions: ['ui:toolbar', 'ui:overlay', 'screen:read'],
            toolbarButtons: [
                {
                    id: 'statisticsToggleBtn',
                    title: 'Stream statistics',
                    iconPath: 'M3 3h2v18H3zm4 10h3v6H7zm5-5h3v11h-3zm5-4h3v15h-3z',
                    toggle: true,
                },
            ],
        },
        '/static/builtin/statistics.js',
    ],
    [
        {
            id: 'scrmux.builtin.share',
            name: 'Session Share',
            description: 'Generate temporary view or control share links for the active session.',
            iconPath:
                'M18 16.08c-.76 0-1.44.3-1.96.77l-7.12-4.14a3.1 3.1 0 0 0 0-1.42l7.05-4.11a3 3 0 1 0-.94-1.73L7.98 9.56a3 3 0 1 0 0 4.88l7.12 4.16a3 3 0 1 0 2.9-2.52z',
            match: {
                requiredPermissionMask: 0b111,
            },
            permissions: ['ui:toolbar'],
            toolbarButtons: SHARE_TOOLBAR_BUTTONS,
        },
        '/static/builtin/share.js',
    ],
    [
        {
            id: 'scrmux.builtin.toolbar-layout',
            name: 'Toolbar Layout Organizer',
            description: 'Reorder control bar buttons and manage normal or collapsible separator groups.',
            scope: 'global',
            iconPath:
                'M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2zm14 1.59L15.59 16 18 18.41 20.41 16 19 14.59l-1 1-1-1z',
            permissions: ['ui:toolbar', 'ui:toolbar-layout'],
            toolbarButtons: TOOLBAR_LAYOUT_BUTTONS,
        },
        '/static/builtin/toolbar-layout.js',
    ],
];