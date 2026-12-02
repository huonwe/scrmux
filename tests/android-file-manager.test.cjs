const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function setup(isAndroid) {
    class Element {
        constructor() { this.children = []; this.listeners = {}; this.fields = {}; this.classList = { add() {}, remove() {} }; }
        appendChild(el) { this.children.push(el); }
        replaceChildren() { this.children = []; }
        setAttribute() {}
        addEventListener(name, callback) { this.listeners[name] = callback; }
        querySelector(selector) { return this.fields[selector] ||= new Element(); }
        remove() {}
        click() { return this.listeners.click?.(); }
    }
    const container = new Element();
    const body = new Element();
    let button;
    const requests = [];
    const fetch = async url => {
        const parsed = new URL(url, 'http://localhost');
        requests.push(parsed);
        if (parsed.searchParams.get('path') === '/sdcard/private') {
            return { ok: false, status: 403 };
        }
        if (parsed.pathname.endsWith('downloadfile')) {
            return { ok: true, blob: async () => new Blob(['content']) };
        }
        return { ok: true, json: async () => ({
            path: parsed.searchParams.get('path'),
            files: [{ name: 'private', is_dir: true }, { name: 'a & b.txt', is_dir: false }],
        }) };
    };
    class TestURL extends URL {}
    TestURL.createObjectURL = () => 'blob:test';
    TestURL.revokeObjectURL = () => {};
    const source = fs.readFileSync(path.join(__dirname, '../public/static/capabilities/file.js'), 'utf8')
        .replace(/^import .*;\n/gm, '');
    vm.runInNewContext(source, {
        GetSessionID: () => 'session',
        RemoteCapabilities: () => ({ is_android: isAndroid }),
        ShowToast() {},
        addControlButton() { return button = new Element(); },
        getCanvasContainer: () => container,
        i18n: { t: (key, params = {}) => `${key}${params.msg ? ': ' + params.msg : ''}` },
        document: { createElement: () => new Element(), head: new Element(), body },
        window: new Element(),
        getComputedStyle: () => ({ position: 'relative' }),
        URL: TestURL, URLSearchParams, fetch, console, setTimeout() {},
    });
    return { container, body, button, requests };
}

test('Android file manager browses directories, shows permission errors and downloads files', async () => {
    const { container, body, button, requests } = setup(true);
    const panel = container.children[0];
    await button.click();
    await new Promise(resolve => setImmediate(resolve));
    const list = panel.querySelector('.android-file-list');
    assert.equal(requests[0].searchParams.get('path'), '/sdcard');
    assert.equal(list.children.length, 2);
    await list.children[1].click();
    assert.equal(requests[1].searchParams.get('path'), '/sdcard/a & b.txt');
    assert.equal(body.children[0].download, 'a & b.txt');
    await list.children[0].click();
    assert.match(panel.querySelector('.android-file-status').textContent, /file_access_denied/);
    await panel.querySelector('[data-up]').click();
    assert.equal(requests[3].searchParams.get('path'), '/sdcard');
});

test('file manager is not initialized for non-Android devices', () => {
    assert.equal(setup(false).button, undefined);
});
