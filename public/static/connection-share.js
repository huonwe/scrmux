import { GetSessionID } from './connection.js';
import { addControlButton, getCanvasContainer } from './screen.js';
import i18n from './i18n.js';

const button = addControlButton('share-btn', i18n.t('share_title'),
    'M18 16.08c-.76 0-1.44.3-1.96.77l-7.12-4.14a3.1 3.1 0 0 0 0-1.42l7.05-4.11a3 3 0 1 0-.94-1.73L7.98 9.56a3 3 0 1 0 0 4.88l7.12 4.16a3 3 0 1 0 2.9-2.52z');

const dialog = document.createElement('dialog');
dialog.className = 'share-dialog';
dialog.setAttribute('aria-labelledby', 'share-dialog-title');
dialog.innerHTML = `
    <form>
        <h2 id="share-dialog-title">${i18n.t('share_title')}</h2>
        <p>${i18n.t('share_warning')}</p>
        <fieldset>
            <legend>${i18n.t('share_permissions')}</legend>
            <label><input type="checkbox" name="read" checked> ${i18n.t('share_read')}</label>
            <label><input type="checkbox" name="write"> ${i18n.t('share_write')}</label>
            <label><input type="checkbox" name="advanced"> ${i18n.t('share_advanced')}</label>
        </fieldset>
        <label class="share-expiry">${i18n.t('share_expiry')}
            <select name="expires_in">
                <option value="3600">${i18n.t('share_one_hour')}</option>
                <option value="86400">${i18n.t('share_one_day')}</option>
                <option value="604800">${i18n.t('share_one_week')}</option>
            </select>
        </label>
        <p class="share-error" role="alert"></p>
        <div class="share-result" hidden>
            <label for="share-link">${i18n.t('share_link')}</label>
            <input id="share-link" type="text" readonly>
            <button type="button" data-copy>${i18n.t('share_copy')}</button>
        </div>
        <div class="share-actions">
            <button type="button" data-close>${i18n.t('close')}</button>
            <button type="submit" data-generate>${i18n.t('share_generate')}</button>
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
const error = dialog.querySelector('.share-error');
const generate = dialog.querySelector('[data-generate]');
const copy = dialog.querySelector('[data-copy]');

button.addEventListener('click', () => dialog.showModal());
dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
form.addEventListener('change', () => {
    result.hidden = true;
    link.value = '';
    error.textContent = '';
});

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const sessionID = GetSessionID();
    if (!sessionID) {
        error.textContent = i18n.t('share_session_not_ready');
        return;
    }

    const permission = (read.checked ? 0b100 : 0) |
        (write.checked ? 0b010 : 0) |
        (advanced.checked ? 0b001 : 0);
    result.hidden = true;
    link.value = '';
    error.textContent = '';
    generate.disabled = true;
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
        error.textContent = i18n.t('share_failed', { msg: err.message });
    } finally {
        generate.disabled = false;
        read.disabled = write.disabled = advanced.disabled = expiry.disabled = false;
    }
});

copy.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(link.value);
        error.textContent = i18n.t('share_copied');
    } catch {
        link.focus();
        link.select();
        error.textContent = i18n.t('share_copy_failed');
    }
});
