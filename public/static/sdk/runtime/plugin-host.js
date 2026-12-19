// /static/sdk/runtime/plugin-host.js
import { PACKET_TYPE } from '../index.js';
import { toolbarManager as defaultToolbarManager } from '../toolbar-manager.js';
import { mergePluginManifest } from './mergePluginManifest.js';
import { InputSlotManager } from './input-slot.js';
import { ServiceBus } from './service-bus.js';
import { PluginStorageStore } from './storage-store.js';
import { ExternalPluginRegistry, checkSdkCompatibility } from './external-registry.js';
import { SessionBridge } from './session-bridge.js';
import { createPluginContext } from './context/index.js';

const defaultLoadModule = (url) => import(/* @vite-ignore */ url);

/**
 * 插件运行时核心编排器：
 * 负责插件注册表、生命周期状态机（mount/unmount）、exclusiveSlot 仲裁与自定义包分发。
 */
export class PluginHost {
    /**
     * @param {{
     *   slotManager?: InputSlotManager,
     *   serviceBus?: ServiceBus,
     *   storageStore?: PluginStorageStore,
     *   externalRegistry?: ExternalPluginRegistry,
     *   sessionBridge?: SessionBridge,
     *   toolbarManager?: typeof defaultToolbarManager,
     *   loadModule?: (url: string) => Promise<any>,
     *   contextFactory?: typeof createPluginContext,
     *   contextAdapters?: Record<string, any>,
     * }} [deps]
     */
    constructor(deps = {}) {
        /** @type {Map<string, any>} */
        this.entries = new Map();
        /** @type {Set<string>} */
        this.disabledIds = new Set();
        /** @type {Map<string, Function>} */
        this.configurators = new Map();
        /** @type {Map<number, Set<{ pluginId: string, handler: Function }>>} */
        this.messageListeners = new Map();
        /** @type {Set<Function>} */
        this.subscribers = new Set();

        this.slotManager = deps.slotManager ?? new InputSlotManager();
        this.serviceBus = deps.serviceBus ?? new ServiceBus();
        this.externalRegistry = deps.externalRegistry ?? new ExternalPluginRegistry();
        this.sessionBridge = deps.sessionBridge ?? new SessionBridge();
        this.toolbarManager = deps.toolbarManager ?? defaultToolbarManager;
        this.loadModule = deps.loadModule ?? defaultLoadModule;
        this.contextFactory = deps.contextFactory ?? createPluginContext;
        this.contextAdapters = deps.contextAdapters ?? {};

        this.storageStore = deps.storageStore ?? new PluginStorageStore({
            getSettingsSchema: (pluginId) => this.entries.get(pluginId)?.manifest?.settings,
        });

        this.booted = false;
        this.readyPromise = null;
    }

    // =========================================================================
    // 1. 注册、启动恢复与外部插件安装/更新/卸载
    // =========================================================================

