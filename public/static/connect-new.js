import { ShowToast, getRemoteCanvas } from '/static/screen.js';
import { getSetting } from '/static/global-settings.js';
import { HandleBinaryData } from './handleBinaryData.js'
import { CreateButtonUHIDKeyboard } from '/static/capabilities/uhid_keyboard.js';
const params = new URLSearchParams(window.location.search);
const sessionConfig = Object.fromEntries(params.entries());

document.title = sessionConfig.device_id || CONFIG.device_uuid;

let webRTCWorker, webSocketWorker, webSRWorker;
let currentProtocol = sessionConfig.protocol_transport;
let wsConnection, webRTCConnection;

export function SendPacket(packet, ordered = true) {
    if (currentProtocol == "websocket") {
        wsConnection.send(packet);
    } else if (currentProtocol == "webrtc") {
        console.log("Sending packet via WebRTC");
    }

}

export function GetSessionConfigValue(key) {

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

    wsConnection.onopen = () => {
        console.log("WebSocket connection established.");
        const extra = {};
        if (webRTCConnection) extra.sdp = webRTCConnection.localDescription.sdp;
        if (webRTCConnection && sessionConfig.av_sync) extra.av_sync = sessionConfig.av_sync;
        const connectionConfig = {
            protocol_transport: sessionConfig.protocol_transport,
            video_codec: sessionConfig.video_codec || getSetting('video_codec'),
            audio_codec: sessionConfig.audio_codec || getSetting('audio_codec'),
            remote_uuid: sessionConfig.device_uuid,
            extra
        };
        wsConnection.send(JSON.stringify(connectionConfig));
        delete sessionConfig.protocol_transport;
        delete sessionConfig.device_uuid;
        delete sessionConfig.extra;
        delete sessionConfig.dont_trust_remote_timestamp;
        console.log("remote config:", sessionConfig);
        wsConnection.send(JSON.stringify(sessionConfig));
        wsConnection.binaryType = "arraybuffer"
        wsConnection.onmessage = handleWebSocketMessage;

    }
}

function handleWebSocketMessage(event) {
    const event_data = event.data;
    console.log("WebSocket message received:", event_data);
    if (typeof event_data === "string") {
        const data = JSON.parse(event_data);
        if (data.status === "error") {
            ShowToast(data.message, 3000);
            return
        }
        if (data.stage == "metainfo_remote") {
            const remoteMeta = data.media_meta
            const remoteCaps = data.capabilities;
            updateUIBasedOnCapabilities(remoteCaps);
        }
        if (data.status === "ok" && data.session_id && currentProtocol == "websocket") {
            console.log("Session ID received:", data.session_id);
            const sessionID = data.session_id;
            const canvas = getRemoteCanvas()
            const offscreen = canvas.transferControlToOffscreen();
            const worker = new Worker('/static/streamWorker.js');
            worker.postMessage({ type: 'bind-2d-canvas', canvas: offscreen }, [offscreen]);
            worker.postMessage({ type: 'start-websocket', session_id: sessionID, video_codec: sessionConfig.video_codec || getSetting('video_codec'), audio_codec: sessionConfig.audio_codec || getSetting('audio_codec') });

            // 初始化音频上下文
            const audioCtx = new AudioContext({ sampleRate: 48000 });
            let nextPlayTime = 0;
            worker.onmessage = (e) => {
                if (e.data.type === 'audio') {
                    const audioData = e.data.audioData;
                    const { numberOfFrames, numberOfChannels, sampleRate } = audioData;
                    const audioBuffer = audioCtx.createBuffer(numberOfChannels, numberOfFrames, sampleRate);

                    // 将 AudioData 拷贝进 Web Audio 缓冲区
                    for (let ch = 0; ch < numberOfChannels; ch++) {
                        audioData.copyTo(audioBuffer.getChannelData(ch), { planeIndex: ch, format: 'f32-planar' });
                    }
                    audioData.close(); // 务必释放

                    const source = audioCtx.createBufferSource();
                    source.buffer = audioBuffer;
                    source.connect(audioCtx.destination);

                    // 简单顺序调度，防止音频重叠爆音
                    const now = audioCtx.currentTime;
                    if (nextPlayTime < now) nextPlayTime = now;
                    source.start(nextPlayTime);
                    nextPlayTime += audioBuffer.duration;
                }
            };
        }
    }
    if (event_data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event_data);
        HandleBinaryData(bytes);
    }

}

async function updateUIBasedOnCapabilities(caps) {
    if (!caps) return;

    await loadScript('/static/capabilities/websr.js');
    // still under developing
    await loadScript('/static/capabilities/translate.js')

    // Handle Control
    if (caps.can_control) {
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
                await loadScript('/static/capabilities/gamestream.js');
                //TODO: Use touch.js
            }
            if (caps.is_android) {
                await loadScript('/static/capabilities/keyboard.js');
                await loadScript('/static/capabilities/touch.js');
                await loadScript('/static/capabilities/scroll.js');
                await loadScript('/static/capabilities/buttons.js');
                // Handle UHID
                if (caps.can_uhid) {
                    try {
                        await loadScript('/static/capabilities/uhid_mouse.js');
                        CreateButtonUHIDKeyboard();
                        await loadScript('/static/capabilities/uhid_gamepad.js');
                        console.log("UHID scripts loaded");
                    } catch (e) {
                        console.error("Failed to load UHID scripts", e);
                    }
                }
            }

            if (caps.is_android) {
                await loadScript('/static/capabilities/backlight.js');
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
