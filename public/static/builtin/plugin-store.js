// /static/builtin/plugin-store.js
import { definePlugin, PERMISSIONS } from '../sdk/index.js';
import { PluginStoreUI } from '../sdk/store/store-ui.js';

const STORE_ICON_PATH =
    'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z';

export default definePlugin({
    id: 'scrmux.builtin.plugin-store',
    name: 'Plugin Store',
    version: '1.0.0',
    description: 'Browse, install, configure, and manage Scrmux plugins.',
    author: 'scrmux',
    scope: 'global',
    isSystem: true,   // 工具栏自动归入 sep:system 之前的系统区
    locked: true,     // 禁止在界面或运行时被禁用
    iconPath: STORE_ICON_PATH,
    permissions: [PERMISSIONS.UI],
    toolbarButtons: [
        {
            id: 'pluginStoreToggleBtn',
            titleKey: 'store_title',
            title: 'Plugin Store',
            iconPath: STORE_ICON_PATH,
        },
    ],

    setup(ctx) {
        const store = new PluginStoreUI({
            signal: ctx.signal,
        });

        const btn = ctx.ui.addButton({
            id: 'pluginStoreToggleBtn',
            onClick: () => store.toggle(),
        });
        store.attachToggleButton(btn);
        store.bindManagerSubscription();

        // 其他模块或插件如果想以编程方式打开商店，走服务总线即可
        ctx.services.register('store:open', () => store.open());
        ctx.services.register('store:close', () => store.close());
        ctx.services.register('store:toggle', () => store.toggle());

        ctx.onCleanup(() => store.destroy());
    },
});