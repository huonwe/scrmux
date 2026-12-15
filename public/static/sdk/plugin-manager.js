// /static/sdk/plugin-manager.js
import {
    SDK_VERSION,
    __createPluginContext,
    InputSlotManager,
    ServiceBus,
    PACKET_TYPE,
} from './index.js';
import { toolbarManager } from './toolbar-manager.js';
import { Capability } from './capability.js';

import { mergePluginManifest } from './utils.js';

const STORAGE_EXTERNAL_KEY = 'scrmux:plugins:external';
const STORAGE_DISABLED_KEY = 'scrmux:plugins:disabled';
const STORAGE_DATA_PREFIX = 'scrmux:plugin-data:';
const LEGACY_STORAGE_PREFIX = 'scrmux:plugin:';

/**
 * 语义化版本对比：remote > local 返回 1，相等返回 0，小于返回 -1
 * @param {string} remoteVer
 * @param {string} localVer
 * @returns {number}
 */
export function compareVersion(remoteVer, localVer) {
    const parse = (v) => {
        const clean = String(v || '0.0.0').trim().replace(/^v/i, '');
        const [main, pre = ''] = clean.split('-');
        const nums = main.split('.').map((n) => parseInt(n, 10) || 0);
        return { nums, pre };
    };
    const a = parse(remoteVer);
    const b = parse(localVer);
    const len = Math.max(a.nums.length, b.nums.length);
    for (let i = 0; i < len; i++) {
        const na = a.nums[i] || 0;
        const nb = b.nums[i] || 0;
        if (na > nb) return 1;
        if (na < nb) return -1;
    }
    if (!a.pre && b.pre) return 1;
    if (a.pre && !b.pre) return -1;
    return a.pre.localeCompare(b.pre);
}

/**
 * 对比插件构建时的 SDK 版本与当前宿主 SDK 版本
 * @param {string | undefined | null} pluginSdkVer
 * @param {string} [hostSdkVer]
 * @returns {{ mismatch: boolean, level: 'ok' | 'warn' | 'err', pluginVersion: string, hostVersion: string }}
 */
export function checkSdkCompatibility(pluginSdkVer, hostSdkVer = SDK_VERSION) {
    const clean = (v) => String(v || '').trim().replace(/^v/i, '');
    const pVer = clean(pluginSdkVer);
    const hVer = clean(hostSdkVer);

    if (!pVer || !hVer || pVer === hVer) {
        return { mismatch: false, level: 'ok', pluginVersion: pVer, hostVersion: hVer };
    }

    const pMajor = parseInt(pVer.split('.')[0], 10) || 0;
    const hMajor = parseInt(hVer.split('.')[0], 10) || 0;
    const isHighRisk = pMajor !== hMajor || compareVersion(pVer, hVer) > 0;

    return {
        mismatch: true,
        level: isHighRisk ? 'err' : 'warn',
        pluginVersion: pVer,
        hostVersion: hVer,
    };
}

