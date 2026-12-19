// /static/builtin/mouse.js
import { definePlugin, INPUT_ACTION, MOUSE_BUTTON } from '@scrmux/sdk';

const MOUSE_SENSITIVITY = 1.0;
const MAX_SINGLE_DELTA = 500;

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
    version: '1.1.0',
    description: 'Relative mouse movement, multi-button clicks, and wheel forwarding via Pointer Lock.',
    author: 'scrmux',
    match: {
        abilities: ['can_input'],
        platforms: ['linux', 'windows'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:mouse'],

    setup(ctx) {
        const surface = ctx.screen.getInputSurface();
        if (!surface) return;

        let mouseButtonsMask = 0; // Bitmask: 1=Left, 2=Right, 4=Middle, 8=Back, 16=Forward
        let accumX = 0;
        let accumY = 0;
        let accumWheelX = 0;
        let accumWheelY = 0;

        function resetAndReleaseButtons() {
            if (mouseButtonsMask !== 0) {
                for (const bit of ALL_MOUSE_BUTTON_BITS) {
                    if (mouseButtonsMask & bit) {
                        ctx.net.sendMouse(INPUT_ACTION.UP, 0, 0, bit, 0, 0);
                    }
                }
                mouseButtonsMask = 0;
            }
            accumX = 0;
            accumY = 0;
            accumWheelX = 0;
            accumWheelY = 0;
        }
        function normalizeWheelTo120(delta, deltaMode) {
            if (deltaMode === WheelEvent.DOM_DELTA_LINE) return delta * 40;
            if (deltaMode === WheelEvent.DOM_DELTA_PAGE) return delta * 360;
            return delta * 1.2;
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
        surface.addEventListener(
            'mousedown',
            (e) => {
                if (!ctx.screen.isPointerLocked()) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    ctx.screen.requestPointerLock();
                    return;
                }

                e.preventDefault();
                e.stopPropagation();

                const pressingMask = getMouseButtonMask(e.button);
                if (pressingMask === MOUSE_BUTTON.NONE) return;

                mouseButtonsMask |= pressingMask;
                ctx.net.sendMouse(INPUT_ACTION.DOWN, 0, 0, pressingMask, 0, 0);
            },
            { signal: ctx.signal }
        );

        // 2. 监听指针锁定状态变化
        document.addEventListener('pointerlockchange', handlePointerLockChange, { signal: ctx.signal });
        document.addEventListener('mozpointerlockchange', handlePointerLockChange, { signal: ctx.signal });
        document.addEventListener('webkitpointerlockchange', handlePointerLockChange, { signal: ctx.signal });

        // 3. 相对位移、点击与滚轮事件（绑定 ctx.signal，卸载时自动销毁）
        surface.addEventListener(
            'mousemove',
            (e) => {
                if (!ctx.screen.isPointerLocked()) return;

                if (e.buttons === 0 && mouseButtonsMask !== 0) {
                    resetAndReleaseButtons();
                }

                const rawDx = e.movementX || e.mozMovementX || e.webkitMovementX || 0;
                const rawDy = e.movementY || e.mozMovementY || e.webkitMovementY || 0;
                if (Math.abs(rawDx) > MAX_SINGLE_DELTA || Math.abs(rawDy) > MAX_SINGLE_DELTA) return;

                accumX += rawDx * MOUSE_SENSITIVITY;
                accumY += rawDy * MOUSE_SENSITIVITY;
                const dx = Math.trunc(accumX);
                const dy = Math.trunc(accumY);

                if (dx !== 0 || dy !== 0) {
                    accumX -= dx;
                    accumY -= dy;
                    ctx.net.sendMouse(INPUT_ACTION.MOVE, dx, dy, mouseButtonsMask, 0, 0);
                }
            },
            { signal: ctx.signal }
        );


        surface.addEventListener(
            'mouseup',
            (e) => {
                if (!ctx.screen.isPointerLocked()) return;
                e.preventDefault();
                e.stopPropagation();

                const releasingMask = getMouseButtonMask(e.button);
                if (releasingMask === MOUSE_BUTTON.NONE) return;

                ctx.net.sendMouse(INPUT_ACTION.UP, 0, 0, releasingMask, 0, 0);
                mouseButtonsMask &= ~releasingMask;
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'wheel',
            (e) => {
                if (!ctx.screen.isPointerLocked()) return;
                e.preventDefault();
                e.stopPropagation();

                accumWheelX += normalizeWheelTo120(e.deltaX, e.deltaMode);
                accumWheelY += normalizeWheelTo120(e.deltaY, e.deltaMode);

                // 若后端按 delta / 120 整除，把下面两行改成：
                // const wx = Math.trunc(accumWheelX / 120) * 120;
                // const wy = Math.trunc(accumWheelY / 120) * 120;
                const wx = Math.trunc(accumWheelX);
                const wy = Math.trunc(accumWheelY);

                if (wx !== 0 || wy !== 0) {
                    accumWheelX -= wx;
                    accumWheelY -= wy;
                    ctx.net.sendMouse(INPUT_ACTION.MOVE, 0, 0, mouseButtonsMask, wx, wy);
                }
            },
            { passive: false, signal: ctx.signal }
        );

        // 4. 指针锁定期间拦截侧键与浏览器右键菜单
        surface.addEventListener(
            'auxclick',
            (e) => {
                if (ctx.screen.isPointerLocked()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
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