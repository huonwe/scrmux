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
        this.dataset = {};
    }

    set innerHTML(value) {
        this.html = value;
        this.children = [];
    }

    addEventListener(type, listener) { this.listeners[type] = listener; }
    appendChild(child) { this.children.push(child); }
    querySelectorAll() { return this.children; }
    click() { if (!this.disabled) this.listeners.click?.(); }
    toggle() { this.open = !this.open; this.listeners.toggle?.(); }
    focus() { this.focused = true; }
    enter() { this.listeners.keydown?.({ key: 'Enter', preventDefault() {} }); }
}

async function setup(fetchHandler) {
    const dialogs = [];
    const toasts = [];
    const requests = [];
    const timers = new Map();
    let timerId = 0;
    globalThis.__androidTestTimers = {
        setTimeout: (callback, delay) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
        clearTimeout: (id) => timers.delete(id),
    };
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
    const source = fs.readFileSync(file, 'utf8').replace("'./ui-dialogs.js'", `'${uiUrl}'`)
        + '\nconst { setTimeout, clearTimeout } = globalThis.__androidTestTimers;';
    const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${Math.random()}`;
    const module = await import(url);
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    const runTimer = (delay) => {
        const entry = [...timers].find(([, timer]) => timer.delay === delay);
        assert.ok(entry, `missing ${delay}ms timer`);
        timers.delete(entry[0]);
        entry[1].callback();
    };
    return { ...module, dialogs, toasts, requests, flush, timers, runTimer };
}

const response = (data, ok = true) => ({ ok, json: async () => data });
const services = [
    { device_id: 'pair-device', device_ip: '192.0.2.1', device_port: 37123, device_service: 'pairing' },
    { device_id: 'connect-device', device_ip: '192.0.2.1', device_port: 44123, device_service: 'connect' },
];
const qr = { service: 'studio-0123456789abcdef', password: '0123456789abcdef0123456789abcdef', image: 'data:image/png;base64,AAAA' };

test('connection discovery shows the same loading animation as pairing discovery', async () => {
    let resolveDiscovery;
    const pending = new Promise((resolve) => { resolveDiscovery = resolve; });
    const ctx = await setup(() => pending);
    ctx.openAndroidPairModal();
    ctx.openConnectDeviceModal();
    const pairList = ctx.dialogs[0].query('#androidDiscoveredList');
    const connectList = ctx.dialogs[1].query('#androidConnectDiscoveredList');
    assert.match(connectList.html, /class="spinner mb-3"/);
    assert.equal(connectList.html, pairList.html);
    resolveDiscovery(response({ devices: [] }));
    await ctx.flush();
    assert.doesNotMatch(connectList.html, /class="spinner/);
});

test('pairing dialog shows only pairing services and connects from the separate dialog', async () => {
    let resolvePair;
    const pair = new Promise((resolve) => { resolvePair = resolve; });
    const ctx = await setup((url) => {
        if (url.endsWith('/discover')) return Promise.resolve(response({ devices: services }));
        if (url.endsWith('/pair')) return pair;
        return Promise.resolve(response({ status: 'connected' }));
    });
    let paired = 0;
    let connected = 0;
    ctx.openAndroidPairModal({ onPaired: () => { paired++; } });
    await ctx.flush();
    const modal = ctx.dialogs[0];
    assert.match(modal.options.bodyHtml, /<details id="androidManualPairDetails" class="[^"]*">\s*<summary/);
    assert.match(modal.options.bodyHtml, /<details id="androidManualPairDetails"[\s\S]*id="dynamicPairSubmitBtn"[\s\S]*<\/details>/);
    assert.equal(modal.query('#androidManualPairDetails').open, false);
    const list = modal.query('#androidDiscoveredList');
    assert.equal(ctx.requests[0].options.method, 'POST');
    assert.equal(list.children.length, 1);
    assert.match(list.children[0].html, /配对服务/);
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
    assert.equal(code.value, '');
    assert.equal(paired, 1);
    assert.equal(connected, 0);
    assert.match(modal.query('#androidPairStatus').textContent, /连接已配对设备/);
    assert.equal(ctx.requests.length, 2);
    modal.close();
    ctx.openConnectDeviceModal({ onConnected: () => { connected++; } });
    await ctx.flush();
    const connectModal = ctx.dialogs[1];
    const connectList = connectModal.query('#androidConnectDiscoveredList');
    assert.equal(connectList.children.length, 1);
    assert.match(connectList.children[0].html, /连接服务/);
    connectList.children[0].click();
    await ctx.flush();
    assert.equal(ctx.requests[3].url, '/api/android/connect');
    assert.deepEqual(JSON.parse(ctx.requests[3].options.body), {
        device_ip: '192.0.2.1', device_port: 44123,
    });
    assert.equal(connected, 1);
    assert.equal(connectModal.closed, true);
});

test('dual-stack discovery passes both addresses to connect and selected pairing only', async () => {
    const addresses = ['192.0.2.1', 'fe80::1%4'];
    const found = services.map((device) => ({ ...device, device_addresses: addresses }));
    const ctx = await setup((url) => Promise.resolve(response(url.endsWith('/discover') ? { devices: found }
        : { status: url.endsWith('/connect') ? 'connected' : 'paired' })));
    ctx.openAndroidPairModal();
    await ctx.flush();
    const pairModal = ctx.dialogs[0];
    const pairList = pairModal.query('#androidDiscoveredList');
    assert.equal(pairList.children.length, 1);
    assert.match(pairList.children[0].html, /\[fe80::1%4\]:37123/);
    pairList.children[0].click();
    pairModal.query('#dynamicPairCode').value = '000123';
    pairModal.query('#dynamicPairSubmitBtn').click();
    await ctx.flush();
    assert.deepEqual(JSON.parse(ctx.requests[1].options.body), {
        device_ip: '192.0.2.1', device_port: 37123, code: '000123', device_addresses: addresses,
    });
    pairList.children[0].click();
    pairModal.query('#dynamicPairIP').value = '192.0.2.9';
    pairModal.query('#dynamicPairCode').value = '000123';
    pairModal.query('#dynamicPairSubmitBtn').click();
    await ctx.flush();
    assert.deepEqual(JSON.parse(ctx.requests[2].options.body), {
        device_ip: '192.0.2.9', device_port: 37123, code: '000123',
    });
    pairModal.close();
    ctx.openConnectDeviceModal();
    await ctx.flush();
    const connectList = ctx.dialogs[1].query('#androidConnectDiscoveredList');
    assert.equal(connectList.children.length, 1);
    connectList.children[0].click();
    await ctx.flush();
    assert.deepEqual(JSON.parse(ctx.requests[4].options.body), {
        device_ip: '192.0.2.1', device_port: 44123, device_addresses: addresses,
    });
});

test('dual-stack QR pairing passes both addresses', async () => {
    const addresses = ['192.0.2.1', '2001:db8::1'];
    const found = [{ device_id: qr.service, device_ip: addresses[0], device_addresses: addresses, device_port: 37123, device_service: 'pairing' }];
    const ctx = await setup((url) => Promise.resolve(response(url.endsWith('/qr') ? qr
        : url.endsWith('/qr/pair') ? { status: 'paired' } : { devices: found })));
    ctx.openAndroidPairModal();
    await ctx.flush();
    ctx.dialogs[0].query('#androidQrPairDetails').toggle();
    await ctx.flush();
    const request = ctx.requests.find((item) => item.url.endsWith('/qr/pair'));
    assert.deepEqual(JSON.parse(request.options.body), {
        device_ip: addresses[0], device_port: 37123, password: qr.password, device_addresses: addresses,
    });
    ctx.dialogs[0].close();
});

test('connection-only discovery instructs pairing instead of presenting it as paired', async () => {
    let devices = [services[1]];
    const ctx = await setup((url) => Promise.resolve(response(url.endsWith('/qr') ? qr : { devices })));
    ctx.openAndroidPairModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    const list = modal.query('#androidDiscoveredList');
    assert.equal(list.children.length, 0);
    assert.match(list.html, /配对码页面/);
    const qrDetails = modal.query('#androidQrPairDetails');
    assert.equal(qrDetails.open, false);
    qrDetails.toggle();
    await ctx.flush();
    assert.match(modal.query('#androidQrPairContent').html, /data:image\/png;base64/);
    devices = services;
    modal.query('#androidRefreshDiscoverBtn').click();
    await ctx.flush();
    assert.equal(list.children.length, 1);
    list.children[0].click();
    assert.equal(modal.query('#dynamicPairPort').value, '37123');
    modal.close();
});

test('QR pairing is available in a collapsed section when pairing services are discovered', async () => {
    const ctx = await setup((url) => Promise.resolve(response(url.endsWith('/qr') ? qr : { devices: services })));
    ctx.openAndroidPairModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    const qrDetails = modal.query('#androidQrPairDetails');
    assert.equal(modal.query('#androidDiscoveredList').children.length, 1);
    assert.equal(qrDetails.open, false);
    qrDetails.toggle();
    await ctx.flush();
    assert.match(modal.query('#androidQrPairContent').html, /data:image\/png;base64/);
    modal.close();
});

test('QR pairing matches only its own service and pairs once', async () => {
    let scans = 0;
    const ctx = await setup((url) => {
        if (url.endsWith('/qr')) return Promise.resolve(response(qr));
        if (url.endsWith('/qr/pair')) return Promise.resolve(response({ status: 'paired' }));
        scans++;
        const found = scans === 1 ? [] : scans === 2 ? services : [
            ...services,
            { device_id: qr.service, device_ip: '2001:db8::1', device_port: 32123, device_service: 'pairing' },
        ];
        return Promise.resolve(response({ devices: found }));
    });
    let paired = 0;
    ctx.openAndroidPairModal({ onPaired: () => { paired++; } });
    await ctx.flush();
    const modal = ctx.dialogs[0];
    assert.equal(modal.query('#androidQrPairDetails').open, false);
    modal.query('#androidQrPairDetails').toggle();
    await ctx.flush();
    assert.match(modal.query('#androidQrPairContent').html, /二维码/);
    assert.equal(ctx.requests.filter((r) => r.url.endsWith('/qr/pair')).length, 0);
    ctx.runTimer(750);
    await ctx.flush();
    const requests = ctx.requests.filter((r) => r.url.endsWith('/qr/pair'));
    assert.equal(requests.length, 1);
    assert.deepEqual(JSON.parse(requests[0].options.body), {
        device_ip: '2001:db8::1', device_port: 32123, password: qr.password,
    });
    assert.equal(paired, 1);
    assert.match(modal.query('#androidPairStatus').textContent, /连接已配对设备/);
    assert.equal(ctx.timers.size, 0);
    modal.close();
});

test('closing or refreshing cancels an outstanding QR discovery', async () => {
    for (const action of ['close', 'refresh']) {
        let scans = 0;
        let resolvePoll;
        const ctx = await setup((url) => {
            if (url.endsWith('/qr')) return Promise.resolve(response(qr));
            if (url.endsWith('/discover')) {
                scans++;
                if (scans === 2) return new Promise((resolve) => { resolvePoll = resolve; });
                return Promise.resolve(response({ devices: scans === 1 ? [] : services }));
            }
            throw new Error('stale QR must not pair');
        });
        ctx.openAndroidPairModal();
        await ctx.flush();
        const modal = ctx.dialogs[0];
        modal.query('#androidQrPairDetails').toggle();
        await ctx.flush();
        const poll = ctx.requests[2];
        if (action === 'close') modal.close();
        else modal.query('#androidRefreshDiscoverBtn').click();
        assert.equal(poll.options.signal.aborted, true);
        resolvePoll(response({ devices: [{ device_id: qr.service, device_ip: '192.0.2.1', device_port: 1234, device_service: 'pairing' }] }));
        await ctx.flush();
        assert.equal(ctx.requests.filter((r) => r.url.endsWith('/qr/pair')).length, 0);
        if (action === 'refresh') assert.equal(modal.query('#androidDiscoveredList').children.length, 1);
        modal.close();
        assert.equal(ctx.timers.size, 0);
    }
});

test('QR expiry and pairing errors stop discovery and allow refresh', async () => {
    for (const failPair of [false, true]) {
        let scans = 0;
        const ctx = await setup((url) => {
            if (url.endsWith('/qr')) return Promise.resolve(response(qr));
            if (url.endsWith('/qr/pair')) return Promise.resolve(response({ error: 'pair failed' }, false));
            scans++;
            return Promise.resolve(response({ devices: failPair && scans > 1
                ? [{ device_id: qr.service, device_ip: '192.0.2.1', device_port: 1234, device_service: 'pairing' }]
                : [] }));
        });
        ctx.openAndroidPairModal();
        await ctx.flush();
        ctx.dialogs[0].query('#androidQrPairDetails').toggle();
        await ctx.flush();
        if (!failPair) ctx.runTimer(120000);
        const modal = ctx.dialogs[0];
        assert.match(modal.query('#androidQrPairContent').html, failPair ? /pair failed/ : /过期/);
        assert.equal(ctx.timers.size, 0);
        assert.equal(modal.query('#androidRefreshDiscoverBtn').disabled, false);
        modal.close();
    }
});

test('manual pairing cancels QR polling without a stale discovery changing busy state', async () => {
    let resolvePoll;
    let resolvePair;
    let scans = 0;
    const ctx = await setup((url) => {
        if (url.endsWith('/qr')) return Promise.resolve(response(qr));
        if (url.endsWith('/discover')) return ++scans === 1
            ? Promise.resolve(response({ devices: [] }))
            : new Promise((resolve) => { resolvePoll = resolve; });
        return new Promise((resolve) => { resolvePair = resolve; });
    });
    ctx.openAndroidPairModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    modal.query('#androidQrPairDetails').toggle();
    await ctx.flush();
    modal.query('#dynamicPairIP').value = '192.0.2.1';
    modal.query('#dynamicPairPort').value = '1234';
    modal.query('#dynamicPairCode').value = '123456';
    modal.query('#dynamicPairSubmitBtn').click();
    resolvePoll(response({ devices: [] }));
    await ctx.flush();
    assert.equal(modal.query('#dynamicPairSubmitBtn').disabled, true);
    assert.equal(ctx.timers.size, 0);
    resolvePair(response({ status: 'paired' }));
    await ctx.flush();
    assert.equal(modal.query('#dynamicPairSubmitBtn').disabled, false);
    modal.close();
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
    const ctx = await setup((url) => Promise.resolve(response(url.endsWith('/discover') ? { devices: [] } : {})));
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
    const ctx = await setup((url) => url.endsWith('/discover')
        ? Promise.resolve(response({ devices: [] }))
        : Promise.resolve(response({ error: 'connection refused' }, false)));
    ctx.openConnectDeviceModal();
    const modal = ctx.dialogs[0];
    modal.query('#dynamicConnectIP').value = '2001:db8::1';
    modal.query('#dynamicConnectPort').value = '12abc';
    modal.query('#dynamicConnectSubmitBtn').click();
    assert.equal(ctx.requests.length, 1);
    modal.query('#dynamicConnectPort').value = '';
    modal.query('#dynamicConnectSubmitBtn').click();
    await ctx.flush();
    assert.equal(ctx.requests[1].url, '/api/android/connect');
    assert.deepEqual(JSON.parse(ctx.requests[1].options.body), {
        device_ip: '2001:db8::1', device_port: 5555,
    });
    assert.match(modal.query('#dynamicConnectStatus').textContent, /connection refused/);
    assert.equal(modal.query('#dynamicConnectSubmitBtn').disabled, false);
});

test('connected services are shown last and remain disabled after a connection attempt', async () => {
    let finishConnect;
    const devices = [
        { device_id: 'connected', device_ip: '192.0.2.1', device_port: 5555, device_service: 'connect', device_connected: true },
        { device_id: 'available', device_ip: '192.0.2.2', device_port: 5555, device_service: 'connect', device_connected: false },
    ];
    const ctx = await setup((url) => url.endsWith('/discover')
        ? Promise.resolve(response({ devices }))
        : new Promise((resolve) => { finishConnect = resolve; }));
    ctx.openConnectDeviceModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    const list = modal.query('#androidConnectDiscoveredList');
    assert.match(list.children[0].html, /available/);
    assert.match(list.children[1].html, /connected/);
    assert.match(list.children[1].html, /已连接/);
    assert.equal(list.children[1].disabled, true);
    list.children[1].click();
    assert.equal(ctx.requests.length, 1);
    list.children[0].click();
    assert.equal(list.children[0].disabled, true);
    finishConnect(response({ error: 'connection refused' }, false));
    await ctx.flush();
    assert.equal(list.children[0].disabled, false);
    assert.equal(list.children[1].disabled, true);
    modal.close();
});

test('connection discovery errors preserve manual connection and refresh', async (t) => {
    t.mock.method(console, 'error', () => {});
    let discovery = 0;
    const ctx = await setup((url) => {
        if (url.endsWith('/discover')) {
            discovery++;
            return Promise.resolve(discovery === 1
                ? response({ error: 'discovery unavailable' }, false)
                : response({ devices: [services[1]] }));
        }
        return Promise.resolve(response({ status: 'connected' }));
    });
    ctx.openConnectDeviceModal();
    await ctx.flush();
    const modal = ctx.dialogs[0];
    assert.match(modal.query('#androidConnectDiscoveredList').html, /discovery unavailable/);
    modal.query('#androidConnectRefreshBtn').click();
    await ctx.flush();
    assert.equal(modal.query('#androidConnectDiscoveredList').children.length, 1);
    modal.query('#dynamicConnectIP').value = '192.0.2.1';
    modal.query('#dynamicConnectPort').value = '5555';
    modal.query('#dynamicConnectSubmitBtn').click();
    await ctx.flush();
    assert.equal(ctx.requests[2].url, '/api/android/connect');
    assert.equal(modal.closed, true);
});

test('connecting manually during discovery remains available and does not enable refresh prematurely', async () => {
    let resolveDiscovery;
    let resolveConnect;
    const ctx = await setup((url) => url.endsWith('/discover')
        ? new Promise((resolve) => { resolveDiscovery = resolve; })
        : new Promise((resolve) => { resolveConnect = resolve; }));
    ctx.openConnectDeviceModal();
    const modal = ctx.dialogs[0];
    modal.query('#dynamicConnectIP').value = '192.0.2.1';
    modal.query('#dynamicConnectSubmitBtn').click();
    assert.equal(ctx.requests[1].url, '/api/android/connect');
    resolveDiscovery(response({ devices: [services[1]] }));
    await ctx.flush();
    assert.equal(modal.query('#androidConnectRefreshBtn').disabled, true);
    assert.equal(modal.query('#androidConnectDiscoveredList').children[0].disabled, true);
    resolveConnect(response({ error: 'not paired' }, false));
    await ctx.flush();
    assert.equal(modal.query('#androidConnectRefreshBtn').disabled, false);
    assert.equal(modal.query('#androidConnectDiscoveredList').children[0].disabled, false);
    assert.match(modal.query('#dynamicConnectStatus').textContent, /not paired/);
});
