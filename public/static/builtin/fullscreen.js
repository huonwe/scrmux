// /static/builtin/fullscreen.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const FULLSCREEN_ENTER_ICON_PATH =
    'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z';
const FULLSCREEN_EXIT_ICON_PATH =
    'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z';

export const FULLSCREEN_TOOLBAR_BUTTONS = [
    {
        id: 'fullscreen-btn',
        title: 'Fullscreen',
        titleKey: 'fullscreen',
        iconPath: FULLSCREEN_ENTER_ICON_PATH,
        toggle: true,
    },
];

function getFullscreenElement() {
    return (
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement ||
        null
    );
}

async function syncKeyboardLock(isFullscreen) {
    if (!navigator.keyboard || typeof navigator.keyboard.lock !== 'function') return;
    try {
        if (isFullscreen) {
            await navigator.keyboard.lock(['Escape', 'F11']);
        } else {
            navigator.keyboard.unlock();
        }
    } catch {
        // 非 HTTPS 或部分浏览器策略拒绝时静默忽略
    }
}

export default definePlugin({
    id: 'scrmux.builtin.fullscreen',
    name: 'Fullscreen & Keyboard Lock',
    version: '1.0.0',
    description: 'Toggle container fullscreen mode with Escape/F11 keyboard lock support.',
    author: 'scrmux',
    scope: 'global',
    iconPath: FULLSCREEN_ENTER_ICON_PATH,
    permissions: [PERMISSIONS.UI_TOOLBAR],
    toolbarButtons: FULLSCREEN_TOOLBAR_BUTTONS,

    setup(ctx) {
        function enterFullscreen() {
            // 必须让包裹两个 canvas 的外层容器进入全屏，不能只让单层 canvas 全屏
            const target = ctx.screen.getContainer();
            if (!target) return;

            const requestMethod =
                target.requestFullscreen ||
                target.webkitRequestFullscreen ||
                target.mozRequestFullScreen ||
                target.msRequestFullscreen;

            if (requestMethod) {
                const ret = requestMethod.call(target);
                if (ret && typeof ret.catch === 'function') {
                    ret.catch((err) => {
                        console.error(
                            `[fullscreen] Error attempting to enable full-screen mode: ${err.message} (${err.name})`
                        );
                    });
                }
            }
        }

        function exitFullscreen() {
            if (!getFullscreenElement()) return;

            const exitMethod =
                document.exitFullscreen ||
                document.webkitExitFullscreen ||
                document.mozCancelFullScreen ||
                document.msExitFullscreen;

            if (exitMethod) {
                const ret = exitMethod.call(document);
                if (ret && typeof ret.catch === 'function') {
                    ret.catch((err) => {
                        console.error(
                            `[fullscreen] Error attempting to exit full-screen mode: ${err.message} (${err.name})`
                        );
                    });
                }
            }
        }

        function toggleFullscreen() {
            if (getFullscreenElement()) {
                exitFullscreen();
            } else {
                enterFullscreen();
            }
        }

        const btn = ctx.ui.addButton({
            id: 'fullscreen-btn',
            onClick: toggleFullscreen,
        });

        function updateButtonState(isFullscreen) {
            const label = isFullscreen
                ? ctx.i18n.t('exit_fullscreen', '退出全屏')
                : ctx.i18n.t('fullscreen', '全屏');
            btn.classList.toggle('active', isFullscreen);
            btn.setAttribute('aria-pressed', String(isFullscreen));
            btn.title = label;
            btn.setAttribute('aria-label', label);

            const pathEl = btn.querySelector('svg path');
            if (pathEl) {
                pathEl.setAttribute(
                    'd',
                    isFullscreen ? FULLSCREEN_EXIT_ICON_PATH : FULLSCREEN_ENTER_ICON_PATH
                );
            }
        }

        function handleFullscreenChange() {
            const isFullscreen = Boolean(getFullscreenElement());
            updateButtonState(isFullscreen);
            syncKeyboardLock(isFullscreen);

            // 等浏览器完成全屏布局重排后再刷新视频区域与触控坐标缓存
            requestAnimationFrame(() => {
                window.dispatchEvent(new Event('resize'));
            });
        }

        const fullscreenEvents = [
            'fullscreenchange',
            'webkitfullscreenchange',
            'mozfullscreenchange',
            'MSFullscreenChange',
        ];
        for (const evt of fullscreenEvents) {
            document.addEventListener(evt, handleFullscreenChange, { signal: ctx.signal });
        }

        // 暴露跨插件服务（供快捷键或手势插件调用）
        ctx.services.register('fullscreen:toggle', toggleFullscreen);
        ctx.services.register('fullscreen:enter', enterFullscreen);
        ctx.services.register('fullscreen:exit', exitFullscreen);

        // 初始化同步一次当前全屏状态
        updateButtonState(Boolean(getFullscreenElement()));

        ctx.onCleanup(() => {
            syncKeyboardLock(false);
            if (getFullscreenElement()) {
                exitFullscreen();
            }
        });
    },
});