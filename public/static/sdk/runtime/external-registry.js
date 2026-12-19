// /static/sdk/runtime/external-registry.js
import { SDK_VERSION } from '../index.js';

export const STORAGE_EXTERNAL_KEY = 'scrmux:plugins:external';
export const STORAGE_DISABLED_KEY = 'scrmux:plugins:disabled';
export const STORAGE_REGISTRY_URL_KEY = 'scrmux:plugin-store:registry-url';
export const DEFAULT_REGISTRY_URL = 'https://scrmux.github.io/scrmux-plugins/registry.json';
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

/**
 * @typedef {Object} PersistedExternalPlugin
 * @property {string} id
 * @property {string} url
 * @property {Record<string, any>} manifest
 * @property {boolean} isDev
 */

/**
 * @typedef {Object} ExternalPluginUpdate
 * @property {string} id
 * @property {string} url
 * @property {Record<string, any>} staticManifest
 */

/**
 * 外部插件列表持久化、禁用态持久化与远端注册表更新检查
 */
export class ExternalPluginRegistry {
    /**
     * @param {{
     *   storage?: Storage | null,
     *   externalKey?: string,
     *   disabledKey?: string,
     *   registryUrlKey?: string,
     *   defaultRegistryUrl?: string,
     *   fetchImpl?: typeof fetch,
     *   baseUrl?: string,
     * }} [options]
     */
    constructor(options = {}) {
        this.storage = options.storage !== undefined
            ? options.storage
            : (typeof localStorage !== 'undefined' ? localStorage : null);
        this.externalKey = options.externalKey ?? STORAGE_EXTERNAL_KEY;
        this.disabledKey = options.disabledKey ?? STORAGE_DISABLED_KEY;
        this.registryUrlKey = options.registryUrlKey ?? STORAGE_REGISTRY_URL_KEY;
        this.defaultRegistryUrl = options.defaultRegistryUrl ?? DEFAULT_REGISTRY_URL;
        this.fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
        this.baseUrl = options.baseUrl ?? (typeof window !== 'undefined' ? window.location.href : 'http://localhost/');
    }

    /**
     * @returns {Set<string>}
     */
    loadDisabledIds() {
        const result = new Set();
        if (!this.storage) return result;
        try {
            const raw = this.storage.getItem(this.disabledKey);
            if (!raw) return result;
            const list = JSON.parse(raw);
            if (Array.isArray(list)) {
                for (const id of list) {
                    if (typeof id === 'string' && id) result.add(id);
                }
            }
        } catch (err) {
            console.warn('[ExternalPluginRegistry] Failed to restore disabled plugin list:', err);
        }
        return result;
    }

    /**
     * @param {Iterable<string>} disabledIds
     */
    saveDisabledIds(disabledIds) {
        if (!this.storage) return;
        try {
            this.storage.setItem(this.disabledKey, JSON.stringify(Array.from(disabledIds)));
        } catch (err) {
            console.warn('[ExternalPluginRegistry] Failed to persist disabled plugin IDs:', err);
        }
    }

    /**
     * @returns {PersistedExternalPlugin[]}
     */
    loadExternalRecords() {
        const records = [];
        if (!this.storage) return records;
        try {
            const raw = this.storage.getItem(this.externalKey);
            if (!raw) return records;
            const list = JSON.parse(raw);
            if (!Array.isArray(list)) return records;

            for (const item of list) {
                if (!item?.id || !item?.url) continue;
                if (item.id.startsWith('scrmux.builtin.')) continue;
                const manifest = item.manifest || { id: item.id, name: item.id, version: '1.0.0' };
                records.push({
                    id: item.id,
                    url: item.url,
                    manifest,
                    isDev: Boolean(item.isDev),
                });
            }
        } catch (err) {
            console.warn('[ExternalPluginRegistry] Failed to restore external plugins:', err);
        }
        return records;
    }

    /**
     * @param {Iterable<{ id: string, url: string, manifest: any, builtin?: boolean, isDev?: boolean }>} entries
     */
    saveExternalRecords(entries) {
        if (!this.storage) return;
        try {
            const externals = [];
            for (const entry of entries) {
                if (!entry.builtin) {
                    externals.push({
                        id: entry.id,
                        url: entry.url,
                        manifest: entry.manifest,
                        isDev: Boolean(entry.isDev),
                    });
                }
            }
            this.storage.setItem(this.externalKey, JSON.stringify(externals));
        } catch (err) {
            console.warn('[ExternalPluginRegistry] Failed to persist external plugins:', err);
        }
    }

    /**
     * @returns {string}
     */
    getRegistryUrl() {
        const stored = this.storage?.getItem(this.registryUrlKey);
        return stored || this.defaultRegistryUrl;
    }

    /**
     * @param {string | null} url
     */
    setRegistryUrl(url) {
        if (!this.storage) return;
        if (!url) {
            this.storage.removeItem(this.registryUrlKey);
        } else {
            this.storage.setItem(this.registryUrlKey, String(url));
        }
    }

    /**
     * 构造带缓存穿透参数的插件模块 URL
     * @param {string} entryUrl
     * @param {string | number} [version]
     * @returns {string}
     */
    buildVersionedUrl(entryUrl, version = Date.now()) {
        const url = new URL(entryUrl, this.baseUrl);
        if (!url.searchParams.has('_reload') && !url.searchParams.has('_dev')) {
            url.searchParams.set('_v', String(version));
        }
        return url.toString();
    }

    /**
     * 检查已安装的非 dev 外部插件是否有远端新版本，返回更新列表（不直接修改传入对象）
     * @param {Iterable<{ id: string, builtin?: boolean, isDev?: boolean, manifest?: any }>} entries
     * @param {{ timeoutMs?: number }} [options]
     * @returns {Promise<ExternalPluginUpdate[]>}
     */
    async checkUpdates(entries, { timeoutMs = 2000 } = {}) {
        if (!this.fetchImpl) return [];

        const externals = Array.from(entries).filter((e) => !e.builtin && !e.isDev);
        if (externals.length === 0) return [];

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const url = new URL(this.getRegistryUrl(), this.baseUrl);
            url.searchParams.set('_t', String(Date.now()));

            const res = await this.fetchImpl(url.toString(), {
                cache: 'no-cache',
                signal: controller.signal,
            });
            if (!res.ok) return [];

            const data = await res.json();
            if (!Array.isArray(data?.plugins)) return [];

            const remoteMap = new Map(data.plugins.map((p) => [p.id, p]));
            const updates = [];

            for (const entry of externals) {
                const remote = remoteMap.get(entry.id);
                if (!remote?.entryUrl || !remote?.version) continue;

                const localVer = entry.manifest?.version || '0.0.0';
                if (compareVersion(remote.version, localVer) > 0) {
                    const nextUrl = new URL(remote.entryUrl, url.toString());
                    nextUrl.searchParams.set('_v', String(remote.version));

                    updates.push({
                        id: entry.id,
                        url: nextUrl.toString(),
                        staticManifest: {
                            ...remote,
                            permissions: Array.isArray(remote.permissions) ? [...remote.permissions] : [],
                        },
                    });
                }
            }

            return updates;
        } catch {
            // 离线、超时或 JSON 异常时静默回退到本地缓存版本
            return [];
        } finally {
            clearTimeout(timer);
        }
    }
}