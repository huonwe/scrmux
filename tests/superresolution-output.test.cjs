const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('SR output reports rendered canvas dimensions and clears on disable and error', async () => {
    let button;
    let worker;
    const messages = [];
    const errors = [];
    const streamWorker = { postMessage() {} };
    const canvas2d = { style: {} };
    const canvasSR = {
        style: {},
        transferControlToOffscreen: () => ({}),
        cloneNode: () => ({}),
        replaceWith() {},
    };
    const container = { style: {} };
    const controls = { appendChild(element) { button = element; } };
    globalThis.document = {
        createElement: () => ({
            style: {},
            classList: { toggle() {} },
            setAttribute() {},
            addEventListener(name, callback) { this[name] = callback; },
        }),
        querySelector: () => controls,
        getElementById: () => button,
    };
    globalThis.__srTest = {
        ShowToast() {},
        getRemoteCanvas: () => canvas2d,
        getSrCanvas: () => canvasSR,
        getCanvasContainer: () => container,
        CurrentVideoResolution: () => ({ width: 1920, height: 1080 }),
        GetStreamWorker: () => streamWorker,
        getComputedStyle: () => ({ position: 'relative' }),
        HTMLCanvasElement: class { transferControlToOffscreen() {} },
        MessageChannel: class { constructor() { this.port1 = {}; this.port2 = {}; } },
        Worker: class {
            constructor() { worker = this; }
            postMessage(message) {
                messages.push(message);
                if (message.type === 'init') queueMicrotask(() => this.onmessage({ data: { type: 'ready' } }));
            }
            terminate() {}
        },
        setTimeout: () => 1,
        clearTimeout() {},
        console: { error: (...args) => errors.push(args) },
    };
    const code = fs.readFileSync(path.join(__dirname, '../public/static/connection-superresolution.js'), 'utf8')
        .replace(/^import .*;\n/gm, '')
        .replace("new URL('./websr/worker.js', import.meta.url)", "'worker.js'");
    const globals = `const { ShowToast, getRemoteCanvas, getSrCanvas, getCanvasContainer,
        CurrentVideoResolution, GetStreamWorker, getComputedStyle, HTMLCanvasElement,
        MessageChannel, Worker, setTimeout, clearTimeout, console } = globalThis.__srTest;\n`;
    const sr = await import(`data:text/javascript;base64,${Buffer.from(globals + code).toString('base64')}`);

    assert.equal(sr.CurrentSROutputResolution(), null);
    await button.click();
    assert.equal(sr.CurrentSROutputResolution(), null);
    worker.onmessage({ data: { type: 'done', width: 3840, height: 2160 } });
    assert.deepEqual(sr.CurrentSROutputResolution(), { width: 3840, height: 2160 });
    sr.SetSRStatisticsEnabled(true);
    sr.RequestSRStatistics();
    const oldGeneration = messages.at(-1).generation;
    worker.onmessage({ data: { type: 'statistics', generation: oldGeneration, frames: 10, timestamp: 1000 } });
    assert.equal(sr.CurrentSRFps(), null);
    worker.onmessage({ data: { type: 'statistics', generation: oldGeneration, frames: 58, timestamp: 3000 } });
    assert.equal(sr.CurrentSRFps(), 24);
    worker.onmessage({ data: { type: 'statistics', generation: oldGeneration, frames: 58, timestamp: 4000 } });
    assert.equal(sr.CurrentSRFps(), 0);
    sr.SetSRStatisticsEnabled(false);
    const messageCount = messages.length;
    sr.RequestSRStatistics();
    assert.equal(messages.length, messageCount);
    worker.onmessage({ data: { type: 'statistics', generation: oldGeneration, frames: 100, timestamp: 5000 } });
    assert.equal(sr.CurrentSRFps(), null);
    sr.SetSRStatisticsEnabled(true);
    worker.onmessage({ data: { type: 'done', width: 2560, height: 1440 } });
    assert.deepEqual(sr.CurrentSROutputResolution(), { width: 2560, height: 1440 });
    sr.SyncWebSRWithStreamWorker({ postMessage() {} });
    assert.equal(sr.CurrentSROutputResolution(), null);
    assert.equal(sr.CurrentSRFps(), null);
    worker.onmessage({ data: { type: 'done', width: 2560, height: 1440 } });
    worker.onmessage({ data: { type: 'statistics', generation: oldGeneration, frames: 100, timestamp: 5000 } });
    assert.equal(sr.CurrentSRFps(), null);
    await button.click();
    assert.equal(sr.CurrentSROutputResolution(), null);
    await button.click();
    assert.equal(sr.CurrentSROutputResolution(), null);
    worker.onmessage({ data: { type: 'done', width: 3840, height: 2160 } });
    worker.onmessage({ data: { type: 'error', message: 'render failed' } });
    assert.equal(sr.CurrentSROutputResolution(), null);
    assert.equal(sr.CurrentSRFps(), null);
    assert.equal(errors.length, 1);
});

test('SR worker counts completed renders, excluding replaced, failed and reset frames', async () => {
    let resolveRender;
    let rejectRender;
    let now = 1000;
    const messages = [];
    const port = {};
    const self = { postMessage: message => messages.push(message) };
    class WebSR {
        static async initWebGPU() { return {}; }
        constructor() {}
        render() {
            return new Promise((resolve, reject) => {
                resolveRender = resolve;
                rejectRender = reject;
            });
        }
    }
    const code = fs.readFileSync(path.join(__dirname, '../public/static/websr/worker.js'), 'utf8')
        .replace("import WebSR from 'https://esm.sh/@websr/websr';", '')
        .replace('import.meta.url', "'http://localhost/websr/worker.js'");
    vm.runInNewContext(code, {
        self, WebSR, URL, performance: { now: () => now },
        navigator: { userAgent: 'Desktop', maxTouchPoints: 0 },
        fetch: async () => ({ ok: true, json: async () => ({}) }),
        console: { log() {}, warn() {} },
    });
    await self.onmessage({ data: { type: 'init', port, canvas: { width: 3840, height: 2160 }, resolution_width: 1920, resolution_height: 1080 } });
    const frame = () => ({ closed: false, close() { this.closed = true; } });
    const first = frame();
    const replaced = frame();
    const last = frame();
    port.onmessage({ data: { type: 'frame', frame: first } });
    port.onmessage({ data: { type: 'frame', frame: replaced } });
    port.onmessage({ data: { type: 'frame', frame: last } });
    assert.equal(replaced.closed, true);
    resolveRender();
    await new Promise(resolve => setImmediate(resolve));
    rejectRender(new Error('render failure'));
    await new Promise(resolve => setImmediate(resolve));
    await self.onmessage({ data: { type: 'get-statistics', generation: 1 } });
    assert.equal(messages.at(-1).frames, 1);
    assert.equal(messages.at(-1).timestamp, 1000);
    assert.equal(last.closed, true);
    const stale = frame();
    port.onmessage({ data: { type: 'frame', frame: stale } });
    await self.onmessage({ data: { type: 'reset' } });
    resolveRender();
    await new Promise(resolve => setImmediate(resolve));
    now = 2000;
    await self.onmessage({ data: { type: 'get-statistics', generation: 2 } });
    assert.equal(messages.at(-1).frames, 1);
    assert.equal(messages.at(-1).generation, 2);
    assert.equal(stale.closed, true);
});
