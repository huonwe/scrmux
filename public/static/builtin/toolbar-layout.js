// /static/builtin/toolbar-layout.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const TOOLBAR_LAYOUT_ICON_PATH =
    'M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2zm14 1.59L15.59 16 18 18.41 20.41 16 19 14.59l-1 1-1-1z';

const DRAG_HANDLE_ICON_PATH = 'M3 15h18v-2H3v2zm0 4h18v-2H3v2zm0-8h18V9H3v2zm0-6v2h18V5H3z';
const SEPARATOR_ICON_PATH = 'M4 11h16v2H4z';
const FOLD_ICON_PATH =
    'M12 5.83L15.17 9l1.41-1.41L12 3 7.41 7.59 8.83 9 12 5.83zm0 12.34L8.83 15l-1.41 1.41L12 21l4.59-4.59L15.17 15 12 18.17z';

const CSS_URL = new URL('./toolbar-layout.css', import.meta.url).href;
const SYSTEM_ANCHOR_TOKEN = 'sep:system';

const STORAGE_API_URL = '/api/account/storage';
const STORAGE_KEY = 'toolbar_layout';
const META_LOCAL_KEY = 'scrmux.toolbar_layout.meta';
const DEVICE_ID_LOCAL_KEY = 'scrmux.toolbar_layout.device_id';

export const TOOLBAR_LAYOUT_BUTTONS = [
    {
        id: 'toolbarLayoutBtn',
        title: 'Toolbar Layout',
        titleKey: 'toolbar_layout_title',
        iconPath: TOOLBAR_LAYOUT_ICON_PATH,
    },
];

function createSvg(pathData) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', pathData);
    svg.appendChild(path);
    return svg;
}

function isSafeIconUrl(url) {
    if (typeof url !== 'string') return false;
    return /^(https?:\/\/|\/|\.\.?\/|data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,])/i.test(url.trim());
}

function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

function decodeBase64Utf8(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
}

function getOrCreateDeviceId() {
    try {
        let id = localStorage.getItem(DEVICE_ID_LOCAL_KEY);
        if (!id) {
            id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            localStorage.setItem(DEVICE_ID_LOCAL_KEY, id);
        }
        return id;
    } catch {
        return `dev_${Math.random().toString(36).slice(2, 10)}`;
    }
}

function readLocalMeta() {
    try {
        const raw = localStorage.getItem(META_LOCAL_KEY);
        if (!raw) return { updatedAt: 0, deviceId: '' };
        const parsed = JSON.parse(raw);
        return {
            updatedAt: typeof parsed?.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
            deviceId: typeof parsed?.deviceId === 'string' ? parsed.deviceId : '',
        };
    } catch {
        return { updatedAt: 0, deviceId: '' };
    }
}

function writeLocalMeta(meta) {
    try {
        localStorage.setItem(
            META_LOCAL_KEY,
            JSON.stringify({
                updatedAt: meta.updatedAt,
                deviceId: meta.deviceId,
            })
        );
    } catch {
        // 忽略无痕模式或存储配额异常
    }
}

// 解析远端 payload：支持新版信封格式，同时向下兼容历史裸数组格式
function parseRemoteEnvelope(decodedStr) {
    const parsed = JSON.parse(decodedStr);
    const isValidTokens = (arr) =>
        Array.isArray(arr) && arr.every((item) => typeof item === 'string' && item.length > 0);

    if (isValidTokens(parsed)) {
        return {
            updatedAt: 1,
            deviceId: '',
            tokens: parsed,
        };
    }

    if (parsed && typeof parsed === 'object' && isValidTokens(parsed.tokens)) {
        return {
            updatedAt:
                typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 1,
            deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : '',
            tokens: parsed.tokens,
        };
    }

    return null;
}

