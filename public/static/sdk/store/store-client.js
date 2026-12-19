// /static/sdk/store/store-client.js
import { PERMISSIONS, LEGACY_PERMISSION_MAP } from '../permissions.js';
import {
    STORAGE_REGISTRY_URL_KEY,
    DEFAULT_REGISTRY_URL,
} from '../runtime/external-registry.js';

export const DEFAULT_STATS_API_URL = 'https://plugin-stats.scrmux.dev';
export const SUPPORTED_PLATFORMS = Object.freeze(['android', 'linux', 'windows', 'macos']);

/** 精简权限模型对应的展示风险等级 */
export const PERMISSION_LEVELS = Object.freeze({
    [PERMISSIONS.INPUT]: 'warn',
    [PERMISSIONS.CLIPBOARD]: 'high',
    [PERMISSIONS.SCREEN]: 'warn',
    [PERMISSIONS.UI]: 'safe',
    [PERMISSIONS.NETWORK]: 'high',
    [PERMISSIONS.STORAGE]: 'safe',
    [PERMISSIONS.SYSTEM]: 'high',
});

/**
 * 将插件声明的权限列表归一化并去重（旧细粒度权限自动折叠为新粗粒度权限，不额外注入默认权限）
 * @param {string[] | undefined | null} rawPermissions
 * @returns {string[]}
 */
export function normalizeDisplayPermissions(rawPermissions) {
    if (!Array.isArray(rawPermissions)) return [];
    const seen = new Set();
    const result = [];
    for (const raw of rawPermissions) {
        if (typeof raw !== 'string' || !raw.trim()) continue;
        const canonical = LEGACY_PERMISSION_MAP[raw] || raw;
        if (!seen.has(canonical)) {
            seen.add(canonical);
            result.push(canonical);
        }
    }
    return result;
}

/**
 * 获取权限展示信息（名称、说明、风险等级）
 * @param {string} perm
 * @param {{
 *   t: (key: string, params?: Record<string, any>) => string,
 *   tWithFallback: (key: string, fallback: string, params?: Record<string, any>) => string,
 * }} i18nHelpers
 * @returns {{ id: string, label: string, desc: string, level: 'safe' | 'warn' | 'high' }}
 */
export function getPermissionDisplayInfo(perm, { t, tWithFallback }) {
    const canonical = LEGACY_PERMISSION_MAP[perm] || perm;
    const normalizedKey = canonical.replace(/[^a-zA-Z0-9]/g, '_');
    const level = PERMISSION_LEVELS[canonical] || 'warn';
    return {
        id: canonical,
        label: tWithFallback(`store_perm_${normalizedKey}_label`, canonical),
        desc: tWithFallback(`store_perm_${normalizedKey}_desc`, t('store_perm_custom_desc')),
        level,
    };
}

/**
 * 统一解析插件入口 URL（远端插件相对 registryUrl 解析，本地/Dev 插件相对当前页面解析）
 * @param {string} entryUrl
 * @param {string} [baseUrl]
 * @returns {string}
 */
export function resolveEntryUrl(entryUrl, baseUrl) {
    const fallbackBase = typeof window !== 'undefined' ? window.location.href : 'http://localhost/';
    return new URL(entryUrl, baseUrl || fallbackBase).toString();
}

/**
 * 插件商店数据客户端：负责拉取远端目录、安装统计、上报安装与目录过滤
 */
export class PluginStoreClient {
    /**
     * @param {{
     *   registryUrl?: string,
     *   statsApiUrl?: string,
     *   storage?: Storage | null,
     *   fetchImpl?: typeof fetch,
     *   baseUrl?: string,
     * }} [options]
     */
    constructor(options = {}) {
        this.storage = options.storage !== undefined
            ? options.storage
            : (typeof localStorage !== 'undefined' ? localStorage : null);
        this.fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
        this.baseUrl = options.baseUrl ?? (typeof window !== 'undefined' ? window.location.href : 'http://localhost/');

        this.registryUrl =
            options.registryUrl ||
            this.storage?.getItem(STORAGE_REGISTRY_URL_KEY) ||
            DEFAULT_REGISTRY_URL;
        this.statsApiUrl = options.statsApiUrl ?? DEFAULT_STATS_API_URL;
    }

