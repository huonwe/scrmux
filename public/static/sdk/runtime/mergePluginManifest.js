/**
 * 合并静态清单（connection.js / manifest.json）与模块导出的 definePlugin 清单。
 * 若存在静态清单，则以静态声明的 permissions 作为安全边界，防止运行时代码私自提权。
 */
export function mergePluginManifest(staticManifest, moduleManifest, { isBuiltin = false } = {}) {
    const cleanModule = {};
    if (moduleManifest && typeof moduleManifest === 'object') {
        for (const [k, v] of Object.entries(moduleManifest)) {
            if (v !== undefined) cleanModule[k] = v;
        }
    }

    if (!staticManifest) {
        return {
            ...cleanModule,
            permissions: Array.isArray(cleanModule.permissions)
                ? [...cleanModule.permissions]
                : [],
        };
    }

    const staticPerms = Array.isArray(staticManifest.permissions)
        ? [...staticManifest.permissions]
        : [];
    const modulePerms = Array.isArray(cleanModule.permissions)
        ? cleanModule.permissions
        : [];

    const missingInStatic = modulePerms.filter((perm) => !staticPerms.includes(perm));
    if (missingInStatic.length > 0) {
        const sourceLabel = isBuiltin ? 'connection.js BUILTIN_PLUGINS' : 'manifest.json';
        console.warn(
            `[PluginManager] Plugin "${staticManifest.id}" declares permissions [${missingInStatic.join(', ')}] in code, ` +
                `but they are missing in ${sourceLabel}. Blocked by static manifest.`
        );
    }

    return {
        ...staticManifest,
        ...cleanModule,
        id: staticManifest.id || cleanModule.id,
        isSystem: Boolean(staticManifest.isSystem ?? cleanModule.isSystem),
        permissions: staticPerms,
    };
}