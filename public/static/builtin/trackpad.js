// /static/builtin/trackpad.js
import { definePlugin, INPUT_ACTION, MOUSE_BUTTON, PERMISSIONS } from '@scrmux/sdk';

const TRACKPAD_ICON_PATH =
    'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 11H4V6h16v9zM4 18v-1h7v1H4zm9 0v-1h7v1h-7z';

const TRACKPAD_SENSITIVITY = 1.5;
const DOUBLE_TAP_WINDOW_MS = 280;
const DOUBLE_TAP_MAX_DIST = 40;
const TWO_FINGER_LOCK_THRESHOLD = 10; // 区分“双指滚动”与“双指缩放”的判定阈值(px)
const PINCH_SENSITIVITY = 18;         // 缩放灵敏度，数值越小缩放越快
const SCROLL_MULTIPLIER = 120 / 24;

function getTwoFingerMetrics(activeTouches) {
    const iter = activeTouches.values();
    const first = iter.next().value;
    const second = iter.next().value;
    const dx = second.clientX - first.clientX;
    const dy = second.clientY - first.clientY;
    return {
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
        dist: Math.hypot(dx, dy),
    };
}

export const TRACKPAD_TOOLBAR_BUTTONS = [
    {
        id: 'gamestreamTrackpadToggleBtn',
        title: 'Trackpad',
        iconPath: TRACKPAD_ICON_PATH,
        toggle: true,
    },
];

