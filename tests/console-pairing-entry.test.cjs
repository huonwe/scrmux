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

test('device removal confirms, posts the UUID, and preserves the card on failure', async (t) => {
    class Element {
        constructor() { this.children = []; this.nodes = new Map(); }
        set innerHTML(value) { this.html = value; this.children = []; }
        appendChild(child) { this.children.push(child); }
        querySelector(selector) {
            if (!this.nodes.has(selector)) {
                this.nodes.set(selector, {
                    addEventListener(type, handler) { this[type] = handler; },
                });
            }
            return this.nodes.get(selector);
        }
    }

    const grid = new Element();
    globalThis.document = {
        getElementById: (id) => id === 'deviceGrid' ? grid : null,
        createElement: () => new Element(),
        addEventListener() {},
    };
    const requests = [];
    const toasts = [];
    const confirmations = [];
    let confirmed = false;
    let response = { ok: false, status: 500, json: async () => ({ error: 'database error' }) };
    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        return response;
    };
    globalThis.__consoleRemoveTest = {
        confirm: async (options) => { confirmations.push(options); return confirmed; },
        toast: (...args) => toasts.push(args),
    };
    const modules = {
        './i18n.js': 'export const i18n = {};',
        './global-settings.js': 'export const getSetting = () => {};',
        './console-modules/ui-dialogs.js': `export const t = (key, fallback, params) => params ? fallback.replace('{name}', params.name) : fallback, escapeHtml = String, showToast = globalThis.__consoleRemoveTest.toast, openConfirmDialog = globalThis.__consoleRemoveTest.confirm, openRenameDeviceDialog = () => {};`,
        './console-modules/global-settings-ui.js': 'export const ensureUniversalSettingsInitialized = () => {}, openGlobalSettingsModal = () => {};',
        './console-modules/device-config-ui.js': 'export const openDeviceConfigModal = () => {}, openRemoteConfigModal = () => {}, getDeviceConfigEntry = () => ({}), setDeviceIgnored = () => {}, getMergedDeviceStreamConfig = () => ({ universal: {}, driver: {} }), fetchDriverSchema = () => {};',
        './console-modules/android-device-ui.js': 'export const openAndroidPairModal = () => {}, openConnectDeviceModal = () => {};',
        './console-modules/gamestream-pair-ui.js': 'export const openGameStreamPairModal = () => {};',
    };
    let source = fs.readFileSync(path.join(__dirname, '../public/static/console.js'), 'utf8');
    for (const [modulePath, contents] of Object.entries(modules)) {
        const url = `data:text/javascript;base64,${Buffer.from(contents).toString('base64')}`;
        source = source.replace(`'${modulePath}'`, `'${url}'`);
    }
    source += '\nexport { state, renderDeviceGrid };';
    const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#remove`;
    const { state, renderDeviceGrid } = await import(url);
    state.devices = [{ device_uuid: 'uuid-1', display_name: 'Test device' }];
    renderDeviceGrid();
    assert.match(grid.children[0].html, /data-action="remove"/);
    const remove = () => grid.children[0].querySelector('[data-action="remove"]').click();

    await remove();
    assert.equal(requests.length, 0);
    assert.equal(grid.children.length, 1);
    assert.match(confirmations[0].message, /Test device/);
    assert.equal(confirmations[0].danger, true);

    confirmed = true;
    const errorLog = t.mock.method(console, 'error', () => {});
    await remove();
    assert.equal(requests[0].url, '/api/device/remove');
    assert.equal(requests[0].options.method, 'POST');
    assert.equal(requests[0].options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(requests[0].options.body), { device_uuid: 'uuid-1' });
    assert.equal(grid.children.length, 1);
    assert.match(toasts.at(-1)[0], /database error/);
    assert.equal(toasts.at(-1)[1], 'error');
    assert.equal(errorLog.mock.calls.length, 1);

    let resolveResponse;
    response = new Promise((resolve) => { resolveResponse = resolve; });
    state.streamingStatusMap.set('uuid-1', { streaming: true });
    const button = grid.children[0].querySelector('[data-action="remove"]');
    const pending = button.click();
    await Promise.resolve();
    await button.click();
    assert.equal(requests.length, 2);
    assert.match(grid.children[0].html, /data-action="remove"[\s\S]*?disabled/);
    resolveResponse({ ok: true });
    await pending;
    assert.equal(state.devices.length, 0);
    assert.equal(state.streamingStatusMap.has('uuid-1'), false);
    assert.equal(state.deviceGeneration, 1);
    assert.equal(grid.children.length, 0);
    assert.match(toasts.at(-1)[0], /已从列表移除/);
});
