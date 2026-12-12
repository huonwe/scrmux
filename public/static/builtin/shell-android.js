// /static/capabilities/shell-android.js
import { definePlugin } from '@scrmux/sdk';
import { Terminal } from 'https://cdn.jsdelivr.net/npm/@xterm/xterm@6.0.0/+esm';
import { FitAddon } from 'https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.11.0/+esm';

let xtermCssLink = document.getElementById('xterm-css');
if (!xtermCssLink) {
    xtermCssLink = document.createElement('link');
    xtermCssLink.id = 'xterm-css';
    xtermCssLink.rel = 'stylesheet';
    xtermCssLink.href = 'https://cdn.jsdelivr.net/npm/@xterm/xterm@6.0.0/css/xterm.min.css';
    document.head.appendChild(xtermCssLink);
}

const TERMINAL_WINDOW_CSS = `
    .scrmux-term-win {
        position: absolute;
        width: 580px;
        height: 360px;
        min-width: 300px;
        min-height: 200px;
        display: flex;
        flex-direction: column;
        background: rgba(18, 20, 24, 0.92);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.18);
        border-radius: 10px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
        z-index: 60;
        pointer-events: auto;
        overflow: hidden;
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .scrmux-term-win[hidden] {
        display: none;
    }
    .scrmux-term-win.is-interacting {
        user-select: none;
    }
    .scrmux-term-titlebar {
        height: 34px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 10px 0 12px;
        background: rgba(255, 255, 255, 0.06);
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        cursor: grab;
        user-select: none;
        touch-action: none;
    }
    .scrmux-term-titlebar:active {
        cursor: grabbing;
    }
    .scrmux-term-win.is-maximized .scrmux-term-titlebar {
        cursor: default;
    }
    .scrmux-term-title-group {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        color: #e2e8f0;
        font-size: 12px;
        font-weight: 600;
    }
    .scrmux-term-status-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #f59e0b;
        flex-shrink: 0;
        transition: background 0.2s;
    }
    .scrmux-term-status-dot.connected {
        background: #22c55e;
    }
    .scrmux-term-status-dot.disconnected {
        background: #ef4444;
    }
    .scrmux-term-meta {
        color: rgba(255, 255, 255, 0.45);
        font-weight: 400;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
    }
    .scrmux-term-actions {
        display: flex;
        align-items: center;
        gap: 4px;
    }
    .scrmux-term-win-btn {
        width: 24px;
        height: 24px;
        border: none;
        border-radius: 5px;
        background: transparent;
        color: rgba(255, 255, 255, 0.72);
        font-size: 13px;
        line-height: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
    }
    .scrmux-term-win-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #fff;
    }
    .scrmux-term-win-btn.close:hover {
        background: rgba(239, 68, 68, 0.8);
        color: #fff;
    }
    .scrmux-term-body {
        flex: 1;
        min-height: 0;
        padding: 8px 10px;
        box-sizing: border-box;
        position: relative;
        overflow: hidden;
    }
    .scrmux-term-host {
        width: 100%;
        height: 100%;
    }
    .scrmux-term-host .xterm-viewport::-webkit-scrollbar {
        width: 6px;
    }
    .scrmux-term-host .xterm-viewport::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.22);
        border-radius: 3px;
    }

    /* 八向 Resize 热区 */
    .scrmux-term-resizer {
        position: absolute;
        z-index: 10;
        touch-action: none;
    }
    .scrmux-term-win.is-maximized .scrmux-term-resizer {
        display: none;
    }
    .scrmux-term-resizer.n  { top: 0; left: 8px; right: 8px; height: 5px; cursor: ns-resize; }
    .scrmux-term-resizer.s  { bottom: 0; left: 8px; right: 8px; height: 5px; cursor: ns-resize; }
    .scrmux-term-resizer.w  { left: 0; top: 8px; bottom: 8px; width: 5px; cursor: ew-resize; }
    .scrmux-term-resizer.e  { right: 0; top: 8px; bottom: 8px; width: 5px; cursor: ew-resize; }
    .scrmux-term-resizer.nw { top: 0; left: 0; width: 10px; height: 10px; cursor: nwse-resize; }
    .scrmux-term-resizer.ne { top: 0; right: 0; width: 10px; height: 10px; cursor: nesw-resize; }
    .scrmux-term-resizer.sw { bottom: 0; left: 0; width: 10px; height: 10px; cursor: nesw-resize; }
    .scrmux-term-resizer.se {
        bottom: 0;
        right: 0;
        width: 14px;
        height: 14px;
        cursor: nwse-resize;
    }
    .scrmux-term-resizer.se::after {
        content: "";
        position: absolute;
        right: 3px;
        bottom: 3px;
        width: 7px;
        height: 7px;
        border-right: 2px solid rgba(255, 255, 255, 0.35);
        border-bottom: 2px solid rgba(255, 255, 255, 0.35);
        border-bottom-right-radius: 2px;
    }
`;

