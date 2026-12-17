// /static/sdk/plugin-store.js
import { SDK_VERSION } from './index.js';
import { pluginManager, compareVersion, checkSdkCompatibility } from './plugin-manager.js';
import { toolbarManager } from './toolbar-manager.js';
import { i18n } from '../i18n.js';

const STORAGE_REGISTRY_URL_KEY = 'scrmux:plugin-store:registry-url';
const DEFAULT_REGISTRY_URL = 'https://scrmux.github.io/scrmux-plugins/registry.json';
const STATS_API_URL = 'https://plugin-stats.scrmux.dev'
const STORE_TEMPLATE_URL = '/static/plugin-store.html';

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
    'ui:toolbar-layout': 'warn',
    'ui:overlay': 'safe',
    'storage': 'safe',
    'system': 'high'
});

const DEFAULT_PLUGIN_ICON_PATH =
    'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z';

function t(key, params) {
    return i18n?.t ? i18n.t(key, params) : key;
}

function tWithFallback(key, fallback, params) {
    const translated = t(key, params);
    return translated === key ? fallback : translated;
}

function isSafeIconUrl(url) {
    if (typeof url !== 'string') return false;
    return /^(https?:\/\/|\/|\.\.?\/|data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,])/i.test(url.trim());
}

function createIconNode(manifestOrPath) {
    const iconUrl = manifestOrPath && typeof manifestOrPath === 'object' ? manifestOrPath.icon : null;
    const pathData =
        manifestOrPath && typeof manifestOrPath === 'object' ? manifestOrPath.iconPath : manifestOrPath;

    if (iconUrl && isSafeIconUrl(iconUrl)) {
        const img = document.createElement('img');
        img.src = iconUrl.trim();
        img.alt = '';
        img.loading = 'lazy';
        return img;
    }

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute(
        'd',
        typeof pathData === 'string' && pathData.trim() ? pathData.trim() : DEFAULT_PLUGIN_ICON_PATH
    );
    svg.appendChild(path);
    return svg;
}

function createBadge(text, variant = '') {
    const span = document.createElement('span');
    span.className = variant ? `scrmux-store-badge scrmux-store-badge--${variant}` : 'scrmux-store-badge';
    span.textContent = text;
    return span;
}

function createButton(text, variant = '', onClick = null) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = variant ? `scrmux-store-btn scrmux-store-btn--${variant}` : 'scrmux-store-btn';
    btn.textContent = text;
    if (typeof onClick === 'function') btn.addEventListener('click', onClick);
    return btn;
}

function applyI18n(root) {
    root.querySelectorAll('[data-i18n]').forEach((el) => {
        el.textContent = tWithFallback(el.dataset.i18n, el.textContent);
    });
    root.querySelectorAll('[data-i18n-title]').forEach((el) => {
        el.title = tWithFallback(el.dataset.i18nTitle, el.title || '');
    });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
        el.placeholder = tWithFallback(el.dataset.i18nPlaceholder, el.placeholder || '');
    });
    root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
        el.setAttribute('aria-label', tWithFallback(el.dataset.i18nAriaLabel, el.getAttribute('aria-label') || ''));
    });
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
    return typeof pluginManager.listPlugins === 'function' ? pluginManager.listPlugins() : [];
}

function hasPluginSettings(pluginOrManifest) {
    const id = pluginOrManifest?.manifest?.id || pluginOrManifest?.id;
    const manifest = pluginOrManifest?.manifest || pluginOrManifest;
    return (
        (Array.isArray(manifest?.settings) && manifest.settings.length > 0) ||
        (Boolean(id) && typeof pluginManager.hasConfigurator === 'function' && pluginManager.hasConfigurator(id))
    );
}

class PluginStoreUI {
    constructor(options = {}) {
        this.registryUrl =
            options.registryUrl ||
            localStorage.getItem(STORAGE_REGISTRY_URL_KEY) ||
            DEFAULT_REGISTRY_URL;

        this.statsApiUrl = options.statsApiUrl ?? STATS_API_URL;
        this.pluginStats = {};

        this.activeTab = 'discover';
        this.searchQuery = '';
        this.selectedPlatform = 'all';
        this.selectedCategory = 'all';
        this.remotePlugins = [];
        this.loading = false;
        this.fetchError = '';
        this.pendingDetailItem = null;

        this.backdrop = null;
        this.settingsDialog = null;
        this.templates = new Map();
        this.domPromise = null;
    }

