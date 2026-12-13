// /static/builtin/files-android.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const FILES_ICON_PATH = 'M10 4H2v16h20V6H12l-2-2zm10 14H4V8h16v10z';

const CSS_URL = new URL('./files-android.css', import.meta.url).href;

export const FILES_ANDROID_TOOLBAR_BUTTONS = [
    {
        id: 'android-files-btn',
        title: 'File Manager',
        titleKey: 'file_manager',
        iconPath: FILES_ICON_PATH,
        toggle: true,
    },
];

export default definePlugin({
    id: 'scrmux.builtin.files-android',
    name: 'Android File Transfer & Manager',
    version: '1.0.0',
    description: 'Drag-and-drop file/APK push and remote /sdcard file browser for Android devices.',
    author: 'scrmux',
    iconPath: FILES_ICON_PATH,
    match: {
        abilities: ['can_input'],
        platforms: ['android'],
        protocols: ['scrcpy'],
        requiredPermissionMask: 0b011, // PERMISSION_CONTROL
    },
    permissions: [PERMISSIONS.UI_TOOLBAR, PERMISSIONS.UI_OVERLAY],
    toolbarButtons: FILES_ANDROID_TOOLBAR_BUTTONS,

    setup(ctx) {
        const container = ctx.screen.getContainer();
        if (!container) return;

        if (getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
        }

        // 1. 注入样式表（插件卸载时由 ctx.ui 自动移除）
        ctx.ui.injectStyleUrl(CSS_URL);

        // 2. 初始化文件管理器弹窗与工具栏按钮
        initFileManager(ctx, container);

        // 3. 创建拖拽提示遮罩层（由 ctx.ui 追踪，卸载时自动清理）
        const overlay = ctx.ui.createOverlay('scrmux-files-drop-overlay');
        // 清除 createOverlay 默认内联 zIndex: 20，交由 .scrmux-files-drop-overlay 样式的 z-index: 9999 控制
        overlay.style.zIndex = '';
        overlay.innerHTML = `
            <svg class="scrmux-files-drop-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/>
            </svg>
            <div class="scrmux-files-drop-title"></div>
            <div class="scrmux-files-drop-hint"></div>`;
        overlay.querySelector('.scrmux-files-drop-title').textContent = ctx.i18n.t('file_drop_title');
        overlay.querySelector('.scrmux-files-drop-hint').textContent = ctx.i18n.t('file_drop_hint');

        let depth = 0; // dragenter/dragleave 会在子元素间反复触发，用计数避免闪烁

        const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
        const showOverlay = () => overlay.classList.add('is-visible');
        const hideOverlay = () => {
            depth = 0;
            overlay.classList.remove('is-visible');
        };

        async function pushFile(file) {
            if (ctx.signal.aborted) return;
            const sessionID = ctx.net.getSessionId();
            if (!sessionID) {
                console.error('Session ID not available');
                ctx.ui.toast(ctx.i18n.t('file_session_not_ready'), 3000);
                return;
            }

            ctx.ui.toast(ctx.i18n.t('file_sending', { name: file.name }), 3000);
            try {
                const url = `/api/android/pushfile?session_id=${encodeURIComponent(sessionID)}&filename=${encodeURIComponent(file.name)}`;
                // 服务端依赖 Content-Length，直接以 File 作为 body 发送
                const res = await fetch(url, { method: 'POST', body: file });
                const data = await res.json().catch(() => ({}));
                if (ctx.signal.aborted) return;

                if (!res.ok) {
                    console.error('File push failed:', data.error || 'HTTP ' + res.status);
                    ctx.ui.toast(
                        ctx.i18n.t('file_send_failed', {
                            name: file.name,
                            msg: data.error || 'HTTP ' + res.status,
                        }),
                        4000
                    );
                    return;
                }
                console.log('File push succeeded:', data);
                ctx.ui.toast(`${file.name}: ${data.msg || ctx.i18n.t('file_done')}`, 3000);
            } catch (e) {
                if (ctx.signal.aborted) return;
                console.error('[file] push failed:', e);
                ctx.ui.toast(
                    ctx.i18n.t('file_send_failed', { name: file.name, msg: e.message || e }),
                    4000
                );
            }
        }

        container.addEventListener(
            'dragenter',
            (e) => {
                if (!hasFiles(e)) return;
                e.preventDefault();
                depth++;
                showOverlay();
            },
            { signal: ctx.signal }
        );

        container.addEventListener(
            'dragover',
            (e) => {
                if (!hasFiles(e)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
            },
            { signal: ctx.signal }
        );

        container.addEventListener(
            'dragleave',
            (e) => {
                if (!hasFiles(e)) return;
                if (--depth <= 0) hideOverlay();
            },
            { signal: ctx.signal }
        );

        container.addEventListener(
            'drop',
            async (e) => {
                if (!e.dataTransfer || !e.dataTransfer.items?.length) return;
                e.preventDefault();
                hideOverlay();

                // 1. 必须在任何 await 之前同步提取文件并过滤掉文件夹
                const files = [];
                for (const item of Array.from(e.dataTransfer.items)) {
                    if (item.kind !== 'file') continue;
                    const entry = item.webkitGetAsEntry?.();
                    if (entry && entry.isDirectory) {
                        ctx.ui.toast(`Folder not supported: ${entry.name}`, 3000);
                        continue;
                    }
                    const file = item.getAsFile();
                    if (file) files.push(file);
                }

                if (files.length === 0) return;

                const sessionID = ctx.net.getSessionId();
                if (!sessionID) {
                    ctx.ui.toast(ctx.i18n.t('file_session_not_ready'), 3000);
                    return;
                }

                const checkUrl = `/api/android/pushfile?session_id=${encodeURIComponent(sessionID)}&filename=test&check=1`;
                const checkRes = await fetch(checkUrl, { method: 'POST' });
                if (ctx.signal.aborted) return;

                if (!checkRes.ok) {
                    console.error('Check permission failed', checkRes);
                    ctx.ui.toast(
                        ctx.i18n.t('file_send_failed', {
                            name: 'CHECK PERMISSION',
                            msg: 'Check failed',
                        }),
                        4000
                    );
                    return;
                }
                console.log('Check permission succeeded');

                for (const file of files) {
                    if (ctx.signal.aborted) break;
                    await pushFile(file);
                }
            },
            { signal: ctx.signal }
        );

        // 拖到窗口外或被取消时收起提示
        window.addEventListener('dragend', hideOverlay, { signal: ctx.signal });
        window.addEventListener('drop', hideOverlay, { signal: ctx.signal });

        // 4. 注册跨插件服务（允许其他插件直接触发推送）
        ctx.services.register('android-files:push', (file) => pushFile(file));
    },
});

function initFileManager(ctx, container) {
    const EDGE_MARGIN = 12;

    const panel = document.createElement('section');
    panel.className = 'scrmux-files-panel';
    panel.hidden = true;
    panel.setAttribute('aria-label', ctx.i18n.t('file_manager'));
    panel.innerHTML = `
        <div class="scrmux-files-header">
            <strong class="scrmux-files-title" data-title></strong>
            <button type="button" class="scrmux-files-icon-btn" data-close></button>
        </div>
        <div class="scrmux-files-nav">
            <button type="button" class="scrmux-files-nav-btn" data-up></button>
            <span class="scrmux-files-path" data-path></span>
            <button type="button" class="scrmux-files-nav-btn" data-refresh></button>
        </div>
        <div class="scrmux-files-status" role="status"></div>
        <div class="scrmux-files-list"></div>`;
    container.appendChild(panel);
    // 插件卸载时确保移除面板 DOM
    ctx.onCleanup(() => panel.remove());

    // 阻断面板内的指针与滚轮事件向底层 #input-surface 穿透
    for (const evt of ['pointerdown', 'wheel', 'touchstart']) {
        panel.addEventListener(evt, (e) => e.stopPropagation(), { signal: ctx.signal });
    }

    const header = panel.querySelector('.scrmux-files-header');
    header.querySelector('[data-title]').textContent = ctx.i18n.t('file_manager');

    const close = header.querySelector('[data-close]');
    close.textContent = '×';
    close.title = ctx.i18n.t('file_close');
    close.setAttribute('aria-label', close.title);

    const up = panel.querySelector('[data-up]');
    up.textContent = '↑';
    up.title = ctx.i18n.t('file_parent');
    up.setAttribute('aria-label', up.title);

    const refresh = panel.querySelector('[data-refresh]');
    refresh.textContent = '↻';
    refresh.title = ctx.i18n.t('file_refresh');
    refresh.setAttribute('aria-label', refresh.title);

    const pathLabel = panel.querySelector('[data-path]');
    const status = panel.querySelector('.scrmux-files-status');
    const list = panel.querySelector('.scrmux-files-list');

    let currentPath = '/sdcard';
    let requestID = 0;

    // 拖拽位移状态
    let posX = 0;
    let posY = 0;
    let hasCustomPosition = false;

    function applyPosition(rawX, rawY) {
        const rect = panel.getBoundingClientRect();
        const w = rect.width || 360;
        const h = rect.height || 260;
        const maxX = Math.max(EDGE_MARGIN, window.innerWidth - w - EDGE_MARGIN);
        const maxY = Math.max(EDGE_MARGIN, window.innerHeight - h - EDGE_MARGIN);

        posX = Math.round(Math.max(EDGE_MARGIN, Math.min(maxX, rawX)));
        posY = Math.round(Math.max(EDGE_MARGIN, Math.min(maxY, rawY)));
        panel.style.transform = `translate3d(${posX}px, ${posY}px, 0)`;
    }

    function bindPanelDrag() {
        let pointerId = null;
        let startClientX = 0;
        let startClientY = 0;
        let originX = 0;
        let originY = 0;

        header.addEventListener(
            'pointerdown',
            (e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                if (e.target.closest('button')) return;

                pointerId = e.pointerId;
                startClientX = e.clientX;
                startClientY = e.clientY;
                originX = posX;
                originY = posY;
                panel.classList.add('is-dragging');
                header.setPointerCapture(pointerId);
            },
            { signal: ctx.signal }
        );

        header.addEventListener(
            'pointermove',
            (e) => {
                if (e.pointerId !== pointerId) return;
                hasCustomPosition = true;
                applyPosition(
                    originX + (e.clientX - startClientX),
                    originY + (e.clientY - startClientY)
                );
            },
            { signal: ctx.signal }
        );

        const endDrag = (e) => {
            if (e.pointerId !== pointerId) return;
            if (header.hasPointerCapture(pointerId)) {
                header.releasePointerCapture(pointerId);
            }
            pointerId = null;
            panel.classList.remove('is-dragging');
        };

        header.addEventListener('pointerup', endDrag, { signal: ctx.signal });
        header.addEventListener('pointercancel', endDrag, { signal: ctx.signal });

        window.addEventListener(
            'resize',
            () => {
                if (!panel.hidden) {
                    applyPosition(posX, posY);
                }
            },
            { signal: ctx.signal }
        );

        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => {
                if (!panel.hidden) {
                    applyPosition(posX, posY);
                }
            });
            ro.observe(panel);
            ctx.signal.addEventListener('abort', () => ro.disconnect(), { once: true });
        }
    }

    bindPanelDrag();

    function apiURL(endpoint, path) {
        const params = new URLSearchParams({ session_id: ctx.net.getSessionId() || '', path });
        return `/api/android/${endpoint}?${params}`;
    }

    async function responseError(response) {
        if (response.status === 403) return ctx.i18n.t('file_access_denied');
        const data = await response.json().catch(() => null);
        return data?.error || `HTTP ${response.status}`;
    }

    async function download(path, name) {
        try {
            status.textContent = ctx.i18n.t('file_downloading', { name });
            const response = await fetch(apiURL('downloadfile', path));
            if (!response.ok) throw new Error(await responseError(response));
            const blob = await response.blob();
            if (ctx.signal.aborted) return;

            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = name;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            status.textContent = '';
        } catch (error) {
            if (ctx.signal.aborted) return;
            console.error('[file] download failed:', error);
            status.textContent = ctx.i18n.t('file_error', { msg: error.message });
        }
    }

    async function load(path) {
        const id = ++requestID;
        currentPath = path;
        pathLabel.textContent = path;
        up.disabled = path === '/';
        list.replaceChildren();
        status.textContent = ctx.i18n.t('file_loading');
        try {
            const response = await fetch(apiURL('listfiles', path));
            if (!response.ok) throw new Error(await responseError(response));
            const data = await response.json();
            if (id !== requestID || ctx.signal.aborted) return;

            currentPath = data.path;
            pathLabel.textContent = data.path;
            up.disabled = data.path === '/';
            status.textContent = data.files.length ? '' : ctx.i18n.t('file_empty');

            for (const file of data.files) {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'scrmux-files-item';
                item.textContent = `${file.is_dir ? '📁' : '📄'} ${file.name}`;
                const filePath = `${data.path === '/' ? '' : data.path}/${file.name}`;
                item.addEventListener(
                    'click',
                    () => (file.is_dir ? load(filePath) : download(filePath, file.name)),
                    { signal: ctx.signal }
                );
                list.appendChild(item);
            }
        } catch (error) {
            if (id !== requestID || ctx.signal.aborted) return;
            console.error('[file] listing failed:', error);
            status.textContent = ctx.i18n.t('file_error', { msg: error.message });
        }
    }

    const setPanelOpen = (open) => {
        panel.hidden = !open;
        toggleBtn.classList.toggle('is-active', open);
        toggleBtn.classList.toggle('active', open);
        toggleBtn.setAttribute('aria-pressed', String(open));

        if (open) {
            if (!hasCustomPosition) {
                const rect = panel.getBoundingClientRect();
                applyPosition(
                    (window.innerWidth - rect.width) / 2,
                    (window.innerHeight - rect.height) / 2
                );
            } else {
                applyPosition(posX, posY);
            }
        }
    };

    // 按 id 认领 manifest.toolbarButtons 中声明的按钮并同步面板开关态
    const toggleBtn = ctx.ui.addButton({
        id: 'android-files-btn',
        onClick: () => {
            const nextOpen = panel.hidden;
            setPanelOpen(nextOpen);
            if (nextOpen) load(currentPath);
        },
    });
    toggleBtn.setAttribute('aria-pressed', 'false');

    close.addEventListener(
        'click',
        () => setPanelOpen(false),
        { signal: ctx.signal }
    );

    up.addEventListener(
        'click',
        () => {
            load(currentPath.slice(0, currentPath.lastIndexOf('/')) || '/');
        },
        { signal: ctx.signal }
    );

    refresh.addEventListener(
        'click',
        () => {
            load(currentPath);
        },
        { signal: ctx.signal }
    );
}