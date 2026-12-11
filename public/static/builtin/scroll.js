// /static/capabilities/scroll.js
import { definePlugin } from '@scrmux/sdk';

const SCROLL_SCALE = 30; // 调整此值以改变滚动灵敏度
const INT16_MIN = -32768;
const INT16_MAX = 32767;

function clampInt16(val) {
    return Math.max(INT16_MIN, Math.min(INT16_MAX, val));
}

export default definePlugin({
    id: 'scrmux.builtin.scroll',
    name: 'Android Wheel Scroll',
    version: '1.0.0',
    description: 'Forwards mouse wheel events as Scrcpy coordinate-based scroll packets on Android.',
    author: 'scrmux',
    match: {
        requiresCapabilities: ['can_control'],
        platforms: ['android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: ['input:touch'],

    setup(ctx) {
        const canvas = ctx.screen.getRemoteCanvas();
        if (!canvas) return;

        // 每个插件实例独立的累积状态，避免多会话残留
        const pendingScroll = { x: 0, y: 0, hScroll: 0, vScroll: 0 };
        let rafId = null;

        function resetPendingScroll() {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            pendingScroll.hScroll = 0;
            pendingScroll.vScroll = 0;
        }

        function sendPendingScroll() {
            const rawH = Math.trunc(pendingScroll.hScroll);
            const rawV = Math.trunc(pendingScroll.vScroll);
            if (rawH === 0 && rawV === 0) return;

            const hStep = clampInt16(rawH);
            const vStep = clampInt16(rawV);
            pendingScroll.hScroll -= hStep;
            pendingScroll.vScroll -= vStep;

            ctx.net.sendScroll(pendingScroll.x, pendingScroll.y, hStep, vStep, 0);
        }

        // UHID 鼠标接管 'mouse' 槽位时，清空未发出的滚动缓冲
        ctx.input.onSlotChange('mouse', (activeMouseMode) => {
            if (activeMouseMode) {
                resetPendingScroll();
            }
        });

        canvas.addEventListener(
            'wheel',
            (event) => {
                // UHID 模式下交由 mouse_uhid 插件处理（替代原 UHIDMouseEnabled()）
                if (ctx.input.getActiveMode('mouse')) return;
                if (event.cancelable) event.preventDefault();

                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (!coords) return;

                pendingScroll.x = coords.x;
                pendingScroll.y = coords.y;
                pendingScroll.hScroll += Math.round(event.deltaX * SCROLL_SCALE);
                pendingScroll.vScroll += -event.deltaY * SCROLL_SCALE;

                if (rafId === null) {
                    rafId = requestAnimationFrame(() => {
                        rafId = null;
                        sendPendingScroll();
                    });
                }
            },
            { passive: false, signal: ctx.signal }
        );

        ctx.onCleanup(() => {
            resetPendingScroll();
        });
    },
});