// chat-view.js

const EDGE_MARGIN = 12;

/**
 * 将远程画布缩放并编码为 JPEG Data URL
 * @param {HTMLCanvasElement | null} canvas
 * @param {number} [maxDim]
 * @returns {string | null}
 */
export function captureCanvasSnapshot(canvas, maxDim = 1280) {
    if (!canvas || !canvas.width || !canvas.height) return null;

    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const targetW = Math.max(1, Math.round(canvas.width * scale));
    const targetH = Math.max(1, Math.round(canvas.height * scale));

    const offscreen = document.createElement('canvas');
    offscreen.width = targetW;
    offscreen.height = targetH;
    const g = offscreen.getContext('2d');
    if (!g) return null;

    g.drawImage(canvas, 0, 0, targetW, targetH);
    try {
        return offscreen.toDataURL('image/jpeg', 0.82);
    } catch (err) {
        console.warn('[Scrmux Agent] Canvas capture failed:', err);
        return null;
    }
}

/**
 * 初始化悬浮对话窗 DOM 与交互绑定
 * @param {{
 *   rootEl: HTMLElement,
 *   signal: AbortSignal,
 *   onSubmit: (prompt: string) => void,
 *   onStop: () => void,
 *   onSyncMcp: () => void,
 *   onClear: () => void,
 *   onClose: () => void,
 * }} options
 */
