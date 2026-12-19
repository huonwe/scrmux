// llm-client.js

/**
 * @typedef {{ id: string, name: string, args: Record<string, any> }} ToolCall
 * @typedef {{ role: 'user', text: string, image?: string | null }
 *   | { role: 'assistant', text: string, toolCalls?: ToolCall[] }
 *   | { role: 'tool', toolCallId: string, toolName: string, content: string, isError?: boolean, image?: string | null }
 * } ChatHistoryItem
 */

/**
 * 根据 endpoint URL 后缀识别 API 协议类型
 * @param {string} endpoint
 * @returns {'ollama' | 'openai' | 'claude'}
 */
export function detectApiProvider(endpoint) {
    try {
        const pathname = new URL(endpoint, window.location?.origin || 'http://localhost')
            .pathname.replace(/\/+$/, '');
        if (pathname.endsWith('/messages')) return 'claude';
        if (pathname.endsWith('/chat/completions')) return 'openai';
        if (pathname.endsWith('/api/chat')) return 'ollama';
    } catch (_) {
        const cleanUrl = (endpoint || '').split('?')[0].replace(/\/+$/, '');
        if (cleanUrl.endsWith('/messages')) return 'claude';
        if (cleanUrl.endsWith('/chat/completions')) return 'openai';
        if (cleanUrl.endsWith('/api/chat')) return 'ollama';
    }
    return 'openai';
}

/**
 * @param {string} dataUrl
 * @returns {{ mediaType: string, data: string }}
 */
function parseDataUrl(dataUrl) {
    const match = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl || '');
    if (match) return { mediaType: match[1], data: match[2] };
    return { mediaType: 'image/jpeg', data: dataUrl || '' };
}

/**
 * @param {string | undefined} raw
 * @returns {Record<string, any>}
 */
function safeParseJsonObject(raw) {
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : { value: parsed };
    } catch {
        return { _raw: raw };
    }
}

/**
 * 拆分正文流中的 <think>...</think> 标签
 * @param {(delta: string) => void} onThinking
 * @param {(delta: string) => void} onText
 */
function createThinkTagRouter(onThinking, onText) {
    let inThink = false;
    let pending = '';

    /**
     * @param {string} str
     * @param {string} tag
     */
    function partialSuffixLen(str, tag) {
        const maxLen = Math.min(str.length, tag.length - 1);
        for (let len = maxLen; len > 0; len--) {
            if (str.endsWith(tag.slice(0, len))) return len;
        }
        return 0;
    }

    /**
     * @param {string} chunk
     */
    function push(chunk) {
        if (!chunk) return;
        pending += chunk;

        while (pending.length > 0) {
            if (!inThink) {
                const idx = pending.indexOf('<think>');
                if (idx !== -1) {
                    if (idx > 0) onText(pending.slice(0, idx));
                    pending = pending.slice(idx + 7);
                    inThink = true;
                    continue;
                }
                const hold = partialSuffixLen(pending, '<think>');
                const end = pending.length - hold;
                if (end > 0) {
                    onText(pending.slice(0, end));
                    pending = pending.slice(end);
                }
                break;
            } else {
                const idx = pending.indexOf('</think>');
                if (idx !== -1) {
                    if (idx > 0) onThinking(pending.slice(0, idx));
                    pending = pending.slice(idx + 8);
                    inThink = false;
                    continue;
                }
                const hold = partialSuffixLen(pending, '</think>');
                const end = pending.length - hold;
                if (end > 0) {
                    onThinking(pending.slice(0, end));
                    pending = pending.slice(end);
                }
                break;
            }
        }
    }

    function flush() {
        if (!pending) return;
        if (inThink) onThinking(pending);
        else onText(pending);
        pending = '';
    }

    return { push, flush };
}

/**
 * @param {Response} res
 * @param {(line: string) => void} onLine
 */
async function readResponseLines(res, onLine) {
    if (!res.body) throw new Error('Response body is empty');
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            let newlineIdx;
            while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
                buffer = buffer.slice(newlineIdx + 1);
                onLine(line);
            }
        }
        buffer += decoder.decode();
        if (buffer.trim()) onLine(buffer.replace(/\r$/, ''));
    } finally {
        reader.releaseLock();
    }
}

/**
 * 清理并规范化历史记录：
 * 1. 移除没有对应 tool 响应的未完成 toolCalls
 * 2. 移除没有对应前置 assistant.toolCalls 的孤立 tool 消息
 * @param {ChatHistoryItem[]} history
 * @returns {ChatHistoryItem[]}
 */
