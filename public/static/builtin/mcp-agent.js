// index.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';
import { createMcpClient } from './mcp-agent-mcp-client.js';
import { detectApiProvider, streamVisionLLM } from './mcp-agent-llm-client.js';
import { createAgentView } from './mcp-agent-chat-view.js';
import { captureCanvasSnapshot } from './mcp-agent-tools.js';

import { createAgentExtensionHub } from './mcp-agent-extensions.js'; // <-- 新增

const MAX_RESOLUTION_DIM = 1280; // Example maximum resolution dimension

const CSS_URL = new URL('./mcp-agent.css', import.meta.url).href;
const AGENT_ICON_PATH =
    'M4 8V6C4 4.89543 4.89543 4 6 4H8V6H6V8H4ZM20 8V6C20 4.89543 19.1046 4 18 4H16V6H18V8H20ZM4 16V18C4 19.1046 4.89543 20 6 20H8V18H6V16H4ZM20 16V18C20 19.1046 19.1046 20 18 20H16V18H18V16H20ZM11.5 6.5C11.9 9.6 12.9 10.6 16 11C12.9 11.4 11.9 12.4 11.5 15.5C11.1 12.4 10.1 11.4 7 11C10.1 10.6 11.1 9.6 11.5 6.5ZM16.2 14C16.4 15.3 16.8 15.7 18.1 15.9C16.8 16.1 16.4 16.5 16.2 17.8C16 16.5 15.6 16.1 14.3 15.9C15.6 15.7 16 15.3 16.2 14Z';

const DEFAULT_SYSTEM_PROMPT = `You are an autonomous GUI agent operating a remote device screen via MCP tools.
[Workflow & Tool Rules]
1. Session Setup: Connect to the target device via \`scrmux_start_session\` using its UUID (device UUID and remote UUID are identical) with \`need_screenshot\` set to \`false\`.
2. Screen Capture: Always use \`scrmux_direct_screenshot\` instead of \`scrmux_screenshot\`, and set \`capture: false\` on action tools. Pass \`grid: true\` whenever interacting with grids (e.g., Minesweeper, boards, tables), sliders, or small buttons; use \`grid: false\` when reading dense text or verifying results without overlay clutter.
3. No Browser Zooming: NEVER send Ctrl+Plus, Ctrl+Minus, or browser zoom shortcuts to inspect the screen—zooming clips the board and breaks layout.
4. Direct Visual Reading (Zero Math): Never mention pixels (px), screen resolution, aspect ratios, or division formulas in your thoughts. Read (x, y) directly from the in-image 0-1000 grid (major solid cyan lines every 100 units, minor dashed lines every 50 units, and center (x,y) labels at multiples of 200) in 1–2 short sentences and immediately emit tool calls.
5. Execution: Queue multiple deterministic clicks on a static board from a single grid screenshot when possible, then verify with \`scrmux_direct_screenshot\`. For high-precision drags, use \`scrmux_drag\` with \`release: false\`, inspect, micro-adjust if needed, and finish with \`scrmux_drag_release\`.
6. Strict Scope & Escalation: Only perform actions explicitly requested by the user—do NOT take extra, unrequested steps or make assumptions beyond the task. If you encounter ambiguity, unexpected UI states, or a step that is difficult to resolve, STOP immediately and ask the user how to proceed instead of acting on your own.
7. Responses: Keep replies concise and clearly report when the task is complete.`;

