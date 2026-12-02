// /static/console-modules/gamestream-pair-ui.js
import {
    t,
    escapeHtml,
    parsePort,
    showToast,
    createModalShell,
} from './ui-dialogs.js';

let activePairing = null;

function formatAddress(device) {
    const addresses = device.device_addresses?.length ? device.device_addresses : [device.device_ip];
    return addresses.map((ip) => `${ip.includes(':') ? `[${ip}]` : ip}:${device.device_port || 47989}`).join(' · ');
}

/**
 * Dynamically mount, discover LAN GameStream/Sunshine hosts, pair via PIN challenge,
 * and remove the dialog DOM once finished or closed.
 */
export function openGameStreamPairModal({ onPaired } = {}) {
    let discoveredDevices = activePairing ? [activePairing.device] : [];
    let selectedDevice = null;
    let closed = false;
    let discovering = false;

    const modal = createModalShell({
        id: 'gamestreamPairModal',
        title: t('gamestream_pair_title', 'GameStream 设备配对'),
        icon: 'sports_esports',
        maxWidthClass: 'max-w-md',
        onClose: () => { closed = true; },
        headerActionsHtml: `
            <button type="button" id="gsRefreshDiscoverBtn"
                class="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                title="${escapeHtml(t('refresh', '刷新'))}">
                <span class="material-symbols-rounded text-gray-400">refresh</span>
            </button>
        `,
        bodyHtml: `
            <div id="gsDiscoveredList" class="space-y-2.5 max-h-60 overflow-y-auto"></div>

            <div id="gsPairChallengeForm" class="hidden space-y-4 pt-4 border-t border-[#333]" aria-live="polite">
                <div class="flex items-center justify-between text-xs text-gray-400 px-1">
                    <span id="gsSelectedDeviceLabel" class="font-medium text-[#e3e3e3]"></span>
                    <span id="gsSelectedDeviceAddr" class="font-mono"></span>
                </div>
                <div>
                    <div class="block text-xs font-medium text-[var(--md-sys-color-primary)] mb-1 ml-1">
                        ${escapeHtml(t('gamestream_pin', '配对 PIN 码 (4位)'))}
                    </div>
                    <div id="gsPairPin" class="font-mono text-3xl tracking-widest text-white px-1"></div>
                </div>
                <p id="gsPairStatus" class="text-sm text-gray-400"></p>
            </div>

            <details id="gsManualPairDetails" class="pt-4 border-t border-[#333]">
                <summary class="cursor-pointer text-sm font-medium">${escapeHtml(t('gamestream_manual_pair_hint', '手动输入 GameStream 主机地址'))}</summary>
                <div class="space-y-4 pt-4">
                    <div>
                        <label for="gsManualIP" class="block text-xs font-medium text-[var(--md-sys-color-primary)] mb-1 ml-1">
                            ${escapeHtml(t('ip_address', 'IP 地址'))}
                        </label>
                        <input type="text" id="gsManualIP"
                            class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500" placeholder="192.168.0.x">
                    </div>
                    <div>
                        <label for="gsManualPort" class="block text-xs font-medium text-gray-400 mb-1 ml-1">
                            ${escapeHtml(t('gamestream_port_default', '端口 (默认 47989)'))}
                        </label>
                        <input type="text" inputmode="numeric" id="gsManualPort"
                            class="md-input w-full px-4 py-3 rounded-xl text-white placeholder-gray-500" placeholder="47989">
                    </div>
                    <button type="button" id="gsManualPairBtn"
                        class="px-6 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-medium text-sm shadow-sm hover:opacity-90 transition-opacity">
                        ${escapeHtml(t('pair', '配对'))}
                    </button>
                </div>
            </details>
        `,
    });

    const listEl = modal.query('#gsDiscoveredList');
    const formEl = modal.query('#gsPairChallengeForm');
    const selectedLabelEl = modal.query('#gsSelectedDeviceLabel');
    const selectedAddrEl = modal.query('#gsSelectedDeviceAddr');
    const pinEl = modal.query('#gsPairPin');
    const statusEl = modal.query('#gsPairStatus');
    const refreshBtn = modal.query('#gsRefreshDiscoverBtn');
    const manualIP = modal.query('#gsManualIP');
    const manualPort = modal.query('#gsManualPort');
    const manualBtn = modal.query('#gsManualPairBtn');

    const setManualDisabled = (disabled) => {
        [manualIP, manualPort, manualBtn].forEach((el) => {
            if (el) el.disabled = disabled;
        });
    };

    const renderList = () => {
        if (!listEl) return;

        if (!discoveredDevices.length) {
            listEl.innerHTML = `
                <div class="text-center py-8 text-sm text-gray-400 bg-[#28292a]/50 rounded-2xl border border-dashed border-gray-700">
                    ${escapeHtml(t('gamestream_no_devices', '未发现网络中的 GameStream / Sunshine 服务端'))}
                </div>
            `;
            return;
        }

        listEl.innerHTML = '';
        discoveredDevices.forEach((dev, index) => {
            const isSelected = selectedDevice && selectedDevice.device_ip === dev.device_ip;
            const badgeClass = dev.device_has_pairing_credentials ? 'gs-badge-paired' : 'gs-badge-unpaired';
            const badgeText = dev.device_has_pairing_credentials
                ? t('device_pairing_credentials', '本地配对凭据')
                : t('device_pairing_no_credentials', '未发现本地配对凭据');

            const item = document.createElement('button');
            item.type = 'button';
            item.disabled = !!activePairing;
            item.className = `gs-device-item w-full text-left ${isSelected ? 'selected' : ''}`;
            item.innerHTML = `
                <div class="min-w-0 pr-3">
                    <div class="font-medium text-sm text-[#e3e3e3] truncate">${escapeHtml(dev.device_id || dev.device_ip)}</div>
                    <div class="text-xs text-gray-400 font-mono">${escapeHtml(formatAddress(dev))}</div>
                </div>
                <span class="px-2.5 py-0.5 rounded-full text-xs font-medium shrink-0 ${badgeClass}">${escapeHtml(badgeText)}</span>
            `;
            item.addEventListener('click', () => startPairing(discoveredDevices[index]));
            listEl.appendChild(item);
        });
    };

    const showPairing = ({ device: dev, pin, manual }) => {
        selectedDevice = dev;
        renderList();
        if (manual) {
            if (manualIP) manualIP.value = dev.device_ip;
            if (manualPort) manualPort.value = String(dev.device_port);
        }
        setManualDisabled(true);
        if (selectedLabelEl) selectedLabelEl.textContent = dev.device_id || dev.device_ip;
        if (selectedAddrEl) selectedAddrEl.textContent = formatAddress({ ...dev, device_addresses: undefined });
        if (pinEl) pinEl.textContent = pin;
        if (statusEl) statusEl.textContent = t('gamestream_pair_waiting', '请前往 GameStream 服务端输入此 PIN 码完成配对，正在等待配对结果...');
        formEl?.classList.remove('hidden');
        formEl?.scrollIntoView({ block: 'nearest' });
        if (refreshBtn) refreshBtn.disabled = true;
    };

    const watchPairing = (pairing) => {
        showPairing(pairing);
        pairing.promise.then((error) => {
            if (closed) return;
            if (refreshBtn) refreshBtn.disabled = discovering;
            setManualDisabled(false);
            if (!error) {
                modal.close();
                return;
            }
            if (statusEl) statusEl.textContent = `${t('pair_failed', 'GameStream 配对失败')}: ${error}`;
            renderList();
            if (!discoveredDevices.length && !pairing.manual) discover();
        });
    };

    const discover = async () => {
        if (activePairing || discovering) return;
        discovering = true;
        if (refreshBtn) refreshBtn.disabled = true;
        selectedDevice = null;
        formEl?.classList.add('hidden');

        if (listEl) {
            listEl.innerHTML = `
                <div class="flex flex-col items-center justify-center py-8 text-gray-400">
                    <div class="spinner mb-3"></div>
                    <p class="text-sm">${escapeHtml(t('gamestream_scanning', '正在发现局域网 GameStream 设备...'))}</p>
                </div>
            `;
        }

        try {
            const resp = await fetch('/api/gamestream/discover');
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) {
                throw new Error(data.error || t('call_api_failed', '发现设备失败'));
            }
            discoveredDevices = Array.isArray(data.devices) ? data.devices : [];
            renderList();
        } catch (err) {
            console.error('GameStream discover failed:', err);
            if (listEl) {
                listEl.innerHTML = `
                    <div class="text-center py-6 text-sm text-red-300">
                        ${escapeHtml(err.message || t('call_api_failed', '发现设备失败'))}
                    </div>
                `;
            }
        } finally {
            discovering = false;
            if (refreshBtn && !activePairing) refreshBtn.disabled = false;
        }
    };

    const startPairing = (device, manual = false) => {
        if (!device || activePairing) return;

        let pin;
        try {
            const random = new Uint32Array(1);
            crypto.getRandomValues(random);
            pin = String(random[0] % 10000).padStart(4, '0');
        } catch (err) {
            showToast(err.message || t('pair_failed', 'GameStream 配对失败'), 'error');
            return;
        }

        const pairing = { device, pin, manual };
        activePairing = pairing;
        pairing.promise = (async () => {
            try {
                const resp = await fetch('/api/gamestream/pair', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        device_id: device.device_id,
                        device_ip: device.device_ip,
                        device_port: device.device_port || 47989,
                        pin,
                    }),
                });
                const data = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    throw new Error(data.error || t('pair_failed', 'GameStream 配对失败'));
                }
            } catch (err) {
                const message = err.message || t('pair_failed', 'GameStream 配对失败');
                activePairing = null;
                showToast(message, 'error');
                return message;
            }
            activePairing = null;
            showToast(t('pair_success', 'GameStream 配对成功'));
            if (typeof onPaired === 'function') {
                onPaired();
            }
            return null;
        })();
        watchPairing(pairing);
    };

    const submitManual = () => {
        if (activePairing) return;
        const ip = (manualIP?.value || '').trim();
        const port = parsePort((manualPort?.value || '').trim() || '47989');
        if (!ip) {
            showToast(t('enter_ip', '请输入 IP 地址'), 'error');
            manualIP?.focus();
            return;
        }
        if (port === null) {
            showToast(t('android_invalid_port', '请输入 1 到 65535 之间的端口'), 'error');
            manualPort?.focus();
            return;
        }
        startPairing({ device_ip: ip, device_port: port }, true);
    };

    refreshBtn?.addEventListener('click', discover);
    manualBtn?.addEventListener('click', submitManual);
    [manualIP, manualPort].forEach((el) => {
        el?.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                submitManual();
            }
        });
    });
    if (activePairing) {
        watchPairing(activePairing);
    } else {
        discover();
    }
}