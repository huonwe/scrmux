import { addControlButton, getCanvasContainer } from './screen.js';
import { CurrentVideoResolution, GetControlWebSocket, GetCurrentProtocol, GetSessionConfigValue, GetStreamWorker } from './connection.js';
import { GetPeerConnection } from './connection-webrtc.js';
import { CurrentSRFps, CurrentSROutputResolution, RequestSRStatistics, SetSRStatisticsEnabled } from './connection-superresolution.js';
import { getSetting } from './global-settings.js';

const protocol = GetCurrentProtocol();
const worker = GetStreamWorker();
const button = addControlButton(
    'statisticsToggleBtn',
    'Stream statistics',
    'M3 3h2v18H3zm4 10h3v6H7zm5-5h3v11h-3zm5-4h3v15h-3z'
);
const panel = document.createElement('div');
panel.id = 'stream-statistics';
panel.hidden = true;
getCanvasContainer().appendChild(panel);

let enabled = false;
let generation = 0;
let timer = null;
let previous = null;
let pingSequence = 0;
let pendingPing = null;
let controlRtt = null;

const PING_TYPE = 0x66;
const PING_TIMEOUT_MS = 3000;

function pingControlSocket() {
    const now = performance.now();
    const socket = GetControlWebSocket();
    if (!socket || socket.readyState !== WebSocket.OPEN) {
        pendingPing = null;
        controlRtt = null;
        return;
    }
    if (pendingPing && now - pendingPing.sentAt < PING_TIMEOUT_MS) return;
    if (pendingPing) {
        pendingPing = null;
        controlRtt = null;
    }
    const packet = new ArrayBuffer(5);
    const view = new DataView(packet);
    view.setUint8(0, PING_TYPE);
    pingSequence = (pingSequence + 1) >>> 0;
    view.setUint32(1, pingSequence);
    try {
        socket.send(packet);
        pendingPing = { sequence: pingSequence, sentAt: now };
    } catch (error) {
        controlRtt = null;
        console.error('Failed to send WebSocket statistics ping:', error);
    }
}

function delta(current, old, field) {
    if (!old || current.id !== old.id || !Number.isFinite(current[field]) || !Number.isFinite(old[field])) return null;
    const value = current[field] - old[field];
    return value >= 0 ? value : null;
}

function format(value, unit, digits = 1) {
    return Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : '—';
}

function resolution(size) {
    return size?.width && size?.height ? `${size.width} × ${size.height}` : '—';
}

function rates(current, old, bytesField, framesField) {
    const seconds = old && current.id === old.id ? (current.timestamp - old.timestamp) / 1000 : 0;
    const bytes = delta(current, old, bytesField);
    const frames = delta(current, old, framesField);
    return {
        bitrate: seconds > 0 && bytes !== null ? bytes * 8 / seconds / 1000000 : null,
        fps: seconds > 0 && frames !== null ? frames / seconds : null,
    };
}

function renderWebSocket(stats) {
    const current = { ...stats, id: 'websocket' };
    const { bitrate, fps } = rates(current, previous, 'videoBytes', 'frames');
    previous = current;
    const codec = GetSessionConfigValue('video_codec') || getSetting('video_codec') || '—';
    panel.textContent = [
        'WebSocket / WebCodecs',
        `Source: ${resolution(CurrentVideoResolution())}`,
        `SR output: ${resolution(CurrentSROutputResolution())}`,
        `Configured codec: ${codec}`,
        `Video payload: ${format(bitrate, ' Mbps')}`,
        `Decoded FPS: ${format(fps, '')}`,
        `SR FPS: ${format(CurrentSRFps(), '')}`,
        `Control RTT: ${format(controlRtt, ' ms')}`,
        `Decode queue: ${format(stats.decodeQueueSize, '', 0)}`,
        `Skipped (queue / keyframe wait): ${stats.queueDrops} / ${stats.waitingDrops}`,
    ].join('\n');
}