export function createAgentView(options) {
    const { rootEl: win, signal } = options;

    win.style.cssText = '';
    win.hidden = true;
    win.innerHTML = `
        <div class="scrmux-agent-header">
            <div class="scrmux-agent-title-group">
                <span class="scrmux-agent-title">Scrmux Agent</span>
                <span class="scrmux-agent-mcp-badge" data-mcp-badge>MCP: Disconnected</span>
            </div>
            <div class="scrmux-agent-mini-info" data-mini-info>
                <span class="scrmux-agent-mini-dot"></span>
                <span class="scrmux-agent-mini-text" data-mini-text>MCP: Disconnected</span>
            </div>
            <div class="scrmux-agent-actions">
                <button type="button" class="scrmux-agent-mini-stop" data-mini-stop hidden>Stop</button>
                <button type="button" class="scrmux-agent-icon-btn" data-sync-mcp title="Reconnect & Sync MCP Tools">↻</button>
                <button type="button" class="scrmux-agent-icon-btn" data-clear title="Clear Chat">🗑</button>
                <button type="button" class="scrmux-agent-icon-btn" data-minimize title="Minimize">—</button>
                <button type="button" class="scrmux-agent-icon-btn" data-close title="Close">✕</button>
            </div>
        </div>
        <div class="scrmux-agent-messages" data-messages>
            <div class="scrmux-agent-empty" data-empty>
                Send a message to instruct the Vision Agent.<br/>
                Connected MCP tools will be invoked automatically.
            </div>
        </div>
        <div class="scrmux-agent-footer">
            <div class="scrmux-agent-toolbar">
                <label class="scrmux-agent-screen-toggle">
                    <input type="checkbox" data-attach-screen />
                    <span>Attach Screen</span>
                </label>
                <span class="scrmux-agent-model-tag" data-model-tag></span>
            </div>
            <div class="scrmux-agent-input-row">
                <textarea class="scrmux-agent-input" data-input rows="2" placeholder="Describe what you want to do on screen..."></textarea>
                <button type="button" class="scrmux-agent-send-btn" data-send>Send</button>
            </div>
        </div>`;

    const header = /** @type {HTMLElement} */ (win.querySelector('.scrmux-agent-header'));
    const mcpBadge = /** @type {HTMLElement} */ (win.querySelector('[data-mcp-badge]'));
    const miniTextEl = /** @type {HTMLElement} */ (win.querySelector('[data-mini-text]'));
    const miniStopBtn = /** @type {HTMLButtonElement} */ (win.querySelector('[data-mini-stop]'));
    const syncMcpBtn = /** @type {HTMLButtonElement} */ (win.querySelector('[data-sync-mcp]'));
    const clearBtn = /** @type {HTMLButtonElement} */ (win.querySelector('[data-clear]'));
    const minimizeBtn = /** @type {HTMLButtonElement} */ (win.querySelector('[data-minimize]'));
    const closeBtn = /** @type {HTMLButtonElement} */ (win.querySelector('[data-close]'));
    const messagesBox = /** @type {HTMLElement} */ (win.querySelector('[data-messages]'));
    const emptyHint = /** @type {HTMLElement} */ (win.querySelector('[data-empty]'));
    const attachCheckbox = /** @type {HTMLInputElement} */ (win.querySelector('[data-attach-screen]'));
    const modelTag = /** @type {HTMLElement} */ (win.querySelector('[data-model-tag]'));
    const inputEl = /** @type {HTMLTextAreaElement} */ (win.querySelector('[data-input]'));
    const sendBtn = /** @type {HTMLButtonElement} */ (win.querySelector('[data-send]'));
    let posX = 0;
    let posY = 0;
    let hasCustomPosition = false;
    let isRunning = false;
    let isMinimized = false;
    let mcpStatusText = 'MCP: Disconnected';

    /** @param {string} text */
    function setActivity(text) {
        miniTextEl.textContent = text;
    }

    /** @param {boolean} minimized */
    function setMinimized(minimized) {
        isMinimized = Boolean(minimized);
        win.classList.toggle('is-minimized', isMinimized);
        minimizeBtn.textContent = isMinimized ? '▢' : '—';
        minimizeBtn.title = isMinimized ? 'Expand' : 'Minimize';
        if (!win.hidden) {
            applyPosition(posX, posY);
        }
    }

    miniStopBtn.addEventListener('click', () => options.onStop(), { signal });
    minimizeBtn.addEventListener('click', () => setMinimized(!isMinimized), { signal });

    // 阻止窗体内按键、指针与滚轮穿透到底层画布
    for (const evt of ['keydown', 'keyup', 'keypress', 'pointerdown', 'mousedown', 'touchstart', 'wheel']) {
        win.addEventListener(evt, (e) => e.stopPropagation(), { signal });
    }

    /**
     * @param {number} rawX
     * @param {number} rawY
     */
    function applyPosition(rawX, rawY) {
        const rect = win.getBoundingClientRect();
        const w = rect.width || 410;
        const h = rect.height || 560;
        const maxX = Math.max(EDGE_MARGIN, window.innerWidth - w - EDGE_MARGIN);
        const maxY = Math.max(EDGE_MARGIN, window.innerHeight - h - EDGE_MARGIN);

        posX = Math.round(Math.max(EDGE_MARGIN, Math.min(maxX, rawX)));
        posY = Math.round(Math.max(EDGE_MARGIN, Math.min(maxY, rawY)));
        win.style.transform = `translate3d(${posX}px, ${posY}px, 0)`;
    }

    // 标题栏拖拽
    /** @type {number | null} */
    let dragPointerId = null;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOriginX = 0;
    let dragOriginY = 0;

    header.addEventListener(
        'pointerdown',
        (e) => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (e.button !== 0 || target?.closest('button')) return;
            dragPointerId = e.pointerId;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            dragOriginX = posX;
            dragOriginY = posY;
            win.classList.add('is-interacting');
            header.setPointerCapture(dragPointerId);
        },
        { signal }
    );

    header.addEventListener(
        'pointermove',
        (e) => {
            if (e.pointerId !== dragPointerId) return;
            hasCustomPosition = true;
            applyPosition(dragOriginX + (e.clientX - dragStartX), dragOriginY + (e.clientY - dragStartY));
        },
        { signal }
    );

    /** @param {PointerEvent} e */
    const endDrag = (e) => {
        if (e.pointerId !== dragPointerId) return;
        if (header.hasPointerCapture(dragPointerId)) header.releasePointerCapture(dragPointerId);
        dragPointerId = null;
        win.classList.remove('is-interacting');
    };
    header.addEventListener('pointerup', endDrag, { signal });
    header.addEventListener('pointercancel', endDrag, { signal });

    window.addEventListener(
        'resize',
        () => {
            if (!win.hidden) applyPosition(posX, posY);
        },
        { signal }
    );

    // 按钮与输入事件
    syncMcpBtn.addEventListener('click', () => options.onSyncMcp(), { signal });
    clearBtn.addEventListener('click', () => options.onClear(), { signal });
    closeBtn.addEventListener('click', () => options.onClose(), { signal });

    function submitCurrentInput() {
        if (isRunning) {
            options.onStop();
            return;
        }
        const prompt = inputEl.value.trim();
        if (!prompt) return;
        inputEl.value = '';
        options.onSubmit(prompt);
    }

    sendBtn.addEventListener('click', submitCurrentInput, { signal });
    inputEl.addEventListener(
        'keydown',
        (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                submitCurrentInput();
            }
        },
        { signal }
    );

    function scrollToBottom() {
        messagesBox.scrollTop = messagesBox.scrollHeight;
    }

    return {
        /** @param {boolean} open */
        setOpen(open) {
            win.hidden = !open;
            if (open) {
                if (!hasCustomPosition) {
                    const rect = win.getBoundingClientRect();
                    applyPosition(window.innerWidth - rect.width - 76, (window.innerHeight - rect.height) / 2);
                } else {
                    applyPosition(posX, posY);
                }
                inputEl.focus();
            }
        },

        isOpen: () => !win.hidden,

        /** @param {boolean} running */
        setRunning(running) {
            isRunning = running;
            win.classList.toggle('is-running', running);
            sendBtn.textContent = running ? 'Stop' : 'Send';
            sendBtn.classList.toggle('is-stop', running);
            miniStopBtn.hidden = !running;
            inputEl.disabled = running;
            if (!running) {
                setActivity(mcpStatusText);
                if (!isMinimized) inputEl.focus();
            }
        },

        /**
         * @param {'connecting' | 'connected' | 'error'} state
         * @param {string} text
         */
        setMcpStatus(state, text) {
            mcpStatusText = text;
            mcpBadge.classList.toggle('is-connected', state === 'connected');
            mcpBadge.classList.toggle('is-error', state === 'error');
            mcpBadge.textContent = text;
            if (!isRunning) {
                setActivity(text);
            }
        },

        setActivity,
        setMinimized,

        /** @param {string} text */
        setModelLabel(text) {
            modelTag.textContent = text;
        },

        shouldAttachScreen: () => attachCheckbox.checked,

        clearMessages() {
            messagesBox.replaceChildren(emptyHint);
            emptyHint.hidden = false;
        },

        /**
         * @param {string} text
         * @param {string | null} [imageUrl]
         */
        appendUserMessage(text, imageUrl = null) {
            emptyHint.hidden = true;
            const row = document.createElement('div');
            row.className = 'scrmux-agent-msg scrmux-agent-msg--user';

            const bubble = document.createElement('div');
            bubble.className = 'scrmux-agent-msg-bubble';
            bubble.textContent = text;
            row.appendChild(bubble);

            if (imageUrl) {
                const img = document.createElement('img');
                img.className = 'scrmux-agent-msg-img';
                img.src = imageUrl;
                img.alt = 'Screen snapshot';
                row.appendChild(img);
            }

            messagesBox.appendChild(row);
            scrollToBottom();
        },

        /** @param {string} text */
        appendErrorMessage(text) {
            emptyHint.hidden = true;
            const row = document.createElement('div');
            row.className = 'scrmux-agent-msg scrmux-agent-msg--error';

            const bubble = document.createElement('div');
            bubble.className = 'scrmux-agent-msg-bubble';
            bubble.textContent = text;
            row.appendChild(bubble);

            messagesBox.appendChild(row);
            scrollToBottom();
        },

        createAssistantStream() {
            emptyHint.hidden = true;
            const row = document.createElement('div');
            row.className = 'scrmux-agent-msg scrmux-agent-msg--assistant';

            /** @type {HTMLDetailsElement | null} */
            let thinkingBox = null;
            /** @type {HTMLElement | null} */
            let thinkingSummary = null;
            /** @type {HTMLElement | null} */
            let thinkingBody = null;
            /** @type {HTMLElement | null} */
            let bubble = null;

            let thinkingText = '';
            let replyText = '';
            let mounted = false;

            const ensureMounted = () => {
                if (!mounted) {
                    mounted = true;
                    messagesBox.appendChild(row);
                }
            };

            return {
                /** @param {string} delta */
                appendThinking(delta) {
                    setActivity('💭 Thinking...');
                    if (!delta) return;
                    ensureMounted();
                    if (!thinkingBox) {
                        thinkingBox = document.createElement('details');
                        thinkingBox.className = 'scrmux-agent-thinking is-thinking';
                        thinkingBox.open = true;

                        thinkingSummary = document.createElement('summary');
                        thinkingSummary.className = 'scrmux-agent-thinking-header';
                        thinkingSummary.textContent = '💭 Thinking...';

                        thinkingBody = document.createElement('div');
                        thinkingBody.className = 'scrmux-agent-thinking-body';

                        thinkingBox.append(thinkingSummary, thinkingBody);
                        row.prepend(thinkingBox);
                    }
                    thinkingText += delta;
                    if (thinkingBody) thinkingBody.textContent = thinkingText;
                    scrollToBottom();
                },

                /** @param {string} delta */
                appendText(delta) {
                    setActivity('✍️ Replying...');
                    if (!delta) return;
                    ensureMounted();
                    if (thinkingBox?.classList.contains('is-thinking')) {
                        thinkingBox.classList.remove('is-thinking');
                        if (thinkingSummary) thinkingSummary.textContent = '💭 Thought Process';
                    }
                    if (!bubble) {
                        bubble = document.createElement('div');
                        bubble.className = 'scrmux-agent-msg-bubble is-streaming';
                        row.appendChild(bubble);
                    }
                    replyText += delta;
                    bubble.textContent = replyText;
                    scrollToBottom();
                },

                finish() {
                    if (thinkingBox) {
                        thinkingBox.classList.remove('is-thinking');
                        if (thinkingSummary) thinkingSummary.textContent = '💭 Thought Process';
                    }
                    bubble?.classList.remove('is-streaming');
                },
            };
        },

        /**
         * @param {string} toolName
         * @param {Record<string, any>} argsObj
         */
        createToolCard(toolName, argsObj) {
            setActivity(`⚙ ${toolName}`);
            emptyHint.hidden = true;
            const card = document.createElement('details');
            card.className = 'scrmux-agent-tool-card is-running';

            const summary = document.createElement('summary');
            summary.className = 'scrmux-agent-tool-header';
            summary.textContent = `⚙ ${toolName} — running...`;

            const body = document.createElement('pre');
            body.className = 'scrmux-agent-tool-body';
            body.textContent = `Args:\n${JSON.stringify(argsObj, null, 2)}`;

            card.append(summary, body);
            messagesBox.appendChild(card);
            scrollToBottom();

            return {
                /**
                 * @param {string} outputText
                 * @param {boolean} [isError]
                 */
                finish(outputText, isError = false) {
                    card.classList.remove('is-running');
                    if (isError) card.classList.add('is-error');
                    summary.textContent = `${isError ? '✕' : '✓'} ${toolName}`;
                    body.textContent = `Args:\n${JSON.stringify(argsObj, null, 2)}\n\nResult:\n${outputText}`;
                    scrollToBottom();
                },
            };
        },
    };
}