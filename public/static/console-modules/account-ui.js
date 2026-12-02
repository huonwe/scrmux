import { api, passkeysAvailable, registerPasskey } from '../passkeys.js';
import { createModalShell, escapeHtml, openConfirmDialog, showToast, t } from './ui-dialogs.js';

export async function openAccountSettings() {
    const text = (key, fallback) => escapeHtml(t(key, fallback));
    const modal = createModalShell({
        id: 'accountSettingsModal',
        title: t('account_settings', 'Account settings'),
        icon: 'account_circle',
        bodyHtml: `
            <p data-account-name class="text-sm text-gray-400"></p>
            <section class="space-y-3">
                <h4 class="font-medium">${text('passkeys', 'Passkeys')}</h4>
                <div data-passkey-list class="space-y-2"></div>
                <div class="flex gap-2">
                    <input data-passkey-name class="md-input min-w-0 flex-1 px-3 py-2 rounded-xl text-sm" maxlength="100"
                        aria-label="${text('passkey_name', 'Passkey name')}" placeholder="${text('passkey_name', 'Passkey name')}">
                    <button data-passkey-add type="button" class="px-4 py-2 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm disabled:opacity-40 disabled:cursor-not-allowed">${text('passkey_add', 'Add passkey')}</button>
                </div>
                <p data-passkey-hint class="hidden text-xs text-gray-400">${text('passkey_unavailable', 'Passkeys require HTTPS, a domain name, and a compatible browser.')}</p>
            </section>
            <section class="space-y-3 border-t border-[#333] pt-4">
                <label class="flex items-center justify-between gap-3">
                    <span class="font-medium">${text('password_login', 'Password login')}</span>
                    <input data-password-enabled type="checkbox" class="md-switch">
                </label>
                <p class="text-xs text-gray-400">${text('password_login_hint', 'Register a passkey before disabling password login.')}</p>
                <form data-password-form class="space-y-3">
                    <input data-current-password type="password" required autocomplete="current-password" class="md-input w-full px-3 py-2 rounded-xl text-sm"
                        aria-label="${text('current_password', 'Current password')}" placeholder="${text('current_password', 'Current password')}">
                    <input data-new-password type="password" required autocomplete="new-password" class="md-input w-full px-3 py-2 rounded-xl text-sm"
                        aria-label="${text('new_password', 'New password')}" placeholder="${text('new_password', 'New password')}">
                    <input data-confirm-password type="password" required autocomplete="new-password" class="md-input w-full px-3 py-2 rounded-xl text-sm"
                        aria-label="${text('confirm_password', 'Confirm password')}" placeholder="${text('confirm_password', 'Confirm password')}">
                    <button type="submit" class="px-4 py-2 rounded-full bg-[#2a2b2c] hover:bg-[#333] text-sm">${text('change_password', 'Change password')}</button>
                </form>
            </section>`,
    });
    const add = modal.query('[data-passkey-add]');
    const nameInput = modal.query('[data-passkey-name]');
    const toggle = modal.query('[data-password-enabled]');
    const list = modal.query('[data-passkey-list]');
    if (!passkeysAvailable()) {
        add.disabled = true;
        nameInput.disabled = true;
        modal.query('[data-passkey-hint]').classList.remove('hidden');
    }

    async function refresh() {
        const account = await api('/api/account');
        modal.query('[data-account-name]').textContent = account.username;
        toggle.checked = account.password_enabled;
        list.replaceChildren();
        if (!account.passkeys.length) {
            const empty = document.createElement('p');
            empty.className = 'text-sm text-gray-400';
            empty.textContent = t('passkey_empty', 'No passkeys registered');
            list.append(empty);
        }
        account.passkeys.forEach(key => {
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-3 bg-[#2a2b2c] rounded-xl px-3 py-2';
            const label = document.createElement('div');
            label.className = 'min-w-0 text-sm break-all';
            label.textContent = `${key.name} (${key.rp_id})`;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'p-2 rounded-full hover:bg-white/10';
            remove.title = t('passkey_delete', 'Delete passkey');
            remove.setAttribute('aria-label', remove.title);
            remove.innerHTML = '<span class="material-symbols-rounded">delete</span>';
            remove.addEventListener('click', async () => {
                if (!await openConfirmDialog({
                    title: t('passkey_delete', 'Delete passkey'),
                    message: t('passkey_delete_confirm', 'Delete passkey "{name}"?', { name: key.name }),
                    danger: true,
                })) return;
                remove.disabled = true;
                try {
                    await api('/api/account/passkey/delete', { id: key.id });
                    await refresh();
                    showToast(t('account_saved', 'Account settings updated'));
                } catch (err) {
                    remove.disabled = false;
                    showToast(err.message, 'error');
                }
            });
            row.append(label, remove);
            list.append(row);
        });
    }

    add.addEventListener('click', async () => {
        add.disabled = true;
        try {
            await registerPasskey(nameInput.value.trim());
            nameInput.value = '';
            await refresh();
            showToast(t('account_saved', 'Account settings updated'));
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            add.disabled = false;
        }
    });
    toggle.addEventListener('change', async () => {
        const enabled = toggle.checked;
        toggle.disabled = true;
        try {
            await api('/api/account/password-enabled', { enabled });
            showToast(t('account_saved', 'Account settings updated'));
        } catch (err) {
            toggle.checked = !enabled;
            showToast(err.message, 'error');
        } finally {
            toggle.disabled = false;
        }
    });
    modal.query('[data-password-form]').addEventListener('submit', async event => {
        event.preventDefault();
        const password = modal.query('[data-new-password]');
        const confirm = modal.query('[data-confirm-password]');
        const current = modal.query('[data-current-password]');
        if (password.value !== confirm.value) {
            showToast(t('password_mismatch', 'Passwords do not match'), 'error');
            return;
        }
        const button = event.currentTarget.querySelector('button');
        button.disabled = true;
        try {
            await api('/api/account/password', { password: password.value, current_password: current.value });
            current.value = '';
            password.value = '';
            confirm.value = '';
            showToast(t('account_saved', 'Account settings updated'));
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            button.disabled = false;
        }
    });
    try {
        await refresh();
    } catch (err) {
        modal.close();
        showToast(err.message, 'error');
    }
}
