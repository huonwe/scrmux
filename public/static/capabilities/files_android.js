import { GetSessionID, RemoteCapabilities } from '../connection.js';
import { ShowToast, addControlButton, getCanvasContainer } from '../screen.js';
import i18n from '../i18n.js';
// 目前只有 Android 支持文件推送 / APK 安装
const caps = RemoteCapabilities();
if (caps && caps.is_android) {
    init();
}

function init() {
    const container = getCanvasContainer();
    initFileManager(container);

    const style = document.createElement('style');
    style.textContent = `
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
    `;
    document.head.appendChild(style);

    if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
    }

    const overlay = document.createElement('div');
    overlay.className = 'file-drop-overlay';
    overlay.innerHTML = `
        <svg viewBox="0 0 24 24"><path d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/></svg>
        <div>${i18n.t('file_drop_title')}</div>
        <div class="hint">${i18n.t('file_drop_hint')}</div>`;
    container.appendChild(overlay);

    let depth = 0; // dragenter/dragleave 会在子元素间反复触发，用计数避免闪烁

    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    const showOverlay = () => overlay.classList.add('show');
    const hideOverlay = () => { depth = 0; overlay.classList.remove('show'); };

    async function pushFile(file) {
        const sessionID = GetSessionID();
        if (!sessionID) {
            console.error('Session ID not available');
            ShowToast(i18n.t('file_session_not_ready'), 3000);
            return;
        }

        ShowToast(i18n.t('file_sending', { name: file.name }), 3000);
        try {
            const url = `/api/android/pushfile?session_id=${encodeURIComponent(sessionID)}&filename=${encodeURIComponent(file.name)}`;
            // 服务端依赖 Content-Length，直接以 File 作为 body 发送
            const res = await fetch(url, { method: 'POST', body: file });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                console.error('File push failed:', data.error || ('HTTP ' + res.status));
                ShowToast(i18n.t('file_send_failed', { name: file.name, msg: data.error || ('HTTP ' + res.status) }), 4000);
                return; // 阻止继续执行成功提示
            }
            console.log('File push succeeded:', data);
            ShowToast(`${file.name}: ${data.msg || i18n.t('file_done')}`, 3000);
        } catch (e) {
            console.error('[file] push failed:', e);
            ShowToast(i18n.t('file_send_failed', { name: file.name, msg: e.message || e }), 4000);
        }
    }

    container.addEventListener('dragenter', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth++;
        showOverlay();
    });

    container.addEventListener('dragover', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });

    container.addEventListener('dragleave', (e) => {
        if (!hasFiles(e)) return;
        if (--depth <= 0) hideOverlay();
    });

    container.addEventListener('drop', async (e) => {
        if (!e.dataTransfer || !e.dataTransfer.items?.length) return;
        e.preventDefault();
        hideOverlay();

        // 1. 必须在任何 await 之前同步提取文件并过滤掉文件夹
        const files = [];
        for (const item of Array.from(e.dataTransfer.items)) {
            if (item.kind !== 'file') continue;
            const entry = item.webkitGetAsEntry?.();
            if (entry && entry.isDirectory) {
                ShowToast(`Folder not supported: ${entry.name}`, 3000);
                continue;
            }
            const file = item.getAsFile();
            if (file) files.push(file);
        }

        // 如果拖进来的全是文件夹，过滤后没有可传文件，直接结束（连 check 请求都省了）
        if (files.length === 0) return;

        const sessionID = GetSessionID();
        const checkquestUrl = `/api/android/pushfile?session_id=${encodeURIComponent(sessionID)}&filename=test&check=1`;
        const checkRes = await fetch(checkquestUrl, { method: 'POST' });
        if (!checkRes.ok) {
            console.error('Check permission failed');
            ShowToast(i18n.t('file_send_failed', { name: "CHECK PERMISSION", msg: 'Check failed' }), 4000);
            return;
        }
        console.log('Check permission succeeded');

        for (const file of files) {
            await pushFile(file);
        }
    });

    // 拖到窗口外或被取消时也要收起提示
    window.addEventListener('dragend', hideOverlay);
    window.addEventListener('drop', hideOverlay);
}
function initFileManager(container) {
    const button = addControlButton('android-files-btn', i18n.t('file_manager'),
        'M10 4H2v16h20V6H12l-2-2zm10 14H4V8h16v10z');
    const panel = document.createElement('section');
    panel.className = 'android-file-manager';
    panel.hidden = true;
    panel.setAttribute('aria-label', i18n.t('file_manager'));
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
    panel.querySelector('[data-title]').textContent = i18n.t('file_manager');
    const close = panel.querySelector('[data-close]');
    close.textContent = '×';
    close.title = i18n.t('file_close');
    close.setAttribute('aria-label', close.title);
    const up = panel.querySelector('[data-up]');
    up.textContent = '↑';
    up.title = i18n.t('file_parent');
    up.setAttribute('aria-label', up.title);
    const refresh = panel.querySelector('[data-refresh]');
    refresh.textContent = '↻';
    refresh.title = i18n.t('file_refresh');
    refresh.setAttribute('aria-label', refresh.title);
    const pathLabel = panel.querySelector('[data-path]');
    const status = panel.querySelector('.android-file-status');
    const list = panel.querySelector('.android-file-list');
    let currentPath = '/sdcard';
    let requestID = 0;

    function apiURL(endpoint, path) {
        const params = new URLSearchParams({ session_id: GetSessionID() || '', path });
        return `/api/android/${endpoint}?${params}`;
    }

    async function responseError(response) {
        if (response.status === 403) return i18n.t('file_access_denied');
        const data = await response.json().catch(() => null);
        return data?.error || `HTTP ${response.status}`;
    }

    async function download(path, name) {
        try {
            status.textContent = i18n.t('file_downloading', { name });
            const response = await fetch(apiURL('downloadfile', path));
            if (!response.ok) throw new Error(await responseError(response));
            const blob = await response.blob();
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
            console.error('[file] download failed:', error);
            status.textContent = i18n.t('file_error', { msg: error.message });
        }
    }

    async function load(path) {
        const id = ++requestID;
        currentPath = path;
        pathLabel.textContent = path;
        up.disabled = path === '/';
        list.replaceChildren();
        status.textContent = i18n.t('file_loading');
        try {
            const response = await fetch(apiURL('listfiles', path));
            if (!response.ok) throw new Error(await responseError(response));
            const data = await response.json();
            if (id !== requestID) return;
            currentPath = data.path;
            pathLabel.textContent = data.path;
            up.disabled = data.path === '/';
            status.textContent = data.files.length ? '' : i18n.t('file_empty');
            for (const file of data.files) {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'android-file-item';
                item.textContent = `${file.is_dir ? '📁' : '📄'} ${file.name}`;
                const filePath = `${data.path === '/' ? '' : data.path}/${file.name}`;
                item.addEventListener('click', () => file.is_dir ? load(filePath) : download(filePath, file.name));
                list.appendChild(item);
            }
        } catch (error) {
            if (id !== requestID) return;
            console.error('[file] listing failed:', error);
            status.textContent = i18n.t('file_error', { msg: error.message });
        }
    }

    button.addEventListener('click', () => {
        panel.hidden = !panel.hidden;
        if (!panel.hidden) load(currentPath);
    });
    close.addEventListener('click', () => { panel.hidden = true; });
    up.addEventListener('click', () => load(currentPath.slice(0, currentPath.lastIndexOf('/')) || '/'));
    refresh.addEventListener('click', () => load(currentPath));
}