function renderWebRTC(report) {
    const entries = Array.from(report.values());
    const video = entries.find(item => item.type === 'inbound-rtp' && (item.kind === 'video' || item.mediaType === 'video'));
    const transport = entries.find(item => item.type === 'transport' && item.selectedCandidatePairId);
    const nominatedPairs = entries.filter(item => item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded');
    const pair = transport ? report.get(transport.selectedCandidatePairId)
        : nominatedPairs.length === 1 ? nominatedPairs[0] : null;
    const codec = video?.codecId ? report.get(video.codecId) : null;
    const { bitrate, fps } = video ? rates(video, previous, 'bytesReceived', 'framesDecoded') : {};
    const lost = video ? delta(video, previous, 'packetsLost') : null;
    const received = video ? delta(video, previous, 'packetsReceived') : null;
    const loss = lost !== null && received !== null && lost + received > 0 ? 100 * lost / (lost + received) : null;
    previous = video || null;
    panel.textContent = [
        'WebRTC',
        `Source: ${resolution(CurrentVideoResolution())}`,
        `SR output: ${resolution(CurrentSROutputResolution())}`,
        `Codec: ${codec?.mimeType || '—'}`,
        `Video payload: ${format(bitrate, ' Mbps')}`,
        `Decoded FPS: ${format(fps, '')}`,
        `SR FPS: ${format(CurrentSRFps(), '')}`,
        `RTT: ${format(Number.isFinite(pair?.currentRoundTripTime) ? pair.currentRoundTripTime * 1000 : null, ' ms')}`,
        `RTP loss: ${format(loss, '%')}`,
        `RTP jitter: ${format(Number.isFinite(video?.jitter) ? video.jitter * 1000 : null, ' ms')}`,
    ].join('\n');
}

async function sampleWebRTC(sampleGeneration) {
    RequestSRStatistics();
    try {
        const pc = GetPeerConnection();
        if (!pc) throw new Error('WebRTC connection is not available');
        const report = await pc.getStats();
        if (enabled && generation === sampleGeneration) renderWebRTC(report);
    } catch (error) {
        if (enabled && generation === sampleGeneration) {
            console.error('Failed to collect WebRTC statistics:', error);
            panel.textContent = 'WebRTC statistics unavailable';
            previous = null;
        }
    } finally {
        if (enabled && generation === sampleGeneration) {
            timer = setTimeout(() => sampleWebRTC(sampleGeneration), 1000);
        }
    }
}

worker.addEventListener('message', event => {
    if (enabled && protocol === 'websocket' && event.data.type === 'statistics' && event.data.generation === generation) {
        renderWebSocket(event.data);
    }
});

if (protocol === 'websocket') {
    GetControlWebSocket().addEventListener('message', event => {
        if (!enabled || !pendingPing || !(event.data instanceof ArrayBuffer) || event.data.byteLength !== 5) return;
        const view = new DataView(event.data);
        if (view.getUint8(0) !== PING_TYPE || view.getUint32(1) !== pendingPing.sequence) return;
        const elapsed = performance.now() - pendingPing.sentAt;
        controlRtt = elapsed < PING_TIMEOUT_MS ? elapsed : null;
        pendingPing = null;
    });
}

button.setAttribute('aria-pressed', 'false');
button.addEventListener('click', () => {
    enabled = !enabled;
    generation++;
    previous = null;
    pendingPing = null;
    controlRtt = null;
    SetSRStatisticsEnabled(enabled);
    clearTimeout(timer);
    clearInterval(timer);
    panel.hidden = !enabled;
    button.classList.toggle('active', enabled);
    button.setAttribute('aria-pressed', String(enabled));
    if (protocol === 'websocket') {
        worker.postMessage({ type: 'toggle-statistics', enabled });
        if (enabled) {
            panel.textContent = 'WebSocket statistics: collecting…';
            const request = () => {
                pingControlSocket();
                RequestSRStatistics();
                worker.postMessage({ type: 'get-statistics', generation });
            };
            request();
            timer = setInterval(request, 1000);
        }
    } else if (enabled && protocol === 'webrtc') {
        panel.textContent = 'WebRTC statistics: collecting…';
        sampleWebRTC(generation);
    } else if (enabled) {
        panel.textContent = `Statistics unavailable for ${protocol || 'unknown protocol'}`;
    }
});
