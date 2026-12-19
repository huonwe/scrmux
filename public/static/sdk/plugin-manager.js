// /static/sdk/plugin-manager.js
import { PluginHost } from './runtime/plugin-host.js';
import { InputSlotManager } from './runtime/input-slot.js';
import { ServiceBus } from './runtime/service-bus.js';
import { PluginStorageStore } from './runtime/storage-store.js';
import {
    ExternalPluginRegistry,
    STORAGE_EXTERNAL_KEY,
    STORAGE_DISABLED_KEY,
    STORAGE_REGISTRY_URL_KEY,
    DEFAULT_REGISTRY_URL,
    compareVersion,
    checkSdkCompatibility,
} from './runtime/external-registry.js';
import { SessionBridge } from './runtime/session-bridge.js';
import { createPluginContext } from './runtime/context/index.js';

export {
    PluginHost,
    InputSlotManager,
    ServiceBus,
    PluginStorageStore,
    ExternalPluginRegistry,
    SessionBridge,
    createPluginContext,
    STORAGE_EXTERNAL_KEY,
    STORAGE_DISABLED_KEY,
    STORAGE_REGISTRY_URL_KEY,
    DEFAULT_REGISTRY_URL,
    compareVersion,
    checkSdkCompatibility,
};

/**
 * 兼容旧入口的 PluginManager 门面类（继承自 PluginHost，保留历史属性访问）
 */
export class PluginManager extends PluginHost {
    get currentCaps() {
        return this.sessionBridge.currentCaps;
    }

    get currentPermission() {
        return this.sessionBridge.currentPermission;
    }

    get sessionState() {
        return this.sessionBridge.sessionState;
    }

    get remoteStats() {
        return this.sessionBridge.remoteStats;
    }
}

export const pluginManager = new PluginManager();