import { addControlButton, addControlSeparator, getRemoteCanvas, PointerLocked, RequestPointerLock, ExitPointerLock } from '../screen.js';
import { SendPacket } from '../connection.js';
import { UHIDMouseEnabled, setUHIDMouseEnable, setUHIDMouseDisabled } from './state.js';

const SC_CONTROL_MSG_TYPE_UHID_CREATE = 12;
const SC_CONTROL_MSG_TYPE_UHID_INPUT = 13;
const SC_CONTROL_MSG_TYPE_UHID_DESTROY = 14; // 注意：并非所有版本都公开支持 Destroy 消息，如果没有只能靠断开连接

// UHID 鼠标状态
let lastMouseX = 0;
let lastMouseY = 0;
let mouseButtons = 0; // bit 0=左键, bit 1=右键, bit 2=中键

// 鼠标移动累积（用于批量发送）
let pendingMouseMove = { deltaX: 0, deltaY: 0, wheel: 0 };
let mouseRafScheduled = false;

// 自定义 UHID 设备 ID，避免与系统默认设备冲突
// 范围 0-65535，选择一个不太可能被占用的值
const UHID_DEVICE_ID = 2;
const UHID_DEVICE_NAME = "Virtual Mouse";

function initUHIDMouse() {
    if (UHIDMouseEnabled()) {
        console.log("UHID Mouse already initialized");
        return;
    }
    SendPacket(createUHIDDestroyPacket());
    SendPacket(createUHIDCreatePacket());
    setUHIDMouseEnable();
    console.log("UHID Mouse device created");
}

function destroyUHIDMouse() {
    if (!UHIDMouseEnabled()) {
        return;
    }
    SendPacket(createUHIDDestroyPacket());
    setUHIDMouseDisabled();
    mouseButtons = 0;
    pendingMouseMove = { deltaX: 0, deltaY: 0, wheel: 0 };
    console.log("UHID Mouse device destroyed");
}

function toggleUHIDMouse() {
    const btn = document.getElementById('uhidToggleBtn');
    if (!UHIDMouseEnabled()) {
        initUHIDMouse();
        console.log("UHID Mouse enabled - relative mouse mode");
        RequestPointerLock();
        if (btn) btn.classList.add('active');
    } else {
        destroyUHIDMouse();
        console.log("UHID Mouse disabled - touch mode");
        ExitPointerLock();
        if (btn) btn.classList.remove('active');
    }
}
addControlSeparator();
addControlButton('uhidToggleBtn', 'UHID Mouse',
    'M13 1.07V9h7c0-4.08-3.05-7.44-7-7.93zM4 15c0 4.42 3.58 8 8 8s8-3.58 8-8v-4H4v4zm7-13.93C7.05 1.56 4 4.92 4 9h7V1.07z')
    .addEventListener('click', toggleUHIDMouse);

function sendMouseMove() {
    if (!UHIDMouseEnabled()) return;

    // 统一量纲：直接对 HID 单位取整，保留小数余量给下一次微滚动
    const sendWheel = Math.trunc(pendingMouseMove.wheel);
    const sendDx = Math.trunc(pendingMouseMove.deltaX);
    const sendDy = Math.trunc(pendingMouseMove.deltaY);

    if (sendDx !== 0 || sendDy !== 0 || sendWheel !== 0) {
        const clampedDx = Math.max(-127, Math.min(127, sendDx));
        const clampedDy = Math.max(-127, Math.min(127, sendDy));
        const clampedWheel = Math.max(-127, Math.min(127, sendWheel));

        SendPacket(createUHIDInputPacket(mouseButtons, clampedDx, clampedDy, clampedWheel));

        // 发出多少就精确扣减多少
        pendingMouseMove.deltaX -= clampedDx;
        pendingMouseMove.deltaY -= clampedDy;
        pendingMouseMove.wheel -= clampedWheel;

        if (
            Math.trunc(pendingMouseMove.deltaX) !== 0 ||
            Math.trunc(pendingMouseMove.deltaY) !== 0 ||
            Math.trunc(pendingMouseMove.wheel) !== 0
        ) {
            scheduleMouseSend();
        }
    }
}

function scheduleMouseSend() {
    if (!mouseRafScheduled) {
        mouseRafScheduled = true;
        requestAnimationFrame(() => {
            mouseRafScheduled = false;
            sendMouseMove();
        });
    }
}

// ========== UHID 鼠标事件处理 ==========

