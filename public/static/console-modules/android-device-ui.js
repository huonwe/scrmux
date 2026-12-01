// /static/console-modules/android-device-ui.js
import {
    t,
    escapeHtml,
    parsePort,
    showToast,
    createModalShell,
} from './ui-dialogs.js';

async function postAndroid(path, body, fallback) {
    const response = await fetch(`/api/android/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let data;
    try {
        data = await response.json();
    } catch (err) {
        if (response.ok) throw new Error(t('android_invalid_response', 'Android 接口返回的数据无效'));
        throw new Error(fallback);
    }
    if (!response.ok) throw new Error(data?.error || fallback);
    if (!data || typeof data !== 'object' ||
        (path === 'pair' && data.status !== 'paired') ||
        (path === 'connect' && data.status !== 'connected')) {
        throw new Error(t('android_invalid_response', 'Android 接口返回的数据无效'));
    }
    return data;
}

export function openConnectDeviceModal({ initialIp = '', onConnected } = {}) {
    let busy = false;
    const modal = createModalShell({
        id: 'connectModal',
        title: t('android_connect_paired', '连接已配对设备'),
        icon: 'add_link',
        maxWidthClass: 'max-w-sm',
        bodyHtml: `
            <div class="space-y-4">
                <p class="text-sm text-gray-400">${escapeHtml(t('android_connect_hint', '输入手机无线调试页面显示的 IP 地址和连接端口。连接端口可能与配对端口不同。'))}</p>
                <div>
                    <label for="dynamicConnectIP"
                        class="block text-xs font-medium text-[var(--md-sys-color-primary)] mb-1 ml-1">
                        ${escapeHtml(t('ip_address', 'IP 地址'))}
                    </label>
                    <input type="text" id="dynamicConnectIP"
                        class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500"
                        placeholder="192.168.0.x">
                </div>
                <div>
                    <label for="dynamicConnectPort"
                        class="block text-xs font-medium text-gray-400 mb-1 ml-1">
                        ${escapeHtml(t('port_default', '端口'))}
                    </label>
                    <input type="text" inputmode="numeric" id="dynamicConnectPort"
                        class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500"
                        placeholder="5555" value="">
                </div>
                <p id="dynamicConnectStatus" class="text-sm text-gray-400" aria-live="polite"></p>
            </div>
        `,
        footerHtml: `
            <button type="button" data-dialog-close
                class="px-5 py-2.5 rounded-full text-[var(--md-sys-color-primary)] hover:bg-white/5 font-medium text-sm transition-colors">
                ${escapeHtml(t('cancel', '取消'))}
            </button>
            <button type="button" id="dynamicConnectSubmitBtn"
                class="px-6 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-medium text-sm shadow-sm hover:opacity-90 transition-opacity">
                ${escapeHtml(t('connect', '连接'))}
            </button>
        `,
    });

    const ipInput = modal.query('#dynamicConnectIP');
    const portInput = modal.query('#dynamicConnectPort');
    const submitBtn = modal.query('#dynamicConnectSubmitBtn');
    const statusEl = modal.query('#dynamicConnectStatus');
    if (ipInput) {
        ipInput.value = initialIp;
        ipInput.focus();
    }

    const submit = async () => {
        if (busy) return;
        const device_ip = (ipInput?.value || '').trim();
        const device_port = parsePort((portInput?.value || '').trim() || '5555');
        if (!device_ip) {
            showToast(t('enter_ip', '请输入 IP 地址'), 'error');
            ipInput?.focus();
            return;
        }
        if (device_port === null) {
            showToast(t('android_invalid_port', '请输入 1 到 65535 之间的端口'), 'error');
            portInput?.focus();
            return;
        }

        busy = true;
        if (submitBtn) submitBtn.disabled = true;
        if (statusEl) statusEl.textContent = t('connecting', '正在连接...');
        try {
            await postAndroid('connect', { device_ip, device_port }, t('connection_failed', '连接设备失败'));
        } catch (err) {
            const message = err.message || t('connection_failed', '连接设备失败');
            if (statusEl) statusEl.textContent = message;
            showToast(message, 'error');
            return;
        } finally {
            busy = false;
            if (submitBtn) submitBtn.disabled = false;
        }
        showToast(t('connected_success', '设备连接成功'));
        modal.close();
        if (typeof onConnected === 'function') onConnected();
    };

    submitBtn?.addEventListener('click', submit);
    [ipInput, portInput].forEach((el) => {
        el?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
    });
}

export function openAndroidPairModal({ onPaired } = {}) {
    let devices = [];
    let busy = false;
    let closed = false;
    const modal = createModalShell({
        id: 'pairModal',
        title: t('android_pair', 'Android 配对'),
        icon: 'phonelink',
        maxWidthClass: 'max-w-md',
        onClose: () => { closed = true; },
        headerActionsHtml: `
            <button type="button" id="androidRefreshDiscoverBtn"
                class="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                title="${escapeHtml(t('refresh', '刷新'))}">
                <span class="material-symbols-rounded text-gray-400">refresh</span>
            </button>
        `,
        bodyHtml: `
            <p class="text-sm text-gray-400">${escapeHtml(t('android_discovery_hint', '在手机的无线调试中选择“使用配对码配对设备”，然后选择配对服务并输入手机显示的六位码。已配对设备可选择连接服务。'))}</p>
            <div id="androidDiscoveredList" class="space-y-2.5 max-h-60 overflow-y-auto" aria-live="polite"></div>
            <p id="androidPairStatus" class="text-sm text-gray-400" aria-live="polite"></p>
            <details id="androidManualPairDetails" class="pt-4 border-t border-[#333]">
                <summary class="cursor-pointer text-sm font-medium">${escapeHtml(t('android_manual_pair_hint', '手动输入配对地址'))}</summary>
                <div class="space-y-4 pt-4">
                    <div>
                        <label for="dynamicPairIP" class="block text-xs font-medium text-[var(--md-sys-color-primary)] mb-1 ml-1">
                            ${escapeHtml(t('ip_address', 'IP 地址'))}
                        </label>
                        <input type="text" id="dynamicPairIP"
                            class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500" placeholder="192.168.0.x">
                    </div>
                    <div>
                        <label for="dynamicPairPort" class="block text-xs font-medium text-gray-400 mb-1 ml-1">
                            ${escapeHtml(t('android_pair_port', '配对端口'))}
                        </label>
                        <input type="text" inputmode="numeric" id="dynamicPairPort"
                            class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500" placeholder="38123">
                    </div>
                    <div>
                        <label for="dynamicPairCode" class="block text-xs font-medium text-gray-400 mb-1 ml-1">
                            ${escapeHtml(t('pair_code', '配对码 (6位)'))}
                        </label>
                        <input type="text" inputmode="numeric" maxlength="6" id="dynamicPairCode"
                            class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500" placeholder="123456">
                    </div>
                    <button type="button" id="dynamicPairSubmitBtn"
                        class="px-6 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-medium text-sm shadow-sm hover:opacity-90 transition-opacity">
                        ${escapeHtml(t('pair', '配对'))}
                    </button>
                </div>
            </details>
        `,
    });

    const listEl = modal.query('#androidDiscoveredList');
    const statusEl = modal.query('#androidPairStatus');
    const refreshBtn = modal.query('#androidRefreshDiscoverBtn');
    const manualDetails = modal.query('#androidManualPairDetails');
    const ipInput = modal.query('#dynamicPairIP');
    const portInput = modal.query('#dynamicPairPort');
    const codeInput = modal.query('#dynamicPairCode');
    const submitBtn = modal.query('#dynamicPairSubmitBtn');

    const setBusy = (value) => {
        busy = value;
        [refreshBtn, submitBtn].forEach((button) => {
            if (button) button.disabled = value;
        });
        listEl?.querySelectorAll('button').forEach((button) => { button.disabled = value; });
    };

    const connect = async (device) => {
        if (busy) return;
        setBusy(true);
        if (statusEl) statusEl.textContent = t('connecting', '正在连接...');
        try {
            await postAndroid('connect', {
                device_ip: device.device_ip,
                device_port: device.device_port,
            }, t('connection_failed', '连接设备失败'));
        } catch (err) {
            const message = err.message || t('connection_failed', '连接设备失败');
            if (!closed && statusEl) statusEl.textContent = message;
            showToast(message, 'error');
            return;
        } finally {
            if (!closed) setBusy(false);
        }
        showToast(t('connected_success', '设备连接成功'));
        if (!closed) modal.close();
        if (typeof onPaired === 'function') onPaired();
    };

    const renderList = () => {
        if (!listEl) return;
        if (!devices.length) {
            listEl.innerHTML = `<div class="text-center py-6 text-sm text-gray-400 bg-[#28292a]/50 rounded-2xl border border-dashed border-gray-700">${escapeHtml(t('android_no_services', '未发现 Android 无线调试服务，可刷新或手动输入地址。'))}</div>`;
            return;
        }
        listEl.innerHTML = '';
        devices.forEach((device) => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'android-device-item w-full text-left';
            item.disabled = busy;
            const isPairing = device.service === 'pairing';
            const label = isPairing
                ? t('android_pair_service', '配对服务')
                : t('android_connect_service', '连接服务');
            const address = device.device_ip.includes(':')
                ? `[${device.device_ip}]:${device.device_port}`
                : `${device.device_ip}:${device.device_port}`;
            item.innerHTML = `
                <div class="min-w-0 pr-3">
                    <div class="font-medium text-sm text-[#e3e3e3] truncate">${escapeHtml(device.device_id || device.device_ip)}</div>
                    <div class="text-xs text-gray-400 font-mono">${escapeHtml(address)}</div>
                </div>
                <span class="px-2.5 py-0.5 rounded-full text-xs font-medium shrink-0 ${isPairing ? 'gs-badge-unpaired' : 'gs-badge-paired'}">${escapeHtml(label)}</span>
            `;
            item.addEventListener('click', () => {
                if (busy) return;
                if (!isPairing) {
                    connect(device);
                    return;
                }
                if (manualDetails) manualDetails.open = true;
                if (ipInput) ipInput.value = device.device_ip;
                if (portInput) portInput.value = String(device.device_port);
                if (codeInput) {
                    codeInput.value = '';
                    codeInput.focus();
                }
                if (statusEl) statusEl.textContent = t('android_enter_pair_code', '请输入手机显示的六位配对码。');
            });
            listEl.appendChild(item);
        });
    };

    const discover = async () => {
        if (busy) return;
        setBusy(true);
        if (listEl) listEl.innerHTML = `<div class="flex flex-col items-center justify-center py-8 text-gray-400"><div class="spinner mb-3"></div><p class="text-sm">${escapeHtml(t('android_scanning', '正在发现 Android 无线调试服务...'))}</p></div>`;
        try {
            const data = await postAndroid('discover', null, t('call_api_failed', '发现设备失败'));
            if (!Array.isArray(data.devices) || data.devices.some((device) =>
                !device || typeof device.device_ip !== 'string' || !device.device_ip ||
                !Number.isInteger(device.device_port) || device.device_port < 1 || device.device_port > 65535 ||
                !['pairing', 'connect'].includes(device.service))) {
                throw new Error(t('android_invalid_discovery', '发现服务返回的数据无效'));
            }
            if (closed) return;
            devices = data.devices;
            renderList();
        } catch (err) {
            if (closed) return;
            console.error('Android discover failed:', err);
            if (listEl) listEl.innerHTML = `<div class="text-center py-6 text-sm text-red-300">${escapeHtml(err.message || t('call_api_failed', '发现设备失败'))}</div>`;
        } finally {
            if (!closed) setBusy(false);
        }
    };

    const submit = async () => {
        if (busy) return;
        const device_ip = (ipInput?.value || '').trim();
        const device_port = parsePort((portInput?.value || '').trim());
        const code = (codeInput?.value || '').trim();
        if (!device_ip) {
            showToast(t('enter_ip', '请输入 IP 地址'), 'error');
            ipInput?.focus();
            return;
        }
        if (device_port === null) {
            showToast(t('android_invalid_port', '请输入 1 到 65535 之间的端口'), 'error');
            portInput?.focus();
            return;
        }
        if (!/^\d{6}$/.test(code)) {
            showToast(t('android_invalid_code', '请输入手机显示的六位配对码'), 'error');
            codeInput?.focus();
            return;
        }
        setBusy(true);
        if (statusEl) statusEl.textContent = t('android_pairing', '正在配对...');
        let paired = false;
        try {
            await postAndroid('pair', { device_ip, device_port, code }, t('pair_failed', '无线配对失败'));
            paired = true;
            showToast(t('pair_success', '无线配对成功'));
            if (!closed) {
                if (codeInput) codeInput.value = '';
                if (statusEl) statusEl.textContent = t('android_paired_hint', '配对成功，请选择连接服务，或关闭窗口后点击“连接已配对设备”。配对端口和连接端口可能不同。');
            }
        } catch (err) {
            const message = err.message || t('pair_failed', '无线配对失败');
            if (!closed && statusEl) statusEl.textContent = message;
            showToast(message, 'error');
        } finally {
            if (!closed) setBusy(false);
        }
        if (paired && !closed) discover();
    };

    refreshBtn?.addEventListener('click', discover);
    submitBtn?.addEventListener('click', submit);
    [ipInput, portInput, codeInput].forEach((el) => {
        el?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
    });
    discover();
}
