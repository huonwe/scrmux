// /static/sdk/permissions.js

export const PERMISSIONS = Object.freeze({
    INPUT: 'input',
    CLIPBOARD: 'clipboard',
    SCREEN: 'screen',
    UI: 'ui',
    NETWORK: 'network',
    STORAGE: 'storage',
    SYSTEM: 'system',
});

/** 默认授予所有插件的权限（无需在 manifest.permissions 中声明） */
export const DEFAULT_GRANTED_PERMISSIONS = Object.freeze([
    PERMISSIONS.STORAGE,
]);

/** 旧细粒度权限 -> 新粗粒度权限的兼容映射（过渡期后可整体移除） */
export const LEGACY_PERMISSION_MAP = Object.freeze({
    'input:mouse': PERMISSIONS.INPUT,
    'input:keyboard': PERMISSIONS.INPUT,
    'input:touch': PERMISSIONS.INPUT,
    'input:gamepad': PERMISSIONS.INPUT,
    'clipboard:read': PERMISSIONS.CLIPBOARD,
    'clipboard:write': PERMISSIONS.CLIPBOARD,
    'screen:read': PERMISSIONS.SCREEN,
    'ui:toolbar': PERMISSIONS.UI,
    'ui:toolbar-layout': PERMISSIONS.UI,
    'ui:overlay': PERMISSIONS.UI,
    'net:custom': PERMISSIONS.NETWORK,
    'net:raw': PERMISSIONS.NETWORK,
});

const VALID_PERMISSION_SET = new Set(Object.values(PERMISSIONS));

export class PluginPermissionError extends Error {
    /**
     * @param {string} pluginId
     * @param {string} permission
     * @param {string} action
     */
    constructor(pluginId, permission, action) {
        super(`[scrmux/sdk] Plugin "${pluginId}" lacks permission "${permission}" required for ${action}`);
        this.name = 'PluginPermissionError';
        this.pluginId = pluginId;
        this.permission = permission;
        this.action = action;
    }
}

/**
 * 规范化权限列表：注入默认权限、兼容折叠旧权限、校验未知权限。
 * @param {string[] | undefined | null} rawPermissions
 * @param {{ pluginId?: string, warnLegacy?: boolean, warnUnknown?: boolean }} [options]
 * @returns {Set<string>}
 */
export function normalizePermissions(rawPermissions, options = {}) {
    const {
        pluginId = 'unknown',
        warnLegacy = true,
        warnUnknown = true,
    } = options;

    const granted = new Set(DEFAULT_GRANTED_PERMISSIONS);
    if (!Array.isArray(rawPermissions)) {
        return granted;
    }

    for (const perm of rawPermissions) {
        if (typeof perm !== 'string' || !perm) continue;

        if (VALID_PERMISSION_SET.has(perm)) {
            granted.add(perm);
            continue;
        }

        const mapped = LEGACY_PERMISSION_MAP[perm];
        if (mapped) {
            granted.add(mapped);
            if (warnLegacy) {
                console.warn(
                    `[scrmux/sdk] Plugin "${pluginId}" uses deprecated permission "${perm}", mapped to "${mapped}".`
                );
            }
            continue;
        }

        if (warnUnknown) {
            console.warn(`[scrmux/sdk] Plugin "${pluginId}" declared unknown permission: "${perm}"`);
        }
    }

    return granted;
}

/**
 * @typedef {Object} PermissionGuard
 * @property {(perm: string) => boolean} has
 * @property {(perm: string, action: string) => void} require
 * @property {() => string[]} list
 */

/**
 * 创建插件权限守卫（可替换实现，保持返回对象签名不变即可）。
 * @param {string} pluginId
 * @param {string[] | undefined | null} rawPermissions
 * @param {{ warnLegacy?: boolean, warnUnknown?: boolean }} [options]
 * @returns {PermissionGuard}
 */
export function createPermissionGuard(pluginId, rawPermissions, options = {}) {
    const granted = normalizePermissions(rawPermissions, {
        pluginId,
        ...options,
    });

    return Object.freeze({
        has(perm) {
            return granted.has(perm);
        },
        require(perm, action) {
            if (!granted.has(perm)) {
                throw new PluginPermissionError(pluginId, perm, action);
            }
        },
        list() {
            return Array.from(granted);
        },
    });
}