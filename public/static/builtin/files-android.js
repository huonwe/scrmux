// /static/builtin/files-android.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const FILES_ICON_PATH = 'M10 4H2v16h20V6H12l-2-2zm10 14H4V8h16v10z';

const DROP_OVERLAY_CSS = `
    .file-drop-overlay {
        position: absolute; inset: 0; z-index: 9999;
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
        background: rgba(30, 120, 255, 0.18);
        border: 3px dashed rgba(90, 160, 255, 0.95);
        border-radius: 12px; box-sizing: border-box;
        color: #fff; font-size: 18px; pointer-events: none;
        opacity: 0; transition: opacity 0.2s ease;
        animation: fileDropPulse 1.4s ease-in-out infinite;
    }

    .file-drop-overlay.show { opacity: 1; }
    .file-drop-overlay svg { width: 64px; height: 64px; fill: #fff; animation: fileDropBounce 1s ease-in-out infinite; }
    .file-drop-overlay .hint { font-size: 14px; opacity: 0.85; }
    @keyframes fileDropPulse {
        0%, 100% { box-shadow: inset 0 0 0 0 rgba(90,160,255,0.0); }
        50% { box-shadow: inset 0 0 40px 6px rgba(90,160,255,0.45); }
    }
    @keyframes fileDropBounce {
        0%, 100% { transform: translateY(-6px); }
        50% { transform: translateY(6px); }
    }
    .android-file-manager:not([hidden]) {
    position: absolute;
    z-index: 100;
    top: 12px;
    right: 12px;
    bottom: 12px;
    width: min(380px, calc(100% - 24px));
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: #222;
    border: 1px solid #555;
    border-radius: 10px;
    color: #eee;
    box-shadow: 0 4px 20px #000a;
    transform-origin: right center;
    animation: android-file-manager-open 280ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }

    @keyframes android-file-manager-open {
        from {
            opacity: 0;
            transform: translateX(12px) scale(0.94);
        }
        to {
            opacity: 1;
            transform: translateX(0) scale(1);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .android-file-manager:not([hidden]) {
            animation: none;
        }
    }

    .android-file-header, .android-file-navigation {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px;
        border-bottom: 1px solid #444;
    }

    .android-file-header strong, .android-file-navigation [data-path] {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .android-file-manager button {
        border: 0;
        border-radius: 5px;
        padding: 6px 10px;
        color: inherit;
        background: #393939;
        cursor: pointer;
    }

    .android-file-manager button:hover { background: #505050; }
    .android-file-manager button:disabled { opacity: .4; cursor: default; }
    .android-file-status { padding: 8px 10px; overflow-wrap: anywhere; }
    .android-file-status:empty { display: none; }
    .android-file-list { overflow-y: auto; padding: 6px; }
    .android-file-list .android-file-item {
        display: block;
        width: 100%;
        text-align: left;
        background: transparent;
        overflow-wrap: anywhere;
    }
`;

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
        ctx.ui.injectStyle(DROP_OVERLAY_CSS);

        // 2. 初始化文件管理器弹窗与工具栏按钮
        initFileManager(ctx, container);

        // 3. 创建拖拽提示遮罩层（由 ctx.ui 追踪，卸载时自动清理）
        const overlay = ctx.ui.createOverlay('file-drop-overlay');
        // 清除 createOverlay 默认内联 zIndex: 20，交由 .file-drop-overlay 样式的 z-index: 9999 控制
        overlay.style.zIndex = '';
        overlay.innerHTML = `
            <svg viewBox="0 0 24 24"><path d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/></svg>
            <div>${ctx.i18n.t('file_drop_title')}</div>
            <div class="hint">${ctx.i18n.t('file_drop_hint')}</div>`;

        let depth = 0; // dragenter/dragleave 会在子元素间反复触发，用计数避免闪烁

        const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
        const showOverlay = () => overlay.classList.add('show');
        const hideOverlay = () => {
            depth = 0;
            overlay.classList.remove('show');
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
    const panel = document.createElement('section');
    panel.className = 'android-file-manager';
    panel.hidden = true;
    panel.setAttribute('aria-label', ctx.i18n.t('file_manager'));
    panel.innerHTML = `
        <div class="android-file-header">
            <strong data-title></strong>
            <button type="button" data-close></button>
        </div>
        <div class="android-file-navigation">
            <button type="button" data-up></button>
            <span data-path></span>
            <button type="button" data-refresh></button>
        </div>
        <div class="android-file-status" role="status"></div>
        <div class="android-file-list"></div>`;
    container.appendChild(panel);
    // 插件卸载时确保移除面板 DOM
    ctx.onCleanup(() => panel.remove());

    panel.querySelector('[data-title]').textContent = ctx.i18n.t('file_manager');
    const close = panel.querySelector('[data-close]');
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
    const status = panel.querySelector('.android-file-status');
    const list = panel.querySelector('.android-file-list');

    let currentPath = '/sdcard';
    let requestID = 0;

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
                item.className = 'android-file-item';
                item.textContent = `${file.is_dir ? '📁' : '📄'} ${file.name}`;
                const filePath = `${data.path === '/' ? '' : data.path}/${file.name}`;
                item.addEventListener('click', () =>
                    file.is_dir ? load(filePath) : download(filePath, file.name)
                );
                list.appendChild(item);
            }
        } catch (error) {
            if (id !== requestID || ctx.signal.aborted) return;
            console.error('[file] listing failed:', error);
            status.textContent = ctx.i18n.t('file_error', { msg: error.message });
        }
    }

    // 按 id 认领 manifest.toolbarButtons 中声明的按钮并同步面板开关态
    const toggleBtn = ctx.ui.addButton({
        id: 'android-files-btn',
        onClick: () => {
            const nextOpen = panel.hidden;
            panel.hidden = !nextOpen;
            toggleBtn.classList.toggle('active', nextOpen);
            toggleBtn.setAttribute('aria-pressed', String(nextOpen));
            if (nextOpen) load(currentPath);
        },
    });
    toggleBtn.setAttribute('aria-pressed', 'false');

    close.addEventListener(
        'click',
        () => {
            panel.hidden = true;
            toggleBtn.classList.remove('active');
            toggleBtn.setAttribute('aria-pressed', 'false');
        },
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