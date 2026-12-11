// /static/sdk/plugin-store.js
import { addControlButton } from '../screen.js';
import { pluginManager } from './plugin-manager.js';

const STORAGE_REGISTRY_URL_KEY = 'scrmux:plugin-store:registry-url';
const DEFAULT_REGISTRY_URL = 'https://huonwe.github.io/scrmux-plugins/registry.json';

// 权限人类可读说明与风险等级标注
const PERMISSION_META = Object.freeze({
    'input:mouse':     { label: '鼠标控制', desc: '发送鼠标移动、点击与滚轮事件到远端设备', level: 'warn' },
    'input:keyboard':  { label: '键盘控制', desc: '发送按键与组合快捷键到远端设备', level: 'warn' },
    'input:touch':     { label: '触控模拟', desc: '向远端屏幕注入单点或多点触控手势', level: 'warn' },
    'input:gamepad':   { label: '手柄仿真', desc: '创建虚拟手柄并发送摇杆与按键输入', level: 'warn' },
    'clipboard:read':  { label: '读取剪贴板', desc: '读取本地或远端同步的剪贴板内容', level: 'high' },
    'clipboard:write': { label: '写入剪贴板', desc: '向本地或远端设备写入剪贴板文本', level: 'warn' },
    'net:custom':      { label: '扩展消息通道', desc: '收发插件自定义协议数据包 (0x80–0xFE)', level: 'warn' },
    'net:raw':         { label: '底层原始发包', desc: '直接向控制连接发送任意二进制数据帧', level: 'high' },
    'screen:read':     { label: '读取画面信息', desc: '读取远程画布尺寸、视频流帧或截图数据', level: 'warn' },
    'ui:toolbar':      { label: '工具栏按钮', desc: '在顶部控制栏添加操作按钮或分隔符', level: 'safe' },
    'ui:overlay':      { label: '屏幕悬浮层', desc: '在远程视频画面上方渲染自定义浮层 UI', level: 'safe' },
    'storage':         { label: '本地配置存储', desc: '在浏览器 localStorage 中保存插件独立配置', level: 'safe' },
});

