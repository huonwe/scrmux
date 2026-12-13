// /static/capabilities/statistics.js
import { definePlugin, PERMISSIONS } from '@scrmux/sdk';

const STATS_ICON_PATH = 'M3 3h2v18H3zm4 10h3v6H7zm5-5h3v11h-3zm5-4h3v15h-3z';
const PING_TIMEOUT_MS = 3000;

const OVERLAY_CSS = `
#stream-statistics:not([hidden]) {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 20;
    width: 280px;
    max-width: calc(100% - 24px);
    box-sizing: border-box;
    padding: 10px 12px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.4);
    color: #fff;
    font: 12px/1.5 monospace;
    white-space: pre-wrap;
    pointer-events: none;
}`

function delta(current, old, field) {
    if (!old || current.id !== old.id || !Number.isFinite(current[field]) || !Number.isFinite(old[field])) {
        return null;
    }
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
        bitrate: seconds > 0 && bytes !== null ? (bytes * 8) / seconds / 1000000 : null,
        fps: seconds > 0 && frames !== null ? frames / seconds : null,
    };
}

export default definePlugin({
    id: 'scrmux.builtin.statistics',
    name: 'Stream Statistics',
    version: '1.0.0',
    description: 'Real-time bitrate, FPS, RTT, packet loss, and decode queue HUD.',
    author: 'scrmux',
    iconPath: STATS_ICON_PATH,
    permissions: [
        PERMISSIONS.UI_TOOLBAR,
        PERMISSIONS.UI_OVERLAY,
        PERMISSIONS.SCREEN_READ,
    ],
    toolbarButtons: [
        {
            id: 'statisticsToggleBtn',
            title: 'Stream statistics',
            iconPath: STATS_ICON_PATH,
            toggle: true,
        },
    ],

    setup(ctx) {
        const protocol = ctx.net.getProtocol();
        const worker = ctx.session.getStreamWorker();
        ctx.ui.injectStyle(OVERLAY_CSS);
        const overlay = ctx.ui.createOverlay('scrmux-statistics-overlay');
        const panel = document.createElement('div');
        panel.id = 'stream-statistics';
        panel.hidden = true;
        overlay.appendChild(panel);

        let enabled = false;
        let generation = 0;
        let timer = null;
        let previous = null;
        let pingInFlight = false;
        let controlRtt = null;

        function clearTimers() {
            clearTimeout(timer);
            clearInterval(timer);
            timer = null;
        }

        function probeControlRtt(sampleGen) {
            if (pingInFlight) return;
            pingInFlight = true;
            ctx.net.ping(PING_TIMEOUT_MS).then((rtt) => {
                pingInFlight = false;
                if (enabled && generation === sampleGen) {
                    controlRtt = rtt;
                }
            });
        }

        function renderWebSocket(stats) {
            const current = { ...stats, id: 'websocket' };
            const { bitrate, fps } = rates(current, previous, 'videoBytes', 'frames');
            previous = current;

            const srStats = ctx.screen.getSrStats();
            const codec =
                ctx.session.getConfigValue('video_codec') ||
                ctx.session.getSetting?.('video_codec') ||
                '—';

            panel.textContent = [
                'WebSocket / WebCodecs',
                `Source: ${resolution(ctx.screen.getVideoResolution())}`,
                `SR output: ${resolution(srStats.outputResolution)}`,
                `Configured codec: ${codec}`,
                `Video payload: ${format(bitrate, ' Mbps')}`,
                `Decoded FPS: ${format(fps, '')}`,
                `SR FPS: ${format(srStats.fps, '')}`,
                `Control RTT: ${format(controlRtt, ' ms')}`,
                `Decode queue: ${format(stats.decodeQueueSize, '', 0)}`,
                `Skipped (queue / keyframe wait): ${stats.queueDrops} / ${stats.waitingDrops}`,
            ].join('\n');
        }

        function renderWebRTC(report) {
            const entries = Array.from(report.values());
            const video = entries.find(
                (item) => item.type === 'inbound-rtp' && (item.kind === 'video' || item.mediaType === 'video')
            );
            const transport = entries.find((item) => item.type === 'transport' && item.selectedCandidatePairId);
            const nominatedPairs = entries.filter(
                (item) => item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded'
            );
            const pair = transport
                ? report.get(transport.selectedCandidatePairId)
                : nominatedPairs.length === 1
                  ? nominatedPairs[0]
                  : null;
            const codec = video?.codecId ? report.get(video.codecId) : null;
            const { bitrate, fps } = video ? rates(video, previous, 'bytesReceived', 'framesDecoded') : {};
            const lost = video ? delta(video, previous, 'packetsLost') : null;
            const received = video ? delta(video, previous, 'packetsReceived') : null;
            const loss =
                lost !== null && received !== null && lost + received > 0 ? (100 * lost) / (lost + received) : null;
            previous = video || null;

            const srStats = ctx.screen.getSrStats();

            panel.textContent = [
                'WebRTC',
                `Source: ${resolution(ctx.screen.getVideoResolution())}`,
                `SR output: ${resolution(srStats.outputResolution)}`,
                `Codec: ${codec?.mimeType || '—'}`,
                `Video payload: ${format(bitrate, ' Mbps')}`,
                `Decoded FPS: ${format(fps, '')}`,
                `SR FPS: ${format(srStats.fps, '')}`,
                `RTT: ${format(Number.isFinite(pair?.currentRoundTripTime) ? pair.currentRoundTripTime * 1000 : null, ' ms')}`,
                `RTP loss: ${format(loss, '%')}`,
                `RTP jitter: ${format(Number.isFinite(video?.jitter) ? video.jitter * 1000 : null, ' ms')}`,
            ].join('\n');
        }

        async function sampleWebRTC(sampleGeneration) {
            ctx.screen.requestSrStats();
            try {
                const report = await ctx.net.getStats();
                if (!report) throw new Error('WebRTC connection is not available');
                if (enabled && generation === sampleGeneration) {
                    renderWebRTC(report);
                }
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

        if (worker) {
            worker.addEventListener(
                'message',
                (event) => {
                    if (
                        enabled &&
                        protocol === 'websocket' &&
                        event.data.type === 'statistics' &&
                        event.data.generation === generation
                    ) {
                        renderWebSocket(event.data);
                    }
                },
                { signal: ctx.signal }
            );
        }

        // 仅传入 id 与事件回调，title / iconPath / toggle 自动从 manifest.toolbarButtons 继承
        const button = ctx.ui.addButton({
            id: 'statisticsToggleBtn',
            onClick() {
                enabled = !enabled;
                generation++;
                previous = null;
                pingInFlight = false;
                controlRtt = null;

                ctx.screen.setSrStatsEnabled(enabled);
                clearTimers();
                panel.hidden = !enabled;
                button.classList.toggle('active', enabled);
                button.setAttribute('aria-pressed', String(enabled));

                if (protocol === 'websocket' && worker) {
                    worker.postMessage({ type: 'toggle-statistics', enabled });
                    if (enabled) {
                        const sampleGen = generation;
                        panel.textContent = 'WebSocket statistics: collecting…';
                        const request = () => {
                            probeControlRtt(sampleGen);
                            ctx.screen.requestSrStats();
                            worker.postMessage({ type: 'get-statistics', generation: sampleGen });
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
            },
        });
        button.setAttribute('aria-pressed', 'false');

        ctx.onCleanup(() => {
            enabled = false;
            generation++;
            clearTimers();
            try {
                ctx.screen.setSrStatsEnabled(false);
            } catch {
                // ignore
            }
            if (protocol === 'websocket' && worker) {
                try {
                    worker.postMessage({ type: 'toggle-statistics', enabled: false });
                } catch {
                    // ignore
                }
            }
        });
    },
});