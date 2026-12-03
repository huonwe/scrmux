const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = name => fs.readFileSync(path.join(__dirname, '../public/static', name), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function setup(protocol, getStats) {
    const listeners = {};
    const messages = [];
    const socketListeners = {};
    const socket = {
        readyState: 1,
        sent: [],
        addEventListener: (type, callback) => { socketListeners[type] = callback; },
        send(packet) { this.sent.push(packet); },
    };
    let now = 0;
    let srResolution = null;
    let srFps = null;
    const srRequests = [];
    const worker = {
        addEventListener: (type, callback) => { listeners[type] = callback; },
        postMessage: message => messages.push(message),
    };
    const button = {
        attributes: {},
        classList: { toggle: (name, value) => { button[name] = value; } },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(name, callback) { this[name] = callback; },
    };
    const panel = {};
    const timers = new Map();
    let timerId = 0;
    globalThis.document = { createElement: () => panel };
    globalThis.__statisticsTest = {
        addControlButton: () => button,
        getCanvasContainer: () => ({ appendChild: () => {} }),
        CurrentVideoResolution: () => ({ width: 1920, height: 1080 }),
        CurrentSROutputResolution: () => srResolution,
        CurrentSRFps: () => srFps,
        RequestSRStatistics: () => srRequests.push('request'),
        SetSRStatisticsEnabled: enabled => srRequests.push(enabled),
        GetControlWebSocket: () => socket,
        GetCurrentProtocol: () => protocol,
        GetSessionConfigValue: () => 'h264',
        GetStreamWorker: () => worker,
        GetPeerConnection: () => ({ getStats }),
        getSetting: () => null,
        setTimeout: callback => { timers.set(++timerId, { callback, repeat: false }); return timerId; },
        setInterval: callback => { timers.set(++timerId, { callback, repeat: true }); return timerId; },
        clearTimeout: id => timers.delete(id),
        clearInterval: id => timers.delete(id),
        performance: { now: () => now },
        WebSocket: { OPEN: 1 },
    };
    const code = source('connection-statistics.js').replace(/^import .*;\n/gm, '');
    const globals = `const { addControlButton, getCanvasContainer, CurrentVideoResolution, CurrentSROutputResolution, CurrentSRFps, RequestSRStatistics, SetSRStatisticsEnabled, GetControlWebSocket,
        GetCurrentProtocol, GetSessionConfigValue, GetStreamWorker, GetPeerConnection, getSetting,
        setTimeout, setInterval, clearTimeout, clearInterval, performance, WebSocket } = globalThis.__statisticsTest;\n`;
    await import(`data:text/javascript;base64,${Buffer.from(globals + code + `\n// ${Math.random()}`).toString('base64')}`);
    return {
        button, panel, messages, timers, socket, srRequests,
        setSROutput(value) { srResolution = value; },
        setSRFps(value) { srFps = value; },
        setNow(value) { now = value; },
        pong(data) { socketListeners.message({ data }); },
        fireTimer() {
            const [id, timer] = [...timers.entries()][0] || [];
            assert.ok(timer);
            if (!timer.repeat) timers.delete(id);
            timer.callback();
        },
        message(data) { listeners.message({ data }); },
    };
}

test('WebSocket overlay samples rates and ignores stale responses after toggling', async () => {
    const ctx = await setup('websocket');
    assert.equal(ctx.panel.hidden, true);
    ctx.button.click();
    assert.equal(ctx.button.attributes['aria-pressed'], 'true');
    assert.deepEqual(ctx.messages.slice(0, 2).map(message => message.type), ['toggle-statistics', 'get-statistics']);
    const generation = ctx.messages[1].generation;
    ctx.message({ type: 'statistics', generation, timestamp: 1000, videoBytes: 1000, frames: 10, queueDrops: 0, waitingDrops: 0, decodeQueueSize: 1 });
    assert.match(ctx.panel.textContent, /Decoded FPS: —/);
    assert.match(ctx.panel.textContent, /SR FPS: —/);
    assert.match(ctx.panel.textContent, /Source: 1920 × 1080\nSR output: —/);
    ctx.setSROutput({ width: 3840, height: 2160 });
    ctx.setSRFps(24);
    ctx.fireTimer();
    ctx.message({ type: 'statistics', generation, timestamp: 3000, videoBytes: 501000, frames: 70, queueDrops: 2, waitingDrops: 1, decodeQueueSize: 4 });
    assert.match(ctx.panel.textContent, /Video payload: 2\.0 Mbps/);
    assert.match(ctx.panel.textContent, /Decoded FPS: 30\.0/);
    assert.match(ctx.panel.textContent, /SR FPS: 24\.0/);
    assert.match(ctx.panel.textContent, /Source: 1920 × 1080\nSR output: 3840 × 2160/);
    assert.match(ctx.panel.textContent, /Skipped \(queue \/ keyframe wait\): 2 \/ 1/);
    ctx.button.click();
    assert.equal(ctx.panel.hidden, true);
    assert.equal(ctx.timers.size, 0);
    assert.equal(ctx.messages.at(-1).enabled, false);
    assert.deepEqual(ctx.srRequests, [true, 'request', 'request', false]);
    ctx.button.click();
    const text = ctx.panel.textContent;
    ctx.message({ type: 'statistics', generation, timestamp: 4000 });
    assert.equal(ctx.panel.textContent, text);
    ctx.button.click();
});

test('WebSocket control ping measures matching pong RTT and times out stale samples', async () => {
    const ctx = await setup('websocket');
    const stats = { type: 'statistics', timestamp: 1000, videoBytes: 0, frames: 0, queueDrops: 0, waitingDrops: 0, decodeQueueSize: 0 };
    ctx.button.click();
    const generation = ctx.messages[1].generation;
    const first = ctx.socket.sent[0];
    assert.equal(new DataView(first).getUint8(0), 0x66);
    ctx.setNow(25);
    const wrong = first.slice(0);
    new DataView(wrong).setUint32(1, 999);
    ctx.pong(wrong);
    ctx.message({ ...stats, generation });
    assert.match(ctx.panel.textContent, /Control RTT: —/);
    ctx.pong(first);
    ctx.message({ ...stats, generation });
    assert.match(ctx.panel.textContent, /Control RTT: 25\.0 ms/);
    ctx.setNow(1000);
    ctx.fireTimer();
    assert.equal(ctx.socket.sent.length, 2);
    ctx.setNow(4000);
    ctx.fireTimer();
    assert.equal(ctx.socket.sent.length, 3);
    ctx.pong(ctx.socket.sent[1]);
    ctx.message({ ...stats, generation });
    assert.match(ctx.panel.textContent, /Control RTT: —/);
    ctx.setNow(7500);
    ctx.pong(ctx.socket.sent[2]);
    ctx.message({ ...stats, generation });
    assert.match(ctx.panel.textContent, /Control RTT: —/);
    ctx.button.click();
    ctx.pong(ctx.socket.sent[2]);
    ctx.button.click();
    ctx.pong(ctx.socket.sent[2]);
    ctx.message({ ...stats, generation: ctx.messages.at(-1).generation });
    assert.match(ctx.panel.textContent, /Control RTT: —/);
    ctx.button.click();
});

test('WebRTC overlay uses selected candidate and counter deltas, with unavailable fields', async () => {
    let current;
    const ctx = await setup('webrtc', async () => current);
    const report = (time, bytes, frames, lost, received) => new Map([
        ['v', { id: 'v', type: 'inbound-rtp', kind: 'video', timestamp: time, bytesReceived: bytes, framesDecoded: frames, packetsLost: lost, packetsReceived: received, jitter: 0.003, codecId: 'c' }],
        ['c', { type: 'codec', mimeType: 'video/H264' }],
        ['t', { type: 'transport', selectedCandidatePairId: 'p' }],
        ['p', { type: 'candidate-pair', currentRoundTripTime: 0.025 }],
    ]);
    current = report(1000, 1000, 10, 2, 100);
    ctx.setSROutput({ width: 2560, height: 1440 });
    ctx.setSRFps(22);
    ctx.button.click();
    await tick();
    assert.match(ctx.panel.textContent, /RTT: 25\.0 ms/);
    assert.match(ctx.panel.textContent, /SR FPS: 22\.0/);
    assert.match(ctx.panel.textContent, /Source: 1920 × 1080\nSR output: 2560 × 1440/);
    assert.match(ctx.panel.textContent, /RTP loss: —/);
    current = report(3000, 501000, 70, 4, 198);
    ctx.fireTimer();
    await tick();
    assert.match(ctx.panel.textContent, /Video payload: 2\.0 Mbps/);
    assert.match(ctx.panel.textContent, /Decoded FPS: 30\.0/);
    assert.match(ctx.panel.textContent, /RTP loss: 2\.0%/);
    assert.match(ctx.panel.textContent, /RTP jitter: 3\.0 ms/);
    current = new Map();
    ctx.setSROutput(null);
    ctx.setSRFps(null);
    ctx.fireTimer();
    await tick();
    assert.match(ctx.panel.textContent, /RTT: —/);
    assert.match(ctx.panel.textContent, /Decoded FPS: —/);
    assert.match(ctx.panel.textContent, /SR output: —/);
    assert.match(ctx.panel.textContent, /SR FPS: —/);
    ctx.button.click();
});

test('a late WebRTC sample cannot overwrite a newly enabled overlay', async () => {
    let resolveFirst;
    let calls = 0;
    const ctx = await setup('webrtc', () => {
        calls++;
        if (calls === 1) return new Promise(resolve => { resolveFirst = resolve; });
        return Promise.resolve(new Map());
    });
    ctx.button.click();
    ctx.button.click();
    ctx.button.click();
    await tick();
    const text = ctx.panel.textContent;
    resolveFirst(new Map([['p', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 1 }]]));
    await tick();
    assert.equal(ctx.panel.textContent, text);
    assert.equal(ctx.timers.size, 1);
    ctx.button.click();
});

test('WebSocket worker counts received payload, decoded frames, and separate skip reasons only while enabled', async () => {
    let socket;
    let decoder;
    let now = 100;
    const messages = [];
    class WebSocket {
        constructor() { socket = this; }
        close() {}
    }
    class VideoDecoder {
        constructor({ output }) { this.output = output; this.state = 'unconfigured'; this.decodeQueueSize = 0; decoder = this; }
        configure() { this.state = 'configured'; }
        decode() { this.output({ displayWidth: 640, displayHeight: 480, close() {} }); }
        close() { this.state = 'closed'; }
    }
    const self = { location: { protocol: 'http:', host: 'localhost' }, postMessage: message => messages.push(message) };
    vm.runInNewContext(source('connection-worker.js'), {
        self, WebSocket, VideoDecoder, EncodedVideoChunk: class { constructor(value) { Object.assign(this, value); } },
        performance: { now: () => now }, console, DataView, Uint8Array, URLSearchParams,
    });
    await self.onmessage({ data: { type: 'start-websocket', session_id: 's', video_codec: 'h264', audio_codec: null } });
    const packet = key => {
        const buffer = new ArrayBuffer(14);
        const view = new DataView(buffer);
        view.setUint8(1, key ? 1 : 0);
        return buffer;
    };
    await self.onmessage({ data: { type: 'toggle-statistics', enabled: true } });
    socket.onmessage({ data: packet(false) });
    socket.onmessage({ data: packet(true) });
    decoder.decodeQueueSize = 6;
    socket.onmessage({ data: packet(false) });
    now = 1100;
    await self.onmessage({ data: { type: 'get-statistics', generation: 1 } });
    const stats = messages.at(-1);
    assert.equal(stats.videoBytes, 12);
    assert.equal(stats.frames, 1);
    assert.equal(stats.waitingDrops, 1);
    assert.equal(stats.queueDrops, 1);
    assert.equal(stats.decodeQueueSize, 6);
    await self.onmessage({ data: { type: 'toggle-statistics', enabled: false } });
    const count = messages.length;
    await self.onmessage({ data: { type: 'get-statistics', generation: 1 } });
    assert.equal(messages.length, count);
});
