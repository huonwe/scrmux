const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

class Element {
    constructor() {
        this.children = [];
        this.listeners = {};
        this.dataset = {};
        this.value = '';
        this.disabled = false;
        this.required = false;
    }

    set innerHTML(value) { this.children = []; }
    setAttribute(name, value) { this[name] = value; }
    appendChild(child) { this.children.push(child); }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    dispatch(name) { this.listeners[name]?.(); }
    get validity() {
        const value = Number(this.value);
        return { valid: this.disabled || (this.value === '' ? !this.required
            : Number.isFinite(value) && value >= Number(this.min) && value <= Number(this.max)
                && (this.step === 'any' || (value - Number(this.min)) % Number(this.step) === 0)) };
    }
    reportValidity() { return this.validity.valid; }
    querySelector(selector) {
        const id = selector.startsWith('#') ? selector.slice(1) : null;
        return this.walk().find((element) => element.id === id) || null;
    }
    querySelectorAll(selector) {
        return this.walk().filter((element) => selector === 'input[data-slider-value]'
            && Object.hasOwn(element.dataset, 'sliderValue'));
    }
    walk() { return this.children.flatMap((child) => [child, ...child.walk()]); }
}

const source = (file) => fs.readFileSync(path.join(__dirname, '../public/static', file), 'utf8');
const dataUrl = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;

async function setup(deviceType, storedValue) {
    globalThis.document = { createElement: () => new Element() };
    globalThis.CSS = { escape: (value) => value };
    const schema = [{ name: 'video_bit_rate', type: 'slider', min: 1, max: 100, step: 1, unit: 'Mbps', default: 8, required: true }];
    const settings = { _device_config: { device: { ignored: false, universal: {}, driver_config: {} } } };
    if (storedValue !== undefined) settings._device_config.device.driver_config.video_bit_rate = storedValue;
    const containers = { '#devUniversalContainer': new Element(), '#devDriverContainer': new Element() };
    const save = new Element();
    let closed = false;
    globalThis.__sliderTest = {
        getSetting: (key) => settings[key],
        updateSetting: (key, value) => { settings[key] = value; },
        createModalShell: () => ({
            query: (selector) => selector === '#devConfigSaveBtn' ? save : containers[selector],
            queryAll: (selector) => Object.values(containers).flatMap((container) => container.querySelectorAll(selector)),
            close: () => { closed = true; },
        }),
    };
    globalThis.fetch = async () => ({ ok: true, json: async () => schema });
    const dialogs = await import(dataUrl(source('console-modules/ui-dialogs.js')
        .replace("import { i18n } from '../i18n.js';", 'const i18n = { t: key => key };')
        .replace('export function createModalShell(', 'function unusedCreateModalShell(')
        .replace('export function showToast(', 'function unusedShowToast(')
        + `\nexport const createModalShell = globalThis.__sliderTest.createModalShell; export const showToast = () => {}; // ${Math.random()}`));
    globalThis.__sliderDialogs = dialogs;
    const settingsUrl = dataUrl(`export const { getSetting, updateSetting } = globalThis.__sliderTest; // ${Math.random()}`);
    const dialogsUrl = dataUrl(`export const { t, escapeHtml, showToast, createModalShell, normalizeSchema, renderSchemaFields, collectSchemaValues } = globalThis.__sliderDialogs; // ${Math.random()}`);
    const universalUrl = dataUrl('export const ensureUniversalSettingsInitialized = async () => [];');
    const module = await import(dataUrl(source('console-modules/device-config-ui.js')
        .replace("'../global-settings.js'", `'${settingsUrl}'`)
        .replace("'./ui-dialogs.js'", `'${dialogsUrl}'`)
        .replace("'./global-settings-ui.js'", `'${universalUrl}'`) + `\n// ${Math.random()}`));
    const device = { device_uuid: 'device', device_type: deviceType };
    await module.openDeviceConfigModal(device, { universalSchema: [] });
    const container = containers['#devDriverContainer'];
    const input = container.querySelector('#dev_drv_video_bit_rate');
    const range = container.walk().find((element) => element.type === 'range');
    return { module, schema, device, settings, input, range, save, container, closed: () => closed };
}

test('slider and integer input stay in sync and save Mbps for streaming', async () => {
    const ctx = await setup('android');
    assert.equal(ctx.input.value, '8');
    assert.equal(ctx.range.min, '1');
    assert.equal(ctx.range.max, '100');
    for (const value of ['1', '100']) {
        ctx.input.value = value;
        ctx.input.dispatch('input');
        assert.equal(ctx.input.reportValidity(), true);
        assert.equal(ctx.range.value, value);
    }
    ctx.range.value = '25';
    ctx.range.dispatch('input');
    assert.equal(ctx.input.value, '25');
    ctx.input.value = '40';
    ctx.input.dispatch('input');
    assert.equal(ctx.range.value, '40');
    ctx.save.dispatch('click');
    assert.equal(ctx.settings._device_config.device.driver_config.video_bit_rate, 40);
    const merged = ctx.module.getMergedDeviceStreamConfig(ctx.device, [], ctx.schema);
    assert.equal(merged.driver.video_bit_rate, 40);
    assert.equal(merged.combined.video_bit_rate, 40);
    assert.equal(ctx.container.walk().find((element) => element.textContent === 'Mbps').textContent, 'Mbps');
    assert.equal(ctx.closed(), true);
});

