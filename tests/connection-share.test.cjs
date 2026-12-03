const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(fetch) {
    class Element {
        constructor() {
            this.listeners = {};
            this.checked = false;
            this.value = '';
            this.hidden = false;
            this.dataset = {};
            this.classList = { add() {}, remove() {} };
        }
        addEventListener(name, callback) { this.listeners[name] = callback; }
        setAttribute() {}
        appendChild(child) { this.child = child; }
        querySelector(selector) {
            return this.children?.[selector] || (this.children = { ...this.children, [selector]: new Element() })[selector];
        }
        querySelectorAll() { return [this.closeButton || (this.closeButton = new Element())]; }
        showModal() { this.open = true; }
        close() { this.open = false; }
        focus() { this.focused = true; }
        select() { this.selected = true; }
    }
    const form = new Element();
    form.elements = {
        write: new Element(), expires_in: new Element()
    };
    form.elements.expires_in.value = '3600';
    const fields = {
        form,
        '.share-result': new Element(),
        '#share-link': new Element(),
        '.share-status': new Element(),
        '[data-generate]': new Element(),
        '[data-copy]': new Element(),
        '[data-close]': new Element(),
    };
    fields['[data-copy]'].querySelector = selector => selector === '.icon-copy'
        ? (fields.copyIcon ||= new Element()) : (fields.checkIcon ||= new Element());
    const dialog = new Element();
    dialog.querySelector = selector => fields[selector];
    dialog.querySelectorAll = () => [fields['[data-close]']];
    const button = new Element();
    let sessionID = 'master-session';
    let clipboardError = false;
    const copied = [];
    const source = fs.readFileSync(path.join(__dirname, '../public/static/connection-share.js'), 'utf8')
        .replace(/^import .*;\n/gm, '');
    vm.runInNewContext(source, {
        GetSessionID: () => sessionID,
        addControlButton: () => button,
        getCanvasContainer: () => new Element(),
        i18n: { t: (key, params = {}) => params.msg ? `${key}: ${params.msg}` : key },
        document: { createElement: () => dialog },
        window: { location: { origin: 'https://example.test' } },
        navigator: { clipboard: { writeText: async value => {
            if (clipboardError) throw new Error('clipboard denied');
            copied.push(value);
        } } },
        URL, fetch, setTimeout: () => 1, clearTimeout() {},
    });
    return {
        button, dialog, fields, form, copied,
        setSessionID(value) { sessionID = value; },
        failClipboard() { clipboardError = true; },
        submit() { return form.listeners.submit({ preventDefault() {} }); },
    };
}

test('share dialog generates a link with selected permission bits and expiry', async () => {
    const requests = [];
    const ctx = setup(async (url, options) => {
        requests.push({ url, options });
        return { ok: true, json: async () => ({ token: 'token/+?' }) };
    });
    ctx.button.listeners.click();
    assert.equal(ctx.dialog.open, true);
    ctx.form.elements.write.checked = true;
    ctx.form.elements.expires_in.value = '86400';
    await ctx.submit();
    assert.equal(requests[0].url, '/screen/generate-share');
    assert.equal(requests[0].options.method, 'POST');
    assert.deepEqual(JSON.parse(requests[0].options.body), {
        session_id: 'master-session', permission: 6, expires_in: 86400,
    });
    assert.equal(ctx.fields['#share-link'].value, 'https://example.test/shared/screen#token%2F%2B%3F');
    assert.equal(ctx.fields['.share-result'].hidden, false);
    await ctx.fields['[data-copy]'].listeners.click();
    assert.deepEqual(ctx.copied, [ctx.fields['#share-link'].value]);
    ctx.form.listeners.change();
    assert.equal(ctx.fields['.share-result'].hidden, true);
    assert.equal(ctx.fields['#share-link'].value, '');
    ctx.fields['[data-close]'].listeners.click();
    assert.equal(ctx.dialog.open, false);
});

test('read permission is always granted and write permission is optional', async () => {
    const permissions = [];
    const ctx = setup(async (url, options) => {
        permissions.push(JSON.parse(options.body).permission);
        return { ok: true, json: async () => ({ token: 'abc' }) };
    });
    await ctx.submit();
    ctx.form.elements.write.checked = true;
    await ctx.submit();
    assert.deepEqual(permissions, [4, 6]);
});

test('session, server and clipboard failures are visible and do not leave a stale link', async () => {
    let response = { ok: true, json: async () => ({ token: 'abc' }) };
    const ctx = setup(async () => response);
    ctx.setSessionID('');
    await ctx.submit();
    assert.equal(ctx.fields['.share-status'].textContent, 'share_session_not_ready');
    ctx.setSessionID('master-session');
    await ctx.submit();
    ctx.failClipboard();
    await ctx.fields['[data-copy]'].listeners.click();
    assert.equal(ctx.fields['#share-link'].selected, true);
    assert.equal(ctx.fields['.share-status'].textContent, 'share_copy_failed');
    response = { ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) };
    await ctx.submit();
    assert.match(ctx.fields['.share-status'].textContent, /Forbidden/);
    assert.equal(ctx.fields['.share-result'].hidden, true);
    assert.equal(ctx.fields['#share-link'].value, '');
    response = { ok: true, json: async () => ({}) };
    await ctx.submit();
    assert.match(ctx.fields['.share-status'].textContent, /share_invalid_response/);
    assert.equal(ctx.fields['[data-generate]'].disabled, false);
});
