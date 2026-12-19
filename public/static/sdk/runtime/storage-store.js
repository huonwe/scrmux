// /static/sdk/runtime/storage-store.js

const DEFAULT_DATA_PREFIX = 'scrmux:plugin-data:';
const DEFAULT_LEGACY_PREFIX = 'scrmux:plugin:';

/**
 * @typedef {Object} StorageChangeEvent
 * @property {string | null} key
 * @property {any} newValue
 * @property {any} oldValue
 * @property {Record<string, any>} data
 */

/**
 * @typedef {Object} PluginStorageHandle
 * @property {(key: string, defaultValue?: any) => any} get
 * @property {(key: string, value: any) => void} set
 * @property {(key: string) => void} remove
 * @property {() => Record<string, any>} getAll
 * @property {() => void} clear
 * @property {(listener: (event: StorageChangeEvent) => void) => () => void} onChange
 */

/**
 * 插件独立隔离存储桶（支持旧版分散 key 自动迁移与跨标签页同步）
 */
export class PluginStorageStore {
    /**
     * @param {{
     *   storage?: Storage | null,
     *   dataPrefix?: string,
     *   legacyPrefix?: string,
     *   getSettingsSchema?: (pluginId: string) => Array<{ key: string, default?: any }> | null | undefined,
     *   listenCrossTab?: boolean,
     * }} [options]
     */
    constructor(options = {}) {
        this.storage = options.storage !== undefined
            ? options.storage
            : (typeof localStorage !== 'undefined' ? localStorage : null);
        this.dataPrefix = options.dataPrefix ?? DEFAULT_DATA_PREFIX;
        this.legacyPrefix = options.legacyPrefix ?? DEFAULT_LEGACY_PREFIX;
        this.getSettingsSchema = typeof options.getSettingsSchema === 'function'
            ? options.getSettingsSchema
            : () => null;

        /** @type {Map<string, Record<string, any>>} */
        this.cache = new Map();
        /** @type {Map<string, Set<(event: StorageChangeEvent) => void>>} */
        this.listeners = new Map();

        this.#boundCrossTabHandler = null;
        if (options.listenCrossTab !== false && typeof window !== 'undefined') {
            this.#boundCrossTabHandler = (event) => this.#handleCrossTabStorage(event);
            window.addEventListener('storage', this.#boundCrossTabHandler);
        }
    }

    /** @type {((event: StorageEvent) => void) | null} */
    #boundCrossTabHandler;

    #handleCrossTabStorage(event) {
        if (!event.key || !event.key.startsWith(this.dataPrefix)) return;
        const pluginId = event.key.slice(this.dataPrefix.length);
        this.cache.delete(pluginId);
        const data = this.getData(pluginId);
        this.#notify(pluginId, {
            key: null,
            newValue: undefined,
            oldValue: undefined,
            data,
        });
    }

    #readBucket(pluginId) {
        if (this.cache.has(pluginId)) {
            return this.cache.get(pluginId);
        }

        let bucket = {};
        if (!this.storage) {
            this.cache.set(pluginId, bucket);
            return bucket;
        }

        const bucketKey = this.dataPrefix + pluginId;
        try {
            const raw = this.storage.getItem(bucketKey);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    bucket = parsed;
                }
            }

            // 自动迁移旧版分散存储的 scrmux:plugin:<pluginId>:<key>
            const legacyPrefix = `${this.legacyPrefix}${pluginId}:`;
            const legacyKeys = [];
            for (let i = 0; i < this.storage.length; i++) {
                const k = this.storage.key(i);
                if (k && k.startsWith(legacyPrefix)) {
                    legacyKeys.push(k);
                }
            }
            if (legacyKeys.length > 0) {
                for (const fullKey of legacyKeys) {
                    const shortKey = fullKey.slice(legacyPrefix.length);
                    if (!(shortKey in bucket)) {
                        const rawVal = this.storage.getItem(fullKey);
                        try {
                            bucket[shortKey] = JSON.parse(rawVal);
                        } catch {
                            bucket[shortKey] = rawVal;
                        }
                    }
                    this.storage.removeItem(fullKey);
                }
                this.storage.setItem(bucketKey, JSON.stringify(bucket));
            }
        } catch (err) {
            console.warn(`[PluginStorageStore] Failed to read storage for "${pluginId}":`, err);
        }

        this.cache.set(pluginId, bucket);
        return bucket;
    }

    #writeBucket(pluginId, bucket) {
        this.cache.set(pluginId, bucket);
        if (!this.storage) return;
        try {
            this.storage.setItem(this.dataPrefix + pluginId, JSON.stringify(bucket));
        } catch (err) {
            console.error(`[PluginStorageStore] Failed to persist storage for "${pluginId}":`, err);
        }
    }

    #notify(pluginId, changeEvent) {
        const set = this.listeners.get(pluginId);
        if (!set || set.size === 0) return;
        for (const cb of Array.from(set)) {
            try {
                cb(changeEvent);
            } catch (err) {
                console.error(`[Plugin "${pluginId}"] Storage listener error:`, err);
            }
        }
    }

    /**
     * @param {string} pluginId
     * @returns {Record<string, any>}
     */
    getData(pluginId) {
        return { ...this.#readBucket(pluginId) };
    }

    /**
     * 读取单项配置：已存值 > 显式 defaultValue > manifest.settings 默认值 > null
     * @param {string} pluginId
     * @param {string} key
     * @param {any} [defaultValue]
     * @returns {any}
     */
    getValue(pluginId, key, defaultValue = undefined) {
        const bucket = this.#readBucket(pluginId);
        if (Object.prototype.hasOwnProperty.call(bucket, key) && bucket[key] !== undefined) {
            return bucket[key];
        }
        if (defaultValue !== undefined) {
            return defaultValue;
        }
        const schema = this.getSettingsSchema(pluginId);
        const field = Array.isArray(schema) ? schema.find((item) => item?.key === key) : null;
        if (field && field.default !== undefined) {
            return field.default;
        }
        return null;
    }

    /**
     * @param {string} pluginId
     * @param {string} key
     * @param {any} value
     */
    setValue(pluginId, key, value) {
        const bucket = this.#readBucket(pluginId);
        const oldValue = bucket[key];
        const nextBucket = { ...bucket, [key]: value };
        this.#writeBucket(pluginId, nextBucket);
        this.#notify(pluginId, {
            key,
            newValue: value,
            oldValue,
            data: { ...nextBucket },
        });
    }

    /**
     * @param {string} pluginId
     * @param {Record<string, any>} entriesObj
     */
    setData(pluginId, entriesObj) {
        if (!entriesObj || typeof entriesObj !== 'object') return;
        const prevBucket = this.#readBucket(pluginId);
        const nextBucket = { ...prevBucket, ...entriesObj };
        this.#writeBucket(pluginId, nextBucket);

        for (const [key, newValue] of Object.entries(entriesObj)) {
            if (prevBucket[key] !== newValue) {
                this.#notify(pluginId, {
                    key,
                    newValue,
                    oldValue: prevBucket[key],
                    data: { ...nextBucket },
                });
            }
        }
    }

    /**
     * @param {string} pluginId
     * @param {string} key
     */
    removeValue(pluginId, key) {
        const bucket = this.#readBucket(pluginId);
        if (!Object.prototype.hasOwnProperty.call(bucket, key)) return;
        const oldValue = bucket[key];
        const nextBucket = { ...bucket };
        delete nextBucket[key];
        this.#writeBucket(pluginId, nextBucket);
        this.#notify(pluginId, {
            key,
            newValue: undefined,
            oldValue,
            data: { ...nextBucket },
        });
    }

    /**
     * @param {string} pluginId
     * @param {{ purgeCache?: boolean }} [options]
     */
    clear(pluginId, { purgeCache = false } = {}) {
        try {
            this.storage?.removeItem(this.dataPrefix + pluginId);
        } catch {
            // ignore
        }
        if (purgeCache) {
            this.cache.delete(pluginId);
        } else {
            this.cache.set(pluginId, {});
        }
        this.#notify(pluginId, {
            key: null,
            newValue: undefined,
            oldValue: undefined,
            data: {},
        });
    }

    /**
     * 重置为 manifest.settings 声明的默认值
     * @param {string} pluginId
     * @returns {Record<string, any>}
     */
    resetToDefaults(pluginId) {
        const schema = this.getSettingsSchema(pluginId);
        const defaults = {};
        if (Array.isArray(schema)) {
            for (const field of schema) {
                if (field?.key && field.default !== undefined) {
                    defaults[field.key] = field.default;
                }
            }
        }
        this.#writeBucket(pluginId, defaults);
        this.#notify(pluginId, {
            key: null,
            newValue: undefined,
            oldValue: undefined,
            data: { ...defaults },
        });
        return defaults;
    }

    /**
     * @param {string} pluginId
     * @param {(event: StorageChangeEvent) => void} listener
     * @returns {() => void}
     */
    onChange(pluginId, listener) {
        if (typeof listener !== 'function') return () => { };
        if (!this.listeners.has(pluginId)) {
            this.listeners.set(pluginId, new Set());
        }
        const set = this.listeners.get(pluginId);
        set.add(listener);
        return () => {
            set.delete(listener);
            if (set.size === 0) {
                this.listeners.delete(pluginId);
            }
        };
    }

    /**
     * 为指定插件生成绑定句柄，直接注入到插件上下文中
     * @param {string} pluginId
     * @returns {PluginStorageHandle}
     */
    createPluginHandle(pluginId) {
        return Object.freeze({
            get: (key, defaultValue = undefined) => this.getValue(pluginId, key, defaultValue),
            set: (key, value) => this.setValue(pluginId, key, value),
            remove: (key) => this.removeValue(pluginId, key),
            getAll: () => this.getData(pluginId),
            clear: () => this.clear(pluginId),
            onChange: (cb) => this.onChange(pluginId, cb),
        });
    }

    dispose() {
        if (this.#boundCrossTabHandler && typeof window !== 'undefined') {
            window.removeEventListener('storage', this.#boundCrossTabHandler);
            this.#boundCrossTabHandler = null;
        }
        this.listeners.clear();
        this.cache.clear();
    }
}