export default definePlugin({
    id: 'scrmux.builtin.terminal',
    name: 'Interactive Web Terminal',
    version: '1.1.0',
    match: {
        requiresCapabilities: ['can_control', 'can_shell'],
        platforms: ['android'],
        requiredPermissionMask: 0b011,
    },
    permissions: ['ui:toolbar', 'ui:overlay'],

    setup(ctx) {
        ctx.ui.injectStyle(TERMINAL_WINDOW_CSS);

        let ws = null;
        let term = null;
        let fitAddon = null;
        let resizeObserver = null;
        let fitRafId = null;
        let hasInitialPosition = false;
        let isMaximized = false;
        let prevRect = null;

        // 1. 构建悬浮窗口 DOM
        const win = ctx.ui.createOverlay('scrmux-term-win');
        win.style.cssText = ''; // 清除默认覆盖层全屏内联样式
        win.hidden = true;

        const titlebar = document.createElement('div');
        titlebar.className = 'scrmux-term-titlebar';

        const titleGroup = document.createElement('div');
        titleGroup.className = 'scrmux-term-title-group';
        const statusDot = document.createElement('span');
        statusDot.className = 'scrmux-term-status-dot';
        const titleText = document.createElement('span');
        titleText.textContent = 'Web Terminal';
        const sizeMeta = document.createElement('span');
        sizeMeta.className = 'scrmux-term-meta';
        sizeMeta.textContent = '80×24';
        titleGroup.append(statusDot, titleText, sizeMeta);

        const actions = document.createElement('div');
        actions.className = 'scrmux-term-actions';

        const reconnectBtn = document.createElement('button');
        reconnectBtn.type = 'button';
        reconnectBtn.className = 'scrmux-term-win-btn';
        reconnectBtn.title = 'Reconnect Shell';
        reconnectBtn.textContent = '↻';

        const maxBtn = document.createElement('button');
        maxBtn.type = 'button';
        maxBtn.className = 'scrmux-term-win-btn';
        maxBtn.title = 'Maximize / Restore';
        maxBtn.textContent = '□';

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'scrmux-term-win-btn close';
        closeBtn.title = 'Hide Terminal';
        closeBtn.textContent = '✕';

        actions.append(reconnectBtn, maxBtn, closeBtn);
        titlebar.append(titleGroup, actions);

        const body = document.createElement('div');
        body.className = 'scrmux-term-body';
        const termHost = document.createElement('div');
        termHost.className = 'scrmux-term-host';
        body.appendChild(termHost);

        win.append(titlebar, body);

        // 添加八向 Resize 手柄
        const dirs = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];
        for (const dir of dirs) {
            const handle = document.createElement('div');
            handle.className = `scrmux-term-resizer ${dir}`;
            handle.dataset.dir = dir;
            win.appendChild(handle);
        }

        // 2. 阻止窗口内所有输入/手势冒泡到底层远程画布
        // 2. 阻止窗口内键盘、按下与滚轮事件冒泡到底层（放行 move/up 让 xterm.js 与画布正常结束拖拽）
        const stopEvents = [
            'keydown', 'keyup', 'keypress',
            'mousedown', 'touchstart', 'wheel',
        ];
        for (const evt of stopEvents) {
            win.addEventListener(evt, (e) => e.stopPropagation(), { signal: ctx.signal });
        }

        // 3. 窗口定位、边界钳制与最大化控制
        function getParentBounds() {
            const parent = win.parentElement || document.body;
            const rect = parent.getBoundingClientRect();
            return {
                width: rect.width || window.innerWidth,
                height: rect.height || window.innerHeight,
            };
        }

        function clampWindowToBounds() {
            if (win.hidden || isMaximized) return;
            const bounds = getParentBounds();
            const w = Math.min(win.offsetWidth || 580, Math.max(300, bounds.width - 16));
            const h = Math.min(win.offsetHeight || 360, Math.max(200, bounds.height - 16));
            const maxLeft = Math.max(0, bounds.width - w);
            const maxTop = Math.max(0, bounds.height - h);

            let left = parseFloat(win.style.left);
            let top = parseFloat(win.style.top);
            if (!hasInitialPosition || Number.isNaN(left) || Number.isNaN(top)) {
                left = Math.max(16, Math.round((bounds.width - w) / 2));
                top = Math.max(16, Math.round((bounds.height - h) / 2));
                hasInitialPosition = true;
            }

            win.style.width = `${w}px`;
            win.style.height = `${h}px`;
            win.style.left = `${Math.max(0, Math.min(maxLeft, left))}px`;
            win.style.top = `${Math.max(0, Math.min(maxTop, top))}px`;
        }

        function toggleMaximize() {
            const bounds = getParentBounds();
            if (!isMaximized) {
                prevRect = {
                    left: win.style.left,
                    top: win.style.top,
                    width: win.style.width,
                    height: win.style.height,
                };
                isMaximized = true;
                win.classList.add('is-maximized');
                maxBtn.textContent = '❐';
                const pad = 12;
                win.style.left = `${pad}px`;
                win.style.top = `${pad}px`;
                win.style.width = `${Math.max(300, bounds.width - pad * 2)}px`;
                win.style.height = `${Math.max(200, bounds.height - pad * 2)}px`;
            } else {
                isMaximized = false;
                win.classList.remove('is-maximized');
                maxBtn.textContent = '□';
                if (prevRect) {
                    win.style.left = prevRect.left;
                    win.style.top = prevRect.top;
                    win.style.width = prevRect.width;
                    win.style.height = prevRect.height;
                }
                clampWindowToBounds();
            }
            scheduleFit();
            term?.focus();
        }

        maxBtn.addEventListener('click', toggleMaximize, { signal: ctx.signal });
        titlebar.addEventListener('dblclick', (e) => {
            if (!e.target.closest('button')) toggleMaximize();
        }, { signal: ctx.signal });

        // 4. 拖拽移动逻辑
        titlebar.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || isMaximized || e.target.closest('button')) return;
            e.preventDefault();
            titlebar.setPointerCapture(e.pointerId);
            win.classList.add('is-interacting');

            const startX = e.clientX;
            const startY = e.clientY;
            const startLeft = parseFloat(win.style.left) || 0;
            const startTop = parseFloat(win.style.top) || 0;

            const onMove = (ev) => {
                const bounds = getParentBounds();
                const maxLeft = Math.max(0, bounds.width - win.offsetWidth);
                const maxTop = Math.max(0, bounds.height - win.offsetHeight);
                const nextLeft = Math.max(0, Math.min(maxLeft, startLeft + (ev.clientX - startX)));
                const nextTop = Math.max(0, Math.min(maxTop, startTop + (ev.clientY - startY)));
                win.style.left = `${nextLeft}px`;
                win.style.top = `${nextTop}px`;
            };

            const onUp = (ev) => {
                win.classList.remove('is-interacting');
                if (titlebar.hasPointerCapture(ev.pointerId)) {
                    titlebar.releasePointerCapture(ev.pointerId);
                }
                titlebar.removeEventListener('pointermove', onMove);
                titlebar.removeEventListener('pointerup', onUp);
                titlebar.removeEventListener('pointercancel', onUp);
                term?.focus();
            };

            titlebar.addEventListener('pointermove', onMove);
            titlebar.addEventListener('pointerup', onUp);
            titlebar.addEventListener('pointercancel', onUp);
        }, { signal: ctx.signal });

        // 5. 八向缩放逻辑
        win.addEventListener('pointerdown', (e) => {
            const handle = e.target.closest('.scrmux-term-resizer');
            if (!handle || e.button !== 0 || isMaximized) return;
            e.preventDefault();
            handle.setPointerCapture(e.pointerId);
            win.classList.add('is-interacting');

            const dir = handle.dataset.dir;
            const startX = e.clientX;
            const startY = e.clientY;
            const startLeft = parseFloat(win.style.left) || 0;
            const startTop = parseFloat(win.style.top) || 0;
            const startW = win.offsetWidth;
            const startH = win.offsetHeight;
            const minW = 300;
            const minH = 200;

            const onMove = (ev) => {
                const bounds = getParentBounds();
                const dx = ev.clientX - startX;
                const dy = ev.clientY - startY;

                let nextLeft = startLeft;
                let nextTop = startTop;
                let nextW = startW;
                let nextH = startH;

                if (dir.includes('e')) {
                    nextW = Math.max(minW, Math.min(bounds.width - startLeft, startW + dx));
                }
                if (dir.includes('s')) {
                    nextH = Math.max(minH, Math.min(bounds.height - startTop, startH + dy));
                }
                if (dir.includes('w')) {
                    const maxDx = startW - minW;
                    const minDx = -startLeft;
                    const clampedDx = Math.max(minDx, Math.min(maxDx, dx));
                    nextLeft = startLeft + clampedDx;
                    nextW = startW - clampedDx;
                }
                if (dir.includes('n')) {
                    const maxDy = startH - minH;
                    const minDy = -startTop;
                    const clampedDy = Math.max(minDy, Math.min(maxDy, dy));
                    nextTop = startTop + clampedDy;
                    nextH = startH - clampedDy;
                }

                win.style.left = `${nextLeft}px`;
                win.style.top = `${nextTop}px`;
                win.style.width = `${nextW}px`;
                win.style.height = `${nextH}px`;
            };

            const onUp = (ev) => {
                win.classList.remove('is-interacting');
                if (handle.hasPointerCapture(ev.pointerId)) {
                    handle.releasePointerCapture(ev.pointerId);
                }
                handle.removeEventListener('pointermove', onMove);
                handle.removeEventListener('pointerup', onUp);
                handle.removeEventListener('pointercancel', onUp);
                term?.focus();
            };

            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onUp);
            handle.addEventListener('pointercancel', onUp);
        }, { signal: ctx.signal });

        // 6. xterm.js 与 WebSocket 通信
        function setStatus(state) {
            statusDot.classList.remove('connected', 'disconnected');
            if (state === 'connected') statusDot.classList.add('connected');
            if (state === 'disconnected') statusDot.classList.add('disconnected');
        }

        function sendResize(cols, rows) {
            sizeMeta.textContent = `${cols}×${rows}`;
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            const buf = new ArrayBuffer(5);
            const v = new DataView(buf);
            v.setUint8(0, 0x01);
            v.setUint16(1, cols, false);
            v.setUint16(3, rows, false);
            ws.send(buf);
        }

        function scheduleFit() {
            if (win.hidden || !fitAddon || !term) return;
            if (fitRafId !== null) cancelAnimationFrame(fitRafId);
            fitRafId = requestAnimationFrame(() => {
                fitRafId = null;
                if (!win.hidden) {
                    fitAddon.fit();
                }
            });
        }

        function connectSocket() {
            if (ws) {
                ws.onclose = null;
                ws.close();
                ws = null;
            }
            setStatus('connecting');

            const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
            const sessionId = ctx.net.getSessionId();
            ws = new WebSocket(`${proto}//${location.host}/api/android/shell?session_id=${encodeURIComponent(sessionId)}`);
            ws.binaryType = 'arraybuffer';

            const decoder = new TextDecoder();

            ws.onopen = () => {
                setStatus('connected');
                sendResize(term.cols, term.rows);
                term.focus();
            };
            ws.onmessage = (e) => {
                const view = new Uint8Array(e.data);
                if (view[0] === 0x00) {
                    term.write(decoder.decode(view.subarray(1), { stream: true }));
                }
            };
            ws.onerror = () => {
                setStatus('disconnected');
            };
            ws.onclose = () => {
                setStatus('disconnected');
                term?.writeln('\r\n\x1b[33m[Shell disconnected — click ↻ to reconnect]\x1b[0m');
            };
        }

        function ensureInitialized() {
            if (!term) {
                term = new Terminal({
                    cursorBlink: true,
                    fontSize: 13,
                    fontFamily: 'JetBrains Mono, Menlo, Consolas, monospace',
                    theme: { background: 'transparent' },
                });
                fitAddon = new FitAddon();
                term.loadAddon(fitAddon);
                term.open(termHost);

                const encoder = new TextEncoder();
                term.onData((str) => {
                    if (ws?.readyState !== WebSocket.OPEN) return;
                    const payload = encoder.encode(str);
                    const frame = new Uint8Array(1 + payload.length);
                    frame[0] = 0x00;
                    frame.set(payload, 1);
                    ws.send(frame);
                });
                term.onResize(({ cols, rows }) => sendResize(cols, rows));

                resizeObserver = new ResizeObserver(() => scheduleFit());
                resizeObserver.observe(termHost);

                // 样式与字体加载后的重绘
                xtermCssLink.addEventListener('load', () => {
                    scheduleFit();
                    term?.refresh(0, term.rows - 1);
                }, { once: true, signal: ctx.signal });
                document.fonts?.ready.then(() => {
                    scheduleFit();
                });
            }

            clampWindowToBounds();
            scheduleFit();

            if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
                connectSocket();
            } else {
                term.focus();
            }
        }

        function setWindowVisible(visible) {
            win.hidden = !visible;
            btn.classList.toggle('active', visible);
            if (visible) {
                if (ctx.screen?.isPointerLocked?.()) {
                    ctx.screen.exitPointerLock();
                }
                ensureInitialized();
            }
        }

        reconnectBtn.addEventListener('click', () => {
            if (!term) {
                ensureInitialized();
            } else {
                term.writeln('\r\n\x1b[36m[Reconnecting...]\x1b[0m');
                connectSocket();
            }
        }, { signal: ctx.signal });

        closeBtn.addEventListener('click', () => setWindowVisible(false), { signal: ctx.signal });

        window.addEventListener('resize', () => {
            if (!win.hidden) {
                if (isMaximized) {
                    const bounds = getParentBounds();
                    win.style.width = `${Math.max(300, bounds.width - 24)}px`;
                    win.style.height = `${Math.max(200, bounds.height - 24)}px`;
                } else {
                    clampWindowToBounds();
                }
                scheduleFit();
            }
        }, { signal: ctx.signal });

        // 7. 工具栏开关按钮
        const btn = ctx.ui.addButton({
            id: 'terminalToggleBtn',
            title: 'Terminal',
            iconPath: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM7.5 15l-1.4-1.4L8.7 11 6.1 8.4 7.5 7l4 4-4 4zm7.5 0h-4v-2h4v2z',
            onClick: () => setWindowVisible(win.hidden),
        });

        ctx.onCleanup(() => {
            if (fitRafId !== null) cancelAnimationFrame(fitRafId);
            resizeObserver?.disconnect();
            if (ws) {
                ws.onclose = null;
                ws.close();
            }
            term?.dispose();
        });
    },
});