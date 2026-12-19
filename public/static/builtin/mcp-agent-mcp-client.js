// mcp-client.js

/**
 * @typedef {{ name: string, description: string, parameters: Record<string, any> }} UnifiedTool
 */

/** @type {UnifiedTool[]} */
const BUILTIN_CAPTURE_TOOLS = [
    {
        name: 'scrmux_direct_screenshot',
        description:
            'Overlay an in-image normalized 0-1000 coordinate grid and edge rulers directly inside the screenshot (default false).',
        parameters: {
            type: 'object',
            properties: {
                grid: {
                    type: 'boolean',
                    description:
                        'Overlay a normalized 0-1000 coordinate grid and outer rulers on the screenshot (default false).',
                },
            },
        },
    },

    // {
    //     name: 'scrmux_find_similar',
    //     description:
    //         'Find all on-screen occurrences visually matching a reference sample box [x1, y1, x2, y2] in normalized coordinates (0-1000). Useful for locating repeated icons, game items, checkboxes, or list buttons in one pass. Returns center coordinates (x, y), bounding boxes, similarity scores, and an annotated preview.',
    //     parameters: {
    //         type: 'object',
    //         properties: {
    //             x1: { type: 'number', description: 'Template left X (0-1000)' },
    //             y1: { type: 'number', description: 'Template top Y (0-1000)' },
    //             x2: { type: 'number', description: 'Template right X (0-1000)' },
    //             y2: { type: 'number', description: 'Template bottom Y (0-1000)' },
    //             threshold: {
    //                 type: 'number',
    //                 description: 'Similarity threshold between 0.5 and 0.99 (default 0.85; lower to ~0.78 if slight background variation exists)',
    //             },
    //             max_matches: {
    //                 type: 'number',
    //                 description: 'Maximum matches to return (default 20, max 50)',
    //             },
    //         },
    //         required: ['x1', 'y1', 'x2', 'y2'],
    //     },
    // }
];
/**
 * 创建 MCP Streamable HTTP 客户端
 * @param {{ endpoint?: string, getToken: () => string }} options
 */
export function createMcpClient(options) {
    const endpoint = options.endpoint || '/api/mcp';
    /** @type {string | null} */
    let sessionId = null;
    let rpcId = 1;
    /** @type {Array<{ name: string, description?: string, inputSchema?: Record<string, any> }>} */
    let tools = [];
    let connected = false;

    function buildHeaders() {
        const token = options.getToken();
        /** @type {Record<string, string>} */
        const headers = {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
        };
        if (token) {
            headers.Authorization = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
        }
        if (sessionId) {
            headers['Mcp-Session-Id'] = sessionId;
        }
        return headers;
    }

    /**
     * @param {string} method
     * @param {Record<string, any>} [params]
     * @param {{ isNotification?: boolean, signal?: AbortSignal }} [reqOpts]
     * @returns {Promise<any>}
     */
    async function rpc(method, params = {}, reqOpts = {}) {
        const { isNotification = false, signal } = reqOpts;
        const url = new URL(endpoint, window.location.origin).href;

        /** @type {Record<string, any>} */
        const payload = {
            jsonrpc: '2.0',
            method,
            ...(params !== undefined ? { params } : {}),
        };
        if (!isNotification) {
            payload.id = rpcId++;
        }

        const res = await fetch(url, {
            method: 'POST',
            headers: buildHeaders(),
            body: JSON.stringify(payload),
            signal,
        });

        const nextSessionId = res.headers.get('Mcp-Session-Id');
        if (nextSessionId) {
            sessionId = nextSessionId;
        }

        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`MCP HTTP ${res.status}: ${errText || res.statusText}`);
        }

        if (isNotification || res.status === 202 || res.status === 204) {
            return null;
        }

        const contentType = res.headers.get('Content-Type') || '';
        if (contentType.includes('text/event-stream')) {
            const raw = await res.text();
            /** @type {any} */
            let lastMsg = null;
            for (const line of raw.split(/\r?\n/)) {
                if (!line.startsWith('data:')) continue;
                const dataStr = line.slice(5).trim();
                if (!dataStr || dataStr === '[DONE]') continue;
                try {
                    const parsed = JSON.parse(dataStr);
                    if (parsed.id === payload.id || parsed.result !== undefined || parsed.error) {
                        lastMsg = parsed;
                    }
                } catch {
                    // 忽略非 JSON 事件行
                }
            }
            if (!lastMsg) throw new Error('Empty SSE response from MCP server');
            if (lastMsg.error) throw new Error(lastMsg.error.message || JSON.stringify(lastMsg.error));
            return lastMsg.result;
        }

        const data = await res.json();
        if (data?.error) {
            throw new Error(data.error.message || JSON.stringify(data.error));
        }
        return data?.result;
    }

    /**
     * 释放当前 MCP 会话并重置本地缓存
     * @returns {Promise<void>}
     */
    async function close() {
        const prevSessionId = sessionId;
        sessionId = null;
        tools = [];
        connected = false;

        if (!prevSessionId) return;
        try {
            const url = new URL(endpoint, window.location.origin).href;
            const headers = buildHeaders();
            headers['Mcp-Session-Id'] = prevSessionId;
            await fetch(url, { method: 'DELETE', headers });
        } catch {
            // 忽略清理异常
        }
    }

    /**
     * 返回包含内置截图工具在内的统一工具定义列表
     * @returns {UnifiedTool[]}
     */
    function getTools() {
        const mcpDefs = tools.map((tool) => ({
            name: tool.name,
            description: tool.description || `MCP tool: ${tool.name}`,
            parameters: tool.inputSchema || { type: 'object', properties: {} },
        }));
        return [...BUILTIN_CAPTURE_TOOLS, ...mcpDefs];
    }

    /**
     * 握手连接 MCP 服务端并同步可用工具列表
     * @param {AbortSignal} [signal]
     * @returns {Promise<UnifiedTool[]>}
     */
    async function connect(signal) {
        await close();
        await rpc(
            'initialize',
            {
                protocolVersion: '2024-11-05',
                capabilities: {},
                clientInfo: { name: 'scrmux-mcp-client', version: '1.0.0' },
            },
            { signal }
        );
        await rpc('notifications/initialized', {}, { isNotification: true, signal });

        const listRes = await rpc('tools/list', {}, { signal });
        tools = Array.isArray(listRes?.tools) ? listRes.tools : [];
        connected = true;
        return getTools();
    }

    /**
     * 执行单个 MCP 工具并返回文本输出
     * @param {string} name
     * @param {Record<string, any>} args
     * @param {AbortSignal} [signal]
     * @returns {Promise<string>}
     */
    async function callTool(name, args, signal) {
        const result = await rpc('tools/call', { name, arguments: args || {} }, { signal });
        if (Array.isArray(result?.content)) {
            return result.content
                .map((/** @type {any} */ item) =>
                    item.type === 'text' ? item.text : JSON.stringify(item)
                )
                .join('\n');
        }
        return typeof result === 'string' ? result : JSON.stringify(result ?? { ok: true });
    }

    return {
        connect,
        callTool,
        getTools,
        isConnected: () => connected,
        close,
    };
}