// /static/sdk/runtime/service-bus.js

/**
 * 跨插件服务注册与事件总线（解耦 keyboard / trackpad / websr / clipboard 等）
 */
export class ServiceBus {
    constructor() {
        /** @type {Map<string, { pluginId: string, handler: Function }>} */
        this.services = new Map();
        /** @type {Map<string, Set<Function>>} */
        this.events = new Map();
    }

    /**
     * @param {string} pluginId
     * @param {string} serviceName
     * @param {Function} handler
     * @returns {() => void}
     */
    register(pluginId, serviceName, handler) {
        if (typeof handler !== 'function') {
            throw new TypeError(`[scrmux/sdk] Service "${serviceName}" handler must be a function.`);
        }
        const existing = this.services.get(serviceName);
        if (existing && existing.pluginId !== pluginId) {
            throw new Error(
                `[scrmux/sdk] Service "${serviceName}" is already provided by "${existing.pluginId}".`
            );
        }
        this.services.set(serviceName, { pluginId, handler });
        return () => this.unregister(pluginId, serviceName);
    }

    /**
     * @param {string} pluginId
     * @param {string} serviceName
     */
    unregister(pluginId, serviceName) {
        const existing = this.services.get(serviceName);
        if (existing && existing.pluginId === pluginId) {
            this.services.delete(serviceName);
        }
    }

    /**
     * @param {string} pluginId
     */
    unregisterAllByPlugin(pluginId) {
        for (const [name, entry] of Array.from(this.services.entries())) {
            if (entry.pluginId === pluginId) {
                this.services.delete(name);
            }
        }
    }

    clear() {
        this.services.clear();
        this.events.clear();
    }

    /**
     * @param {string} serviceName
     * @returns {boolean}
     */
    has(serviceName) {
        return this.services.has(serviceName);
    }

    /**
     * 宽松调用：提供方未安装或未启用时返回 undefined
     * @param {string} serviceName
     * @param {...any} args
     * @returns {any}
     */
    invoke(serviceName, ...args) {
        const entry = this.services.get(serviceName);
        if (!entry) return undefined;
        return entry.handler(...args);
    }

    /**
     * 严格调用：服务不存在时抛出异常
     * @param {string} serviceName
     * @param {...any} args
     * @returns {any}
     */
    invokeStrict(serviceName, ...args) {
        const entry = this.services.get(serviceName);
        if (!entry) {
            throw new Error(`[scrmux/sdk] Required service "${serviceName}" is unavailable.`);
        }
        return entry.handler(...args);
    }

    /**
     * @param {string} eventName
     * @param {any} payload
     */
    emit(eventName, payload) {
        const listeners = this.events.get(eventName);
        if (!listeners || listeners.size === 0) return;
        for (const fn of Array.from(listeners)) {
            try {
                fn(payload);
            } catch (err) {
                console.error(`[scrmux/sdk] Event listener error on "${eventName}":`, err);
            }
        }
    }

    /**
     * @param {string} eventName
     * @param {(payload: any) => void} listener
     * @param {AbortSignal} [signal]
     * @returns {() => void}
     */
    on(eventName, listener, signal) {
        if (typeof listener !== 'function' || signal?.aborted) {
            return () => { };
        }
        if (!this.events.has(eventName)) {
            this.events.set(eventName, new Set());
        }
        const set = this.events.get(eventName);
        set.add(listener);

        const off = () => {
            set.delete(listener);
            if (set.size === 0) {
                this.events.delete(eventName);
            }
        };

        if (signal) {
            signal.addEventListener('abort', off, { once: true });
        }
        return off;
    }
}