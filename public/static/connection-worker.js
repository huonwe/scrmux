// connection-worker.js
// ================= 0. 协议常量（请与 Go 端 kind 枚举保持一致） =================
const MEDIA_KIND_VIDEO = 0; // 如果 Go 端定义视频为 1 或 'v'.charCodeAt(0)，改这里即可
const MEDIA_KIND_AUDIO = 1;

// ================= 1. 渲染与路由状态 =================
let ctx2d = null;
let canvas2d = null;

let audioPort = null; // 指向 audioWorklet 的 MessagePort

// ================= WebSR 旁路状态 =================
let srPort = null; // 指向 websrWorker 的 MessagePort
let srEnabled = false; // 仅通过布尔值控制路由，连端口都不用反复关闭重建

// ================= OCR 旁路状态 =================
let ocrPort = null;
let ocrEnabled = false;
let lastOcrSampleTime = 0;
let ocrSampleInterval = 200; // 默认每 200ms 采样一帧

let currentWidth = 0;
let currentHeight = 0;

let videoDecoder = null;
let audioDecoder = null;
let ws = null;
let webrtcReader = null;
let waitingForKeyFrame = true;
let statistics = null;
const decodeStartTimes = new Map();

// 统一视频帧出口：WebRTC 和 WebSocket 解出来的 VideoFrame 全部汇合于此
function emitFrame(frame) {
  if (statistics) {
    statistics.frames++
    const start = decodeStartTimes.get(frame.timestamp);
    if (start !== undefined) {
      decodeStartTimes.delete(frame.timestamp);
      const sample = performance.now() - start;
      if (sample >= 0) {
        statistics.decodeLatencyMs =
          statistics.decodeLatencyMs === null
            ? sample
            : (statistics.decodeLatencyMs * 7 + sample) / 8;
      }
    }
  };
  // 1. 分辨率变化通知主线程（保持不变）
  if (frame.displayWidth !== currentWidth || frame.displayHeight !== currentHeight) {
    currentWidth = frame.displayWidth;
    currentHeight = frame.displayHeight;
    self.postMessage({
      type: 'resolution',
      width: currentWidth,
      height: currentHeight
    });
  }

  // ================= 新增：OCR 旁路节流分发 =================
  if (ocrEnabled && ocrPort) {
    const now = performance.now();
    if (now - lastOcrSampleTime >= ocrSampleInterval) {
      lastOcrSampleTime = now;
      try {
        // clone() 仅增加底层显存纹理引用计数（零像素拷贝），所有权转移后由 ocrWorker 负责 close()
        const clonedFrame = frame.clone();
        ocrPort.postMessage({ type: 'ocr-frame', frame: clonedFrame }, [clonedFrame]);
      } catch (err) {
        console.warn('[streamWorker] Failed to clone VideoFrame for OCR:', err);
      }
    }
  }

  // 2. 分支 A：已开启 WebSR，零拷贝转移给 websrWorker（保持不变）
  if (srEnabled && srPort) {
    srPort.postMessage({ type: 'frame', frame }, [frame]);
    return;
  }

  // 3. 分支 B：未开启 WebSR，直接渲染 2D（保持不变）
  if (ctx2d && canvas2d) {
    if (canvas2d.width !== frame.displayWidth || canvas2d.height !== frame.displayHeight) {
      canvas2d.width = frame.displayWidth;
      canvas2d.height = frame.displayHeight;
    }
    ctx2d.drawImage(frame, 0, 0);
  }
  frame.close();
}

// ================= 2. 编解码器与协议解析工具 =================
function resolveVideoCodec(codec) {
  if (!codec) return 'avc1.42E01E';
  switch (codec.toLowerCase()) {
    case 'h264':
    case 'avc':
      return 'avc1.42E01E'; // Annex-B 裸流带 SPS/PPS 时，浏览器会自动适配实际 Profile/Level
    case 'h265':
    case 'hevc':
      return 'hev1.1.6.L93.B0';
    case 'av1':
      return 'av01.0.13M.08';
    default:
      return codec; // 若主线程已传完整字符串（如 avc1.640028）则原样透传
  }
}

// 对应 Go: [0]=kind, [1]=keyFrame, [2:10]=pts(BigEndian uint64), [10:]=payload
function parseMediaPacket(buffer) {
  if (buffer.byteLength <= 10) return null;

  const view = new DataView(buffer);
  const kind = view.getUint8(0);
  const isKey = view.getUint8(1) === 1;
  // WebCodecs 的 timestamp 单位为微秒（µs）；若 Go 端发的是毫秒请 * 1000，纳秒请 / 1000n
  const pts = Number(view.getBigUint64(2, false));
  // 零拷贝切片视图，不产生内存复制
  const payload = new Uint8Array(buffer, 10);

  return { kind, isKey, pts, payload };
}

