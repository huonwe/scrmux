// /static/sdk/plugin-store.js
import { addControlButton } from '../screen.js';
import { pluginManager } from './plugin-manager.js';
import { i18n } from '../i18n.js';

const STORAGE_REGISTRY_URL_KEY = 'scrmux:plugin-store:registry-url';
const DEFAULT_REGISTRY_URL = 'https://huonwe.github.io/scrmux-plugins/registry.json';
const STORE_CSS_URL = '/static/sdk/store.css';

const SUPPORTED_PLATFORMS = Object.freeze(['android', 'linux', 'windows', 'macos']);

const PERMISSION_LEVELS = Object.freeze({
    'input:mouse': 'warn',
    'input:keyboard': 'warn',
    'input:touch': 'warn',
    'input:gamepad': 'warn',
    'clipboard:read': 'high',
    'clipboard:write': 'warn',
    'net:custom': 'warn',
    'net:raw': 'high',
    'screen:read': 'warn',
    'ui:toolbar': 'safe',
    'ui:overlay': 'safe',
    'storage': 'safe',
});

function t(key, params) {
    return i18n?.t ? i18n.t(key, params) : key;
}

function tWithFallback(key, fallback, params) {
    const translated = t(key, params);
    return translated === key ? fallback : translated;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const DEFAULT_PLUGIN_ICON_PATH =
    'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z';

function isSafeIconUrl(url) {
    if (typeof url !== 'string') return false;
    const trimmed = url.trim();
    // 仅允许 http(s)、相对路径以及图片类 Data URI，拦截 javascript: 等危险协议
    return /^(https?:\/\/|\/|\.\.?\/|data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,])/i.test(trimmed);
}

