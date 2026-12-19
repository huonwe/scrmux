// mcp-agent-extensions.js

/**
 * @typedef {import('./mcp-agent-mcp-client.js').UnifiedTool} UnifiedTool
 * @typedef {{ content: string, image?: string, isError?: boolean }} PluginToolResult
 * @typedef {(args: Record<string, any>, meta: { signal?: AbortSignal }) => Promise<string | PluginToolResult> | string | PluginToolResult} PluginToolExecutor
 * @typedef {{ name: string, description: string, content: string | ((meta: { signal?: AbortSignal }) => Promise<string> | string) }} AgentSkillDef
 */

export const READ_SKILL_TOOL_NAME = 'scrmux_read_skill';

/** @type {UnifiedTool} */
const READ_SKILL_TOOL_SCHEMA = {
    name: READ_SKILL_TOOL_NAME,
    description:
        'Load the full instructions/SOP of an installed skill by name. Call this before acting whenever the user task matches a skill listed under [Available Skills].',
    parameters: {
        type: 'object',
        properties: {
            name: {
                type: 'string',
                description: 'Exact skill name listed under [Available Skills].',
            },
        },
        required: ['name'],
    },
};

const HARD_RESERVED_TOOLS = new Set([
    'scrmux_direct_screenshot',
    READ_SKILL_TOOL_NAME,
]);

/**
 * 创建 MCP Agent 扩展中心（基于 ctx.services 实现工具与 Skill 热插拔）
 * @param {{
 *   services: {
 *     register: (name: string, handler: Function) => () => void,
 *     emit: (event: string, payload?: any) => void,
 *   },
 *   isReservedTool?: (name: string) => boolean,
 *   onChange?: () => void,
 * }} options
 */