    /**
     * @returns {string}
     */
    getRegistryUrl() {
        return this.registryUrl;
    }

    /**
     * @param {string} url
     * @param {{ persist?: boolean }} [options]
     */
    setRegistryUrl(url, { persist = false } = {}) {
        if (!url) return;
        this.registryUrl = String(url);
        if (persist && this.storage) {
            this.storage.setItem(STORAGE_REGISTRY_URL_KEY, this.registryUrl);
        }
    }

    /**
     * 解析远端商店中的插件入口地址
     * @param {string} entryUrl
     * @returns {string}
     */
    resolvePluginEntryUrl(entryUrl) {
        const resolvedRegistry = new URL(this.registryUrl, this.baseUrl).toString();
        return resolveEntryUrl(entryUrl, resolvedRegistry);
    }

    /**
     * 并行拉取插件目录与下载统计（统计接口失败不影响目录展示）
     * @param {{ forceBust?: boolean, invalidRegistryMessage?: string }} [options]
     * @returns {Promise<{ plugins: any[], stats: Record<string, number> | null }>}
     */
    async fetchCatalog({ forceBust = false, invalidRegistryMessage = 'Invalid registry payload' } = {}) {
        if (!this.fetchImpl) {
            throw new Error('fetch is not available in current environment.');
        }

        const url = new URL(this.registryUrl, this.baseUrl);
        if (forceBust) {
            url.searchParams.set('_t', String(Date.now()));
        }

        const statsEndpoint = this.statsApiUrl
            ? `${this.statsApiUrl.replace(/\/+$/, '')}/stats${forceBust ? `?_t=${Date.now()}` : ''}`
            : '';

        const [regResult, statsResult] = await Promise.allSettled([
            this.fetchImpl(url.toString(), { cache: 'no-cache' }),
            statsEndpoint ? this.fetchImpl(statsEndpoint) : Promise.resolve(null),
        ]);

        if (regResult.status !== 'fulfilled') {
            throw regResult.reason;
        }
        const res = regResult.value;
        if (!res.ok) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        const data = await res.json();
        if (!data || !Array.isArray(data.plugins)) {
            throw new Error(invalidRegistryMessage);
        }

        let stats = null;
        if (statsResult.status === 'fulfilled' && statsResult.value?.ok) {
            const statsData = await statsResult.value.json().catch(() => null);
            if (statsData && typeof statsData === 'object' && !Array.isArray(statsData)) {
                stats = statsData;
            }
        }

        return {
            plugins: data.plugins,
            stats,
        };
    }

    /**
     * 上报安装计数（静默容错）
     * @param {string} pluginId
     * @returns {Promise<{ counted?: boolean } | null>}
     */
    async reportInstall(pluginId) {
        if (!this.fetchImpl || !this.statsApiUrl || !pluginId) return null;
        const endpoint = `${this.statsApiUrl.replace(/\/+$/, '')}/install`;
        try {
            const res = await this.fetchImpl(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: pluginId }),
                keepalive: true,
            });
            return res.ok ? await res.json() : null;
        } catch {
            return null;
        }
    }

    /**
     * 提取目录分类列表
     * @param {any[]} plugins
     * @returns {string[]}
     */
    extractCategories(plugins) {
        return ['all', ...new Set(plugins.map((p) => p?.category).filter(Boolean))];
    }

    /**
     * 按关键词、平台、分类过滤目录
     * @param {any[]} plugins
     * @param {{ query?: string, platform?: string, category?: string }} [criteria]
     * @returns {any[]}
     */
    filterPlugins(plugins, { query = '', platform = 'all', category = 'all' } = {}) {
        const q = query.trim().toLowerCase();
        return plugins.filter((p) => {
            if (platform !== 'all') {
                const platforms = p.match?.platforms;
                if (Array.isArray(platforms) && platforms.length > 0 && !platforms.includes(platform)) {
                    return false;
                }
            }
            if (category !== 'all' && p.category !== category) {
                return false;
            }
            if (!q) return true;
            return [p.id, p.name, p.description, p.author, ...(p.tags || [])]
                .join(' ')
                .toLowerCase()
                .includes(q);
        });
    }
}