import { StartSharedSession } from './connection.js';
import i18n from './i18n.js';

const setup = document.getElementById('share-setup');
const form = document.getElementById('share-setup-form');
const settings = document.getElementById('share-settings');
const status = document.getElementById('share-status');
const info = document.getElementById('share-stream-info');
const fields = document.getElementById('share-config-fields');
const viewer = document.getElementById('main-container');
const submit = form.querySelector('button[type="submit"]');
const languageSwitcher = document.getElementById('shared-language-switcher');
let guestSchema;

function getEditableValues() {
    return Object.fromEntries(Array.from(fields.querySelectorAll('input, select'), input => [
        input.name,
        input.type === 'checkbox' ? input.checked : input.value
    ]));
}

document.querySelectorAll('.lang-btn').forEach(button => {
    button.addEventListener('click', () => {
        const language = button.dataset.lang;
        if (!language) return;
        const editableValues = getEditableValues();
        i18n.setLang(language);
        languageSwitcher.setAttribute('aria-label', i18n.t('share_language_selector'));
        if (guestConfig && guestSchema) {
            renderConfig(guestConfig, guestSchema, editableValues);
        }
    });
});

function showStatus(message, state = 'error') {
    status.textContent = message;
    if (message) {
        status.dataset.state = state;
    } else {
        delete status.dataset.state;
    }
}

function addInfo(key, value, { mono = false, full = false } = {}) {
    const item = document.createElement('div');
    item.className = `share-info-item${full ? ' is-full' : ''}`;

    const label = document.createElement('dt');
    label.textContent = i18n.t(key);

    const content = document.createElement('dd');
    if (mono) content.className = 'is-mono';

    if (value && typeof value === 'object' && typeof value.nodeType === 'number') {
        content.appendChild(value);
    } else {
        content.textContent = value === '' || value == null ? '—' : String(value);
    }

    item.append(label, content);
    info.appendChild(item);
}

function renderPermissions(permissionMask) {
    const defs = [
        [0b100, 'share_view', false],
        [0b010, 'share_input', true],
        [0b001, 'share_advanced', true]
    ];
    const active = defs.filter(([bit]) => (permissionMask & bit) !== 0);
    if (!active.length) return '—';

    const wrap = document.createElement('div');
    wrap.className = 'share-perm-list';
    for (const [, key, isWarn] of active) {
        const badge = document.createElement('span');
        badge.className = `share-perm-badge${isWarn ? ' is-warn' : ''}`;
        badge.textContent = i18n.t(key);
        wrap.appendChild(badge);
    }
    return wrap;
}

