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
            iconPath: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
            match: { abilities: ['can_input'], platforms: ['android'], requiredPermissionMask: 0b010 },
            permissions: ['input:buttons'],
        },
        '/static/builtin/buttons-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.files-android',
            name: 'Android Files',
            iconPath: 'M10 4H2v16h20V6H12l-2-2zm10 14H4V8h16v10z',
            match: { abilities: ['can_input'], platforms: ['android'], requiredPermissionMask: 0b011 },
            permissions: ['input:files'],
        },
        '/static/builtin/files-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.shell-android',
            name: 'Android Shell',
            iconPath: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM7.5 15l-1.4-1.4L8.7 11 6.1 8.4 7.5 7l4 4-4 4zm7.5 0h-4v-2h4v2z',
            match: { abilities: ['can_shell'], platforms: ['android'], requiredPermissionMask: 0b011 },
            permissions: ['input:shell'],
        },
        '/static/builtin/shell-android.js',
    ],
    [
        {
            id: 'scrmux.builtin.trackpad',
            name: 'Trackpad',
            iconPath: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 11H4V6h16v9zM4 18v-1h7v1H4zm9 0v-1h7v1h-7z',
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
        },
        '/static/builtin/share.js',
    ],
];