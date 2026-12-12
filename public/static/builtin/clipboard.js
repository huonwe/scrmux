// /static/builtin/clipboard.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const CLIPBOARD_ICON_PATH =
    'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z';

export const CLIPBOARD_TOOLBAR_BUTTONS = [
    {
        id: 'setClipboardButton',
        title: 'Set Clipboard (Browser -> Device)',
        iconPath: CLIPBOARD_ICON_PATH,
    },
];

export default definePlugin({
    id: 'scrmux.builtin.clipboard',
    name: 'Clipboard Sync',
    version: '1.0.0',
    description: 'Synchronizes clipboard text between the browser and the remote device across all platforms.',
    author: 'scrmux',
    iconPath: CLIPBOARD_ICON_PATH,
    match: {
        // 不限制 platforms，适用于所有支持 can_clipboard 的远端平台
        abilities: ['can_clipboard'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: [
        PERMISSIONS.CLIPBOARD_READ,
        PERMISSIONS.CLIPBOARD_WRITE,
        PERMISSIONS.UI_TOOLBAR,
    ],
    toolbarButtons: CLIPBOARD_TOOLBAR_BUTTONS,

    setup(ctx) {
        function syncBrowserToDevice() {
            if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
                ctx.ui.toast(ctx.i18n.t('clipboard_not_supported', '当前环境不支持读取浏览器剪贴板'), 2000);
                return;
            }

            navigator.clipboard
                .readText()
                .then((text) => {
                    if (typeof text !== 'string') return;
                    ctx.net.setClipboard(text, true);
                    ctx.ui.toast(ctx.i18n.t('clipboard_sent', '已发送剪贴板到远端设备'), 1200);
                })
                .catch((err) => {
                    console.error('[clipboard] Failed to read browser clipboard:', err);
                    ctx.ui.toast(ctx.i18n.t('clipboard_read_denied', '读取剪贴板失败，请检查浏览器权限'), 2000);
                });
        }

        // 1. 注册跨插件服务（供快捷键或宏插件直接调用）
        ctx.services.register('clipboard:set', (text, paste = true) => {
            ctx.net.setClipboard(String(text ?? ''), paste);
        });

        ctx.services.register('clipboard:get', (copyKey = 0) => {
            ctx.net.getClipboard(copyKey);
        });

        // 2. 按 id 认领 manifest.toolbarButtons 中声明的按钮并绑定事件
        ctx.ui.addButton({
            id: 'setClipboardButton',
            onClick: syncBrowserToDevice,
        });

        // 3. 挂载时主动拉取一次远端剪贴板
        ctx.net.getClipboard(0);
    },
});