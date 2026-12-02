// /static/console-modules/android-device-ui.js
import {
    t,
    escapeHtml,
    parsePort,
    showToast,
    createModalShell,
} from './ui-dialogs.js';

async function postAndroid(path, body, fallback, signal) {
    const response = await fetch(`/api/android/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        ...(signal ? { signal } : {}),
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
        (['pair', 'qr/pair'].includes(path) && data.status !== 'paired') ||
        (path === 'connect' && data.status !== 'connected')) {
        throw new Error(t('android_invalid_response', 'Android 接口返回的数据无效'));
    }
    return data;
}

async function discoverAndroidServices(kind, signal) {
    const data = await postAndroid('discover', null, t('call_api_failed', '发现设备失败'), signal);
    if (!Array.isArray(data.devices) || data.devices.some((device) =>
        !device || typeof device.device_ip !== 'string' || !device.device_ip ||
        (device.device_addresses !== undefined && (!Array.isArray(device.device_addresses) ||
            !device.device_addresses.length || device.device_addresses.some((address) => typeof address !== 'string' || !address))) ||
        !Number.isInteger(device.device_port) || device.device_port < 1 || device.device_port > 65535 ||
        (device.device_connected !== undefined && typeof device.device_connected !== 'boolean') ||
        !['pairing', 'connect'].includes(device.device_service))) {
        throw new Error(t('android_invalid_discovery', '发现服务返回的数据无效'));
    }
    return data.devices.filter((device) => device.device_service === kind);
}

function discoveryLoadingHtml() {
    return `<div class="flex flex-col items-center justify-center py-8 text-gray-400"><div class="spinner mb-3"></div><p class="text-sm">${escapeHtml(t('android_scanning', '正在发现 Android 无线调试服务...'))}</p></div>`;
}

function createServiceItem(device, label, badgeClass, onClick) {
    const addresses = device.device_addresses?.length ? device.device_addresses : [device.device_ip];
    const address = addresses.map((ip) => ip.includes(':')
        ? `[${ip}]:${device.device_port}`
        : `${ip}:${device.device_port}`).join(' · ');
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'android-device-item w-full text-left';
    item.innerHTML = `
        <div class="min-w-0 pr-3">
            <div class="font-medium text-sm text-[#e3e3e3] truncate">${escapeHtml(device.device_id || device.device_ip)}</div>
            <div class="text-xs text-gray-400 font-mono">${escapeHtml(address)}</div>
        </div>
        <span class="px-2.5 py-0.5 rounded-full text-xs font-medium shrink-0 ${badgeClass}">${escapeHtml(label)}</span>
    `;
    item.addEventListener('click', onClick);
    return item;
}

export function openConnectDeviceModal({ initialIp = '', onConnected } = {}) {
    let busy = false;
    let discovering = false;
    let closed = false;
    const modal = createModalShell({
        id: 'connectModal',
        title: t('android_connect_paired', '连接已配对设备'),
        icon: 'add_link',
        maxWidthClass: 'max-w-sm',
        onClose: () => { closed = true; },
        headerActionsHtml: `
            <button type="button" id="androidConnectRefreshBtn"
                class="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                title="${escapeHtml(t('refresh', '刷新'))}">
                <span class="material-symbols-rounded text-gray-400">refresh</span>
            </button>
        `,
        bodyHtml: `
            <div class="space-y-4">
                <p class="text-sm text-gray-400">${escapeHtml(t('android_connect_hint', '选择已配对设备的连接服务，或输入手机无线调试页面显示的 IP 地址和连接端口。发现服务不代表已配对。'))}</p>
                <div id="androidConnectDiscoveredList" class="space-y-2.5 max-h-60 overflow-y-auto" aria-live="polite"></div>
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
    const listEl = modal.query('#androidConnectDiscoveredList');
    const refreshBtn = modal.query('#androidConnectRefreshBtn');
    if (ipInput) {
        ipInput.value = initialIp;
        ipInput.focus();
    }

    const setBusy = (value) => {
        busy = value;
        if (submitBtn) submitBtn.disabled = value;
        if (refreshBtn) refreshBtn.disabled = value || discovering;
        listEl?.querySelectorAll('button').forEach((button) => { button.disabled = value || button.dataset.connected === 'true'; });
    };

    const connect = async (device_ip, device_port, device_addresses) => {
        if (busy) return;
        setBusy(true);
        if (statusEl) statusEl.textContent = t('connecting', '正在连接...');
        try {
            await postAndroid('connect', { device_ip, device_port, ...(device_addresses?.length > 1 ? { device_addresses } : {}) }, t('connection_failed', '连接设备失败'));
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
        if (typeof onConnected === 'function') onConnected();
    };

    const discover = async () => {
        if (busy || discovering) return;
        discovering = true;
        if (refreshBtn) refreshBtn.disabled = true;
        if (listEl) listEl.innerHTML = discoveryLoadingHtml();
        try {
            const devices = await discoverAndroidServices('connect');
            if (closed) return;
            if (listEl) {
                listEl.innerHTML = devices.length ? '' : `<p class="text-sm text-gray-400">${escapeHtml(t('android_no_connect_services', '未发现连接服务，可刷新或手动输入连接地址。'))}</p>`;
                devices.sort((a, b) => Number(a.device_connected === true) - Number(b.device_connected === true));
                devices.forEach((device) => {
                    const connected = device.device_connected === true;
                    const item = createServiceItem(device,
                        connected ? t('android_already_connected', '已连接') : t('android_connect_service', '连接服务'),
                        connected ? 'bg-green-900/50 text-green-300' : 'bg-[#333] text-gray-300',
                        () => connect(device.device_ip, device.device_port, device.device_addresses));
                    item.dataset.connected = String(connected);
                    item.disabled = busy || connected;
                    listEl.appendChild(item);
                });
            }
        } catch (err) {
            if (closed) return;
            console.error('Android connect discovery failed:', err);
            if (listEl) listEl.innerHTML = `<p class="text-sm text-red-300">${escapeHtml(err.message || t('call_api_failed', '发现设备失败'))}</p>`;
        } finally {
            discovering = false;
            if (!closed && refreshBtn) refreshBtn.disabled = busy;
        }
    };

    const submit = () => {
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

        connect(device_ip, device_port);
    };

    refreshBtn?.addEventListener('click', discover);
    submitBtn?.addEventListener('click', submit);
    [ipInput, portInput].forEach((el) => {
        el?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
    });
    discover();
}

export function openAndroidPairModal({ onPaired } = {}) {
    let devices = [];
    let selectedDevice = null;
    let busy = false;
    let discovering = false;
    let closed = false;
    let qrController = null;
    let qrTimer = null;
    let qrExpiry = null;
    const stopQR = () => {
        qrController?.abort();
        qrController = null;
        clearTimeout(qrTimer);
        clearTimeout(qrExpiry);
        qrTimer = null;
        qrExpiry = null;
    };
    const modal = createModalShell({
        id: 'pairModal',
        title: t('android_pair', 'Android 配对'),
        icon: 'phonelink',
        maxWidthClass: 'max-w-md',
        onClose: () => { closed = true; stopQR(); },
        headerActionsHtml: `
            <button type="button" id="androidRefreshDiscoverBtn"
                class="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                title="${escapeHtml(t('refresh', '刷新'))}">
                <span class="material-symbols-rounded text-gray-400">refresh</span>
            </button>
        `,
        bodyHtml: `
            <p class="text-sm text-gray-400">${escapeHtml(t('android_discovery_hint', '可在手机无线调试中打开配对码页面，然后选择配对服务并输入六位码；也可使用二维码配对。'))}</p>
            <div id="androidDiscoveredList" class="space-y-2.5 max-h-80 overflow-y-auto" aria-live="polite"></div>
            <details id="androidQrPairDetails" class="pt-4 border-t border-[#333]">
                <summary class="cursor-pointer text-sm font-medium">${escapeHtml(t('android_qr_pair_hint', '使用二维码配对'))}</summary>
                <div id="androidQrPairContent" class="pt-4" aria-live="polite"></div>
            </details>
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
    const qrDetails = modal.query('#androidQrPairDetails');
    const qrContentEl = modal.query('#androidQrPairContent');
    const statusEl = modal.query('#androidPairStatus');
    const refreshBtn = modal.query('#androidRefreshDiscoverBtn');
    const manualDetails = modal.query('#androidManualPairDetails');
    const ipInput = modal.query('#dynamicPairIP');
    const portInput = modal.query('#dynamicPairPort');
    const codeInput = modal.query('#dynamicPairCode');
    const submitBtn = modal.query('#dynamicPairSubmitBtn');

    const startQR = async () => {
        stopQR();
        const controller = new AbortController();
        qrController = controller;
        const active = () => !closed && qrController === controller && !controller.signal.aborted;
        const fail = (message) => {
            if (!active()) return;
            stopQR();
            if (qrContentEl) qrContentEl.innerHTML = `<p class="text-sm text-red-300">${escapeHtml(message)} ${escapeHtml(t('android_qr_retry', '请刷新重试。'))}</p>`;
            if (statusEl) statusEl.textContent = '';
        };
        try {
            const qr = await postAndroid('qr', null, t('android_qr_failed', '生成配对二维码失败，请刷新重试。'), controller.signal);
            if (!active()) return;
            if (!/^studio-[0-9a-f]{16}$/.test(qr.service) ||
                !/^[0-9a-f]{32}$/.test(qr.password) ||
                typeof qr.image !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(qr.image)) {
                throw new Error(t('android_invalid_response', 'Android 接口返回的数据无效'));
            }
            if (qrContentEl) qrContentEl.innerHTML = `
                <div class="flex flex-col items-center gap-3 py-3 text-center">
                    <p class="text-sm text-gray-400">${escapeHtml(t('android_qr_hint', '请在手机无线调试中选择“使用二维码配对设备”，扫描下方二维码。'))}</p>
                    <img src="${qr.image}" width="256" height="256" alt="${escapeHtml(t('android_qr_alt', 'Android 配对二维码'))}" class="rounded-lg max-w-full">
                    <p class="text-sm text-gray-400">${escapeHtml(t('android_qr_waiting', '等待手机扫码配对...'))}</p>
                </div>`;
            qrExpiry = setTimeout(() => fail(t('android_qr_expired', '二维码已过期。')), 120000);
            const poll = async () => {
                let pairing = false;
                let paired = false;
                try {
                    const found = await discoverAndroidServices('pairing', controller.signal);
                    if (!active()) return;
                    const device = found.find((item) => item.device_id === qr.service);
                    if (!device) {
                        qrTimer = setTimeout(poll, 750);
                        return;
                    }
                    clearTimeout(qrExpiry);
                    qrExpiry = null;
                    pairing = true;
                    setBusy(true);
                    if (statusEl) statusEl.textContent = t('android_pairing', '正在配对...');
                    await postAndroid('qr/pair', {
                        device_ip: device.device_ip, device_port: device.device_port, password: qr.password,
                        ...(device.device_addresses?.length > 1 ? { device_addresses: device.device_addresses } : {}),
                    }, t('pair_failed', '无线配对失败'), controller.signal);
                    if (!active()) return;
                    stopQR();
                    if (qrContentEl) qrContentEl.innerHTML = '';
                    if (statusEl) statusEl.textContent = t('android_paired_hint', '配对成功，请关闭窗口并点击“连接已配对设备”。配对端口和连接端口可能不同。');
                    showToast(t('pair_success', '无线配对成功'));
                    paired = true;
                } catch (err) {
                    fail(err.message || t('pair_failed', '无线配对失败'));
                } finally {
                    if (pairing && !closed) setBusy(false);
                }
                if (paired && typeof onPaired === 'function') onPaired();
            };
            poll();
        } catch (err) {
            fail(err.message || t('android_qr_failed', '生成配对二维码失败，请刷新重试。'));
        }
    };

    const setBusy = (value) => {
        busy = value;
        [refreshBtn, submitBtn].forEach((button) => {
            if (button) button.disabled = value;
        });
        listEl?.querySelectorAll('button').forEach((button) => { button.disabled = value; });
    };

    const renderList = () => {
        if (!listEl) return;
        if (!devices.length) {
            listEl.innerHTML = `<div class="text-center py-6 text-sm text-gray-400 bg-[#28292a]/50 rounded-2xl border border-dashed border-gray-700">${escapeHtml(t('android_no_pair_services', '未发现配对服务。请在手机打开配对码页面并刷新，或使用其他配对方式。'))}</div>`;
            return;
        }
        listEl.innerHTML = '';
        devices.forEach((device) => {
            const item = createServiceItem(device, t('android_pair_service', '配对服务'), 'gs-badge-unpaired', () => {
                if (busy) return;
                selectedDevice = device;
                if (manualDetails) manualDetails.open = true;
                if (ipInput) ipInput.value = device.device_ip;
                if (portInput) portInput.value = String(device.device_port);
                if (codeInput) {
                    codeInput.value = '';
                    codeInput.focus();
                }
                if (statusEl) statusEl.textContent = t('android_enter_pair_code', '请输入手机显示的六位配对码。');
            });
            item.disabled = busy;
            listEl.appendChild(item);
        });
    };

    const discover = async () => {
        if (busy) return;
        stopQR();
        selectedDevice = null;
        if (qrContentEl) qrContentEl.innerHTML = '';
        discovering = true;
        setBusy(true);
        if (statusEl) statusEl.textContent = '';
        if (listEl) listEl.innerHTML = discoveryLoadingHtml();
        try {
            const found = await discoverAndroidServices('pairing');
            if (closed) return;
            devices = found;
            renderList();
        } catch (err) {
            if (closed) return;
            console.error('Android discover failed:', err);
            if (listEl) listEl.innerHTML = `<div class="text-center py-6 text-sm text-red-300">${escapeHtml(err.message || t('call_api_failed', '发现设备失败'))}</div>`;
        } finally {
            discovering = false;
            if (!closed) setBusy(false);
        }
        if (!closed && qrDetails?.open && !qrController) startQR();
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
        if (qrController && qrContentEl) qrContentEl.innerHTML = '';
        stopQR();
        setBusy(true);
        if (statusEl) statusEl.textContent = t('android_pairing', '正在配对...');
        try {
            const addresses = selectedDevice?.device_ip === device_ip && selectedDevice?.device_port === device_port
                ? selectedDevice.device_addresses : null;
            await postAndroid('pair', { device_ip, device_port, code, ...(addresses?.length > 1 ? { device_addresses: addresses } : {}) }, t('pair_failed', '无线配对失败'));
            showToast(t('pair_success', '无线配对成功'));
            if (!closed) {
                if (codeInput) codeInput.value = '';
                if (statusEl) statusEl.textContent = t('android_paired_hint', '配对成功，请关闭窗口并点击“连接已配对设备”。配对端口和连接端口可能不同。');
            }
        } catch (err) {
            const message = err.message || t('pair_failed', '无线配对失败');
            if (!closed && statusEl) statusEl.textContent = message;
            showToast(message, 'error');
            return;
        } finally {
            if (!closed) setBusy(false);
        }
        if (typeof onPaired === 'function') onPaired();
    };

    refreshBtn?.addEventListener('click', discover);
    qrDetails?.addEventListener('toggle', () => {
        if (qrDetails.open) {
            if (!discovering) startQR();
            return;
        }
        stopQR();
        if (qrContentEl) qrContentEl.innerHTML = '';
    });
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