// ================= 3. 资源清理 =================
async function cleanup() {
  if (ws) {
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    ws.close();
    ws = null;
  }
  if (webrtcReader) {
    await webrtcReader.cancel().catch(() => { });
    webrtcReader = null;
  }
  if (videoDecoder) {
    if (videoDecoder.state !== 'closed') videoDecoder.close();
    videoDecoder = null;
  }
  if (audioDecoder) {
    if (audioDecoder.state !== 'closed') audioDecoder.close();
    audioDecoder = null;
  }
  waitingForKeyFrame = true;
  decodeStartTimes.clear();
}

// ================= 4. WebSocket + WebCodecs 模式 =================
async function startWebSocketMode(url, videoCodec, audioCodec = 'opus', shareToken) {
  await cleanup();

  ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';


  // 1. 初始化视频解码器
  try {
    videoDecoder = new VideoDecoder({
      output: (frame) => emitFrame(frame),
      error: (err) => {
        console.error('VideoDecoder error:', err);
        self.postMessage({ type: 'error', source: 'video-decoder', message: err.message });
      }
    });
    videoDecoder.configure({
      codec: resolveVideoCodec(videoCodec),
      optimizeForLatency: true
    });
  } catch (err) {
    console.error('Failed to initialize VideoDecoder:', err, "Usually It's because you didn't turn on TLS.");
    self.postMessage({ type: 'error', source: 'video-decoder', message: err.message + " Usually It's because you didn't turn on TLS." });
  }

  // 2. 初始化 Opus 音频解码器（Worker 无 AudioContext，解码出的 AudioData 零拷贝转给主线程播放）
  if (audioCodec) {
    audioDecoder = new AudioDecoder({
      output: (audioData) => {
        const frames = audioData.numberOfFrames;
        const channels = audioData.numberOfChannels;

        // 提取标准 f32-planar PCM 数据并立即关闭 AudioData
        const left = new Float32Array(frames);
        audioData.copyTo(left, { planeIndex: 0, format: 'f32-planar' });

        let right = null;
        const transferList = [left.buffer];
        if (channels > 1) {
          right = new Float32Array(frames);
          audioData.copyTo(right, { planeIndex: 1, format: 'f32-planar' });
          transferList.push(right.buffer);
        }
        audioData.close();

        // 零拷贝转移底层 ArrayBuffer 给 AudioWorklet 线程
        if (audioPort) {
          audioPort.postMessage({ left, right }, transferList);
        }
      },
      error: (err) => {
        console.error('AudioDecoder error:', err);
        self.postMessage({ type: 'error', source: 'audio-decoder', message: err.message });
      }
    });
    audioDecoder.configure({
      codec: audioCodec, // 'opus'
      sampleRate: 48000,
      numberOfChannels: 2
    });
  }

  // 3. 建立 WebSocket 连接
  ws.onopen = () => {
    if (shareToken) ws.send(JSON.stringify({ token: shareToken }));
    self.postMessage({ type: 'ws-status', status: 'connected' });
  };

  ws.onmessage = (event) => {
    if (typeof event.data === 'string') {
      if (shareToken) {
        try {
          const message = JSON.parse(event.data);
          if (message.status === 'error') {
            self.postMessage({ type: 'error', source: 'websocket', message: message.message || 'Stream connection failed' });
          }
        } catch (error) {
          self.postMessage({ type: 'error', source: 'websocket', message: 'Invalid stream response' });
        }
      }
      self.postMessage({ type: 'ws-text', data: event.data });
      return;
    }

    const packet = parseMediaPacket(event.data);
    if (!packet) return;

    // --- 视频包分流 ---
    if (packet.kind === MEDIA_KIND_VIDEO) {
      if (statistics) statistics.videoBytes += packet.payload.byteLength;
      if (!videoDecoder || videoDecoder.state !== 'configured') return;

      // 首帧必须是关键帧，否则丢弃直到等来下一个 IDR 帧
      if (waitingForKeyFrame) {
        if (!packet.isKey) {
          if (statistics) statistics.waitingDrops++;
          return;
        }
        waitingForKeyFrame = false;
      }

      // 弱网防积压：队列超过 5 帧时丢弃非关键帧保证低延迟
      if (videoDecoder.decodeQueueSize > 5 && !packet.isKey) {
        if (statistics) statistics.queueDrops++;
        return;
      }

      if (statistics) {
        if (decodeStartTimes.size > 60) {
          decodeStartTimes.delete(decodeStartTimes.keys().next().value);
        }
        decodeStartTimes.set(packet.pts, performance.now());
      }

      videoDecoder.decode(new EncodedVideoChunk({
        type: packet.isKey ? 'key' : 'delta',
        timestamp: packet.pts,
        data: packet.payload
      }));
      return;
    }

    // --- 音频包分流 ---
    if (packet.kind === MEDIA_KIND_AUDIO) {
      if (!audioDecoder || audioDecoder.state !== 'configured') return;
      if (audioDecoder.decodeQueueSize > 3) return;

      audioDecoder.decode(new EncodedAudioChunk({
        type: 'key', // Opus 每个包都是独立帧，固定填 'key'
        timestamp: packet.pts,
        data: packet.payload
      }));
    }
  };

  ws.onerror = () => {
    self.postMessage({ type: 'ws-status', status: 'error' });
  };

  ws.onclose = (event) => {
    self.postMessage({ type: 'ws-status', status: 'closed', code: event.code });
  };
}

