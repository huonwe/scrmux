// /static/capabilities/mouse.js
import { definePlugin, INPUT_ACTION, MOUSE_BUTTON } from '@scrmux/sdk';

const MOUSE_SENSITIVITY = 1.0;

const ALL_MOUSE_BUTTON_BITS = [
    MOUSE_BUTTON.LEFT,    // 1
    MOUSE_BUTTON.RIGHT,   // 2
    MOUSE_BUTTON.MIDDLE,  // 4
    MOUSE_BUTTON.BACK,    // 8
    MOUSE_BUTTON.FORWARD, // 16
];

function getMouseButtonMask(button) {
    switch (button) {
        case 0: return MOUSE_BUTTON.LEFT;
        case 2: return MOUSE_BUTTON.RIGHT;
        case 1: return MOUSE_BUTTON.MIDDLE;
        case 3: return MOUSE_BUTTON.BACK;
        case 4: return MOUSE_BUTTON.FORWARD;
        default: return MOUSE_BUTTON.NONE;
    }
}

export default definePlugin({
    id: 'scrmux.builtin.mouse',
    name: 'Pointer Lock Mouse',
    version: '1.0.0',
    description: 'Relative mouse movement, multi-button clicks, and wheel forwarding via Pointer Lock.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control'],
        platforms: ['linux', 'windows'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:mouse'],

    setup(ctx) {
        const remoteCanvas = ctx.screen.getRemoteCanvas();
        if (!remoteCanvas) return;

        let mouseButtonsMask = 0; // Bitmask: 1=Left, 2=Right, 4=Middle, 8=Back, 16=Forward
        const pendingMovement = { x: 0, y: 0, wheelY: 0 };
        let rafId = null;
        let accumX = 0;
        let accumY = 0;

        function resetAndReleaseButtons() {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            if (mouseButtonsMask !== 0) {
                for (const bit of ALL_MOUSE_BUTTON_BITS) {
                    if (mouseButtonsMask & bit) {
                        ctx.net.sendMouse(INPUT_ACTION.UP, 0, 0, bit, 0, 0);
                    }
                }
                mouseButtonsMask = 0;
            }
            pendingMovement.x = 0;
            pendingMovement.y = 0;
            pendingMovement.wheelY = 0;
            accumX = 0;
            accumY = 0;
        }

        function flushPendingEvents(actionType = INPUT_ACTION.MOVE, buttonsOverride) {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }

            if (
                actionType === INPUT_ACTION.MOVE &&
                pendingMovement.x === 0 &&
                pendingMovement.y === 0 &&
                pendingMovement.wheelY === 0
            ) {
                return;
            }

            accumX += pendingMovement.x * MOUSE_SENSITIVITY;
            accumY += pendingMovement.y * MOUSE_SENSITIVITY;
            const dx = Math.trunc(accumX);
            const dy = Math.trunc(accumY);
            accumX -= dx;
            accumY -= dy;

            const wheel = pendingMovement.wheelY;
            const buttons = buttonsOverride !== undefined ? buttonsOverride : mouseButtonsMask;

            if (dx !== 0 || dy !== 0 || wheel !== 0 || actionType !== INPUT_ACTION.MOVE) {
                ctx.net.sendMouse(actionType, dx, dy, buttons, 0, wheel * 120);
            }

            pendingMovement.x = 0;
            pendingMovement.y = 0;
            pendingMovement.wheelY = 0;
        }

        function scheduleSend() {
            if (rafId !== null) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                flushPendingEvents(INPUT_ACTION.MOVE);
            });
        }

        // 注册到 'mouse' 互斥槽位：仅在真正进入 Pointer Lock 时激活，
        // 未锁定时保持空闲，允许 touch.js 的鼠标模拟单点触控正常工作
        const mouseMode = ctx.input.registerMode(
            'pointer-lock',
            {
                onDeactivate() {
                    resetAndReleaseButtons();
                    if (ctx.screen.isPointerLocked()) {
                        ctx.screen.exitPointerLock();
                    }
                },
            },
            'mouse'
        );

        function handlePointerLockChange() {
            if (ctx.screen.isPointerLocked()) {
                mouseMode.activate();
            } else {
                mouseMode.deactivate();
            }
        }

        // 1. 点击视频区域请求锁定鼠标
        remoteCanvas.addEventListener(
            'mousedown',
            (e) => {
                if (!ctx.screen.isPointerLocked()) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    ctx.screen.requestPointerLock();
                }
            },
            { signal: ctx.signal }
        );

        // 2. 监听指针锁定状态变化
        document.addEventListener('pointerlockchange', handlePointerLockChange, { signal: ctx.signal });
        document.addEventListener('mozpointerlockchange', handlePointerLockChange, { signal: ctx.signal });
        document.addEventListener('webkitpointerlockchange', handlePointerLockChange, { signal: ctx.signal });

        // 3. 相对位移、点击与滚轮事件（绑定 ctx.signal，卸载时自动销毁）
        document.addEventListener(
            'mousemove',
            (e) => {
                if (!ctx.screen.isPointerLocked()) return;

                // 浏览器显示所有物理按键均已松开，但内部掩码仍有残留时，强制释放
                if (e.buttons === 0 && mouseButtonsMask !== 0) {
                    resetAndReleaseButtons();
                }

                const dx = e.movementX || e.mozMovementX || e.webkitMovementX || 0;
                const dy = e.movementY || e.mozMovementY || e.webkitMovementY || 0;
                pendingMovement.x += dx;
                pendingMovement.y += dy;
                scheduleSend();
            },
            { signal: ctx.signal }
        );

        document.addEventListener(
            'mousedown',
            (e) => {
                if (!ctx.screen.isPointerLocked()) return;
                e.preventDefault();
                e.stopPropagation();

                flushPendingEvents(INPUT_ACTION.MOVE);

                const pressingMask = getMouseButtonMask(e.button);
                if (pressingMask === MOUSE_BUTTON.NONE) return;

                mouseButtonsMask |= pressingMask;
                ctx.net.sendMouse(INPUT_ACTION.DOWN, 0, 0, pressingMask, 0, 0);
            },
            { signal: ctx.signal }
        );

        document.addEventListener(
            'mouseup',
            (e) => {
                if (!ctx.screen.isPointerLocked()) return;
                e.preventDefault();
                e.stopPropagation();

                flushPendingEvents(INPUT_ACTION.MOVE);

                const releasingMask = getMouseButtonMask(e.button);
                if (releasingMask === MOUSE_BUTTON.NONE) return;

                ctx.net.sendMouse(INPUT_ACTION.UP, 0, 0, releasingMask, 0, 0);
                mouseButtonsMask &= ~releasingMask;
            },
            { signal: ctx.signal }
        );

        document.addEventListener(
            'wheel',
            (e) => {
                if (!ctx.screen.isPointerLocked()) return;
                e.preventDefault();

                pendingMovement.wheelY += Math.sign(e.deltaY);
                scheduleSend();
            },
            { passive: false, signal: ctx.signal }
        );

        // 4. 指针锁定期间拦截侧键与浏览器右键菜单
        document.addEventListener(
            'auxclick',
            (e) => {
                if (ctx.screen.isPointerLocked()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            },
            { signal: ctx.signal }
        );

        document.addEventListener(
            'contextmenu',
            (e) => {
                if (ctx.screen.isPointerLocked()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            },
            { signal: ctx.signal }
        );

        // 5. 插件禁用或卸载时释放所有按键并退出指针锁定
        ctx.onCleanup(() => {
            resetAndReleaseButtons();
            if (ctx.screen.isPointerLocked()) {
                ctx.screen.exitPointerLock();
            }
        });
    },
});