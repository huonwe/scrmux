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
}

async function setup() {
    const dialogs = [];
    const toasts = [];
    const requests = [];
    let resolvePair;
    const pairResponse = new Promise((resolve) => { resolvePair = resolve; });
    const device = { device_id: 'Host', device_ip: '192.0.2.1', device_port: 47989 };

    globalThis.document = { createElement: () => new Element() };
    Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: { getRandomValues: (numbers) => { numbers[0] = 7; } },
    });
    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        if (url.endsWith('/discover')) {
            return { ok: true, json: async () => ({ devices: [device] }) };
        }
        return pairResponse;
    };
    globalThis.__gameStreamTestUI = {
        t: (key, fallback) => fallback,
        escapeHtml: String,
        showToast: (...args) => toasts.push(args),
        createModalShell: (options) => {
            const elements = new Map();
            const modal = {
                closed: false,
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

    const uiSource = 'export const { t, escapeHtml, showToast, createModalShell } = globalThis.__gameStreamTestUI;';
    const uiUrl = `data:text/javascript;base64,${Buffer.from(uiSource).toString('base64')}#${Math.random()}`;
    const file = path.join(__dirname, '../public/static/console-modules/gamestream-pair-ui.js');
    const source = fs.readFileSync(file, 'utf8').replace("'./ui-dialogs.js'", `'${uiUrl}'`);
    const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${Math.random()}`;
    const { openGameStreamPairModal } = await import(url);
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    return { openGameStreamPairModal, dialogs, toasts, requests, resolvePair, flush };
}

test('selecting a host starts pairing with a displayed four-digit PIN and restores waiting state', async () => {
    const ctx = await setup();
    let paired = 0;
    ctx.openGameStreamPairModal({ onPaired: () => { paired++; } });
    await ctx.flush();
    const first = ctx.dialogs[0];
    first.query('#gsDiscoveredList').children[0].click();
    assert.equal(ctx.requests.length, 2);
    assert.equal(JSON.parse(ctx.requests[1].options.body).pin, '0007');
    assert.equal(first.query('#gsPairPin').textContent, '0007');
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
