// websr/worker.js
import WebSR from 'https://esm.sh/@websr/websr';

let websr = null;
let outputCanvas = null;
let sourcePort = null;

// 渲染状态控制
let isProcessing = false;
let pendingFrame = null;
let lastOutWidth = 0;
let lastOutHeight = 0;
let forceNotifyDone = true; // 首次启动及每次重置后，首帧渲染完成必定通知主线程
let renderedFrames = 0;
let resetGeneration = 0;

function bindSourcePort(port) {
    if (sourcePort) {
        sourcePort.onmessage = null;
        sourcePort.close();
    }
    clearPendingFrame();

    sourcePort = port;
    sourcePort.onmessage = (event) => {
        if (event.data.type === 'frame') {
            handleIncomingFrame(event.data.frame);
        }
    };
}

function clearPendingFrame() {
    if (pendingFrame) {
        pendingFrame.close();
        pendingFrame = null;
    }
}

function handleIncomingFrame(frame) {
    if (!websr) {
        frame.close();
        return;
    }
    // 上一帧还在 GPU 渲染中时，丢弃排队中的旧帧，只保留最新帧
    if (isProcessing) {
        clearPendingFrame();
        pendingFrame = frame;
        return;
    }
    renderLoop(frame);
}

async function renderLoop(initialFrame) {
    let currentFrame = initialFrame;
    isProcessing = true;

    try {
        while (currentFrame) {
            const frameGeneration = resetGeneration;
            try {
                await websr.render(currentFrame);
                const rendered = frameGeneration === resetGeneration;
                if (rendered) renderedFrames++;

                // 首次渲染、从关闭状态恢复后首帧、或分辨率变化时通知主线程
                if (rendered &&
                    (forceNotifyDone || outputCanvas.width !== lastOutWidth || outputCanvas.height !== lastOutHeight)) {
                    forceNotifyDone = false;
                    lastOutWidth = outputCanvas.width;
                    lastOutHeight = outputCanvas.height;
                    self.postMessage({
                        type: 'done',
                        width: lastOutWidth,
                        height: lastOutHeight
                    });
                }
            } catch (error) {
                self.postMessage({ type: 'error', message: error.message || String(error) });
            } finally {
                currentFrame.close();
            }

            // 取出渲染期间到达的最新一帧继续画，没有则退出循环
            currentFrame = pendingFrame;
            pendingFrame = null;
        }
    } finally {
        isProcessing = false;
    }
}

async function fetchWeights(relativePath, isBinary = false) {
    const url = new URL(relativePath, import.meta.url);
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Failed to load weights (${res.status}): ${url.href}`);
    }
    return isBinary ? WebSR.parseBinaryWeights(await res.arrayBuffer()) : res.json();
}

self.onmessage = async (event) => {
    const { type } = event.data;

    // 接收来自主线程分配的直连端口（支持随时切换 WebRTC / WS 源）
    if (type === 'set-source-port') {
        bindSourcePort(event.data.port);
        return;
    }

    // 主线程关闭超分时调用：清理残留帧，并重置首帧通知标志
    if (type === 'reset') {
        resetGeneration++;
        clearPendingFrame();
        forceNotifyDone = true;
        return;
    }

    if (type === 'get-statistics') {
        self.postMessage({
            type: 'statistics',
            generation: event.data.generation,
            frames: renderedFrames,
            timestamp: performance.now()
        });
        return;
    }

    if (type === 'init') {
        outputCanvas = event.data.canvas;
        forceNotifyDone = true;
        if (event.data.port) {
            bindSourcePort(event.data.port);
        }
        try {
            const gpu = await WebSR.initWebGPU();
            if (!gpu) {
                throw new Error('This browser or device does not support WebGPU');
            }

            let resolution_width = event.data.resolution_width || 1280;
            let resolution_height = event.data.resolution_height || 720;
            if (resolution_width < resolution_height) {
                [resolution_width, resolution_height] = [resolution_height, resolution_width];
            }

            let network_name, weights;
            if (isMobile()) {
                network_name = "anime4k/cnn-2x-s";
                weights = await fetchWeights('./cnn-2x-s-an.json');
            } else if (isLowerThan1080P(resolution_width, resolution_height)) {
                network_name = "websr/cnn-s";
                weights = await fetchWeights('./cnn-s.bin', true);
            } else if (is1080P(resolution_width, resolution_height)) {
                network_name = "anime4k/cnn-2x-m";
                weights = await fetchWeights('./cnn-2x-m-an.json');
            } else if (isEqualHigherThan4K(resolution_width, resolution_height)) {
                network_name = "anime4k/cnn-restore-m";
                weights = await fetchWeights('./cnn-restore-m-an.json');
            } else {
                network_name = "anime4k/cnn-2x-s";
                weights = await fetchWeights('./cnn-2x-s-an.json');
            }

            console.log('Selected network:', network_name);

            websr = new WebSR({
                network_name,
                weights,
                gpu,
                canvas: outputCanvas
            });

            self.postMessage({ type: 'ready' });
        } catch (error) {
            self.postMessage({ type: 'error', message: error.message || String(error) });
        }
        return;
    }

    if (type === 'frame') {
        console.warn('Received frame directly. Use MessageChannel port instead.');
    }
};

function isMobile() {
    return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ||
        (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent));
}
function isLowerThan1080P(w, h) { return w < 1920 || h < 1080; }
function isEqualHigherThan4K(w, h) { return w >= 3840 || h >= 2160; }
function is1080P(w, h) { return w === 1920 && h === 1080; }


// 主线程关闭超分时的配套调用
// 在主线程关闭 WebSR 的分支里顺手补一句 websrWorker.postMessage({ type: 'reset' }) 即可：

// JavaScript
// // 关闭超分时
// streamWorker.postMessage({ type: 'toggle-sr', enabled: false });
// websrWorker?.postMessage({ type: 'reset' }); // 清理残帧并重置 done 触发器
// canvasSR.style.opacity = '0';
// canvas2D.style.opacity = '1';