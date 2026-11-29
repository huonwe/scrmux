import { ShowToast, getRemoteCanvas } from '/static/screen.js';
import { getSetting } from '/static/global-settings.js';
import { StreamWorker, GetSessionConfigValue } from './connection.js';
import { HandleBinaryData } from './connection-handle-msg.js';

let peerConnection;
let dataChannelOrdered, dataChannelUnordered;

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
            const processor = new MediaStreamTrackProcessor({ track: event.track });
            const readable = processor.readable;

            const worker = StreamWorker();
            worker.postMessage(
                {
                    type: 'start-webrtc',
                    readable,
                },
                [readable]
            );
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