// ================= 5. WebRTC 模式 =================
async function startWebRTCMode(readable) {
  await cleanup();
  webrtcReader = readable.getReader();

  try {
    while (true) {
      const { done, value: frame } = await webrtcReader.read();
      if (done) break;
      emitFrame(frame);
    }
  } catch (err) {
    console.error('WebRTC reader error:', err);
  }
}

// ================= 6. Worker 消息入口 =================
self.onmessage = async (e) => {
  const msg = e.data;

  // 允许在任意启动消息中顺带绑定 2D 画布（兼容你的直接初始化写法）
  if (msg.canvas) {
    if (srPort) {
      srPort.close();
      srPort = null;
    }
    canvas2d = msg.canvas;
    ctx2d = canvas2d.getContext('2d');
  }

  switch (msg.type) {
    case 'bind-2d-canvas':
      break;

    // ================= 绑定 Audio 直连端口 =================
    case 'set-audio-port':
      if (audioPort) {
        audioPort.close();
      }
      audioPort = msg.port;
      break;

    // ================= 绑定 WebSR 直连端口 =================
    case 'set-sr-port':
      srPort = msg.port;
      break;
    // ================= 开启/关闭 WebSR 旁路 =================
    case 'toggle-sr':
      srEnabled = msg.enabled;
      break;

    // ================= 绑定 OCR 直连端口 =================
    case 'set-ocr-port':
      if (ocrPort) {
        ocrPort.close();
      }
      ocrPort = msg.port;
      if (typeof msg.interval === 'number' && msg.interval > 0) {
        ocrSampleInterval = msg.interval;
      }
      break;

    // ================= 开启/关闭 OCR 旁路采样 =================
    case 'toggle-ocr':
      ocrEnabled = Boolean(msg.enabled);
      if (typeof msg.interval === 'number' && msg.interval > 0) {
        ocrSampleInterval = msg.interval;
      }
      // 每次开启时重置计时器，确保下一帧立即触发首帧采样
      if (ocrEnabled) {
        lastOcrSampleTime = 0;
      }
      break;

    case 'toggle-statistics':
      decodeStartTimes.clear();
      statistics = msg.enabled
        ? { frames: 0, videoBytes: 0, waitingDrops: 0, queueDrops: 0, decodeLatencyMs: null }
        : null;
      break;

    case 'get-statistics':
      if (statistics) {
        self.postMessage({
          type: 'statistics',
          generation: msg.generation,
          timestamp: performance.now(),
          ...statistics,
          decodeQueueSize: videoDecoder?.state === 'configured' ? videoDecoder.decodeQueueSize : null
        });
      }
      break;

    case 'start-webrtc':
      await startWebRTCMode(msg.readable);
      break;
    // ================= 处理单帧视频数据 =================
    case 'video-frame': // For firefox fallback single-frame mode
      if (msg.frame) {
        const frame = msg.frame;
        emitFrame(frame);
      }
      break;

    case 'start-websocket': {
      const { session_id, video_codec, audio_codec = 'opus', shareToken } = msg;
      console.log('Starting WebSocket mode with sessionID:', session_id);
      const protocol = self.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({ transport_for: session_id });
      const path = shareToken ? '/shared/screen/ws' : '/screen/ws';
      const url = `${protocol}//${self.location.host}${path}?${params}`;
      await startWebSocketMode(url, video_codec, audio_codec, shareToken);
      break;
    }

    case 'stop':
      await cleanup();
      break;
  }
};