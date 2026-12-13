// /static/builtin/mcp-visualizer.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const CSS_URL = new URL('./mcp-visualizer.css', import.meta.url).href;

const VISUALIZER_ICON_PATH =
    'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8zm0-13a5 5 0 1 0 5 5 5 5 0 0 0-5-5zm0 8a3 3 0 1 1 3-3 3 3 0 0 1-3 3z';

const MSG_TYPE_MCP_INPUT = 0x80;
const ABS_COORD_MAX = 65535;

const INPUT_TYPE = Object.freeze({
    KEY: 0x00,
    MOUSE: 0x01,
    TOUCH: 0x02,
    SCROLL: 0x03,
});

const TOUCH_ACTION = Object.freeze({
    DOWN: 0,
    UP: 1,
    MOVE: 2,
    CANCEL: 3,
});

/** 常见 Linux evdev / Android 键码映射 */
const KEY_CODE_LABELS = Object.freeze({
    1: 'Esc',
    2: '1', 3: '2', 4: '3', 5: '4', 6: '5', 7: '6', 8: '7', 9: '8', 10: '9', 11: '0',
    12: '-', 13: '=', 14: 'Backspace', 15: 'Tab',
    16: 'Q', 17: 'W', 18: 'E', 19: 'R', 20: 'T', 21: 'Y', 22: 'U', 23: 'I', 24: 'O', 25: 'P',
    28: 'Enter', 29: 'Ctrl',
    30: 'A', 31: 'S', 32: 'D', 33: 'F', 34: 'G', 35: 'H', 36: 'J', 37: 'K', 38: 'L',
    42: 'Shift', 44: 'Z', 45: 'X', 46: 'C', 47: 'V', 48: 'B', 49: 'N', 50: 'M',
    56: 'Alt', 57: 'Space', 58: 'CapsLock',
    59: 'F1', 60: 'F2', 61: 'F3', 62: 'F4', 63: 'F5', 64: 'F6',
    65: 'F7', 66: 'F8', 67: 'F9', 68: 'F10', 87: 'F11', 88: 'F12',
    102: 'Home', 103: '↑', 104: 'PgUp', 105: '←', 106: '→', 107: 'End', 108: '↓', 109: 'PgDn',
    110: 'Insert', 111: 'Delete', 113: 'Mute', 114: 'Vol-', 115: 'Vol+', 116: 'Power',
    125: 'Meta', 139: 'Menu', 158: 'Back', 172: 'Home', 217: 'Search',
});

const textDecoder = new TextDecoder();

/**
 * 解析 0x80 MCPInputEvent 二进制封包（39B 固定头 + 变长 RemoteUUID）
 * @param {Uint8Array} view
 */
export function decodeMCPInputEvent(view) {
    if (!view || view.byteLength < 39 || view[0] !== MSG_TYPE_MCP_INPUT) {
        return null;
    }

    const dv = new DataView(view.buffer, view.byteOffset, view.byteLength);
    const uuidLen = dv.getUint16(37, false);
    const endOffset = 39 + uuidLen;
    if (view.byteLength < endOffset) {
        return null;
    }

    return {
        inputType: dv.getUint8(1),
        action: dv.getUint8(2),
        pointerId: dv.getBigUint64(3, false),
        posX: dv.getUint32(11, false),
        posY: dv.getUint32(15, false),
        dx: dv.getInt32(19, false),
        dy: dv.getInt32(23, false),
        pressure: dv.getUint16(27, false),
        buttons: dv.getUint32(29, false),
        key: dv.getUint32(33, false),
        remoteUUID: uuidLen > 0 ? textDecoder.decode(view.subarray(39, endOffset)) : '',
    };
}

/**
 * @param {number} code
 * @returns {string}
 */
function formatKeyLabel(code) {
    if (Object.prototype.hasOwnProperty.call(KEY_CODE_LABELS, code)) {
        return KEY_CODE_LABELS[code];
    }
    return `Key 0x${code.toString(16).toUpperCase()}`;
}