function sanitizeHistory(history) {
    /** @type {ChatHistoryItem[]} */
    const cleaned = [];
    let i = 0;

    while (i < history.length) {
        const item = history[i];

        // 丢弃任何孤立的 tool 消息
        if (item.role === 'tool') {
            i++;
            continue;
        }

        if (item.role !== 'assistant' || !Array.isArray(item.toolCalls) || item.toolCalls.length === 0) {
            cleaned.push(item);
            i++;
            continue;
        }

        // 收集紧随该 assistant 消息之后的所有连续 tool 消息
        /** @type {Map<string, Extract<ChatHistoryItem, { role: 'tool' }>>} */
        const toolResponses = new Map();
        let j = i + 1;
        while (j < history.length && history[j].role === 'tool') {
            const toolItem = /** @type {Extract<ChatHistoryItem, { role: 'tool' }>} */ (history[j]);
            toolResponses.set(toolItem.toolCallId, toolItem);
            j++;
        }

        const validToolCalls = item.toolCalls.filter((tc) => toolResponses.has(tc.id));
        if (validToolCalls.length > 0 || item.text) {
            cleaned.push({
                role: 'assistant',
                text: item.text,
                ...(validToolCalls.length > 0 ? { toolCalls: validToolCalls } : {}),
            });
            for (const tc of validToolCalls) {
                const resp = toolResponses.get(tc.id);
                if (resp) cleaned.push(resp);
            }
        }

        i = j;
    }

    return cleaned;
}

/**
 * 构建各协议对应的请求头与请求体
 * @param {'openai' | 'claude' | 'ollama'} provider
 * @param {{ apiKey: string, model: string, systemPrompt: string, history: ChatHistoryItem[], tools: Array<{ name: string, description: string, parameters: Record<string, any> }> }} params
 */
