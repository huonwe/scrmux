// /static/builtin/theme-default.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const CSS_URL = new URL('./theme-default.css', import.meta.url).href;

const DEFAULT_TOOLBAR_VARS = Object.freeze({
    bg: 'rgba(24, 24, 28, 0.84)',
    backdrop: 'blur(12px)',
    border: '1px solid rgba(255, 255, 255, 0.14)',
    radius: '14px',
    shadow: '0 8px 28px rgba(0, 0, 0, 0.36)',
    padding: '6px',
    gap: '6px',
    'btn-size': '36px',
    'icon-size': '18px',
    'btn-bg': 'transparent',
    'btn-border': '1px solid transparent',
    'btn-color': 'rgba(255, 255, 255, 0.88)',
    'btn-hover-bg': 'rgba(255, 255, 255, 0.12)',
    'btn-active-bg': '#3b82f6',
    'btn-active-color': '#ffffff',
    'sep-color': 'rgba(255, 255, 255, 0.16)',
});

function createSideRail(side) {
    const rail = document.createElement('div');
    rail.className = `scrmux-theme-default-rail ${side}`;

    const topLine = document.createElement('span');
    topLine.className = 'scrmux-theme-default-rail-line top';

    const node = document.createElement('span');
    node.className = 'scrmux-theme-default-rail-node';

    const bottomLine = document.createElement('span');
    bottomLine.className = 'scrmux-theme-default-rail-line bottom';

    rail.append(topLine, node, bottomLine);
    return rail;
}

