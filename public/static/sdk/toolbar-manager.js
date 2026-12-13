// /static/sdk/toolbar-manager.js
import { i18n } from '../i18n.js';

const STORAGE_TOOLBAR_LAYOUT_KEY = 'scrmux:toolbar:layout';
export const SYSTEM_ANCHOR_TOKEN = 'sep:system';

const DEFAULT_BUTTON_ICON_PATH =
    'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z';

// 折叠按钮图标（更多 / 展开收起）
const FOLD_MORE_ICON_PATH =
    'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z';
const FOLD_COLLAPSE_ICON_PATH =
    'M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z';

export function isSeparatorToken(token) {
    return typeof token === 'string' && token.startsWith('sep:') && token.length > 4;
}

export function isFoldToken(token) {
    return typeof token === 'string' && token.startsWith('fold:') && token.length > 5;
}

export function isButtonToken(token) {
    return (
        typeof token === 'string' &&
        !isSeparatorToken(token) &&
        !isFoldToken(token) &&
        token.indexOf(':') > 0 &&
        token.indexOf(':') < token.length - 1
    );
}

export function parseButtonToken(token) {
    const idx = token.indexOf(':');
    return {
        pluginId: token.slice(0, idx),
        buttonId: token.slice(idx + 1),
    };
}

function isSafeIconUrl(url) {
    if (typeof url !== 'string') return false;
    return /^(https?:\/\/|\/|\.\.?\/|data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,])/i.test(url.trim());
}

function createSvgIcon(pathData) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', pathData || DEFAULT_BUTTON_ICON_PATH);
    svg.appendChild(path);
    return svg;
}

function resolveTitle(meta, fallback) {
    if (meta?.titleKey && i18n?.t) {
        const translated = i18n.t(meta.titleKey);
        if (translated && translated !== meta.titleKey) {
            return translated;
        }
    }
    return meta?.title || fallback || '';
}

export class ToolbarManager {
    constructor() {
        /** @type {HTMLElement | null} */
        this.container = null;

        /** @type {string[]} 有序 Token 列表 */
        this.layoutTokens = this.#loadLayout();

        /** @type {Map<string, object>} token -> 按钮元数据（来自 manifest 或运行时绑定） */
        this.buttonMeta = new Map();

        /** @type {Map<string, { element: HTMLButtonElement, pluginId: string, buttonId: string }>} */
        this.mountedButtons = new Map();

        /** @type {Set<string>} 当前已展开的 fold:<uid> 集合 */
        this.expandedFolds = new Set();

        /** @type {Set<Function>} */
        this.subscribers = new Set();

        this.renderScheduled = false;
        this.autoButtonSeq = 0;

        this.expandedFolds = new Set();
        this.justExpandedToken = null; // 记录刚触发“展开”的 fold token
    }

