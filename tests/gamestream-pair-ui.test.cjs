const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

class Element {
    constructor() {
        this.children = [];
        this.listeners = {};
        this.classList = { add() {}, remove() {} };
        this.disabled = false;
        this.textContent = '';
        this.value = '';
        this.open = false;
    }

    set innerHTML(value) {
        this.html = value;
        this.children = [];
    }

    addEventListener(type, listener) {
        this.listeners[type] = listener;
    }

    appendChild(child) {
        this.children.push(child);
    }

    click() {
        if (!this.disabled) this.listeners.click?.();
    }

    focus() { this.focused = true; }
    scrollIntoView() {}
    enter() { this.listeners.keydown?.({ key: 'Enter', preventDefault() {} }); }
}

async function setup(device = { device_id: 'Host', device_ip: '192.0.2.1', device_port: 47989 }, discoveryResponse = null) {
    const dialogs = [];
    const toasts = [];
    const requests = [];
    let resolvePair;
    const pairResponse = new Promise((resolve) => { resolvePair = resolve; });

    globalThis.document = { createElement: () => new Element() };
    Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: { getRandomValues: (numbers) => { numbers[0] = 7; } },
    });
    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        if (url.endsWith('/discover')) {
            if (discoveryResponse) return discoveryResponse;
            return { ok: true, json: async () => ({ devices: [device] }) };
        }
        return pairResponse;
    };
    const dialogsFile = path.join(__dirname, '../public/static/console-modules/ui-dialogs.js');
    const dialogsSource = fs.readFileSync(dialogsFile, 'utf8').replace("import { i18n } from '../i18n.js';", 'const i18n = {};');
    const { parsePort } = await import(`data:text/javascript;base64,${Buffer.from(dialogsSource).toString('base64')}`);
    globalThis.__gameStreamTestUI = {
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
                    this.closed = true;
                    options.onClose();
                },
            };
            dialogs.push(modal);
            return modal;
        },
    };

    const uiSource = 'export const { t, escapeHtml, parsePort, showToast, createModalShell } = globalThis.__gameStreamTestUI;';
    const uiUrl = `data:text/javascript;base64,${Buffer.from(uiSource).toString('base64')}#${Math.random()}`;
    const file = path.join(__dirname, '../public/static/console-modules/gamestream-pair-ui.js');
    const source = fs.readFileSync(file, 'utf8').replace("'./ui-dialogs.js'", `'${uiUrl}'`);
    const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${Math.random()}`;
    const { openGameStreamPairModal } = await import(url);
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    return { openGameStreamPairModal, dialogs, toasts, requests, resolvePair, flush };
}

test('shows both discovered addresses and pairs the selected address', async () => {
    const ctx = await setup({
        device_id: 'Host', device_ip: 'fe80::1%4', device_port: 47989,
        device_addresses: ['192.0.2.1', 'fe80::1%4'], device_has_pairing_credentials: true,
    });
    ctx.openGameStreamPairModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    const item = modal.query('#gsDiscoveredList').children[0];
    assert.match(item.html, /192\.0\.2\.1:47989/);
    assert.match(item.html, /\[fe80::1%4\]:47989/);
    item.click();
    assert.equal(JSON.parse(ctx.requests[1].options.body).device_ip, 'fe80::1%4');
    assert.equal(modal.query('#gsSelectedDeviceAddr').textContent, '[fe80::1%4]:47989');
    ctx.resolvePair({ ok: true, json: async () => ({ status: 'paired' }) });
    await ctx.flush();
});

test('manually pairs a scoped IPv6 address after discovery fails and restores the pending request', async () => {
    const ctx = await setup(undefined, { ok: false, json: async () => ({ error: 'discovery unavailable' }) });
    let paired = 0;
    const logged = [];
    const originalError = console.error;
    try {
        console.error = (...args) => logged.push(args);
        ctx.openGameStreamPairModal({ onPaired: () => { paired++; } });
        await ctx.flush();
    } finally {
        console.error = originalError;
    }
    assert.match(logged[0][1].message, /discovery unavailable/);
    const modal = ctx.dialogs[0];
    assert.match(modal.options.bodyHtml, /<details id="gsManualPairDetails" class="[^"]*">\s*<summary/);
    assert.match(modal.options.bodyHtml, /<details id="gsManualPairDetails"[\s\S]*id="gsManualPairBtn"[\s\S]*<\/details>/);
    assert.equal(modal.query('#gsManualPairDetails').open, false);
    modal.query('#gsManualPairDetails').open = true;
    modal.query('#gsManualIP').value = ' fe80::1%4 ';
    modal.query('#gsManualPort').value = '48000';
    modal.query('#gsManualPairBtn').click();
    assert.deepEqual(JSON.parse(ctx.requests[1].options.body), {
        device_ip: 'fe80::1%4', device_port: 48000, pin: '0007',
    });
    assert.equal(modal.query('#gsSelectedDeviceAddr').textContent, '[fe80::1%4]:48000');
    assert.equal(modal.query('#gsPairPin').textContent, '0007');
    assert.equal(modal.query('#gsManualIP').disabled, true);
    modal.query('#gsManualPairBtn').click();
    assert.equal(ctx.requests.length, 2);

    modal.close();
    ctx.openGameStreamPairModal();
    const reopened = ctx.dialogs[1];
    assert.equal(reopened.query('#gsManualIP').value, 'fe80::1%4');
    assert.equal(reopened.query('#gsManualPort').value, '48000');
    assert.equal(reopened.query('#gsManualPairBtn').disabled, true);
    ctx.resolvePair({ ok: true, json: async () => ({ status: 'paired' }) });
    await ctx.flush();
    assert.equal(paired, 1);
    assert.equal(reopened.closed, true);
});

test('validates manual input, defaults the port and allows retry after failure', async () => {
    const ctx = await setup(undefined, { ok: true, json: async () => ({ devices: [] }) });
    ctx.openGameStreamPairModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    const ip = modal.query('#gsManualIP');
    const port = modal.query('#gsManualPort');
    modal.query('#gsManualPairBtn').click();
    assert.equal(ip.focused, true);
    ip.value = '192.0.2.3';
    for (const invalid of ['0', '65536', '12x']) {
        port.value = invalid;
        modal.query('#gsManualPairBtn').click();
    }
    assert.equal(port.focused, true);
    assert.equal(ctx.requests.length, 1);
    port.value = '';
    port.enter();
    assert.equal(JSON.parse(ctx.requests[1].options.body).device_port, 47989);
    ctx.resolvePair({ ok: false, json: async () => ({ error: 'host rejected request' }) });
    await ctx.flush();
    assert.match(modal.query('#gsPairStatus').textContent, /host rejected request/);
    assert.equal(modal.query('#gsManualPairBtn').disabled, false);
    assert.equal(ctx.requests.length, 2);
    modal.query('#gsManualPairBtn').click();
    assert.equal(ctx.requests.length, 3);
    await ctx.flush();
});

test('manual pairing can start while discovery is still running', async () => {
    let resolveDiscovery;
    const discovery = new Promise((resolve) => { resolveDiscovery = resolve; });
    const ctx = await setup(undefined, discovery);
    ctx.openGameStreamPairModal();
    const modal = ctx.dialogs[0];
    modal.query('#gsManualIP').value = '192.0.2.3';
    modal.query('#gsManualPairBtn').click();
    assert.equal(ctx.requests.length, 2);
    resolveDiscovery({ ok: true, json: async () => ({ devices: [] }) });
    await ctx.flush();
    assert.equal(modal.query('#gsPairPin').textContent, '0007');
    assert.equal(modal.query('#gsRefreshDiscoverBtn').disabled, true);
    assert.equal(modal.query('#gsManualPairBtn').disabled, true);
    ctx.resolvePair({ ok: true, json: async () => ({ status: 'paired' }) });
    await ctx.flush();
});

test('displays bracketed scoped IPv6 addresses in the list and pairing details', async () => {
    const ctx = await setup({ device_id: 'Host', device_ip: 'fe80::1%4', device_port: 47989 });
    ctx.openGameStreamPairModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    assert.match(modal.query('#gsDiscoveredList').children[0].html, /\[fe80::1%4\]:47989/);
    modal.query('#gsDiscoveredList').children[0].click();
    assert.equal(modal.query('#gsSelectedDeviceAddr').textContent, '[fe80::1%4]:47989');
    ctx.resolvePair({ ok: true, json: async () => ({ status: 'paired' }) });
    await ctx.flush();
});

test('selecting a host starts pairing with a displayed four-digit PIN and restores waiting state', async () => {
    const ctx = await setup({ device_id: 'Host', device_ip: '192.0.2.1', device_port: 47989, device_has_pairing_credentials: true });
    let paired = 0;
    ctx.openGameStreamPairModal({ onPaired: () => { paired++; } });
    await ctx.flush();
    assert.match(ctx.dialogs[0].query('#gsDiscoveredList').children[0].html, /本地配对凭据/);
    const first = ctx.dialogs[0];
    first.query('#gsDiscoveredList').children[0].click();
    assert.equal(ctx.requests.length, 2);
    assert.equal(JSON.parse(ctx.requests[1].options.body).pin, '0007');
    assert.equal(first.query('#gsPairPin').textContent, '0007');
    assert.equal(first.query('#gsManualPairBtn').disabled, true);
    assert.match(first.query('#gsPairStatus').textContent, /GameStream/);
    first.query('#gsDiscoveredList').children[0].click();
    first.query('#gsRefreshDiscoverBtn').click();
    assert.equal(ctx.requests.length, 2);

    first.close();
    ctx.openGameStreamPairModal();
    const second = ctx.dialogs[1];
    assert.equal(second.query('#gsPairPin').textContent, '0007');
    assert.equal(second.query('#gsDiscoveredList').children.length, 1);
    assert.equal(ctx.requests.length, 2);
    ctx.resolvePair({ ok: true, json: async () => ({ status: 'paired' }) });
    await ctx.flush();
    assert.equal(paired, 1);
    assert.equal(second.closed, true);
});

test('a failed pairing displays the error and allows selecting a host to retry', async () => {
    const ctx = await setup();
    ctx.openGameStreamPairModal();
    await ctx.flush();
    ctx.dialogs[0].query('#gsDiscoveredList').children[0].click();
    ctx.dialogs[0].close();
    ctx.openGameStreamPairModal();
    const modal = ctx.dialogs[1];
    ctx.resolvePair({ ok: false, json: async () => ({ error: 'host rejected request' }) });
    await ctx.flush();
    assert.match(modal.query('#gsPairStatus').textContent, /host rejected request/);
    assert.deepEqual(ctx.toasts[0], ['host rejected request', 'error']);
    assert.equal(modal.query('#gsRefreshDiscoverBtn').disabled, false);
    modal.query('#gsDiscoveredList').children[0].click();
    assert.equal(ctx.requests.length, 3);
    await ctx.flush();
});
