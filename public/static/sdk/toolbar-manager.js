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

const POS_STORAGE_KEY = 'scrmux.toolbar.floating_pos';
const EDGE_MARGIN = 12;
const DRAG_THRESHOLD = 5;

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

        /** @type {HTMLElement | null} 按钮列表内部承载层，与主题 chrome 装饰节点隔离 */
        this.itemsEl = null;

        /** @type {AbortController | null} */
        this.containerAbort = null;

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

        /** @type {Map<string, Set<Function>>} 浮动状态事件监听器 */
        this.eventListeners = new Map();

        this.renderScheduled = false;
        this.autoButtonSeq = 0;
        this.justExpandedToken = null; // 记录刚触发“展开”的 fold token

        this.floatingState = {
            anchor: 'right',          // 'right' | 'left' | 'top' | 'bottom' | null
            orientation: 'vertical',  // 'vertical' | 'horizontal'
            offsetRatio: 0.5,         // 沿贴靠边缘的相对比例 (0 ~ 1)
            x: 0,
            y: 0,
            draggable: true,
            snap: true,
            autoOrientation: true,
            handleSelector: null,
        };

        this.#restoreFloatingState();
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
     * 绑定宿主控制栏 DOM 容器（作为独立浮动 HUD 挂载）
     * @param {HTMLElement} containerEl
     */
    attachContainer(containerEl) {
        if (this.containerAbort) {
            this.containerAbort.abort();
        }
        this.containerAbort = new AbortController();
        const { signal } = this.containerAbort;

        this.container = containerEl;
        this.container.dataset.anchor = this.floatingState.anchor || 'free';
        this.container.dataset.orientation = this.floatingState.orientation;

        this.itemsEl = document.createElement('div');
        this.itemsEl.className = 'scrmux-tb-items';
        this.container.replaceChildren(this.itemsEl);

        this.#bindInputIsolation(signal);
        this.#bindDragAndSnap(signal);
        this.#bindViewportClamp(signal);

        this.render();
        requestAnimationFrame(() => this.reposition());
    }

    // =========================================================================
    // 浮动定位、吸附与主题装饰 API（供 SDK 代理封装暴露）
    // =========================================================================

    getFloatingState() {
        const rect = this.container?.getBoundingClientRect();
        return {
            anchor: this.floatingState.anchor,
            orientation: this.floatingState.orientation,
            x: this.floatingState.x,
            y: this.floatingState.y,
            width: rect?.width || 0,
            height: rect?.height || 0,
            draggable: this.floatingState.draggable,
        };
    }

    setOrientation(orientation) {
        if (orientation !== 'vertical' && orientation !== 'horizontal') return;
        if (this.floatingState.orientation === orientation) return;
        this.floatingState.orientation = orientation;
        if (this.container) {
            this.container.dataset.orientation = orientation;
        }
        this.reposition();
        this.#emitEvent('orientationchange', this.getFloatingState());
    }

    setAnchor(anchor, offsetRatio = this.floatingState.offsetRatio) {
        if (!['right', 'left', 'top', 'bottom'].includes(anchor)) return;
        this.floatingState.anchor = anchor;
        this.floatingState.offsetRatio = Math.max(0, Math.min(1, offsetRatio));

        if (this.floatingState.autoOrientation) {
            const nextOri = anchor === 'top' || anchor === 'bottom' ? 'horizontal' : 'vertical';
            if (this.floatingState.orientation !== nextOri) {
                this.floatingState.orientation = nextOri;
                if (this.container) {
                    this.container.dataset.orientation = nextOri;
                }
                this.#emitEvent('orientationchange', this.getFloatingState());
            }
        }

        if (this.container) {
            this.container.dataset.anchor = anchor;
        }
        this.reposition();
        this.#saveFloatingState();
    }

    setPosition({ x, y }) {
        if (typeof x !== 'number' || typeof y !== 'number') return;
        this.floatingState.anchor = null;
        if (this.container) {
            this.container.dataset.anchor = 'free';
        }
        this.#applyClampedCoords(x, y);
        this.#saveFloatingState();
    }

    setDraggable(enabled, options = {}) {
        this.floatingState.draggable = Boolean(enabled);
        if (typeof options.snap === 'boolean') {
            this.floatingState.snap = options.snap;
        }
        if (typeof options.autoOrientation === 'boolean') {
            this.floatingState.autoOrientation = options.autoOrientation;
        }
        if ('handleSelector' in options) {
            this.floatingState.handleSelector = options.handleSelector || null;
        }
    }

    addChrome(element, slot = 'before') {
        if (!this.container || !this.itemsEl || !(element instanceof Element)) {
            return () => { };
        }
        element.setAttribute('data-tb-chrome-slot', slot);
        if (slot === 'backdrop' && 'style' in element) {
            element.style.position = 'absolute';
            element.style.inset = '0';
            element.style.zIndex = '0';
            element.style.pointerEvents = 'none';
            this.container.insertBefore(element, this.container.firstChild);
        } else if (slot === 'after') {
            this.container.appendChild(element);
        } else {
            this.container.insertBefore(element, this.itemsEl);
        }
        this.reposition();
        return () => {
            element.remove();
            this.reposition();
        };
    }

    on(event, handler) {
        if (typeof handler !== 'function') return () => { };
        if (!this.eventListeners.has(event)) {
            this.eventListeners.set(event, new Set());
        }
        this.eventListeners.get(event).add(handler);
        return () => this.eventListeners.get(event)?.delete(handler);
    }

    reposition() {
        if (!this.container) return;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const rect = this.container.getBoundingClientRect();
        const w = rect.width || 48;
        const h = rect.height || 200;

        let targetX = this.floatingState.x;
        let targetY = this.floatingState.y;

        if (this.floatingState.anchor === 'right') {
            targetX = vw - w - EDGE_MARGIN;
            targetY = EDGE_MARGIN + Math.max(0, vh - h - EDGE_MARGIN * 2) * this.floatingState.offsetRatio;
        } else if (this.floatingState.anchor === 'left') {
            targetX = EDGE_MARGIN;
            targetY = EDGE_MARGIN + Math.max(0, vh - h - EDGE_MARGIN * 2) * this.floatingState.offsetRatio;
        } else if (this.floatingState.anchor === 'top') {
            targetX = EDGE_MARGIN + Math.max(0, vw - w - EDGE_MARGIN * 2) * this.floatingState.offsetRatio;
            targetY = EDGE_MARGIN;
        } else if (this.floatingState.anchor === 'bottom') {
            targetX = EDGE_MARGIN + Math.max(0, vw - w - EDGE_MARGIN * 2) * this.floatingState.offsetRatio;
            targetY = vh - h - EDGE_MARGIN;
        }

        this.#applyClampedCoords(targetX, targetY);
    }

    #applyClampedCoords(rawX, rawY) {
        if (!this.container) return;
        const rect = this.container.getBoundingClientRect();
        const maxX = Math.max(EDGE_MARGIN, window.innerWidth - (rect.width || 48) - EDGE_MARGIN);
        const maxY = Math.max(EDGE_MARGIN, window.innerHeight - (rect.height || 48) - EDGE_MARGIN);

        this.floatingState.x = Math.round(Math.max(EDGE_MARGIN, Math.min(maxX, rawX)));
        this.floatingState.y = Math.round(Math.max(EDGE_MARGIN, Math.min(maxY, rawY)));
        this.container.style.transform = `translate3d(${this.floatingState.x}px, ${this.floatingState.y}px, 0)`;
    }

    #bindInputIsolation(signal) {
        for (const evt of ['pointerdown', 'wheel', 'touchstart']) {
            this.container.addEventListener(evt, (e) => e.stopPropagation(), { signal });
        }
    }

    #bindDragAndSnap(signal) {
        let pointerId = null;
        let startClientX = 0;
        let startClientY = 0;
        let originX = 0;
        let originY = 0;
        let hasDragged = false;
        let suppressNextClick = false;

        // 拖拽发生后，在捕获阶段吞掉紧随其后的 click，防止松手误触按钮
        this.container.addEventListener(
            'click',
            (e) => {
                if (suppressNextClick) {
                    suppressNextClick = false;
                    e.preventDefault();
                    e.stopPropagation();
                }
            },
            { capture: true, signal }
        );

        this.container.addEventListener(
            'pointerdown',
            (e) => {
                if (!this.floatingState.draggable) return;
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                if (
                    this.floatingState.handleSelector &&
                    !e.target.closest(this.floatingState.handleSelector)
                ) {
                    return;
                }

                pointerId = e.pointerId;
                startClientX = e.clientX;
                startClientY = e.clientY;
                originX = this.floatingState.x;
                originY = this.floatingState.y;
                hasDragged = false;
            },
            { signal }
        );

        this.container.addEventListener(
            'pointermove',
            (e) => {
                if (e.pointerId !== pointerId) return;
                const dx = e.clientX - startClientX;
                const dy = e.clientY - startClientY;

                if (!hasDragged) {
                    if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
                    hasDragged = true;
                    this.container.classList.add('is-dragging');
                    this.container.setPointerCapture(pointerId);
                }

                this.#applyClampedCoords(originX + dx, originY + dy);
                this.#emitEvent('move', this.getFloatingState());
            },
            { signal }
        );

        const endDrag = (e) => {
            if (e.pointerId !== pointerId) return;
            if (this.container.hasPointerCapture(pointerId)) {
                this.container.releasePointerCapture(pointerId);
            }
            pointerId = null;
            this.container.classList.remove('is-dragging');

            if (!hasDragged) return;
            suppressNextClick = true;
            requestAnimationFrame(() => {
                suppressNextClick = false;
            });

            if (this.floatingState.snap) {
                this.#snapToNearestEdge();
            } else {
                this.floatingState.anchor = null;
                this.container.dataset.anchor = 'free';
                this.#saveFloatingState();
            }
        };

        this.container.addEventListener('pointerup', endDrag, { signal });
        this.container.addEventListener('pointercancel', endDrag, { signal });
    }

    #snapToNearestEdge() {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const rect = this.container.getBoundingClientRect();

        const distances = [
            { edge: 'left', dist: rect.left },
            { edge: 'right', dist: vw - rect.right },
            { edge: 'top', dist: rect.top },
            { edge: 'bottom', dist: vh - rect.bottom },
        ];
        distances.sort((a, b) => a.dist - b.dist);
        const nearest = distances[0].edge;

        // 先切换横竖方向，再按新尺寸计算沿边比例
        if (this.floatingState.autoOrientation) {
            const nextOri = nearest === 'top' || nearest === 'bottom' ? 'horizontal' : 'vertical';
            if (this.floatingState.orientation !== nextOri) {
                this.floatingState.orientation = nextOri;
                this.container.dataset.orientation = nextOri;
                this.#emitEvent('orientationchange', this.getFloatingState());
            }
        }

        const updatedRect = this.container.getBoundingClientRect();
        let ratio = 0.5;
        if (nearest === 'left' || nearest === 'right') {
            const span = Math.max(1, vh - updatedRect.height - EDGE_MARGIN * 2);
            ratio = (this.floatingState.y - EDGE_MARGIN) / span;
        } else {
            const span = Math.max(1, vw - updatedRect.width - EDGE_MARGIN * 2);
            ratio = (this.floatingState.x - EDGE_MARGIN) / span;
        }

        this.setAnchor(nearest, ratio);
        this.#emitEvent('snap', this.getFloatingState());
    }

    #bindViewportClamp(signal) {
        window.addEventListener('resize', () => this.reposition(), { signal });

        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => {
                this.reposition();
                this.#emitEvent('resize', this.getFloatingState());
            });
            ro.observe(this.container);
            signal.addEventListener('abort', () => ro.disconnect(), { once: true });
        }
    }

    #restoreFloatingState() {
        try {
            const raw = localStorage.getItem(POS_STORAGE_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (['right', 'left', 'top', 'bottom', null].includes(saved.anchor)) {
                this.floatingState.anchor = saved.anchor;
            }
            if (saved.orientation === 'vertical' || saved.orientation === 'horizontal') {
                this.floatingState.orientation = saved.orientation;
            }
            if (typeof saved.offsetRatio === 'number' && Number.isFinite(saved.offsetRatio)) {
                this.floatingState.offsetRatio = Math.max(0, Math.min(1, saved.offsetRatio));
            }
            if (typeof saved.x === 'number' && Number.isFinite(saved.x)) {
                this.floatingState.x = saved.x;
            }
            if (typeof saved.y === 'number' && Number.isFinite(saved.y)) {
                this.floatingState.y = saved.y;
            }
        } catch {
            // 忽略损坏的本地缓存
        }
    }

    #saveFloatingState() {
        try {
            localStorage.setItem(
                POS_STORAGE_KEY,
                JSON.stringify({
                    anchor: this.floatingState.anchor,
                    orientation: this.floatingState.orientation,
                    offsetRatio: this.floatingState.offsetRatio,
                    x: this.floatingState.x,
                    y: this.floatingState.y,
                })
            );
        } catch {
            // 忽略无痕模式或存储配额限制
        }
    }

    #emitEvent(event, payload) {
        const set = this.eventListeners.get(event);
        if (!set) return;
        for (const fn of Array.from(set)) {
            try {
                fn(payload);
            } catch (err) {
                console.error(`[ToolbarManager] Event "${event}" listener error:`, err);
            }
        }
    }

    // =========================================================================
    // 按钮注册、生命周期与排序渲染逻辑
    // =========================================================================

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

    registerManifest(manifest, { isSystem = false } = {}) {
        if (!manifest || !manifest.id || !Array.isArray(manifest.toolbarButtons)) return;
        if (manifest.toolbarButtons.length === 0) return;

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

    bindButton(pluginId, options = {}, { signal = null, isSystem = false, hasToolbarPermission = false } = {}) {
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
        btn.className = options.className
            ? `scrmux-tb-btn ${options.className}`
            : 'scrmux-tb-btn';
        btn.dataset.toolbarToken = token;

        const resolvedTitle = resolveTitle(mergedMeta, rawId);
        btn.title = resolvedTitle;
        btn.setAttribute('aria-label', resolvedTitle);

        if (mergedMeta.icon && isSafeIconUrl(mergedMeta.icon)) {
            const img = document.createElement('img');
            img.src = mergedMeta.icon.trim();
            img.alt = '';
            img.style.cssText =
                'width:var(--scrmux-tb-icon-size, 18px);height:var(--scrmux-tb-icon-size, 18px);object-fit:contain;border-radius:4px;pointer-events:none;';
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

    render() {
        if (!this.container || !this.itemsEl) return;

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
            sep.className = 'scrmux-tb-sep';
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
                        ? 'scrmux-tb-btn scrmux-tb-fold-btn is-active'
                        : 'scrmux-tb-btn scrmux-tb-fold-btn';
                    foldBtn.dataset.toolbarToken = token;
                    foldBtn.setAttribute('aria-expanded', String(isExpanded));
                    foldBtn.title = isExpanded ? 'Collapse' : `Expand (${foldedEntries.length})`;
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
                            item.element.classList.add('scrmux-tb-fold-item');
                            item.element.classList.toggle('is-animating', shouldAnimate);
                            if (shouldAnimate) {
                                item.element.style.setProperty('--scrmux-tb-fold-idx', String(Math.min(idx, 8)));
                            } else {
                                item.element.style.removeProperty('--scrmux-tb-fold-idx');
                            }
                            fragment.appendChild(item.element);
                        });

                        const foldEndSep = document.createElement('div');
                        foldEndSep.className = shouldAnimate
                            ? 'scrmux-tb-sep scrmux-tb-fold-end is-animating'
                            : 'scrmux-tb-sep scrmux-tb-fold-end';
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

        // 仅更新内部按钮承载层，保留主题插件挂载在 container 下的 chrome 装饰元素
        this.itemsEl.replaceChildren(fragment);

        for (const { foldBtn, foldEndSep, items } of activeFoldPairs) {
            const styles = getComputedStyle(foldBtn);
            const activeColor =
                styles.borderTopColor &&
                    styles.borderTopColor !== 'rgba(0, 0, 0, 0)' &&
                    styles.borderTopColor !== 'transparent'
                    ? styles.borderTopColor
                    : styles.color;

            if (activeColor) {
                foldBtn.style.setProperty('--scrmux-tb-fold-accent', activeColor);
                foldEndSep.style.setProperty('--scrmux-tb-fold-accent', activeColor);
                for (const item of items) {
                    item.element.style.setProperty('--scrmux-tb-fold-accent', activeColor);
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

        if (!seen.has(SYSTEM_ANCHOR_TOKEN)) {
            seen.add(SYSTEM_ANCHOR_TOKEN);
            deduped.unshift(SYSTEM_ANCHOR_TOKEN);
        }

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