// 比较远端与本地因果顺序：返回 1 表示远端更新，-1 表示本地更新，0 表示已收敛一致
function compareSyncClock(remote, local) {
    if (remote.updatedAt > local.updatedAt) return 1;
    if (remote.updatedAt < local.updatedAt) return -1;
    if (remote.deviceId === local.deviceId) return 0;
    return remote.deviceId > local.deviceId ? 1 : -1;
}

export default definePlugin({
    id: 'scrmux.builtin.toolbar-layout',
    name: 'Toolbar Layout Organizer',
    version: '1.3.0',
    description: 'Reorder control bar buttons by drag, rank input, and collapsible separator groups.',
    author: 'scrmux',
    scope: 'global',
    iconPath: TOOLBAR_LAYOUT_ICON_PATH,
    permissions: [PERMISSIONS.UI_TOOLBAR, PERMISSIONS.UI_TOOLBAR_LAYOUT],
    toolbarButtons: TOOLBAR_LAYOUT_BUTTONS,

    setup(ctx) {
        let styleLink = document.getElementById('scrmux-toolbar-layout-css');
        if (!styleLink) {
            styleLink = document.createElement('link');
            styleLink.id = 'scrmux-toolbar-layout-css';
            styleLink.rel = 'stylesheet';
            styleLink.href = CSS_URL;
            document.head.appendChild(styleLink);
        }

        const t = (key, fallback, params) => ctx.i18n.t(key, params || fallback, fallback);
        const currentDeviceId = getOrCreateDeviceId();

        // 1. 构建弹窗 DOM
        const backdrop = document.createElement('div');
        backdrop.className = 'scrmux-tbe-backdrop';
        backdrop.hidden = true;

        const modal = document.createElement('div');
        modal.className = 'scrmux-tbe-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');

        const header = document.createElement('div');
        header.className = 'scrmux-tbe-header';

        const titleWrap = document.createElement('div');
        titleWrap.className = 'scrmux-tbe-title-wrap';
        const titleEl = document.createElement('h3');
        titleEl.className = 'scrmux-tbe-title';
        titleEl.textContent = t('toolbar_layout_title', 'Toolbar Layout');
        const subtitleEl = document.createElement('p');
        subtitleEl.className = 'scrmux-tbe-subtitle';
        subtitleEl.textContent = t(
            'toolbar_layout_desc',
            'Drag handles, enter a rank number, or use arrows to reorder.'
        );
        titleWrap.append(titleEl, subtitleEl);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'scrmux-tbe-close';
        closeBtn.textContent = '×';
        closeBtn.setAttribute('aria-label', t('close', 'Close'));

        header.append(titleWrap, closeBtn);

        // 顶部操作栏
        const actionsBar = document.createElement('div');
        actionsBar.className = 'scrmux-tbe-actions-bar';

        const addSepBtn = document.createElement('button');
        addSepBtn.type = 'button';
        addSepBtn.className = 'scrmux-tbe-action-btn';
        addSepBtn.textContent = `+ ${t('toolbar_layout_add_sep', 'Separator')}`;

        const addFoldBtn = document.createElement('button');
        addFoldBtn.type = 'button';
        addFoldBtn.className = 'scrmux-tbe-action-btn is-fold';
        addFoldBtn.textContent = `+ ${t('toolbar_layout_add_fold', 'Fold Group')}`;

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'scrmux-tbe-action-btn is-danger';
        resetBtn.textContent = t('toolbar_layout_reset', 'Reset Default');

        actionsBar.append(addSepBtn, addFoldBtn, resetBtn);

        // 中部有序列表
        const listEl = document.createElement('div');
        listEl.className = 'scrmux-tbe-list';

        // 底部栏
        const footer = document.createElement('div');
        footer.className = 'scrmux-tbe-footer';
        const hintEl = document.createElement('span');
        hintEl.textContent = t(
            'toolbar_layout_hint',
            'Changes apply immediately. Inactive device buttons keep their slot.'
        );
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'scrmux-tbe-done-btn';
        doneBtn.textContent = t('toolbar_layout_done', 'Done');
        footer.append(hintEl, doneBtn);

        modal.append(header, actionsBar, listEl, footer);
        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);

        // 2. 多设备防冲突同步逻辑（LWW + 混合逻辑时钟）
        let localMeta = readLocalMeta();
        let localMutationSeq = 0;
        let syncTimer = null;
        let isPulling = false;

        async function pushLayoutToBackend(tokens, metaSnapshot) {
            try {
                const envelope = {
                    v: 1,
                    updatedAt: metaSnapshot.updatedAt,
                    deviceId: metaSnapshot.deviceId,
                    tokens,
                };
                const res = await fetch(STORAGE_API_URL, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        key_name: STORAGE_KEY,
                        data: encodeBase64Utf8(JSON.stringify(envelope)),
                    }),
                    signal: ctx.signal,
                });

                if (!res.ok && res.status !== 401) {
                    console.warn(`[toolbar-layout] Failed to sync layout (${res.status})`);
                }
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    console.warn('[toolbar-layout] Sync error:', err);
                }
            }
        }

        function scheduleSyncToBackend() {
            localMutationSeq++;
            // 保证本地修改时间戳严格单调递增，避免跨设备系统时钟偏差导致更新丢失
            const nextUpdatedAt = Math.max(Date.now(), localMeta.updatedAt + 1);
            localMeta = {
                updatedAt: nextUpdatedAt,
                deviceId: currentDeviceId,
            };
            writeLocalMeta(localMeta);

            if (syncTimer !== null) {
                clearTimeout(syncTimer);
            }
            const metaSnapshot = { ...localMeta };
            syncTimer = setTimeout(() => {
                syncTimer = null;
                pushLayoutToBackend(getTokens(), metaSnapshot);
            }, 300);
        }

        function flushSyncToBackend() {
            if (syncTimer !== null) {
                clearTimeout(syncTimer);
                syncTimer = null;
                pushLayoutToBackend(getTokens(), { ...localMeta });
            }
        }

        async function pullLayoutFromBackend() {
            if (isPulling) return;
            isPulling = true;
            const startSeq = localMutationSeq;

            try {
                const url = `${STORAGE_API_URL}?key=${encodeURIComponent(STORAGE_KEY)}`;
                const res = await fetch(url, {
                    method: 'GET',
                    credentials: 'same-origin',
                    signal: ctx.signal,
                });

                if (!res.ok) return;

                const body = await res.json();
                // 拉取期间若本机发生了新的用户操作，丢弃本次结果避免覆盖
                if (localMutationSeq !== startSeq) {
                    return;
                }

                // 远端尚无数据时：如果本机已有修改记录，则把本机数据补推到远端
                if (!body || typeof body.data !== 'string' || !body.data) {
                    if (localMeta.updatedAt > 0) {
                        pushLayoutToBackend(getTokens(), { ...localMeta });
                    }
                    return;
                }

                const remote = parseRemoteEnvelope(decodeBase64Utf8(body.data));
                if (!remote) return;

                const cmp = compareSyncClock(remote, localMeta);

                if (cmp > 0) {
                    // 远端更新：采纳远端顺序并同步本地元数据，不触发反向推送
                    localMeta = {
                        updatedAt: remote.updatedAt,
                        deviceId: remote.deviceId,
                    };
                    writeLocalMeta(localMeta);

                    const currentTokens = getTokens();
                    const isSame =
                        remote.tokens.length === currentTokens.length &&
                        remote.tokens.every((token, idx) => token === currentTokens[idx]);

                    if (!isSame) {
                        ctx.ui.setToolbarLayout(remote.tokens);
                        if (!backdrop.hidden) {
                            renderList();
                        }
                    }
                } else if (cmp < 0) {
                    // 本地更新（如离线期间修改过）：拒绝旧远端覆盖，主动将本地最新顺序推向远端
                    pushLayoutToBackend(getTokens(), { ...localMeta });
                }
                // cmp === 0：版本一致，两端已收敛，直接跳过，避免因设备插件差异引发循环覆盖
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    console.warn('[toolbar-layout] Failed to load remote layout:', err);
                }
            } finally {
                isPulling = false;
            }
        }

        // 3. 布局演算与排序提交逻辑
        function getTokens() {
            return ctx.ui.getToolbarLayout().map((item) => item.token);
        }

        function moveToIndex(fromIndex, toIndex) {
            const tokens = getTokens();
            if (fromIndex < 0 || fromIndex >= tokens.length) return;
            const clampedTarget = Math.max(0, Math.min(tokens.length - 1, toIndex));
            if (clampedTarget === fromIndex) {
                renderList();
                return;
            }
            const [item] = tokens.splice(fromIndex, 1);
            tokens.splice(clampedTarget, 0, item);
            ctx.ui.setToolbarLayout(tokens);
            renderList();
            scheduleSyncToBackend();
        }

        function insertSpecialToken(prefix) {
            const uid = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
            const newToken = `${prefix}:${uid}`;
            const tokens = getTokens();
            tokens.push(newToken);
            ctx.ui.setToolbarLayout(tokens);
            renderList();
            scheduleSyncToBackend();
        }

        function removeToken(token) {
            if (token === SYSTEM_ANCHOR_TOKEN) return;
            const tokens = getTokens().filter((item) => item !== token);
            ctx.ui.setToolbarLayout(tokens);
            renderList();
            scheduleSyncToBackend();
        }

        function renderList() {
            const entries = ctx.ui.getToolbarLayout();
            listEl.replaceChildren();

            // 预计算每个 fold:* 折叠区包含的按钮数量，以及每个按钮是否处于折叠态
            let inFold = false;
            const foldedFlags = new Array(entries.length).fill(false);
            const foldChildCounts = new Map();
            let currentFoldIdx = -1;

            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                if (entry.kind === 'separator') {
                    inFold = false;
                    currentFoldIdx = -1;
                } else if (entry.kind === 'fold') {
                    inFold = true;
                    currentFoldIdx = i;
                    foldChildCounts.set(i, 0);
                } else if (entry.kind === 'button' && inFold) {
                    foldedFlags[i] = true;
                    foldChildCounts.set(currentFoldIdx, (foldChildCounts.get(currentFoldIdx) || 0) + 1);
                }
            }

            entries.forEach((entry, index) => {
                const row = document.createElement('div');
                row.className = 'scrmux-tbe-row';
                row.dataset.token = entry.token;

                if (entry.kind === 'separator') row.classList.add('is-separator');
                if (entry.kind === 'fold') row.classList.add('is-fold');
                if (foldedFlags[index]) row.classList.add('is-folded-item');

                // Steam 风格左侧列：拖拽手柄 + 数字序号框
                const rankCol = document.createElement('div');
                rankCol.className = 'scrmux-tbe-rank-col';

                const handle = document.createElement('div');
                handle.className = 'scrmux-tbe-handle';
                handle.title = t('toolbar_layout_drag', 'Drag to reorder');
                handle.appendChild(createSvg(DRAG_HANDLE_ICON_PATH));
                bindRowDrag(handle, row, index);

                const rankInput = document.createElement('input');
                rankInput.type = 'text';
                rankInput.inputMode = 'numeric';
                rankInput.className = 'scrmux-tbe-rank-input';
                rankInput.value = String(index + 1);
                rankInput.setAttribute('aria-label', `Position ${index + 1}`);
                bindRankInput(rankInput, index, entries.length);

                rankCol.append(handle, rankInput);

                // 图标槽
                const iconBox = document.createElement('div');
                iconBox.className = 'scrmux-tbe-icon';
                if (entry.kind === 'separator') {
                    iconBox.appendChild(createSvg(SEPARATOR_ICON_PATH));
                } else if (entry.kind === 'fold') {
                    iconBox.appendChild(createSvg(FOLD_ICON_PATH));
                } else if (entry.icon && isSafeIconUrl(entry.icon)) {
                    const img = document.createElement('img');
                    img.src = entry.icon.trim();
                    img.alt = '';
                    iconBox.appendChild(img);
                } else {
                    iconBox.appendChild(createSvg(entry.iconPath));
                }

                // 文本与状态徽标
                const info = document.createElement('div');
                info.className = 'scrmux-tbe-info';

                const nameLine = document.createElement('div');
                nameLine.className = 'scrmux-tbe-name-line';

                const nameEl = document.createElement('span');
                nameEl.className = 'scrmux-tbe-name';

                const metaEl = document.createElement('span');
                metaEl.className = 'scrmux-tbe-meta';

                if (entry.kind === 'separator') {
                    nameEl.textContent = t('toolbar_layout_sep_label', 'Separator');
                    metaEl.textContent = entry.token;
                    nameLine.appendChild(nameEl);
                    if (entry.token === SYSTEM_ANCHOR_TOKEN) {
                        const sysBadge = document.createElement('span');
                        sysBadge.className = 'scrmux-tbe-badge system';
                        sysBadge.textContent = t('toolbar_layout_system_anchor', 'System Anchor');
                        nameLine.appendChild(sysBadge);
                    }
                } else if (entry.kind === 'fold') {
                    const count = foldChildCounts.get(index) || 0;
                    nameEl.textContent = t('toolbar_layout_fold_label', 'Collapsible Group (Fold)');
                    metaEl.textContent =
                        count > 0
                            ? t('toolbar_layout_fold_count', `Collapses ${count} item(s) below`, { count })
                            : t('toolbar_layout_fold_empty', 'Empty (auto-hidden until items are placed below)');
                    nameLine.appendChild(nameEl);
                } else {
                    nameEl.textContent = entry.title || entry.buttonId;
                    metaEl.textContent = `${entry.pluginId} · ${entry.buttonId}`;
                    nameLine.appendChild(nameEl);

                    if (foldedFlags[index]) {
                        const foldBadge = document.createElement('span');
                        foldBadge.className = 'scrmux-tbe-badge folded';
                        foldBadge.textContent = t('toolbar_layout_folded_badge', 'Folded');
                        nameLine.appendChild(foldBadge);
                    }

                    if (entry.isSystem) {
                        const sysBadge = document.createElement('span');
                        sysBadge.className = 'scrmux-tbe-badge system';
                        sysBadge.textContent = 'System';
                        nameLine.appendChild(sysBadge);
                    }

                    const stateBadge = document.createElement('span');
                    stateBadge.className = entry.mounted
                        ? 'scrmux-tbe-badge active'
                        : 'scrmux-tbe-badge standby';
                    stateBadge.textContent = entry.mounted
                        ? t('toolbar_layout_active', 'Active')
                        : t('toolbar_layout_standby', 'Standby');
                    nameLine.appendChild(stateBadge);
                }

                info.append(nameLine, metaEl);

                // 右侧微调与删除按钮
                const controls = document.createElement('div');
                controls.className = 'scrmux-tbe-row-controls';

                const upBtn = document.createElement('button');
                upBtn.type = 'button';
                upBtn.className = 'scrmux-tbe-mini-btn';
                upBtn.textContent = '↑';
                upBtn.title = t('toolbar_layout_move_up', 'Move Up');
                upBtn.disabled = index === 0;
                upBtn.addEventListener('click', () => moveToIndex(index, index - 1));

                const downBtn = document.createElement('button');
                downBtn.type = 'button';
                downBtn.className = 'scrmux-tbe-mini-btn';
                downBtn.textContent = '↓';
                downBtn.title = t('toolbar_layout_move_down', 'Move Down');
                downBtn.disabled = index === entries.length - 1;
                downBtn.addEventListener('click', () => moveToIndex(index, index + 1));

                controls.append(upBtn, downBtn);

                if ((entry.kind === 'separator' || entry.kind === 'fold') && entry.token !== SYSTEM_ANCHOR_TOKEN) {
                    const delBtn = document.createElement('button');
                    delBtn.type = 'button';
                    delBtn.className = 'scrmux-tbe-mini-btn del';
                    delBtn.textContent = '×';
                    delBtn.title = t('toolbar_layout_remove', 'Remove');
                    delBtn.addEventListener('click', () => removeToken(entry.token));
                    controls.appendChild(delBtn);
                }

                row.append(rankCol, iconBox, info, controls);
                listEl.appendChild(row);
            });
        }

        // 4. Steam 风格数字序号输入框交互
        function bindRankInput(input, currentIndex, totalCount) {
            let committed = false;

            const commitValue = () => {
                if (committed) return;
                committed = true;
                const raw = input.value.trim();
                const parsed = Number.parseInt(raw, 10);
                if (!Number.isFinite(parsed)) {
                    input.value = String(currentIndex + 1);
                    return;
                }
                const targetIndex = Math.max(0, Math.min(totalCount - 1, parsed - 1));
                moveToIndex(currentIndex, targetIndex);
            };

            input.addEventListener('pointerdown', (e) => e.stopPropagation());
            input.addEventListener('focus', () => {
                committed = false;
                input.select();
            });
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    input.blur();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    committed = true;
                    input.value = String(currentIndex + 1);
                    input.blur();
                }
            });
            input.addEventListener('blur', commitValue);
        }

        // 5. 基于 transform 的无 DOM 移动拖拽重排
        function bindRowDrag(handle, row, fromIndex) {
            handle.addEventListener('pointerdown', (e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                e.preventDefault();
                handle.setPointerCapture(e.pointerId);

                const rows = Array.from(listEl.querySelectorAll('.scrmux-tbe-row'));
                const rowCenters = rows.map((r) => r.offsetTop + r.offsetHeight / 2);
                const rowHeights = rows.map((r) => r.offsetHeight + 6);
                const shiftAmount = rowHeights[fromIndex];

                const startClientY = e.clientY;
                const startScrollTop = listEl.scrollTop;
                let lastClientY = e.clientY;
                let toIndex = fromIndex;
                let autoScrollRaf = null;

                row.classList.add('is-dragging');

                const updateVisualPositions = () => {
                    const scrollDelta = listEl.scrollTop - startScrollTop;
                    const dy = lastClientY - startClientY + scrollDelta;
                    row.style.transform = `translateY(${dy}px)`;

                    const draggedCenter = rowCenters[fromIndex] + dy;
                    let nextToIndex = 0;
                    for (let i = 0; i < rows.length; i++) {
                        if (i === fromIndex) continue;
                        if (draggedCenter > rowCenters[i]) {
                            nextToIndex++;
                        }
                    }
                    toIndex = nextToIndex;

                    for (let i = 0; i < rows.length; i++) {
                        if (i === fromIndex) continue;
                        if (fromIndex < toIndex && i > fromIndex && i <= toIndex) {
                            rows[i].style.transform = `translateY(${-shiftAmount}px)`;
                        } else if (fromIndex > toIndex && i >= toIndex && i < fromIndex) {
                            rows[i].style.transform = `translateY(${shiftAmount}px)`;
                        } else {
                            rows[i].style.transform = '';
                        }
                    }
                };

                const stepAutoScroll = () => {
                    const listRect = listEl.getBoundingClientRect();
                    const edgeZone = 36;
                    let scrollSpeed = 0;
                    if (lastClientY < listRect.top + edgeZone) {
                        scrollSpeed = -Math.ceil(((listRect.top + edgeZone - lastClientY) / edgeZone) * 8);
                    } else if (lastClientY > listRect.bottom - edgeZone) {
                        scrollSpeed = Math.ceil(((lastClientY - (listRect.bottom - edgeZone)) / edgeZone) * 8);
                    }

                    if (scrollSpeed !== 0) {
                        const prevScroll = listEl.scrollTop;
                        listEl.scrollTop += scrollSpeed;
                        if (listEl.scrollTop !== prevScroll) {
                            updateVisualPositions();
                        }
                    }
                    autoScrollRaf = requestAnimationFrame(stepAutoScroll);
                };

                autoScrollRaf = requestAnimationFrame(stepAutoScroll);

                const onMove = (ev) => {
                    lastClientY = ev.clientY;
                    updateVisualPositions();
                };

                const finishDrag = (ev, cancelled = false) => {
                    if (autoScrollRaf !== null) {
                        cancelAnimationFrame(autoScrollRaf);
                        autoScrollRaf = null;
                    }
                    row.classList.remove('is-dragging');
                    for (const r of rows) {
                        r.style.transform = '';
                    }
                    if (ev && handle.hasPointerCapture(ev.pointerId)) {
                        handle.releasePointerCapture(ev.pointerId);
                    }
                    handle.removeEventListener('pointermove', onMove);
                    handle.removeEventListener('pointerup', onUp);
                    handle.removeEventListener('pointercancel', onCancel);

                    if (!cancelled && toIndex !== fromIndex) {
                        moveToIndex(fromIndex, toIndex);
                    }
                };

                const onUp = (ev) => finishDrag(ev, false);
                const onCancel = (ev) => finishDrag(ev, true);

                handle.addEventListener('pointermove', onMove);
                handle.addEventListener('pointerup', onUp);
                handle.addEventListener('pointercancel', onCancel);
            });
        }

        // 6. 弹窗开关与事件绑定
        function openEditor() {
            renderList();
            backdrop.hidden = false;
            pullLayoutFromBackend();
        }

        function closeEditor() {
            backdrop.hidden = true;
            flushSyncToBackend();
        }

        addSepBtn.addEventListener('click', () => insertSpecialToken('sep'), { signal: ctx.signal });
        addFoldBtn.addEventListener('click', () => insertSpecialToken('fold'), { signal: ctx.signal });
        resetBtn.addEventListener(
            'click',
            () => {
                ctx.ui.resetToolbarLayout();
                renderList();
                scheduleSyncToBackend();
                ctx.ui.toast(t('toolbar_layout_reset_done', 'Toolbar layout reset to default'), 1600);
            },
            { signal: ctx.signal }
        );

        closeBtn.addEventListener('click', closeEditor, { signal: ctx.signal });
        doneBtn.addEventListener('click', closeEditor, { signal: ctx.signal });
        backdrop.addEventListener(
            'click',
            (e) => {
                if (e.target === backdrop) closeEditor();
            },
            { signal: ctx.signal }
        );
        window.addEventListener(
            'keydown',
            (e) => {
                if (e.key === 'Escape' && !backdrop.hidden) {
                    e.stopPropagation();
                    closeEditor();
                }
            },
            { signal: ctx.signal }
        );

        // 切回浏览器标签页或窗口重新获得焦点时拉取远端最新顺序，减少多端编辑冲突窗口
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.visibilityState === 'visible') {
                    pullLayoutFromBackend();
                }
            },
            { signal: ctx.signal }
        );

        ctx.ui.addButton({
            id: 'toolbarLayoutBtn',
            onClick: openEditor,
        });
        ctx.ui.onConfigure(openEditor);

        // 初始化时静默拉取一次云端布局
        pullLayoutFromBackend();

        ctx.onCleanup(() => {
            if (syncTimer !== null) {
                clearTimeout(syncTimer);
                syncTimer = null;
            }
            backdrop.remove();
            styleLink?.remove();
        });
    },
});