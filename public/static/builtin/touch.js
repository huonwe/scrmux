// /static/capabilities/touch.js
import { definePlugin, INPUT_ACTION } from '@scrmux/sdk';

const WIN_HOVER_PRE_DELAY_MS = 16; // Hover 到 Down 的预热间隔（约 1 帧）
const WIN_MIN_HOLD_MS = 45;        // 最小按压保持时间（约 2~3 帧），防止 Windows 轻点被吞

function getTouchPressure(touch) {
    const force = typeof touch.force === 'number' && touch.force > 0 ? touch.force : 1.0;
    return Math.max(0, Math.min(65535, Math.round(force * 65535)));
}

export default definePlugin({
    id: 'scrmux.builtin.touch',
    name: 'Direct Touch Screen',
    version: '1.0.0',
    description: 'Multi-touch direct screen input and mouse-to-touch emulation with Windows DirectTouch hover pre-warm.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control'],
        platforms: ['linux', 'windows', 'android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:touch'],

    setup(ctx) {
        const canvas = ctx.screen.getRemoteCanvas();
        if (!canvas) return;

        let touchScreenEnabled = false;
        let isUnmounting = false;

        // 记录每根手指的按下状态与延迟定时器（支持多点触控并发）
        // ptrId -> { downTime: number, downTimer: number | null, upTimer: number | null, downSent: boolean }
        const touchHoldState = new Map();
        const pendingMoveEvents = new Map(); // pointerId -> { x, y, pressure }
        const activeTouches = new Map();     // touch.identifier -> pointerId (0~9)
        const lastValidCoords = new Map();   // pointerId -> { x, y }

        let activeMousePointer = null;
        let rafId = null;

        function allocatePointerId(identifier) {
            const used = new Set(activeTouches.values());
            for (let id = 0; id < 10; id++) {
                if (!used.has(id)) return id;
            }
            return identifier % 10;
        }

        function sendTouchEvent(action, ptrId, x, y, pressure = 65535, buttons = 1) {
            // 非 Windows 平台直接透传
            if (!ctx.net.getCapabilities()?.is_windows) {
                ctx.net.sendTouch(action, ptrId, x, y, pressure, buttons);
                return;
            }

            // ========== Windows DirectTouch 增强逻辑 ==========
            if (action === INPUT_ACTION.DOWN) {
                const prev = touchHoldState.get(ptrId);
                if (prev?.downTimer) clearTimeout(prev.downTimer);
                if (prev?.upTimer) clearTimeout(prev.upTimer);

                const state = {
                    downTime: performance.now(),
                    downTimer: null,
                    upTimer: null,
                    downSent: false,
                };
                touchHoldState.set(ptrId, state);

                // 1. 先发送 HOVER 让目标控件获得焦点
                ctx.net.sendTouch(INPUT_ACTION.HOVER, ptrId, x, y, 0, 0);

                // 2. 延迟 1 帧后发送真正的触摸 DOWN
                state.downTimer = setTimeout(() => {
                    state.downTimer = null;
                    if (touchHoldState.get(ptrId) !== state) return;
                    state.downSent = true;
                    state.downTime = performance.now();
                    ctx.net.sendTouch(INPUT_ACTION.DOWN, ptrId, x, y, pressure, buttons);
                }, WIN_HOVER_PRE_DELAY_MS);
                return;
            }

            if (action === INPUT_ACTION.MOVE) {
                const state = touchHoldState.get(ptrId);
                if (state && !state.downSent) {
                    ctx.net.sendTouch(INPUT_ACTION.HOVER, ptrId, x, y, 0, 0);
                } else {
                    ctx.net.sendTouch(INPUT_ACTION.MOVE, ptrId, x, y, pressure, buttons);
                }
                return;
            }

            if (action === INPUT_ACTION.UP || action === INPUT_ACTION.CANCEL) {
                const state = touchHoldState.get(ptrId);
                if (!state) {
                    ctx.net.sendTouch(action, ptrId, x, y, 0, 0);
                    return;
                }

                const sendRelease = () => {
                    if (state.downTimer) clearTimeout(state.downTimer);
                    if (state.upTimer) clearTimeout(state.upTimer);
                    touchHoldState.delete(ptrId);
                    ctx.net.sendTouch(action, ptrId, x, y, 0, 0);
                };

                if (!state.downSent) {
                    state.upTimer = setTimeout(sendRelease, WIN_HOVER_PRE_DELAY_MS + WIN_MIN_HOLD_MS);
                    return;
                }

                const elapsed = performance.now() - state.downTime;
                const remaining = WIN_MIN_HOLD_MS - elapsed;
                if (remaining > 0) {
                    state.upTimer = setTimeout(sendRelease, remaining);
                } else {
                    sendRelease();
                }
            }
        }

        function scheduleMoveSend() {
            if (rafId === null && pendingMoveEvents.size > 0) {
                rafId = requestAnimationFrame(() => {
                    rafId = null;
                    pendingMoveEvents.forEach((data, pointerId) => {
                        sendTouchEvent(INPUT_ACTION.MOVE, pointerId, data.x, data.y, data.pressure, 1);
                    });
                    pendingMoveEvents.clear();
                });
            }
        }

        function releaseMousePointer(action = INPUT_ACTION.CANCEL) {
            pendingMoveEvents.delete(0);
            if (activeMousePointer !== null) {
                const coords = lastValidCoords.get(0);
                if (coords) {
                    sendTouchEvent(action, 0, coords.x, coords.y, 0, 0);
                }
                lastValidCoords.delete(0);
                activeMousePointer = null;
            }
        }

        function releaseTouchPointers() {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            pendingMoveEvents.clear();

            activeTouches.forEach((pointerId) => {
                const coords = lastValidCoords.get(pointerId);
                if (coords) {
                    sendTouchEvent(INPUT_ACTION.CANCEL, pointerId, coords.x, coords.y, 0, 0);
                }
                lastValidCoords.delete(pointerId);
            });
            activeTouches.clear();
        }

        function clearAllHoldTimers() {
            for (const state of touchHoldState.values()) {
                if (state.downTimer) clearTimeout(state.downTimer);
                if (state.upTimer) clearTimeout(state.upTimer);
            }
            touchHoldState.clear();
        }

        function releaseAllInputs() {
            releaseMousePointer(INPUT_ACTION.CANCEL);
            releaseTouchPointers();
        }

        // 1. 注册到默认 'pointer' 互斥槽位（与 trackpad 互斥，替代原 GSTrackpadEnabled()）
        const touchMode = ctx.input.registerMode('direct-touch', {
            onActivate() {
                touchScreenEnabled = true;
            },
            onDeactivate() {
                touchScreenEnabled = false;
                releaseTouchPointers();
            },
        });

        // 当用户关闭 Trackpad（槽位变空）时，自动接管为直接触控模式
        ctx.input.onSlotChange('pointer', (activeFullId) => {
            if (!activeFullId && !isUnmounting) {
                touchMode.activate();
            }
        });

        // 当 UHID 鼠标模式接管 'mouse' 槽位时，立即释放鼠标模拟的触控点
        ctx.input.onSlotChange('mouse', (activeMouseMode) => {
            if (activeMouseMode) {
                releaseMousePointer(INPUT_ACTION.CANCEL);
            }
        });

        const isMouseEmulationBlocked = () =>
            ctx.screen.isPointerLocked() || Boolean(ctx.input.getActiveMode('mouse'));

        // ========== 2. 鼠标模拟单点触控 ==========
        canvas.addEventListener(
            'mousedown',
            (event) => {
                if (isMouseEmulationBlocked()) return;
                if (event.button !== 0) return;

                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (!coords) return;

                activeMousePointer = 0;
                lastValidCoords.set(0, coords);
                sendTouchEvent(INPUT_ACTION.DOWN, 0, coords.x, coords.y, 65535, 1);
            },
            { signal: ctx.signal }
        );

        canvas.addEventListener(
            'mousemove',
            (event) => {
                if (isMouseEmulationBlocked()) return;
                if (activeMousePointer !== null && (event.buttons & 1)) {
                    const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                    if (coords) {
                        lastValidCoords.set(0, coords);
                        pendingMoveEvents.set(0, { ...coords, pressure: 65535 });
                        scheduleMoveSend();
                    }
                }
            },
            { signal: ctx.signal }
        );

        window.addEventListener(
            'mouseup',
            (event) => {
                if (event.button !== 0 || activeMousePointer === null) return;

                pendingMoveEvents.delete(0);
                const coords =
                    ctx.screen.normalizeCoords(event.clientX, event.clientY) || lastValidCoords.get(0);
                if (coords) {
                    sendTouchEvent(INPUT_ACTION.UP, 0, coords.x, coords.y, 0, 0);
                }
                lastValidCoords.delete(0);
                activeMousePointer = null;
            },
            { signal: ctx.signal }
        );

        // ========== 3. 触屏多点触控 ==========
        canvas.addEventListener(
            'touchstart',
            (event) => {
                if (!touchScreenEnabled) return;
                if (event.cancelable) event.preventDefault();

                for (let i = 0; i < event.changedTouches.length; i++) {
                    const touch = event.changedTouches[i];
                    const coords = ctx.screen.normalizeCoords(touch.clientX, touch.clientY);
                    if (!coords) continue;

                    const pointerId = allocatePointerId(touch.identifier);
                    activeTouches.set(touch.identifier, pointerId);
                    lastValidCoords.set(pointerId, coords);

                    const pressure = getTouchPressure(touch);
                    sendTouchEvent(INPUT_ACTION.DOWN, pointerId, coords.x, coords.y, pressure, 1);
                }
            },
            { passive: false, signal: ctx.signal }
        );

        canvas.addEventListener(
            'touchmove',
            (event) => {
                if (!touchScreenEnabled) return;
                if (event.cancelable) event.preventDefault();

                for (let i = 0; i < event.changedTouches.length; i++) {
                    const touch = event.changedTouches[i];
                    const pointerId = activeTouches.get(touch.identifier);
                    if (pointerId === undefined) continue;

                    const coords = ctx.screen.normalizeCoords(touch.clientX, touch.clientY);
                    if (coords) {
                        lastValidCoords.set(pointerId, coords);
                        const pressure = getTouchPressure(touch);
                        pendingMoveEvents.set(pointerId, { ...coords, pressure });
                    }
                }
                scheduleMoveSend();
            },
            { passive: false, signal: ctx.signal }
        );

        const handleTouchRelease = (event, action) => {
            let handled = false;
            for (let i = 0; i < event.changedTouches.length; i++) {
                const touch = event.changedTouches[i];
                const pointerId = activeTouches.get(touch.identifier);
                if (pointerId === undefined) continue;

                handled = true;
                pendingMoveEvents.delete(pointerId);

                const coords =
                    ctx.screen.normalizeCoords(touch.clientX, touch.clientY) ||
                    lastValidCoords.get(pointerId);
                if (coords) {
                    sendTouchEvent(action, pointerId, coords.x, coords.y, 0, 0);
                }
                lastValidCoords.delete(pointerId);
                activeTouches.delete(touch.identifier);
            }
            if (handled && event.cancelable) {
                event.preventDefault();
            }
        };

        canvas.addEventListener(
            'touchend',
            (event) => handleTouchRelease(event, INPUT_ACTION.UP),
            { passive: false, signal: ctx.signal }
        );

        canvas.addEventListener(
            'touchcancel',
            (event) => handleTouchRelease(event, INPUT_ACTION.CANCEL),
            { passive: false, signal: ctx.signal }
        );

        // 切后台/失焦时释放所有按住的手指或鼠标
        window.addEventListener('blur', releaseAllInputs, { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) releaseAllInputs();
            },
            { signal: ctx.signal }
        );

        // 4. 插件卸载清理
        ctx.onCleanup(() => {
            isUnmounting = true;
            releaseAllInputs();
            clearAllHoldTimers();
        });

        // 若当前 pointer 槽位空闲（如 Android 端未加载 Trackpad），立即激活直接触控
        if (!ctx.input.getActiveMode('pointer')) {
            touchMode.activate();
        }
    },
});