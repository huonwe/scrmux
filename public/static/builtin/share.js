// /static/builtin/share.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const SHARE_ICON_PATH =
    'M18 16.08c-.76 0-1.44.3-1.96.77l-7.12-4.14a3.1 3.1 0 0 0 0-1.42l7.05-4.11a3 3 0 1 0-.94-1.73L7.98 9.56a3 3 0 1 0 0 4.88l7.12 4.16a3 3 0 1 0 2.9-2.52z';

export const SHARE_TOOLBAR_BUTTONS = [
    {
        id: 'share-btn',
        title: 'Share',
        titleKey: 'share_title',
        iconPath: SHARE_ICON_PATH,
    },
];

export default definePlugin({
    id: 'scrmux.builtin.share',
    name: 'Session Share',
    version: '1.0.0',
    description: 'Generate temporary view or control share links for the active session.',
    author: 'scrmux',
    iconPath: SHARE_ICON_PATH,
    match: {
        requiredPermissionMask: 0b111,
    },
    permissions: [PERMISSIONS.UI_TOOLBAR],
    toolbarButtons: SHARE_TOOLBAR_BUTTONS,

    setup(ctx) {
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
                        <h2 id="share-dialog-title">${ctx.i18n.t('share_title')}</h2>
                    </div>
                    <button type="button" class="share-icon-close" data-close aria-label="${ctx.i18n.t('close')}">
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
                    <span>${ctx.i18n.t('share_warning')}</span>
                </p>

                <fieldset class="share-permissions">
                    <legend>${ctx.i18n.t('share_permissions')}</legend>
                    <label class="share-option share-option--warn">
                        <input type="checkbox" name="write">
                        <span class="share-checkbox" aria-hidden="true"></span>
                        <span class="share-option-text">${ctx.i18n.t('share_write')}</span>
                    </label>
                </fieldset>

                <div class="share-expiry-row">
                    <label for="share-expires-select">${ctx.i18n.t('share_expiry')}</label>
                    <div class="share-select-wrap">
                        <select id="share-expires-select" name="expires_in">
                            <option value="3600">${ctx.i18n.t('share_one_hour')}</option>
                            <option value="86400">${ctx.i18n.t('share_one_day')}</option>
                            <option value="604800">${ctx.i18n.t('share_one_week')}</option>
                        </select>
                    </div>
                </div>

                <p class="share-status" role="alert" hidden></p>

                <div class="share-result" hidden>
                    <label for="share-link">${ctx.i18n.t('share_link')}</label>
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
                            <span>${ctx.i18n.t('share_copy')}</span>
                        </button>
                    </div>
                </div>

                <div class="share-actions">
                    <button type="button" class="btn-secondary" data-close>${ctx.i18n.t('close')}</button>
                    <button type="submit" class="btn-primary" data-generate>
                        <span class="btn-spinner" aria-hidden="true"></span>
                        <span>${ctx.i18n.t('share_generate')}</span>
                    </button>
                </div>
            </form>`;

        const container = ctx.screen.getContainer() || document.body;
        container.appendChild(dialog);

        const form = dialog.querySelector('form');
        const write = form.elements.write;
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

        // 按 id 认领 manifest.toolbarButtons 中声明的按钮并绑定事件
        ctx.ui.addButton({
            id: 'share-btn',
            onClick() {
                dialog.showModal();
            },
        });

        dialog.querySelectorAll('[data-close]').forEach((el) => {
            el.addEventListener('click', () => dialog.close(), { signal: ctx.signal });
        });

        // 点击弹窗外部遮罩关闭
        dialog.addEventListener(
            'click',
            (event) => {
                if (event.target === dialog) {
                    dialog.close();
                }
            },
            { signal: ctx.signal }
        );

        form.addEventListener(
            'change',
            () => {
                result.hidden = true;
                link.value = '';
                setStatus('');
                resetCopyButton();
            },
            { signal: ctx.signal }
        );

        form.addEventListener(
            'submit',
            async (event) => {
                event.preventDefault();
                const sessionID = ctx.net.getSessionId();
                if (!sessionID) {
                    setStatus(ctx.i18n.t('share_session_not_ready'), 'error');
                    return;
                }

                const permission = 0b100 | (write.checked ? 0b010 : 0);

                result.hidden = true;
                link.value = '';
                setStatus('');
                resetCopyButton();

                generate.disabled = true;
                generate.classList.add('is-loading');
                write.disabled = expiry.disabled = true;

                try {
                    const response = await fetch('/screen/generate-share', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            session_id: sessionID,
                            permission,
                            expires_in: Number(expiry.value),
                        }),
                        signal: ctx.signal,
                    });
                    let data;
                    try {
                        data = await response.json();
                    } catch {
                        throw new Error(
                            response.ok ? ctx.i18n.t('share_invalid_response') : `HTTP ${response.status}`
                        );
                    }
                    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
                    if (typeof data.token !== 'string' || !data.token) {
                        throw new Error(ctx.i18n.t('share_invalid_response'));
                    }
                    link.value = new URL(
                        `/shared/screen#${encodeURIComponent(data.token)}`,
                        window.location.origin
                    ).href;
                    result.hidden = false;
                    copy.click();
                } catch (err) {
                    if (err?.name === 'AbortError' || ctx.signal.aborted) return;
                    setStatus(ctx.i18n.t('share_failed', { msg: err.message }), 'error');
                } finally {
                    if (!ctx.signal.aborted) {
                        generate.disabled = false;
                        generate.classList.remove('is-loading');
                        write.disabled = expiry.disabled = false;
                    }
                }
            },
            { signal: ctx.signal }
        );

        copy.addEventListener(
            'click',
            async () => {
                try {
                    await navigator.clipboard.writeText(link.value);
                    setStatus(ctx.i18n.t('share_copied'), 'success');
                    copy.classList.add('is-copied');
                    copyIcon.hidden = true;
                    checkIcon.hidden = false;
                    clearTimeout(copyTimer);
                    copyTimer = setTimeout(resetCopyButton, 2000);
                } catch {
                    link.focus();
                    link.select();
                    setStatus(ctx.i18n.t('share_copy_failed'), 'error');
                }
            },
            { signal: ctx.signal }
        );

        ctx.onCleanup(() => {
            clearTimeout(copyTimer);
            if (dialog.open) {
                dialog.close();
            }
            dialog.remove();
        });
    },
});