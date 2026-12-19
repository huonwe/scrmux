// /static/builtin/touch.js
import { definePlugin, INPUT_ACTION, PERMISSIONS } from '@scrmux/sdk';

const WIN_HOVER_PRE_DELAY_MS = 16; // Hover 到 Down 的预热间隔（约 1 帧）
const WIN_MIN_HOLD_MS = 45;        // 最小按压保持时间（约 2~3 帧），防止 Windows 轻点被吞

function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
}

function getTouchPressure(event) {
    if (event.pointerType === 'mouse') {
        return 65535;
    }
    const pressure = typeof event.pressure === 'number' && event.pressure > 0 ? event.pressure : 1.0;
    return Math.round(clamp(pressure, 0, 1) * 65535);
}

export default definePlugin({
    id: 'scrmux.builtin.touch',
    name: 'Direct Touch Screen',
    version: '2.2.0',
    description: 'Unified Pointer Events handler for multi-touch and mouse-to-touch emulation with Windows DirectTouch support.',
    author: 'scrmux',
    match: {
        abilities: ['can_input'],
        platforms: ['linux', 'windows', 'android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: [PERMISSIONS.INPUT],

    setup(ctx) {
        const surface = ctx.screen.getInputSurface();
        if (!surface) return;

        let touchScreenEnabled = false;
        let isUnmounting = false;

        // 统一维护活跃指针（mouse / touch）
        // domPointerId -> { sdkPtrId: number, pointerType: string, lastCoords: { x, y } }
        const activePointers = new Map();
        // sdkPtrId -> { downTime, downTimer, upTimer, downSent }（Windows DirectTouch 按压保持状态）
        const touchHoldState = new Map();

        function allocatePointerId(fallbackId) {
            const used = new Set();
            for (const ptr of activePointers.values()) {
                used.add(ptr.sdkPtrId);
            }
            for (let id = 0; id < 10; id++) {
                if (!used.has(id)) return id;
            }
            return Math.abs(fallbackId) % 10;
        }

        function sendTouchEvent(action, ptrId, x, y, pressure = 65535, buttons = 1) {
            if (!ctx.net.getCapabilities()?.isWindows()) {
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

            if (action === INPUT_ACTION.CANCEL) {
                const state = touchHoldState.get(ptrId);
                if (state) {
                    if (state.downTimer) clearTimeout(state.downTimer);
                    if (state.upTimer) clearTimeout(state.upTimer);
                    touchHoldState.delete(ptrId);
                }
                ctx.net.sendTouch(INPUT_ACTION.CANCEL, ptrId, x, y, 0, 0);
                return;
            }

            if (action === INPUT_ACTION.UP) {
                const state = touchHoldState.get(ptrId);
                if (!state) {
                    ctx.net.sendTouch(INPUT_ACTION.UP, ptrId, x, y, 0, 0);
                    return;
                }

                const sendRelease = () => {
                    if (state.downTimer) clearTimeout(state.downTimer);
                    if (state.upTimer) clearTimeout(state.upTimer);
                    touchHoldState.delete(ptrId);
                    ctx.net.sendTouch(INPUT_ACTION.UP, ptrId, x, y, 0, 0);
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

        function releasePointer(domPointerId, action = INPUT_ACTION.CANCEL, event = null) {
            const ptr = activePointers.get(domPointerId);
            if (!ptr) return;

            activePointers.delete(domPointerId);

            const coords =
                (event ? ctx.screen.normalizeCoords(event.clientX, event.clientY) : null) ||
                ptr.lastCoords;

            if (coords) {
                sendTouchEvent(action, ptr.sdkPtrId, coords.x, coords.y, 0, 0);
            }

            try {
                if (surface.hasPointerCapture?.(domPointerId)) {
                    surface.releasePointerCapture(domPointerId);
                }
            } catch { }
        }

        function releasePointersByType(types, action = INPUT_ACTION.CANCEL) {
            for (const [domPointerId, ptr] of [...activePointers.entries()]) {
                if (types.includes(ptr.pointerType)) {
                    releasePointer(domPointerId, action);
                }
            }
        }

        function releaseAllInputs() {
            for (const domPointerId of [...activePointers.keys()]) {
                releasePointer(domPointerId, INPUT_ACTION.CANCEL);
            }
        }

        function clearAllHoldTimers() {
            for (const state of touchHoldState.values()) {
                if (state.downTimer) clearTimeout(state.downTimer);
                if (state.upTimer) clearTimeout(state.upTimer);
            }
            touchHoldState.clear();
        }

        // 1. 注册到默认 'pointer' 互斥槽位
        const touchMode = ctx.input.registerMode('direct-touch', {
            onActivate() {
                touchScreenEnabled = true;
            },
            onDeactivate() {
                touchScreenEnabled = false;
                releasePointersByType(['touch'], INPUT_ACTION.CANCEL);
            },
        });

        ctx.input.onSlotChange('pointer', (activeFullId) => {
            if (!activeFullId && !isUnmounting) {
                touchMode.activate();
            }
        });

        ctx.input.onSlotChange('mouse', (activeMouseMode) => {
            if (activeMouseMode) {
                releasePointersByType(['mouse'], INPUT_ACTION.CANCEL);
            }
        });

        const isMouseEmulationBlocked = () =>
            ctx.screen.isPointerLocked() || Boolean(ctx.input.getActiveMode('mouse'));

        function canAcceptPointerDown(event) {
            switch (event.pointerType) {
                case 'mouse':
                    return !isMouseEmulationBlocked() && event.button === 0;
                case 'touch':
                    return touchScreenEnabled;
                default:
                    return false;
            }
        }

        // ========== 2. Pointer Events（mouse / touch） ==========
        surface.addEventListener(
            'pointerdown',
            (event) => {
                if (!canAcceptPointerDown(event)) return;

                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (!coords) return;

                if (event.pointerType !== 'mouse') {
                    event.preventDefault();
                }

                if (activePointers.has(event.pointerId)) {
                    releasePointer(event.pointerId, INPUT_ACTION.CANCEL);
                }

                const sdkPtrId = allocatePointerId(event.pointerId);
                activePointers.set(event.pointerId, {
                    sdkPtrId,
                    pointerType: event.pointerType,
                    lastCoords: coords,
                });

                try {
                    surface.setPointerCapture(event.pointerId);
                } catch { }

                sendTouchEvent(
                    INPUT_ACTION.DOWN,
                    sdkPtrId,
                    coords.x,
                    coords.y,
                    getTouchPressure(event),
                    1
                );
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointermove',
            (event) => {
                const ptr = activePointers.get(event.pointerId);
                if (!ptr) return;

                if (ptr.pointerType === 'mouse' && isMouseEmulationBlocked()) {
                    releasePointer(event.pointerId, INPUT_ACTION.CANCEL, event);
                    return;
                }

                // 兜底：鼠标左键已物理松开但漏触发 pointerup
                if (ptr.pointerType === 'mouse' && (event.buttons & 1) === 0) {
                    releasePointer(event.pointerId, INPUT_ACTION.UP, event);
                    return;
                }

                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (coords) {
                    ptr.lastCoords = coords;
                    sendTouchEvent(
                        INPUT_ACTION.MOVE,
                        ptr.sdkPtrId,
                        coords.x,
                        coords.y,
                        getTouchPressure(event),
                        1
                    );
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointerup',
            (event) => {
                if (!activePointers.has(event.pointerId)) return;
                if (event.pointerType !== 'mouse') {
                    event.preventDefault();
                }
                releasePointer(event.pointerId, INPUT_ACTION.UP, event);
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointercancel',
            (event) => {
                if (!activePointers.has(event.pointerId)) return;
                releasePointer(event.pointerId, INPUT_ACTION.CANCEL, event);
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'lostpointercapture',
            (event) => {
                if (!activePointers.has(event.pointerId)) return;
                releasePointer(event.pointerId, INPUT_ACTION.CANCEL, event);
            },
            { signal: ctx.signal }
        );

        // 3. 切后台 / 失焦兜底释放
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

        if (!ctx.input.getActiveMode('pointer')) {
            touchMode.activate();
        }
    },
});