    init() {
        if (!document.getElementById('pluginStoreToggleBtn')) {
            toolbarManager.bindButton(
                'scrmux.host',
                { id: 'pluginStoreToggleBtn', title: t('store_title'), iconPath: DEFAULT_PLUGIN_ICON_PATH },
                { isSystem: true }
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

    async ensureDOM() {
        if (this.backdrop) return;
        if (this.domPromise) return this.domPromise;

        this.domPromise = (async () => {
            const res = await fetch(STORE_TEMPLATE_URL);
            if (!res.ok) {
                throw new Error(`Failed to load ${STORE_TEMPLATE_URL}: HTTP ${res.status}`);
            }
            const html = await res.text();
            const doc = new DOMParser().parseFromString(html, 'text/html');

            // 同步 plugin-store.html 中声明的样式表到宿主页面
            doc.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
                const href = link.getAttribute('href');
                if (!href) return;
                const exists = Array.from(document.head.querySelectorAll('link[rel="stylesheet"]')).some(
                    (el) => el.getAttribute('href') === href
                );
                if (!exists) {
                    document.head.appendChild(link.cloneNode(true));
                }
            });

            doc.querySelectorAll('template[id]').forEach((tpl) => {
                this.templates.set(tpl.id, tpl);
            });

            const backdrop = doc.getElementById('scrmux-store-backdrop');
            const settingsDialog = doc.getElementById('scrmux-store-settings-dialog');
            if (!backdrop || !settingsDialog) {
                throw new Error('Invalid plugin-store.html skeleton.');
            }

            applyI18n(backdrop);
            applyI18n(settingsDialog);

            backdrop.addEventListener('click', (e) => {
                if (e.target === backdrop) this.close();
            });
            backdrop.querySelector('[data-close]').addEventListener('click', () => this.close());
            backdrop.querySelectorAll('[data-tab]').forEach((tabBtn) => {
                tabBtn.addEventListener('click', () => {
                    this.activeTab = tabBtn.dataset.tab;
                    backdrop.querySelectorAll('[data-tab]').forEach((b) =>
                        b.classList.toggle('is-active', b === tabBtn)
                    );
                    this.closeDetailSheet();
                    this.renderBody();
                });
            });

            document.addEventListener(
                'keydown',
                (e) => {
                    if (!this.backdrop || this.backdrop.hidden) return;
                    if (e.key === 'Escape' && !this.settingsDialog?.open) {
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

            document.body.append(backdrop, settingsDialog);
            this.backdrop = backdrop;
            this.settingsDialog = settingsDialog;
        })();

        return this.domPromise;
    }

    cloneTemplate(id) {
        const tpl = this.templates.get(id);
        if (!tpl) throw new Error(`Missing template "${id}" in plugin-store.html`);
        const frag = tpl.content.cloneNode(true);
        applyI18n(frag);
        return frag;
    }

    createGearButton(pluginId) {
        const frag = this.cloneTemplate('tpl-scrmux-store-gear-btn');
        const btn = frag.firstElementChild;
        btn.dataset.configureId = pluginId;
        btn.title = tWithFallback('store_btn_settings', '插件设置');
        btn.setAttribute('aria-label', btn.title);
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.openSettingsModal(pluginId);
        });
        return btn;
    }

    async open() {
        await this.ensureDOM();
        this.backdrop.hidden = false;
        document.getElementById('pluginStoreToggleBtn')?.classList.add('is-active');
        this.renderBody();
        if (this.remotePlugins.length === 0 && !this.loading) {
            this.fetchRegistry();
        }
    }

    close() {
        if (!this.backdrop) return;
        this.closeDetailSheet();
        this.backdrop.hidden = true;
        document.getElementById('pluginStoreToggleBtn')?.classList.remove('is-active');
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

            const statsEndpoint = this.statsApiUrl
                ? `${this.statsApiUrl.replace(/\/+$/, '')}/stats${forceBust ? `?_t=${Date.now()}` : ''}`
                : '';

            const [regResult, statsResult] = await Promise.allSettled([
                fetch(url.toString(), { cache: 'no-cache' }),
                statsEndpoint ? fetch(statsEndpoint) : Promise.resolve(null),
            ]);

            if (regResult.status !== 'fulfilled') {
                throw regResult.reason;
            }
            const res = regResult.value;
            if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
            const data = await res.json();
            if (!data || !Array.isArray(data.plugins)) throw new Error(t('store_invalid_registry'));
            this.remotePlugins = data.plugins;

            if (statsResult.status === 'fulfilled' && statsResult.value?.ok) {
                const statsData = await statsResult.value.json().catch(() => null);
                if (statsData && typeof statsData === 'object' && !Array.isArray(statsData)) {
                    this.pluginStats = statsData;
                }
            }
        } catch (err) {
            this.fetchError = err?.message || String(err);
        } finally {
            this.loading = false;
            if (this.backdrop && !this.backdrop.hidden && this.activeTab === 'discover') {
                this.renderBody();
            }
        }
    }

    openDetailSheet(item, installedEntry = null) {
        this.pendingDetailItem = item;
        const sheet = this.backdrop.querySelector('[data-detail-sheet]');
        sheet.replaceChildren(this.cloneTemplate('tpl-scrmux-store-detail-sheet'));

        const match = item.match || {};
        const platforms = Array.isArray(match.platforms) ? match.platforms : [];
        const abilities = Array.isArray(match.abilities) ? match.abilities : [];
        const protocols = Array.isArray(match.protocols) ? match.protocols : [];
        const perms = Array.isArray(item.permissions) ? item.permissions : [];

        const installedVer = installedEntry?.manifest?.version || '0.0.0';
        const hasUpdate = Boolean(installedEntry && compareVersion(item.version, installedVer) > 0);


        sheet.querySelector('[data-field="subtitle"]').textContent = t('store_detail_subtitle', {
            name: item.name,
            id: item.id,
            version: hasUpdate ? `${installedVer} → ${item.version}` : item.version,
        });
        const descEl = sheet.querySelector('[data-field="desc"]');
        if (item.description) {
            descEl.textContent = item.description;
        } else {
            descEl.remove();
        }
        sheet.querySelector('[data-field="url"]').textContent = t('store_detail_entry_url', {
            url: item.entryUrl,
        });

        const fillBadges = (field, list, formatter, emptyKey, variant = 'ok') => {
            const box = sheet.querySelector(`[data-field="${field}"]`);
            if (list.length === 0) {
                box.appendChild(createBadge(t(emptyKey)));
            } else {
                list.forEach((v) => box.appendChild(createBadge(formatter(v), variant)));
            }
        };

        fillBadges('platforms', platforms, (p) => tWithFallback(`store_platform_${p}`, p), 'store_req_all_platforms', 'ok');
        fillBadges('abilities', abilities, (a) => tWithFallback(`store_ability_${a}`, a), 'store_req_no_abilities', 'warn');
        fillBadges('protocols', protocols, (pr) => tWithFallback(`store_protocol_${pr}`, pr), 'store_req_all_protocols', 'ok');

        const permsBox = sheet.querySelector('[data-field="perms"]');
        const sdkCheck = checkSdkCompatibility(item.sdkVersion);
        if (sdkCheck.mismatch) {
            const warnRow = document.createElement('div');
            warnRow.className = 'scrmux-store-sheet-item';

            const left = document.createElement('div');
            const title = document.createElement('div');
            title.className = 'scrmux-store-sheet-item-title';
            title.textContent = tWithFallback('store_sdk_mismatch_title', 'SDK Version Mismatch');

            const desc = document.createElement('div');
            desc.className = 'scrmux-store-sheet-item-desc';
            desc.textContent = tWithFallback(
                'store_sdk_mismatch_desc',
                `This plugin was built for SDK v${sdkCheck.pluginVersion}, while your client runs SDK v${sdkCheck.hostVersion}. Some features may behave unexpectedly.`,
                { pluginSdk: sdkCheck.pluginVersion, hostSdk: sdkCheck.hostVersion }
            );

            left.append(title, desc);
            warnRow.append(left, createBadge(`v${sdkCheck.pluginVersion} ≠ v${sdkCheck.hostVersion}`, sdkCheck.level));
            permsBox.appendChild(warnRow);
        }
        if (perms.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'scrmux-store-empty';
            empty.textContent = t('store_perm_empty');
            permsBox.appendChild(empty);
        } else {
            perms.forEach((p) => {
                const info = getPermissionInfo(p);
                const row = document.createElement('div');
                row.className = 'scrmux-store-sheet-item';

                const left = document.createElement('div');
                const title = document.createElement('div');
                title.className = 'scrmux-store-sheet-item-title';
                title.textContent = `${info.label} `;

                const code = document.createElement('span');
                code.className = 'scrmux-store-sheet-item-code';
                code.textContent = `(${p})`;
                title.appendChild(code);

                const desc = document.createElement('div');
                desc.className = 'scrmux-store-sheet-item-desc';
                desc.textContent = info.desc;

                left.append(title, desc);

                const badgeVariant = info.level === 'high' ? 'err' : info.level === 'warn' ? 'warn' : 'ok';
                const badgeText =
                    info.level === 'high'
                        ? t('store_perm_level_high')
                        : info.level === 'warn'
                            ? t('store_perm_level_warn')
                            : t('store_perm_level_safe');

                row.append(left, createBadge(badgeText, badgeVariant));
                permsBox.appendChild(row);
            });
        }

        const footer = sheet.querySelector('[data-field="footer"]');
        if (installedEntry) {
            if (hasUpdate) {
                footer.appendChild(
                    createButton(tWithFallback('store_btn_update', 'Update'), 'primary', async (e) => {
                        const btn = e.currentTarget;
                        btn.disabled = true;
                        btn.textContent = tWithFallback('store_btn_updating', 'Updating...');
                        try {
                            await pluginManager.updateExternal(item.id, item.entryUrl, item);
                            this.closeDetailSheet();
                            this.renderBody();
                        } catch (err) {
                            alert(t('store_install_failed', { error: err?.message || String(err) }));
                            btn.disabled = false;
                            btn.textContent = tWithFallback('store_btn_update', 'Update');
                        }
                    })
                );
            }
            if (hasPluginSettings(installedEntry) || hasPluginSettings(item)) {
                footer.appendChild(this.createGearButton(item.id));
            }
            if (hasPluginSettings(installedEntry) || hasPluginSettings(item)) {
                footer.appendChild(this.createGearButton(item.id));
            }
            footer.appendChild(
                createButton(t('store_btn_uninstall'), 'danger', async () => {
                    await pluginManager.uninstallExternal(item.id);
                    this.closeDetailSheet();
                    this.renderBody();
                })
            );
            footer.appendChild(createButton(t('store_close'), 'primary', () => this.closeDetailSheet()));
        } else {
            footer.appendChild(createButton(t('store_btn_cancel'), '', () => this.closeDetailSheet()));
            footer.appendChild(
                createButton(t('store_btn_confirm_install'), 'primary', async (e) => {
                    const btn = e.currentTarget;
                    btn.disabled = true;
                    btn.textContent = t('store_btn_installing');
                    try {
                        await pluginManager.installExternal(item.entryUrl, item);
                        if (!item.isDev) {
                            this.reportInstall(item.id);
                        }
                        this.closeDetailSheet();
                        this.renderBody();
                    } catch (err) {
                        alert(t('store_install_failed', { error: err?.message || String(err) }));
                        btn.disabled = false;
                        btn.textContent = t('store_btn_confirm_install');
                    }
                })
            );
        }

        sheet.hidden = false;
    }

    closeDetailSheet() {
        this.pendingDetailItem = null;
        const sheet = this.backdrop?.querySelector('[data-detail-sheet]');
        if (sheet) sheet.hidden = true;
    }

    reportInstall(pluginId) {
        if (!this.statsApiUrl || !pluginId) return;
        const endpoint = `${this.statsApiUrl.replace(/\/+$/, '')}/install`;
        fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: pluginId }),
            keepalive: true,
        })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (data?.counted) {
                    this.pluginStats[pluginId] = (Number(this.pluginStats[pluginId]) || 0) + 1;
                    if (this.backdrop && !this.backdrop.hidden && this.activeTab === 'discover') {
                        this.renderBody();
                    }
                }
            })
            .catch(() => { });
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
            if (this.selectedCategory !== 'all' && p.category !== this.selectedCategory) return false;
            if (!q) return true;
            return [p.id, p.name, p.description, p.author, ...(p.tags || [])].join(' ').toLowerCase().includes(q);
        });

        const toolbarFrag = this.cloneTemplate('tpl-scrmux-store-discover-toolbar');
        const searchInput = toolbarFrag.querySelector('[data-search]');
        searchInput.value = this.searchQuery;
        searchInput.addEventListener('input', (e) => {
            this.searchQuery = e.target.value;
            this.renderBody();
            const nextInput = this.backdrop.querySelector('[data-search]');
            if (nextInput) {
                nextInput.focus();
                nextInput.setSelectionRange(this.searchQuery.length, this.searchQuery.length);
            }
        });

        const platformSelect = toolbarFrag.querySelector('[data-platform]');
        platformSelect.add(new Option(t('store_filter_all_platforms'), 'all', false, this.selectedPlatform === 'all'));
        SUPPORTED_PLATFORMS.forEach((pl) => {
            platformSelect.add(
                new Option(tWithFallback(`store_platform_${pl}`, pl), pl, false, this.selectedPlatform === pl)
            );
        });
        platformSelect.addEventListener('change', (e) => {
            this.selectedPlatform = e.target.value;
            this.renderBody();
        });

        const categorySelect = toolbarFrag.querySelector('[data-category]');
        categories.forEach((c) => {
            const label = c === 'all' ? t('store_filter_all_categories') : tWithFallback(`store_category_${c}`, c);
            categorySelect.add(new Option(label, c, false, this.selectedCategory === c));
        });
        categorySelect.addEventListener('change', (e) => {
            this.selectedCategory = e.target.value;
            this.renderBody();
        });

        toolbarFrag.querySelector('[data-refresh]').addEventListener('click', () => this.fetchRegistry(true));

        const nodes = [toolbarFrag];

        if (this.loading || this.fetchError || filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'scrmux-store-empty';
            if (this.loading) {
                empty.textContent = t('store_loading');
            } else if (this.fetchError) {
                empty.textContent = `${t('store_fetch_error')}: ${this.fetchError}`;
            } else {
                empty.textContent = t('store_empty_discover');
            }
            nodes.push(empty);
        } else {
            const grid = document.createElement('div');
            grid.className = 'scrmux-store-grid';

            filtered.forEach((item) => {
                const installed = installedMap.get(item.id) || null;
                const installedVer = installed?.manifest?.version || '0.0.0';
                const hasUpdate = Boolean(installed && compareVersion(item.version, installedVer) > 0);
                const cardFrag = this.cloneTemplate('tpl-scrmux-store-discover-card');

                cardFrag.querySelector('[data-field="icon"]').appendChild(createIconNode(item));
                cardFrag.querySelector('[data-field="name"]').textContent = item.name;
                cardFrag.querySelector('[data-field="version"]').textContent = hasUpdate
                    ? `v${installedVer} → v${item.version}`
                    : `v${item.version}`;

                const titleRow = cardFrag.querySelector('[data-field="titleRow"]');
                (Array.isArray(item.match?.platforms) ? item.match.platforms : []).forEach((pl) => {
                    titleRow.appendChild(createBadge(tWithFallback(`store_platform_${pl}`, pl), 'ok'));
                });

                cardFrag.querySelector('[data-field="sub"]').textContent = `${item.id} · ${t('store_by_author', {
                    author: item.author,
                })}`;
                cardFrag.querySelector('[data-field="desc"]').textContent = item.description || '';

                const downloads = Number(this.pluginStats[item.id]);
                const tagsBox = cardFrag.querySelector('[data-field="tags"]');
                const sdkCheck = checkSdkCompatibility(item.sdkVersion);
                if (sdkCheck.mismatch) {
                    const sdkBadge = createBadge(`⚠ SDK v${sdkCheck.pluginVersion}`, sdkCheck.level);
                    sdkBadge.title = `Plugin SDK: v${sdkCheck.pluginVersion} (Current Host SDK: v${sdkCheck.hostVersion})`;
                    tagsBox.appendChild(sdkBadge);
                }
                if (Number.isFinite(downloads) && downloads > 0) {
                    const formatted = downloads >= 1000 ? `${(downloads / 1000).toFixed(1)}k` : String(downloads);
                    tagsBox.appendChild(createBadge(`↓ ${formatted}`, 'ok'));
                }
                tagsBox.appendChild(createBadge(t('store_perm_count', { count: (item.permissions || []).length })));
                (item.tags || []).forEach((tag) => tagsBox.appendChild(createBadge(`#${tag}`)));

                cardFrag.querySelector('[data-inspect]').addEventListener('click', () => {
                    this.openDetailSheet(item, installed);
                });

                const actionsBox = cardFrag.querySelector('[data-field="actions"]');
                if (installed) {
                    if (hasUpdate) {
                        actionsBox.appendChild(
                            createButton(tWithFallback('store_btn_update', 'Update'), 'primary', async (e) => {
                                const btn = e.currentTarget;
                                btn.disabled = true;
                                btn.textContent = tWithFallback('store_btn_updating', 'Updating...');
                                try {
                                    await pluginManager.updateExternal(item.id, item.entryUrl, item);
                                    this.renderBody();
                                } catch (err) {
                                    alert(t('store_install_failed', { error: err?.message || String(err) }));
                                    btn.disabled = false;
                                    btn.textContent = tWithFallback('store_btn_update', 'Update');
                                }
                            })
                        );
                    } else {
                        actionsBox.appendChild(createBadge(t('store_badge_installed'), 'ok'));
                    }
                    if (hasPluginSettings(installed) || hasPluginSettings(item)) {
                        actionsBox.appendChild(this.createGearButton(item.id));
                    }
                    actionsBox.appendChild(
                        createButton(t('store_btn_uninstall'), 'danger', async () => {
                            await pluginManager.uninstallExternal(item.id);
                            this.renderBody();
                        })
                    );
                } else {
                    actionsBox.appendChild(
                        createButton(t('store_btn_install'), 'primary', () => {
                            this.openDetailSheet(item, null);
                        })
                    );
                }

                grid.appendChild(cardFrag);
            });

            nodes.push(grid);
        }

        container.replaceChildren(...nodes);
    }

    renderInstalledTab(container) {
        const all = getManagedPlugins();
        if (all.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'scrmux-store-empty';
            empty.textContent = t('store_empty_installed');
            container.replaceChildren(empty);
            return;
        }

        const externals = all.filter((p) => !p.builtin);
        const builtins = all.filter((p) => p.builtin);
        const nodes = [];

        const appendSection = (title, items, isBuiltin) => {
            const header = document.createElement('div');
            header.className = 'scrmux-store-section-title';
            header.textContent = items.length > 0 ? `${title} (${items.length})` : title;
            nodes.push(header);

            if (items.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'scrmux-store-empty';
                empty.textContent = t('store_section_empty', { section: title });
                nodes.push(empty);
                return;
            }

            const grid = document.createElement('div');
            grid.className = 'scrmux-store-grid';

            items.forEach((entry) => {
                const m = entry.manifest || entry;
                const enabled = entry.enabled !== false;
                const mounted = Boolean(entry.mounted || entry.active);
                const errMsg = entry.error ? String(entry.error) : '';

                const cardFrag = this.cloneTemplate('tpl-scrmux-store-installed-card');
                cardFrag.querySelector('[data-field="icon"]').appendChild(createIconNode(m));
                cardFrag.querySelector('[data-field="name"]').textContent = m.name || m.id;
                cardFrag.querySelector('[data-field="sub"]').textContent = `${m.id} · v${m.version || '1.0.0'}`;
                cardFrag.querySelector('[data-field="desc"]').textContent = m.description || '';

                const statusEl = cardFrag.querySelector('[data-field="status"]');
                if (errMsg) {
                    statusEl.textContent = t('store_status_error');
                    statusEl.title = errMsg;
                    statusEl.classList.add('scrmux-store-badge--err');
                } else if (enabled && mounted) {
                    statusEl.textContent = t('store_status_running');
                    statusEl.classList.add('scrmux-store-badge--ok');
                } else if (enabled) {
                    statusEl.textContent = t('store_status_standby');
                    statusEl.classList.add('scrmux-store-badge--warn');
                } else {
                    statusEl.textContent = t('store_status_disabled');
                }

                const toggleInput = cardFrag.querySelector('[data-toggle]');
                toggleInput.checked = enabled;
                toggleInput.addEventListener('change', async (e) => {
                    await pluginManager.setEnabled(m.id, e.target.checked);
                    this.renderBody();
                });

                const footer = cardFrag.querySelector('[data-field="footer"]');
                const showGear = hasPluginSettings(entry);

                if (showGear) {
                    footer.appendChild(this.createGearButton(m.id));
                }

                if (!isBuiltin) {
                    const sdkCheck = checkSdkCompatibility(m.sdkVersion);
                    if (sdkCheck.mismatch) {
                        const sdkBadge = createBadge(`⚠ SDK v${sdkCheck.pluginVersion}`, sdkCheck.level);
                        sdkBadge.title = `Plugin SDK: v${sdkCheck.pluginVersion} (Host SDK: v${SDK_VERSION})`;
                        footer.appendChild(sdkBadge);
                    }
                    const remoteMatch = this.remotePlugins.find((p) => p.id === m.id);
                    if (remoteMatch && compareVersion(remoteMatch.version, m.version || '0.0.0') > 0) {
                        footer.appendChild(
                            createButton(
                                `${tWithFallback('store_btn_update', 'Update')} (v${remoteMatch.version})`,
                                'primary',
                                async (e) => {
                                    const btn = e.currentTarget;
                                    const prevText = btn.textContent;
                                    btn.disabled = true;
                                    btn.textContent = tWithFallback('store_btn_updating', 'Updating...');
                                    try {
                                        const resolvedUrl = new URL(remoteMatch.entryUrl, this.registryUrl).toString();
                                        await pluginManager.updateExternal(m.id, resolvedUrl, remoteMatch);
                                        this.renderBody();
                                    } catch (err) {
                                        alert(t('store_install_failed', { error: err?.message || String(err) }));
                                        btn.disabled = false;
                                        btn.textContent = prevText;
                                    }
                                }
                            )
                        );
                    }
                    footer.appendChild(
                        createButton(t('store_btn_reload'), '', async () => {
                            if (!entry.url) return;
                            const bustUrl = new URL(entry.url, window.location.href);
                            bustUrl.searchParams.set('_reload', String(Date.now()));
                            await pluginManager.updateExternal(m.id, bustUrl.toString(), entry.manifest);
                            this.renderBody();
                        })
                    );
                    footer.appendChild(
                        createButton(t('store_btn_remove'), 'danger', async () => {
                            await pluginManager.uninstallExternal(m.id);
                            this.renderBody();
                        })
                    );
                } else if (!showGear) {
                    footer.remove();
                }

                grid.appendChild(cardFrag);
            });

            nodes.push(grid);
        };

        appendSection(t('store_section_external'), externals, false);
        appendSection(t('store_section_builtin'), builtins, true);
        container.replaceChildren(...nodes);
    }

    renderDevTab(container) {
        const devFrag = this.cloneTemplate('tpl-scrmux-store-dev-tab');
        devFrag.querySelector('[data-field="desc"]').innerHTML = t('store_dev_desc');

        const urlInput = devFrag.querySelector('[data-dev-url]');
        devFrag.querySelector('[data-dev-load]').addEventListener('click', async (e) => {
            const rawUrl = urlInput.value.trim();
            if (!rawUrl) return;

            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = t('store_dev_loading');

            try {
                const bustUrl = new URL(rawUrl, window.location.href);
                bustUrl.searchParams.set('_dev', String(Date.now()));
                const mod = await import(/* @vite-ignore */ bustUrl.toString());
                const def = mod?.default;
                if (!def || !def.id) throw new Error(t('store_dev_invalid_module'));
                this.openDetailSheet({ ...def, entryUrl: bustUrl.toString(), isDev: true }, null);
            } catch (err) {
                alert(t('store_dev_load_failed', { error: err?.message || String(err) }));
            } finally {
                btn.disabled = false;
                btn.textContent = t('store_dev_load');
            }
        });

        container.replaceChildren(devFrag);
    }

    openSettingsModal(pluginId) {
        if (typeof pluginManager.openCustomConfigurator === 'function' && pluginManager.openCustomConfigurator(pluginId)) {
            return;
        }

        const plugin = getManagedPlugins().find((item) => (item.manifest?.id || item.id) === pluginId);
        const schema = plugin?.manifest?.settings;
        if (!plugin || !Array.isArray(schema) || schema.length === 0 || !this.settingsDialog) return;

        const dialog = this.settingsDialog;
        if (dialog.open) dialog.close();

        const currentData = pluginManager.getPluginStorageData(pluginId);
        dialog.querySelector('[data-field="title"]').textContent = plugin.manifest.name || pluginId;
        dialog.querySelector('[data-field="subtitle"]').textContent = pluginId;

        const fieldsBox = dialog.querySelector('[data-field="fields"]');
        fieldsBox.replaceChildren();

        schema.forEach((field) => {
            const rawVal = Object.prototype.hasOwnProperty.call(currentData, field.key)
                ? currentData[field.key]
                : field.default;

            const tplId =
                field.type === 'boolean'
                    ? 'tpl-scrmux-store-setting-boolean'
                    : field.type === 'select'
                        ? 'tpl-scrmux-store-setting-select'
                        : field.type === 'textarea'
                            ? 'tpl-scrmux-store-setting-textarea'
                            : 'tpl-scrmux-store-setting-input';

            const fieldFrag = this.cloneTemplate(tplId);
            fieldFrag.querySelector('[data-field="label"]').textContent = field.label || field.key;

            const descEl = fieldFrag.querySelector('[data-field="desc"]');
            if (field.description) {
                descEl.textContent = field.description;
            } else {
                descEl.remove();
            }

            const input = fieldFrag.querySelector('[data-field="input"]');
            input.name = field.key;

            if (field.type === 'boolean') {
                input.checked = Boolean(rawVal);
            } else if (field.type === 'select' && Array.isArray(field.options)) {
                field.options.forEach((opt) => {
                    const optVal = typeof opt === 'object' ? opt.value : opt;
                    const optLabel = typeof opt === 'object' ? opt.label : opt;
                    input.add(new Option(String(optLabel), String(optVal), false, String(rawVal ?? '') === String(optVal)));
                });
            } else if (field.type === 'textarea') {
                input.value = rawVal ?? '';
                if (field.placeholder) input.placeholder = field.placeholder;
                if (field.rows !== undefined) input.rows = Number(field.rows);
            } else {
                input.type = field.type === 'number' ? 'number' : field.type === 'password' ? 'password' : 'text';
                input.value = rawVal ?? '';
                if (field.placeholder) input.placeholder = field.placeholder;
                if (field.type === 'number') {
                    if (field.min !== undefined) input.min = String(field.min);
                    if (field.max !== undefined) input.max = String(field.max);
                    if (field.step !== undefined) input.step = String(field.step);
                }
            }

            fieldsBox.appendChild(fieldFrag);
        });

        const form = dialog.querySelector('form');
        const closeModal = () => dialog.close();

        dialog.querySelectorAll('[data-settings-close]').forEach((btn) => {
            btn.onclick = closeModal;
        });
        dialog.onclick = (e) => {
            if (e.target === dialog) closeModal();
        };
        dialog.querySelector('[data-settings-reset]').onclick = () => {
            pluginManager.resetPluginSettings(pluginId);
            this.openSettingsModal(pluginId);
        };

        form.onsubmit = (e) => {
            e.preventDefault();
            const patch = {};
            for (const field of schema) {
                const el = form.elements.namedItem(field.key);
                if (!el) continue;
                if (field.type === 'boolean') {
                    patch[field.key] = el.checked;
                } else if (field.type === 'number') {
                    patch[field.key] = el.value === '' ? (field.default ?? 0) : Number(el.value);
                } else {
                    const matchedOpt = Array.isArray(field.options)
                        ? field.options.find((o) => typeof o === 'object' && String(o.value) === el.value)
                        : null;
                    patch[field.key] =
                        matchedOpt && typeof matchedOpt.value === 'number' ? Number(el.value) : el.value;
                }
            }
            pluginManager.setPluginStorageData(pluginId, patch);
            closeModal();
        };

        dialog.showModal();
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

storeInstance.init();