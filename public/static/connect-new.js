import { ShowToast, getRemoteCanvas } from '/static/screen.js';
import { getSetting } from '/static/global-settings.js';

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
        wsConnection.onmessage = handleWebSocketMessage;

    }
}

function handleWebSocketMessage(event) {
    if (event instanceof MessageEvent) {
        const data = JSON.parse(event.data);
        console.log("Received WebSocket message:", data);
        if (data.status === "error") {
            ShowToast(data.message, 3000);
            return
        }
        if (data.status === "ok" && data.session_id) {
            console.log("Session ID received:", data.session_id);
            const sessionID = data.session_id;
            const canvas = getRemoteCanvas()
            const offscreen = canvas.transferControlToOffscreen();
            const worker = new Worker('/static/streamWorker.js');
            worker.postMessage({ type: 'bind-2d-canvas', canvas: offscreen }, [offscreen]);
            worker.postMessage({ type: 'start-websocket', session_id: sessionID, video_codec: sessionConfig.video_codec || getSetting('video_codec'), audio_codec: sessionConfig.audio_codec || getSetting('audio_codec') });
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
}