function renderPluginIcon(manifestOrPath) {
    const iconUrl =
        manifestOrPath && typeof manifestOrPath === 'object' ? manifestOrPath.icon : null;
    const pathData =
        manifestOrPath && typeof manifestOrPath === 'object'
            ? manifestOrPath.iconPath
            : manifestOrPath;

    console.log('Rendering plugin icon for:', manifestOrPath);
    // 1. 优先渲染完整彩色图标（使用 <img> 隔离作用域，避免多个 SVG 内的渐变 id="bg" 互相冲突）
    if (iconUrl && isSafeIconUrl(iconUrl)) {
        return `<img src="${escapeHtml(iconUrl.trim())}" alt="" loading="lazy" style="width:100%;height:100%;display:block;object-fit:cover;border-radius:inherit;" />`;
    }

    // 2. 回退到单色 SVG Path（无配置时使用默认拼图图标）
    const d = typeof pathData === 'string' && pathData.trim() ? pathData.trim() : DEFAULT_PLUGIN_ICON_PATH;
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="${escapeHtml(d)}"/></svg>`;
}
function formatPlatformLabel(platform) {
    return tWithFallback(`store_platform_${platform}`, platform);
}

function formatAbilityLabel(ability) {
    return tWithFallback(`store_ability_${ability}`, ability);
}

function formatProtocolLabel(protocol) {
    return tWithFallback(`store_protocol_${protocol}`, protocol);
}

function getPermissionInfo(perm) {
    const normalized = perm.replace(/[^a-zA-Z0-9]/g, '_');
    const level = PERMISSION_LEVELS[perm] || 'warn';
    return {
        label: tWithFallback(`store_perm_${normalized}_label`, perm),
        desc: tWithFallback(`store_perm_${normalized}_desc`, t('store_perm_custom_desc')),
        level,
    };
}

function getManagedPlugins() {
    if (typeof pluginManager.listPlugins === 'function') {
        return pluginManager.listPlugins();
    }
    if (typeof pluginManager.getAllPlugins === 'function') {
        return pluginManager.getAllPlugins();
    }
    if (pluginManager.plugins instanceof Map) {
        return Array.from(pluginManager.plugins.values());
    }
    return [];
}

class PluginStoreUI {
    constructor(options = {}) {
        this.registryUrl =
            options.registryUrl ||
            localStorage.getItem(STORAGE_REGISTRY_URL_KEY) ||
            DEFAULT_REGISTRY_URL;

        this.activeTab = 'discover';
        this.searchQuery = '';
        this.selectedPlatform = 'all';
        this.selectedCategory = 'all';
        this.remotePlugins = [];
        this.loading = false;
        this.fetchError = '';
        this.pendingDetailItem = null;
        this.backdrop = null;
    }

    init() {
        if (!document.getElementById('scrmux-store-styles')) {
            const link = document.createElement('link');
            link.id = 'scrmux-store-styles';
            link.rel = 'stylesheet';
            link.href = STORE_CSS_URL;
            document.head.appendChild(link);
        }

        if (!document.getElementById('pluginStoreToggleBtn')) {
            addControlButton(
                'pluginStoreToggleBtn',
                t('store_title'),
                'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z'
            ).addEventListener('click', () => this.toggle());
        }

        if (typeof pluginManager.subscribe === 'function') {
            pluginManager.subscribe(() => {
                if (this.backdrop && !this.backdrop.hidden) {
                    this.renderBody();
                }
            });
        }
    }

    buildDOM() {
        if (this.backdrop) return;

        const backdrop = document.createElement('div');
        backdrop.id = 'scrmux-store-backdrop';
        backdrop.hidden = true;
        backdrop.innerHTML = `
            <div class="scrmux-store-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(t('store_title'))}">
                <div class="scrmux-store-header">
                    <div class="scrmux-store-title">
                        <span>${escapeHtml(t('store_title'))}</span>
                        <div class="scrmux-store-tabs">
                            <button type="button" class="scrmux-store-tab active" data-tab="discover">${escapeHtml(t('store_tab_discover'))}</button>
                            <button type="button" class="scrmux-store-tab" data-tab="installed">${escapeHtml(t('store_tab_installed'))}</button>
                            <button type="button" class="scrmux-store-tab" data-tab="dev">${escapeHtml(t('store_tab_dev'))}</button>
                        </div>
                    </div>
                    <button type="button" class="scrmux-store-close" data-close title="${escapeHtml(t('store_close'))}">×</button>
                </div>
                <div class="scrmux-store-body" data-body></div>
                <div class="scrmux-perm-sheet" data-perm-sheet hidden></div>
            </div>
        `;

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) this.close();
        });

        backdrop.querySelector('[data-close]').addEventListener('click', () => this.close());

        backdrop.querySelectorAll('[data-tab]').forEach((tabBtn) => {
            tabBtn.addEventListener('click', () => {
                this.activeTab = tabBtn.dataset.tab;
                backdrop.querySelectorAll('[data-tab]').forEach((b) =>
                    b.classList.toggle('active', b === tabBtn)
                );
                this.closeDetailSheet();
                this.renderBody();
            });
        });

        document.addEventListener(
            'keydown',
            (e) => {
                if (!this.backdrop || this.backdrop.hidden) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (this.pendingDetailItem) {
                        this.closeDetailSheet();
                    } else {
                        this.close();
                    }
                }
            },
            true
        );

        document.body.appendChild(backdrop);
        this.backdrop = backdrop;
    }

    open() {
        this.buildDOM();
        this.backdrop.hidden = false;
        document.getElementById('pluginStoreToggleBtn')?.classList.add('active');
        this.renderBody();
        if (this.remotePlugins.length === 0 && !this.loading) {
            this.fetchRegistry();
        }
    }

    close() {
        if (!this.backdrop) return;
        this.closeDetailSheet();
        this.backdrop.hidden = true;
        document.getElementById('pluginStoreToggleBtn')?.classList.remove('active');
    }

    toggle() {
        if (!this.backdrop || this.backdrop.hidden) {
            this.open();
        } else {
            this.close();
        }
    }

    async fetchRegistry(forceBust = false) {
        this.loading = true;
        this.fetchError = '';
        if (this.activeTab === 'discover') this.renderBody();

        try {
            const url = new URL(this.registryUrl, window.location.href);
            if (forceBust) url.searchParams.set('_t', String(Date.now()));

            const res = await fetch(url.toString(), { cache: 'no-cache' });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status} ${res.statusText}`);
            }
            const data = await res.json();
            if (!data || !Array.isArray(data.plugins)) {
                throw new Error(t('store_invalid_registry'));
            }
            this.remotePlugins = data.plugins;
        } catch (err) {
            this.fetchError = err?.message || String(err);
        } finally {
            this.loading = false;
            if (this.backdrop && !this.backdrop.hidden && this.activeTab === 'discover') {
                this.renderBody();
            }
        }
    }

    openDetailSheet(item, isInstalled = false) {
        this.pendingDetailItem = item;
        const sheet = this.backdrop.querySelector('[data-perm-sheet]');
        const match = item.match || {};
        const platforms = Array.isArray(match.platforms) ? match.platforms : [];
        const abilities = Array.isArray(match.abilities) ? match.abilities : [];
        const protocols = Array.isArray(match.protocols) ? match.protocols : [];
        const perms = Array.isArray(item.permissions) ? item.permissions : [];

        const platformBadges =
            platforms.length > 0
                ? platforms.map((p) => `<span class="scrmux-badge ok">${escapeHtml(formatPlatformLabel(p))}</span>`).join(' ')
                : `<span class="scrmux-badge">${escapeHtml(t('store_req_all_platforms'))}</span>`;

        const abilityBadges =
            abilities.length > 0
                ? abilities.map((a) => `<span class="scrmux-badge warn">${escapeHtml(formatAbilityLabel(a))}</span>`).join(' ')
                : `<span class="scrmux-badge">${escapeHtml(t('store_req_no_abilities'))}</span>`;

        const protocolBadges =
            protocols.length > 0
                ? protocols.map((pr) => `<span class="scrmux-badge ok">${escapeHtml(formatProtocolLabel(pr))}</span>`).join(' ')
                : `<span class="scrmux-badge">${escapeHtml(t('store_req_all_protocols'))}</span>`;

        const permRows =
            perms.length === 0
                ? `<div class="scrmux-empty" style="padding:16px;">${escapeHtml(t('store_perm_empty'))}</div>`
                : perms
                    .map((p) => {
                        const info = getPermissionInfo(p);
                        const badgeClass =
                            info.level === 'high' ? 'err' : info.level === 'warn' ? 'warn' : 'ok';
                        const badgeText =
                            info.level === 'high'
                                ? t('store_perm_level_high')
                                : info.level === 'warn'
                                    ? t('store_perm_level_warn')
                                    : t('store_perm_level_safe');
                        return `
                            <div class="scrmux-perm-item">
                                <div>
                                    <div style="font-weight:700;font-size:13px;">
                                        ${escapeHtml(info.label)}
                                        <span style="color:#9aa0a6;font-weight:400;margin-left:6px;">(${escapeHtml(p)})</span>
                                    </div>
                                    <div style="font-size:12px;color:#bdc1c6;margin-top:3px;">${escapeHtml(info.desc)}</div>
                                </div>
                                <span class="scrmux-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
                            </div>
                        `;
                    })
                    .join('');

        const footerButtons = isInstalled
            ? `
                <button type="button" class="scrmux-btn danger" data-detail-uninstall>${escapeHtml(t('store_btn_uninstall'))}</button>
                <button type="button" class="scrmux-btn primary" data-perm-cancel>${escapeHtml(t('store_close'))}</button>
            `
            : `
                <button type="button" class="scrmux-btn" data-perm-cancel>${escapeHtml(t('store_btn_cancel'))}</button>
                <button type="button" class="scrmux-btn primary" data-perm-confirm>${escapeHtml(t('store_btn_confirm_install'))}</button>
            `;

        sheet.innerHTML = `
            <div>
                <div style="font-size:16px;font-weight:700;">${escapeHtml(t('store_detail_title'))}</div>
                <div style="font-size:12.5px;color:#9aa0a6;margin-top:4px;">
                    ${escapeHtml(t('store_detail_subtitle', { name: item.name, id: item.id, version: item.version }))}
                </div>
                ${item.description ? `<div style="font-size:12.5px;color:#cfd3d8;margin-top:6px;">${escapeHtml(item.description)}</div>` : ''}
                <div style="font-size:11px;color:#8ab4f8;margin-top:6px;word-break:break-all;">
                    ${escapeHtml(t('store_detail_entry_url', { url: item.entryUrl }))}
                </div>
            </div>
            <div class="scrmux-perm-list">
                <div style="font-size:12px;font-weight:700;color:#9aa0a6;">${escapeHtml(t('store_req_section_title'))}</div>
                <div class="scrmux-perm-item">
                    <div>
                        <div style="font-weight:700;font-size:13px;">${escapeHtml(t('store_req_platforms'))}</div>
                        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${platformBadges}</div>
                    </div>
                </div>
                <div class="scrmux-perm-item">
                    <div>
                        <div style="font-weight:700;font-size:13px;">${escapeHtml(t('store_req_abilities'))}</div>
                        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${abilityBadges}</div>
                    </div>
                </div>
                <div class="scrmux-perm-item">
                    <div>
                        <div style="font-weight:700;font-size:13px;">${escapeHtml(t('store_req_protocols'))}</div>
                        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${protocolBadges}</div>
                    </div>
                </div>
                <div style="font-size:12px;font-weight:700;color:#9aa0a6;margin-top:6px;">${escapeHtml(t('store_perm_section_title'))}</div>
                ${permRows}
            </div>
            <div style="display:flex;justify-content:flex-end;gap:10px;">
                ${footerButtons}
            </div>
        `;

        sheet.querySelector('[data-perm-cancel]').addEventListener('click', () => {
            this.closeDetailSheet();
        });

        sheet.querySelector('[data-detail-uninstall]')?.addEventListener('click', async () => {
            await pluginManager.uninstallExternal(item.id);
            this.closeDetailSheet();
            this.renderBody();
        });

        sheet.querySelector('[data-perm-confirm]')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = t('store_btn_installing');
            try {
                await pluginManager.installExternal(item.entryUrl, item);
                this.closeDetailSheet();
                this.renderBody();
            } catch (err) {
                alert(t('store_install_failed', { error: err?.message || String(err) }));
                btn.disabled = false;
                btn.textContent = t('store_btn_confirm_install');
            }
        });

        sheet.hidden = false;
    }

    closeDetailSheet() {
        this.pendingDetailItem = null;
        if (!this.backdrop) return;
        const sheet = this.backdrop.querySelector('[data-perm-sheet]');
        if (sheet) sheet.hidden = true;
    }

    renderBody() {
        if (!this.backdrop) return;
        const body = this.backdrop.querySelector('[data-body]');

        if (this.activeTab === 'discover') {
            this.renderDiscoverTab(body);
        } else if (this.activeTab === 'installed') {
            this.renderInstalledTab(body);
        } else {
            this.renderDevTab(body);
        }
    }

    renderDiscoverTab(container) {
        const installedMap = new Map(
            getManagedPlugins().map((entry) => [entry.manifest?.id || entry.id, entry])
        );

        const categories = ['all', ...new Set(this.remotePlugins.map((p) => p.category).filter(Boolean))];
        const q = this.searchQuery.trim().toLowerCase();

        const filtered = this.remotePlugins.filter((p) => {
            if (this.selectedPlatform !== 'all') {
                const platforms = p.match?.platforms;
                if (Array.isArray(platforms) && platforms.length > 0 && !platforms.includes(this.selectedPlatform)) {
                    return false;
                }
            }
            if (this.selectedCategory !== 'all' && p.category !== this.selectedCategory) {
                return false;
            }
            if (!q) return true;
            const haystack = [p.id, p.name, p.description, p.author, ...(p.tags || [])]
                .join(' ')
                .toLowerCase();
            return haystack.includes(q);
        });

        let listHtml = '';
        if (this.loading) {
            listHtml = `<div class="scrmux-empty">${escapeHtml(t('store_loading'))}</div>`;
        } else if (this.fetchError) {
            listHtml = `
                <div class="scrmux-empty">
                    <div style="color:#f28b82;font-weight:600;margin-bottom:6px;">${escapeHtml(t('store_fetch_error'))}</div>
                    <div>${escapeHtml(this.fetchError)}</div>
                </div>
            `;
        } else if (filtered.length === 0) {
            listHtml = `<div class="scrmux-empty">${escapeHtml(t('store_empty_discover'))}</div>`;
        } else {
            listHtml = `<div class="scrmux-plugin-grid">${filtered
                .map((item) => {
                    const installed = installedMap.get(item.id);
                    const permCount = (item.permissions || []).length;
                    const platforms = Array.isArray(item.match?.platforms) ? item.match.platforms : [];

                    return `
                        <div class="scrmux-plugin-card">
                            <div>
                                <div class="scrmux-card-top">
                                    <div class="scrmux-card-icon">${renderPluginIcon(item)}</div>
                                    <div class="scrmux-card-meta">
                                        <div class="scrmux-card-title-row">
                                            <span class="scrmux-card-name">${escapeHtml(item.name)}</span>
                                            <span class="scrmux-badge">v${escapeHtml(item.version)}</span>
                                            ${platforms
                            .map((pl) => `<span class="scrmux-badge ok">${escapeHtml(formatPlatformLabel(pl))}</span>`)
                            .join('')}
                                        </div>
                                        <div class="scrmux-card-sub">${escapeHtml(item.id)} · ${escapeHtml(t('store_by_author', { author: item.author }))}</div>
                                    </div>
                                </div>
                                <div class="scrmux-card-desc">${escapeHtml(item.description)}</div>
                                <div class="scrmux-card-tags">
                                    <span class="scrmux-badge">${escapeHtml(t('store_perm_count', { count: permCount }))}</span>
                                    ${(item.tags || []).map((tag) => `<span class="scrmux-badge">#${escapeHtml(tag)}</span>`).join('')}
                                </div>
                            </div>
                            <div class="scrmux-card-footer">
                                <button type="button" class="scrmux-btn" data-inspect="${escapeHtml(item.id)}">${escapeHtml(t('store_btn_details'))}</button>
                                ${installed
                            ? `<div style="display:flex;gap:8px;align-items:center;">
                                               <span class="scrmux-badge ok">${escapeHtml(t('store_badge_installed'))}</span>
                                               <button type="button" class="scrmux-btn danger" data-uninstall="${escapeHtml(item.id)}">${escapeHtml(t('store_btn_uninstall'))}</button>
                                           </div>`
                            : `<button type="button" class="scrmux-btn primary" data-install="${escapeHtml(item.id)}">${escapeHtml(t('store_btn_install'))}</button>`
                        }
                            </div>
                        </div>
                    `;
                })
                .join('')}</div>`;
        }

        container.innerHTML = `
            <div class="scrmux-store-toolbar">
                <input type="text" class="scrmux-store-input" data-search placeholder="${escapeHtml(t('store_search_placeholder'))}" value="${escapeHtml(this.searchQuery)}" />
                <select class="scrmux-store-input" style="flex:0 0 135px;" data-platform>
                    <option value="all" ${this.selectedPlatform === 'all' ? 'selected' : ''}>${escapeHtml(t('store_filter_all_platforms'))}</option>
                    ${SUPPORTED_PLATFORMS.map(
            (pl) =>
                `<option value="${escapeHtml(pl)}" ${pl === this.selectedPlatform ? 'selected' : ''}>${escapeHtml(formatPlatformLabel(pl))}</option>`
        ).join('')}
                </select>
                <select class="scrmux-store-input" style="flex:0 0 135px;" data-category>
                    ${categories
                .map((c) => {
                    const label =
                        c === 'all'
                            ? t('store_filter_all_categories')
                            : tWithFallback(`store_category_${c}`, c);
                    return `<option value="${escapeHtml(c)}" ${c === this.selectedCategory ? 'selected' : ''}>${escapeHtml(label)}</option>`;
                })
                .join('')}
                </select>
                <button type="button" class="scrmux-btn" data-refresh>${escapeHtml(t('store_btn_refresh'))}</button>
            </div>
            ${listHtml}
        `;

        container.querySelector('[data-search]').addEventListener('input', (e) => {
            this.searchQuery = e.target.value;
            this.renderBody();
            const nextInput = this.backdrop.querySelector('[data-search]');
            if (nextInput) {
                nextInput.focus();
                nextInput.setSelectionRange(this.searchQuery.length, this.searchQuery.length);
            }
        });

        container.querySelector('[data-platform]').addEventListener('change', (e) => {
            this.selectedPlatform = e.target.value;
            this.renderBody();
        });

        container.querySelector('[data-category]').addEventListener('change', (e) => {
            this.selectedCategory = e.target.value;
            this.renderBody();
        });

        container.querySelector('[data-refresh]').addEventListener('click', () => {
            this.fetchRegistry(true);
        });

        container.querySelectorAll('[data-inspect], [data-install]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.inspect || btn.dataset.install;
                const item = this.remotePlugins.find((p) => p.id === id);
                if (item) {
                    this.openDetailSheet(item, installedMap.has(id));
                }
            });
        });

        container.querySelectorAll('[data-uninstall]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.uninstall;
                await pluginManager.uninstallExternal(id);
                this.renderBody();
            });
        });
    }

    renderInstalledTab(container) {
        const all = getManagedPlugins();
        if (all.length === 0) {
            container.innerHTML = `<div class="scrmux-empty">${escapeHtml(t('store_empty_installed'))}</div>`;
            return;
        }

        const externals = all.filter((p) => !p.builtin);
        const builtins = all.filter((p) => p.builtin);

        const renderSection = (title, items, isBuiltin) => {
            if (items.length === 0) {
                return `
                    <div style="font-size:13px;font-weight:700;color:#9aa0a6;">${escapeHtml(title)}</div>
                    <div class="scrmux-empty" style="padding:18px;">${escapeHtml(t('store_section_empty', { section: title }))}</div>
                `;
            }

            return `
                <div style="font-size:13px;font-weight:700;color:#9aa0a6;">${escapeHtml(title)} (${items.length})</div>
                <div class="scrmux-plugin-grid">
                    ${items
                    .map((entry) => {
                        const m = entry.manifest || entry;
                        const enabled = entry.enabled !== false;
                        const mounted = Boolean(entry.mounted || entry.active);
                        const errMsg = entry.error ? String(entry.error) : '';

                        let statusBadge = `<span class="scrmux-badge">${escapeHtml(t('store_status_disabled'))}</span>`;
                        if (errMsg) {
                            statusBadge = `<span class="scrmux-badge err" title="${escapeHtml(errMsg)}">${escapeHtml(t('store_status_error'))}</span>`;
                        } else if (enabled && mounted) {
                            statusBadge = `<span class="scrmux-badge ok">${escapeHtml(t('store_status_running'))}</span>`;
                        } else if (enabled) {
                            statusBadge = `<span class="scrmux-badge warn">${escapeHtml(t('store_status_standby'))}</span>`;
                        }

                        return `
                                <div class="scrmux-plugin-card">
                                    <div>
                                        <div class="scrmux-card-top">
                                            <div class="scrmux-card-icon">${renderPluginIcon(m)}</div>
                                            <div class="scrmux-card-meta">
                                                <div class="scrmux-card-title-row">
                                                    <span class="scrmux-card-name">${escapeHtml(m.name || m.id)}</span>
                                                    ${statusBadge}
                                                </div>
                                                <div class="scrmux-card-sub">${escapeHtml(m.id)} · v${escapeHtml(m.version || '1.0.0')}</div>
                                            </div>
                                            <label class="scrmux-switch" title="${escapeHtml(t('store_toggle_title'))}">
                                                <input type="checkbox" data-toggle-id="${escapeHtml(m.id)}" ${enabled ? 'checked' : ''} />
                                                <span class="scrmux-switch-slider"></span>
                                            </label>
                                        </div>
                                        <div class="scrmux-card-desc">${escapeHtml(m.description || '')}</div>
                                    </div>
                                    ${isBuiltin
                                ? ''
                                : `<div class="scrmux-card-footer">
                                                   <button type="button" class="scrmux-btn" data-reload-id="${escapeHtml(m.id)}">${escapeHtml(t('store_btn_reload'))}</button>
                                                   <button type="button" class="scrmux-btn danger" data-remove-id="${escapeHtml(m.id)}">${escapeHtml(t('store_btn_remove'))}</button>
                                               </div>`
                            }
                                </div>
                            `;
                    })
                    .join('')}
                </div>
            `;
        };

        container.innerHTML = `
            ${renderSection(t('store_section_external'), externals, false)}
            ${renderSection(t('store_section_builtin'), builtins, true)}
        `;

        container.querySelectorAll('[data-toggle-id]').forEach((checkbox) => {
            checkbox.addEventListener('change', async (e) => {
                const id = checkbox.dataset.toggleId;
                const nextState = e.target.checked;
                if (typeof pluginManager.setEnabled === 'function') {
                    await pluginManager.setEnabled(id, nextState);
                } else if (nextState && typeof pluginManager.enable === 'function') {
                    await pluginManager.enable(id);
                } else if (!nextState && typeof pluginManager.disable === 'function') {
                    await pluginManager.disable(id);
                }
                this.renderBody();
            });
        });

        container.querySelectorAll('[data-reload-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.reloadId;
                const entry = getManagedPlugins().find((p) => (p.manifest?.id || p.id) === id);
                if (!entry || !entry.url) return;

                const bustUrl = new URL(entry.url, window.location.href);
                bustUrl.searchParams.set('_reload', String(Date.now()));
                await pluginManager.uninstallExternal(id);
                await pluginManager.installExternal(bustUrl.toString(), entry.manifest);
                this.renderBody();
            });
        });

        container.querySelectorAll('[data-remove-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                await pluginManager.uninstallExternal(btn.dataset.removeId);
                this.renderBody();
            });
        });
    }

    renderDevTab(container) {
        container.innerHTML = `
            <div class="scrmux-dev-box">
                <div style="font-size:14px;font-weight:700;">${escapeHtml(t('store_dev_title'))}</div>
                <div style="font-size:12px;color:#9aa0a6;line-height:1.5;">
                    ${t('store_dev_desc')}
                </div>
                <div class="scrmux-store-toolbar">
                    <input type="url" class="scrmux-store-input" data-dev-url placeholder="${escapeHtml(t('store_dev_placeholder'))}" />
                    <button type="button" class="scrmux-btn primary" data-dev-load>${escapeHtml(t('store_dev_load'))}</button>
                </div>
            </div>
        `;

        container.querySelector('[data-dev-load]').addEventListener('click', async (e) => {
            const rawUrl = container.querySelector('[data-dev-url]').value.trim();
            if (!rawUrl) return;

            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = t('store_dev_loading');

            try {
                const bustUrl = new URL(rawUrl, window.location.href);
                bustUrl.searchParams.set('_dev', String(Date.now()));
                const mod = await import(/* @vite-ignore */ bustUrl.toString());
                const def = mod?.default;
                if (!def || !def.id) {
                    throw new Error(t('store_dev_invalid_module'));
                }
                const previewItem = {
                    ...def,
                    entryUrl: bustUrl.toString(),
                };
                this.openDetailSheet(previewItem, false);
            } catch (err) {
                alert(t('store_dev_load_failed', { error: err?.message || String(err) }));
            } finally {
                btn.disabled = false;
                btn.textContent = t('store_dev_load');
            }
        });
    }
}

const storeInstance = new PluginStoreUI();

export function initPluginStore(options) {
    if (options?.registryUrl) {
        storeInstance.registryUrl = options.registryUrl;
    }
    storeInstance.init();
    return storeInstance;
}

export function openPluginStore() {
    storeInstance.open();
}

export function closePluginStore() {
    storeInstance.close();
}

// 默认自动初始化工具栏入口
storeInstance.init();