function buildRequestSpec(provider, params) {
    const { apiKey, model, systemPrompt, tools } = params;
    const history = sanitizeHistory(params.history);
    /** @type {Record<string, string>} */
    const headers = { 'Content-Type': 'application/json' };

    if (provider === 'claude') {
        if (apiKey) headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';
        headers['anthropic-dangerous-direct-browser-access'] = 'true';

        /** @type {Array<Record<string, any>>} */
        const messages = [];
        for (const item of history) {
            if (item.role === 'user') {
                /** @type {Array<Record<string, any>>} */
                const content = [];
                if (item.image) {
                    const { mediaType, data } = parseDataUrl(item.image);
                    content.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data } });
                }
                content.push({ type: 'text', text: item.text });
                messages.push({ role: 'user', content });
            } else if (item.role === 'assistant') {
                /** @type {Array<Record<string, any>>} */
                const content = [];
                if (item.text) content.push({ type: 'text', text: item.text });
                if (Array.isArray(item.toolCalls)) {
                    for (const tc of item.toolCalls) {
                        content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.args || {} });
                    }
                }
                if (content.length > 0) messages.push({ role: 'assistant', content });
            } else if (item.role === 'tool') {
                /** @type {Record<string, any>} */
                const block = {
                    type: 'tool_result',
                    tool_use_id: item.toolCallId,
                    ...(item.isError ? { is_error: true } : {}),
                    content: item.image
                        ? [
                              { type: 'text', text: item.content },
                              {
                                  type: 'image',
                                  source: (() => {
                                      const { mediaType, data } = parseDataUrl(item.image);
                                      return { type: 'base64', media_type: mediaType, data };
                                  })(),
                              },
                          ]
                        : item.content,
                };
                const prev = messages[messages.length - 1];
                if (prev?.role === 'user' && Array.isArray(prev.content) && prev.content[0]?.type === 'tool_result') {
                    prev.content.push(block);
                } else {
                    messages.push({ role: 'user', content: [block] });
                }
            }
        }

        return {
            headers,
            payload: {
                model,
                max_tokens: 4096,
                stream: true,
                ...(systemPrompt ? { system: systemPrompt } : {}),
                messages,
                ...(tools.length > 0
                    ? {
                          tools: tools.map((t) => ({
                              name: t.name,
                              description: t.description,
                              input_schema: t.parameters || { type: 'object', properties: {} },
                          })),
                      }
                    : {}),
            },
        };
    }

    if (provider === 'ollama') {
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        /** @type {Array<Record<string, any>>} */
        const messages = [];
        if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });

        /** @type {string[]} */
        let pendingToolImages = [];
        const flushToolImages = () => {
            if (pendingToolImages.length === 0) return;
            messages.push({
                role: 'user',
                content: '[Tool scrmux_direct_screenshot result]',
                images: pendingToolImages.map((imgUrl) => parseDataUrl(imgUrl).data),
            });
            pendingToolImages = [];
        };

        for (const item of history) {
            if (item.role !== 'tool') flushToolImages();

            if (item.role === 'user') {
                messages.push({
                    role: 'user',
                    content: item.text,
                    ...(item.image ? { images: [parseDataUrl(item.image).data] } : {}),
                });
            } else if (item.role === 'assistant') {
                messages.push({
                    role: 'assistant',
                    content: item.text || '',
                    ...(Array.isArray(item.toolCalls) && item.toolCalls.length > 0
                        ? {
                              tool_calls: item.toolCalls.map((tc) => ({
                                  function: { name: tc.name, arguments: tc.args || {} },
                              })),
                          }
                        : {}),
                });
            } else if (item.role === 'tool') {
                messages.push({ role: 'tool', content: item.content });
                if (item.image) pendingToolImages.push(item.image);
            }
        }
        flushToolImages();

        return {
            headers,
            payload: {
                model,
                stream: true,
                messages,
                ...(tools.length > 0
                    ? {
                          tools: tools.map((t) => ({
                              type: 'function',
                              function: { name: t.name, description: t.description, parameters: t.parameters },
                          })),
                      }
                    : {}),
            },
        };
    }

    // OpenAI 兼容格式
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    /** @type {Array<Record<string, any>>} */
    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });

    /** @type {string[]} */
    let pendingToolImages = [];
    const flushToolImages = () => {
        if (pendingToolImages.length === 0) return;
        /** @type {Array<Record<string, any>>} */
        const content = [{ type: 'text', text: '[Tool scrmux_direct_screenshot result]' }];
        for (const imgUrl of pendingToolImages) {
            content.push({ type: 'image_url', image_url: { url: imgUrl } });
        }
        messages.push({ role: 'user', content });
        pendingToolImages = [];
    };

    for (const item of history) {
        if (item.role !== 'tool') flushToolImages();

        if (item.role === 'user') {
            messages.push({
                role: 'user',
                content: item.image
                    ? [
                          { type: 'text', text: item.text },
                          { type: 'image_url', image_url: { url: item.image } },
                      ]
                    : item.text,
            });
        } else if (item.role === 'assistant') {
            messages.push({
                role: 'assistant',
                content: item.text || null,
                ...(Array.isArray(item.toolCalls) && item.toolCalls.length > 0
                    ? {
                          tool_calls: item.toolCalls.map((tc) => ({
                              id: tc.id,
                              type: 'function',
                              function: { name: tc.name, arguments: JSON.stringify(tc.args || {}) },
                          })),
                      }
                    : {}),
            });
        } else if (item.role === 'tool') {
            messages.push({ role: 'tool', tool_call_id: item.toolCallId, content: item.content });
            if (item.image) pendingToolImages.push(item.image);
        }
    }
    flushToolImages();

    return {
        headers,
        payload: {
            model,
            stream: true,
            messages,
            ...(tools.length > 0
                ? {
                      tools: tools.map((t) => ({
                          type: 'function',
                          function: { name: t.name, description: t.description, parameters: t.parameters },
                      })),
                      tool_choice: 'auto',
                  }
                : {}),
        },
    };
}

/**
 * 流式调用多模态大模型（支持 OpenAI / Claude / Ollama）
 * @param {{
 *   endpoint: string,
 *   apiKey: string,
 *   model: string,
 *   systemPrompt: string,
 *   history: ChatHistoryItem[],
 *   tools: Array<{ name: string, description: string, parameters: Record<string, any> }>,
 *   signal?: AbortSignal
 * }} params
 * @param {{ onThinking?: (delta: string) => void, onText?: (delta: string) => void }} [callbacks]
 * @returns {Promise<{ text: string, toolCalls: ToolCall[] }>}
 */