    #loadLayout() {
        try {
            const raw = localStorage.getItem(STORAGE_TOOLBAR_LAYOUT_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    const valid = parsed.filter(
                        (t) => isButtonToken(t) || isSeparatorToken(t) || isFoldToken(t)
                    );
                    if (valid.length > 0) {
                        return Array.from(new Set(valid));
                    }
                }
            }
        } catch (err) {
            console.warn('[ToolbarManager] Failed to load toolbar layout:', err);
        }
        return [SYSTEM_ANCHOR_TOKEN];
    }

    #persistLayout() {
        try {
            localStorage.setItem(STORAGE_TOOLBAR_LAYOUT_KEY, JSON.stringify(this.layoutTokens));
        } catch (err) {
            console.warn('[ToolbarManager] Failed to persist toolbar layout:', err);
        }
    }

    #notifySubscribers() {
        for (const listener of Array.from(this.subscribers)) {
            try {
                listener(this.getToolbarLayout());
            } catch (err) {
                console.error('[ToolbarManager] Subscriber error:', err);
            }
        }
    }

    subscribe(listener) {
        if (typeof listener !== 'function') return () => { };
        this.subscribers.add(listener);
        return () => this.subscribers.delete(listener);
    }

    /**
     * 绑定宿主控制栏 DOM 容器
     * @param {HTMLElement} containerEl
     */
    attachContainer(containerEl) {
        this.container = containerEl;
        this.render();
    }

    /**
     * 将新发现的按钮 Token 插入到默认位置：
     * - 系统按钮：插入到 sep:system 之前（顶部系统区末尾）
     * - 普通按钮：追加到列表末尾（sep:system 之后的普通功能区末尾）
     */
    #ensureTokenInLayout(token, { isSystem = false } = {}) {
        if (this.layoutTokens.includes(token)) return false;

        if (isSystem) {
            const anchorIdx = this.layoutTokens.indexOf(SYSTEM_ANCHOR_TOKEN);
            if (anchorIdx !== -1) {
                this.layoutTokens.splice(anchorIdx, 0, token);
            } else {
                this.layoutTokens.unshift(token);
            }
        } else {
            this.layoutTokens.push(token);
        }

        this.#persistLayout();
        return true;
    }

    /**
     * 预登记插件 manifest.toolbarButtons（即使插件处于禁用或 standby 未挂载状态也能在编辑器中排序）
     */
    registerManifest(manifest, { isSystem = false } = {}) {
        if (!manifest || !manifest.id || !Array.isArray(manifest.toolbarButtons)) return;
        if (manifest.toolbarButtons.length === 0) return;

        // 静态权限校验：未声明 ui:toolbar 权限的插件禁止预注册控制栏按钮
        const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
        if (!isSystem && !perms.includes('ui:toolbar')) {
            console.warn(
                `[ToolbarManager] Plugin "${manifest.id}" declares toolbarButtons without "ui:toolbar" permission; skipped.`
            );
            return;
        }

        let changed = false;
        for (const item of manifest.toolbarButtons) {
            if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
            const buttonId = item.id.trim();
            const token = `${manifest.id}:${buttonId}`;

            this.buttonMeta.set(token, {
                token,
                pluginId: manifest.id,
                buttonId,
                title: item.title || buttonId,
                titleKey: item.titleKey || '',
                iconPath: item.iconPath || manifest.iconPath || '',
                icon: item.icon || manifest.icon || '',
                toggle: Boolean(item.toggle),
                isSystem: Boolean(isSystem),
            });

            if (this.#ensureTokenInLayout(token, { isSystem })) {
                changed = true;
            }
        }

        if (changed) {
            this.#notifySubscribers();
            this.scheduleRender();
        }
    }

    /**
     * 彻底卸载外部插件时，清理其元数据与有序列表占位（禁用或断连时不调用此方法，以保留用户排序）
     */
    unregisterPlugin(pluginId) {
        const prefix = `${pluginId}:`;
        let changed = false;

        for (const token of Array.from(this.mountedButtons.keys())) {
            if (token.startsWith(prefix)) {
                this.mountedButtons.delete(token);
                changed = true;
            }
        }
        for (const token of Array.from(this.buttonMeta.keys())) {
            if (token.startsWith(prefix)) {
                this.buttonMeta.delete(token);
                changed = true;
            }
        }

        const nextLayout = this.layoutTokens.filter((token) => !token.startsWith(prefix));
        if (nextLayout.length !== this.layoutTokens.length) {
            this.layoutTokens = nextLayout;
            this.#persistLayout();
            changed = true;
        }

        if (changed) {
            this.#notifySubscribers();
            this.scheduleRender();
        }
    }

    /**
     * 运行时绑定按钮实例与事件监听（供 ctx.ui.addButton 调用）
     */
    bindButton(pluginId, options = {}, { signal = null, isSystem = false, hasToolbarPermission = false } = {}) {
        // 1. 底层硬拦截：无 ui:toolbar 权限直接抛错，绝不渲染到控制栏
        if (!isSystem && !hasToolbarPermission) {
            const err = new Error(
                `Plugin "${pluginId}" is missing required permission "ui:toolbar" to add toolbar buttons.`
            );
            err.name = 'PluginPermissionError';
            throw err;
        }
        const rawId = typeof options.id === 'string' && options.id.trim()
            ? options.id.trim()
            : `btn-${++this.autoButtonSeq}`;
        const token = `${pluginId}:${rawId}`;
        const existingMeta = this.buttonMeta.get(token);
        // 2. 若未传图标/标题且未在 manifest.toolbarButtons 中预登记，给出明确 Warning
        if (!existingMeta && !options.iconPath && !options.icon) {
            console.warn(
                `[ToolbarManager] Button "${token}" was not found in manifest.toolbarButtons and has no iconPath; falling back to default icon.`
            );
        }

        const mergedMeta = {
            token,
            pluginId,
            buttonId: rawId,
            title: options.title || existingMeta?.title || rawId,
            titleKey: options.titleKey || existingMeta?.titleKey || '',
            iconPath: options.iconPath || existingMeta?.iconPath || DEFAULT_BUTTON_ICON_PATH,
            icon: options.icon || existingMeta?.icon || '',
            toggle: options.toggle !== undefined ? Boolean(options.toggle) : Boolean(existingMeta?.toggle),
            isSystem: existingMeta?.isSystem ?? Boolean(isSystem),
        };

        this.buttonMeta.set(token, mergedMeta);
        this.#ensureTokenInLayout(token, { isSystem: mergedMeta.isSystem });

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = rawId;
        btn.className = options.className ? `control-btn ${options.className}` : 'control-btn';
        btn.dataset.toolbarToken = token;

        const resolvedTitle = resolveTitle(mergedMeta, rawId);
        btn.title = resolvedTitle;
        btn.setAttribute('aria-label', resolvedTitle);

        if (mergedMeta.icon && isSafeIconUrl(mergedMeta.icon)) {
            const img = document.createElement('img');
            img.src = mergedMeta.icon.trim();
            img.alt = '';
            img.style.cssText = 'width:18px;height:18px;object-fit:contain;border-radius:4px;pointer-events:none;';
            btn.appendChild(img);
        } else {
            btn.appendChild(createSvgIcon(mergedMeta.iconPath));
        }

        if (typeof options.onClick === 'function') {
            btn.addEventListener('click', options.onClick, signal ? { signal } : undefined);
        }

        this.mountedButtons.set(token, {
            element: btn,
            pluginId,
            buttonId: rawId,
        });

        if (signal) {
            signal.addEventListener(
                'abort',
                () => {
                    const current = this.mountedButtons.get(token);
                    if (current && current.element === btn) {
                        this.mountedButtons.delete(token);
                        this.#notifySubscribers();
                        this.scheduleRender();
                    }
                },
                { once: true }
            );
        }

        this.#notifySubscribers();
        this.scheduleRender();
        return btn;
    }

    scheduleRender() {
        if (this.renderScheduled) return;
        this.renderScheduled = true;
        queueMicrotask(() => {
            this.renderScheduled = false;
            this.render();
        });
    }

    /**
     * 按有序列表调和渲染控制栏 DOM：
     * 1. 跳过未挂载/当前设备不兼容的按钮
     * 2. 自动合并连续分隔符、裁剪首尾分隔符
     * 3. 折叠 fold:<uid> 直到下一个 sep:* 或 fold:* 的所有按钮（若折叠区为空则隐藏折叠按钮）
     */
    render() {
        if (!this.container) return;

        const tokens = this.layoutTokens;
        const justExpandedToken = this.justExpandedToken;
        this.justExpandedToken = null;

        const fragment = document.createDocumentFragment();
        const activeFoldPairs = [];
        let hasEmittedContent = false;
        let hasTrailingFoldEnd = false;
        let pendingSepToken = null;

        const flushPendingSeparator = () => {
            if (!pendingSepToken) return;
            const sep = document.createElement('div');
            sep.className = 'control-separator';
            sep.dataset.toolbarToken = pendingSepToken;
            fragment.appendChild(sep);
            pendingSepToken = null;
        };

        let i = 0;
        while (i < tokens.length) {
            const token = tokens[i];

            if (isSeparatorToken(token)) {
                if (hasEmittedContent && !hasTrailingFoldEnd && !pendingSepToken) {
                    pendingSepToken = token;
                }
                i++;
                continue;
            }

            if (isFoldToken(token)) {
                const foldedEntries = [];
                let j = i + 1;
                while (j < tokens.length && !isSeparatorToken(tokens[j]) && !isFoldToken(tokens[j])) {
                    const mounted = this.mountedButtons.get(tokens[j]);
                    if (mounted) {
                        foldedEntries.push(mounted);
                    }
                    j++;
                }

                if (foldedEntries.length > 0) {
                    flushPendingSeparator();
                    const isExpanded = this.expandedFolds.has(token);
                    const foldBtn = document.createElement('button');
                    foldBtn.type = 'button';
                    foldBtn.className = isExpanded
                        ? 'control-btn scrmux-toolbar-fold-btn active'
                        : 'control-btn scrmux-toolbar-fold-btn';
                    foldBtn.dataset.toolbarToken = token;
                    foldBtn.setAttribute('aria-expanded', String(isExpanded));
                    foldBtn.title = isExpanded ? '收起工具栏分组' : `展开更多 (${foldedEntries.length})`;
                    foldBtn.appendChild(
                        createSvgIcon(isExpanded ? FOLD_COLLAPSE_ICON_PATH : FOLD_MORE_ICON_PATH)
                    );
                    foldBtn.addEventListener('click', () => {
                        if (this.expandedFolds.has(token)) {
                            this.expandedFolds.delete(token);
                            this.justExpandedToken = null;
                        } else {
                            this.expandedFolds.add(token);
                            this.justExpandedToken = token;
                        }
                        this.render();
                    });

                    fragment.appendChild(foldBtn);
                    if (isExpanded) {
                        const shouldAnimate = justExpandedToken === token;

                        foldedEntries.forEach((item, idx) => {
                            item.element.classList.add('scrmux-folded-item');
                            item.element.classList.toggle('is-animating', shouldAnimate);
                            if (shouldAnimate) {
                                item.element.style.setProperty('--fold-idx', String(Math.min(idx, 8)));
                            } else {
                                item.element.style.removeProperty('--fold-idx');
                            }
                            fragment.appendChild(item.element);
                        });

                        const foldEndSep = document.createElement('div');
                        foldEndSep.className = shouldAnimate
                            ? 'control-separator scrmux-toolbar-fold-end is-animating'
                            : 'control-separator scrmux-toolbar-fold-end';
                        foldEndSep.dataset.foldEnd = token;
                        foldEndSep.setAttribute('aria-hidden', 'true');
                        fragment.appendChild(foldEndSep);

                        activeFoldPairs.push({ foldBtn, foldEndSep, items: foldedEntries });
                        hasTrailingFoldEnd = true;
                    } else {
                        for (const item of foldedEntries) {
                            item.element.classList.remove('scrmux-folded-item', 'is-animating');
                            item.element.style.removeProperty('--fold-idx');
                        }
                        hasTrailingFoldEnd = false;
                    }
                    hasEmittedContent = true;
                }

                i = j;
                continue;
            }

            if (isButtonToken(token)) {
                const mounted = this.mountedButtons.get(token);
                if (mounted) {
                    mounted.element.classList.remove('scrmux-folded-item', 'is-animating');
                    mounted.element.style.removeProperty('--fold-idx');

                    flushPendingSeparator();
                    fragment.appendChild(mounted.element);
                    hasEmittedContent = true;
                    hasTrailingFoldEnd = false;
                }
            }

            i++;
        }

        this.container.replaceChildren(fragment);

        for (const { foldBtn, foldEndSep, items } of activeFoldPairs) {
            const styles = getComputedStyle(foldBtn);
            const activeColor =
                styles.borderTopColor &&
                    styles.borderTopColor !== 'rgba(0, 0, 0, 0)' &&
                    styles.borderTopColor !== 'transparent'
                    ? styles.borderTopColor
                    : styles.color;

            if (activeColor) {
                foldBtn.style.setProperty('--fold-accent', activeColor);
                foldEndSep.style.setProperty('--fold-accent', activeColor);
                for (const item of items) {
                    item.element.style.setProperty('--fold-accent', activeColor);
                }
            }
        }
    }

    // =========================================================================
    // 布局编辑器插件专用读写 API（受 'ui:toolbar-layout' 权限保护）
    // =========================================================================

    getToolbarLayout() {
        return this.layoutTokens.map((token) => {
            if (isSeparatorToken(token)) {
                return { token, kind: 'separator' };
            }
            if (isFoldToken(token)) {
                return { token, kind: 'fold', expanded: this.expandedFolds.has(token) };
            }
            const { pluginId, buttonId } = parseButtonToken(token);
            const meta = this.buttonMeta.get(token);
            return {
                token,
                kind: 'button',
                pluginId,
                buttonId,
                title: resolveTitle(meta, buttonId),
                iconPath: meta?.iconPath || DEFAULT_BUTTON_ICON_PATH,
                icon: meta?.icon || '',
                toggle: Boolean(meta?.toggle),
                isSystem: Boolean(meta?.isSystem),
                mounted: this.mountedButtons.has(token),
                registered: Boolean(meta),
            };
        });
    }

    setToolbarLayout(nextTokens) {
        if (!Array.isArray(nextTokens)) {
            throw new TypeError('setToolbarLayout() expects an array of toolbar tokens.');
        }

        const deduped = [];
        const seen = new Set();
        for (const raw of nextTokens) {
            if (typeof raw !== 'string') continue;
            const token = raw.trim();
            if (!token || seen.has(token)) continue;
            if (isButtonToken(token) || isSeparatorToken(token) || isFoldToken(token)) {
                seen.add(token);
                deduped.push(token);
            }
        }

        // 确保系统锚点始终存在，防止异常同步数据导致系统按钮无处归位
        if (!seen.has(SYSTEM_ANCHOR_TOKEN)) {
            seen.add(SYSTEM_ANCHOR_TOKEN);
            deduped.unshift(SYSTEM_ANCHOR_TOKEN);
        }

        // 防丢失兜底：系统按钮补回 sep:system 之前，普通按钮补回列表末尾
        for (const [token, meta] of this.buttonMeta) {
            if (seen.has(token)) continue;
            seen.add(token);
            if (meta.isSystem) {
                const anchorIdx = deduped.indexOf(SYSTEM_ANCHOR_TOKEN);
                if (anchorIdx !== -1) {
                    deduped.splice(anchorIdx, 0, token);
                } else {
                    deduped.unshift(token);
                }
            } else {
                deduped.push(token);
            }
        }

        // 归一化后若与当前序列一致，跳过存储写入与 DOM 重绘
        if (
            Array.isArray(this.layoutTokens) &&
            this.layoutTokens.length === deduped.length &&
            this.layoutTokens.every((token, idx) => token === deduped[idx])
        ) {
            return;
        }

        this.layoutTokens = deduped;
        this.#persistLayout();
        this.#notifySubscribers();
        this.render();
    }

    resetToolbarLayout() {
        const regularTokens = [];
        const systemTokens = [];

        for (const [token, meta] of this.buttonMeta) {
            if (meta.isSystem) {
                systemTokens.push(token);
            } else {
                regularTokens.push(token);
            }
        }

        this.expandedFolds.clear();
        this.layoutTokens = [...systemTokens, SYSTEM_ANCHOR_TOKEN, ...regularTokens];
        this.#persistLayout();
        this.#notifySubscribers();
        this.render();
    }
}

export const toolbarManager = new ToolbarManager();