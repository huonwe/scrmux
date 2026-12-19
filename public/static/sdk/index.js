// /static/sdk/index.js
import {
    PERMISSIONS,
    DEFAULT_GRANTED_PERMISSIONS,
    PluginPermissionError,
    normalizePermissions,
} from './permissions.js';

export {
    PERMISSIONS,
    DEFAULT_GRANTED_PERMISSIONS,
    PluginPermissionError,
};

// =========================================================================
// 公开协议常量与插件声明入口（零宿主运行时依赖）
// =========================================================================

export const SDK_VERSION = '1.1.1';

export const PACKET_TYPE = Object.freeze({
    KEYBOARD: 0x00, // 与 keyboard.js 中的 TYPE_KEY = 0x00 对齐
    MOUSE: 0x01,
    TOUCH: 0x02,
    SCROLL: 0x03,
    PEN: 0x04,
    GET_CLIPBOARD: 0x08,
    SET_CLIPBOARD: 0x09,
    ROTATE: 0x0b,
    START_ANDROID_APP: 0x10,
    GAMEPAD: 0x20,
    CUSTOM_MIN: 0x80,
    CUSTOM_MAX: 0xfe,
});

export const INPUT_ACTION = Object.freeze({
    DOWN: 0,
    UP: 1,
    MOVE: 2,
    CANCEL: 3,
    HOVER: 4,
});

export const MOUSE_BUTTON = Object.freeze({
    NONE: 0,
    LEFT: 1,
    RIGHT: 2,
    MIDDLE: 4,
    BACK: 8,
    FORWARD: 16,
});

export const PEN_TOOL = Object.freeze({
    UNKNOWN: 0x00,
    PEN: 0x01,
    ERASER: 0x02,
});

export const PEN_BUTTON = Object.freeze({
    NONE: 0x00,
    PRIMARY: 0x01,
    SECONDARY: 0x02,
    TERTIARY: 0x04,
});

export const PEN_ROT_UNKNOWN = 0xffff;
export const PEN_TILT_UNKNOWN = 0xff;

/**
 * 社区与内置插件声明入口（提供运行时基础校验与 IDE 类型推导）
 * @template {Record<string, any>} T
 * @param {T} definition
 * @returns {Readonly<T>}
 */
export function definePlugin(definition) {
    if (!definition || typeof definition !== 'object') {
        throw new TypeError('[scrmux/sdk] definePlugin() expects a plugin definition object.');
    }
    if (!definition.id || typeof definition.id !== 'string') {
        throw new TypeError('[scrmux/sdk] Plugin definition must include a non-empty string "id".');
    }
    if (typeof definition.setup !== 'function') {
        throw new TypeError(`[scrmux/sdk] Plugin "${definition.id}" must implement setup(ctx).`);
    }

    // 仅做声明期校验（未知权限告警；旧细粒度权限映射告警交由挂载期的权限守卫统一输出，避免重复刷屏）
    normalizePermissions(definition.permissions, {
        pluginId: definition.id,
        warnLegacy: false,
        warnUnknown: true,
    });

    return Object.freeze({
        ...definition,
    });
}


/**
 * 向 MCP Agent 注册一个前端工具（自动处理加载时序与卸载清理）
 * @param {any} ctx 插件 setup 传入的上下文
 * @param {{ name: string, description: string, parameters?: Record<string, any> }} tool
 * @param {(args: Record<string, any>, meta: { signal?: AbortSignal }) => any} execute
 */
export function registerAgentTool(ctx, tool, execute) {
    const bind = () => {
        ctx.services.invoke('mcp-agent:registerTool', {
            pluginId: ctx.pluginId,
            signal: ctx.signal,
            tool,
            execute,
        });
    };
    if (ctx.services.has('mcp-agent:registerTool')) bind();
    return ctx.services.on('mcp-agent:ready', bind);
}

/**
 * 向 MCP Agent 注册一个 Skill（自动处理加载时序与卸载清理）
 * @param {any} ctx 插件 setup 传入的上下文
 * @param {{ name: string, description: string, content: string | ((meta: { signal?: AbortSignal }) => Promise<string> | string) }} skill
 */
export function registerAgentSkill(ctx, skill) {
    const bind = () => {
        ctx.services.invoke('mcp-agent:registerSkill', {
            pluginId: ctx.pluginId,
            signal: ctx.signal,
            skill,
        });
    };
    if (ctx.services.has('mcp-agent:registerSkill')) bind();
    return ctx.services.on('mcp-agent:ready', bind);
}