export function createAgentExtensionHub(options) {
    const { services, isReservedTool = () => false, onChange = () => {} } = options;

    /** @type {Map<string, { pluginId: string, schema: UnifiedTool, execute: PluginToolExecutor, detachAbort: () => void }>} */
    const pluginTools = new Map();
    /** @type {Map<string, { pluginId: string, name: string, description: string, content: AgentSkillDef['content'], detachAbort: () => void }>} */
    const pluginSkills = new Map();

    const bindAbort = (signal, fn) => {
        if (!signal) return () => {};
        signal.addEventListener('abort', fn, { once: true });
        return () => signal.removeEventListener('abort', fn);
    };

    // 1. 注册前端工具服务
    const unregToolService = services.register('mcp-agent:registerTool', (payload) => {
        const { pluginId = 'unknown', tool, execute, signal } = payload || {};
        const name = typeof tool?.name === 'string' ? tool.name.trim() : '';
        if (!name || typeof execute !== 'function' || signal?.aborted) {
            return () => {};
        }

        if (HARD_RESERVED_TOOLS.has(name) || isReservedTool(name)) {
            console.warn(`[mcp-agent] Plugin "${pluginId}" cannot override reserved tool "${name}".`);
            return () => {};
        }

        const existing = pluginTools.get(name);
        if (existing) {
            if (existing.pluginId !== pluginId) {
                console.warn(
                    `[mcp-agent] Tool "${name}" is already registered by "${existing.pluginId}"; skipped for "${pluginId}".`
                );
                return () => {};
            }
            existing.detachAbort();
        }

        const schema = {
            name,
            description: tool.description || `Plugin tool: ${name}`,
            parameters: tool.parameters || { type: 'object', properties: {} },
        };

        /** @type {{ pluginId: string, schema: UnifiedTool, execute: PluginToolExecutor, detachAbort: () => void }} */
        const entry = { pluginId, schema, execute, detachAbort: () => {} };

        const unregister = () => {
            if (pluginTools.get(name) !== entry) return;
            entry.detachAbort();
            pluginTools.delete(name);
            onChange();
        };

        entry.detachAbort = bindAbort(signal, unregister);
        pluginTools.set(name, entry);
        onChange();
        return unregister;
    });

    // 2. 注册 Skill 服务
    const unregSkillService = services.register('mcp-agent:registerSkill', (payload) => {
        const { pluginId = 'unknown', skill, signal } = payload || {};
        const name = typeof skill?.name === 'string' ? skill.name.trim() : '';
        const hasContent = typeof skill?.content === 'string' || typeof skill?.content === 'function';
        if (!name || !hasContent || signal?.aborted) {
            return () => {};
        }

        const existing = pluginSkills.get(name);
        if (existing) {
            if (existing.pluginId !== pluginId) {
                console.warn(
                    `[mcp-agent] Skill "${name}" is already registered by "${existing.pluginId}"; skipped for "${pluginId}".`
                );
                return () => {};
            }
            existing.detachAbort();
        }

        /** @type {{ pluginId: string, name: string, description: string, content: AgentSkillDef['content'], detachAbort: () => void }} */
        const entry = {
            pluginId,
            name,
            description: String(skill.description || '').trim() || `Skill: ${name}`,
            content: skill.content,
            detachAbort: () => {},
        };

        const unregister = () => {
            if (pluginSkills.get(name) !== entry) return;
            entry.detachAbort();
            pluginSkills.delete(name);
            onChange();
        };

        entry.detachAbort = bindAbort(signal, unregister);
        pluginSkills.set(name, entry);
        onChange();
        return unregister;
    });

    /** 唤醒先于 mcp-agent 挂载的扩展插件重新注册（须在 view 初始化后调用） */
    function announceReady() {
        services.emit('mcp-agent:ready', { version: '1.0.0' });
    }

    /** 返回插件工具 + 按需暴露的 scrmux_read_skill 工具定义 */
    function getTools() {
        /** @type {UnifiedTool[]} */
        const list = [];
        if (pluginSkills.size > 0) {
            list.push(READ_SKILL_TOOL_SCHEMA);
        }
        for (const entry of pluginTools.values()) {
            list.push(entry.schema);
        }
        return list;
    }

    /** 生成注入到 System Prompt 的 Skill 摘要目录（渐进式披露） */
    function getSkillPromptLines() {
        if (pluginSkills.size === 0) return [];
        const lines = [
            '',
            '[Available Skills]',
            `Call \`${READ_SKILL_TOOL_NAME}\` with the exact skill name BEFORE acting when a task matches a skill below:`,
        ];
        for (const s of pluginSkills.values()) {
            lines.push(`- ${s.name}: ${s.description}`);
        }
        return lines;
    }

    /** @param {string} name */
    function hasTool(name) {
        return name === READ_SKILL_TOOL_NAME || pluginTools.has(name);
    }

    /**
     * 执行 Skill 读取或插件工具，返回标准化多模态结果
     * @param {string} name
     * @param {Record<string, any>} args
     * @param {AbortSignal} [signal]
     * @returns {Promise<{ content: string, image?: string, isError: boolean }>}
     */
    async function executeTool(name, args, signal) {
        if (name === READ_SKILL_TOOL_NAME) {
            const skillName = typeof args?.name === 'string' ? args.name.trim() : '';
            const skill = pluginSkills.get(skillName);
            if (!skill) {
                const available = Array.from(pluginSkills.keys()).join(', ') || '(none)';
                return {
                    content: `Error: Skill "${skillName}" not found. Available skills: ${available}`,
                    isError: true,
                };
            }
            const raw = typeof skill.content === 'function' ? await skill.content({ signal }) : skill.content;
            return {
                content: String(raw || ''),
                isError: false,
            };
        }

        const entry = pluginTools.get(name);
        if (!entry) {
            throw new Error(`Unknown plugin tool: ${name}`);
        }

        const res = await entry.execute(args || {}, { signal });
        if (typeof res === 'string') {
            return { content: res, isError: false };
        }
        return {
            content: res?.content !== undefined ? String(res.content) : JSON.stringify(res ?? { ok: true }),
            image: res?.image || undefined,
            isError: Boolean(res?.isError),
        };
    }

    function getCounts() {
        return {
            tools: pluginTools.size,
            skills: pluginSkills.size,
        };
    }

    function dispose() {
        unregToolService();
        unregSkillService();
        for (const entry of pluginTools.values()) entry.detachAbort();
        for (const entry of pluginSkills.values()) entry.detachAbort();
        pluginTools.clear();
        pluginSkills.clear();
    }

    return {
        announceReady,
        getTools,
        getSkillPromptLines,
        hasTool,
        executeTool,
        getCounts,
        dispose,
    };
}