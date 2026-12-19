import { getRemoteCanvas } from '../../../screen.js';
import { CurrentVideoResolution } from '../../../connection.js';
// 返回 0 ~ 65535 的归一化坐标，自动扣除 object-fit: contain 产生的黑边
export function NormalizeCoords(clientX, clientY) {
    const canvas = getRemoteCanvas();
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    // 优先使用最新的视频流分辨率（防止开启 WebSR 后 Android 旋转屏幕导致 canvas2d 尺寸未更新）
    const { width: videoW, height: videoH } = CurrentVideoResolution?.() || {
        width: canvas.width,
        height: canvas.height
    };
    if (!videoW || !videoH) return null;

    const containerRatio = rect.width / rect.height;
    const videoRatio = videoW / videoH;

    let renderWidth, renderHeight, offsetX, offsetY;

    if (videoRatio > containerRatio) {
        // 视频比容器更宽 -> 上下有黑边（如你截图中的横屏状态）
        renderWidth = rect.width;
        renderHeight = rect.width / videoRatio;
        offsetX = 0;
        offsetY = (rect.height - renderHeight) / 2;
    } else {
        // 视频比容器更高 -> 左右有黑边（如 Android 切到竖屏时）
        renderHeight = rect.height;
        renderWidth = rect.height * videoRatio;
        offsetX = (rect.width - renderWidth) / 2;
        offsetY = 0;
    }

    // 减去黑边偏移，得到相对于真实画面左上角的坐标
    const relX = (clientX - rect.left) - offsetX;
    const relY = (clientY - rect.top) - offsetY;

    // 点击在黑边区域外时忽略（如果是拖拽过程不想断触，可去掉这行直接靠下面的 clamp 吸附边缘）
    if (relX < 0 || relY < 0 || relX > renderWidth || relY > renderHeight) {
        return null;
    }

    return {
        x: Math.max(0, Math.min(65535, Math.round((relX / renderWidth) * 65535))),
        y: Math.max(0, Math.min(65535, Math.round((relY / renderHeight) * 65535))),
    };
}