export default definePlugin({
    id: 'scrmux.builtin.mcp-visualizer',
    name: 'AI Action Visualizer',
    version: '1.0.0',
    description: 'Real-time visual overlay for MCP touch, mouse, scroll, and keyboard input events.',
    author: 'scrmux',
    scope: 'global',
    iconPath: VISUALIZER_ICON_PATH,
    permissions: [
        PERMISSIONS.UI_TOOLBAR,
        PERMISSIONS.UI_OVERLAY,
        PERMISSIONS.SCREEN_READ,
        PERMISSIONS.NET_CUSTOM,
    ],
    toolbarButtons: [
        {
            id: 'mcpVisualizerToggleBtn',
            title: 'AI Action Visualizer',
            iconPath: VISUALIZER_ICON_PATH,
            toggle: true,
        },
    ],

    setup(ctx) {
        ctx.ui.injectStyleUrl(CSS_URL);

        let enabled = true;

        // 创建透明穿透叠加层（位于视频画面上方、工具栏下方）
        const overlay = ctx.ui.createOverlay('scrmux-mcpviz-overlay');
        overlay.style.zIndex = '';

        // 轨迹绘制层（SVG）
        const svgNS = 'http://www.w3.org/2000/svg';
        const trailSvg = document.createElementNS(svgNS, 'svg');
        trailSvg.setAttribute('class', 'scrmux-mcpviz-svg');
        overlay.appendChild(trailSvg);

        // 触控点 / 波纹 / 滚动指示层
        const pointerLayer = document.createElement('div');
        pointerLayer.className = 'scrmux-mcpviz-layer';
        overlay.appendChild(pointerLayer);

        // 虚拟 AI 鼠标光标
        const mouseCursor = document.createElement('div');
        mouseCursor.className = 'scrmux-mcpviz-cursor';
        mouseCursor.innerHTML = `
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M5.5 3.21V20.8c0 .45.54.67.85.35l4.86-4.86a.5.5 0 0 1 .35-.15h6.87c.45 0 .67-.53.35-.85L6.35 2.86a.5.5 0 0 0-.85.35z"/>
            </svg>
            <span class="scrmux-mcpviz-cursor-tag">AI</span>`;
        pointerLayer.appendChild(mouseCursor);

        // 底部按键气泡栈
        const keyHud = document.createElement('div');
        keyHud.className = 'scrmux-mcpviz-key-hud';
        overlay.appendChild(keyHud);

        /**
         * 活跃触控点状态表（按 PointerID 隔离）
         * @type {Map<string, {
         *   dot: HTMLElement,
         *   polyline: SVGPolylineElement,
         *   points: string[],
         *   staleTimer: number
         * }>}
         */
        const activeTouches = new Map();

        // 虚拟鼠标状态（媒体像素坐标系）
        let virtualMouseX = null;
        let virtualMouseY = null;
        let lastMouseButtons = 0;
        let mouseHideTimer = null;

        /**
         * 计算有效视频区域（扣除 object-fit: contain 黑边）
         */
        function getRenderedContentRect() {
            const canvas = ctx.screen.getRemoteCanvas();
            const overlayRect = overlay.getBoundingClientRect();
            const res = ctx.screen.getVideoResolution() || {};
            const mediaW = res.width || canvas?.width || 1920;
            const mediaH = res.height || canvas?.height || 1080;

            if (!canvas) {
                return {
                    left: 0,
                    top: 0,
                    width: overlayRect.width,
                    height: overlayRect.height,
                    mediaW,
                    mediaH,
                };
            }

            const rect = canvas.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) {
                return { left: 0, top: 0, width: 0, height: 0, mediaW, mediaH };
            }

            const mediaRatio = mediaW / mediaH;
            const boxRatio = rect.width / rect.height;

            let contentW = rect.width;
            let contentH = rect.height;
            let offsetLeft = 0;
            let offsetTop = 0;

            if (boxRatio > mediaRatio) {
                contentW = rect.height * mediaRatio;
                offsetLeft = (rect.width - contentW) / 2;
            } else if (boxRatio < mediaRatio) {
                contentH = rect.width / mediaRatio;
                offsetTop = (rect.height - contentH) / 2;
            }

            return {
                left: rect.left - overlayRect.left + offsetLeft,
                top: rect.top - overlayRect.top + offsetTop,
                width: contentW,
                height: contentH,
                mediaW,
                mediaH,
            };
        }

        /**
         * 将 0–65535 归一化绝对坐标转换为叠加层内的 CSS 像素坐标
         * @param {number} posX
         * @param {number} posY
         */
        function mapToOverlayPoint(posX, posY) {
            const content = getRenderedContentRect();
            if (content.width <= 0 || content.height <= 0) return null;

            const normX = Math.max(0, Math.min(1, posX / ABS_COORD_MAX));
            const normY = Math.max(0, Math.min(1, posY / ABS_COORD_MAX));

            return {
                x: content.left + normX * content.width,
                y: content.top + normY * content.height,
                content,
            };
        }

        /**
         * 在指定坐标触发扩散波纹
         * @param {number} x
         * @param {number} y
         * @param {'touch' | 'release' | 'mouse'} variant
         */
        function spawnRipple(x, y, variant = 'touch') {
            const ripple = document.createElement('div');
            ripple.className = `scrmux-mcpviz-ripple scrmux-mcpviz-ripple--${variant}`;
            ripple.style.left = `${x}px`;
            ripple.style.top = `${y}px`;
            pointerLayer.appendChild(ripple);
            ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
        }

        /**
         * 结束并清理指定 PointerID 的触控点与滑动轨迹
         * @param {string} key
         * @param {boolean} [withRipple]
         */
        function finishTouchPointer(key, withRipple = true) {
            const entry = activeTouches.get(key);
            if (!entry) return;
            clearTimeout(entry.staleTimer);
            activeTouches.delete(key);

            if (withRipple) {
                const x = parseFloat(entry.dot.style.left) || 0;
                const y = parseFloat(entry.dot.style.top) || 0;
                spawnRipple(x, y, 'release');
            }

            entry.dot.classList.add('is-fading');
            entry.polyline.classList.add('is-fading');
            setTimeout(() => {
                entry.dot.remove();
                entry.polyline.remove();
            }, 520);
        }

        /**
         * 处理触控事件（0x02）
         * @param {NonNullable<ReturnType<typeof decodeMCPInputEvent>>} evt
         */
        function renderTouchEvent(evt) {
            const pt = mapToOverlayPoint(evt.posX, evt.posY);
            if (!pt) return;

            const key = String(evt.pointerId);

            if (evt.action === TOUCH_ACTION.UP || evt.action === TOUCH_ACTION.CANCEL) {
                if (activeTouches.has(key)) {
                    const entry = activeTouches.get(key);
                    entry.dot.style.left = `${pt.x}px`;
                    entry.dot.style.top = `${pt.y}px`;
                    finishTouchPointer(key, evt.action === TOUCH_ACTION.UP);
                } else if (evt.action === TOUCH_ACTION.UP) {
                    spawnRipple(pt.x, pt.y, 'touch');
                }
                return;
            }

            let entry = activeTouches.get(key);
            if (!entry) {
                const dot = document.createElement('div');
                dot.className = 'scrmux-mcpviz-touch-dot';
                dot.style.left = `${pt.x}px`;
                dot.style.top = `${pt.y}px`;

                const polyline = document.createElementNS(svgNS, 'polyline');
                polyline.setAttribute('class', 'scrmux-mcpviz-trail');

                pointerLayer.appendChild(dot);
                trailSvg.appendChild(polyline);

                if (evt.action === TOUCH_ACTION.DOWN) {
                    spawnRipple(pt.x, pt.y, 'touch');
                }

                entry = {
                    dot,
                    polyline,
                    points: [],
                    staleTimer: 0,
                };
                activeTouches.set(key, entry);
            }

            entry.dot.style.left = `${pt.x}px`;
            entry.dot.style.top = `${pt.y}px`;

            // 限制单条轨迹最大点数，避免长距离滑动 DOM 膨胀
            entry.points.push(`${pt.x.toFixed(1)},${pt.y.toFixed(1)}`);
            if (entry.points.length > 160) {
                entry.points.shift();
            }
            entry.polyline.setAttribute('points', entry.points.join(' '));

            clearTimeout(entry.staleTimer);
            entry.staleTimer = window.setTimeout(() => finishTouchPointer(key, false), 3000);
        }

        /**
         * 处理滚轮事件（0x03）
         * @param {NonNullable<ReturnType<typeof decodeMCPInputEvent>>} evt
         */
        function renderScrollEvent(evt) {
            const pt = mapToOverlayPoint(evt.posX, evt.posY);
            if (!pt) return;

            const ring = document.createElement('div');
            ring.className = 'scrmux-mcpviz-scroll';
            ring.style.left = `${pt.x}px`;
            ring.style.top = `${pt.y}px`;

            let arrow = '⇅';
            if (Math.abs(evt.dx) > Math.abs(evt.dy)) {
                arrow = evt.dx > 0 ? '→' : '←';
            } else if (evt.dy !== 0) {
                arrow = evt.dy > 0 ? '↓' : '↑';
            }
            ring.textContent = arrow;

            pointerLayer.appendChild(ring);
            ring.addEventListener('animationend', () => ring.remove(), { once: true });
        }

        /**
         * 处理鼠标相对位移与点击事件（0x01）
         * @param {NonNullable<ReturnType<typeof decodeMCPInputEvent>>} evt
         */
        function renderMouseEvent(evt) {
            const content = getRenderedContentRect();
            if (content.width <= 0 || content.height <= 0) return;

            if (virtualMouseX === null || virtualMouseY === null) {
                virtualMouseX = content.mediaW / 2;
                virtualMouseY = content.mediaH / 2;
            }

            virtualMouseX = Math.max(0, Math.min(content.mediaW, virtualMouseX + evt.dx));
            virtualMouseY = Math.max(0, Math.min(content.mediaH, virtualMouseY + evt.dy));

            const screenX = content.left + (virtualMouseX / content.mediaW) * content.width;
            const screenY = content.top + (virtualMouseY / content.mediaH) * content.height;

            mouseCursor.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0)`;
            mouseCursor.classList.add('is-visible');

            const newlyPressed = (evt.buttons & ~lastMouseButtons) !== 0 || (evt.action === 0 && evt.buttons > 0);
            lastMouseButtons = evt.buttons;

            mouseCursor.classList.toggle('is-pressed', evt.buttons > 0);
            if (newlyPressed) {
                spawnRipple(screenX, screenY, 'mouse');
            }

            clearTimeout(mouseHideTimer);
            mouseHideTimer = window.setTimeout(() => {
                mouseCursor.classList.remove('is-visible', 'is-pressed');
            }, 2500);
        }

        /**
         * 处理键盘按键事件（0x00）
         * @param {NonNullable<ReturnType<typeof decodeMCPInputEvent>>} evt
         */
        function renderKeyEvent(evt) {
            // 仅在按下时展示按键胶囊（action === 0）
            if (evt.action !== 0) return;

            const badge = document.createElement('div');
            badge.className = 'scrmux-mcpviz-key-badge';
            badge.textContent = `⌨ ${formatKeyLabel(evt.key)}`;

            keyHud.appendChild(badge);
            while (keyHud.children.length > 5) {
                keyHud.firstElementChild?.remove();
            }

            setTimeout(() => {
                badge.classList.add('is-fading');
                setTimeout(() => badge.remove(), 350);
            }, 1200);
        }

        /**
         * 统一分发 0x80 MCPInputEvent
         * @param {NonNullable<ReturnType<typeof decodeMCPInputEvent>>} evt
         */
        function handleInputEvent(evt) {
            if (!enabled) return;

            switch (evt.inputType) {
                case INPUT_TYPE.TOUCH:
                    renderTouchEvent(evt);
                    break;
                case INPUT_TYPE.SCROLL:
                    renderScrollEvent(evt);
                    break;
                case INPUT_TYPE.MOUSE:
                    renderMouseEvent(evt);
                    break;
                case INPUT_TYPE.KEY:
                    renderKeyEvent(evt);
                    break;
            }
        }

        function clearAllVisuals() {
            for (const key of Array.from(activeTouches.keys())) {
                finishTouchPointer(key, false);
            }
            clearTimeout(mouseHideTimer);
            mouseCursor.classList.remove('is-visible', 'is-pressed');
            virtualMouseX = null;
            virtualMouseY = null;
            lastMouseButtons = 0;
            keyHud.replaceChildren();
        }

        // 订阅底层 WebSocket / WebRTC 传来的 0x80 二进制消息
        const unsubscribeMsg = ctx.net.onCustomPacket(MSG_TYPE_MCP_INPUT, (view, _rawBuffer) => {
            const decoded = decodeMCPInputEvent(view);
            // console.log("Decoded MCP input event:", decoded);
            if (decoded) {
                handleInputEvent(decoded);
            }
        });

        // 工具栏开关按钮
        const toggleBtn = ctx.ui.addButton({
            id: 'mcpVisualizerToggleBtn',
            onClick() {
                enabled = !enabled;
                overlay.hidden = !enabled;
                toggleBtn.classList.toggle('is-active', enabled);
                toggleBtn.classList.toggle('active', enabled);
                toggleBtn.setAttribute('aria-pressed', String(enabled));
                if (!enabled) {
                    clearAllVisuals();
                }
            },
        });
        toggleBtn.classList.add('is-active', 'active');
        toggleBtn.setAttribute('aria-pressed', 'true');

        ctx.session?.onStateChange?.(
            ({ state }) => {
                if (state === 'idle') {
                    clearAllVisuals();
                }
            },
            { immediate: false }
        );

        ctx.onCleanup(() => {
            unsubscribeMsg();
            clearAllVisuals();
        });
    },
});