// /static/sdk/index.js
import {
    getRemoteCanvas,
    getSrCanvas,
    getInputSurface,
    getCanvasContainer,
    ShowToast,
    RequestPointerLock,
    ExitPointerLock,
    PointerLocked,
    RequestFullScreen,
    syncInputSurfaceBounds,
} from '../screen.js';
import {
    SendPacket,
    GetSessionID,
    GetCurrentProtocol,
    RemoteCapabilities,
    CurrentVideoResolution,
    GetSessionConfigValue,
    GetCurrentDeviceUUID,
    GetControlWebSocket,
    StreamWorker,
} from '../connection.js';
import { NormalizeCoords } from './coordinate.js';
import { i18n } from '../i18n.js';

import { GetPeerConnection } from '../connection-webrtc.js';

import { toolbarManager } from './toolbar-manager.js';
// =========================================================================
// 1. 公开协议常量与辅助函数
// =========================================================================

export const SDK_VERSION = '1.0.0';

export const PACKET_TYPE = Object.freeze({
    KEYBOARD: 0x00, // 与 keyboard.js 中的 TYPE_KEY = 0x00 对齐
    MOUSE: 0x01,
    TOUCH: 0x02,
    SCROLL: 0x03,
    GET_CLIPBOARD: 0x08,
    SET_CLIPBOARD: 0x09,
    ROTATE: 0x0b,
    GAMEPAD: 0x11,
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

export const PERMISSIONS = Object.freeze({
    SYSTEM: 'system',
    INPUT_MOUSE: 'input:mouse',
    INPUT_KEYBOARD: 'input:keyboard',
    INPUT_TOUCH: 'input:touch',
    INPUT_GAMEPAD: 'input:gamepad',
    CLIPBOARD_READ: 'clipboard:read',
    CLIPBOARD_WRITE: 'clipboard:write',
    NET_CUSTOM: 'net:custom',
    NET_RAW: 'net:raw',
    SCREEN_READ: 'screen:read',
    UI_TOOLBAR: 'ui:toolbar',
    UI_TOOLBAR_LAYOUT: 'ui:toolbar-layout',
    UI_OVERLAY: 'ui:overlay',
    STORAGE: 'storage',
});

const VALID_PERMISSION_SET = new Set(Object.values(PERMISSIONS));

export class PluginPermissionError extends Error {
    constructor(pluginId, permission, action) {
        super(`[scrmux/sdk] Plugin "${pluginId}" lacks permission "${permission}" required for ${action}`);
        this.name = 'PluginPermissionError';
        this.pluginId = pluginId;
        this.permission = permission;
    }
}

/**
 * 社区插件声明入口（提供运行时校验与 IDE 类型推导）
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
    const permissions = Array.isArray(definition.permissions) ? definition.permissions : [];
    for (const perm of permissions) {
        if (!VALID_PERMISSION_SET.has(perm)) {
            console.warn(`[scrmux/sdk] Plugin "${definition.id}" declared unknown permission: "${perm}"`);
        }
    }
    return Object.freeze({
        ...definition,
    });
}

// =========================================================================
// 2. 互斥输入模式仲裁器（解决 Trackpad / Touch / Gamepad 抢占事件冲突）
// =========================================================================

export class InputSlotManager {
    constructor() {
        // slotName -> { activeModeId: string | null, modes: Map<string, ModeEntry>, listeners: Set<Function> }
        this.slots = new Map();
    }

    #ensureSlot(slotName) {
        if (!this.slots.has(slotName)) {
            this.slots.set(slotName, {
                activeModeId: null,
                modes: new Map(),
                listeners: new Set(),
            });
        }
        return this.slots.get(slotName);
    }

    registerMode(pluginId, slotName, modeId, callbacks = {}) {
        const slot = this.#ensureSlot(slotName);
        const fullId = `${pluginId}:${modeId}`;
        if (slot.modes.has(fullId)) {
            throw new Error(`[scrmux/sdk] Input mode "${fullId}" is already registered in slot "${slotName}".`);
        }

        const entry = {
            fullId,
            pluginId,
            modeId,
            onActivate: callbacks.onActivate || (() => { }),
            onDeactivate: callbacks.onDeactivate || (() => { }),
        };
        slot.modes.set(fullId, entry);

        const activate = () => {
            if (slot.activeModeId === fullId) return true;
            if (slot.activeModeId) {
                const prev = slot.modes.get(slot.activeModeId);
                slot.activeModeId = null;
                try {
                    prev?.onDeactivate();
                } catch (err) {
                    console.error(`[scrmux/sdk] Error deactivating mode "${prev?.fullId}":`, err);
                }
            }
            slot.activeModeId = fullId;
            try {
                entry.onActivate();
            } catch (err) {
                slot.activeModeId = null;
                console.error(`[scrmux/sdk] Error activating mode "${fullId}":`, err);
                return false;
            }
            this.#notify(slotName, fullId);
            return true;
        };

        const deactivate = () => {
            if (slot.activeModeId !== fullId) return;
            slot.activeModeId = null;
            try {
                entry.onDeactivate();
            } catch (err) {
                console.error(`[scrmux/sdk] Error deactivating mode "${fullId}":`, err);
            }
            this.#notify(slotName, null);
        };

        const toggle = () => {
            if (slot.activeModeId === fullId) {
                deactivate();
                return false;
            }
            return activate();
        };

        const isActive = () => slot.activeModeId === fullId;

        const dispose = () => {
            deactivate();
            slot.modes.delete(fullId);
        };

        return Object.freeze({ activate, deactivate, toggle, isActive, dispose });
    }

    getActiveMode(slotName = 'pointer') {
        return this.slots.get(slotName)?.activeModeId ?? null;
    }

    onSlotChange(slotName, listener, signal) {
        const slot = this.#ensureSlot(slotName);
        slot.listeners.add(listener);
        if (signal) {
            signal.addEventListener('abort', () => slot.listeners.delete(listener), { once: true });
        }
        return () => slot.listeners.delete(listener);
    }

    unregisterPlugin(pluginId) {
        for (const [slotName, slot] of this.slots.entries()) {
            for (const [fullId, entry] of Array.from(slot.modes.entries())) {
                if (entry.pluginId === pluginId) {
                    if (slot.activeModeId === fullId) {
                        slot.activeModeId = null;
                        try {
                            entry.onDeactivate();
                        } catch (err) {
                            console.error(`[scrmux/sdk] Error deactivating mode "${fullId}":`, err);
                        }
                        this.#notify(slotName, null);
                    }
                    slot.modes.delete(fullId);
                }
            }
        }
    }

    clear() {
        for (const [slotName, slot] of this.slots.entries()) {
            if (slot.activeModeId) {
                const active = slot.modes.get(slot.activeModeId);
                slot.activeModeId = null;
                try {
                    active?.onDeactivate();
                } catch {
                    // ignore
                }
                this.#notify(slotName, null);
            }
            slot.modes.clear();
        }
        this.slots.clear();
    }

    #notify(slotName, activeFullId) {
        const slot = this.slots.get(slotName);
        if (!slot) return;
        for (const fn of Array.from(slot.listeners)) {
            try {
                fn(activeFullId);
            } catch (err) {
                console.error('[scrmux/sdk] Slot change listener error:', err);
            }
        }
    }
}

// =========================================================================
// 3. 跨插件服务与事件总线（解耦 keyboard / trackpad / clipboard 等）
// =========================================================================

export class ServiceBus {
    constructor() {
        // serviceName -> { pluginId: string, handler: Function }
        this.services = new Map();
        // eventName -> Set<Function>
        this.events = new Map();
    }

    register(pluginId, serviceName, handler) {
        if (typeof handler !== 'function') {
            throw new TypeError(`[scrmux/sdk] Service "${serviceName}" handler must be a function.`);
        }
        const existing = this.services.get(serviceName);
        if (existing && existing.pluginId !== pluginId) {
            throw new Error(
                `[scrmux/sdk] Service "${serviceName}" is already provided by "${existing.pluginId}".`
            );
        }
        this.services.set(serviceName, { pluginId, handler });
        return () => this.unregister(pluginId, serviceName);
    }

    unregister(pluginId, serviceName) {
        const existing = this.services.get(serviceName);
        if (existing && existing.pluginId === pluginId) {
            this.services.delete(serviceName);
        }
    }

    unregisterAllByPlugin(pluginId) {
        for (const [name, entry] of Array.from(this.services.entries())) {
            if (entry.pluginId === pluginId) {
                this.services.delete(name);
            }
        }
    }

    clear() {
        this.services.clear();
        this.events.clear();
    }

    has(serviceName) {
        return this.services.has(serviceName);
    }

    /**
     * 宽松调用：若提供方插件未安装或未启用，返回 undefined 而非抛错
     */
    invoke(serviceName, ...args) {
        const entry = this.services.get(serviceName);
        if (!entry) return undefined;
        return entry.handler(...args);
    }

    /**
     * 严格调用：若服务不存在则抛出异常
     */
    invokeStrict(serviceName, ...args) {
        const entry = this.services.get(serviceName);
        if (!entry) {
            throw new Error(`[scrmux/sdk] Required service "${serviceName}" is unavailable.`);
        }
        return entry.handler(...args);
    }

    emit(eventName, payload) {
        const listeners = this.events.get(eventName);
        if (!listeners) return;
        for (const fn of Array.from(listeners)) {
            try {
                fn(payload);
            } catch (err) {
                console.error(`[scrmux/sdk] Event listener error on "${eventName}":`, err);
            }
        }
    }

    on(eventName, listener, signal) {
        if (!this.events.has(eventName)) {
            this.events.set(eventName, new Set());
        }
        const set = this.events.get(eventName);
        set.add(listener);
        const off = () => set.delete(listener);
        if (signal) {
            signal.addEventListener('abort', off, { once: true });
        }
        return off;
    }
}

// =========================================================================
// 4. 受控上下文工厂（仅供 PluginManager 内部调用）
// =========================================================================

/** @internal */
export function __createPluginContext(plugin, runtime) {
    const {
        signal,
        onCleanup,
        trackElement,
        registerPacketHandler,
        inputSlotManager,
        serviceBus,
        getSessionState,
        getRemoteStats,
        onSessionStateChange,
        storageBackend,
        registerConfigurator,
    } = runtime;

    const textEncoder = new TextEncoder();

    const pluginId = plugin.id;
    const granted = new Set(plugin.permissions || []);

    const requirePerm = (perm, action) => {
        if (!granted.has(perm)) {
            throw new PluginPermissionError(pluginId, perm, action);
        }
    };

    // --- 4.1 屏幕与画布能力 ---
    const screen = Object.freeze({
        getRemoteCanvas() {
            requirePerm(PERMISSIONS.SCREEN_READ, 'screen.getRemoteCanvas()');
            return getRemoteCanvas();
        },
        getSrCanvas() {
            requirePerm(PERMISSIONS.SCREEN_READ, 'screen.getSrCanvas()');
            return getSrCanvas();
        },
        getInputSurface() {
            if (!granted.has(PERMISSIONS.INPUT_MOUSE) && !granted.has(PERMISSIONS.INPUT_TOUCH)) {
                requirePerm(PERMISSIONS.INPUT_MOUSE, 'screen.getInputSurface()');
            }
            return getInputSurface();
        },
        getContainer() {
            return getCanvasContainer();
        },
        normalizeCoords(clientX, clientY) {
            return NormalizeCoords(clientX, clientY);
        },
        getVideoResolution() {
            return CurrentVideoResolution();
        },
        requestFullscreen() {
            RequestFullScreen();
        },
        requestPointerLock() {
            requirePerm(PERMISSIONS.INPUT_MOUSE, 'screen.requestPointerLock()');
            RequestPointerLock();
        },
        exitPointerLock() {
            ExitPointerLock();
        },
        isPointerLocked() {
            return PointerLocked();
        },
        getSrStats() {
            return (
                services.invoke('websr:getStats') || {
                    fps: null,
                    outputResolution: undefined,
                }
            );
        },
        setSrStatsEnabled(enabled) {
            requirePerm(PERMISSIONS.SCREEN_READ, 'screen.setSrStatsEnabled()');
            services.invoke('websr:setStatsEnabled', Boolean(enabled));
        },
        requestSrStats() {
            requirePerm(PERMISSIONS.SCREEN_READ, 'screen.requestSrStats()');
            services.invoke('websr:requestStats');
        },
        syncInputSurfaceBounds() {
            requirePerm(PERMISSIONS.SYSTEM, 'screen.syncInputSurfaceBounds()');
            syncInputSurfaceBounds();
        }
    });

    // --- 4.2 网络发包与自定义 Opcode 监听 ---
    const net = Object.freeze({
        getProtocol() {
            return GetCurrentProtocol();
        },
        getSessionId() {
            return GetSessionID();
        },
        getCapabilities() {
            return RemoteCapabilities();
        },
        sendMouse(action, dx, dy, buttons = 0, wheelX = 0, wheelY = 0) {
            requirePerm(PERMISSIONS.INPUT_MOUSE, 'net.sendMouse()');
            const buf = new ArrayBuffer(18);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.MOUSE);
            v.setUint8(1, action);
            v.setInt32(2, Math.round(dx), false);
            v.setInt32(6, Math.round(dy), false);
            v.setUint32(10, buttons >>> 0, false);
            v.setInt16(14, Math.round(wheelX), false);
            v.setInt16(16, Math.round(wheelY), false);
            SendPacket(buf, true);
        },
        sendKeyboard(action, keyCode, repeat = 0, modifiers = 0) {
            requirePerm(PERMISSIONS.INPUT_KEYBOARD, 'net.sendKeyboard()');
            const buf = new ArrayBuffer(12);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.KEYBOARD);
            v.setUint8(1, action);
            v.setUint16(2, keyCode, false);
            v.setUint32(4, repeat >>> 0, false);
            v.setUint32(8, modifiers >>> 0, false);
            SendPacket(buf, true);
        },
        sendTouch(action, ptrId, x, y, pressure = 65535, buttons = 1) {
            requirePerm(PERMISSIONS.INPUT_TOUCH, 'net.sendTouch()');
            const buf = new ArrayBuffer(10);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.TOUCH);
            v.setUint8(1, action);
            v.setUint8(2, ptrId);
            v.setUint16(3, x, false);
            v.setUint16(5, y, false);
            v.setUint16(7, pressure, false);
            v.setUint8(9, buttons);
            SendPacket(buf, true);
        },
        sendScroll(x, y, hScroll, vScroll, buttons = 0) {
            requirePerm(PERMISSIONS.INPUT_TOUCH, 'net.sendScroll()');
            const buf = new ArrayBuffer(10);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.SCROLL);
            v.setUint16(1, x, false);
            v.setUint16(3, y, false);
            v.setInt16(5, hScroll, false);
            v.setInt16(7, vScroll, false);
            v.setUint8(9, buttons);
            SendPacket(buf, true);
        },
        sendRotate() {
            requirePerm(PERMISSIONS.INPUT_KEYBOARD, 'net.sendRotate()');
            const buf = new Uint8Array([PACKET_TYPE.ROTATE]).buffer;
            SendPacket(buf, true);
        },
        getClipboard(copyKey = 0) {
            requirePerm(PERMISSIONS.CLIPBOARD_READ, 'net.getClipboard()');
            const packet = new Uint8Array([PACKET_TYPE.GET_CLIPBOARD, copyKey & 0xff]);
            SendPacket(packet.buffer, true);
        },
        setClipboard(text, paste = true) {
            requirePerm(PERMISSIONS.CLIPBOARD_WRITE, 'net.setClipboard()');
            const data = textEncoder.encode(String(text));
            // [0] Type (1B) | [1..8] Sequence (8B) | [9] Paste (1B) | [10..13] Length (4B) | [14..] Content
            const packet = new Uint8Array(14 + data.byteLength);
            const view = new DataView(packet.buffer);
            packet[0] = PACKET_TYPE.SET_CLIPBOARD;
            view.setBigUint64(1, 0n, false);
            packet[9] = paste ? 1 : 0;
            view.setUint32(10, data.byteLength, false);
            packet.set(data, 14);
            SendPacket(packet.buffer, true);
        },
        sendGamepad({
            controllerNumber = 0,
            activeMask = 0x01,
            buttons = 0,
            lt = 0,
            rt = 0,
            lx = 0,
            ly = 0,
            rx = 0,
            ry = 0,
        } = {}) {
            requirePerm(PERMISSIONS.INPUT_GAMEPAD, 'net.sendGamepad()');
            const buf = new ArrayBuffer(18);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.GAMEPAD);
            v.setUint8(1, controllerNumber & 0x03);
            v.setUint16(2, activeMask, false);
            v.setUint32(4, buttons >>> 0, false);
            v.setUint8(8, lt & 0xff);
            v.setUint8(9, rt & 0xff);
            v.setInt16(10, lx, false);
            v.setInt16(12, ly, false);
            v.setInt16(14, rx, false);
            v.setInt16(16, ry, false);
            SendPacket(buf, true);
        },
        sendUHID(packet, requiredPerm = PERMISSIONS.INPUT_GAMEPAD) {
            requirePerm(requiredPerm, 'net.sendUHID()');
            SendPacket(packet, true);
        },
        sendCustom(opcode, payload, ordered = true) {
            requirePerm(PERMISSIONS.NET_CUSTOM, 'net.sendCustom()');
            if (opcode < PACKET_TYPE.CUSTOM_MIN || opcode > PACKET_TYPE.CUSTOM_MAX) {
                throw new RangeError(
                    `[scrmux/sdk] Custom opcode must be within 0x80..0xFE, got 0x${opcode.toString(16)}`
                );
            }
            const body = payload instanceof Uint8Array ? payload : new Uint8Array(payload || 0);
            const frame = new Uint8Array(1 + body.byteLength);
            frame[0] = opcode;
            frame.set(body, 1);
            SendPacket(frame.buffer, ordered);
        },
        onCustomPacket(opcode, callback) {
            requirePerm(PERMISSIONS.NET_CUSTOM, 'net.onCustomPacket()');
            if (opcode < PACKET_TYPE.CUSTOM_MIN || opcode > PACKET_TYPE.CUSTOM_MAX) {
                throw new RangeError(
                    `[scrmux/sdk] Custom opcode must be within 0x80..0xFE, got 0x${opcode.toString(16)}`
                );
            }
            return registerPacketHandler(opcode, callback);
        },
        sendRaw(packet, ordered = true) {
            requirePerm(PERMISSIONS.NET_RAW, 'net.sendRaw()');
            SendPacket(packet, ordered);
        },
        /** 向控制信令 WebSocket 发送 0x66 Ping 并测量往返延迟（ms），超时或断开返回 null */
        ping(timeoutMs = 3000) {
            const socket = GetControlWebSocket();
            if (!socket || socket.readyState !== WebSocket.OPEN) {
                return Promise.resolve(null);
            }
            return new Promise((resolve) => {
                const seq = (Math.random() * 0xffffffff) >>> 0;
                const packet = new ArrayBuffer(5);
                const view = new DataView(packet);
                view.setUint8(0, 0x66);
                view.setUint32(1, seq, false);

                const sentAt = performance.now();
                let settled = false;

                const finish = (rtt) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    socket.removeEventListener('message', onMessage);
                    signal?.removeEventListener('abort', onAbort);
                    resolve(rtt);
                };

                const onMessage = (event) => {
                    if (!(event.data instanceof ArrayBuffer) || event.data.byteLength !== 5) return;
                    const resp = new DataView(event.data);
                    if (resp.getUint8(0) !== 0x66 || resp.getUint32(1, false) !== seq) return;
                    const elapsed = performance.now() - sentAt;
                    finish(elapsed < timeoutMs ? elapsed : null);
                };

                const onAbort = () => finish(null);
                const timer = setTimeout(() => finish(null), timeoutMs);

                socket.addEventListener('message', onMessage);
                signal?.addEventListener('abort', onAbort, { once: true });

                try {
                    socket.send(packet);
                } catch {
                    finish(null);
                }
            });
        },
        /** 请求当前远端 RTT（ms） */
        requestRemoteRTT() {
            SendPacket(new Uint8Array([0x67]).buffer);
        },
        /** 获取当前 WebRTC 连接的统计报告（非 WebRTC 协议返回 null） */
        async getWebRTCStats() {
            if (GetCurrentProtocol() !== 'webrtc') return null;
            const pc = GetPeerConnection();
            return pc ? pc.getStats() : null;
        },

    });

    // --- 4.3 UI 挂载（自动追踪 DOM，卸载时一并销毁） ---
    const createToolbarController = () => {
        const appliedVars = new Set();
        const appliedClasses = new Set();
        const cleanups = [];
        let modifiedDraggable = false;

        signal?.addEventListener(
            'abort',
            () => {
                const el = toolbarManager?.container;
                if (el) {
                    for (const prop of appliedVars) el.style.removeProperty(prop);
                    for (const cls of appliedClasses) el.classList.remove(cls);
                }
                if (modifiedDraggable && toolbarManager) {
                    toolbarManager.setDraggable(true, {
                        snap: true,
                        autoOrientation: true,
                        handleSelector: null,
                    });
                }
                while (cleanups.length > 0) {
                    try {
                        cleanups.pop()();
                    } catch {
                        // ignore
                    }
                }
            },
            { once: true }
        );

        return Object.freeze({
            getToolbarState() {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.getToolbarState()');
                return toolbarManager.getFloatingState();
            },
            setVars(varMap) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.setVars()');
                const el = toolbarManager.container;
                if (!el || !varMap || typeof varMap !== 'object') return;
                for (const [key, val] of Object.entries(varMap)) {
                    const cssVar = key.startsWith('--') ? key : `--scrmux-tb-${key}`;
                    if (val === null || val === undefined || val === '') {
                        el.style.removeProperty(cssVar);
                        appliedVars.delete(cssVar);
                    } else {
                        el.style.setProperty(cssVar, String(val));
                        appliedVars.add(cssVar);
                    }
                }
            },
            addClass(...tokens) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.addClass()');
                const el = toolbarManager.container;
                if (!el) return;
                for (const token of tokens) {
                    if (typeof token !== 'string') continue;
                    for (const cls of token.trim().split(/\s+/)) {
                        if (!cls) continue;
                        el.classList.add(cls);
                        appliedClasses.add(cls);
                    }
                }
            },
            removeClass(...tokens) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.removeClass()');
                const el = toolbarManager.container;
                if (!el) return;
                for (const token of tokens) {
                    if (typeof token !== 'string') continue;
                    for (const cls of token.trim().split(/\s+/)) {
                        if (!cls) continue;
                        el.classList.remove(cls);
                        appliedClasses.delete(cls);
                    }
                }
            },
            addChrome(element, slot = 'before') {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.addChrome()');
                const dispose = toolbarManager.addChrome(element, slot);
                cleanups.push(dispose);
                return dispose;
            },
            setOrientation(orientation) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.setOrientation()');
                toolbarManager.setOrientation(orientation);
            },
            setAnchor(anchor, offsetRatio) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.setAnchor()');
                toolbarManager.setAnchor(anchor, offsetRatio);
            },
            setPosition(pos) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.setPosition()');
                toolbarManager.setPosition(pos);
            },
            setDraggable(enabled, options) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.setDraggable()');
                modifiedDraggable = true;
                toolbarManager.setDraggable(enabled, options);
            },
            on(event, handler) {
                requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.toolbar.on()');
                const off = toolbarManager.on(event, handler);
                cleanups.push(off);
                return off;
            },
        });
    };
    const ui = Object.freeze({
        toolbar: createToolbarController(),
        toast(message, duration = 2200) {
            ShowToast(message, duration);
        },
        onConfigure(callback) {
            if (!registerConfigurator) return () => { };
            const off = registerConfigurator(callback);
            signal?.addEventListener('abort', off, { once: true });
            return off;
        },
        addButton(options) {
            requirePerm(PERMISSIONS.UI_TOOLBAR, 'ui.addButton()');
            return toolbarManager.bindButton(plugin.id, options, { signal, hasToolbarPermission: true, });
        },
        createOverlay(className = '') {
            requirePerm(PERMISSIONS.UI_OVERLAY, 'ui.createOverlay()');
            const container = getCanvasContainer();
            if (!container) throw new Error('[scrmux/sdk] #screen-container is not available.');
            if (getComputedStyle(container).position === 'static') {
                container.style.position = 'relative';
            }
            const layer = document.createElement('div');
            layer.className = `scrmux-plugin-overlay ${className}`.trim();
            layer.dataset.pluginId = pluginId;
            Object.assign(layer.style, {
                position: 'absolute',
                inset: '0',
                pointerEvents: 'none',
                zIndex: '20',
            });
            container.appendChild(layer);
            trackElement(layer);
            return layer;
        },
        injectStyle(cssText) {
            const style = document.createElement('style');
            style.dataset.pluginId = pluginId;
            style.textContent = cssText;
            document.head.appendChild(style);
            trackElement(style);
            return style;
        },
        injectStyleUrl(url) {
            const link = document.createElement('link');
            link.dataset.pluginId = pluginId;
            link.rel = 'stylesheet';
            link.href = url;
            document.head.appendChild(link);
            trackElement(link);
            return link;
        },
        getToolbarLayout() {
            requirePerm(PERMISSIONS.UI_TOOLBAR_LAYOUT, 'ui.getToolbarLayout()');
            return toolbarManager.getToolbarLayout();
        },
        setToolbarLayout(tokens) {
            requirePerm(PERMISSIONS.UI_TOOLBAR_LAYOUT, 'ui.setToolbarLayout()');
            toolbarManager.setToolbarLayout(tokens);
        },
        resetToolbarLayout() {
            requirePerm(PERMISSIONS.UI_TOOLBAR_LAYOUT, 'ui.resetToolbarLayout()');
            toolbarManager.resetToolbarLayout();
        },
    });

    // --- 4.4 输入模式注册（默认归入 'pointer' 互斥槽位） ---
    const input = Object.freeze({
        registerMode(modeId, callbacks, slotName = 'pointer') {
            const handle = inputSlotManager.registerMode(pluginId, slotName, modeId, callbacks);
            onCleanup(() => handle.dispose());
            return handle;
        },
        getActiveMode(slotName = 'pointer') {
            return inputSlotManager.getActiveMode(slotName);
        },
        onSlotChange(slotName, listener) {
            return inputSlotManager.onSlotChange(slotName, listener, signal);
        },
    });

    // --- 4.5 跨插件服务与事件总线 ---
    const services = Object.freeze({
        register(serviceName, handler) {
            const unregister = serviceBus.register(pluginId, serviceName, handler);
            onCleanup(unregister);
            return unregister;
        },
        has(serviceName) {
            return serviceBus.has(serviceName);
        },
        invoke(serviceName, ...args) {
            return serviceBus.invoke(serviceName, ...args);
        },
        invokeStrict(serviceName, ...args) {
            return serviceBus.invokeStrict(serviceName, ...args);
        },
        emit(eventName, payload) {
            serviceBus.emit(eventName, payload);
        },
        on(eventName, listener) {
            return serviceBus.on(eventName, listener, signal);
        },
    });

    // --- 4.6 独立隔离本地存储（每个插件拥有独立命名空间桶） ---
    const storage = Object.freeze({
        get(key, defaultValue = undefined) {
            requirePerm(PERMISSIONS.STORAGE, 'storage.get()');
            return storageBackend.get(key, defaultValue);
        },
        set(key, value) {
            requirePerm(PERMISSIONS.STORAGE, 'storage.set()');
            storageBackend.set(key, value);
        },
        remove(key) {
            requirePerm(PERMISSIONS.STORAGE, 'storage.remove()');
            storageBackend.remove(key);
        },
        getAll() {
            requirePerm(PERMISSIONS.STORAGE, 'storage.getAll()');
            return storageBackend.getAll();
        },
        clear() {
            requirePerm(PERMISSIONS.STORAGE, 'storage.clear()');
            storageBackend.clear();
        },
        onChange(callback) {
            requirePerm(PERMISSIONS.STORAGE, 'storage.onChange()');
            const off = storageBackend.onChange(callback);
            signal?.addEventListener('abort', off, { once: true });
            return off;
        },
    });

    // --- 4.7 国际化与会话配置只读访问 ---
    const localization = Object.freeze({
        t(key, paramsOrFallback, fallback) {
            const params =
                paramsOrFallback && typeof paramsOrFallback === 'object'
                    ? paramsOrFallback
                    : undefined;
            const defaultText =
                typeof paramsOrFallback === 'string' ? paramsOrFallback : fallback;

            const translated = i18n?.t ? i18n.t(key, params) : key;
            return translated === key && defaultText !== undefined ? defaultText : translated;
        },
    });

    const session = Object.freeze({
        getConfigValue(key) {
            return GetSessionConfigValue(key);
        },
        getCurrentDeviceUUID() {
            return GetCurrentDeviceUUID();
        },
        getStreamWorker() {
            requirePerm(PERMISSIONS.SCREEN_READ, 'session.getStreamWorker()');
            return StreamWorker();
        },
        getState() {
            return getSessionState
                ? getSessionState()
                : { state: 'idle', detail: null, updatedAt: 0 };
        },
        getRemoteStats() {
            return getRemoteStats ? getRemoteStats() : { remoteRTT: null };
        },
        onStateChange(callback, options = { immediate: true }) {
            if (!onSessionStateChange) return () => { };
            const off = onSessionStateChange(callback, options);
            signal?.addEventListener('abort', off, { once: true });
            return off;
        },
        // getSetting(key) {
        //     return getSetting(key);
        // },
    });

    return Object.freeze({
        pluginId,
        signal,
        onCleanup,
        screen,
        net,
        ui,
        input,
        services,
        storage,
        i18n: localization,
        session,
    });
}