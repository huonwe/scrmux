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

/** Android KeyEvent 标准键码映射（android.view.KeyEvent） */
const KEY_CODE_LABELS = Object.freeze({
    3: 'Home',
    4: 'Back',
    5: 'Call',
    6: 'EndCall',
    7: '0', 8: '1', 9: '2', 10: '3', 11: '4', 12: '5', 13: '6', 14: '7', 15: '8', 16: '9',
    17: '*', 18: '#',
    19: '↑', 20: '↓', 21: '←', 22: '→', 23: 'OK',
    24: 'Vol+', 25: 'Vol-', 26: 'Power', 27: 'Camera', 28: 'Clear',
    29: 'A', 30: 'B', 31: 'C', 32: 'D', 33: 'E', 34: 'F', 35: 'G',
    36: 'H', 37: 'I', 38: 'J', 39: 'K', 40: 'L', 41: 'M', 42: 'N',
    43: 'O', 44: 'P', 45: 'Q', 46: 'R', 47: 'S', 48: 'T',
    49: 'U', 50: 'V', 51: 'W', 52: 'X', 53: 'Y', 54: 'Z',
    55: ',', 56: '.',
    57: 'Alt', 58: 'Alt',
    59: 'Shift', 60: 'Shift',
    61: 'Tab',
    62: 'Space',
    63: 'Sym', 64: 'Explorer', 65: 'Envelope',
    66: 'Enter',
    67: 'Backspace',
    68: '`', 69: '-', 70: '=', 71: '[', 72: ']', 73: '\\', 74: ';', 75: "'", 76: '/', 77: '@',
    78: 'Num', 79: 'HeadsetHook', 80: 'Focus', 81: '+',
    82: 'Menu',
    83: 'Notification',
    84: 'Search',
    85: 'Play/Pause', 86: 'Stop', 87: 'Next', 88: 'Prev', 89: 'Rewind', 90: 'FastForward', 91: 'MicMute',
    92: 'PgUp', 93: 'PgDn',
    111: 'Esc',
    112: 'Delete', // 0x70: KEYCODE_FORWARD_DEL
    113: 'Ctrl', 114: 'Ctrl',
    115: 'CapsLock', 116: 'ScrollLock',
    117: 'Meta', 118: 'Meta',
    119: 'Fn', 120: 'PrtSc', 121: 'Pause',
    122: 'Home', 123: 'End', 124: 'Insert', 125: 'Forward',
    126: 'Play', 127: 'Pause',
    131: 'F1', 132: 'F2', 133: 'F3', 134: 'F4', 135: 'F5', 136: 'F6',
    137: 'F7', 138: 'F8', 139: 'F9', 140: 'F10', 141: 'F11', 142: 'F12',
    143: 'NumLock',
    144: 'Num 0', 145: 'Num 1', 146: 'Num 2', 147: 'Num 3', 148: 'Num 4',
    149: 'Num 5', 150: 'Num 6', 151: 'Num 7', 152: 'Num 8', 153: 'Num 9',
    154: 'Num /', 155: 'Num *', 156: 'Num -', 157: 'Num +',
    158: 'Num .', 159: 'Num ,', 160: 'Num Enter', 161: 'Num =', 162: 'Num (', 163: 'Num )',
    164: 'Mute',
    187: 'Recents',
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
        PERMISSIONS.UI_OVERLAY,
        PERMISSIONS.SCREEN_READ,
        PERMISSIONS.NET_CUSTOM,
    ],

    setup(ctx) {
        ctx.ui.injectStyleUrl(CSS_URL);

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

        // 虚拟鼠标状态（媒体像素坐标系 + 绝对坐标模式标记）
        let virtualMouseX = null;
        let virtualMouseY = null;
        let hasAbsMouse = false;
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
                normX,
                normY,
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
         * 处理鼠标绝对坐标（AbsMouseEvent）及相对位移（MouseEvent）事件（0x01）
         * @param {NonNullable<ReturnType<typeof decodeMCPInputEvent>>} evt
         */
        function renderMouseEvent(evt) {
            const content = getRenderedContentRect();
            if (content.width <= 0 || content.height <= 0) return;

            const isRelMove = evt.dx !== 0 || evt.dy !== 0;
            const isExplicitAbs = evt.posX !== 0 || evt.posY !== 0;
            if (isExplicitAbs) {
                hasAbsMouse = true;
            }

            let screenX;
            let screenY;

            if (!isRelMove && (isExplicitAbs || hasAbsMouse || virtualMouseX === null)) {
                // AbsMouseEvent：0–65535 归一化绝对坐标
                const pt = mapToOverlayPoint(evt.posX, evt.posY);
                if (!pt) return;
                virtualMouseX = pt.normX * content.mediaW;
                virtualMouseY = pt.normY * content.mediaH;
                screenX = pt.x;
                screenY = pt.y;
            } else {
                // 兼容相对位移 MouseEvent 或相对模式下的原地点击
                if (virtualMouseX === null || virtualMouseY === null) {
                    virtualMouseX = content.mediaW / 2;
                    virtualMouseY = content.mediaH / 2;
                }
                virtualMouseX = Math.max(0, Math.min(content.mediaW, virtualMouseX + evt.dx));
                virtualMouseY = Math.max(0, Math.min(content.mediaH, virtualMouseY + evt.dy));
                screenX = content.left + (virtualMouseX / content.mediaW) * content.width;
                screenY = content.top + (virtualMouseY / content.mediaH) * content.height;
            }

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
            hasAbsMouse = false;
            lastMouseButtons = 0;
            keyHud.replaceChildren();
        }

        const unsubscribeMsg = ctx.net.onCustomPacket(MSG_TYPE_MCP_INPUT, (view, _rawBuffer) => {
            const decoded = decodeMCPInputEvent(view);
            if (decoded) {
                handleInputEvent(decoded);
            }
        });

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