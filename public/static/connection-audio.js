let audioCtx = null;
let workletNode = null;
let initPromise = null;

function setupAutoplayUnlock() {
    const unlock = () => {
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        if (audioCtx && audioCtx.state === 'running') {
            window.removeEventListener('pointerdown', unlock, true);
            window.removeEventListener('keydown', unlock, true);
        }
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
}

export async function initAudioPipeline(streamWorker) {
    if (!streamWorker) return;

    if (!initPromise) {
        initPromise = (async () => {
            audioCtx = new AudioContext({
                sampleRate: 48000,
                latencyHint: 'interactive'
            });
            setupAutoplayUnlock();

            await audioCtx.audioWorklet.addModule('/static/connection-audio-worklet.js');

            workletNode = new AudioWorkletNode(audioCtx, 'pcm-ring-buffer-processor', {
                numberOfInputs: 0,
                numberOfOutputs: 1,
                outputChannelCount: [2]
            });
            workletNode.connect(audioCtx.destination);
        })().catch((err) => {
            initPromise = null;
            console.error('[AudioWorklet] Initialization failed:', err);
            throw err;
        });
    }

    await initPromise;
    bindAudioChannel(streamWorker);
}

function bindAudioChannel(streamWorker) {
    if (!workletNode || !streamWorker) return;
    const channel = new MessageChannel();
    workletNode.port.postMessage({ type: 'bind-port', port: channel.port2 }, [channel.port2]);
    streamWorker.postMessage({ type: 'set-audio-port', port: channel.port1 }, [channel.port1]);
}

// 供 connection.js 在重连创建新的 streamWorker 时调用
export function syncAudioWithStreamWorker(newStreamWorker) {
    if (!newStreamWorker) return;
    if (!workletNode) {
        initAudioPipeline(newStreamWorker);
        return;
    }
    bindAudioChannel(newStreamWorker);
}

export function resetAudioBuffer() {
    workletNode?.port.postMessage({ type: 'reset' });
}