    #createEntry({ id, staticManifest, manifest, url, builtin, isDev = false, cachedDefinition = null }) {
        return {
            id,
            staticManifest,
            manifest,
            url,
            builtin: Boolean(builtin),
            isDev: Boolean(isDev),
            enabled: Boolean(manifest?.locked) || !this.disabledIds.has(id),
            mounted: false,
            mountGen: 0,
            abortController: null,
            cleanupCallbacks: [],
            ownedNodes: [],
            error: null,
            cachedDefinition,
        };
    }

    async #importDefinition(url, errorPrefix = 'Target module') {
        const mod = await this.loadModule(url);
        const exported = mod?.default || mod?.plugin;
        if (!exported || typeof exported.setup !== 'function') {
            throw new Error(`${errorPrefix} does not export a valid definePlugin() object.`);
        }
        return exported;
    }

    async registerBuiltin(url) {
        const exported = await this.#importDefinition(url, `Builtin plugin "${url}"`);
        if (!exported.id) {
            throw new Error('Builtin plugin manifest must specify an "id".');
        }

        const staticManifest = {
            ...exported,
            permissions: Array.isArray(exported.permissions) ? [...exported.permissions] : [],
        };

        const entry = this.#createEntry({
            id: staticManifest.id,
            staticManifest,
            manifest: { ...staticManifest },
            url,
            builtin: true,
            cachedDefinition: exported,
        });

        this.entries.set(entry.id, entry);
        this.toolbarManager.registerManifest(entry.manifest, {
            isSystem: Boolean(entry.manifest.isSystem),
        });
        this.#notifySubscribers();

        if (this.booted && entry.enabled && this.sessionBridge.isEligible(entry.manifest)) {
            await this.#mountEntry(entry);
        }
    }

    restoreInstalledPlugins() {
        this.disabledIds = this.externalRegistry.loadDisabledIds();
        for (const [id, entry] of this.entries) {
            entry.enabled = Boolean(entry.manifest?.locked) || !this.disabledIds.has(id);
        }

        const records = this.externalRegistry.loadExternalRecords();
        for (const item of records) {
            const staticManifest = {
                ...item.manifest,
                permissions: Array.isArray(item.manifest.permissions)
                    ? [...item.manifest.permissions]
                    : [],
            };
            const entry = this.#createEntry({
                id: item.id,
                staticManifest,
                manifest: item.manifest,
                url: item.url,
                builtin: false,
                isDev: item.isDev,
            });
            this.entries.set(entry.id, entry);
            this.toolbarManager.registerManifest(entry.manifest);
        }

        this.readyPromise = (async () => {
            await this.#applyRemoteUpdates(2000);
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

        const exported = await this.#importDefinition(entryUrl);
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
            this.#unmountEntry(existing, { silent: true });
        }

        this.disabledIds.delete(mergedManifest.id);
        this.externalRegistry.saveDisabledIds(this.disabledIds);
        this.toolbarManager.registerManifest(mergedManifest);

        const entry = this.#createEntry({
            id: mergedManifest.id,
            staticManifest,
            manifest: mergedManifest,
            url: entryUrl,
            builtin: false,
            isDev: Boolean(manifestOverride?.isDev),
            cachedDefinition: exported,
        });
        entry.enabled = true;

        this.entries.set(entry.id, entry);
        this.externalRegistry.saveExternalRecords(this.entries.values());
        await this.#enforceExclusiveSlot(entry);
        this.#notifySubscribers();

        if (this.sessionBridge.isEligible(entry.manifest)) {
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
        const versionedUrl = this.externalRegistry.buildVersionedUrl(entryUrl, manifestOverride?.version);

        const exported = await this.#importDefinition(versionedUrl);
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

        this.#unmountEntry(existing, { silent: true });
        this.toolbarManager.registerManifest(mergedManifest);

        const entry = {
            ...existing,
            staticManifest,
            manifest: mergedManifest,
            url: versionedUrl,
            isDev,
            enabled: wasEnabled,
            mounted: false,
            error: null,
            cachedDefinition: exported,
        };

        this.entries.set(id, entry);
        this.externalRegistry.saveExternalRecords(this.entries.values());
        this.#notifySubscribers();

        if (wasEnabled) {
            await this.#enforceExclusiveSlot(entry);
            if (this.sessionBridge.isEligible(entry.manifest)) {
                await this.#mountEntry(entry);
            }
        }

        return entry;
    }

    async uninstallExternal(id) {
        const entry = this.entries.get(id);
        if (!entry || entry.builtin) return false;

        this.storageStore.clear(id, { purgeCache: true });
        this.#unmountEntry(entry, { silent: true });
        this.entries.delete(id);
        this.disabledIds.delete(id);
        this.toolbarManager.unregisterPlugin(id);

        this.externalRegistry.saveExternalRecords(this.entries.values());
        this.externalRegistry.saveDisabledIds(this.disabledIds);
        this.#notifySubscribers();
        return true;
    }

    async setEnabled(id, enabled) {
        const entry = this.entries.get(id);
        if (!entry) return false;

        const nextEnabled = Boolean(enabled);
        if (entry.enabled === nextEnabled) return true;
        if (!nextEnabled && entry.manifest?.locked) return false;

        entry.enabled = nextEnabled;
        entry.error = null;

        if (nextEnabled) {
            this.disabledIds.delete(id);
        } else {
            this.disabledIds.add(id);
        }
        this.externalRegistry.saveDisabledIds(this.disabledIds);

        if (nextEnabled) {
            await this.#enforceExclusiveSlot(entry);
            if (this.sessionBridge.isEligible(entry.manifest)) {
                await this.#mountEntry(entry);
            }
        } else {
            this.#unmountEntry(entry, { silent: true });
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

    // =========================================================================
    // 2. 会话状态流转、能力同步与消息分发
    // =========================================================================

    setVideoResolution(width, height) {
        return this.sessionBridge.setVideoResolution(width, height);
    }

    getVideoResolution() {
        return this.sessionBridge.getVideoResolution();
    }

    onResolutionChange(listener, options = { immediate: false }) {
        return this.sessionBridge.onResolutionChange(listener, options);
    }

    setSessionState(state, detail = null) {
        this.sessionBridge.setState(state, detail);

        if (state === 'streaming' || state === 'connected') {
            if (this.sessionBridge.hasActiveCapabilities()) {
                const { caps, permission } = this.sessionBridge.getContext();
                this.syncWithCapabilities(caps, permission);
            }
        } else if (state === 'idle' || state === 'no-signal') {
            let changed = false;
            for (const entry of this.entries.values()) {
                if (entry.manifest?.scope !== 'global') {
                    // 无论当前是否已完成挂载，都递增 mountGen 并清理，消除异步挂载竞态
                    if (this.#unmountEntry(entry, { silent: true })) {
                        changed = true;
                    }
                }
            }
            if (changed) {
                this.#notifySubscribers();
            }
        }
    }

    getSessionState() {
        return this.sessionBridge.getState();
    }

    setRemoteStatsRemoteRTT(rtt) {
        this.sessionBridge.setRemoteRTT(rtt);
    }

    getRemoteStats() {
        return this.sessionBridge.getRemoteStats();
    }

    onSessionStateChange(listener, options = { immediate: false }) {
        return this.sessionBridge.onStateChange(listener, options);
    }

    async syncWithCapabilities(caps, permission) {
        if (this.readyPromise) {
            await this.readyPromise;
        }
        this.sessionBridge.setCapabilities(caps, permission);

        const tasks = [];
        for (const entry of this.entries.values()) {
            const shouldMount = entry.enabled && this.sessionBridge.isEligible(entry.manifest);
            if (shouldMount && !entry.mounted) {
                tasks.push(this.#mountEntry(entry));
            } else if (!shouldMount) {
                this.#unmountEntry(entry, { silent: true });
            }
        }

        await Promise.allSettled(tasks);
        this.#notifySubscribers();
    }

    teardownSession() {
        for (const entry of this.entries.values()) {
            if (entry.manifest?.scope !== 'global') {
                this.#unmountEntry(entry, { silent: true });
            }
        }
        this.sessionBridge.clearCapabilities();
        this.sessionBridge.clearVideoResolution();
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
        return this.sessionBridge.getContext();
    }

    subscribe(listener) {
        if (typeof listener !== 'function') return () => { };
        this.subscribers.add(listener);
        return () => this.subscribers.delete(listener);
    }

    // =========================================================================
    // 3. 存储与配置器代理接口（对外保持签名稳定）
    // =========================================================================

    getPluginStorageData(pluginId) {
        return this.storageStore.getData(pluginId);
    }

    getPluginStorageValue(pluginId, key, defaultValue = undefined) {
        return this.storageStore.getValue(pluginId, key, defaultValue);
    }

    setPluginStorageValue(pluginId, key, value) {
        this.storageStore.setValue(pluginId, key, value);
    }

    setPluginStorageData(pluginId, entriesObj) {
        this.storageStore.setData(pluginId, entriesObj);
    }

    removePluginStorageValue(pluginId, key) {
        this.storageStore.removeValue(pluginId, key);
    }

    clearPluginStorage(pluginId, options = { purgeCache: false }) {
        this.storageStore.clear(pluginId, options);
    }

    resetPluginSettings(pluginId) {
        return this.storageStore.resetToDefaults(pluginId);
    }

    onPluginStorageChange(pluginId, listener) {
        return this.storageStore.onChange(pluginId, listener);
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

    // =========================================================================
    // 4. 内部挂载 / 卸载与槽位互斥引擎
    // =========================================================================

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

    async #applyRemoteUpdates(timeoutMs) {
        const updates = await this.externalRegistry.checkUpdates(this.entries.values(), { timeoutMs });
        if (updates.length === 0) return;

        for (const item of updates) {
            const entry = this.entries.get(item.id);
            if (!entry) continue;
            entry.url = item.url;
            entry.staticManifest = item.staticManifest;
            entry.manifest = item.staticManifest;
            entry.cachedDefinition = null;
            this.toolbarManager.registerManifest(item.staticManifest);
        }
        this.externalRegistry.saveExternalRecords(this.entries.values());
    }

    async #mountEntry(entry) {
        if (entry.mounted) return;
        const gen = ++entry.mountGen;
        entry.error = null;

        try {
            let definition = entry.cachedDefinition;
            if (!definition) {
                definition = await this.#importDefinition(entry.url, `Module "${entry.url}"`);
                entry.cachedDefinition = definition;
                entry.manifest = mergePluginManifest(entry.staticManifest, definition, {
                    isBuiltin: entry.builtin,
                });
                this.toolbarManager.registerManifest(entry.manifest, {
                    isSystem: Boolean(entry.manifest.isSystem),
                });
            }

            if (entry.mountGen !== gen || !entry.enabled || !this.sessionBridge.isEligible(entry.manifest)) {
                return;
            }

            const abortController = new AbortController();
            entry.abortController = abortController;
            entry.cleanupCallbacks = [];
            entry.ownedNodes = [];

            const ctx = this.contextFactory(entry.manifest, {
                signal: abortController.signal,
                onCleanup: (fn) => {
                    if (typeof fn === 'function') {
                        entry.cleanupCallbacks.push(fn);
                    }
                },
                trackElement: (el) => {
                    if (el) {
                        entry.ownedNodes.push(el);
                    }
                },
                registerPacketHandler: (opcode, callback) => {
                    if (!this.messageListeners.has(opcode)) {
                        this.messageListeners.set(opcode, new Set());
                    }
                    const set = this.messageListeners.get(opcode);
                    const record = { pluginId: entry.id, handler: callback };
                    set.add(record);
                    const off = () => {
                        set.delete(record);
                        if (set.size === 0) {
                            this.messageListeners.delete(opcode);
                        }
                    };
                    entry.cleanupCallbacks.push(off);
                    return off;
                },
                inputSlotManager: this.slotManager,
                serviceBus: this.serviceBus,
                storageBackend: this.storageStore.createPluginHandle(entry.id),
                getSessionState: () => this.sessionBridge.getState(),
                getRemoteStats: () => this.sessionBridge.getRemoteStats(),
                onResolutionChange: (cb, opts) => this.sessionBridge.onResolutionChange(cb, opts),
                onSessionStateChange: (cb, opts) => this.sessionBridge.onStateChange(cb, opts),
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
                adapters: {
                    ...this.contextAdapters,
                    ui: this.contextAdapters.ui ?? undefined,
                },
            });

            await definition.setup(ctx);

            if (entry.mountGen !== gen || !entry.enabled || !this.sessionBridge.isEligible(entry.manifest)) {
                this.#cleanupEntryResources(entry);
                return;
            }

            entry.mounted = true;
            this.#notifySubscribers();
        } catch (err) {
            console.error(`[PluginHost] Failed to mount "${entry.id}":`, err);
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

    #unmountEntry(entry, { silent = false } = {}) {
        entry.mountGen++;
        const wasMounted = entry.mounted;
        entry.mounted = false;
        this.#cleanupEntryResources(entry);
        if (wasMounted && !silent) {
            this.#notifySubscribers();
        }
        return wasMounted;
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

        this.configurators.delete(entry.id);
        this.slotManager.unregisterPlugin(entry.id);
        this.serviceBus.unregisterAllByPlugin(entry.id);

        for (const [opcode, listeners] of Array.from(this.messageListeners.entries())) {
            for (const item of Array.from(listeners)) {
                if (item.pluginId === entry.id) {
                    listeners.delete(item);
                }
            }
            if (listeners.size === 0) {
                this.messageListeners.delete(opcode);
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

    #notifySubscribers() {
        if (this.subscribers.size === 0) return;
        const snapshot = this.listPlugins();
        for (const cb of Array.from(this.subscribers)) {
            try {
                cb(snapshot);
            } catch (err) {
                console.error('[PluginHost] Subscriber callback error:', err);
            }
        }
    }
}