// /static/console-modules/vnc-device-ui.js
import {
    t,
    escapeHtml,
    parsePort,
    showToast,
    createModalShell,
} from './ui-dialogs.js';

async function postCreateVncDevice({ displayName, ip, port, password }) {
    const response = await fetch('/api/vnc/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName, ip, port, password }),
    });

    let data;
    try {
        data = await response.json();
    } catch {
        if (response.ok) {
            throw new Error(t('vnc_invalid_response', 'VNC 接口返回的数据无效'));
        }
        throw new Error(t('vnc_create_failed', '创建 VNC 设备失败'));
    }

    if (!response.ok) {
        throw new Error(data?.error || t('vnc_create_failed', '创建 VNC 设备失败'));
    }

    if (!data || typeof data !== 'object' || typeof data.deviceUUID !== 'string' || !data.deviceUUID.trim()) {
        throw new Error(t('vnc_invalid_response', 'VNC 接口返回的数据无效'));
    }

    return data;
}

export function openCreateVncDeviceModal({ onCreated } = {}) {
    let busy = false;
    let closed = false;

    const modal = createModalShell({
        id: 'createVncModal',
        title: t('create_vnc_device', '创建 VNC 设备'),
        icon: 'desktop_windows',
        maxWidthClass: 'max-w-sm',
        onClose: () => { closed = true; },
        bodyHtml: `
            <div class="space-y-4">
                <div>
                    <label for="dynamicVncDisplayName"
                        class="block text-xs font-medium text-gray-400 mb-1 ml-1">
                        ${escapeHtml(t('display_name', '显示名称'))}
                    </label>
                    <input type="text" id="dynamicVncDisplayName"
                        class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500"
                        placeholder="VNC Desktop">
                </div>
                <div>
                    <label for="dynamicVncIP"
                        class="block text-xs font-medium text-[var(--md-sys-color-primary)] mb-1 ml-1">
                        ${escapeHtml(t('ip_address', 'IP 地址'))}
                    </label>
                    <input type="text" id="dynamicVncIP"
                        class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500"
                        placeholder="192.168.0.x">
                </div>
                <div>
                    <label for="dynamicVncPort"
                        class="block text-xs font-medium text-gray-400 mb-1 ml-1">
                        ${escapeHtml(t('port_default', '端口'))}
                    </label>
                    <input type="text" inputmode="numeric" id="dynamicVncPort"
                        class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500"
                        placeholder="5900" value="">
                </div>
                <div>
                    <label for="dynamicVncPassword"
                        class="block text-xs font-medium text-gray-400 mb-1 ml-1">
                        ${escapeHtml(t('password', '密码'))}
                    </label>
                    <input type="password" id="dynamicVncPassword" autocomplete="new-password"
                        class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500"
                        placeholder="••••••">
                </div>
                <p id="dynamicVncStatus" class="text-sm text-gray-400" aria-live="polite"></p>
            </div>
        `,
        footerHtml: `
            <button type="button" data-dialog-close
                class="px-5 py-2.5 rounded-full text-[var(--md-sys-color-primary)] hover:bg-white/5 font-medium text-sm transition-colors">
                ${escapeHtml(t('cancel', '取消'))}
            </button>
            <button type="button" id="dynamicVncSubmitBtn"
                class="px-6 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-medium text-sm shadow-sm hover:opacity-90 transition-opacity">
                ${escapeHtml(t('create', '创建'))}
            </button>
        `,
    });

    const nameInput = modal.query('#dynamicVncDisplayName');
    const ipInput = modal.query('#dynamicVncIP');
    const portInput = modal.query('#dynamicVncPort');
    const passwordInput = modal.query('#dynamicVncPassword');
    const statusEl = modal.query('#dynamicVncStatus');
    const submitBtn = modal.query('#dynamicVncSubmitBtn');

    ipInput?.focus();

    const setBusy = (value) => {
        busy = value;
        if (submitBtn) submitBtn.disabled = value;
    };

    const submit = async () => {
        if (busy) return;

        const displayName = (nameInput?.value || '').trim();
        const ip = (ipInput?.value || '').trim();
        const port = parsePort((portInput?.value || '').trim() || '5900');
        const password = passwordInput?.value || '';

        if (!ip) {
            showToast(t('enter_ip', '请输入 IP 地址'), 'error');
            ipInput?.focus();
            return;
        }
        if (port === null) {
            showToast(t('android_invalid_port', '请输入 1 到 65535 之间的端口'), 'error');
            portInput?.focus();
            return;
        }

        setBusy(true);
        if (statusEl) statusEl.textContent = t('creating', '正在创建...');

        try {
            const { deviceUUID } = await postCreateVncDevice({ displayName, ip, port, password });
            showToast(t('vnc_created_success', 'VNC 设备创建成功'));
            if (!closed) modal.close();
            if (typeof onCreated === 'function') {
                onCreated(deviceUUID);
            }
        } catch (err) {
            const message = err.message || t('vnc_create_failed', '创建 VNC 设备失败');
            if (!closed && statusEl) statusEl.textContent = message;
            showToast(message, 'error');
        } finally {
            if (!closed) setBusy(false);
        }
    };

    submitBtn?.addEventListener('click', submit);
    [nameInput, ipInput, portInput, passwordInput].forEach((el) => {
        el?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
    });
}