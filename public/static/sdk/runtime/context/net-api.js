// /static/sdk/runtime/context/net-api.js
import {
    SendPacket,
    GetSessionID,
    GetCurrentProtocol,
    RemoteCapabilities,
    GetControlWebSocket,
} from '../../../connection.js';
import { GetPeerConnection } from '../../../connection-webrtc.js';
import { PACKET_TYPE } from '../../index.js';
import { PERMISSIONS } from '../../permissions.js';

const textEncoder = new TextEncoder();
const PEN_ROT_UNKNOWN = 0xffff;
const PEN_TILT_UNKNOWN = 0xff;

function clampUint(value, min, max, fallback = min) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}
/** 默认宿主网络适配器（可按同签名整体替换） */
export const defaultNetAdapter = Object.freeze({
    sendPacket: (buf, ordered = true) => SendPacket(buf, ordered),
    getProtocol: () => GetCurrentProtocol(),
    getSessionId: () => GetSessionID(),
    getCapabilities: () => RemoteCapabilities(),
    getControlWebSocket: () => GetControlWebSocket(),
    getPeerConnection: () => GetPeerConnection(),
});

/**
 * 构建插件上下文中的 ctx.net 能力对象
 * @param {{
 *   guard: import('../../permissions.js').PermissionGuard,
 *   signal?: AbortSignal,
 *   registerPacketHandler: (opcode: number, callback: (dataView: DataView, rawBuffer: ArrayBuffer) => void) => () => void,
 * }} deps
 * @param {typeof defaultNetAdapter} [adapter]
 */
