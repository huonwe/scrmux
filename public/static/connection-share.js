import { GetSessionID } from './connection.js';
import { addControlButton, getCanvasContainer } from './screen.js';
import i18n from './i18n.js';

const button = addControlButton('share-btn', i18n.t('share_title'),
    'M18 16.08c-.76 0-1.44.3-1.96.77l-7.12-4.14a3.1 3.1 0 0 0 0-1.42l7.05-4.11a3 3 0 1 0-.94-1.73L7.98 9.56a3 3 0 1 0 0 4.88l7.12 4.16a3 3 0 1 0 2.9-2.52z');

const dialog = document.createElement('dialog');
dialog.className = 'share-dialog';
dialog.setAttribute('aria-labelledby', 'share-dialog-title');
dialog.innerHTML = `
    <form class="share-form">
        <div class="share-header">
            <div class="share-title-group">
                <span class="share-icon-badge" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="18" cy="5" r="3"></circle>
                        <circle cx="6" cy="12" r="3"></circle>
                        <circle cx="18" cy="19" r="3"></circle>
                        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
                        <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
                    </svg>
                </span>
                <h2 id="share-dialog-title">${i18n.t('share_title')}</h2>
            </div>
            <button type="button" class="share-icon-close" data-close aria-label="${i18n.t('close')}">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
            </button>
        </div>

        <p class="share-warning">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="16" x2="12" y2="12"></line>
                <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
            <span>${i18n.t('share_warning')}</span>
        </p>

        <fieldset class="share-permissions">
            <legend>${i18n.t('share_permissions')}</legend>
            <label class="share-option">
                <input type="checkbox" name="read" checked>
                <span class="share-checkbox" aria-hidden="true"></span>
                <span class="share-option-text">${i18n.t('share_read')}</span>
            </label>
            <label class="share-option share-option--warn">
                <input type="checkbox" name="write">
                <span class="share-checkbox" aria-hidden="true"></span>
                <span class="share-option-text">${i18n.t('share_write')}</span>
            </label>
            <label class="share-option share-option--warn">
                <input type="checkbox" name="advanced">
                <span class="share-checkbox" aria-hidden="true"></span>
                <span class="share-option-text">${i18n.t('share_advanced')}</span>
            </label>
        </fieldset>

        <div class="share-expiry-row">
            <label for="share-expires-select">${i18n.t('share_expiry')}</label>
            <div class="share-select-wrap">
                <select id="share-expires-select" name="expires_in">
                    <option value="3600">${i18n.t('share_one_hour')}</option>
                    <option value="86400">${i18n.t('share_one_day')}</option>
                    <option value="604800">${i18n.t('share_one_week')}</option>
                </select>
            </div>
        </div>

        <p class="share-status" role="alert" hidden></p>

        <div class="share-result" hidden>
            <label for="share-link">${i18n.t('share_link')}</label>
            <div class="share-link-box">
                <input id="share-link" type="text" readonly>
                <button type="button" class="share-copy-btn" data-copy>
                    <svg class="icon-copy" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                    <svg class="icon-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" hidden>
                        <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                    <span>${i18n.t('share_copy')}</span>
                </button>
            </div>
        </div>

        <div class="share-actions">
            <button type="button" class="btn-secondary" data-close>${i18n.t('close')}</button>
            <button type="submit" class="btn-primary" data-generate>
                <span class="btn-spinner" aria-hidden="true"></span>
                <span>${i18n.t('share_generate')}</span>
            </button>
        </div>
    </form>`;
getCanvasContainer().appendChild(dialog);

const form = dialog.querySelector('form');
const read = form.elements.read;
const write = form.elements.write;
const advanced = form.elements.advanced;
const expiry = form.elements.expires_in;
const result = dialog.querySelector('.share-result');
const link = dialog.querySelector('#share-link');
const statusEl = dialog.querySelector('.share-status');
const generate = dialog.querySelector('[data-generate]');
const copy = dialog.querySelector('[data-copy]');
const copyIcon = copy.querySelector('.icon-copy');
const checkIcon = copy.querySelector('.icon-check');

let copyTimer = null;

function setStatus(message, type = 'error') {
    if (!message) {
        statusEl.textContent = '';
        statusEl.hidden = true;
        delete statusEl.dataset.type;
        return;
    }
    statusEl.textContent = message;
    statusEl.dataset.type = type;
    statusEl.hidden = false;
}

function resetCopyButton() {
    clearTimeout(copyTimer);
    copy.classList.remove('is-copied');
    copyIcon.hidden = false;
    checkIcon.hidden = true;
}

button.addEventListener('click', () => dialog.showModal());

dialog.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => dialog.close());
});

// 点击弹窗外部遮罩关闭
dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
        dialog.close();
    }
});

form.addEventListener('change', () => {
    result.hidden = true;
    link.value = '';
    setStatus('');
    resetCopyButton();
});

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const sessionID = GetSessionID();
    if (!sessionID) {
        setStatus(i18n.t('share_session_not_ready'), 'error');
        return;
    }

    const permission = (read.checked ? 0b100 : 0) |
        (write.checked ? 0b010 : 0) |
        (advanced.checked ? 0b001 : 0);

    result.hidden = true;
    link.value = '';
    setStatus('');
    resetCopyButton();

    generate.disabled = true;
    generate.classList.add('is-loading');
    read.disabled = write.disabled = advanced.disabled = expiry.disabled = true;

    try {
        const response = await fetch('/screen/generate-share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session_id: sessionID, permission, expires_in: Number(expiry.value) })
        });
        let data;
        try {
            data = await response.json();
        } catch {
            throw new Error(response.ok ? i18n.t('share_invalid_response') : `HTTP ${response.status}`);
        }
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        if (typeof data.token !== 'string' || !data.token) {
            throw new Error(i18n.t('share_invalid_response'));
        }
        link.value = new URL(`/shared/screen/${encodeURIComponent(data.token)}`, window.location.origin).href;
        result.hidden = false;
    } catch (err) {
        setStatus(i18n.t('share_failed', { msg: err.message }), 'error');
    } finally {
        generate.disabled = false;
        generate.classList.remove('is-loading');
        read.disabled = write.disabled = advanced.disabled = expiry.disabled = false;
    }
});

copy.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(link.value);
        setStatus(i18n.t('share_copied'), 'success');
        copy.classList.add('is-copied');
        copyIcon.hidden = true;
        checkIcon.hidden = false;
        clearTimeout(copyTimer);
        copyTimer = setTimeout(resetCopyButton, 2000);
    } catch {
        link.focus();
        link.select();
        setStatus(i18n.t('share_copy_failed'), 'error');
    }
});