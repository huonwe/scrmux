const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(hash = '#token%2Btest') {
    class Element {
        constructor(tagName = 'DIV') {
            this.tagName = tagName.toUpperCase();
            this.children = [];
            this.listeners = {};
            this._textContent = '';
            this.hidden = false;
            this.nodeType = 1;
            this.dataset = {};
        }
        append(...elements) { elements.forEach(element => this.appendChild(element)); }
        appendChild(element) { this.children.push(element); }
        addEventListener(name, callback) { this.listeners[name] = callback; }
        setAttribute(name, value) { this[name] = value; }
        set textContent(value) { this._textContent = String(value); this.children = []; }
        get textContent() { return this._textContent + this.children.map(child => child.textContent).join(''); }
        set innerHTML(value) { this._textContent = ''; this.children = []; }
        querySelectorAll() {
            const descendants = this.children.flatMap(child => [child, ...child.descendants()]);
            return descendants.filter(el => ['INPUT', 'SELECT'].includes(el.tagName));
        }
        descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
    }
    const els = Object.fromEntries(['share-setup', 'share-setup-form', 'share-settings', 'share-status',
        'share-stream-info', 'share-config-fields', 'shared-viewer', 'shared-language-switcher'].map(id => [id, new Element()]));
    const created = [];
    const submit = new Element('button');
    const form = els['share-setup-form'];
    form.querySelector = () => submit;
    form.elements = new Proxy({}, {
        get: (_, name) => els['share-config-fields'].querySelectorAll().find(input => input.name === name)
    });
    const languageButtons = ['en', 'zh', 'ja'].map(lang => {
        const button = new Element('button');
        button.dataset.lang = lang;
        return button;
    });
    const sockets = [];
    class WebSocket {
        static OPEN = 1;
        constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
        send(message) { this.sent.push(JSON.parse(message)); }
        close() { this.readyState = 3; }
    }
    const calls = [];
    const i18n = {
        lang: 'en',
        t: (key, params = {}) => params.msg ? `${key}: ${params.msg}` : key,
        setLang(language) { this.lang = language; },
    };
    const source = fs.readFileSync(path.join(__dirname, '../public/static/shared.js'), 'utf8')
        .replace(/^import .*;\n/gm, '');
    vm.runInNewContext(source, {
        document: {
            getElementById: id => els[id],
            querySelectorAll: selector => selector === '.lang-btn' ? languageButtons : [],
            createElement: tag => {
                const element = new Element(tag);
                created.push(element);
                return element;
            }
        },
        window: { location: { pathname: '/shared/screen', hash, protocol: 'https:', host: 'example.test' } },
        i18n,
        WebSocket, URLSearchParams, Date,
        StartSharedSession: async (...args) => { calls.push(args); },
    });
    return { els, form, submit, sockets, calls, i18n, languageButtons };
}

const config = {
    device_type: 'android', video_codec: 'h264', audio_codec: 'opus',
    video_bit_rate: '8M', permission: 4, expires_at: 1893456000
};
const schema = [
    { name: 'protocol_transport', type: 'string', required: true, default: 'webrtc', options: ['webrtc', 'websocket'] },
    { name: 'video_codec', type: 'string', default: 'h265', options: ['h264', 'h265'] },
    { name: 'audio_codec', type: 'string', default: 'opus' },
    { name: 'av_sync', type: 'boolean', default: false },
    { name: 'dont_trust_remote_timestamp', type: 'boolean', default: false },
];

test('language switcher belongs to the setup page', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/shared.html'), 'utf8');
    const setupSection = html.match(/<section\b[^>]*id="share-setup"[^>]*>[\s\S]*?<\/section>/);
    assert.ok(setupSection);
    assert.match(setupSection[0], /id="shared-language-switcher"/);
});

test('shared viewer authenticates from fragment, displays details and sends edited options', async () => {
    const ctx = setup();
    assert.equal(ctx.sockets[0].url, 'wss://example.test/shared/screen/ws');
    ctx.sockets[0].onopen();
    assert.deepEqual(ctx.sockets[0].sent, [{ token: 'token+test' }]);
    ctx.sockets[0].onmessage({ data: JSON.stringify({
        status: 'incomplete', guest_viewable_config: config, general_editable_config: schema
    }) });
    assert.equal(ctx.els['share-settings'].hidden, false);
    const details = ctx.els['share-stream-info'].children.map(child => child.textContent);
    assert.ok(details.some(value => value.includes('h264')));
    assert.ok(details.some(value => value.includes('opus')));
    assert.ok(details.some(value => value.includes('share_read')));
    assert.ok(!details.some(value => value.includes('share_advanced')));
    let fields = ctx.els['share-config-fields'].querySelectorAll();
    assert.deepEqual(fields.map(field => field.name), ['protocol_transport', 'av_sync', 'dont_trust_remote_timestamp']);
    fields[0].value = 'websocket';
    fields[1].checked = true;
    ctx.languageButtons[1].listeners.click();
    assert.equal(ctx.i18n.lang, 'zh');
    fields = ctx.els['share-config-fields'].querySelectorAll();
    assert.equal(fields[0].value, 'websocket');
    assert.equal(fields[1].checked, true);
    await ctx.form.listeners.submit({ preventDefault() {} });
    const [socket, sentConfig, token] = ctx.calls[0];
    assert.equal(socket, ctx.sockets[0]);
    assert.equal(token, 'token+test');
    assert.equal(sentConfig.protocol_transport, 'websocket');
    assert.equal(sentConfig.av_sync, true);
    assert.equal(sentConfig.dont_trust_remote_timestamp, false);
    assert.equal(sentConfig.video_codec, 'h264');
    assert.equal(sentConfig.audio_codec, 'opus');
    assert.equal(ctx.els['share-setup'].hidden, true);
    assert.equal(ctx.els['shared-viewer'].hidden, false);
    ctx.sockets[0].onclose();
    assert.equal(ctx.els['share-setup'].hidden, false);
    assert.equal(ctx.els['shared-viewer'].hidden, true);
});