export function createNetApi(deps, adapter = defaultNetAdapter) {
    const { guard, signal, registerPacketHandler } = deps;

    const assertCustomOpcode = (opcode) => {
        if (opcode < PACKET_TYPE.CUSTOM_MIN || opcode > PACKET_TYPE.CUSTOM_MAX) {
            throw new RangeError(
                `[scrmux/sdk] Custom opcode must be within 0x80..0xFE, got 0x${Number(opcode).toString(16)}`
            );
        }
    };

    return Object.freeze({
        getProtocol() {
            return adapter.getProtocol();
        },
        getSessionId() {
            return adapter.getSessionId();
        },
        getCapabilities() {
            return adapter.getCapabilities();
        },

        // --- 输入类控制包（统一归口 PERMISSIONS.INPUT） ---
        sendMouse(action, dx, dy, buttons = 0, wheelX = 0, wheelY = 0) {
            guard.require(PERMISSIONS.INPUT, 'net.sendMouse()');
            const buf = new ArrayBuffer(18);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.MOUSE);
            v.setUint8(1, action);
            v.setInt32(2, Math.round(dx), false);
            v.setInt32(6, Math.round(dy), false);
            v.setUint32(10, buttons >>> 0, false);
            v.setInt16(14, Math.round(wheelX), false);
            v.setInt16(16, Math.round(wheelY), false);
            adapter.sendPacket(buf, true);
        },
        sendKeyboard(action, keyCode, repeat = 0, modifiers = 0) {
            guard.require(PERMISSIONS.INPUT, 'net.sendKeyboard()');
            const buf = new ArrayBuffer(12);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.KEYBOARD);
            v.setUint8(1, action);
            v.setUint16(2, keyCode, false);
            v.setUint32(4, repeat >>> 0, false);
            v.setUint32(8, modifiers >>> 0, false);
            adapter.sendPacket(buf, true);
        },
        sendTouch(action, ptrId, x, y, pressure = 65535, buttons = 1) {
            guard.require(PERMISSIONS.INPUT, 'net.sendTouch()');
            const buf = new ArrayBuffer(10);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.TOUCH);
            v.setUint8(1, action);
            v.setUint8(2, ptrId);
            v.setUint16(3, x, false);
            v.setUint16(5, y, false);
            v.setUint16(7, pressure, false);
            v.setUint8(9, buttons);
            adapter.sendPacket(buf, true);
        },
        sendPen({
            action = 0,
            toolType = 1, // PEN_TOOL.PEN
            buttons = 0,
            posX = 0,
            posY = 0,
            pressure = 0,
            rotation = PEN_ROT_UNKNOWN,
            tilt = PEN_TILT_UNKNOWN,
        } = {}) {
            guard.require(PERMISSIONS.INPUT, 'net.sendPen()');

            const rot =
                rotation === PEN_ROT_UNKNOWN || rotation == null
                    ? PEN_ROT_UNKNOWN
                    : clampUint(rotation, 0, 360, PEN_ROT_UNKNOWN);
            const t =
                tilt === PEN_TILT_UNKNOWN || tilt == null
                    ? PEN_TILT_UNKNOWN
                    : clampUint(tilt, 0, 90, PEN_TILT_UNKNOWN);

            const buf = new ArrayBuffer(13);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.PEN);
            v.setUint8(1, action & 0xff);
            v.setUint8(2, toolType & 0xff);
            v.setUint8(3, buttons & 0xff);
            v.setUint16(4, clampUint(posX, 0, 65535), false);
            v.setUint16(6, clampUint(posY, 0, 65535), false);
            v.setUint16(8, clampUint(pressure, 0, 65535), false);
            v.setUint16(10, rot, false);
            v.setUint8(12, t);
            adapter.sendPacket(buf, true);
        },
        sendScroll(x, y, hScroll, vScroll, buttons = 0) {
            guard.require(PERMISSIONS.INPUT, 'net.sendScroll()');
            const buf = new ArrayBuffer(10);
            const v = new DataView(buf);
            v.setUint8(0, PACKET_TYPE.SCROLL);
            v.setUint16(1, x, false);
            v.setUint16(3, y, false);
            v.setInt16(5, hScroll, false);
            v.setInt16(7, vScroll, false);
            v.setUint8(9, buttons);
            adapter.sendPacket(buf, true);
        },
        sendRotate() {
            guard.require(PERMISSIONS.INPUT, 'net.sendRotate()');
            adapter.sendPacket(new Uint8Array([PACKET_TYPE.ROTATE]).buffer, true);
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
            guard.require(PERMISSIONS.INPUT, 'net.sendGamepad()');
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
            adapter.sendPacket(buf, true);
        },
        /** 发送 UHID 报告包（权限由宿主强制收口为 input，不再由调用方自填） */
        sendUHID(packet) {
            guard.require(PERMISSIONS.INPUT, 'net.sendUHID()');
            adapter.sendPacket(packet, true);
        },

        // --- 剪贴板（统一归口 PERMISSIONS.CLIPBOARD） ---
        getClipboard(copyKey = 0) {
            guard.require(PERMISSIONS.CLIPBOARD, 'net.getClipboard()');
            const packet = new Uint8Array([PACKET_TYPE.GET_CLIPBOARD, copyKey & 0xff]);
            adapter.sendPacket(packet.buffer, true);
        },
        setClipboard(text, paste = true) {
            guard.require(PERMISSIONS.CLIPBOARD, 'net.setClipboard()');
            const data = textEncoder.encode(String(text));
            // [0] Type (1B) | [1..8] Sequence (8B) | [9] Paste (1B) | [10..13] Length (4B) | [14..] Content
            const packet = new Uint8Array(14 + data.byteLength);
            const view = new DataView(packet.buffer);
            packet[0] = PACKET_TYPE.SET_CLIPBOARD;
            view.setBigUint64(1, 0n, false);
            packet[9] = paste ? 1 : 0;
            view.setUint32(10, data.byteLength, false);
            packet.set(data, 14);
            adapter.sendPacket(packet.buffer, true);
        },

        // --- 自定义协议与原始通道（统一归口 PERMISSIONS.NETWORK） ---
        sendCustom(opcode, payload, ordered = true) {
            guard.require(PERMISSIONS.NETWORK, 'net.sendCustom()');
            assertCustomOpcode(opcode);
            const body = payload instanceof Uint8Array ? payload : new Uint8Array(payload || 0);
            const frame = new Uint8Array(1 + body.byteLength);
            frame[0] = opcode;
            frame.set(body, 1);
            adapter.sendPacket(frame.buffer, ordered);
        },
        onCustomPacket(opcode, callback) {
            guard.require(PERMISSIONS.NETWORK, 'net.onCustomPacket()');
            assertCustomOpcode(opcode);
            return registerPacketHandler(opcode, callback);
        },
        sendRaw(packet, ordered = true) {
            guard.require(PERMISSIONS.NETWORK, 'net.sendRaw()');
            adapter.sendPacket(packet, ordered);
        },

        // --- 链路探针与统计（只读观测，无需额外权限） ---
        /** 向控制信令 WebSocket 发送 0x66 Ping 并测量往返延迟（ms），超时或断开返回 null */
        ping(timeoutMs = 3000) {
            if (signal?.aborted) return Promise.resolve(null);
            const socket = adapter.getControlWebSocket();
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
            adapter.sendPacket(new Uint8Array([0x67]).buffer, true);
        },
        /** 获取当前 WebRTC 连接的统计报告（非 WebRTC 协议返回 null） */
        async getWebRTCStats() {
            if (adapter.getProtocol() !== 'webrtc') return null;
            const pc = adapter.getPeerConnection();
            return pc ? pc.getStats() : null;
        },
    });
}