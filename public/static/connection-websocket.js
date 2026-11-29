import { StreamWorker, GetSessionConfigValue } from './connection.js';

export function SetupWebSocketTransport(session_id) {
    console.log("Session ID received:", session_id);
    const sessionID = session_id;
    const streamWorker = StreamWorker();
    streamWorker.postMessage({ type: 'start-websocket', session_id: sessionID, video_codec: GetSessionConfigValue('video_codec') || getSetting('video_codec'), audio_codec: GetSessionConfigValue('audio_codec') || getSetting('audio_codec') });

    // 初始化音频上下文
    const audioCtx = new AudioContext({ sampleRate: 48000 });
    let nextPlayTime = 0;
    streamWorker.onmessage = (e) => {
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