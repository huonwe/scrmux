const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../public/static/global-settings.js'), 'utf8');

async function load(initial) {
    let stored = JSON.stringify(initial);
    let writes = 0;
    globalThis.localStorage = {
        getItem: () => stored,
        setItem: (key, value) => { stored = value; writes++; },
    };
    const url = `data:text/javascript;base64,${Buffer.from(`${source}\n// ${Math.random()}`).toString('base64')}`;
    const settings = await import(url);
    return { settings, read: () => JSON.parse(stored), writes: () => writes };
}

test('migrates suffixes to rounded Mbps once without changing other settings', async () => {
    const ctx = await load({
        language_to_translate: 'old',
        unrelated: 'keep',
        _device_config: {
            android: { driver_config: { video_bit_rate: '8M', other: 'keep' } },
            gamestream: { driver_config: { video_bit_rate: '1500k' } },
            linux: { driver_config: { video_bit_rate: '1G' } },
            numeric: { driver_config: { video_bit_rate: 10 } },
            bare: { driver_config: { video_bit_rate: '8000' } },
            invalid: { driver_config: { video_bit_rate: 'invalid' } },
        },
    });
    const devices = ctx.settings.getSetting('_device_config');
    assert.equal(devices.android.driver_config.video_bit_rate, 8);
    assert.equal(devices.gamestream.driver_config.video_bit_rate, 2);
    assert.equal(devices.linux.driver_config.video_bit_rate, 1000);
    assert.equal(devices.numeric.driver_config.video_bit_rate, 10);
    assert.equal(devices.bare.driver_config.video_bit_rate, '8000');
    assert.equal(devices.invalid.driver_config.video_bit_rate, 'invalid');
    assert.equal(devices.android.driver_config.other, 'keep');
    assert.equal(ctx.read().unrelated, 'keep');
    assert.equal(ctx.read().language_to_translate, undefined);
    assert.equal(ctx.read()._device_config.android.driver_config.video_bit_rate, 8);
    assert.equal(ctx.writes(), 1);
    ctx.settings.getSetting('_device_config');
    assert.equal(ctx.writes(), 1);

    const reload = await load(ctx.read());
    reload.settings.getSetting('_device_config');
    assert.equal(reload.writes(), 0);
});
