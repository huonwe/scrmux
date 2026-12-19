// /static/sdk/plugin-store.js
import { SDK_VERSION } from '../index.js';
import { pluginManager, compareVersion, checkSdkCompatibility } from '../plugin-manager.js';
import { toolbarManager } from '../toolbar-manager.js';
import { i18n } from '../../i18n.js';
import {
    PluginStoreClient,
    SUPPORTED_PLATFORMS,
    normalizeDisplayPermissions,
    getPermissionDisplayInfo,
} from './store-client.js';
import { PluginSettingsModal } from './settings-modal.js';

const STORE_TEMPLATE_URL = '/static/plugin-store.html';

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

export class PluginStoreUI {
    /**
     * @param {{
     *   registryUrl?: string,
     *   statsApiUrl?: string,
     *   templateUrl?: string,
     *   client?: PluginStoreClient,
     *   manager?: typeof pluginManager,
     *   toolbar?: typeof toolbarManager,
     *   settingsModal?: PluginSettingsModal,
     * }} [options]
     */
    constructor(options = {}) {
        this.manager = options.manager ?? pluginManager;
        this.toolbar = options.toolbar ?? toolbarManager;
        this.templateUrl = options.templateUrl ?? STORE_TEMPLATE_URL;
        this.client = options.client ?? new PluginStoreClient({
            registryUrl: options.registryUrl,
            statsApiUrl: options.statsApiUrl,
        });

        this.lifecycleAbort = new AbortController();
        this.destroyed = false;
        this.toggleButton = null;
        this.settingsDialog = null;
        this.unsubscribeManager = null;
        // 若外部（如 builtin 插件）传入 ctx.signal，信号中止时自动触发幂等销毁
        if (options.signal) {
            if (options.signal.aborted) {
                this.destroy();
            } else {
                options.signal.addEventListener('abort', () => this.destroy(), { once: true });
            }
        }

        this.pluginStats = {};
        this.activeTab = 'discover';
        this.searchQuery = '';
        this.selectedPlatform = 'all';
        this.selectedCategory = 'all';
        this.remotePlugins = [];
        this.loading = false;
        this.fetchError = '';
        this.pendingDetailItem = null;

        this.initialized = false;
        this.backdrop = null;
        this.templates = new Map();
        this.domPromise = null;

        this.settingsModal = options.settingsModal ?? new PluginSettingsModal({
            cloneTemplate: (id) => this.cloneTemplate(id),
            storageApi: {
                getPlugin: (pluginId) =>
                    this.#getManagedPlugins().find((item) => (item.manifest?.id || item.id) === pluginId),
                getData: (pluginId) => this.manager.getPluginStorageData(pluginId),
                setData: (pluginId, patch) => this.manager.setPluginStorageData(pluginId, patch),
                resetSettings: (pluginId) => this.manager.resetPluginSettings(pluginId),
                hasConfigurator: (pluginId) =>
                    typeof this.manager.hasConfigurator === 'function' && this.manager.hasConfigurator(pluginId),
                openCustomConfigurator: (pluginId) =>
                    typeof this.manager.openCustomConfigurator === 'function' &&
                    this.manager.openCustomConfigurator(pluginId),
            },
        });
    }

    get registryUrl() {
        return this.client.getRegistryUrl();
    }

    set registryUrl(url) {
        this.client.setRegistryUrl(url);
    }

