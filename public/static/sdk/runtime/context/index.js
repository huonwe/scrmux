// /static/sdk/runtime/context/index.js
import {
    GetSessionConfigValue,
    GetCurrentDeviceUUID,
    StreamWorker,
} from '../../../connection.js';
import { i18n } from '../../../i18n.js';
import { PERMISSIONS, createPermissionGuard } from '../../permissions.js';
import { createNetApi } from './net-api.js';
import { createScreenApi } from './screen-api.js';
import { createUiApi } from './ui-api.js';

/** 默认会话与国际化适配器（可按同签名整体替换） */
export const defaultSessionAdapter = Object.freeze({
    getConfigValue: GetSessionConfigValue,
    getCurrentDeviceUUID: GetCurrentDeviceUUID,
    getStreamWorker: StreamWorker,
});

export const defaultI18nAdapter = Object.freeze({
    t: (key, params) => (i18n?.t ? i18n.t(key, params) : key),
});

/**
 * 创建受控插件运行时上下文（ctx）
 * @param {Record<string, any>} manifest
 * @param {{
 *   signal: AbortSignal,
 *   onCleanup: (fn: () => void) => void,
 *   trackElement: (el: Element) => void,
 *   registerPacketHandler: (opcode: number, cb: (dataView: DataView, rawBuffer: ArrayBuffer) => void) => () => void,
 *   inputSlotManager: import('../input-slot.js').InputSlotManager,
 *   serviceBus: import('../service-bus.js').ServiceBus,
 *   storageBackend: import('../storage-store.js').PluginStorageHandle,
 *   getSessionState: () => import('../session-bridge.js').SessionStateSnapshot,
 *   getRemoteStats: () => import('../session-bridge.js').RemoteStatsSnapshot,
 *   onResolutionChange: (cb: Function, opts?: { immediate?: boolean }) => () => void,
 *   onSessionStateChange: (cb: Function, opts?: { immediate?: boolean }) => () => void,
 *   registerConfigurator?: (cb: Function) => () => void,
 *   createGuard?: typeof createPermissionGuard,
 *   adapters?: {
 *     net?: any,
 *     screen?: any,
 *     ui?: any,
 *     session?: typeof defaultSessionAdapter,
 *     i18n?: typeof defaultI18nAdapter,
 *   },
 * }} runtime
 */
export function createPluginContext(manifest, runtime) {
    const {
        signal,
        onCleanup,
        trackElement,
        registerPacketHandler,
        inputSlotManager,
        serviceBus,
        storageBackend,
        getSessionState,
        getRemoteStats,
        onSessionStateChange,
        onResolutionChange,
        registerConfigurator,
        createGuard = createPermissionGuard,
        adapters = {},
    } = runtime;

    const pluginId = manifest.id;
    const guard = createGuard(pluginId, manifest.permissions);
    const sessionAdapter = adapters.session ?? defaultSessionAdapter;
    const i18nAdapter = adapters.i18n ?? defaultI18nAdapter;

    // --- 跨插件服务与事件总线 ---
    const services = Object.freeze({
        register(serviceName, handler) {
            const unregister = serviceBus.register(pluginId, serviceName, handler);
            onCleanup(unregister);
            return unregister;
        },
        has(serviceName) {
            return serviceBus.has(serviceName);
        },
        invoke(serviceName, ...args) {
            return serviceBus.invoke(serviceName, ...args);
        },
        invokeStrict(serviceName, ...args) {
            return serviceBus.invokeStrict(serviceName, ...args);
        },
        emit(eventName, payload) {
            serviceBus.emit(eventName, payload);
        },
        on(eventName, listener) {
            return serviceBus.on(eventName, listener, signal);
        },
    });

    // --- 屏幕、网络、UI 三大核心能力模块 ---
    const screen = createScreenApi(
        {
            guard,
            signal,
            invokeService: (name, ...args) => services.invoke(name, ...args),
            onResolutionChange,
        },
        adapters.screen
    );

    const net = createNetApi(
        {
            guard,
            signal,
            registerPacketHandler,
        },
        adapters.net
    );

    const ui = createUiApi(
        {
            pluginId,
            guard,
            signal,
            trackElement,
            registerConfigurator,
        },
        adapters.ui
    );

    // --- 互斥输入模式槽位 ---
    const input = Object.freeze({
        registerMode(modeId, callbacks, slotName = 'pointer') {
            const handle = inputSlotManager.registerMode(pluginId, slotName, modeId, callbacks);
            onCleanup(() => handle.dispose());
            return handle;
        },
        getActiveMode(slotName = 'pointer') {
            return inputSlotManager.getActiveMode(slotName);
        },
        onSlotChange(slotName, listener) {
            return inputSlotManager.onSlotChange(slotName, listener, signal);
        },
    });

    // --- 插件独立隔离存储（storage 权限默认授予） ---
    const storage = Object.freeze({
        get(key, defaultValue = undefined) {
            guard.require(PERMISSIONS.STORAGE, 'storage.get()');
            return storageBackend.get(key, defaultValue);
        },
        set(key, value) {
            guard.require(PERMISSIONS.STORAGE, 'storage.set()');
            storageBackend.set(key, value);
        },
        remove(key) {
            guard.require(PERMISSIONS.STORAGE, 'storage.remove()');
            storageBackend.remove(key);
        },
        getAll() {
            guard.require(PERMISSIONS.STORAGE, 'storage.getAll()');
            return storageBackend.getAll();
        },
        clear() {
            guard.require(PERMISSIONS.STORAGE, 'storage.clear()');
            storageBackend.clear();
        },
        onChange(callback) {
            guard.require(PERMISSIONS.STORAGE, 'storage.onChange()');
            if (signal?.aborted) return () => { };
            const off = storageBackend.onChange(callback);
            signal?.addEventListener('abort', off, { once: true });
            return off;
        },
    });

    // --- 国际化 ---
    const localization = Object.freeze({
        t(key, paramsOrFallback, fallback) {
            const params =
                paramsOrFallback && typeof paramsOrFallback === 'object'
                    ? paramsOrFallback
                    : undefined;
            const defaultText =
                typeof paramsOrFallback === 'string' ? paramsOrFallback : fallback;

            const translated = i18nAdapter.t(key, params);
            return translated === key && defaultText !== undefined ? defaultText : translated;
        },
    });

    // --- 会话只读信息与状态订阅 ---
    const session = Object.freeze({
        getConfigValue(key) {
            return sessionAdapter.getConfigValue(key);
        },
        getCurrentDeviceUUID() {
            return sessionAdapter.getCurrentDeviceUUID();
        },
        getStreamWorker() {
            guard.require(PERMISSIONS.SCREEN, 'session.getStreamWorker()');
            return sessionAdapter.getStreamWorker();
        },
        getState() {
            return getSessionState
                ? getSessionState()
                : { state: 'idle', detail: null, updatedAt: 0 };
        },
        getRemoteStats() {
            return getRemoteStats ? getRemoteStats() : { remoteRTT: null };
        },
        onStateChange(callback, options = { immediate: true }) {
            if (!onSessionStateChange || signal?.aborted) return () => { };
            const off = onSessionStateChange(callback, options);
            signal?.addEventListener('abort', off, { once: true });
            return off;
        },
    });

    return Object.freeze({
        pluginId,
        signal,
        onCleanup,
        screen,
        net,
        ui,
        input,
        services,
        storage,
        i18n: localization,
        session,
    });
}