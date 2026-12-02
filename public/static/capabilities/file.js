import { GetSessionID, RemoteCapabilities } from '../connection.js';
import { ShowToast, getCanvasContainer } from '../screen.js';
import i18n from '../i18n.js';
// 目前只有 Android 支持文件推送 / APK 安装
const caps = RemoteCapabilities();
if (caps && caps.is_android) {
    init();
}

function init() {
    const container = getCanvasContainer();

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
                ShowToast(i18n.t('file_send_failed', { name: file.name, msg: data.error || ('HTTP ' + res.status) }), 4000);
                return; // 阻止继续执行成功提示
            }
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
        if (!e.dataTransfer || !e.dataTransfer.files.length) return;
        e.preventDefault();
        hideOverlay();
        const sessionID = GetSessionID();
        const checkquestUrl = `/api/android/pushfile?session_id=${encodeURIComponent(sessionID)}&filename=test&check=1`;
        const checkRes = await fetch(checkquestUrl, { method: 'POST' });
        if (!checkRes.ok) {
            ShowToast(i18n.t('file_send_failed', { name: "CHECK PERMISSION", msg: 'Check failed' }), 4000);
            return;
        }

        for (const file of Array.from(e.dataTransfer.files)) {
            await pushFile(file);
        }
    });

    // 拖到窗口外或被取消时也要收起提示
    window.addEventListener('dragend', hideOverlay);
    window.addEventListener('drop', hideOverlay);
}