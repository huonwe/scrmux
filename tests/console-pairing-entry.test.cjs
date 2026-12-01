const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Android group and empty state open the correct dialogs', async () => {
    const root = path.join(__dirname, '../public');
    const html = fs.readFileSync(path.join(root, 'console.html'), 'utf8');
    assert.match(html, /<fieldset[\s\S]*?<legend[^>]*>Android<\/legend>[\s\S]*?id="openAndroidPairBtn"[\s\S]*?id="openAndroidConnectBtn"[\s\S]*?<\/fieldset>/);
    assert.match(html, /id="openAndroidConnectBtn"[\s\S]*?data-i18n="android_connect_paired"/);
    assert.match(html, /<fieldset[\s\S]*?<legend[^>]*>GameStream<\/legend>[\s\S]*?id="openGameStreamPairBtn"[\s\S]*?data-i18n="pair"[\s\S]*?<\/fieldset>/);
    assert.doesNotMatch(html, /id="openConnectDeviceBtn"/);

    const events = {};
    const button = (id) => ({
        addEventListener(type, handler) { events[`${id}:${type}`] = handler; },
    });
    const emptyButton = button('empty');
    const grid = {
        innerHTML: '',
        querySelector(selector) {
            return selector === '#emptyStateAndroidPairBtn' ? emptyButton : null;
        },
    };
    const nodes = {
        deviceGrid: grid,
        openAndroidPairBtn: button('android'),
        openAndroidConnectBtn: button('connect'),
        openGameStreamPairBtn: button('gamestream'),
    };
    globalThis.document = {
        getElementById: (id) => nodes[id] || null,
        querySelectorAll: () => [],
        addEventListener() {},
    };
    const opened = [];
    globalThis.__consoleEntryTest = {
        android: () => opened.push('android'),
        connect: () => opened.push('connect'),
        gamestream: () => opened.push('gamestream'),
    };
    const modules = {
        './i18n.js': 'export const i18n = {};',
        './global-settings.js': 'export const getSetting = () => {};',
        './console-modules/ui-dialogs.js': 'export const t = (key, fallback) => fallback, escapeHtml = String, showToast = () => {}, openConfirmDialog = () => {}, openRenameDeviceDialog = () => {};',
        './console-modules/global-settings-ui.js': 'export const ensureUniversalSettingsInitialized = () => {}, openGlobalSettingsModal = () => {};',
        './console-modules/device-config-ui.js': 'export const openDeviceConfigModal = () => {}, openRemoteConfigModal = () => {}, getDeviceConfigEntry = () => ({}), setDeviceIgnored = () => {}, getMergedDeviceStreamConfig = () => {}, fetchDriverSchema = () => {};',
        './console-modules/android-device-ui.js': 'export const openAndroidPairModal = globalThis.__consoleEntryTest.android, openConnectDeviceModal = globalThis.__consoleEntryTest.connect;',
        './console-modules/gamestream-pair-ui.js': 'export const openGameStreamPairModal = globalThis.__consoleEntryTest.gamestream;',
    };
    let source = fs.readFileSync(path.join(root, 'static/console.js'), 'utf8');
    for (const [modulePath, contents] of Object.entries(modules)) {
        const url = `data:text/javascript;base64,${Buffer.from(contents).toString('base64')}`;
        source = source.replace(`'${modulePath}'`, `'${url}'`);
    }
    source += '\nexport { bindToolbarEvents, renderDeviceGrid };';
    const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
    const { bindToolbarEvents, renderDeviceGrid } = await import(url);
    bindToolbarEvents();
    renderDeviceGrid();
    assert.match(grid.innerHTML, /Android 配对/);
    events['android:click']();
    events['connect:click']();
    events['gamestream:click']();
    events['empty:click']();
    assert.deepEqual(opened, ['android', 'connect', 'gamestream', 'android']);
});
