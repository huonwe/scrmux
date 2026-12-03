import { StartSharedSession } from './connection.js';
import i18n from './i18n.js';

const setup = document.getElementById('share-setup');
const form = document.getElementById('share-setup-form');
const settings = document.getElementById('share-settings');
const status = document.getElementById('share-status');
const info = document.getElementById('share-stream-info');
const fields = document.getElementById('share-config-fields');
const viewer = document.getElementById('shared-viewer');
const submit = form.querySelector('button[type="submit"]');

function showStatus(message) {
    status.textContent = message;
}

function addInfo(key, value) {
    const label = document.createElement('dt');
    label.textContent = i18n.t(key);
    const content = document.createElement('dd');
    content.textContent = value === '' || value == null ? '—' : String(value);
    info.append(label, content);
}

function renderConfig(config, schema) {
    if (!config || typeof config !== 'object' ||
        typeof config.video_codec !== 'string' || !config.video_codec ||
        typeof config.audio_codec !== 'string' || !config.audio_codec ||
        !Array.isArray(schema)) {
        throw new Error(i18n.t('share_invalid_response'));
    }
    addInfo('share_device_type', config.device_type);
    addInfo('video_codec', config.video_codec);
    addInfo('audio_codec', config.audio_codec);
    addInfo('video_bit_rate', config.video_bit_rate);
    const permissions = [
        [0b100, 'share_read'], [0b010, 'share_write'], [0b001, 'share_advanced']
    ].filter(([bit]) => (config.permission & bit) !== 0).map(([, key]) => i18n.t(key));
    addInfo('share_permissions', permissions.join(', ') || '—');
    const expiry = new Date(config.expires_at * 1000);
    addInfo('share_expires_at', Number.isFinite(expiry.getTime()) ? expiry.toLocaleString() : '—');

    for (const param of schema) {
        if (param.name === 'video_codec' || param.name === 'audio_codec') continue;
        if (!param.name || !['boolean', 'string', 'integer', 'number'].includes(param.type)) {
            throw new Error(i18n.t('share_invalid_response'));
        }
        const row = document.createElement('div');
        row.className = 'share-config-field';
        const label = document.createElement('label');
        label.textContent = i18n.t(param.name);
        const input = document.createElement(param.options?.length ? 'select' : 'input');
        input.name = param.name;
        input.id = `share-config-${param.name}`;
        label.htmlFor = input.id;
        if (input.tagName === 'SELECT') {
            for (const value of param.options) {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = value;
                input.appendChild(option);
            }
            input.value = String(param.default ?? '');
        } else if (param.type === 'boolean') {
            input.type = 'checkbox';
            input.checked = param.default === true || param.default === 'true';
        } else {
            input.type = param.type === 'integer' || param.type === 'number' ? 'number' : 'text';
            if (param.type === 'number') input.step = 'any';
            input.value = String(param.default ?? '');
        }
        input.required = Boolean(param.required) && input.type !== 'checkbox';
        row.append(label, input);
        if (param.description) {
            const description = document.createElement('small');
            description.textContent = param.description;
            row.appendChild(description);
        }
        fields.appendChild(row);
    }
    if (!form.elements.protocol_transport) throw new Error(i18n.t('share_invalid_response'));
}

function getToken() {
    const parts = window.location.pathname.split('/');
    return decodeURIComponent(parts[parts.length - 1]);
}

let socket;
let guestConfig;
try {
    const token = getToken();
    if (!token || token === 'ws') throw new Error(i18n.t('share_invalid_link'));
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const query = new URLSearchParams({ token });
    socket = new WebSocket(`${protocol}//${window.location.host}/shared/screen/ws?${query}`);
    showStatus(i18n.t('share_authenticating'));
    socket.onerror = () => showStatus(i18n.t('share_connection_error'));
    socket.onclose = () => {
        if (setup.hidden) {
            setup.hidden = false;
            viewer.hidden = true;
        }
        settings.hidden = true;
        showStatus(i18n.t('share_connection_closed'));
    };
    socket.onmessage = event => {
        try {
            const message = JSON.parse(event.data);
            if (message.status === 'error') throw new Error(message.message || i18n.t('share_connection_error'));
            if (!message.guest_viewable_config || !message.general_editable_config) {
                throw new Error(i18n.t('share_invalid_response'));
            }
            guestConfig = message.guest_viewable_config;
            renderConfig(guestConfig, message.general_editable_config);
            settings.hidden = false;
            showStatus('');
        } catch (err) {
            showStatus(err.message);
            socket.onclose = null;
            socket.close();
        }
    };
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!guestConfig || socket.readyState !== WebSocket.OPEN) {
            showStatus(i18n.t('share_connection_closed'));
            return;
        }
        const config = {};
        for (const input of fields.querySelectorAll('input, select')) {
            config[input.name] = input.type === 'checkbox' ? input.checked : input.value;
        }
        config.video_codec = guestConfig.video_codec;
        config.audio_codec = guestConfig.audio_codec;
        submit.disabled = true;
        showStatus(i18n.t('joining_stream'));
        try {
            await StartSharedSession(socket, config, token);
            setup.hidden = true;
            viewer.hidden = false;
        } catch (err) {
            showStatus(i18n.t('share_join_failed', { msg: err.message }));
            socket.onclose = null;
            socket.close();
        }
    });
} catch (err) {
    showStatus(err.message);
}