test('missing or malformed fragment is rejected without opening a socket', () => {
    for (const hash of ['', '#%']) {
        const ctx = setup(hash);
        assert.equal(ctx.sockets.length, 0);
        assert.equal(ctx.els['share-status'].textContent, 'share_invalid_link');
    }
});

test('encoded fragment characters are restored for authentication', () => {
    const ctx = setup('#token%2F%2B%3F');
    ctx.sockets[0].onopen();
    assert.deepEqual(ctx.sockets[0].sent, [{ token: 'token/+?' }]);
});

test('invalid configuration and disconnected sockets do not permit joining', async () => {
    const ctx = setup();
    ctx.sockets[0].onmessage({ data: JSON.stringify({ guest_viewable_config: config, general_editable_config: [] }) });
    assert.equal(ctx.els['share-status'].textContent, 'share_invalid_response');
    assert.equal(ctx.sockets[0].readyState, 3);
    await ctx.form.listeners.submit({ preventDefault() {} });
    assert.equal(ctx.calls.length, 0);
    const ctx2 = setup();
    ctx2.sockets[0].onclose();
    assert.equal(ctx2.els['share-status'].textContent, 'share_connection_closed');
    assert.equal(ctx2.els['share-settings'].hidden, true);
});

test('share media worker authenticates in a message, not in the URL', async () => {
    let url;
    let socket;
    const messages = [];
    class WebSocket {
        constructor(value) { url = value; socket = this; this.sent = []; }
        send(message) { this.sent.push(JSON.parse(message)); }
        close() {}
    }
    class VideoDecoder { configure() {} close() {} }
    const self = { location: { protocol: 'https:', host: 'example.test' }, postMessage(message) { messages.push(message); } };
    const source = fs.readFileSync(path.join(__dirname, '../public/static/connection-worker.js'), 'utf8');
    vm.runInNewContext(source, { self, WebSocket, VideoDecoder, URLSearchParams, console });
    await self.onmessage({ data: { type: 'start-websocket', session_id: 'view id', shareToken: 'token+test', video_codec: 'h264', audio_codec: null } });
    assert.equal(url, 'wss://example.test/shared/screen/ws?transport_for=view+id');
    socket.onopen();
    assert.deepEqual(socket.sent, [{ token: 'token+test' }]);
    socket.onmessage({ data: JSON.stringify({ status: 'error', message: 'Invalid share' }) });
    assert.ok(messages.some(message => message.type === 'error' && message.message === 'Invalid share'));
    await self.onmessage({ data: { type: 'start-websocket', session_id: 'normal', video_codec: 'h264', audio_codec: null } });
    assert.equal(url, 'wss://example.test/screen/ws?transport_for=normal');
    socket.onopen();
    assert.deepEqual(socket.sent, []);
});

test('shared WebRTC handshake sends master codecs and edited connection settings', async () => {
    const sent = [];
    const workerMessages = [];
    const socket = { readyState: 1, send: message => sent.push(JSON.parse(message)) };
    const source = fs.readFileSync(path.join(__dirname, '../public/static/connection.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/^export /gm, '');
    const context = {
        window: { location: { search: '' } },
        document: { title: '' },
        URLSearchParams, WebSocket: { OPEN: 1 },
        Worker: class { postMessage(message) { workerMessages.push(message); } },
        initAudioPipeline: async () => {},
        SyncWebSRWithStreamWorker() {}, SyncOCRWithStreamWorker() {},
        getRemoteCanvas: () => ({ transferControlToOffscreen: () => ({}) }),
        SetupLocal: async () => 'local-sdp',
        console,
    };
    vm.runInNewContext(`${source}\nglobalThis.startShared = StartSharedSession;`, context);
    await context.startShared(socket, {
        protocol_transport: 'webrtc', video_codec: 'h264', audio_codec: 'opus',
        av_sync: true, dont_trust_remote_timestamp: true
    }, 'share-token');
    assert.deepEqual(sent, [{
        protocol_transport: 'webrtc', video_codec: 'h264', audio_codec: 'opus',
        dont_trust_remote_timestamp: true, extra: { sdp: 'local-sdp', av_sync: 'true' }
    }]);
    assert.equal(workerMessages[0].type, 'bind-2d-canvas');
});