const STORE_CSS = `
    #scrmux-store-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9999;
        background: rgba(8, 10, 14, 0.72);
        backdrop-filter: blur(6px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        color: #e8eaed;
    }
    #scrmux-store-backdrop[hidden] {
        display: none;
    }
    .scrmux-store-modal {
        width: min(860px, 100%);
        height: min(640px, 90vh);
        background: #181a20;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 14px;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        position: relative;
    }
    .scrmux-store-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 14px 20px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        background: #1e2128;
        gap: 12px;
    }
    .scrmux-store-title {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 16px;
        font-weight: 700;
    }
    .scrmux-store-tabs {
        display: flex;
        gap: 6px;
        background: rgba(0, 0, 0, 0.28);
        padding: 4px;
        border-radius: 10px;
    }
    .scrmux-store-tab {
        border: none;
        background: transparent;
        color: #9aa0a6;
        padding: 6px 14px;
        border-radius: 7px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.15s;
    }
    .scrmux-store-tab.active {
        background: #2d323e;
        color: #8ab4f8;
    }
    .scrmux-store-close {
        width: 30px;
        height: 30px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.06);
        color: #e8eaed;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
    }
    .scrmux-store-close:hover {
        background: rgba(242, 139, 130, 0.2);
        color: #f28b82;
    }
    .scrmux-store-body {
        flex: 1;
        overflow-y: auto;
        padding: 18px 20px;
        display: flex;
        flex-direction: column;
        gap: 14px;
    }
    .scrmux-store-toolbar {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        align-items: center;
    }
    .scrmux-store-input {
        flex: 1;
        min-width: 180px;
        height: 34px;
        padding: 0 12px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: #111318;
        color: #e8eaed;
        font-size: 13px;
        outline: none;
    }
    .scrmux-store-input:focus {
        border-color: #8ab4f8;
    }
    .scrmux-btn {
        height: 34px;
        padding: 0 14px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.08);
        color: #e8eaed;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        white-space: nowrap;
        transition: background 0.12s;
    }
    .scrmux-btn:hover {
        background: rgba(255, 255, 255, 0.15);
    }
    .scrmux-btn.primary {
        background: #8ab4f8;
        border-color: #8ab4f8;
        color: #0b192c;
    }
    .scrmux-btn.primary:hover {
        background: #aecbfa;
    }
    .scrmux-btn.danger {
        border-color: rgba(242, 139, 130, 0.4);
        color: #f28b82;
        background: rgba(242, 139, 130, 0.1);
    }
    .scrmux-btn.danger:hover {
        background: rgba(242, 139, 130, 0.22);
    }
    .scrmux-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .scrmux-plugin-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
        gap: 12px;
    }
    .scrmux-plugin-card {
        background: #20232b;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 12px;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 12px;
    }
    .scrmux-card-top {
        display: flex;
        align-items: flex-start;
        gap: 12px;
    }
    .scrmux-card-icon {
        width: 38px;
        height: 38px;
        border-radius: 10px;
        background: rgba(138, 180, 248, 0.14);
        color: #8ab4f8;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
    }
    .scrmux-card-meta {
        flex: 1;
        min-width: 0;
    }
    .scrmux-card-title-row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
    }
    .scrmux-card-name {
        font-size: 14px;
        font-weight: 700;
        color: #fff;
    }
    .scrmux-badge {
        font-size: 11px;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.08);
        color: #bdc1c6;
    }
    .scrmux-badge.ok {
        background: rgba(129, 201, 149, 0.16);
        color: #81c995;
    }
    .scrmux-badge.warn {
        background: rgba(253, 214, 99, 0.16);
        color: #fdd663;
    }
    .scrmux-badge.err {
        background: rgba(242, 139, 130, 0.16);
        color: #f28b82;
    }
    .scrmux-card-sub {
        font-size: 11px;
        color: #9aa0a6;
        margin-top: 2px;
    }
    .scrmux-card-desc {
        font-size: 12.5px;
        color: #cfd3d8;
        line-height: 1.45;
        margin-top: 6px;
    }
    .scrmux-card-tags {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
        margin-top: 8px;
    }
    .scrmux-card-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-top: 10px;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
    }
    .scrmux-switch {
        position: relative;
        display: inline-flex;
        align-items: center;
        width: 38px;
        height: 22px;
        cursor: pointer;
    }
    .scrmux-switch input {
        opacity: 0;
        width: 0;
        height: 0;
    }
    .scrmux-switch-slider {
        position: absolute;
        inset: 0;
        border-radius: 999px;
        background: #3c4043;
        transition: 0.18s;
    }
    .scrmux-switch-slider::before {
        content: "";
        position: absolute;
        width: 16px;
        height: 16px;
        left: 3px;
        top: 3px;
        border-radius: 50%;
        background: #fff;
        transition: 0.18s;
    }
    .scrmux-switch input:checked + .scrmux-switch-slider {
        background: #8ab4f8;
    }
    .scrmux-switch input:checked + .scrmux-switch-slider::before {
        transform: translateX(16px);
        background: #0b192c;
    }
    /* 权限审查遮罩层 */
    .scrmux-perm-sheet {
        position: absolute;
        inset: 0;
        background: rgba(16, 18, 24, 0.96);
        z-index: 20;
        padding: 24px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 16px;
    }
    .scrmux-perm-sheet[hidden] {
        display: none;
    }
    .scrmux-perm-list {
        flex: 1;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin: 8px 0;
    }
    .scrmux-perm-item {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 10px 12px;
        border-radius: 9px;
        background: #20232b;
        border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .scrmux-dev-box {
        background: #20232b;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 12px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
    }
    .scrmux-empty {
        text-align: center;
        padding: 36px 16px;
        color: #9aa0a6;
        font-size: 13px;
    }
`;

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderIconSvg(pathData) {
    const d =
        pathData ||
        'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z';
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="${escapeHtml(d)}"/></svg>`;
}

/**
 * 兼容适配 pluginManager 的状态读取与操作方法
 */
function getManagedPlugins() {
    if (typeof pluginManager.listPlugins === 'function') {
        return pluginManager.listPlugins();
    }
    if (typeof pluginManager.getAllPlugins === 'function') {
        return pluginManager.getAllPlugins();
    }
    if (pluginManager.plugins instanceof Map) {
        return Array.from(pluginManager.plugins.values());
    }
    return [];
}

function getCurrentSessionInfo() {
    if (typeof pluginManager.getSessionContext === 'function') {
        return pluginManager.getSessionContext();
    }
    return {
        caps: pluginManager.currentCaps || null,
        permission: pluginManager.currentPermission ?? null,
    };
}

function checkCompatibility(match) {
    const { caps, permission } = getCurrentSessionInfo();
    if (!caps || !match) return { compatible: true, reason: '' };

    const missingCaps = (match.requiresCapabilities || []).filter((c) => !caps[c]);
    if (missingCaps.length > 0) {
        return { compatible: false, reason: `缺少能力: ${missingCaps.join(', ')}` };
    }

    if (Array.isArray(match.platforms) && match.platforms.length > 0) {
        const currentPlatform = caps.is_android
            ? 'android'
            : caps.is_windows
              ? 'windows'
              : caps.is_linux
                ? 'linux'
                : '';
        if (currentPlatform && !match.platforms.includes(currentPlatform)) {
            return { compatible: false, reason: `仅支持: ${match.platforms.join('/')}` };
        }
    }

    if (
        typeof match.requiredPermissionMask === 'number' &&
        typeof permission === 'number' &&
        (permission & match.requiredPermissionMask) !== match.requiredPermissionMask
    ) {
        return { compatible: false, reason: '会话控制权限不足' };
    }

    return { compatible: true, reason: '' };
}

class PluginStoreUI {
    constructor(options = {}) {
        this.registryUrl =
            options.registryUrl ||
            localStorage.getItem(STORAGE_REGISTRY_URL_KEY) ||
            DEFAULT_REGISTRY_URL;

        this.activeTab = 'discover';
        this.searchQuery = '';
        this.selectedCategory = 'all';
        this.remotePlugins = [];
        this.loading = false;
        this.fetchError = '';
        this.pendingInstallItem = null;
        this.backdrop = null;
    }

    init() {
        if (!document.getElementById('scrmux-store-styles')) {
            const style = document.createElement('style');
            style.id = 'scrmux-store-styles';
            style.textContent = STORE_CSS;
            document.head.appendChild(style);
        }

        if (!document.getElementById('pluginStoreToggleBtn')) {
            addControlButton(
                'pluginStoreToggleBtn',
                'Plugin Store',
                'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5C13 2.12 11.88 1 10.5 1S8 2.12 8 3.5V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7 1.49 0 2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5c1.38 0 2.5-1.12 2.5-2.5S21.88 11 20.5 11z'
            ).addEventListener('click', () => this.toggle());
        }

        if (typeof pluginManager.subscribe === 'function') {
            pluginManager.subscribe(() => {
                if (this.backdrop && !this.backdrop.hidden) {
                    this.renderBody();
                }
            });
        }
    }

    buildDOM() {
        if (this.backdrop) return;

        const backdrop = document.createElement('div');
        backdrop.id = 'scrmux-store-backdrop';
        backdrop.hidden = true;
        backdrop.innerHTML = `
            <div class="scrmux-store-modal" role="dialog" aria-modal="true" aria-label="scrmux Plugin Store">
                <div class="scrmux-store-header">
                    <div class="scrmux-store-title">
                        <span>Plugin Store</span>
                        <div class="scrmux-store-tabs">
                            <button type="button" class="scrmux-store-tab active" data-tab="discover">发现商店</button>
                            <button type="button" class="scrmux-store-tab" data-tab="installed">已安装管理</button>
                            <button type="button" class="scrmux-store-tab" data-tab="dev">本地调试</button>
                        </div>
                    </div>
                    <button type="button" class="scrmux-store-close" data-close title="关闭 (Esc)">×</button>
                </div>
                <div class="scrmux-store-body" data-body></div>
                <div class="scrmux-perm-sheet" data-perm-sheet hidden></div>
            </div>
        `;

        // 点击遮罩空白处关闭
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) this.close();
        });

        backdrop.querySelector('[data-close]').addEventListener('click', () => this.close());

        backdrop.querySelectorAll('[data-tab]').forEach((tabBtn) => {
            tabBtn.addEventListener('click', () => {
                this.activeTab = tabBtn.dataset.tab;
                backdrop.querySelectorAll('[data-tab]').forEach((b) =>
                    b.classList.toggle('active', b === tabBtn)
                );
                this.closePermissionSheet();
                this.renderBody();
            });
        });

        // 拦截 Esc 键，避免穿透发送给远端设备
        document.addEventListener(
            'keydown',
            (e) => {
                if (!this.backdrop || this.backdrop.hidden) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (this.pendingInstallItem) {
                        this.closePermissionSheet();
                    } else {
                        this.close();
                    }
                }
            },
            true
        );

        document.body.appendChild(backdrop);
        this.backdrop = backdrop;
    }

    open() {
        this.buildDOM();
        this.backdrop.hidden = false;
        document.getElementById('pluginStoreToggleBtn')?.classList.add('active');
        this.renderBody();
        if (this.remotePlugins.length === 0 && !this.loading) {
            this.fetchRegistry();
        }
    }

    close() {
        if (!this.backdrop) return;
        this.closePermissionSheet();
        this.backdrop.hidden = true;
        document.getElementById('pluginStoreToggleBtn')?.classList.remove('active');
    }

    toggle() {
        if (!this.backdrop || this.backdrop.hidden) {
            this.open();
        } else {
            this.close();
        }
    }

    async fetchRegistry(forceBust = false) {
        this.loading = true;
        this.fetchError = '';
        if (this.activeTab === 'discover') this.renderBody();

        try {
            const url = new URL(this.registryUrl, window.location.href);
            if (forceBust) url.searchParams.set('_t', String(Date.now()));

            const res = await fetch(url.toString(), { cache: 'no-cache' });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status} ${res.statusText}`);
            }
            const data = await res.json();
            if (!data || !Array.isArray(data.plugins)) {
                throw new Error('registry.json 格式无效：缺少 plugins 数组');
            }
            this.remotePlugins = data.plugins;
        } catch (err) {
            this.fetchError = err?.message || String(err);
        } finally {
            this.loading = false;
            if (this.backdrop && !this.backdrop.hidden && this.activeTab === 'discover') {
                this.renderBody();
            }
        }
    }

    openPermissionSheet(item) {
        this.pendingInstallItem = item;
        const sheet = this.backdrop.querySelector('[data-perm-sheet]');
        const perms = Array.isArray(item.permissions) ? item.permissions : [];

        const permRows =
            perms.length === 0
                ? `<div class="scrmux-empty">该插件未申请任何敏感权限。</div>`
                : perms
                      .map((p) => {
                          const info = PERMISSION_META[p] || {
                              label: p,
                              desc: '插件声明的自定义或扩展权限',
                              level: 'warn',
                          };
                          const badgeClass =
                              info.level === 'high' ? 'err' : info.level === 'warn' ? 'warn' : 'ok';
                          const badgeText =
                              info.level === 'high' ? '敏感权限' : info.level === 'warn' ? '控制权限' : '基础权限';
                          return `
                            <div class="scrmux-perm-item">
                                <div>
                                    <div style="font-weight:700;font-size:13px;">
                                        ${escapeHtml(info.label)}
                                        <span style="color:#9aa0a6;font-weight:400;margin-left:6px;">(${escapeHtml(p)})</span>
                                    </div>
                                    <div style="font-size:12px;color:#bdc1c6;margin-top:3px;">${escapeHtml(info.desc)}</div>
                                </div>
                                <span class="scrmux-badge ${badgeClass}">${badgeText}</span>
                            </div>
                        `;
                      })
                      .join('');

        sheet.innerHTML = `
            <div>
                <div style="font-size:16px;font-weight:700;">权限审查与安装确认</div>
                <div style="font-size:12.5px;color:#9aa0a6;margin-top:4px;">
                    即将从外部源加载 <strong>${escapeHtml(item.name)}</strong> (${escapeHtml(item.id)} v${escapeHtml(item.version)})，请确认以下权限：
                </div>
                <div style="font-size:11px;color:#8ab4f8;margin-top:6px;word-break:break-all;">
                    入口地址: ${escapeHtml(item.entryUrl)}
                </div>
            </div>
            <div class="scrmux-perm-list">${permRows}</div>
            <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button type="button" class="scrmux-btn" data-perm-cancel>取消</button>
                <button type="button" class="scrmux-btn primary" data-perm-confirm>确认授权并安装</button>
            </div>
        `;

        sheet.querySelector('[data-perm-cancel]').addEventListener('click', () => {
            this.closePermissionSheet();
        });

        sheet.querySelector('[data-perm-confirm]').addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = '正在安装...';
            try {
                await pluginManager.installExternal(item.entryUrl, item);
                this.closePermissionSheet();
                this.renderBody();
            } catch (err) {
                alert(`插件安装失败: ${err?.message || err}`);
                btn.disabled = false;
                btn.textContent = '确认授权并安装';
            }
        });

        sheet.hidden = false;
    }

    closePermissionSheet() {
        this.pendingInstallItem = null;
        if (!this.backdrop) return;
        const sheet = this.backdrop.querySelector('[data-perm-sheet]');
        if (sheet) sheet.hidden = true;
    }

    renderBody() {
        if (!this.backdrop) return;
        const body = this.backdrop.querySelector('[data-body]');

        if (this.activeTab === 'discover') {
            this.renderDiscoverTab(body);
        } else if (this.activeTab === 'installed') {
            this.renderInstalledTab(body);
        } else {
            this.renderDevTab(body);
        }
    }

    renderDiscoverTab(container) {
        const installedMap = new Map(
            getManagedPlugins().map((entry) => [entry.manifest?.id || entry.id, entry])
        );

        const categories = ['all', ...new Set(this.remotePlugins.map((p) => p.category).filter(Boolean))];
        const q = this.searchQuery.trim().toLowerCase();

        const filtered = this.remotePlugins.filter((p) => {
            if (this.selectedCategory !== 'all' && p.category !== this.selectedCategory) return false;
            if (!q) return true;
            const haystack = [p.id, p.name, p.description, p.author, ...(p.tags || [])]
                .join(' ')
                .toLowerCase();
            return haystack.includes(q);
        });

        let listHtml = '';
        if (this.loading) {
            listHtml = `<div class="scrmux-empty">正在从商店源拉取插件清单...</div>`;
        } else if (this.fetchError) {
            listHtml = `
                <div class="scrmux-empty">
                    <div style="color:#f28b82;font-weight:600;margin-bottom:6px;">商店列表加载失败</div>
                    <div>${escapeHtml(this.fetchError)}</div>
                </div>
            `;
        } else if (filtered.length === 0) {
            listHtml = `<div class="scrmux-empty">未找到匹配的社区插件</div>`;
        } else {
            listHtml = `<div class="scrmux-plugin-grid">${filtered
                .map((item) => {
                    const installed = installedMap.get(item.id);
                    const compat = checkCompatibility(item.match);
                    const permCount = (item.permissions || []).length;

                    return `
                        <div class="scrmux-plugin-card">
                            <div>
                                <div class="scrmux-card-top">
                                    <div class="scrmux-card-icon">${renderIconSvg(item.iconPath)}</div>
                                    <div class="scrmux-card-meta">
                                        <div class="scrmux-card-title-row">
                                            <span class="scrmux-card-name">${escapeHtml(item.name)}</span>
                                            <span class="scrmux-badge">v${escapeHtml(item.version)}</span>
                                            ${
                                                compat.compatible
                                                    ? `<span class="scrmux-badge ok">兼容当前设备</span>`
                                                    : `<span class="scrmux-badge warn" title="${escapeHtml(compat.reason)}">${escapeHtml(compat.reason)}</span>`
                                            }
                                        </div>
                                        <div class="scrmux-card-sub">${escapeHtml(item.id)} · by ${escapeHtml(item.author)}</div>
                                    </div>
                                </div>
                                <div class="scrmux-card-desc">${escapeHtml(item.description)}</div>
                                <div class="scrmux-card-tags">
                                    <span class="scrmux-badge">申请 ${permCount} 项权限</span>
                                    ${(item.tags || []).map((t) => `<span class="scrmux-badge">#${escapeHtml(t)}</span>`).join('')}
                                </div>
                            </div>
                            <div class="scrmux-card-footer">
                                <button type="button" class="scrmux-btn" data-inspect="${escapeHtml(item.id)}">查看权限</button>
                                ${
                                    installed
                                        ? `<div style="display:flex;gap:8px;align-items:center;">
                                               <span class="scrmux-badge ok">已安装</span>
                                               <button type="button" class="scrmux-btn danger" data-uninstall="${escapeHtml(item.id)}">卸载</button>
                                           </div>`
                                        : `<button type="button" class="scrmux-btn primary" data-install="${escapeHtml(item.id)}">安装</button>`
                                }
                            </div>
                        </div>
                    `;
                })
                .join('')}</div>`;
        }

        container.innerHTML = `
            <div class="scrmux-store-toolbar">
                <input type="text" class="scrmux-store-input" data-search placeholder="搜索插件名称、ID、作者或标签..." value="${escapeHtml(this.searchQuery)}" />
                <select class="scrmux-store-input" style="flex:0 0 140px;" data-category>
                    ${categories
                        .map(
                            (c) =>
                                `<option value="${escapeHtml(c)}" ${c === this.selectedCategory ? 'selected' : ''}>${
                                    c === 'all' ? '全部分类' : escapeHtml(c)
                                }</option>`
                        )
                        .join('')}
                </select>
                <button type="button" class="scrmux-btn" data-refresh>刷新列表</button>
            </div>
            ${listHtml}
        `;

        container.querySelector('[data-search]').addEventListener('input', (e) => {
            this.searchQuery = e.target.value;
            this.renderBody();
            // 恢复输入框光标位置
            const nextInput = this.backdrop.querySelector('[data-search]');
            if (nextInput) {
                nextInput.focus();
                nextInput.setSelectionRange(this.searchQuery.length, this.searchQuery.length);
            }
        });

        container.querySelector('[data-category]').addEventListener('change', (e) => {
            this.selectedCategory = e.target.value;
            this.renderBody();
        });

        container.querySelector('[data-refresh]').addEventListener('click', () => {
            this.fetchRegistry(true);
        });

        container.querySelectorAll('[data-inspect], [data-install]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.inspect || btn.dataset.install;
                const item = this.remotePlugins.find((p) => p.id === id);
                if (item) this.openPermissionSheet(item);
            });
        });

        container.querySelectorAll('[data-uninstall]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.uninstall;
                await pluginManager.uninstallExternal(id);
                this.renderBody();
            });
        });
    }

    renderInstalledTab(container) {
        const all = getManagedPlugins();
        if (all.length === 0) {
            container.innerHTML = `<div class="scrmux-empty">当前没有已注册的插件</div>`;
            return;
        }

        const externals = all.filter((p) => !p.builtin);
        const builtins = all.filter((p) => p.builtin);

        const renderSection = (title, items, isBuiltin) => {
            if (items.length === 0) {
                return `
                    <div style="font-size:13px;font-weight:700;color:#9aa0a6;">${title}</div>
                    <div class="scrmux-empty" style="padding:18px;">暂无${title}</div>
                `;
            }

            return `
                <div style="font-size:13px;font-weight:700;color:#9aa0a6;">${title} (${items.length})</div>
                <div class="scrmux-plugin-grid">
                    ${items
                        .map((entry) => {
                            const m = entry.manifest || entry;
                            const enabled = entry.enabled !== false;
                            const mounted = Boolean(entry.mounted || entry.active);
                            const errMsg = entry.error ? String(entry.error) : '';

                            let statusBadge = `<span class="scrmux-badge">已禁用</span>`;
                            if (errMsg) {
                                statusBadge = `<span class="scrmux-badge err" title="${escapeHtml(errMsg)}">加载异常</span>`;
                            } else if (enabled && mounted) {
                                statusBadge = `<span class="scrmux-badge ok">运行中</span>`;
                            } else if (enabled) {
                                statusBadge = `<span class="scrmux-badge warn">待命 (设备不匹配)</span>`;
                            }

                            return `
                                <div class="scrmux-plugin-card">
                                    <div>
                                        <div class="scrmux-card-top">
                                            <div class="scrmux-card-icon">${renderIconSvg(m.iconPath)}</div>
                                            <div class="scrmux-card-meta">
                                                <div class="scrmux-card-title-row">
                                                    <span class="scrmux-card-name">${escapeHtml(m.name || m.id)}</span>
                                                    ${statusBadge}
                                                </div>
                                                <div class="scrmux-card-sub">${escapeHtml(m.id)} · v${escapeHtml(m.version || '1.0.0')}</div>
                                            </div>
                                            <label class="scrmux-switch" title="热插拔启用/禁用">
                                                <input type="checkbox" data-toggle-id="${escapeHtml(m.id)}" ${enabled ? 'checked' : ''} />
                                                <span class="scrmux-switch-slider"></span>
                                            </label>
                                        </div>
                                        <div class="scrmux-card-desc">${escapeHtml(m.description || '')}</div>
                                    </div>
                                    ${
                                        isBuiltin
                                            ? ''
                                            : `<div class="scrmux-card-footer">
                                                   <button type="button" class="scrmux-btn" data-reload-id="${escapeHtml(m.id)}">热重载</button>
                                                   <button type="button" class="scrmux-btn danger" data-remove-id="${escapeHtml(m.id)}">卸载插件</button>
                                               </div>`
                                    }
                                </div>
                            `;
                        })
                        .join('')}
                </div>
            `;
        };

        container.innerHTML = `
            ${renderSection('社区与外部插件', externals, false)}
            ${renderSection('系统内置能力插件', builtins, true)}
        `;

        container.querySelectorAll('[data-toggle-id]').forEach((checkbox) => {
            checkbox.addEventListener('change', async (e) => {
                const id = checkbox.dataset.toggleId;
                const nextState = e.target.checked;
                if (typeof pluginManager.setEnabled === 'function') {
                    await pluginManager.setEnabled(id, nextState);
                } else if (nextState && typeof pluginManager.enable === 'function') {
                    await pluginManager.enable(id);
                } else if (!nextState && typeof pluginManager.disable === 'function') {
                    await pluginManager.disable(id);
                }
                this.renderBody();
            });
        });

        container.querySelectorAll('[data-reload-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.reloadId;
                const entry = getManagedPlugins().find((p) => (p.manifest?.id || p.id) === id);
                if (!entry || !entry.url) return;

                const bustUrl = new URL(entry.url, window.location.href);
                bustUrl.searchParams.set('_reload', String(Date.now()));
                await pluginManager.uninstallExternal(id);
                await pluginManager.installExternal(bustUrl.toString(), entry.manifest);
                this.renderBody();
            });
        });

        container.querySelectorAll('[data-remove-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                await pluginManager.uninstallExternal(btn.dataset.removeId);
                this.renderBody();
            });
        });
    }

    renderDevTab(container) {
        container.innerHTML = `
            <div class="scrmux-dev-box">
                <div style="font-size:14px;font-weight:700;">商店源配置 (Registry URL)</div>
                <div style="font-size:12px;color:#9aa0a6;">
                    支持指向 GitHub Pages、jsDelivr CDN 或自建静态服务器的 <code>registry.json</code>。
                </div>
                <div class="scrmux-store-toolbar">
                    <input type="url" class="scrmux-store-input" data-reg-url value="${escapeHtml(this.registryUrl)}" />
                    <button type="button" class="scrmux-btn primary" data-save-reg>保存并拉取</button>
                    <button type="button" class="scrmux-btn" data-reset-reg>恢复默认</button>
                </div>
            </div>

            <div class="scrmux-dev-box">
                <div style="font-size:14px;font-weight:700;">本地开发者调试加载器</div>
                <div style="font-size:12px;color:#9aa0a6;line-height:1.5;">
                    在 <code>scrmux-plugins</code> 仓库运行 <code>npm run build && npm run preview</code> 后，可直接输入本地 ESM 产物地址进行实时挂载与热调试（需确保主站 <code>&lt;head&gt;</code> 已配置 <code>@scrmux/sdk</code> 的 importmap）。
                </div>
                <div class="scrmux-store-toolbar">
                    <input type="url" class="scrmux-store-input" data-dev-url placeholder="http://localhost:4173/plugins/macro-bar/index.js" />
                    <button type="button" class="scrmux-btn primary" data-dev-load>加载并挂载</button>
                </div>
            </div>
        `;

        container.querySelector('[data-save-reg]').addEventListener('click', () => {
            const val = container.querySelector('[data-reg-url]').value.trim();
            if (!val) return;
            this.registryUrl = val;
            localStorage.setItem(STORAGE_REGISTRY_URL_KEY, val);
            this.activeTab = 'discover';
            this.backdrop.querySelectorAll('[data-tab]').forEach((b) =>
                b.classList.toggle('active', b.dataset.tab === 'discover')
            );
            this.fetchRegistry(true);
        });

        container.querySelector('[data-reset-reg]').addEventListener('click', () => {
            this.registryUrl = DEFAULT_REGISTRY_URL;
            localStorage.removeItem(STORAGE_REGISTRY_URL_KEY);
            container.querySelector('[data-reg-url]').value = DEFAULT_REGISTRY_URL;
        });

        container.querySelector('[data-dev-load]').addEventListener('click', async (e) => {
            const rawUrl = container.querySelector('[data-dev-url]').value.trim();
            if (!rawUrl) return;

            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = '加载中...';

            try {
                const bustUrl = new URL(rawUrl, window.location.href);
                bustUrl.searchParams.set('_dev', String(Date.now()));
                // 预加载模块以读取其导出的插件定义元数据
                const mod = await import(/* @vite-ignore */ bustUrl.toString());
                const def = mod?.default;
                if (!def || !def.id) {
                    throw new Error('目标模块未默认导出有效的 definePlugin({...}) 对象');
                }
                const previewItem = {
                    ...def,
                    entryUrl: bustUrl.toString(),
                };
                this.openPermissionSheet(previewItem);
            } catch (err) {
                alert(`本地插件加载失败: ${err?.message || err}`);
            } finally {
                btn.disabled = false;
                btn.textContent = '加载并挂载';
            }
        });
    }
}

const storeInstance = new PluginStoreUI();

export function initPluginStore(options) {
    if (options?.registryUrl) {
        storeInstance.registryUrl = options.registryUrl;
    }
    storeInstance.init();
    return storeInstance;
}

export function openPluginStore() {
    storeInstance.open();
}

export function closePluginStore() {
    storeInstance.close();
}

// 默认自动初始化工具栏入口
storeInstance.init();