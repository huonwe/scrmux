// /static/capabilities/theme-default.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import styles from './theme-default.css';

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
        ctx.ui.injectStyle(styles);

        // =====================================================================
        // 1. 全屏状态遮罩层（status-overlay 槽位）
        // =====================================================================
        const layer = ctx.ui.createOverlay('scrmux-theme-default-overlay scrmux-status-layer');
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

        let slotActive = false;
        let isUnmounting = false;

        function renderSnapshot(snapshot) {
            if (!slotActive) {
                layer.classList.add('is-hidden');
                return;
            }

            const state = snapshot?.state || 'idle';
            const detail = snapshot?.detail || null;
            layer.dataset.state = state;
            if (state === 'idle' || state === 'streaming') {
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
                    slotActive = true;
                    renderSnapshot(ctx.session.getState());
                },
                onDeactivate() {
                    slotActive = false;
                    layer.classList.add('is-hidden');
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
        // 2. 默认浮动工具栏主题（toolbar-theme 槽位）
        // =====================================================================
        const toolbarMode = ctx.input.registerMode(
            'default',
            {
                onActivate() {
                    ctx.ui.toolbar.addClass('scrmux-theme-default-toolbar');
                    ctx.ui.toolbar.setVars(DEFAULT_TOOLBAR_VARS);
                },
                onDeactivate() {
                    ctx.ui.toolbar.removeClass('scrmux-theme-default-toolbar');
                    const clearVars = Object.fromEntries(
                        Object.keys(DEFAULT_TOOLBAR_VARS).map((k) => [k, null])
                    );
                    ctx.ui.toolbar.setVars(clearVars);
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
        // 3. 订阅连接状态
        // =====================================================================
        ctx.session.onStateChange(
            (snapshot) => {
                renderSnapshot(snapshot);
            },
            { immediate: true }
        );

        ctx.onCleanup(() => {
            isUnmounting = true;
        });
    },
});