export class PluginManager {
    constructor() {
        /** @type {Map<string, any>} */
        this.entries = new Map();
        /** @type {Set<string>} */
        this.disabledIds = new Set();

        /** @type {Map<string, Record<string, any>>} */
        this.storageCache = new Map();
        /** @type {Map<string, Set<Function>>} */
        this.storageListeners = new Map();
        /** @type {Map<string, Function>} */
        this.configurators = new Map();
        if (typeof window !== 'undefined') {
            window.addEventListener('storage', (event) => {
                if (!event.key || !event.key.startsWith(STORAGE_DATA_PREFIX)) return;
                const pluginId = event.key.slice(STORAGE_DATA_PREFIX.length);
                this.storageCache.delete(pluginId);
                const data = this.getPluginStorageData(pluginId);
                this.#notifyStorageListeners(pluginId, {
                    key: null,
                    newValue: undefined,
                    oldValue: undefined,
                    data,
                });
            });
        }

        /** @type {Capability | null} */
        this.currentCaps = null;
        /** @type {number | null} */
        this.currentPermission = null;

        this.slotManager = new InputSlotManager();
        this.serviceBus = new ServiceBus();

        /** @type {Map<number, Set<{ pluginId: string, handler: Function }>>} */
        this.messageListeners = new Map();
        /** @type {Set<Function>} */
        this.subscribers = new Set();

        /** @type {{ state: 'idle' | 'loading' | 'streaming' | 'no-signal', detail: any, updatedAt: number }} */
        this.sessionState = {
            state: 'idle',
            detail: null,
            updatedAt: Date.now(),
        };
        // @type {{ remoteRTT: number | null }}
        this.remoteStats = {
            remoteRTT: null,
        }
        /** @type {Set<Function>} */
        this.sessionStateListeners = new Set();
        this.booted = false;

    }

    // =========================================================================
    // 1. 注册、持久化与外部插件安装/卸载
    // =========================================================================

    async registerBuiltin(url) {
        let cachedDefinition = null;
        const mod = await import(/* @vite-ignore */ url);
        const exported = mod?.default || mod?.plugin;
        if (!exported || typeof exported.setup !== 'function') {
            throw new Error(`Builtin plugin "${url}" does not export a valid definePlugin() object.`);
        }
        let manifest = exported;
        cachedDefinition = exported;

        if (!manifest?.id) {
            throw new Error('Builtin plugin manifest must specify an "id".');
        }

        const staticManifest = {
            ...manifest,
            permissions: Array.isArray(manifest.permissions) ? [...manifest.permissions] : [],
        };
        const enabled = !this.disabledIds.has(staticManifest.id);
        const entry = {
            id: staticManifest.id,
            staticManifest,
            manifest: { ...staticManifest },
            url,
            builtin: true,
            enabled,
            mounted: false,
            mountGen: 0,
            abortController: null,
            cleanupCallbacks: [],
            ownedNodes: [],
            error: null,
            cachedDefinition,
        };
        this.entries.set(staticManifest.id, entry);
        toolbarManager.registerManifest(entry.manifest, {
            isSystem: Boolean(entry.manifest.isSystem),
        });
        this.#notifySubscribers();

        if (this.booted && entry.enabled && entry.manifest.scope === 'global') {
            await this.#mountEntry(entry);
        }
    }

    restoreInstalledPlugins() {
        try {
            const rawDisabled = localStorage.getItem(STORAGE_DISABLED_KEY);
            if (rawDisabled) {
                const list = JSON.parse(rawDisabled);
                if (Array.isArray(list)) {
                    this.disabledIds = new Set(list.filter((id) => typeof id === 'string'));
                    for (const [id, entry] of this.entries) {
                        entry.enabled = !this.disabledIds.has(id);
                    }
                }
            }
        } catch (err) {
            console.warn('[PluginManager] Failed to restore disabled plugin list:', err);
        }

        try {
            const rawExternal = localStorage.getItem(STORAGE_EXTERNAL_KEY);
            if (rawExternal) {
                const list = JSON.parse(rawExternal);
                if (Array.isArray(list)) {
                    for (const item of list) {
                        if (!item?.id || !item?.url) continue;
                        if (item.id.startsWith('scrmux.builtin.')) continue;
                        const manifest = item.manifest || { id: item.id, name: item.id, version: '1.0.0' };
                        this.entries.set(item.id, {
                            id: item.id,
                            staticManifest: {
                                ...manifest,
                                permissions: Array.isArray(manifest.permissions)
                                    ? [...manifest.permissions]
                                    : [],
                            },
                            manifest,
                            url: item.url,
                            builtin: false,
                            isDev: Boolean(item.isDev),
                            enabled: !this.disabledIds.has(item.id),
                            mounted: false,
                            mountGen: 0,
                            abortController: null,
                            cleanupCallbacks: [],
                            ownedNodes: [],
                            error: null,
                        });
                        toolbarManager.registerManifest(manifest);
                    }
                }
            }
        } catch (err) {
            console.warn('[PluginManager] Failed to restore external plugins:', err);
        }

        this.readyPromise = (async () => {
            await this.#checkExternalUpdates(2000);
            this.booted = true;
            this.#notifySubscribers();
            await this.mountGlobalPlugins();
        })();
    }

    async mountGlobalPlugins() {
        const tasks = [];
        for (const entry of this.entries.values()) {
            if (entry.enabled && entry.manifest?.scope === 'global' && !entry.mounted) {
                tasks.push(this.#mountEntry(entry));
            }
        }
        if (tasks.length > 0) {
            await Promise.allSettled(tasks);
        }
    }

    async installExternal(entryUrl, manifestOverride = null) {
        if (!entryUrl) throw new Error('Plugin entryUrl is required.');

        const mod = await import(/* @vite-ignore */ entryUrl);
        const exported = mod?.default || mod?.plugin;
        if (!exported || typeof exported.setup !== 'function') {
            throw new Error('Target module does not export a valid definePlugin() object.');
        }

        const staticManifest = manifestOverride
            ? {
                ...manifestOverride,
                permissions: Array.isArray(manifestOverride.permissions)
                    ? [...manifestOverride.permissions]
                    : [],
            }
            : null;

        const mergedManifest = mergePluginManifest(staticManifest, exported, { isBuiltin: false });
        if (!mergedManifest.sdkVersion && staticManifest?.sdkVersion) {
            mergedManifest.sdkVersion = staticManifest.sdkVersion;
        }

        if (!mergedManifest.id || typeof mergedManifest.id !== 'string') {
            throw new Error('Plugin manifest must contain a valid string "id".');
        }
        if (mergedManifest.id.startsWith('scrmux.builtin.')) {
            throw new Error('External plugins cannot use reserved "scrmux.builtin.*" namespace.');
        }

        const existing = this.entries.get(mergedManifest.id);
        if (existing) {
            this.#unmountEntry(existing);
        }

        this.disabledIds.delete(mergedManifest.id);
        this.#persistDisabledIds();

        toolbarManager.registerManifest(mergedManifest);
        const entry = {
            id: mergedManifest.id,
            staticManifest,
            manifest: mergedManifest,
            url: entryUrl,
            builtin: false,
            enabled: true,
            mounted: false,
            mountGen: 0,
            abortController: null,
            cleanupCallbacks: [],
            ownedNodes: [],
            error: null,
            cachedDefinition: exported,
            isDev: Boolean(manifestOverride?.isDev),
        };

        this.entries.set(entry.id, entry);
        this.#persistExternalPlugins();
        await this.#enforceExclusiveSlot(entry);
        this.#notifySubscribers();

        if (this.#isSessionEligible(entry.manifest)) {
            await this.#mountEntry(entry);
        }

        return entry;
    }

    async updateExternal(id, entryUrl, manifestOverride = null) {
        const existing = this.entries.get(id);
        if (!existing || existing.builtin) {
            return this.installExternal(entryUrl, manifestOverride);
        }

        const wasEnabled = existing.enabled;
        const isDev = Boolean(existing.isDev || manifestOverride?.isDev);

        const bustUrl = new URL(entryUrl, window.location.href);
        if (!bustUrl.searchParams.has('_reload') && !bustUrl.searchParams.has('_dev')) {
            bustUrl.searchParams.set('_v', String(manifestOverride?.version || Date.now()));
        }

        const mod = await import(/* @vite-ignore */ bustUrl.toString());
        const exported = mod?.default || mod?.plugin;
        if (!exported || typeof exported.setup !== 'function') {
            throw new Error('Target module does not export a valid definePlugin() object.');
        }

        const staticManifest = manifestOverride
            ? {
                ...manifestOverride,
                permissions: Array.isArray(manifestOverride.permissions)
                    ? [...manifestOverride.permissions]
                    : [],
            }
            : existing.staticManifest;

        const mergedManifest = mergePluginManifest(staticManifest, exported, { isBuiltin: false });
        if (!mergedManifest.sdkVersion && staticManifest?.sdkVersion) {
            mergedManifest.sdkVersion = staticManifest.sdkVersion;
        }

        this.#unmountEntry(existing);
        toolbarManager.registerManifest(mergedManifest);

        const entry = {
            ...existing,
            staticManifest,
            manifest: mergedManifest,
            url: bustUrl.toString(),
            isDev,
            enabled: wasEnabled,
            mounted: false,
            error: null,
            cachedDefinition: exported,
        };

        this.entries.set(id, entry);
        this.#persistExternalPlugins();
        this.#notifySubscribers();

        if (wasEnabled) {
            await this.#enforceExclusiveSlot(entry);
            if (this.#isSessionEligible(entry.manifest)) {
                await this.#mountEntry(entry);
            }
        }

        return entry;
    }

    async uninstallExternal(id) {
        const entry = this.entries.get(id);
        if (!entry || entry.builtin) return false;
        this.clearPluginStorage(id, { purgeCache: true });
        this.#unmountEntry(entry);
        this.entries.delete(id);
        this.disabledIds.delete(id);
        toolbarManager.unregisterPlugin(id);

        this.#persistExternalPlugins();
        this.#persistDisabledIds();
        this.#notifySubscribers();
        return true;
    }

    async setEnabled(id, enabled) {
        const entry = this.entries.get(id);
        if (!entry) return false;

        const nextEnabled = Boolean(enabled);
        if (entry.enabled === nextEnabled) return true;

        entry.enabled = nextEnabled;
        entry.error = null;

        if (nextEnabled) {
            this.disabledIds.delete(id);
        } else {
            this.disabledIds.add(id);
        }
        this.#persistDisabledIds();

        if (nextEnabled) {
            // 1. 先停用同 exclusiveSlot 的其他外部插件，确保旧插件完整执行完 cleanup
            await this.#enforceExclusiveSlot(entry);

            // 2. 再挂载当前插件
            if (this.#isSessionEligible(entry.manifest)) {
                await this.#mountEntry(entry);
            }
        } else {
            this.#unmountEntry(entry);
        }

        this.#notifySubscribers();
        return true;
    }

    enable(id) {
        return this.setEnabled(id, true);
    }

    disable(id) {
        return this.setEnabled(id, false);
    }

    #getExclusiveSlots(manifest) {
        const slots = new Set();
        if (typeof manifest?.exclusiveSlot === 'string' && manifest.exclusiveSlot.trim()) {
            slots.add(manifest.exclusiveSlot.trim());
        }
        if (Array.isArray(manifest?.exclusiveSlots)) {
            for (const slot of manifest.exclusiveSlots) {
                if (typeof slot === 'string' && slot.trim()) {
                    slots.add(slot.trim());
                }
            }
        }
        return slots;
    }

    async #enforceExclusiveSlot(activeEntry) {
        const targetSlots = this.#getExclusiveSlots(activeEntry?.manifest);
        if (targetSlots.size === 0) return;

        for (const [otherId, otherEntry] of this.entries) {
            if (otherId === activeEntry.id || otherEntry.builtin || !otherEntry.enabled) {
                continue;
            }
            const otherSlots = this.#getExclusiveSlots(otherEntry.manifest);
            for (const slot of targetSlots) {
                if (otherSlots.has(slot)) {
                    await this.setEnabled(otherId, false);
                    break;
                }
            }
        }
    }

    // =========================================================================
    // 2. 会话生命周期、状态流转与设备能力匹配
    // =========================================================================

    setSessionState(state, detail = null) {
        this.sessionState = {
            state,
            detail,
            updatedAt: Date.now(),
        };
        const snapshot = this.getSessionState();
        for (const listener of Array.from(this.sessionStateListeners)) {
            try {
                listener(snapshot);
            } catch (err) {
                console.error('[PluginManager] Session state listener error:', err);
            }
        }

        if (state === 'streaming' || state === 'connected') {
            if (this.currentCaps && this.currentPermission > 0) {
                this.syncWithCapabilities(this.currentCaps, this.currentPermission);
            }
        } else if (state === 'idle' || state === 'no-signal') {
            let changed = false;
            for (const entry of this.entries.values()) {
                if (entry.manifest?.scope !== 'global' && entry.mounted) {
                    entry.mounted = false;
                    this.#cleanupEntryResources(entry);
                    changed = true;
                }
            }
            if (changed) {
                this.#notifySubscribers();
            }
        }
    }

    getSessionState() {
        return { ...this.sessionState };
    }

    setRemoteStatsRemoteRTT(RTT) {
        this.remoteStats.remoteRTT = RTT;
    }

    getRemoteStats() {
        return this.remoteStats || { remoteRTT: null };
    }

    onSessionStateChange(listener, { immediate = false } = {}) {
        if (typeof listener !== 'function') return () => { };
        this.sessionStateListeners.add(listener);
        if (immediate) {
            try {
                listener(this.getSessionState());
            } catch (err) {
                console.error('[PluginManager] Session state listener error:', err);
            }
        }
        return () => this.sessionStateListeners.delete(listener);
    }

    async syncWithCapabilities(caps, permission) {
        if (this.readyPromise) {
            await this.readyPromise;
        }
        this.currentCaps = caps instanceof Capability ? caps : new Capability(caps || { platform: 0, abilities: 0, protocol: 0 });
        this.currentPermission = typeof permission === 'number' ? permission : 0;

        const tasks = [];
        for (const entry of this.entries.values()) {
            const shouldMount = entry.enabled && this.#isSessionEligible(entry.manifest);
            if (shouldMount && !entry.mounted) {
                tasks.push(this.#mountEntry(entry));
            } else if (!shouldMount && entry.mounted) {
                this.#unmountEntry(entry);
            }
        }

        await Promise.allSettled(tasks);
        this.#notifySubscribers();
    }

    teardownSession() {
        // 仅卸载会话级插件，保留 scope === 'global' 的常驻插件及其占用的槽位/服务
        for (const entry of this.entries.values()) {
            if (entry.mounted && entry.manifest?.scope !== 'global') {
                this.#unmountEntry(entry);
            }
        }
        this.currentCaps = null;
        this.currentPermission = null;
        this.#notifySubscribers();
    }

    dispatchIncomingMessage(msgType, dataView, rawBuffer) {
        if (msgType < PACKET_TYPE.CUSTOM_MIN || msgType > PACKET_TYPE.CUSTOM_MAX) {
            return false;
        }
        const listeners = this.messageListeners.get(msgType);
        if (!listeners || listeners.size === 0) return false;

        for (const item of Array.from(listeners)) {
            try {
                item.handler(dataView, rawBuffer);
            } catch (err) {
                console.error(`[Plugin "${item.pluginId}"] Error handling message 0x${msgType.toString(16)}:`, err);
            }
        }
        return true;
    }

    listPlugins() {
        return Array.from(this.entries.values()).map((entry) => ({
            id: entry.id,
            manifest: entry.manifest,
            url: entry.url,
            builtin: entry.builtin,
            enabled: entry.enabled,
            mounted: entry.mounted,
            error: entry.error,
        }));
    }

    getSessionContext() {
        return {
            caps: this.currentCaps,
            permission: this.currentPermission,
        };
    }

    subscribe(listener) {
        if (typeof listener !== 'function') return () => { };
        this.subscribers.add(listener);
        return () => this.subscribers.delete(listener);
    }

    // =========================================================================
    // 3. 内部挂载 / 卸载引擎
    // =========================================================================

    #isSessionEligible(manifest) {
        // 常驻全局插件不依赖会话能力握手，启用即允许挂载
        if (manifest?.scope === 'global') {
            return true;
        }

        if (!this.currentCaps || this.currentPermission === null) return false;
        const match = manifest?.match;
        if (!match) return true;

        if (Array.isArray(match.abilities)) {
            for (const capKey of match.abilities) {
                if (!this.currentCaps.checkAbility(capKey)) return false;
            }
        }

        if (Array.isArray(match.platforms)) {
            let platformMatched = false;
            for (const platform of match.platforms) {
                if (this.currentCaps.checkPlatform(platform)) {
                    platformMatched = true;
                    break;
                }
            }
            if (!platformMatched) return false;
        }

        if (Array.isArray(match.protocols)) {
            let protocolMatched = false;
            for (const proto of match.protocols) {
                if (this.currentCaps.checkProtocol(proto)) {
                    protocolMatched = true;
                    break;
                }
            }
            if (!protocolMatched) return false;
        }

        if (typeof match.requiredPermissionMask === 'number') {
            if ((this.currentPermission & match.requiredPermissionMask) !== match.requiredPermissionMask) {
                return false;
            }
        }

        return true;
    }

    async #mountEntry(entry) {
        if (entry.mounted) return;
        const gen = ++entry.mountGen;
        entry.error = null;

        try {
            let definition = entry.cachedDefinition;
            if (!definition) {
                const mod = await import(/* @vite-ignore */ entry.url);
                definition = mod?.default || mod?.plugin;
                if (!definition || typeof definition.setup !== 'function') {
                    throw new Error(`Module "${entry.url}" does not export a valid plugin definition.`);
                }
                entry.cachedDefinition = definition;
                entry.manifest = mergePluginManifest(entry.staticManifest, definition, {
                    isBuiltin: entry.builtin,
                });
                toolbarManager.registerManifest(entry.manifest, {
                    isSystem: Boolean(entry.manifest.isSystem),
                });
            }

            if (entry.mountGen !== gen || !entry.enabled || !this.#isSessionEligible(entry.manifest)) {
                return;
            }

            const abortController = new AbortController();
            entry.abortController = abortController;
            entry.cleanupCallbacks = [];
            entry.ownedNodes = [];

            const manager = this;
            const ctx = __createPluginContext(entry.manifest, {
                signal: abortController.signal,
                onCleanup(fn) {
                    if (typeof fn === 'function') {
                        entry.cleanupCallbacks.push(fn);
                    }
                },
                trackElement(el) {
                    if (el) {
                        entry.ownedNodes.push(el);
                    }
                },
                registerPacketHandler(opcode, callback) {
                    if (!manager.messageListeners.has(opcode)) {
                        manager.messageListeners.set(opcode, new Set());
                    }
                    const record = { pluginId: entry.id, handler: callback };
                    manager.messageListeners.get(opcode).add(record);
                    const off = () => manager.messageListeners.get(opcode)?.delete(record);
                    entry.cleanupCallbacks.push(off);
                    return off;
                },
                inputSlotManager: this.slotManager,
                serviceBus: this.serviceBus,
                toolbarManager, // 注入浮动工具栏管理器实例
                getSessionState: () => this.getSessionState(),
                getRemoteStats: () => this.getRemoteStats(),
                onSessionStateChange: (cb, opts) => this.onSessionStateChange(cb, opts),

                storageBackend: {
                    get: (key, defaultValue) => this.getPluginStorageValue(entry.id, key, defaultValue),
                    set: (key, value) => this.setPluginStorageValue(entry.id, key, value),
                    remove: (key) => this.removePluginStorageValue(entry.id, key),
                    getAll: () => this.getPluginStorageData(entry.id),
                    clear: () => this.clearPluginStorage(entry.id),
                    onChange: (cb) => this.onPluginStorageChange(entry.id, cb),
                },
                registerConfigurator: (handler) => {
                    if (typeof handler !== 'function') return () => { };
                    this.configurators.set(entry.id, handler);
                    const off = () => {
                        if (this.configurators.get(entry.id) === handler) {
                            this.configurators.delete(entry.id);
                        }
                    };
                    entry.cleanupCallbacks.push(off);
                    return off;
                },

            });

            await definition.setup(ctx);

            if (entry.mountGen !== gen || !entry.enabled || !this.#isSessionEligible(entry.manifest)) {
                this.#cleanupEntryResources(entry);
                return;
            }

            entry.mounted = true;
            this.#notifySubscribers();
        } catch (err) {
            console.error(`[PluginManager] Failed to mount "${entry.id}":`, err);
            const sdkCheck = checkSdkCompatibility(entry.manifest?.sdkVersion);
            const sdkHint = sdkCheck.mismatch
                ? ` [SDK mismatch: plugin v${sdkCheck.pluginVersion}, host v${sdkCheck.hostVersion}]`
                : '';
            entry.error = `${err?.message || String(err)}${sdkHint}`;
            entry.mounted = false;
            this.#cleanupEntryResources(entry);
            this.#notifySubscribers();
        }
    }

    #unmountEntry(entry) {
        entry.mountGen++;
        const wasMounted = entry.mounted;
        entry.mounted = false;
        this.#cleanupEntryResources(entry);
        if (wasMounted) {
            this.#notifySubscribers();
        }
    }

    #cleanupEntryResources(entry) {
        if (entry.abortController) {
            try {
                entry.abortController.abort();
            } catch {
                // ignore
            }
            entry.abortController = null;
        }

        while (entry.cleanupCallbacks.length > 0) {
            const fn = entry.cleanupCallbacks.pop();
            try {
                fn();
            } catch (err) {
                console.error(`[Plugin "${entry.id}"] Cleanup hook error:`, err);
            }
        }

        this.slotManager.unregisterPlugin(entry.id);
        this.serviceBus.unregisterAllByPlugin(entry.id);

        for (const listeners of this.messageListeners.values()) {
            for (const item of Array.from(listeners)) {
                if (item.pluginId === entry.id) {
                    listeners.delete(item);
                }
            }
        }

        while (entry.ownedNodes.length > 0) {
            const node = entry.ownedNodes.pop();
            try {
                node?.remove?.();
            } catch {
                // ignore
            }
        }
    }

    async #checkExternalUpdates(timeoutMs = 2000) {
        const externals = Array.from(this.entries.values()).filter((e) => !e.builtin && !e.isDev);
        if (externals.length === 0) return;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const registryUrl = localStorage.getItem(STORAGE_REGISTRY_URL_KEY) || DEFAULT_REGISTRY_URL;
            const url = new URL(registryUrl, window.location.href);
            url.searchParams.set('_t', String(Date.now()));

            const res = await fetch(url.toString(), { cache: 'no-cache', signal: controller.signal });
            if (!res.ok) return;

            const data = await res.json();
            if (!Array.isArray(data?.plugins)) return;

            const remoteMap = new Map(data.plugins.map((p) => [p.id, p]));
            let updated = false;

            for (const entry of externals) {
                const remote = remoteMap.get(entry.id);
                if (!remote?.entryUrl || !remote?.version) continue;

                const localVer = entry.manifest?.version || '0.0.0';
                if (compareVersion(remote.version, localVer) > 0) {
                    const nextUrl = new URL(remote.entryUrl, window.location.href);
                    nextUrl.searchParams.set('_v', String(remote.version));

                    const staticManifest = {
                        ...remote,
                        permissions: Array.isArray(remote.permissions) ? [...remote.permissions] : [],
                    };
                    entry.url = nextUrl.toString();
                    entry.staticManifest = staticManifest;
                    entry.manifest = staticManifest;
                    entry.cachedDefinition = null;
                    toolbarManager.registerManifest(staticManifest);
                    updated = true;
                }
            }

            if (updated) {
                this.#persistExternalPlugins();
            }
        } catch {
            // 离线或超时时静默回退到本地缓存版本
        } finally {
            clearTimeout(timer);
        }
    }

    // =========================================================================
    // 4. 内部持久化与订阅广播
    // =========================================================================

    #persistExternalPlugins() {
        try {
            const externals = [];
            for (const entry of this.entries.values()) {
                if (!entry.builtin) {
                    externals.push({
                        id: entry.id,
                        url: entry.url,
                        manifest: entry.manifest,
                        isDev: Boolean(entry.isDev),
                    });
                }
            }
            localStorage.setItem(STORAGE_EXTERNAL_KEY, JSON.stringify(externals));
        } catch (err) {
            console.warn('[PluginManager] Failed to persist external plugins:', err);
        }
    }

    #persistDisabledIds() {
        try {
            localStorage.setItem(STORAGE_DISABLED_KEY, JSON.stringify(Array.from(this.disabledIds)));
        } catch (err) {
            console.warn('[PluginManager] Failed to persist disabled plugin IDs:', err);
        }
    }

    #notifySubscribers() {
        if (this.subscribers.size === 0) return;
        const snapshot = this.listPlugins();
        for (const cb of Array.from(this.subscribers)) {
            try {
                cb(snapshot);
            } catch (err) {
                console.error('[PluginManager] Subscriber callback error:', err);
            }
        }
    }

    // =========================================================================
    // 5. 插件独立隔离存储（Per-Plugin Storage Bucket）与配置面板支持
    // =========================================================================

    #readPluginBucket(pluginId) {
        if (this.storageCache.has(pluginId)) {
            return this.storageCache.get(pluginId);
        }

        let bucket = {};
        const bucketKey = STORAGE_DATA_PREFIX + pluginId;

        try {
            const raw = localStorage.getItem(bucketKey);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    bucket = parsed;
                }
            }

            // 自动迁移旧版分散存储的 scrmux:plugin:<pluginId>:<key> 数据
            const legacyPrefix = `${LEGACY_STORAGE_PREFIX}${pluginId}:`;
            const legacyKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith(legacyPrefix)) {
                    legacyKeys.push(k);
                }
            }
            if (legacyKeys.length > 0) {
                for (const fullKey of legacyKeys) {
                    const shortKey = fullKey.slice(legacyPrefix.length);
                    if (!(shortKey in bucket)) {
                        try {
                            bucket[shortKey] = JSON.parse(localStorage.getItem(fullKey));
                        } catch {
                            bucket[shortKey] = localStorage.getItem(fullKey);
                        }
                    }
                    localStorage.removeItem(fullKey);
                }
                localStorage.setItem(bucketKey, JSON.stringify(bucket));
            }
        } catch (err) {
            console.warn(`[PluginManager] Failed to read storage for "${pluginId}":`, err);
        }

        this.storageCache.set(pluginId, bucket);
        return bucket;
    }

    #writePluginBucket(pluginId, bucket) {
        this.storageCache.set(pluginId, bucket);
        try {
            localStorage.setItem(STORAGE_DATA_PREFIX + pluginId, JSON.stringify(bucket));
        } catch (err) {
            console.error(`[PluginManager] Failed to persist storage for "${pluginId}":`, err);
        }
    }

    #notifyStorageListeners(pluginId, changeEvent) {
        const listeners = this.storageListeners.get(pluginId);
        if (!listeners || listeners.size === 0) return;
        for (const cb of Array.from(listeners)) {
            try {
                cb(changeEvent);
            } catch (err) {
                console.error(`[Plugin "${pluginId}"] Storage listener error:`, err);
            }
        }
    }

    getPluginStorageData(pluginId) {
        return { ...this.#readPluginBucket(pluginId) };
    }

    getPluginStorageValue(pluginId, key, defaultValue = null) {
        const bucket = this.#readPluginBucket(pluginId);
        if (Object.prototype.hasOwnProperty.call(bucket, key) && bucket[key] !== undefined) {
            return bucket[key];
        }
        // 未传入显式默认值时，尝试回退到 manifest.settings 中声明的 default
        if (defaultValue === undefined) {
            const schema = this.entries.get(pluginId)?.manifest?.settings;
            const field = Array.isArray(schema) ? schema.find((item) => item.key === key) : null;
            if (field && field.default !== undefined) {
                return field.default;
            }
            return null;
        }
        return defaultValue;
    }

    setPluginStorageValue(pluginId, key, value) {
        const bucket = this.#readPluginBucket(pluginId);
        const oldValue = bucket[key];
        const nextBucket = { ...bucket, [key]: value };
        this.#writePluginBucket(pluginId, nextBucket);
        this.#notifyStorageListeners(pluginId, {
            key,
            newValue: value,
            oldValue,
            data: { ...nextBucket },
        });
    }

    setPluginStorageData(pluginId, entriesObj) {
        if (!entriesObj || typeof entriesObj !== 'object') return;
        const prevBucket = this.#readPluginBucket(pluginId);
        const nextBucket = { ...prevBucket, ...entriesObj };
        this.#writePluginBucket(pluginId, nextBucket);

        for (const [key, newValue] of Object.entries(entriesObj)) {
            if (prevBucket[key] !== newValue) {
                this.#notifyStorageListeners(pluginId, {
                    key,
                    newValue,
                    oldValue: prevBucket[key],
                    data: { ...nextBucket },
                });
            }
        }
    }

    removePluginStorageValue(pluginId, key) {
        const bucket = this.#readPluginBucket(pluginId);
        if (!Object.prototype.hasOwnProperty.call(bucket, key)) return;
        const oldValue = bucket[key];
        const nextBucket = { ...bucket };
        delete nextBucket[key];
        this.#writePluginBucket(pluginId, nextBucket);
        this.#notifyStorageListeners(pluginId, {
            key,
            newValue: undefined,
            oldValue,
            data: { ...nextBucket },
        });
    }

    clearPluginStorage(pluginId, { purgeCache = false } = {}) {
        try {
            localStorage.removeItem(STORAGE_DATA_PREFIX + pluginId);
        } catch {
            // ignore
        }
        if (purgeCache) {
            this.storageCache.delete(pluginId);
        } else {
            this.storageCache.set(pluginId, {});
        }
        this.#notifyStorageListeners(pluginId, {
            key: null,
            newValue: undefined,
            oldValue: undefined,
            data: {},
        });
    }

    resetPluginSettings(pluginId) {
        const schema = this.entries.get(pluginId)?.manifest?.settings;
        const defaults = {};
        if (Array.isArray(schema)) {
            for (const field of schema) {
                if (field?.key && field.default !== undefined) {
                    defaults[field.key] = field.default;
                }
            }
        }
        this.#writePluginBucket(pluginId, defaults);
        this.#notifyStorageListeners(pluginId, {
            key: null,
            newValue: undefined,
            oldValue: undefined,
            data: { ...defaults },
        });
        return defaults;
    }

    onPluginStorageChange(pluginId, listener) {
        if (typeof listener !== 'function') return () => { };
        if (!this.storageListeners.has(pluginId)) {
            this.storageListeners.set(pluginId, new Set());
        }
        const set = this.storageListeners.get(pluginId);
        set.add(listener);
        return () => {
            set.delete(listener);
            if (set.size === 0) {
                this.storageListeners.delete(pluginId);
            }
        };
    }

    hasConfigurator(pluginId) {
        return this.configurators.has(pluginId);
    }

    openCustomConfigurator(pluginId) {
        const handler = this.configurators.get(pluginId);
        if (typeof handler === 'function') {
            handler();
            return true;
        }
        return false;
    }
}

export const pluginManager = new PluginManager();