getRemoteCanvas().addEventListener('mousedown', (event) => {
    if (!UHIDMouseEnabled()) return;

    event.preventDefault();
    event.stopPropagation();

    // 若当前未锁定（例如刚按过 Esc），本次点击仅用于重新捕获光标，不触发远程误点击
    if (!PointerLocked()) {
        RequestPointerLock();
        return;
    }

    if (event.button === 0) mouseButtons |= 0x01; // 左键
    if (event.button === 1) mouseButtons |= 0x04; // 中键
    if (event.button === 2) mouseButtons |= 0x02; // 右键

    SendPacket(createUHIDInputPacket(mouseButtons, 0, 0, 0));
});

getRemoteCanvas().addEventListener('mouseup', (event) => {
    if (!UHIDMouseEnabled()) return;

    event.preventDefault();
    event.stopPropagation();

    if (event.button === 0) mouseButtons &= ~0x01;
    if (event.button === 1) mouseButtons &= ~0x04;
    if (event.button === 2) mouseButtons &= ~0x02;

    SendPacket(createUHIDInputPacket(mouseButtons, 0, 0, 0));
});

getRemoteCanvas().addEventListener('mousemove', (event) => {
    // 仅在 UHID 开启且指针处于锁定状态时才发送相对位移
    if (!UHIDMouseEnabled() || !PointerLocked()) return;

    pendingMouseMove.deltaX += event.movementX || 0;
    pendingMouseMove.deltaY += event.movementY || 0;

    scheduleMouseSend();
});

// 右键菜单拦截（在 UHID 模式下）
getRemoteCanvas().addEventListener('contextmenu', (event) => {
    if (UHIDMouseEnabled()) {
        event.preventDefault();
        event.stopPropagation();
    }
});

// 滚轮事件已经在 scroll.js 中处理，但我们也可以在 UHID 模式下捕获
// 注意：需要根据模式选择使用哪种滚轮处理方式
getRemoteCanvas().addEventListener('wheel', (event) => {
    if (!UHIDMouseEnabled()) return;

    event.preventDefault();
    event.stopPropagation();

    // 标准鼠标滚轮一格 (deltaY=100) 对应 1 格 HID 滚动；觉得太快可调成 / 120 或 / 150
    pendingMouseMove.wheel += -event.deltaY / 100;
    scheduleMouseSend();
}, { passive: false });

// 监听指针锁定状态变化

document.addEventListener('pointerlockerror', (e) => {
    console.error("Pointer lock failed", e);
});

// UHID Mouse HID Report Descriptor (标准鼠标描述符)
const MOUSE_REPORT_DESCRIPTOR = new Uint8Array([
    // Usage Page (Generic Desktop)
    0x05, 0x01,
    // Usage (Mouse)
    0x09, 0x02,

    // Collection (Application)
    0xA1, 0x01,

    // Usage (Pointer)
    0x09, 0x01,

    // Collection (Physical)
    0xA1, 0x00,

    // Usage Page (Buttons)
    0x05, 0x09,

    // Usage Minimum (1)
    0x19, 0x01,
    // Usage Maximum (5)
    0x29, 0x05,
    // Logical Minimum (0)
    0x15, 0x00,
    // Logical Maximum (1)
    0x25, 0x01,
    // Report Count (5)
    0x95, 0x05,
    // Report Size (1)
    0x75, 0x01,
    // Input (Data, Variable, Absolute): 5 buttons bits
    0x81, 0x02,

    // Report Count (1)
    0x95, 0x01,
    // Report Size (3)
    0x75, 0x03,
    // Input (Constant): 3 bits padding
    0x81, 0x01,

    // Usage Page (Generic Desktop)
    0x05, 0x01,
    // Usage (X)
    0x09, 0x30,
    // Usage (Y)
    0x09, 0x31,
    // Usage (Wheel)
    0x09, 0x38,
    // Logical Minimum (-127)
    0x15, 0x81,
    // Logical Maximum (127)
    0x25, 0x7F,
    // Report Size (8)
    0x75, 0x08,
    // Report Count (3)
    0x95, 0x03,
    // Input (Data, Variable, Relative): 3 position bytes (X, Y, Wheel)
    0x81, 0x06,

    // Usage Page (Consumer Page)
    0x05, 0x0C,
    // Usage(AC Pan)
    0x0A, 0x38, 0x02,
    // Logical Minimum (-127)
    0x15, 0x81,
    // Logical Maximum (127)
    0x25, 0x7F,
    // Report Size (8)
    0x75, 0x08,
    // Report Count (1)
    0x95, 0x01,
    // Input (Data, Variable, Relative): 1 byte (AC Pan)
    0x81, 0x06,

    // End Collection
    0xC0,

    // End Collection
    0xC0,
]);