export default definePlugin({
    id: 'scrmux.builtin.theme-default',
    name: 'Default Theme',
    version: '1.1.0',
    description: 'Default NOW LOADING, NO SIGNAL overlay and floating toolbar theme.',
    author: 'scrmux',
    scope: 'global',
    permissions: [PERMISSIONS.UI_OVERLAY, PERMISSIONS.UI_TOOLBAR],
    exclusiveSlots: ['status-overlay', 'toolbar-theme'],

    setup(ctx) {
        const styleLink = ctx.ui.injectStyleUrl(CSS_URL);
        styleLink.disabled = true;

        // =====================================================================
        // 1. 全屏状态遮罩层（status-overlay 槽位）
        // =====================================================================
        const layer = ctx.ui.createOverlay('scrmux-theme-default-overlay scrmux-status-layer is-hidden');
        layer.style.cssText = '';

        const card = document.createElement('div');
        card.className = 'scrmux-theme-default-card scrmux-status-card';

        const bars = document.createElement('div');
        bars.className = 'scrmux-theme-default-bars scrmux-signal-bars';
        bars.innerHTML = '<span></span><span></span><span></span><span></span>';

        const titleEl = document.createElement('div');
        titleEl.className = 'scrmux-theme-default-title scrmux-status-title';
        const titleText = document.createElement('span');
        const cursor = document.createElement('span');
        cursor.className = 'scrmux-theme-default-cursor scrmux-status-cursor';
        titleEl.append(titleText, cursor);

        const subEl = document.createElement('div');
        subEl.className = 'scrmux-theme-default-sub scrmux-status-sub';

        const actions = document.createElement('div');
        actions.className = 'scrmux-theme-default-actions scrmux-status-actions';
        actions.hidden = true;

        const reloadBtn = document.createElement('button');
        reloadBtn.type = 'button';
        reloadBtn.className = 'scrmux-theme-default-btn scrmux-status-btn';
        reloadBtn.textContent = 'RECONNECT';
        reloadBtn.addEventListener(
            'click',
            () => {
                window.location.reload();
            },
            { signal: ctx.signal }
        );
        actions.appendChild(reloadBtn);

        card.append(bars, titleEl, subEl, actions);
        layer.appendChild(card);

        // =====================================================================
        // 2. 推流画布外框与两侧监视器标尺层（严格位于 canvas 外部留白区）
        // =====================================================================
        const frameLayer = ctx.ui.createOverlay('scrmux-theme-default-frame-layer is-hidden');
        frameLayer.style.cssText = '';

        const frameBox = document.createElement('div');
        frameBox.className = 'scrmux-theme-default-frame-box';
        frameBox.append(createSideRail('left'), createSideRail('right'));
        frameLayer.appendChild(frameBox);

        let overlaySlotActive = false;
        let toolbarSlotActive = false;
        let isUnmounting = false;
        let lastBoundsKey = '';

        const syncStyleEnabled = () => {
            styleLink.disabled = !overlaySlotActive && !toolbarSlotActive;
        };

        function updateVideoFrame() {
            const state = ctx.session.getState()?.state || 'idle';
            if (!overlaySlotActive || state !== 'streaming') {
                frameLayer.classList.add('is-hidden');
                lastBoundsKey = '';
                return;
            }

            const container = ctx.screen.getContainer();
            const res = ctx.screen.getVideoResolution();
            if (!container || !res?.width || !res?.height) {
                frameLayer.classList.add('is-hidden');
                return;
            }

            const rect = container.getBoundingClientRect();
            if (!rect.width || !rect.height) return;

            const containerRatio = rect.width / rect.height;
            const videoRatio = res.width / res.height;

            let renderW;
            let renderH;
            if (videoRatio > containerRatio) {
                renderW = rect.width;
                renderH = rect.width / videoRatio;
            } else {
                renderH = rect.height;
                renderW = rect.height * videoRatio;
            }

            const offsetX = Math.max(0, (rect.width - renderW) / 2);
            const offsetY = Math.max(0, (rect.height - renderH) / 2);
            const key = `${Math.round(offsetX)}:${Math.round(offsetY)}:${Math.round(renderW)}:${Math.round(renderH)}`;

            if (key !== lastBoundsKey) {
                lastBoundsKey = key;
                frameBox.style.left = `${offsetX}px`;
                frameBox.style.top = `${offsetY}px`;
                frameBox.style.width = `${renderW}px`;
                frameBox.style.height = `${renderH}px`;
                frameBox.dataset.hasSideRail = offsetX >= 44 ? 'true' : 'false';
            }

            frameLayer.classList.remove('is-hidden');
        }

        function renderSnapshot(snapshot) {
            if (!overlaySlotActive) {
                layer.classList.add('is-hidden');
                frameLayer.classList.add('is-hidden');
                return;
            }

            const state = snapshot?.state || 'idle';
            const detail = snapshot?.detail || null;
            layer.dataset.state = state;

            if (state === 'streaming') {
                layer.classList.add('is-hidden');
                updateVideoFrame();
                return;
            }

            frameLayer.classList.add('is-hidden');

            if (state === 'idle') {
                layer.classList.add('is-hidden');
                return;
            }

            layer.classList.remove('is-hidden');

            if (state === 'loading') {
                titleText.textContent = 'NOW LOADING...';
                subEl.textContent = detail?.deviceUuid
                    ? `ESTABLISHING STREAM (${detail.deviceUuid.slice(0, 8)})`
                    : 'NEGOTIATING REMOTE SESSION';
                actions.hidden = true;
            } else if (state === 'no-signal') {
                if (ctx.screen.isPointerLocked()) {
                    ctx.screen.exitPointerLock();
                }
                titleText.textContent = 'NO SIGNAL';
                if (detail?.message) {
                    subEl.textContent = detail.message;
                } else if (detail?.code) {
                    subEl.textContent = `REMOTE STREAM DISCONNECTED (CODE ${detail.code})`;
                } else {
                    subEl.textContent = 'CONNECTION CLOSED OR HOST UNREACHABLE';
                }
                actions.hidden = false;
            } else {
                titleText.textContent = 'STANDBY';
                subEl.textContent = 'WAITING FOR SESSION INITIALIZATION';
                actions.hidden = true;
            }
        }

        const overlayMode = ctx.input.registerMode(
            'default',
            {
                onActivate() {
                    overlaySlotActive = true;
                    syncStyleEnabled();
                    document.documentElement.classList.add('scrmux-theme-default-page');
                    renderSnapshot(ctx.session.getState());
                },
                onDeactivate() {
                    overlaySlotActive = false;
                    document.documentElement.classList.remove('scrmux-theme-default-page');
                    layer.classList.add('is-hidden');
                    frameLayer.classList.add('is-hidden');
                    syncStyleEnabled();
                },
            },
            'status-overlay'
        );

        if (!ctx.input.getActiveMode('status-overlay')) {
            overlayMode.activate();
        }

        ctx.input.onSlotChange('status-overlay', (activeFullId) => {
            if (!activeFullId && !isUnmounting) {
                overlayMode.activate();
            }
        });

        // =====================================================================
        // 3. 默认浮动工具栏主题（toolbar-theme 槽位）
        // =====================================================================
        const toolbarMode = ctx.input.registerMode(
            'default',
            {
                onActivate() {
                    toolbarSlotActive = true;
                    syncStyleEnabled();
                    ctx.ui.toolbar.addClass('scrmux-theme-default-toolbar');
                    ctx.ui.toolbar.setVars(DEFAULT_TOOLBAR_VARS);
                },
                onDeactivate() {
                    toolbarSlotActive = false;
                    ctx.ui.toolbar.removeClass('scrmux-theme-default-toolbar');
                    const clearVars = Object.fromEntries(
                        Object.keys(DEFAULT_TOOLBAR_VARS).map((k) => [k, null])
                    );
                    ctx.ui.toolbar.setVars(clearVars);
                    syncStyleEnabled();
                },
            },
            'toolbar-theme'
        );

        if (!ctx.input.getActiveMode('toolbar-theme')) {
            toolbarMode.activate();
        }

        ctx.input.onSlotChange('toolbar-theme', (activeFullId) => {
            if (!activeFullId && !isUnmounting) {
                toolbarMode.activate();
            }
        });

        // =====================================================================
        // 4. 订阅连接状态与画布尺寸变化
        // =====================================================================
        ctx.session.onStateChange(
            (snapshot) => {
                renderSnapshot(snapshot);
            },
            { immediate: true }
        );

        const screenContainer = ctx.screen.getContainer();
        if (screenContainer && typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => updateVideoFrame());
            ro.observe(screenContainer);
            ctx.signal.addEventListener('abort', () => ro.disconnect(), { once: true });
        }

        const syncTimer = window.setInterval(updateVideoFrame, 400);
        ctx.signal.addEventListener('abort', () => window.clearInterval(syncTimer), { once: true });

        ctx.onCleanup(() => {
            isUnmounting = true;
            styleLink?.remove();
            document.documentElement.classList.remove('scrmux-theme-default-page');
        });
    },
});