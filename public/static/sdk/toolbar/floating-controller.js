// /static/sdk/toolbar/floating-controller.js

const DEFAULT_POS_STORAGE_KEY = 'scrmux.toolbar.floating_pos';
const DEFAULT_EDGE_MARGIN = 12;
const DEFAULT_DRAG_THRESHOLD = 5;

/**
 * 浮动工具栏窗口控制器（负责拖拽、吸附、自动方向切换、视口边界约束与主题 Chrome 插槽）
 */
export class ToolbarFloatingController {
    /**
     * @param {{
     *   storage?: Storage | null,
     *   storageKey?: string,
     *   edgeMargin?: number,
     *   dragThreshold?: number,
     * }} [options]
     */
    constructor(options = {}) {
        this.storage = options.storage !== undefined
            ? options.storage
            : (typeof localStorage !== 'undefined' ? localStorage : null);
        this.storageKey = options.storageKey ?? DEFAULT_POS_STORAGE_KEY;
        this.edgeMargin = options.edgeMargin ?? DEFAULT_EDGE_MARGIN;
        this.dragThreshold = options.dragThreshold ?? DEFAULT_DRAG_THRESHOLD;

        /** @type {HTMLElement | null} */
        this.container = null;
        /** @type {HTMLElement | null} */
        this.itemsEl = null;
        /** @type {AbortController | null} */
        this.abortController = null;
        /** @type {Map<string, Set<Function>>} */
        this.eventListeners = new Map();

        this.state = {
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

        this.#restoreState();
    }

    /**
     * 绑定浮动容器与内部按钮承载层
     * @param {HTMLElement} containerEl
     * @param {HTMLElement} itemsEl
     */
    attach(containerEl, itemsEl) {
        if (this.abortController) {
            this.abortController.abort();
        }
        this.abortController = new AbortController();
        const { signal } = this.abortController;

        this.container = containerEl;
        this.itemsEl = itemsEl;
        this.container.dataset.anchor = this.state.anchor || 'free';
        this.container.dataset.orientation = this.state.orientation;

        this.#bindInputIsolation(signal);
        this.#bindDragAndSnap(signal);
        this.#bindViewportClamp(signal);

        requestAnimationFrame(() => this.reposition());
    }

    detach() {
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        this.container = null;
        this.itemsEl = null;
    }

    getFloatingState() {
        const rect = this.container?.getBoundingClientRect();
        return {
            anchor: this.state.anchor,
            orientation: this.state.orientation,
            x: this.state.x,
            y: this.state.y,
            width: rect?.width || 0,
            height: rect?.height || 0,
            draggable: this.state.draggable,
        };
    }

    setOrientation(orientation) {
        if (orientation !== 'vertical' && orientation !== 'horizontal') return;
        if (this.state.orientation === orientation) return;
        this.state.orientation = orientation;
        if (this.container) {
            this.container.dataset.orientation = orientation;
        }
        this.reposition();
        this.#emitEvent('orientationchange', this.getFloatingState());
    }

    setAnchor(anchor, offsetRatio = this.state.offsetRatio) {
        if (!['right', 'left', 'top', 'bottom'].includes(anchor)) return;
        this.state.anchor = anchor;
        this.state.offsetRatio = Math.max(0, Math.min(1, offsetRatio));

        if (this.state.autoOrientation) {
            const nextOri = anchor === 'top' || anchor === 'bottom' ? 'horizontal' : 'vertical';
            if (this.state.orientation !== nextOri) {
                this.state.orientation = nextOri;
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
        this.#saveState();
    }

    setPosition({ x, y }) {
        if (typeof x !== 'number' || typeof y !== 'number') return;
        this.state.anchor = null;
        if (this.container) {
            this.container.dataset.anchor = 'free';
        }
        this.#applyClampedCoords(x, y);
        this.#saveState();
    }

    setDraggable(enabled, options = {}) {
        this.state.draggable = Boolean(enabled);
        if (typeof options.snap === 'boolean') {
            this.state.snap = options.snap;
        }
        if (typeof options.autoOrientation === 'boolean') {
            this.state.autoOrientation = options.autoOrientation;
        }
        if ('handleSelector' in options) {
            this.state.handleSelector = options.handleSelector || null;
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
        const set = this.eventListeners.get(event);
        set.add(handler);
        return () => {
            set.delete(handler);
            if (set.size === 0) {
                this.eventListeners.delete(event);
            }
        };
    }

    reposition() {
        if (!this.container) return;
        const margin = this.edgeMargin;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const rect = this.container.getBoundingClientRect();
        const w = rect.width || 48;
        const h = rect.height || 200;

        let targetX = this.state.x;
        let targetY = this.state.y;

        if (this.state.anchor === 'right') {
            targetX = vw - w - margin;
            targetY = margin + Math.max(0, vh - h - margin * 2) * this.state.offsetRatio;
        } else if (this.state.anchor === 'left') {
            targetX = margin;
            targetY = margin + Math.max(0, vh - h - margin * 2) * this.state.offsetRatio;
        } else if (this.state.anchor === 'top') {
            targetX = margin + Math.max(0, vw - w - margin * 2) * this.state.offsetRatio;
            targetY = margin;
        } else if (this.state.anchor === 'bottom') {
            targetX = margin + Math.max(0, vw - w - margin * 2) * this.state.offsetRatio;
            targetY = vh - h - margin;
        }

        this.#applyClampedCoords(targetX, targetY);
    }

    #applyClampedCoords(rawX, rawY) {
        if (!this.container) return;
        const margin = this.edgeMargin;
        const rect = this.container.getBoundingClientRect();
        const maxX = Math.max(margin, window.innerWidth - (rect.width || 48) - margin);
        const maxY = Math.max(margin, window.innerHeight - (rect.height || 48) - margin);

        this.state.x = Math.round(Math.max(margin, Math.min(maxX, rawX)));
        this.state.y = Math.round(Math.max(margin, Math.min(maxY, rawY)));
        this.container.style.transform = `translate3d(${this.state.x}px, ${this.state.y}px, 0)`;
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
                if (!this.state.draggable) return;
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                if (
                    this.state.handleSelector &&
                    !e.target.closest(this.state.handleSelector)
                ) {
                    return;
                }

                pointerId = e.pointerId;
                startClientX = e.clientX;
                startClientY = e.clientY;
                originX = this.state.x;
                originY = this.state.y;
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
                    if (Math.hypot(dx, dy) < this.dragThreshold) return;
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

            if (this.state.snap) {
                this.#snapToNearestEdge();
            } else {
                this.state.anchor = null;
                this.container.dataset.anchor = 'free';
                this.#saveState();
            }
        };

        this.container.addEventListener('pointerup', endDrag, { signal });
        this.container.addEventListener('pointercancel', endDrag, { signal });
    }

    #snapToNearestEdge() {
        const margin = this.edgeMargin;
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
        if (this.state.autoOrientation) {
            const nextOri = nearest === 'top' || nearest === 'bottom' ? 'horizontal' : 'vertical';
            if (this.state.orientation !== nextOri) {
                this.state.orientation = nextOri;
                this.container.dataset.orientation = nextOri;
                this.#emitEvent('orientationchange', this.getFloatingState());
            }
        }

        const updatedRect = this.container.getBoundingClientRect();
        let ratio = 0.5;
        if (nearest === 'left' || nearest === 'right') {
            const span = Math.max(1, vh - updatedRect.height - margin * 2);
            ratio = (this.state.y - margin) / span;
        } else {
            const span = Math.max(1, vw - updatedRect.width - margin * 2);
            ratio = (this.state.x - margin) / span;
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

    #restoreState() {
        if (!this.storage) return;
        try {
            const raw = this.storage.getItem(this.storageKey);
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (['right', 'left', 'top', 'bottom', null].includes(saved.anchor)) {
                this.state.anchor = saved.anchor;
            }
            if (saved.orientation === 'vertical' || saved.orientation === 'horizontal') {
                this.state.orientation = saved.orientation;
            }
            if (typeof saved.offsetRatio === 'number' && Number.isFinite(saved.offsetRatio)) {
                this.state.offsetRatio = Math.max(0, Math.min(1, saved.offsetRatio));
            }
            if (typeof saved.x === 'number' && Number.isFinite(saved.x)) {
                this.state.x = saved.x;
            }
            if (typeof saved.y === 'number' && Number.isFinite(saved.y)) {
                this.state.y = saved.y;
            }
        } catch {
            // 忽略损坏的本地缓存
        }
    }

    #saveState() {
        if (!this.storage) return;
        try {
            this.storage.setItem(
                this.storageKey,
                JSON.stringify({
                    anchor: this.state.anchor,
                    orientation: this.state.orientation,
                    offsetRatio: this.state.offsetRatio,
                    x: this.state.x,
                    y: this.state.y,
                })
            );
        } catch {
            // 忽略无痕模式或存储配额限制
        }
    }

    #emitEvent(event, payload) {
        const set = this.eventListeners.get(event);
        if (!set || set.size === 0) return;
        for (const fn of Array.from(set)) {
            try {
                fn(payload);
            } catch (err) {
                console.error(`[ToolbarFloatingController] Event "${event}" listener error:`, err);
            }
        }
    }
}