test('empty or out-of-range slider input cannot be saved', async () => {
    const ctx = await setup('gamestream');
    for (const value of ['', '0', '101']) {
        ctx.input.value = value;
        ctx.save.dispatch('click');
        assert.equal(ctx.closed(), false);
        assert.equal(ctx.settings._device_config.device.driver_config.video_bit_rate, undefined);
    }
});

test('decimal input is saved and passed through for both drivers', async () => {
    for (const type of ['android', 'gamestream']) {
        const ctx = await setup(type);
        ctx.input.value = '58.2';
        ctx.input.dispatch('input');
        assert.equal(ctx.input.value, '58.2');
        assert.equal(ctx.input.reportValidity(), true);
        ctx.save.dispatch('click');
        assert.equal(ctx.settings._device_config.device.driver_config.video_bit_rate, 58.2);
        assert.equal(ctx.module.getMergedDeviceStreamConfig(ctx.device, [], ctx.schema).combined.video_bit_rate, 58.2);
        assert.equal(ctx.closed(), true);
        const reopened = await setup(type, 58.2);
        assert.equal(reopened.input.value, '58.2');
    }
});

test('legacy bitrate strings are converted to Mbps for display and streaming', async () => {
    for (const [type, stored, expected] of [
        ['android', '10M', 10],
        ['android', '8000000', 8],
        ['gamestream', '8000', 8],
        ['gamestream', '1500K', 2],
    ]) {
        const ctx = await setup(type, stored);
        assert.equal(ctx.input.value, String(expected));
        assert.equal(ctx.module.getMergedDeviceStreamConfig(ctx.device, [], ctx.schema).combined.video_bit_rate, expected);
    }
});

test('configured step applies to the slider but not manual input', async () => {
    const ctx = await setup('android');
    const container = new Element();
    const schema = [{ ...ctx.schema[0], min: 1, step: 5, default: 6 }];
    globalThis.__sliderDialogs.renderSchemaFields(container, schema);
    const input = container.querySelector('#cfg_video_bit_rate');
    const range = container.walk().find((element) => element.type === 'range');
    assert.equal(range.step, '5');
    assert.equal(input.step, 'any');
    input.value = '7.5';
    assert.equal(input.reportValidity(), true);
    input.value = '11';
    input.dispatch('input');
    assert.equal(input.reportValidity(), true);
    assert.equal(range.value, '11');
});

test('migrated numeric bitrate stays compatible with string-based drivers', async () => {
    const ctx = await setup('linux', 8);
    const schema = [{ name: 'video_bit_rate', type: 'string' }];
    assert.equal(ctx.module.getMergedDeviceStreamConfig(ctx.device, [], schema).combined.video_bit_rate, '8M');
});
test('optional inherited slider values can remain empty', async () => {
    const ctx = await setup('android');
    const dialogs = globalThis.__sliderDialogs;
    const container = new Element();
    dialogs.renderSchemaFields(container, ctx.schema, {}, {
        prefix: 'inherit_', allowEmptyInherit: true, globalFallbackValues: { video_bit_rate: 12 },
    });
    const input = container.querySelector('#inherit_video_bit_rate');
    const range = container.walk().find((element) => element.type === 'range');
    assert.equal(input.value, '');
    assert.equal(range.value, '12');
    assert.equal(input.reportValidity(), true);
    assert.deepEqual(dialogs.collectSchemaValues(container, ctx.schema, { prefix: 'inherit_', omitEmpty: true }), {});
    range.value = '15';
    range.dispatch('input');
    assert.deepEqual(dialogs.collectSchemaValues(container, ctx.schema, { prefix: 'inherit_', omitEmpty: true }), { video_bit_rate: 15 });
});

test('read-only slider disables both controls', async () => {
    const ctx = await setup('android');
    const container = new Element();
    globalThis.__sliderDialogs.renderSchemaFields(container, ctx.schema, { video_bit_rate: 20 }, { readOnly: true });
    const input = container.querySelector('#cfg_video_bit_rate');
    const range = container.walk().find((element) => element.type === 'range');
    assert.equal(input.value, '20');
    assert.equal(range.value, '20');
    assert.equal(input.disabled, true);
    assert.equal(range.disabled, true);
});