function renderConfig(config, schema, editableValues = {}) {
    if (!config || typeof config !== 'object' ||
        typeof config.video_codec !== 'string' || !config.video_codec ||
        typeof config.audio_codec !== 'string' || !config.audio_codec ||
        !Array.isArray(schema)) {
        throw new Error(i18n.t('share_invalid_response'));
    }

    info.innerHTML = '';
    fields.innerHTML = '';

    addInfo('share_device_type', config.device_type);
    const expiry = new Date(config.expires_at * 1000);
    const dateLocale = { en: 'en', zh: 'zh-CN', ja: 'ja-JP' }[i18n.lang] || 'en';
    addInfo('share_expires_at', Number.isFinite(expiry.getTime())
        ? new Intl.DateTimeFormat(dateLocale).format(expiry)
        : '—', { mono: true });
    addInfo('video_codec', config.video_codec, { mono: true });
    addInfo('audio_codec', config.audio_codec, { mono: true });
    addInfo('video_bit_rate', config.video_bit_rate, { mono: true });
    addInfo('share_permissions', renderPermissions(config.permission), { full: true });

    const inputGroup = document.createElement('div');
    inputGroup.className = 'share-settings-group';
    const toggleGroup = document.createElement('div');
    toggleGroup.className = 'share-settings-group';

    for (const param of schema) {
        if (param.name === 'video_codec' || param.name === 'audio_codec') continue;
        if (!param.name || !['boolean', 'string', 'integer', 'number'].includes(param.type)) {
            throw new Error(i18n.t('share_invalid_response'));
        }

        const isBoolean = param.type === 'boolean' && !param.options?.length;
        const row = document.createElement('div');
        row.className = `share-config-field ${isBoolean ? 'is-toggle' : 'is-input'}`;

        const label = document.createElement('label');
        label.textContent = i18n.t(param.name);
        const descriptionKey = `share_config_${param.name}_description`;
        const translatedDescription = i18n.t(descriptionKey);
        const description = translatedDescription === descriptionKey ? param.description : translatedDescription;
        const currentValue = editableValues[param.name] ?? param.default;

        const input = document.createElement(param.options?.length ? 'select' : 'input');
        input.name = param.name;
        input.id = `share-config-${param.name}`;
        label.htmlFor = input.id;
        input.required = Boolean(param.required) && !isBoolean;

        if (isBoolean) {
            input.type = 'checkbox';
            input.checked = currentValue === true || currentValue === 'true';

            const meta = document.createElement('div');
            meta.className = 'share-field-meta';
            meta.appendChild(label);
            if (description) {
                const descriptionElement = document.createElement('small');
                descriptionElement.textContent = description;
                meta.appendChild(descriptionElement);
            }

            const switchLabel = document.createElement('label');
            switchLabel.className = 'share-m3-switch';
            switchLabel.htmlFor = input.id;

            const track = document.createElement('span');
            track.className = 'share-m3-track';
            track.setAttribute('aria-hidden', 'true');

            switchLabel.append(input, track);
            row.append(meta, switchLabel);
            toggleGroup.appendChild(row);
        } else {
            row.appendChild(label);

            if (input.tagName === 'SELECT') {
                for (const value of param.options) {
                    const option = document.createElement('option');
                    option.value = value;
                    option.textContent = value;
                    input.appendChild(option);
                }
                input.value = String(currentValue ?? '');
                const selectWrap = document.createElement('div');
                selectWrap.className = 'share-select-wrap';
                selectWrap.appendChild(input);
                row.appendChild(selectWrap);
            } else {
                input.type = param.type === 'integer' || param.type === 'number' ? 'number' : 'text';
                if (param.type === 'number') input.step = 'any';
                input.value = String(currentValue ?? '');
                row.appendChild(input);
            }

            if (description) {
                const descriptionElement = document.createElement('small');
                descriptionElement.textContent = description;
                row.appendChild(descriptionElement);
            }
            inputGroup.appendChild(row);
        }
    }

    if (inputGroup.children.length) fields.appendChild(inputGroup);
    if (toggleGroup.children.length) fields.appendChild(toggleGroup);
    if (!form.elements.protocol_transport) throw new Error(i18n.t('share_invalid_response'));
}

function getToken() {
    try {
        return decodeURIComponent(window.location.hash.slice(1));
    } catch {
        throw new Error(i18n.t('share_invalid_link'));
    }
}

let socket;
let guestConfig;
try {
    const token = getToken();
    if (!token) throw new Error(i18n.t('share_invalid_link'));
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(`${protocol}//${window.location.host}/shared/screen/ws`);
    showStatus(i18n.t('share_authenticating'), 'loading');
    socket.onopen = () => socket.send(JSON.stringify({ token }));
    socket.onerror = () => showStatus(i18n.t('share_connection_error'), 'error');
    socket.onclose = () => {
        if (setup.hidden) {
            setup.hidden = false;
            viewer.hidden = true;
        }
        settings.hidden = true;
        showStatus(i18n.t('share_connection_closed'), 'error');
    };
    socket.onmessage = event => {
        try {
            const message = JSON.parse(event.data);
            if (message.status === 'error') throw new Error(message.message || i18n.t('share_connection_error'));
            if (!message.guest_viewable_config || !message.general_editable_config) {
                throw new Error(i18n.t('share_invalid_response'));
            }
            guestConfig = message.guest_viewable_config;
            guestSchema = message.general_editable_config;
            renderConfig(guestConfig, guestSchema);
            settings.hidden = false;
            showStatus('');
        } catch (err) {
            showStatus(err.message, 'error');
            socket.onclose = null;
            socket.close();
        }
    };
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!guestConfig || socket.readyState !== WebSocket.OPEN) {
            showStatus(i18n.t('share_connection_closed'), 'error');
            return;
        }
        const config = {};
        for (const input of fields.querySelectorAll('input, select')) {
            config[input.name] = input.type === 'checkbox' ? input.checked : input.value;
        }
        config.video_codec = guestConfig.video_codec;
        config.audio_codec = guestConfig.audio_codec;
        submit.disabled = true;
        showStatus(i18n.t('joining_stream'), 'loading');
        try {
            await StartSharedSession(socket, config, token);
            setup.hidden = true;
            viewer.hidden = false;
        } catch (err) {
            submit.disabled = false;
            showStatus(i18n.t('share_join_failed', { msg: err.message }), 'error');
            socket.onclose = null;
            socket.close();
        }
    });
} catch (err) {
    showStatus(err.message, 'error');
}