// 前端 JavaScript 修改
function createUHIDCreatePacket(deviceID = UHID_DEVICE_ID) {
    // 1. 编码名字
    const encoder = new TextEncoder();
    // 如果名字太长，截断到 255 字节 (因为长度只有 1 字节)
    const rawName = UHID_DEVICE_NAME;
    const nameBytes = encoder.encode(rawName).slice(0, 255);
    const descriptor = MOUSE_REPORT_DESCRIPTOR;

    // 2. 计算大小
    // Header: Type(1) + ID(2) + Vendor(2) + Prod(2) + NameSize(1) = 8 字节
    // DescSize(2)
    const buffer = new ArrayBuffer(8 + nameBytes.length + 2 + descriptor.length);
    const view = new DataView(buffer);
    const uint8View = new Uint8Array(buffer);

    let offset = 0;

    // Type
    view.setUint8(offset, SC_CONTROL_MSG_TYPE_UHID_CREATE); offset += 1;
    // ID
    view.setUint16(offset, deviceID); offset += 2;
    // Vendor (0)
    view.setUint16(offset, 0x18d1); offset += 2;
    // Product (0)
    view.setUint16(offset, 0x0001); offset += 2;

    // --- 关键修改 ---
    // Name Size (改成 1 字节!)
    view.setUint8(offset, nameBytes.length); offset += 1;
    // console.log("UHID Device Name Size:", nameBytes.length);
    // Name Data
    if (nameBytes.length > 0) {
        uint8View.set(nameBytes, offset);
        offset += nameBytes.length;
    }

    // Desc Size (Java代码里 parseByteArray(2) 表示这里还是 2 字节)
    view.setUint16(offset, descriptor.length); offset += 2;

    // Desc Data
    uint8View.set(descriptor, offset);

    return buffer;
}
function createUHIDInputPacket(buttons, deltaX, deltaY, wheel = 0, hWheel = 0, deviceID = UHID_DEVICE_ID) {
    // console.log("Creating UHID Input Packet:", {buttons, deltaX, deltaY, wheel, hWheel});
    // Scrcpy 协议结构 (Type 13):
    // [0]    Type (1 byte)
    // [1-2]  Device ID (2 bytes)
    // [3-4]  Report Size (2 bytes)
    // [5...] HID Report Data (5 bytes)

    const reportSize = 5; // 变更为 5 字节
    const buffer = new ArrayBuffer(1 + 2 + 2 + reportSize);
    const view = new DataView(buffer);

    let offset = 0;

    // --- Scrcpy 协议头 ---
    view.setUint8(offset, SC_CONTROL_MSG_TYPE_UHID_INPUT); offset += 1;
    view.setUint16(offset, deviceID); offset += 2;
    view.setUint16(offset, reportSize); offset += 2;

    // --- HID Report 内容 (5 Bytes) ---
    // Byte 0: Buttons
    // view.setUint8(offset, 1); offset += 1;
    view.setUint8(offset, buttons); offset += 1;

    // Byte 1: X (8-bit signed)
    // 必须 Clamp 到 -127 ~ 127，否则数据溢出会导致反向移动
    view.setInt8(offset, Math.max(-127, Math.min(127, deltaX))); offset += 1;

    // Byte 2: Y (8-bit signed)
    view.setInt8(offset, Math.max(-127, Math.min(127, deltaY))); offset += 1;

    // Byte 3: Wheel (8-bit signed)
    view.setInt8(offset, Math.max(-127, Math.min(127, wheel))); offset += 1;

    // Byte 4: HWheel (8-bit signed)
    view.setInt8(offset, Math.max(-127, Math.min(127, hWheel))); offset += 1;

    return buffer;
}

function createUHIDDestroyPacket(deviceID = UHID_DEVICE_ID) {
    // UHID Destroy Packet Structure:
    // 0: Type (0x0E = 14)
    // 1-2: Device ID (uint16)

    const buffer = new ArrayBuffer(3);
    const view = new DataView(buffer);

    view.setUint8(0, SC_CONTROL_MSG_TYPE_UHID_DESTROY);
    view.setUint16(1, deviceID);

    return buffer;
}
