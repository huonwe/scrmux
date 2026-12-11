export const BUILTIN_PLUGINS = [
    [
        {
            id: 'scrmux.builtin.keyboard',
            name: 'Standard Keyboard',
            match: { requiresCapabilities: ['can_control'], platforms: ['linux', 'windows', 'android'], requiredPermissionMask: 0b010 },
            permissions: ['input:keyboard'],
        },
        '/static/builtin/keyboard.js',
    ],
    [
        {
            id: 'scrmux.builtin.mouse',
            name: 'Pointer Lock Mouse',
            match: { requiresCapabilities: ['can_control'], platforms: ['linux', 'windows'], requiredPermissionMask: 0b010 },
            permissions: ['input:mouse'],
        },
        '/static/builtin/mouse.js',
    ],
    [
        {
            id: 'scrmux.builtin.trackpad',
            name: 'Touchpad Mode',
            match: { requiresCapabilities: ['can_control'], platforms: ['linux', 'windows'], requiredPermissionMask: 0b010 },
            permissions: ['input:mouse', 'input:keyboard', 'ui:toolbar'],
        },
        '/static/builtin/trackpad.js',
    ],
    [
        {
            id: 'scrmux.builtin.touch',
            name: 'Direct Touch Screen',
            match: { requiresCapabilities: ['can_control'], platforms: ['linux', 'windows', 'android'], requiredPermissionMask: 0b010 },
            permissions: ['input:touch'],
        },
        '/static/builtin/touch.js',
    ],
    [
        {
            id: 'scrmux.builtin.scroll',
            name: 'Android Wheel Scroll',
            match: { requiresCapabilities: ['can_control'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:touch'],
        },
        '/static/builtin/scroll.js',
    ],
    [
        {
            id: 'scrmux.builtin.buttons-android',
            name: 'Android Navigation & Hardware Buttons',
            match: { requiresCapabilities: ['can_control'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:keyboard', 'ui:toolbar'],
        },
        '/static/builtin/buttons_android.js',
    ],
    [
        {
            id: 'scrmux.builtin.files-android',
            name: 'Android File Transfer & Manager',
            match: { requiresCapabilities: ['can_control'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['ui:toolbar', 'ui:overlay'],
        },
        '/static/builtin/files_android.js',
    ],
    [
        {
            id: 'scrmux.builtin.gamepad-gs',
            name: 'GameStream Virtual & Physical Gamepad',
            match: { requiresCapabilities: ['can_control'], platforms: ['windows'], requiredPermissionMask: 0b010 },
            permissions: ['input:gamepad', 'ui:toolbar', 'ui:overlay'],
        },
        '/static/builtin/gamepad_gs.js',
    ],
    [
        {
            id: 'scrmux.builtin.mouse-uhid',
            name: 'Android UHID Virtual Mouse',
            match: { requiresCapabilities: ['can_control', 'can_uhid'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:mouse', 'ui:toolbar'],
        },
        '/static/builtin/mouse_uhid.js',
    ],
    [
        {
            id: 'scrmux.builtin.keyboard-uhid',
            name: 'Android UHID Virtual Keyboard',
            match: { requiresCapabilities: ['can_control', 'can_uhid'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:keyboard', 'ui:toolbar'],
        },
        '/static/builtin/keyboard_uhid.js',
    ],
    [
        {
            id: 'scrmux.builtin.gamepad-uhid',
            name: 'Android UHID Virtual Gamepad',
            match: { requiresCapabilities: ['can_control', 'can_uhid'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:gamepad', 'ui:toolbar', 'ui:overlay'],
        },
        '/static/builtin/gamepad_uhid.js',
    ],
    [
        {
            id: 'scrmux.builtin.clipboard',
            name: 'Clipboard Sync',
            match: { requiresCapabilities: ['can_clipboard'], requiredPermissionMask: 0b010 },
            permissions: ['clipboard:read', 'clipboard:write', 'ui:toolbar'],
        },
        '/static/builtin/clipboard.js',
    ],
];