export async function streamVisionLLM(params, callbacks = {}) {
    if (!params.endpoint) {
        throw new Error('Vision LLM endpoint is not configured');
    }

    const provider = detectApiProvider(params.endpoint);
    const { headers, payload } = buildRequestSpec(provider, params);

    const res = await fetch(params.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: params.signal,
    });

    if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`[${provider}] HTTP ${res.status}: ${errBody || res.statusText}`);
    }

    let finalText = '';
    const router = createThinkTagRouter(
        (delta) => callbacks.onThinking?.(delta),
        (delta) => {
            finalText += delta;
            callbacks.onText?.(delta);
        }
    );

    if (provider === 'claude') {
        /** @type {Map<number, { id: string, name: string, argsText: string }>} */
        const toolBlocks = new Map();

        await readResponseLines(res, (line) => {
            if (!line.startsWith('data:')) return;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') return;
            /** @type {any} */
            let evt;
            try {
                evt = JSON.parse(dataStr);
            } catch {
                return;
            }
            if (evt.type === 'error') throw new Error(evt.error?.message || JSON.stringify(evt.error));

            if (evt.type === 'content_block_start') {
                const block = evt.content_block || {};
                if (block.type === 'tool_use') {
                    toolBlocks.set(Number(evt.index), {
                        id: block.id || `claude_tc_${Date.now()}_${evt.index}`,
                        name: block.name || 'unknown_tool',
                        argsText: '',
                    });
                } else if (block.type === 'thinking' && block.thinking) {
                    callbacks.onThinking?.(block.thinking);
                } else if (block.type === 'text' && block.text) {
                    router.push(block.text);
                }
            } else if (evt.type === 'content_block_delta') {
                const delta = evt.delta || {};
                if (delta.type === 'text_delta' && delta.text) router.push(delta.text);
                else if (delta.type === 'thinking_delta' && delta.thinking) callbacks.onThinking?.(delta.thinking);
                else if (delta.type === 'input_json_delta' && delta.partial_json) {
                    const target = toolBlocks.get(Number(evt.index));
                    if (target) target.argsText += delta.partial_json;
                }
            }
        });

        router.flush();
        const toolCalls = Array.from(toolBlocks.values()).map((b) => ({
            id: b.id,
            name: b.name,
            args: safeParseJsonObject(b.argsText),
        }));
        return { text: finalText.trim(), toolCalls };
    }

    if (provider === 'ollama') {
        /** @type {ToolCall[]} */
        const toolCalls = [];

        await readResponseLines(res, (line) => {
            const trimmed = line.trim();
            if (!trimmed) return;
            /** @type {any} */
            let chunk;
            try {
                chunk = JSON.parse(trimmed);
            } catch {
                return;
            }
            if (chunk.error) throw new Error(chunk.error);

            const msg = chunk.message || {};
            if (typeof msg.thinking === 'string' && msg.thinking) callbacks.onThinking?.(msg.thinking);
            if (typeof msg.content === 'string' && msg.content) router.push(msg.content);
            if (Array.isArray(msg.tool_calls)) {
                msg.tool_calls.forEach((/** @type {any} */ tc, /** @type {number} */ idx) => {
                    toolCalls.push({
                        id: tc.id || `ollama_tc_${Date.now()}_${toolCalls.length + idx}`,
                        name: tc.function?.name || 'unknown_tool',
                        args:
                            typeof tc.function?.arguments === 'string'
                                ? safeParseJsonObject(tc.function.arguments)
                                : tc.function?.arguments || {},
                    });
                });
            }
        });

        router.flush();
        return { text: finalText.trim(), toolCalls };
    }

    // OpenAI 兼容 SSE 流
    /** @type {Map<number, { id: string, name: string, argsText: string }>} */
    const openAIToolMap = new Map();

    await readResponseLines(res, (line) => {
        if (!line.startsWith('data:')) return;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return;
        /** @type {any} */
        let chunk;
        try {
            chunk = JSON.parse(dataStr);
        } catch {
            return;
        }
        if (chunk.error) throw new Error(chunk.error.message || JSON.stringify(chunk.error));

        const delta = chunk.choices?.[0]?.delta || {};
        const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoningDelta === 'string' && reasoningDelta) callbacks.onThinking?.(reasoningDelta);
        if (typeof delta.content === 'string' && delta.content) router.push(delta.content);

        if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
                const idx = Number(tc.index ?? 0);
                let entry = openAIToolMap.get(idx);
                if (!entry) {
                    entry = { id: tc.id || `call_${Date.now()}_${idx}`, name: '', argsText: '' };
                    openAIToolMap.set(idx, entry);
                }
                if (tc.id) entry.id = tc.id;
                if (tc.function?.name) entry.name += tc.function.name;
                if (tc.function?.arguments) entry.argsText += tc.function.arguments;
            }
        }
    });

    router.flush();
    const toolCalls = Array.from(openAIToolMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, entry]) => ({
            id: entry.id,
            name: entry.name || 'unknown_tool',
            args: safeParseJsonObject(entry.argsText),
        }));

    return { text: finalText.trim(), toolCalls };
}