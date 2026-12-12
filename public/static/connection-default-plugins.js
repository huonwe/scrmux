export const BUILTIN_PLUGINS = [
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
            match: { abilities: ['can_clipboard'], protocols: ['scrcpy'], requiredPermissionMask: 0b010 },
            permissions: ['clipboard:read', 'clipboard:write', 'ui:toolbar'],
        },
        '/static/builtin/clipboard.js',
    ],
    [
        {
            id: 'scrmux.builtin.buttons-android',
            name: 'Android Buttons',
            match: { abilities: ['can_input'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:buttons'],
        },
        '/static/builtin/buttons-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.files-android',
            name: 'Android Files',
            match: { abilities: ['can_input'], platforms: ['android'], requiredPermissionMask: 0b011 },
            permissions: ['input:files'],
        },
        '/static/builtin/files-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.shell-android',
            name: 'Android Shell',
            match: { abilities: ['can_shell'], platforms: ['android'], requiredPermissionMask: 0b011 },
            permissions: ['input:shell'],
        },
        '/static/builtin/shell-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.trackpad',
            name: 'Trackpad',
            match: { abilities: ['can_input'], platforms: ['linux', 'windows'], requiredPermissionMask: 0b010 },
            permissions: ['input:trackpad'],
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
        },
        '/static/builtin/statistics.js',
    ],
];