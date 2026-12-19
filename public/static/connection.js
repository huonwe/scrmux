// connection.js
import { ShowToast, getRemoteCanvas } from '/static/screen.js';
import { i18n } from '/static/i18n.js';
import { getSetting } from '/static/global-settings.js';
import { HandleBinaryData } from './connection-handle-msg.js'
import { SetupWebSocketTransport } from './connection-websocket.js'
import { SetupLocal, SetRemoteDescription, SendDataChannelPacket } from './connection-webrtc.js';
import { initAudioPipeline, syncAudioWithStreamWorker } from '/static/connection-audio.js';
// import { SyncWebSRWithStreamWorker } from '/static/connection-superresolution.js';
// import { SyncOCRWithStreamWorker, SyncOverlayPosition } from '/static/connection-translate.js';

import { Capability } from './sdk/capability.js';
import { pluginManager } from './sdk/plugin-manager.js';
import { BUILTIN_PLUGIN_URLS } from './connection-default-plugins.js';

const params = new URLSearchParams(window.location.search);
const sessionConfig = Object.fromEntries(params.entries());
console.log('Session config:', sessionConfig);
if (sessionConfig.device_id) document.title = sessionConfig.device_id;

let streamWorker;
let currentProtocol = sessionConfig.protocol_transport;
let currentDeviceUUID = sessionConfig.device_uuid;
let wsConnection;

let remoteRTT;

let currentVideoResolution;
let remoteCapabilities;
let currentSessionID;
let shareToken;

// 注册新版插件
BUILTIN_PLUGIN_URLS.map((url) => pluginManager.registerBuiltin(url));
pluginManager.restoreInstalledPlugins();

export async function StartSharedSession(socket, config, token) {
    // 用户提交配置开始加入串流：切入 loading 状态
    pluginManager.setSessionState('loading');

    // 使用 addEventListener 避免覆盖 shared.js 中已绑定的 socket.onclose
    socket.addEventListener('close', (event) => {
        pluginManager.teardownSession();
        if (pluginManager.getSessionState().state !== 'no-signal') {
            pluginManager.setSessionState('no-signal', {
                reason: 'disconnected',
                code: event.code,
            });
        }
    });
    Object.assign(sessionConfig, config);
    currentProtocol = config.protocol_transport;
    shareToken = token;
    wsConnection = socket;
    wsConnection.binaryType = 'arraybuffer';
    wsConnection.onmessage = handleNexusHandshake;
    initializeStreamWorker();

    const extra = {};
    if (currentProtocol === 'webrtc') {
        extra.sdp = await SetupLocal();
        extra.av_sync = String(config.av_sync);
    }
    if (socket.readyState !== WebSocket.OPEN) throw new Error('WebSocket connection closed');
    socket.send(JSON.stringify({
        protocol_transport: currentProtocol,
        video_codec: config.video_codec,
        audio_codec: config.audio_codec,
        dont_trust_remote_timestamp: config.dont_trust_remote_timestamp,
        extra
    }));
}

export function GetSessionID() {
    return currentSessionID;
}

export function GetCurrentDeviceUUID() {
    return currentDeviceUUID;
}


export function GetStreamWorker() {
    return streamWorker;
}

export function GetCurrentProtocol() {
    return currentProtocol;
}


export function GetControlWebSocket() {
    return wsConnection;
}

export function RemoteCapabilities() {
    return remoteCapabilities;
}

export function CurrentVideoResolution() {
    return currentVideoResolution;
}

export function SendPacket(packet, ordered = true) {
    if (currentProtocol == "websocket") {
        if (!wsConnection || wsConnection.readyState !== WebSocket.OPEN) return;
        wsConnection.send(packet);
    } else if (currentProtocol == "webrtc") {
        SendDataChannelPacket(packet, ordered);
    }

}

export function GetSessionConfigValue(key) {
    return sessionConfig[key];
}

export function StreamWorker() {
    return streamWorker;
}

// export function CanControl() {

// }

