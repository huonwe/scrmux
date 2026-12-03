import { ShowToast, getRemoteCanvas, addFoldableBtnContainer } from '/static/screen.js';
import { i18n } from '/static/i18n.js';
import { getSetting } from '/static/global-settings.js';
import { HandleBinaryData } from './connection-handle-msg.js'
import { SetupWebSocketTransport } from './connection-websocket.js'
import { SetupLocal, SetRemoteDescription, SendDataChannelPacket } from './connection-webrtc.js';
import { initAudioPipeline, syncAudioWithStreamWorker } from '/static/connection-audio.js';
import { SyncWebSRWithStreamWorker } from '/static/connection-superresolution.js'; 
import { SyncOCRWithStreamWorker, SyncOverlayPosition } from '/static/connection-translate.js';
const params = new URLSearchParams(window.location.search);
const sessionConfig = Object.fromEntries(params.entries());

if (sessionConfig.device_id) document.title = sessionConfig.device_id;

let streamWorker;
let currentProtocol = sessionConfig.protocol_transport;
let wsConnection;

let currentVideoResolution;
let remoteCapabilities;
let currentSessionID;
let shareToken;

export async function StartSharedSession(socket, config, token) {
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
        return;
    }
    const handshakeWSPath = '/screen/ws';
    const wsUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}${handshakeWSPath}`;
    wsConnection = new WebSocket(wsUrl);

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
        delete sessionConfig.av_sync
        console.log("remote config:", sessionConfig);
        wsConnection.send(JSON.stringify(sessionConfig));
        wsConnection.binaryType = "arraybuffer"
        wsConnection.onmessage = handleNexusHandshake;
        initializeStreamWorker();
    }
}

function initializeStreamWorker() {
    const worker = new Worker('/static/connection-worker.js');
    streamWorker = worker;
    initAudioPipeline(worker).catch(err => {
        console.error('Failed to initialize audio:', err);
        ShowToast(err.message, 3000);
    });
    SyncWebSRWithStreamWorker(worker);
    SyncOCRWithStreamWorker(worker);
    const canvas = getRemoteCanvas();
    const offscreen = canvas.transferControlToOffscreen();
    worker.postMessage({ type: 'bind-2d-canvas', canvas: offscreen }, [offscreen]);

    worker.onmessage = (event) => {
        if (event.data.type === 'statistics') return;
        if (event.data.type === 'resolution') {
            currentVideoResolution = event.data;
            SyncOverlayPosition();
        } else if (event.data.type === 'error' || (event.data.type === 'ws-status' && event.data.status === 'error')) {
            ShowToast(event.data.message || 'Stream connection failed', 3000);
        }
    };
}

function handleNexusHandshake(event) {
    const event_data = event.data;
    // Is ping message. Don't need to handle it
    if (event_data instanceof ArrayBuffer && event_data.byteLength === 5 && new Uint8Array(event_data)[0] === 0x66) return;
    console.log("WebSocket message received:", event_data);
    if (typeof event_data === "string") {
        const data = JSON.parse(event_data);
        if (data.status === "error") {
            ShowToast(data.message, 3000);
            return
        }
        if (data.status == "error") {
            ShowToast(data.message, 3000);
        }
        if (data.status == "incomplete") {
            if (data.session_id) currentSessionID = data.session_id;
            if (data.session_id && currentProtocol == "websocket") {
                SetupWebSocketTransport(data.session_id, shareToken);
            }
            if (data.sdp && currentProtocol == "webrtc") {
                console.log("SDP received:", data.sdp);
                SetRemoteDescription(data.sdp).catch(err => {
                    console.error('Failed to apply WebRTC answer:', err);
                    ShowToast(err.message, 3000);
                });
            }
            if (data.capabilities) {
                const remoteCaps = data.capabilities;
                const permission = data.permission;
                remoteCapabilities = remoteCaps;
                updateUIBasedOnCapabilities(remoteCaps, permission).catch(err => {
                    console.error('Failed to initialize stream controls:', err);
                    ShowToast(err.message || 'Failed to initialize stream controls', 3000);
                });
            }
        }
        if (data.status === "complete") {
            ShowToast(data.message, 3000);

        }

    }
    if (event_data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event_data);
        HandleBinaryData(bytes);
    }

}

async function updateUIBasedOnCapabilities(caps, permission) {
    if (!caps || permission === undefined) return;

    await loadScript('/static/connection-statistics.js');
    await loadScript('/static/connection-superresolution.js');
    await loadScript('/static/connection-translate.js');
    if (!shareToken) await loadScript('/static/connection-share.js');

    // const toolButtons = ['websrToggleButton', 'gamestreamTranslateToggleBtn', 'statisticsToggleBtn', 'share-btn']
    //     .map(id => document.getElementById(id))
    //     .filter(Boolean);
    // if (toolButtons.length) {
    //     const group = addFoldableBtnContainer('stream-tools', i18n.t('stream_tools'), toolButtons);
    //     const toggle = group.querySelector('.foldable-controls-toggle');
    //     toggle.setAttribute('data-i18n-title', 'stream_tools');
    //     toggle.querySelector('.visually-hidden').setAttribute('data-i18n', 'stream_tools');
    // }

    // Handle Control
    if (caps.can_control && (permission & 0b010 /* PERMISSION_CONTROL */)) {
        // Load control scripts
        try {
            if (caps.is_linux) {
                await loadScript('/static/capabilities/mouse.js');
                await loadScript('/static/capabilities/keyboard.js');
                await loadScript('/static/capabilities/touch.js');
            }
            if (caps.is_windows) {
                await loadScript('/static/capabilities/mouse.js');
                await loadScript('/static/capabilities/keyboard.js');
                await loadScript('/static/capabilities/touch.js');
                await loadScript('/static/capabilities/trackpad.js');
                await loadScript('/static/capabilities/gamepad_gs.js');
            }
            if (caps.is_android) {
                await loadScript('/static/capabilities/files_android.js');
                await loadScript('/static/capabilities/keyboard.js');
                await loadScript('/static/capabilities/touch.js');
                await loadScript('/static/capabilities/scroll.js');
                await loadScript('/static/capabilities/buttons_android.js');
                await loadScript('/static/capabilities/backlight.js');
                
                // Handle UHID
                if (caps.can_uhid) {
                    try {
                        await loadScript('/static/capabilities/mouse_uhid.js');
                        await loadScript('/static/capabilities/keyboard_uhid.js');
                        await loadScript('/static/capabilities/gamepad_uhid.js');
                        console.log("UHID scripts loaded");
                    } catch (e) {
                        console.error("Failed to load UHID scripts", e);
                    }
                }
            }

            // Handle Clipboard
            if (caps.can_clipboard) {
                try {
                    // Add timestamp to force cache busting
                    await loadScript('/static/capabilities/clipboard.js');
                } catch (e) {
                    console.error("Failed to load clipboard script", e);
                }
            }

            console.log("Control scripts loaded");
        } catch (e) {
            console.error("Failed to load control scripts", e);
        }
    }

}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        // Check if script is already loaded
        if (document.querySelector(`script[src="${src}"]`)) {
            resolve();
            return;
        }
        const script = document.createElement('script');
        script.src = src;
        script.type = 'module';
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
    });
}
