// /static/sdk/plugin-manager.js
import {
    __createPluginContext,
    InputSlotManager,
    ServiceBus,
    PACKET_TYPE,
} from './index.js';

import { Capability } from './utils.js';

const STORAGE_EXTERNAL_KEY = 'scrmux:plugins:external';
const STORAGE_DISABLED_KEY = 'scrmux:plugins:disabled';

export class PluginManager {
    constructor() {
        /** @type {Map<string, any>} */
        this.entries = new Map();
        /** @type {Set<string>} */
        this.disabledIds = new Set();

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
        /** @type {Set<Function>} */
        this.sessionStateListeners = new Set();
        this.booted = false;
    }

    // =========================================================================
    // 1. 注册、持久化与外部插件安装/卸载
    // =========================================================================

    registerBuiltin(manifest, url) {
        if (!manifest?.id) throw new Error('Builtin plugin manifest must specify an "id".');
        const enabled = !this.disabledIds.has(manifest.id);
        const entry = {
            id: manifest.id,
            manifest: { ...manifest },
            url,
            builtin: true,
            enabled,
            mounted: false,
            mountGen: 0,
            abortController: null,
            cleanupCallbacks: [],
            ownedNodes: [],
            error: null,
        };
        this.entries.set(manifest.id, entry);
        this.#notifySubscribers();

        if (this.booted && entry.enabled && entry.manifest.scope === 'global') {
            this.#mountEntry(entry);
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
                            manifest,
                            url: item.url,
                            builtin: false,
                            enabled: !this.disabledIds.has(item.id),
                            mounted: false,
                            mountGen: 0,
                            abortController: null,
                            cleanupCallbacks: [],
                            ownedNodes: [],
                            error: null,
                        });
                    }
                }
            }
        } catch (err) {
            console.warn('[PluginManager] Failed to restore external plugins:', err);
        }

        this.booted = true;
        this.#notifySubscribers();
        this.mountGlobalPlugins();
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

        const mergedManifest = {
            ...(manifestOverride || {}),
            ...exported,
            id: manifestOverride?.id || exported.id,
        };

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

        const entry = {
            id: mergedManifest.id,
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

    async uninstallExternal(id) {
        const entry = this.entries.get(id);
        if (!entry || entry.builtin) return false;

        this.#unmountEntry(entry);
        this.entries.delete(id);
        this.disabledIds.delete(id);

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

    async #enforceExclusiveSlot(activeEntry) {
        const targetSlot = activeEntry?.manifest?.exclusiveSlot;
        if (!targetSlot) return;

        for (const [otherId, otherEntry] of this.entries) {
            if (
                otherId !== activeEntry.id &&
                !otherEntry.builtin &&
                otherEntry.enabled &&
                otherEntry.manifest?.exclusiveSlot === targetSlot
            ) {
                await this.setEnabled(otherId, false);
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
    }

    getSessionState() {
        return { ...this.sessionState };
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
                entry.manifest = {
                    ...entry.manifest,
                    ...definition,
                    id: entry.id,
                };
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
                getSessionState: () => this.getSessionState(),
                onSessionStateChange: (cb, opts) => this.onSessionStateChange(cb, opts),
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
            entry.error = err?.message || String(err);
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
}

export const pluginManager = new PluginManager();