import { ShowToast, getRemoteCanvas } from '/static/screen.js';
import { getSetting } from '/static/global-settings.js';
import { StreamWorker, GetSessionConfigValue } from './connection.js';
import { HandleBinaryData } from './connection-handle-msg.js';

let peerConnection;
let dataChannelOrdered, dataChannelUnordered;

export function GetPeerConnection() {
    return peerConnection;
}

export function SendDataChannelPacket(packet, ordered = true) {
    if (ordered) {
        if (dataChannelOrdered.readyState !== 'open') return;
        dataChannelOrdered.send(packet);
    } else {
        if (dataChannelUnordered.readyState !== 'open') return;
        dataChannelUnordered.send(packet);
    }
}

// Sets up the local WebRTC connection and returns the local SDP for signaling.
export async function SetupLocal() {
    const pc = new RTCPeerConnection();
    peerConnection = pc;
    pc.ontrack = function (event) {
        if (event.track.kind === 'video') {
            console.log("Received remote video track:", event.track);
            const worker = StreamWorker();
            if (typeof MediaStreamTrackProcessor !== "undefined") {
                const processor = new MediaStreamTrackProcessor({ track: event.track });
                const readable = processor.readable;
                worker.postMessage(
                    {
                        type: 'start-webrtc',
                        readable,
                    },
                    [readable]
                );
            } else {
                startFallbackFramePump(event.track, worker);
            }
        }
        if (event.track.kind === 'audio') {
            const audioEl = document.createElement('audio');
            const stream = (event.streams && event.streams[0]) || new MediaStream([event.track]);
            audioEl.autoplay = true;
            audioEl.srcObject = stream;
            audioEl.play().catch(err => {
                console.warn('WebRTC audio autoplay blocked:', err);
                document.addEventListener('click', () => audioEl.play(), { once: true })
            });
            document.body.appendChild(audioEl);
        }
        pc.getReceivers().forEach(receiver => {
            if (receiver.track.kind === 'video' || receiver.track.kind === 'audio') {
                if ('contentHint' in receiver.track) {
                    receiver.contentHint = 'motion';
                }
                if ('playoutDelayHint' in receiver) {
                    receiver.playoutDelayHint = 0;
                }
                if ('jitterBufferTarget' in receiver) {
                    receiver.jitterBufferTarget = 0;
                }
            }
        });
    };

    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });

    dataChannelOrdered = pc.createDataChannel("control-ordered", { ordered: true });
    dataChannelUnordered = pc.createDataChannel("control-unordered", { ordered: false });

    dataChannelUnordered.addEventListener('message', (event) => {
        HandleBinaryData(event.data);
    });
    dataChannelOrdered.addEventListener('message', (event) => {
        HandleBinaryData(event.data);
    });
    const offer = await pc.createOffer();
    pc.setLocalDescription(offer);
    return offer.sdp;
}

export async function SetRemoteDescription(finalSDP) {
    const pc = peerConnection;
    await new Promise(resolve => {
        if (pc.iceGatheringState === 'complete') resolve();
        else pc.onicecandidate = event => {
            if (!event.candidate) resolve();
        };
    });
    const formattedSdp = finalSDP
        .split(/\r\n|\r|\n/)
        .map(line => line.trim())
        .filter(line => line.length > 0)
        .join('\r\n') + '\r\n';
    await pc.setRemoteDescription({ type: 'answer', sdp: formattedSdp });
    console.log("WebRTC connection established with Nexus");
}

function startFallbackFramePump(track, worker) {
    const video = document.createElement('video');
    video.srcObject = new MediaStream([track]);
    video.muted = true;
    video.playsInline = true;
    video.play().catch(err => console.error("Fallback video play failed:", err));

    // 通知 Worker 进入单帧接收模式
    worker.postMessage({ type: 'start-webrtc-frames' });

    function pumpFrame() {
        if (track.readyState === 'ended') return;

        if (video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0) {
            // 直接从 video 元素创建 VideoFrame（Firefox 支持）
            const frame = new VideoFrame(video, {
                timestamp: performance.now() * 1000 // 微秒
            });

            // 通过 Transferable 零拷贝转移给 Worker（转移后主线程的 frame 自动关闭，无需手动 close）
            worker.postMessage(
                {
                    type: 'video-frame',
                    frame: frame
                },
                [frame]
            );
        }

        // 优先使用 requestVideoFrameCallback 避免重复抽同一帧
        if ('requestVideoFrameCallback' in video) {
            video.requestVideoFrameCallback(pumpFrame);
        } else {
            requestAnimationFrame(pumpFrame);
        }
    }

    pumpFrame();
}