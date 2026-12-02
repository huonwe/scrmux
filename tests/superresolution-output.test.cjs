const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('SR output reports rendered canvas dimensions and clears on disable and error', async () => {
    let button;
    let worker;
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
    worker.onmessage({ data: { type: 'done', width: 2560, height: 1440 } });
    assert.deepEqual(sr.CurrentSROutputResolution(), { width: 2560, height: 1440 });
    sr.SyncWebSRWithStreamWorker({ postMessage() {} });
    assert.equal(sr.CurrentSROutputResolution(), null);
    worker.onmessage({ data: { type: 'done', width: 2560, height: 1440 } });
    await button.click();
    assert.equal(sr.CurrentSROutputResolution(), null);
    await button.click();
    assert.equal(sr.CurrentSROutputResolution(), null);
    worker.onmessage({ data: { type: 'done', width: 3840, height: 2160 } });
    worker.onmessage({ data: { type: 'error', message: 'render failed' } });
    assert.equal(sr.CurrentSROutputResolution(), null);
    assert.equal(errors.length, 1);
});