export default definePlugin({
    id: 'scrmux.builtin.trackpad',
    name: 'Touchpad Mode',
    version: '1.1.0',
    description: 'Relative trackpad pointer control with two-finger scroll, pinch-to-zoom, and tap gestures.',
    author: 'scrmux',
    iconPath: TRACKPAD_ICON_PATH,
    match: {
        abilities: ['can_input'],
        platforms: ['linux', 'windows'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: [
        PERMISSIONS.INPUT,
        PERMISSIONS.UI,
    ],
    toolbarButtons: TRACKPAD_TOOLBAR_BUTTONS,

    setup(ctx) {
        const surface = ctx.screen.getInputSurface();
        if (!surface) return;

        /** @type {Map<number, { clientX: number, clientY: number }>} 仅追踪 pointerType === 'touch' 的活跃触点 */
        const activeTouches = new Map();

        let enabled = false;
        let tpMode = 'idle'; // 'idle' | 'one' | 'two'
        let twoFingerIntent = 'undecided'; // 'undecided' | 'scroll' | 'pinch'
        let tpStartTime = 0;
        let tpMovedDist = 0;
        let tpLastX = 0;
        let tpLastY = 0;
        let tpLastDist = 0;
        let tpAccumX = 0;
        let tpAccumY = 0;
        let tpScrollAccumX = 0;
        let tpScrollAccumY = 0;
        let tpPinchAccum = 0;
        let tpPanTotal = 0;
        let tpPinchTotal = 0;
        let tpCanceled = false;

        const sendMouse = (action, dx, dy, buttons = MOUSE_BUTTON.NONE, wheelX = 0, wheelY = 0) => {
            ctx.net.sendMouse(action, dx, dy, buttons, wheelX, wheelY);
        };

        // 单击延迟确认 & 双击按住拖拽 & Ctrl 键状态
        let pendingTap = false;
        let pendingTapTimer = null;
        let lastTapX = 0;
        let lastTapY = 0;
        let isLeftDragging = false;
        let isCtrlHeld = false;

        const clearPendingTap = () => {
            if (pendingTapTimer !== null) {
                clearTimeout(pendingTapTimer);
                pendingTapTimer = null;
            }
            pendingTap = false;
        };

        const flushPendingTap = () => {
            if (pendingTap) {
                clearPendingTap();
                sendMouse(INPUT_ACTION.DOWN, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
                sendMouse(INPUT_ACTION.UP, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
            }
        };

        const releaseLeftDrag = () => {
            if (isLeftDragging) {
                isLeftDragging = false;
                sendMouse(INPUT_ACTION.UP, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
            }
        };

        const setCtrlHeld = (held) => {
            if (isCtrlHeld !== held) {
                isCtrlHeld = held;
                ctx.services.invoke('keyboard:setModifier', 'ControlLeft', held);
            }
        };

        const releasePointerCaptureSafe = (pointerId) => {
            try {
                if (surface.hasPointerCapture?.(pointerId)) {
                    surface.releasePointerCapture(pointerId);
                }
            } catch { }
        };

        const resetGestureState = () => {
            clearPendingTap();
            releaseLeftDrag();
            setCtrlHeld(false);
            for (const pointerId of activeTouches.keys()) {
                releasePointerCaptureSafe(pointerId);
            }
            activeTouches.clear();
            tpMode = 'idle';
            twoFingerIntent = 'undecided';
            tpCanceled = false;
        };

        // 1. 注册到默认 'pointer' 互斥槽位（后续 touch 插件激活时会自动触发这里的 onDeactivate）
        const pointerMode = ctx.input.registerMode('trackpad', {
            onActivate() {
                enabled = true;
                btn.classList.add('active');
                btn.setAttribute('aria-pressed', 'true');
                ctx.ui.toast(ctx.i18n.t('gamestream_trackpad_on', '触摸板模式已开启'), 1500);
            },
            onDeactivate() {
                if (!enabled) return;
                enabled = false;
                resetGestureState();
                btn.classList.remove('active');
                btn.setAttribute('aria-pressed', 'false');
                ctx.ui.toast(ctx.i18n.t('gamestream_trackpad_off', '触摸板模式已关闭'), 1500);
            },
        });

        // 2. 按 id 认领 manifest.toolbarButtons 中声明的按钮并绑定切换事件
        const btn = ctx.ui.addButton({
            id: 'gamestreamTrackpadToggleBtn',
            onClick: () => pointerMode.toggle(),
        });
        btn.setAttribute('aria-pressed', 'false');

        // 3. Pointer Events 监听（仅处理 pointerType === 'touch'，避免拦截 pen / mouse）
        surface.addEventListener(
            'pointerdown',
            (e) => {
                if (!enabled || e.pointerType !== 'touch') return;
                e.preventDefault();

                activeTouches.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
                try {
                    surface.setPointerCapture(e.pointerId);
                } catch { }

                const now = Date.now();

                if (activeTouches.size === 1) {
                    setCtrlHeld(false);
                    tpMode = 'one';
                    tpStartTime = now;
                    tpMovedDist = 0;
                    tpAccumX = 0;
                    tpAccumY = 0;
                    tpLastX = e.clientX;
                    tpLastY = e.clientY;
                    tpCanceled = false;

                    if (pendingTap) {
                        const distFromLastTap = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
                        if (distFromLastTap <= DOUBLE_TAP_MAX_DIST) {
                            // 窗口期内二次落指：取消单击延迟，直接发送唯一一次 DOWN 进入拖拽
                            clearPendingTap();
                            isLeftDragging = true;
                            sendMouse(INPUT_ACTION.DOWN, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
                        } else {
                            // 两次落点过远：先结算上一次单击
                            flushPendingTap();
                        }
                    }
                } else if (activeTouches.size === 2) {
                    flushPendingTap();
                    releaseLeftDrag();

                    tpMode = 'two';
                    twoFingerIntent = 'undecided';
                    tpStartTime = now;
                    tpMovedDist = 0;
                    tpScrollAccumX = 0;
                    tpScrollAccumY = 0;
                    tpPinchAccum = 0;
                    tpPanTotal = 0;
                    tpPinchTotal = 0;

                    const m = getTwoFingerMetrics(activeTouches);
                    tpLastX = m.x;
                    tpLastY = m.y;
                    tpLastDist = m.dist;
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointermove',
            (e) => {
                if (!enabled || e.pointerType !== 'touch') return;
                const point = activeTouches.get(e.pointerId);
                if (!point) return;

                point.clientX = e.clientX;
                point.clientY = e.clientY;

                if (tpMode === 'one' && activeTouches.size === 1) {
                    const dx = e.clientX - tpLastX;
                    const dy = e.clientY - tpLastY;
                    tpLastX = e.clientX;
                    tpLastY = e.clientY;
                    tpMovedDist += Math.hypot(dx, dy);

                    tpAccumX += dx * TRACKPAD_SENSITIVITY;
                    tpAccumY += dy * TRACKPAD_SENSITIVITY;
                    const sendX = Math.trunc(tpAccumX);
                    const sendY = Math.trunc(tpAccumY);
                    if (sendX !== 0 || sendY !== 0) {
                        tpAccumX -= sendX;
                        tpAccumY -= sendY;
                        const buttons = isLeftDragging ? MOUSE_BUTTON.LEFT : MOUSE_BUTTON.NONE;
                        sendMouse(INPUT_ACTION.MOVE, sendX, sendY, buttons, 0, 0);
                    }
                } else if (tpMode === 'two' && activeTouches.size >= 2) {
                    const m = getTwoFingerMetrics(activeTouches);
                    const dx = m.x - tpLastX;
                    const dy = m.y - tpLastY;
                    const dDist = m.dist - tpLastDist; // > 0 双指张开(放大)，< 0 双指捏合(缩小)

                    tpLastX = m.x;
                    tpLastY = m.y;
                    tpLastDist = m.dist;

                    const panStep = Math.hypot(dx, dy);
                    tpMovedDist += panStep;
                    tpPanTotal += panStep;
                    tpPinchTotal += Math.abs(dDist);

                    // 1. 尚未锁定意图时，根据累计位移判断是“同向滚动”还是“双指缩放”
                    if (twoFingerIntent === 'undecided') {
                        if (tpPinchTotal > TWO_FINGER_LOCK_THRESHOLD && tpPinchTotal > tpPanTotal) {
                            twoFingerIntent = 'pinch';
                            setCtrlHeld(true);
                        } else if (tpPanTotal > TWO_FINGER_LOCK_THRESHOLD) {
                            twoFingerIntent = 'scroll';
                        }
                    }

                    // 2. 执行对应的滚动或缩放
                    if (twoFingerIntent === 'pinch') {
                        tpPinchAccum -= dDist / PINCH_SENSITIVITY;
                        const zoomStep = Math.trunc(tpPinchAccum);
                        if (zoomStep !== 0) {
                            tpPinchAccum -= zoomStep;
                            sendMouse(INPUT_ACTION.MOVE, 0, 0, MOUSE_BUTTON.NONE, 0, zoomStep * 120);
                        }
                    } else if (twoFingerIntent === 'scroll') {
                        tpScrollAccumX += dx * SCROLL_MULTIPLIER;
                        tpScrollAccumY -= dy * SCROLL_MULTIPLIER;
                        const sx = Math.trunc(tpScrollAccumX);
                        const sy = Math.trunc(tpScrollAccumY);
                        if (sx !== 0 || sy !== 0) {
                            tpScrollAccumX -= sx;
                            tpScrollAccumY -= sy;
                            sendMouse(INPUT_ACTION.MOVE, 0, 0, MOUSE_BUTTON.NONE, sx, sy);
                        }
                    }
                }
            },
            { signal: ctx.signal }
        );

        const endTrackpad = (e) => {
            if (!enabled || e.pointerType !== 'touch') return;
            if (!activeTouches.has(e.pointerId)) return;

            activeTouches.delete(e.pointerId);
            releasePointerCaptureSafe(e.pointerId);

            const isPointerUp = e.type === 'pointerup';
            if (!isPointerUp) {
                tpCanceled = true;
            }

            if (activeTouches.size === 0) {
                const now = Date.now();
                const elapsed = now - tpStartTime;
                const cleanEnd = isPointerUp && !tpCanceled;

                setCtrlHeld(false);

                if (isLeftDragging) {
                    releaseLeftDrag();
                    // 第二下同样是短促轻触且未移动 -> 补发第二击，完成正常双击
                    if (cleanEnd && elapsed < 250 && tpMovedDist < 8) {
                        sendMouse(INPUT_ACTION.DOWN, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
                        sendMouse(INPUT_ACTION.UP, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
                    }
                } else if (cleanEnd && tpMode === 'one' && elapsed < 250 && tpMovedDist < 8) {
                    // 第一次轻触抬起：延迟 DOUBLE_TAP_WINDOW_MS 再决定是单击还是拖拽/双击
                    flushPendingTap();
                    pendingTap = true;
                    lastTapX = tpLastX;
                    lastTapY = tpLastY;
                    pendingTapTimer = setTimeout(() => {
                        pendingTapTimer = null;
                        pendingTap = false;
                        sendMouse(INPUT_ACTION.DOWN, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
                        sendMouse(INPUT_ACTION.UP, 0, 0, MOUSE_BUTTON.LEFT, 0, 0);
                    }, DOUBLE_TAP_WINDOW_MS);
                } else if (
                    cleanEnd &&
                    tpMode === 'two' &&
                    twoFingerIntent === 'undecided' &&
                    elapsed < 300 &&
                    tpMovedDist < 12
                ) {
                    flushPendingTap();
                    sendMouse(INPUT_ACTION.DOWN, 0, 0, MOUSE_BUTTON.RIGHT, 0, 0);
                    sendMouse(INPUT_ACTION.UP, 0, 0, MOUSE_BUTTON.RIGHT, 0, 0);
                }

                tpMode = 'idle';
                twoFingerIntent = 'undecided';
                tpCanceled = false;
            }
        };

        surface.addEventListener('pointerup', endTrackpad, { signal: ctx.signal });
        surface.addEventListener('pointercancel', endTrackpad, { signal: ctx.signal });
        surface.addEventListener('lostpointercapture', endTrackpad, { signal: ctx.signal });
        window.addEventListener('blur', resetGestureState, { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) resetGestureState();
            },
            { signal: ctx.signal }
        );

        // 4. 卸载兜底
        ctx.onCleanup(() => {
            resetGestureState();
        });

        // 默认开启触摸板模式
        pointerMode.activate();
    },
});