    #getManagedPlugins() {
        return typeof this.manager.listPlugins === 'function' ? this.manager.listPlugins() : [];
    }

    #resolveItemEntryUrl(item) {
        if (!item?.entryUrl) return '';
        return item.isDev ? item.entryUrl : this.client.resolvePluginEntryUrl(item.entryUrl);
    }

    #canConfigure(pluginOrManifest) {
        return this.settingsModal.canConfigure(pluginOrManifest);
    }

    attachToggleButton(btn) {
        this.toggleButton = btn || null;
    }

    bindManagerSubscription() {
        if (this.destroyed || this.unsubscribeManager) return;
        if (typeof this.manager.subscribe === 'function') {
            this.unsubscribeManager = this.manager.subscribe(() => {
                if (!this.destroyed && this.backdrop && !this.backdrop.hidden) {
                    this.renderBody();
                }
            });
        }
    }

    async ensureDOM() {
        if (this.destroyed || this.backdrop) return;
        if (this.domPromise) return this.domPromise;

        const { signal } = this.lifecycleAbort;

        this.domPromise = (async () => {
            const res = await fetch(this.templateUrl, { signal });
            if (!res.ok) {
                throw new Error(`Failed to load ${this.templateUrl}: HTTP ${res.status}`);
            }
            const html = await res.text();
            if (this.destroyed || signal.aborted) return;

            const doc = new DOMParser().parseFromString(html, 'text/html');

            // 样式表已有去重逻辑，卸载时保留在 head 中可避免二次挂载闪烁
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
            }, { signal });
            backdrop.querySelector('[data-close]').addEventListener('click', () => this.close(), { signal });
            backdrop.querySelectorAll('[data-tab]').forEach((tabBtn) => {
                tabBtn.addEventListener('click', () => {
                    this.activeTab = tabBtn.dataset.tab;
                    backdrop.querySelectorAll('[data-tab]').forEach((b) =>
                        b.classList.toggle('is-active', b === tabBtn)
                    );
                    this.closeDetailSheet();
                    this.renderBody();
                }, { signal });
            });

            // 绑定 signal，destroy() 调用 abort() 时自动从 document 移除
            document.addEventListener(
                'keydown',
                (e) => {
                    if (!this.backdrop || this.backdrop.hidden) return;
                    if (e.key === 'Escape' && !this.settingsModal.isOpen()) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (this.pendingDetailItem) {
                            this.closeDetailSheet();
                        } else {
                            this.close();
                        }
                    }
                },
                { capture: true, signal }
            );

            document.body.append(backdrop, settingsDialog);
            this.backdrop = backdrop;
            this.settingsDialog = settingsDialog;
            this.settingsModal.attach(settingsDialog);
        })().catch((err) => {
            this.domPromise = null;
            if (err?.name !== 'AbortError') {
                throw err;
            }
        });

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
        if (this.destroyed) return;
        await this.ensureDOM();
        if (this.destroyed || !this.backdrop) return;

        this.backdrop.hidden = false;
        this.toggleButton?.classList.add('is-active');
        this.renderBody();
        if (this.remotePlugins.length === 0 && !this.loading) {
            this.fetchRegistry();
        }
    }

    close() {
        this.closeDetailSheet();
        if (this.backdrop) {
            this.backdrop.hidden = true;
        }
        this.toggleButton?.classList.remove('is-active');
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
            const { plugins, stats } = await this.client.fetchCatalog({
                forceBust,
                invalidRegistryMessage: t('store_invalid_registry'),
            });
            this.remotePlugins = plugins;
            if (stats) {
                this.pluginStats = stats;
            }
        } catch (err) {
            this.fetchError = err?.message || String(err);
        } finally {
            this.loading = false;
            if (!this.destroyed && this.backdrop && !this.backdrop.hidden && this.activeTab === 'discover') {
                this.renderBody();
            }
        }
    }

    async reportInstall(pluginId) {
        if (this.destroyed) return;
        const data = await this.client.reportInstall(pluginId);
        if (data?.counted) {
            this.pluginStats[pluginId] = (Number(this.pluginStats[pluginId]) || 0) + 1;
            if (this.backdrop && !this.backdrop.hidden && this.activeTab === 'discover') {
                this.renderBody();
            }
        }
    }

    openSettingsModal(pluginId) {
        return this.settingsModal.open(pluginId);
    }

    openDetailSheet(item, installedEntry = null) {
        this.pendingDetailItem = item;
        const sheet = this.backdrop.querySelector('[data-detail-sheet]');
        sheet.replaceChildren(this.cloneTemplate('tpl-scrmux-store-detail-sheet'));

        const match = item.match || {};
        const platforms = Array.isArray(match.platforms) ? match.platforms : [];
        const abilities = Array.isArray(match.abilities) ? match.abilities : [];
        const protocols = Array.isArray(match.protocols) ? match.protocols : [];
        const perms = normalizeDisplayPermissions(item.permissions);
        const resolvedUrl = this.#resolveItemEntryUrl(item);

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
            url: resolvedUrl,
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
            perms.forEach((perm) => {
                const info = getPermissionDisplayInfo(perm, { t, tWithFallback });
                const row = document.createElement('div');
                row.className = 'scrmux-store-sheet-item';

                const left = document.createElement('div');
                const title = document.createElement('div');
                title.className = 'scrmux-store-sheet-item-title';
                title.textContent = `${info.label} `;

                const code = document.createElement('span');
                code.className = 'scrmux-store-sheet-item-code';
                code.textContent = `(${info.id})`;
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
                            await this.manager.updateExternal(item.id, resolvedUrl, item);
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
            if (this.#canConfigure(installedEntry) || this.#canConfigure(item)) {
                footer.appendChild(this.createGearButton(item.id));
            }
            footer.appendChild(
                createButton(t('store_btn_uninstall'), 'danger', async () => {
                    await this.manager.uninstallExternal(item.id);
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
                        await this.manager.installExternal(resolvedUrl, item);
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
            this.#getManagedPlugins().map((entry) => [entry.manifest?.id || entry.id, entry])
        );
        const categories = this.client.extractCategories(this.remotePlugins);
        const filtered = this.client.filterPlugins(this.remotePlugins, {
            query: this.searchQuery,
            platform: this.selectedPlatform,
            category: this.selectedCategory,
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
                const normalizedPerms = normalizeDisplayPermissions(item.permissions);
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
                tagsBox.appendChild(createBadge(t('store_perm_count', { count: normalizedPerms.length })));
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
                                    const resolvedUrl = this.#resolveItemEntryUrl(item);
                                    await this.manager.updateExternal(item.id, resolvedUrl, item);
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
                    if (this.#canConfigure(installed) || this.#canConfigure(item)) {
                        actionsBox.appendChild(this.createGearButton(item.id));
                    }
                    actionsBox.appendChild(
                        createButton(t('store_btn_uninstall'), 'danger', async () => {
                            await this.manager.uninstallExternal(item.id);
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
        const all = this.#getManagedPlugins();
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
                if (m.locked) {
                    toggleInput.disabled = true;
                } else {
                    toggleInput.addEventListener('change', async (e) => {
                        await this.manager.setEnabled(m.id, e.target.checked);
                        this.renderBody();
                    });
                }

                const footer = cardFrag.querySelector('[data-field="footer"]');
                const showGear = this.#canConfigure(entry);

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
                                        const resolvedUrl = this.#resolveItemEntryUrl(remoteMatch);
                                        await this.manager.updateExternal(m.id, resolvedUrl, remoteMatch);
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
                            await this.manager.updateExternal(m.id, bustUrl.toString(), entry.manifest);
                            this.renderBody();
                        })
                    );
                    footer.appendChild(
                        createButton(t('store_btn_remove'), 'danger', async () => {
                            await this.manager.uninstallExternal(m.id);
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
                const def = mod?.default || mod?.plugin;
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

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;

        // 1. 中止未完成的模板请求，并一次性解绑所有挂了 signal 的事件（含 document keydown）
        this.lifecycleAbort.abort();

        // 2. 取消 pluginManager 状态订阅
        if (this.unsubscribeManager) {
            try {
                this.unsubscribeManager();
            } catch {
                // ignore
            }
            this.unsubscribeManager = null;
        }

        // 3. 关闭弹窗与设置对话框
        this.close();
        this.settingsModal.close();

        // 4. 移除挂载到 document.body 的 DOM 节点并解除引用
        this.backdrop?.remove();
        this.settingsDialog?.remove();
        this.settingsModal.attach(null);

        this.backdrop = null;
        this.settingsDialog = null;
        this.toggleButton = null;
        this.domPromise = null;
        this.pendingDetailItem = null;
        this.templates.clear();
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

