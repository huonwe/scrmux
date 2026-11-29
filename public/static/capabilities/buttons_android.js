import { addControlButton, addControlSeparator } from '../screen.js';
import { SendPacket } from '../connection.js';
import { UHIDKeyboardEnabled } from './uhid_keyboard.js';
import { UHIDVolumePress } from './uhid_volume.js';

const TYPE_KEY = 0x00; // key event
const TYPE_KEY_ACTION_DOWN = 0;
const TYPE_KEY_ACTION_UP = 1;

function homeButton() {
    // KEYCODE_HOME = 3
    const KEYCODE_HOME = 3;

    // Send Down
    let p = createKeyPacket(TYPE_KEY_ACTION_DOWN, KEYCODE_HOME);
    SendPacket(p);

    // Send Up
    p = createKeyPacket(TYPE_KEY_ACTION_UP, KEYCODE_HOME);
    SendPacket(p);
}

function volumeUpButton() {
    // 优先走内核 UHID 虚拟音量键（Consumer Control）——对系统而言等同真实
    // 外接键盘，系统级界面也接受；不可用时回退到 scrcpy 按键注入。
    if (UHIDKeyboardEnabled()) {
        UHIDVolumePress('up')
    }
    const KEYCODE_VOLUME_UP = 24;
    let p = createKeyPacket(TYPE_KEY_ACTION_DOWN, KEYCODE_VOLUME_UP);
    SendPacket(p);
    p = createKeyPacket(TYPE_KEY_ACTION_UP, KEYCODE_VOLUME_UP);
    SendPacket(p);
}

function volumeDownButton() {
    if (UHIDKeyboardEnabled()) {
        UHIDVolumePress('down');
    }
    const KEYCODE_VOLUME_DOWN = 25;
    let p = createKeyPacket(TYPE_KEY_ACTION_DOWN, KEYCODE_VOLUME_DOWN);
    SendPacket(p);
    p = createKeyPacket(TYPE_KEY_ACTION_UP, KEYCODE_VOLUME_DOWN);
    SendPacket(p);
}

function powerButton() {
    const KEYCODE_POWER = 26;
    let p = createKeyPacket(TYPE_KEY_ACTION_DOWN, KEYCODE_POWER);
    SendPacket(p);
    p = createKeyPacket(TYPE_KEY_ACTION_UP, KEYCODE_POWER);
    SendPacket(p);
}

function pressButton(keyCode) {
    let p = createKeyPacket(TYPE_KEY_ACTION_DOWN, keyCode);
    SendPacket(p);
}

function releaseButton(keyCode) {
    let p = createKeyPacket(TYPE_KEY_ACTION_UP, keyCode);
    SendPacket(p);
}

function backButton() {
    const KEYCODE_BACK = 4;
    let p = createKeyPacket(TYPE_KEY_ACTION_DOWN, KEYCODE_BACK);
    SendPacket(p);
    p = createKeyPacket(TYPE_KEY_ACTION_UP, KEYCODE_BACK);
    SendPacket(p);
}

function menuButton() {
    const KEYCODE_APP_SWITCH = 187;
    let p = createKeyPacket(TYPE_KEY_ACTION_DOWN, KEYCODE_APP_SWITCH);
    SendPacket(p);
    p = createKeyPacket(TYPE_KEY_ACTION_UP, KEYCODE_APP_SWITCH);
    SendPacket(p);
}





const TYPE_ROTATE = 0x0B; // rotate event
function createRotatePacket() {
    const buffer = new ArrayBuffer(1);
    const view = new DataView(buffer);
    view.setUint8(0, TYPE_ROTATE);
    return buffer;
}
function createKeyPacket(action, keyCode) {
    const buffer = new ArrayBuffer(4);
    const view = new DataView(buffer);
    view.setUint8(0, TYPE_KEY);
    view.setUint8(1, action);
    view.setUint16(2, keyCode);
    return buffer;
}

import { RemoteCapabilities, CurrentVideoResolution } from '../connection.js';

let mannualRotated = false
let resizeTimer = null;
let lastRotateAt = 0;
const ROTATE_COOLDOWN_MS = 1000; // 冷却时间：等待 Android 完成旋转并回传新分辨率帧
function rotateButton() {
    let p = createRotatePacket();
    SendPacket(p);
    mannualRotated = true;
}

function checkOrientation() {
    if (mannualRotated || !RemoteCapabilities()?.can_control || !RemoteCapabilities()?.is_android) return;

    // 冷却期内跳过检测，防止新分辨率尚未生效时重复发送旋转指令
    if (Date.now() - lastRotateAt < ROTATE_COOLDOWN_MS) return;
    console.log("Current video resolution:", CurrentVideoResolution());
    const { width, height } = CurrentVideoResolution();
    
    if (!width || !height) return;

    // 排除正方形窗口边界情况
    if (window.innerWidth === window.innerHeight) return;

    const isPagePortrait = window.innerHeight > window.innerWidth;
    const isVideoLandscape = width > height;

    // 仅在“浏览器调成竖屏”且“Android 仍是横屏”时发送旋转
    // （如果后续想改成双向自动跟随，把条件改回 isPagePortrait === isVideoLandscape 即可）
    if (isPagePortrait == isVideoLandscape) {
        lastRotateAt = Date.now();
        SendPacket(createRotatePacket());
    }
}

// 必须用 clearTimeout 做防抖，等用户停止拖动窗口 250ms 后再执行一次
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(checkOrientation, 250);
});


// addControlSeparator();
addControlButton('volumeUpButton', 'volume up',
    'M3 9v6h4l5 5V4L7 9H3zm13 2h2V9h2v2h2v2h-2v2h-2v-2h-2z')
    .addEventListener('click', volumeUpButton);
addControlButton('volumeDownButton', 'volume down',
    'M3 9v6h4l5 5V4L7 9H3zm13 2h5v2h-5z')
    .addEventListener('click', volumeDownButton);
// window.document.querySelector('#powerButton').addEventListener('click', powerButton);
const power = addControlButton('powerButton', 'power',
    'M13 3h-2v10h2V3zm4.83 2.17-1.42 1.42C17.99 7.86 19 9.81 19 12c0 3.87-3.13 7-7 7s-7-3.13-7-7c0-2.19 1.01-4.14 2.58-5.42L6.17 5.17C4.23 6.82 3 9.26 3 12c0 4.97 4.03 9 9 9s9-4.03 9-9c0-2.74-1.23-5.18-3.17-6.83z');
power.addEventListener('mousedown', () => pressButton(26));
power.addEventListener('mouseup', () => releaseButton(26));
power.addEventListener('mouseleave', () => releaseButton(26));
addControlButton('backButton', 'back', 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z')
    .addEventListener('click', backButton);
addControlButton('homeButton', 'home', 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z')
    .addEventListener('click', homeButton);
addControlButton('menuButton', 'menu', 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z')
    .addEventListener('click', menuButton);
addControlSeparator();
addControlButton('rotateButton', 'rotate', 'M5 10a7 7 0 0 1 7-7v3l4-4-4-4v3a9 9 0 0 0-9 9h2zm14 4a7 7 0 0 1-7 7v-3l-4 4 4 4v-3a9 9 0 0 0 9-9h-2z')
    .addEventListener('click', rotateButton);
