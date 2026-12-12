// /static/capabilities/status-overlay.js
import { definePlugin } from '@scrmux/sdk';

const STATUS_OVERLAY_CSS = `
    .scrmux-status-layer {
        position: absolute;
        inset: 0;
        z-index: 45;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #0b0d11;
        color: #e2e8f0;
        font-family: "JetBrains Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
        user-select: none;
        overflow: hidden;
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transition: opacity 0.28s ease, visibility 0.28s ease;
    }

    .scrmux-status-layer.is-hidden {
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
    }

    /* 细腻扫描线纹理 */
    .scrmux-status-layer::before {
        content: "";
        position: absolute;
        inset: 0;
        background: repeating-linear-gradient(
            to bottom,
            rgba(255, 255, 255, 0.025) 0px,
            rgba(255, 255, 255, 0.025) 1px,
            transparent 1px,
            transparent 4px
        );
        pointer-events: none;
    }

    /* 微弱径向暗角 */
    .scrmux-status-layer::after {
        content: "";
        position: absolute;
        inset: 0;
        background: radial-gradient(circle at center, transparent 45%, rgba(0, 0, 0, 0.65) 100%);
        pointer-events: none;
    }

    .scrmux-status-card {
        position: relative;
        z-index: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 14px;
        padding: 28px 36px;
        text-align: center;
        max-width: 82%;
    }

    /* 信号柱指示器 */
    .scrmux-signal-bars {
        display: flex;
        align-items: flex-end;
        gap: 5px;
        height: 22px;
        margin-bottom: 4px;
    }

    .scrmux-signal-bars span {
        width: 4px;
        border-radius: 2px;
        background: rgba(148, 163, 184, 0.25);
        transition: background 0.25s ease, transform 0.25s ease;
    }

    .scrmux-signal-bars span:nth-child(1) { height: 7px; }
    .scrmux-signal-bars span:nth-child(2) { height: 12px; }
    .scrmux-signal-bars span:nth-child(3) { height: 17px; }
    .scrmux-signal-bars span:nth-child(4) { height: 22px; }

    /* Loading 状态：信号柱依次点亮脉冲 */
    .scrmux-status-layer[data-state="loading"] .scrmux-signal-bars span {
        background: #38bdf8;
        animation: scrmux-bar-pulse 1.1s infinite ease-in-out;
    }
    .scrmux-status-layer[data-state="loading"] .scrmux-signal-bars span:nth-child(1) { animation-delay: 0s; }
    .scrmux-status-layer[data-state="loading"] .scrmux-signal-bars span:nth-child(2) { animation-delay: 0.15s; }
    .scrmux-status-layer[data-state="loading"] .scrmux-signal-bars span:nth-child(3) { animation-delay: 0.3s; }
    .scrmux-status-layer[data-state="loading"] .scrmux-signal-bars span:nth-child(4) { animation-delay: 0.45s; }

    /* No-Signal 状态：红色告警 */
    .scrmux-status-layer[data-state="no-signal"] .scrmux-signal-bars span:nth-child(1) {
        background: #ef4444;
    }

    .scrmux-status-title {
        font-size: 20px;
        font-weight: 700;
        letter-spacing: 0.18em;
        color: #f8fafc;
        display: flex;
        align-items: center;
        gap: 2px;
    }

    .scrmux-status-layer[data-state="no-signal"] .scrmux-status-title {
        color: #f87171;
        animation: scrmux-signal-flicker 3.2s infinite;
    }

    /* 闪烁光标块 */
    .scrmux-status-cursor {
        display: inline-block;
        width: 10px;
        height: 1.05em;
        background: currentColor;
        margin-left: 6px;
        animation: scrmux-cursor-blink 0.9s steps(1, end) infinite;
    }

    .scrmux-status-sub {
        font-size: 12px;
        letter-spacing: 0.06em;
        color: #94a3b8;
        line-height: 1.5;
        word-break: break-word;
    }

    .scrmux-status-actions {
        margin-top: 8px;
        display: flex;
        gap: 10px;
    }

    .scrmux-status-actions[hidden] {
        display: none;
    }

    .scrmux-status-btn {
        appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: rgba(255, 255, 255, 0.08);
        color: #f1f5f9;
        font-family: inherit;
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.08em;
        padding: 7px 16px;
        border-radius: 6px;
        cursor: pointer;
        transition: background 0.18s ease, border-color 0.18s ease, transform 0.1s ease;
    }

    .scrmux-status-btn:hover {
        background: rgba(255, 255, 255, 0.16);
        border-color: rgba(255, 255, 255, 0.35);
    }

    .scrmux-status-btn:active {
        transform: scale(0.97);
    }

    @keyframes scrmux-bar-pulse {
        0%, 100% {
            opacity: 0.25;
            transform: scaleY(0.75);
        }
        50% {
            opacity: 1;
            transform: scaleY(1);
        }
    }

    @keyframes scrmux-cursor-blink {
        0%, 49% { opacity: 1; }
        50%, 100% { opacity: 0; }
    }

    @keyframes scrmux-signal-flicker {
        0%, 92%, 96%, 100% { opacity: 1; }
        93%, 95% { opacity: 0.45; }
    }
`;

export default definePlugin({
    id: 'scrmux.builtin.status-overlay',
    name: 'Session Status Overlay',
    version: '1.0.0',
    description: 'Default NOW LOADING and NO SIGNAL screen overlay for connection lifecycle states.',
    author: 'scrmux',
    scope: 'global',
    permissions: ['ui:overlay'],

    setup(ctx) {
        ctx.ui.injectStyle(STATUS_OVERLAY_CSS);

        const layer = ctx.ui.createOverlay('scrmux-status-layer');
        layer.style.cssText = ''; // 交由 .scrmux-status-layer 类完全控制样式

        const card = document.createElement('div');
        card.className = 'scrmux-status-card';

        const bars = document.createElement('div');
        bars.className = 'scrmux-signal-bars';
        bars.innerHTML = '<span></span><span></span><span></span><span></span>';

        const titleEl = document.createElement('div');
        titleEl.className = 'scrmux-status-title';
        const titleText = document.createElement('span');
        const cursor = document.createElement('span');
        cursor.className = 'scrmux-status-cursor';
        titleEl.append(titleText, cursor);

        const subEl = document.createElement('div');
        subEl.className = 'scrmux-status-sub';

        const actions = document.createElement('div');
        actions.className = 'scrmux-status-actions';
        actions.hidden = true;

        const reloadBtn = document.createElement('button');
        reloadBtn.type = 'button';
        reloadBtn.className = 'scrmux-status-btn';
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
                // idle
                titleText.textContent = 'STANDBY';
                subEl.textContent = 'WAITING FOR SESSION INITIALIZATION';
                actions.hidden = true;
            }
        }

        // 1. 注册到 'status-overlay' 互斥槽位，支持社区主题插件一键接管替换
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

        // 若当前没有其他主题插件占用槽位，默认激活
        if (!ctx.input.getActiveMode('status-overlay')) {
            overlayMode.activate();
        }

        // 当外部主题插件被卸载或禁用导致槽位变空时，自动恢复默认覆盖层
        ctx.input.onSlotChange('status-overlay', (activeFullId) => {
            if (!activeFullId && !isUnmounting) {
                overlayMode.activate();
            }
        });

        // 2. 订阅会话连接状态（immediate: true 保证即使在动态 import 期间已切入 loading 也能立即同步）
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