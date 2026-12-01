const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

class Element {
    constructor() {
        this.children = [];
        this.listeners = {};
        this.value = '';
        this.disabled = false;
        this.textContent = '';
        this.open = false;
    }

    set innerHTML(value) {
        this.html = value;
        this.children = [];
    }

    addEventListener(type, listener) { this.listeners[type] = listener; }
    appendChild(child) { this.children.push(child); }
    querySelectorAll() { return this.children; }
    click() { if (!this.disabled) this.listeners.click?.(); }
    focus() { this.focused = true; }
    enter() { this.listeners.keydown?.({ key: 'Enter', preventDefault() {} }); }
}

async function setup(fetchHandler) {
    const dialogs = [];
    const toasts = [];
    const requests = [];
    globalThis.document = { createElement: () => new Element() };
    globalThis.fetch = (url, options) => {
        requests.push({ url, options });
        return fetchHandler(url, options);
    };
    const dialogsFile = path.join(__dirname, '../public/static/console-modules/ui-dialogs.js');
    const dialogsSource = fs.readFileSync(dialogsFile, 'utf8').replace("import { i18n } from '../i18n.js';", 'const i18n = {};');
    const { parsePort } = await import(`data:text/javascript;base64,${Buffer.from(dialogsSource).toString('base64')}`);
    globalThis.__androidTestUI = {
        t: (key, fallback) => fallback,
        escapeHtml: String,
        parsePort,
        showToast: (...args) => toasts.push(args),
        createModalShell: (options) => {
            const elements = new Map();
            const modal = {
                closed: false,
                options,
                query(selector) {
                    if (!elements.has(selector)) elements.set(selector, new Element());
                    return elements.get(selector);
                },
                close() {
                    if (this.closed) return;
                    this.closed = true;
                    options.onClose?.();
                },
            };
            dialogs.push(modal);
            return modal;
        },
    };
    const uiSource = 'export const { t, escapeHtml, parsePort, showToast, createModalShell } = globalThis.__androidTestUI;';
    const uiUrl = `data:text/javascript;base64,${Buffer.from(uiSource).toString('base64')}#${Math.random()}`;
    const file = path.join(__dirname, '../public/static/console-modules/android-device-ui.js');
    const source = fs.readFileSync(file, 'utf8').replace("'./ui-dialogs.js'", `'${uiUrl}'`);
    const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${Math.random()}`;
    const module = await import(url);
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    return { ...module, dialogs, toasts, requests, flush };
}

const response = (data, ok = true) => ({ ok, json: async () => data });
const services = [
    { device_id: 'pair-device', device_ip: '192.0.2.1', device_port: 37123, service: 'pairing' },
    { device_id: 'connect-device', device_ip: '192.0.2.1', device_port: 44123, service: 'connect' },
];

test('discovers, pairs using the phone code, then connects using the distinct connection port', async () => {
    let resolvePair;
    const pair = new Promise((resolve) => { resolvePair = resolve; });
    const ctx = await setup((url) => {
        if (url.endsWith('/discover')) return Promise.resolve(response({ devices: services }));
        if (url.endsWith('/pair')) return pair;
        return Promise.resolve(response({ status: 'connected' }));
    });
    let connected = 0;
    ctx.openAndroidPairModal({ onPaired: () => { connected++; } });
    await ctx.flush();
    const modal = ctx.dialogs[0];
    assert.match(modal.options.bodyHtml, /<details id="androidManualPairDetails" class="[^"]*">\s*<summary/);
    assert.match(modal.options.bodyHtml, /<details id="androidManualPairDetails"[\s\S]*id="dynamicPairSubmitBtn"[\s\S]*<\/details>/);
    assert.equal(modal.query('#androidManualPairDetails').open, false);
    const list = modal.query('#androidDiscoveredList');
    assert.equal(ctx.requests[0].options.method, 'POST');
    assert.equal(list.children.length, 2);
    list.children[0].click();
    assert.equal(modal.query('#androidManualPairDetails').open, true);
    assert.equal(modal.query('#dynamicPairIP').value, '192.0.2.1');
    assert.equal(modal.query('#dynamicPairPort').value, '37123');
    const code = modal.query('#dynamicPairCode');
    code.value = '000123';
    modal.query('#dynamicPairSubmitBtn').click();
    code.enter();
    assert.equal(ctx.requests.length, 2);
    assert.deepEqual(JSON.parse(ctx.requests[1].options.body), {
        device_ip: '192.0.2.1', device_port: 37123, code: '000123',
    });
    assert.match(modal.query('#androidPairStatus').textContent, /配对/);
    resolvePair(response({ status: 'paired' }));
    await ctx.flush();
    assert.equal(ctx.requests[2].url, '/api/android/discover');
    assert.equal(code.value, '');
    assert.equal(connected, 0);
    list.children[1].click();
    await ctx.flush();
    assert.equal(ctx.requests[3].url, '/api/android/connect');
    assert.deepEqual(JSON.parse(ctx.requests[3].options.body), {
        device_ip: '192.0.2.1', device_port: 44123,
    });
    assert.equal(connected, 1);
    assert.equal(modal.closed, true);
});

test('discovery and pairing errors allow manual input and retry', async (t) => {
    t.mock.method(console, 'error', () => {});
    const ctx = await setup((url) => url.endsWith('/discover')
        ? Promise.resolve(response({ error: 'discovery unavailable' }, false))
        : Promise.resolve(response({ error: 'wrong code' }, false)));
    ctx.openAndroidPairModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    assert.match(modal.query('#androidDiscoveredList').html, /discovery unavailable/);
    modal.query('#androidManualPairDetails').open = true;
    modal.query('#dynamicPairIP').value = '192.0.2.2';
    modal.query('#dynamicPairPort').value = '12345';
    modal.query('#dynamicPairCode').value = '12x456';
    modal.query('#dynamicPairSubmitBtn').click();
    assert.equal(ctx.requests.length, 1);
    modal.query('#dynamicPairCode').value = '123456';
    modal.query('#dynamicPairSubmitBtn').click();
    await ctx.flush();
    assert.equal(ctx.requests.length, 2);
    assert.match(modal.query('#androidPairStatus').textContent, /wrong code/);
    assert.equal(modal.query('#dynamicPairSubmitBtn').disabled, false);
});

test('invalid success responses do not report a successful connection', async () => {
    const ctx = await setup(() => Promise.resolve(response({})));
    let connected = 0;
    ctx.openConnectDeviceModal({ onConnected: () => { connected++; } });
    const modal = ctx.dialogs[0];
    modal.query('#dynamicConnectIP').value = '192.0.2.1';
    modal.query('#dynamicConnectSubmitBtn').click();
    await ctx.flush();
    assert.equal(connected, 0);
    assert.equal(modal.closed, false);
    assert.match(modal.query('#dynamicConnectStatus').textContent, /无效/);
});

test('manual connection validates ports, defaults to 5555 and surfaces errors', async () => {
    const ctx = await setup(() => Promise.resolve(response({ error: 'connection refused' }, false)));
    ctx.openConnectDeviceModal();
    const modal = ctx.dialogs[0];
    modal.query('#dynamicConnectIP').value = '2001:db8::1';
    modal.query('#dynamicConnectPort').value = '12abc';
    modal.query('#dynamicConnectSubmitBtn').click();
    assert.equal(ctx.requests.length, 0);
    modal.query('#dynamicConnectPort').value = '';
    modal.query('#dynamicConnectSubmitBtn').click();
    await ctx.flush();
    assert.equal(ctx.requests[0].url, '/api/android/connect');
    assert.deepEqual(JSON.parse(ctx.requests[0].options.body), {
        device_ip: '2001:db8::1', device_port: 5555,
    });
    assert.match(modal.query('#dynamicConnectStatus').textContent, /connection refused/);
    assert.equal(modal.query('#dynamicConnectSubmitBtn').disabled, false);
});