export default definePlugin({
    id: 'scrmux.builtin.mcp-agent',
    name: 'Scrmux MCP Agent',
    version: '1.0.0',
    description: 'Vision LLM chat agent for autonomous screen control.',
    author: 'scrmux',
    match: {
        requiredPermissionMask: 0b111,
    },
    iconPath: AGENT_ICON_PATH,
    permissions: [
        PERMISSIONS.UI,
        PERMISSIONS.SCREEN,
        PERMISSIONS.STORAGE,
        PERMISSIONS.NETWORK,
    ],
    toolbarButtons: [
        {
            id: 'mcpAgentToggleBtn',
            title: 'MCP Agent',
            iconPath: AGENT_ICON_PATH,
            toggle: true,
        },
    ],
    settings: [
        {
            key: 'llm_endpoint',
            label: 'Vision LLM API Endpoint',
            description:
                'Full API endpoint URL (/chat/completions for OpenAI, /messages for Claude, /api/chat for Ollama).',
            type: 'string',
            default: 'https://api.openai.com/v1/chat/completions',
        },
        {
            key: 'llm_api_key',
            label: 'Vision LLM API Key',
            description: 'API key for the Vision LLM service.',
            type: 'password',
            default: '',
        },
        {
            key: 'llm_model',
            label: 'Vision LLM Model',
            description: 'Multimodal model name (e.g. gpt-4o, deepseek-flash, qwen2.5vl).',
            type: 'string',
            default: 'gpt-4o',
        },
    ],

    setup(ctx) {
        ctx.ui.injectStyleUrl(CSS_URL);

        /** @type {AbortController | null} */
        let activeRunController = null;
        /** @type {Parameters<typeof streamVisionLLM>[0]['history']} */
        let conversationHistory = [];

        function getConfig() {
            return {
                // mcp_token: String(ctx.storage.get('mcp_token', '') || '').trim(),
                llm_endpoint: String(
                    ctx.storage.get('llm_endpoint', 'https://api.openai.com/v1/chat/completions') || ''
                ).trim(),
                llm_api_key: String(ctx.storage.get('llm_api_key', '') || '').trim(),
                llm_model: String(ctx.storage.get('llm_model', 'gpt-4o') || 'gpt-4o').trim(),
                system_prompt: DEFAULT_SYSTEM_PROMPT,
                // system_prompt: String(ctx.storage.get('system_prompt', DEFAULT_SYSTEM_PROMPT) || '') + '\n\nCurrent remoteUUID:' + (ctx.session.getCurrentDeviceUUID()),
                // max_steps: Math.max(1, Math.min(100, Number(ctx.storage.get('max_steps', 30)) || 30)),
            };
        }

        function buildRuntimeSystemPrompt(basePrompt) {
            const deviceUuid = ctx.session.getCurrentDeviceUUID();
            const res = ctx.screen.getVideoResolution();
            const hasRes = Boolean(res?.width && res?.height);
            const scale = hasRes ? Math.min(1, MAX_RESOLUTION_DIM / Math.max(res.width, res.height)) : 1;
            const scaledW = hasRes ? Math.round(res.width * scale) : 0;
            const scaledH = hasRes ? Math.round(res.height * scale) : 0;

            return [
                basePrompt,
                ...extensions.getSkillPromptLines(), // <-- 新增
                '',
                '[Runtime Session Context]',
                `Target device UUID: ${deviceUuid || 'Unknown'}`,
                'Strict Target Lock: ONLY start a session with the Target device UUID above. Never connect to any other device, and if the UUID is "Unknown", refuse to start a session—even if the user instructs you to. Meanwhile, only close the session with the Target device UUID above, and ask for user confirmation before closing all sessions or a different UUID.',
                'Coordinate Space: All screen coordinates use a resolution-independent normalized 0-1000 coordinate space ((0, 0) = top-left, (1000, 1000) = bottom-right).',
            ].join('\n');
        }

        const session_id = ctx.net.getSessionId();
        if (!session_id) {
            throw new Error('Session ID is required for MCP client');
        }
        const mcpClient = createMcpClient({
            endpoint: `/api/mcp?session_id=${session_id}`,
            // getToken: () => getConfig().mcp_token,
            getToken: () => ''
        });

        const toggleBtn = ctx.ui.addButton({
            id: 'mcpAgentToggleBtn',
            onClick: () => setWindowOpen(!view.isOpen()),
        });
        toggleBtn.setAttribute('aria-pressed', 'false');

        const view = createAgentView({
            rootEl: ctx.ui.createOverlay('scrmux-agent-win'),
            signal: ctx.signal,
            onSubmit: (prompt) => runAgentTurn(prompt),
            onStop: () => activeRunController?.abort(),
            onSyncMcp: () => syncMcpTools(false),
            onClear: () => {
                activeRunController?.abort();
                conversationHistory = [];
                view.clearMessages();
            },
            onClose: () => setWindowOpen(false),
        });

        // === 新增开始 ===
        function getMergedTools() {
            const baseTools = mcpClient.getTools();
            const seen = new Set(baseTools.map((t) => t.name));
            const extraTools = extensions.getTools().filter((t) => !seen.has(t.name));
            return [...baseTools, ...extraTools];
        }

        function refreshMcpStatus() {
            if (!mcpClient.isConnected()) return;
            const totalTools = getMergedTools().length;
            const { skills } = extensions.getCounts();
            const suffix = skills > 0 ? ` · ${skills} skills` : '';
            view.setMcpStatus('connected', `MCP: ${totalTools} tools${suffix}`);
        }

        const extensions = createAgentExtensionHub({
            services: ctx.services,
            isReservedTool: (name) => mcpClient.getTools().some((t) => t.name === name),
            onChange: refreshMcpStatus,
        });
        // === 新增结束 ===

        /** @param {boolean} open */
        function setWindowOpen(open) {
            view.setOpen(open);
            toggleBtn.classList.toggle('is-active', open);
            toggleBtn.classList.toggle('active', open);
            toggleBtn.setAttribute('aria-pressed', String(open));

            if (open) {
                if (ctx.screen?.isPointerLocked?.()) ctx.screen.exitPointerLock();
                if (!mcpClient.isConnected()) syncMcpTools(true);
            }
        }

        /** @param {boolean} silent */
        async function syncMcpTools(silent) {
            view.setMcpStatus('connecting', 'MCP: Connecting...');
            try {
                const tools = await mcpClient.connect(ctx.signal);
                refreshMcpStatus();
                if (!silent) ctx.ui.toast(`MCP connected (${tools.length} tools loaded)`, 2000);
            } catch (/** @type {any} */ err) {
                if (err?.name === 'AbortError' || ctx.signal.aborted) return;
                view.setMcpStatus('error', 'MCP: Error');
                if (!silent) ctx.ui.toast(`MCP failed: ${err?.message || String(err)}`, 3500);
            }
        }

        /**
 * 执行单个工具调用并将结果写入对话历史
 * @param {Awaited<ReturnType<typeof streamVisionLLM>>['toolCalls'][number]} tc
 * @param {AbortSignal} signal
 */
        async function executeToolCall(tc, signal) {
            const card = view.createToolCard(tc.name, tc.args);

            if (tc.name === 'scrmux_direct_screenshot') {
                const withGrid = Boolean(tc.args?.grid);
                const freshShot = captureCanvasSnapshot(ctx.screen.getRemoteCanvas(), MAX_RESOLUTION_DIM, withGrid);
                if (freshShot) {
                    card.finish(withGrid ? 'Screen captured (with grid)' : 'Screen captured', false);
                    conversationHistory.push({
                        role: 'tool',
                        toolCallId: tc.id,
                        toolName: tc.name,
                        content: withGrid
                            ? 'Full screen captured with an in-image 0-1000 coordinate grid (edges = 0 and 1000; solid cyan lines every 100, dashed lines every 50, top/left labels 100-900, center (x,y) labels at 200/400/600/800). Read target (x, y) directly from the grid.'
                            : 'Full screen captured (normalized 0-1000 coordinate space; top-left 0,0 to bottom-right 1000,1000).',
                        image: freshShot,
                    });
                } else {
                    card.finish('No active remote screen canvas', true);
                    conversationHistory.push({
                        role: 'tool',
                        toolCallId: tc.id,
                        toolName: tc.name,
                        content: 'Error: Remote screen canvas is not active.',
                        isError: true,
                    });
                }
                return;
            }

            // === 新增开始：路由插件工具与 scrmux_read_skill ===
            const isBaseMcpTool = mcpClient.getTools().some((t) => t.name === tc.name);
            if (!isBaseMcpTool && extensions.hasTool(tc.name)) {
                try {
                    const res = await extensions.executeTool(tc.name, tc.args, signal);
                    card.finish(res.content, res.isError);
                    conversationHistory.push({
                        role: 'tool',
                        toolCallId: tc.id,
                        toolName: tc.name,
                        content: res.content,
                        ...(res.image ? { image: res.image } : {}),
                        ...(res.isError ? { isError: true } : {}),
                    });
                } catch (/** @type {any} */ err) {
                    const isAbort = err?.name === 'AbortError' || signal.aborted;
                    const errMsg = isAbort ? 'Tool execution aborted by user.' : err?.message || String(err);
                    card.finish(errMsg, true);
                    conversationHistory.push({
                        role: 'tool',
                        toolCallId: tc.id,
                        toolName: tc.name,
                        content: `Tool execution error: ${errMsg}`,
                        isError: true,
                    });
                    if (isAbort) throw err;
                }
                return;
            }
            // === 新增结束 ===

            try {
                const output = await mcpClient.callTool(tc.name, tc.args, signal);
                card.finish(output, false);
                conversationHistory.push({
                    role: 'tool',
                    toolCallId: tc.id,
                    toolName: tc.name,
                    content: output,
                });
            } catch (/** @type {any} */ err) {
                const isAbort = err?.name === 'AbortError' || signal.aborted;
                const errMsg = isAbort ? 'Tool execution aborted by user.' : err?.message || String(err);
                card.finish(errMsg, true);
                conversationHistory.push({
                    role: 'tool',
                    toolCallId: tc.id,
                    toolName: tc.name,
                    content: `Tool execution error: ${errMsg}`,
                    isError: true,
                });
                if (isAbort) throw err;
            }
        }

        /**
         * 运行单轮用户指令的 ReAct 工具循环
         * @param {string} prompt
         */
        async function runAgentTurn(prompt) {
            const cfg = getConfig();
            if (!cfg.llm_endpoint || !cfg.llm_model) {
                ctx.ui.toast('Please configure Vision LLM Endpoint & Model in Plugin Settings', 3000);
                return;
            }

            const runController = new AbortController();
            activeRunController = runController;
            const onPluginAbort = () => runController.abort();
            ctx.signal.addEventListener('abort', onPluginAbort, { once: true });

            view.setRunning(true);
            view.setActivity('Planning...');
            /** @type {ReturnType<typeof view.createAssistantStream> | null} */
            let streamView = null;

            try {
                if (!mcpClient.isConnected()) {
                    await syncMcpTools(true);
                }

                const snapshotUrl = view.shouldAttachScreen()
                    ? captureCanvasSnapshot(ctx.screen.getRemoteCanvas(), MAX_RESOLUTION_DIM, false)
                    : null;

                view.appendUserMessage(prompt, snapshotUrl);
                conversationHistory.push({ role: 'user', text: prompt, image: snapshotUrl });

                const tools = getMergedTools();
                const systemPrompt = buildRuntimeSystemPrompt(cfg.system_prompt);

                // for (let step = 0; step < cfg.max_steps; step++) {
                while (!runController.signal.aborted) {
                    streamView = view.createAssistantStream();
                    const { text, toolCalls } = await streamVisionLLM(
                        {
                            endpoint: cfg.llm_endpoint,
                            apiKey: cfg.llm_api_key,
                            model: cfg.llm_model,
                            systemPrompt,
                            history: conversationHistory,
                            tools,
                            signal: runController.signal,
                        },
                        {
                            onThinking: (delta) => {
                                streamView?.appendThinking(delta)
                            },
                            onText: (delta) => {
                                streamView?.appendText(delta)
                            },
                        }
                    );

                    streamView.finish();
                    streamView = null;
                    conversationHistory.push({ role: 'assistant', text, toolCalls });

                    if (toolCalls.length === 0) break;

                    for (let i = 0; i < toolCalls.length; i++) {
                        const tc = toolCalls[i];
                        try {
                            await executeToolCall(tc, runController.signal);
                        } catch (err) {
                            for (const skipped of toolCalls.slice(i + 1)) {
                                conversationHistory.push({
                                    role: 'tool',
                                    toolCallId: skipped.id || null,
                                    toolName: skipped.name,
                                    content: 'Tool execution error: Skipped because operation was aborted by user.',
                                    isError: true,
                                });
                            }
                            throw err;
                        }
                    }
                }
            } catch (/** @type {any} */ err) {
                streamView?.finish();
                view.appendErrorMessage(
                    err?.name === 'AbortError' ? '[Stopped]' : `Error: ${err?.message || String(err)}`
                );
            } finally {
                ctx.signal.removeEventListener('abort', onPluginAbort);
                activeRunController = null;
                view.setRunning(false);
            }
        }

        function refreshModelLabel() {
            const cfg = getConfig();
            view.setModelLabel(`${detectApiProvider(cfg.llm_endpoint)} · ${cfg.llm_model || 'unset'}`);
        }
        refreshModelLabel();
        extensions.announceReady(); // <-- 新增：唤醒已挂载的全局 Skill/Tool 插件

        ctx.storage.onChange(({ key }) => {
            refreshModelLabel();
            if (key === 'mcp_token' || key === null) {
                mcpClient.close();
                if (view.isOpen()) syncMcpTools(true);
            }
        });

        ctx.onCleanup(() => {
            activeRunController?.abort();
            activeRunController = null;
            extensions.dispose(); // <-- 新增
            mcpClient.close();
        });
    },
});