export async function StartSession() {
    console.log(sessionConfig);
    if (!sessionConfig.device_uuid) {
        console.error("No device configuration found. Please set up the device configuration in the console.");
        ShowToast(i18n.t('error_no_device_config'), 3000);
        pluginManager.setSessionState('no-signal', {
            reason: 'config-error',
            message: i18n.t('error_no_device_config'),
        });
        return;
    }

    // 1. 发起连接：切换至 loading 状态（触发 NOW LOADING...）
    pluginManager.setSessionState('loading', {
        deviceUuid: sessionConfig.device_uuid,
    });

    const handshakeWSPath = '/screen/ws';
    const wsUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}${handshakeWSPath}`;
    wsConnection = new WebSocket(wsUrl);

    // 2. 统一收口连接关闭事件（包括握手阶段失败与流媒体中途断开）
    wsConnection.addEventListener('close', (event) => {
        pluginManager.teardownSession();
        if (pluginManager.getSessionState().state !== 'no-signal') {
            pluginManager.setSessionState('no-signal', {
                reason: 'disconnected',
                code: event.code,
            });
        }
        console.log("WebSocket connection closed.");
    });

    wsConnection.onopen = async () => {
        console.log("WebSocket connection established.");
        const extra = {};
        if (currentProtocol == "webrtc") {
            const localSDP = await SetupLocal();
            extra.sdp = localSDP;
            if (sessionConfig.av_sync) extra.av_sync = sessionConfig.av_sync;
        }
        const connectionConfig = {
            protocol_transport: sessionConfig.protocol_transport,
            video_codec: sessionConfig.video_codec || getSetting('video_codec'),
            audio_codec: sessionConfig.audio_codec || getSetting('audio_codec'),
            remote_uuid: sessionConfig.device_uuid,
            extra
        };
        console.log("Connection config:", connectionConfig);
        wsConnection.send(JSON.stringify(connectionConfig));
        delete sessionConfig.protocol_transport;
        delete sessionConfig.device_uuid;
        delete sessionConfig.extra;
        delete sessionConfig.dont_trust_remote_timestamp;
        delete sessionConfig.av_sync;
        console.log("remote config:", sessionConfig);
        wsConnection.send(JSON.stringify(sessionConfig));
        wsConnection.binaryType = "arraybuffer";
        wsConnection.onmessage = handleNexusHandshake;
        initializeStreamWorker();
    };
}

function initializeStreamWorker() {
    const worker = new Worker('/static/connection-worker.js');
    streamWorker = worker;
    let hasReceivedFirstFrame = false;

    initAudioPipeline(worker).catch(err => {
        console.error('Failed to initialize audio:', err);
        ShowToast(err.message, 3000);
    });
    // SyncWebSRWithStreamWorker(worker);
    // SyncOCRWithStreamWorker(worker);
    const canvas = getRemoteCanvas();
    const offscreen = canvas.transferControlToOffscreen();
    worker.postMessage({ type: 'bind-2d-canvas', canvas: offscreen }, [offscreen]);

    worker.onmessage = (event) => {
        if (event.data.type === 'statistics') return;
        if (event.data.type === 'resolution') {
            const { width, height } = event.data;
            currentVideoResolution = { width, height };
            // 通知插件，分辨率发生了变化
            pluginManager.setVideoResolution(width, height);

            // 3. 收到首帧分辨率变化：确认视频流已就绪，隐藏 loading 覆盖层
            if (!hasReceivedFirstFrame) {
                hasReceivedFirstFrame = true;
                pluginManager.setSessionState('streaming', {
                    width: event.data.width,
                    height: event.data.height,
                });
            }
        } else if (
            event.data.type === 'error' ||
            (event.data.type === 'ws-status' && event.data.status === 'error')
        ) {
            const msg = event.data.message || 'Stream connection failed';
            ShowToast(msg, 3000);
            pluginManager.setSessionState('no-signal', {
                reason: 'error',
                message: msg,
            });
        }
    };
}

function handleNexusHandshake(event) {
    const event_data = event.data;
    if (event_data instanceof ArrayBuffer && event_data.byteLength === 5 && new Uint8Array(event_data)[0] === 0x66) return;
    // console.log("WebSocket message received:", event_data);
    if (typeof event_data === "string") {
        const data = JSON.parse(event_data);
        // 4. 信令握手报错：直接切换至 no-signal 并终止后续处理
        if (data.status === "error") {
            ShowToast(data.message, 3000);
            pluginManager.setSessionState('no-signal', {
                reason: 'error',
                message: data.message,
            });
            return;
        }
        if (data.status === "incomplete") {
            if (data.session_id) currentSessionID = data.session_id;
            if (data.session_id && currentProtocol == "webrtc") {
                // 保持你原有的协议判断分支
            }
            if (data.session_id && currentProtocol == "websocket") {
                SetupWebSocketTransport(data.session_id, shareToken);
            }
            if (data.sdp && currentProtocol == "webrtc") {
                console.log("SDP received:", data.sdp);
                SetRemoteDescription(data.sdp).catch(err => {
                    console.error('Failed to apply WebRTC answer:', err);
                    ShowToast(err.message, 3000);
                    pluginManager.setSessionState('no-signal', {
                        reason: 'error',
                        message: err.message,
                    });
                });
            }
            if (data.capabilities) {
                const remoteCaps = data.capabilities;
                const permission = data.permission;
                switch (permission) {
                    case 7:
                        console.log("Permission level: full");
                        ShowToast("You have full permission", 3000);
                        break;
                    case 6:
                        console.log("Permission level: view and input");
                        ShowToast("You have view and input permission", 3000);
                        break;
                    case 4:
                        console.log("Permission level: view-only");
                        ShowToast("You have view-only permission", 3000);
                        break;
                }

                remoteCapabilities = new Capability(remoteCaps);
                pluginManager.syncWithCapabilities(remoteCapabilities, permission);
            }
        }
        if (data.status === "complete") {
            ShowToast(data.message, 3000);
        }
    }
    if (event_data instanceof ArrayBuffer) {
        HandleBinaryData(event_data);
    }
}
