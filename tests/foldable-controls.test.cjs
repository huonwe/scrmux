const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
    constructor(tagName) {
        this.tagName = tagName.toUpperCase();
        this.children = [];
        this.parentElement = null;
        this.attributes = {};
        this.listeners = {};
    }

    appendChild(child) {
        if (child.parentElement) {
            const siblings = child.parentElement.children;
            siblings.splice(siblings.indexOf(child), 1);
        }
        child.parentElement = this;
        this.children.push(child);
        return child;
    }

    append(...children) { children.forEach(child => this.appendChild(child)); }

    insertBefore(child, reference) {
        const index = this.children.indexOf(reference);
        assert.notEqual(index, -1);
        child.parentElement = this;
        this.children.splice(index, 0, child);
    }

    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name]; }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    click() { this.listeners.click?.(); }
    querySelector(selector) {
        const matches = child => child.className?.split(' ').includes(selector.slice(1));
        for (const child of this.children) {
            if (matches(child)) return child;
            const nested = child.querySelector(selector);
            if (nested) return nested;
        }
        return null;
    }
}

function setup() {
    const controls = new Element('div');
    const head = new Element('head');
    const source = name => fs.readFileSync(path.join(__dirname, '../public/static', name), 'utf8');
    const screen = source('screen.js');
    const helper = screen.slice(screen.indexOf('export function addFoldableBtnContainer'), screen.indexOf("addControlButton('fullscreen-btn'"))
        .replace('export function', 'function');
    const connection = source('connection.js').replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const descendants = element => [element, ...element.children.flatMap(descendants)];
    const findId = id => [...descendants(controls), ...descendants(head)].find(element => element.id === id) || null;
    const document = {
        head,
        createElement: tag => new Element(tag),
        getElementById: findId,
        querySelector(selector) {
            if (selector === '.controls-container') return controls;
            const match = selector.match(/^script\[src="(.+)"\]$/);
            return match ? head.children.find(script => script.src === match[1]) || null : null;
        }
    };
    const appendScript = head.appendChild.bind(head);
    head.appendChild = script => {
        appendScript(script);
        if (script.src.endsWith('connection-statistics.js')) addButton('statisticsToggleBtn');
        if (script.src.endsWith('connection-share.js')) addButton('share-btn');
        if (script.src.endsWith('buttons_android.js')) {
            for (const id of ['volumeUpButton', 'volumeDownButton', 'powerButton', 'backButton', 'homeButton', 'menuButton', 'rotateButton']) addButton(id);
        }
        if (script.src.endsWith('backlight.js')) addButton('backlightToggleBtn');
        if (script.src.endsWith('files_android.js')) addButton('android-files-btn');
        if (script.src.endsWith('mouse_uhid.js')) addButton('uhidToggleBtn');
        if (script.src.endsWith('clipboard.js')) addButton('setClipboardButton');
        script.onload();
    };
    function addButton(id) {
        const button = new Element('button');
        button.id = id;
        controls.appendChild(button);
        return button;
    }
    const context = {
        document, window: { location: { search: '' } }, URLSearchParams, console,
        i18n: { t: key => key },
    };
    vm.runInNewContext(`${helper}\n${connection}
        globalThis.updateUI = updateUIBasedOnCapabilities;
        globalThis.setShareToken = value => { shareToken = value; };`, context);
    return { controls, context, addButton, findId };
}

test('foldable container preserves button behavior and toggles visibility accessibly', () => {
    const { controls, context, addButton } = setup();
    const before = addButton('before');
    const first = addButton('first');
    const second = addButton('second');
    const after = addButton('after');
    let clicks = 0;
    first.addEventListener('click', () => clicks++);

    const group = context.addFoldableBtnContainer('tools', 'Tools', [first, second]);
    const [toggle, content] = group.children;
    assert.deepEqual(controls.children.map(element => element.id), ['before', 'tools', 'after']);
    assert.equal(before.parentElement, controls);
    assert.equal(after.parentElement, controls);
    assert.deepEqual(content.children.map(element => element.id), ['first', 'second']);
    assert.equal(content.hidden, true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(toggle.getAttribute('aria-controls'), 'tools-buttons');
    assert.equal(toggle.children[0].textContent, 'Tools');
    toggle.click();
    assert.equal(content.hidden, false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    first.click();
    assert.equal(clicks, 1);
    toggle.click();
    assert.equal(content.hidden, true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(context.addFoldableBtnContainer('tools', 'Tools', [first, second]), group);
    assert.throws(() => context.addFoldableBtnContainer('invalid', 'Invalid', [first]), /controls container/);
    assert.throws(() => context.addFoldableBtnContainer('invalid', 'Invalid', [after, after]), /controls container/);
    assert.equal(after.parentElement, controls);
});

for (const shared of [false, true]) {
    test(`tool grouping preserves ${shared ? 'shared viewer' : 'owner'} capabilities across repeated updates`, async () => {
        const { controls, context, addButton, findId } = setup();
        addButton('fullscreen-btn');
        addButton('websrToggleButton');
        addButton('gamestreamTranslateToggleBtn');
        if (shared) context.setShareToken('share-token');
        await context.updateUI({ can_control: false }, 4);

        const group = findId('stream-tools');
        const [toggle, content] = group.children;
        const expected = ['websrToggleButton', 'gamestreamTranslateToggleBtn', 'statisticsToggleBtn'];
        if (!shared) expected.push('share-btn');
        assert.deepEqual(content.children.map(element => element.id), expected);
        assert.deepEqual(controls.children.map(element => element.id), ['fullscreen-btn', 'stream-tools']);
        assert.equal(toggle.getAttribute('data-i18n-title'), 'stream_tools');
        assert.equal(toggle.children[0].getAttribute('data-i18n'), 'stream_tools');
        toggle.click();
        await context.updateUI({ can_control: false }, 4);
        assert.equal(group.children[1].hidden, false);
        assert.deepEqual(content.children.map(element => element.id), expected);
    });
}

test('Android controls remain visible outside the tool group', async () => {
    const { controls, context, addButton, findId } = setup();
    addButton('fullscreen-btn');
    addButton('websrToggleButton');
    addButton('gamestreamTranslateToggleBtn');
    await context.updateUI({ can_control: true, is_android: true, can_uhid: true, can_clipboard: true }, 6);
    for (const id of ['volumeUpButton', 'powerButton', 'backButton', 'homeButton', 'rotateButton',
        'backlightToggleBtn', 'android-files-btn', 'uhidToggleBtn', 'setClipboardButton']) {
        assert.equal(findId(id).parentElement, controls, `${id} must remain directly visible`);
    }
});
