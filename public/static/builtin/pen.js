// /static/builtin/pen.js
import { definePlugin, PERMISSIONS, PACKET_TYPE } from '@scrmux/sdk';


// 与后端 sdriver.PenEvent.Action 一一对应
const PEN_ACTION = {
    DOWN: 0,
    UP: 1,
    MOVE: 2,
    CANCEL: 3,
    HOVER: 4,
    BUTTON_ONLY: 5,
    HOVER_LEAVE: 6,
};

// 与 Sunshine LI_TOOL_TYPE_* 一致
const PEN_TOOL = {
    UNKNOWN: 0x00,
    PEN: 0x01,
    ERASER: 0x02,
};

// 与 Sunshine LI_PEN_BUTTON_* 一致
const PEN_BUTTON = {
    NONE: 0x00,
    PRIMARY: 0x01,   // 第一侧键 (PointerEvent buttons & 2)
    SECONDARY: 0x02, // 第二侧键 (PointerEvent buttons & 4)
    TERTIARY: 0x04,  // 第三侧键 (PointerEvent buttons & 8)
};

const PEN_ROT_UNKNOWN = 0xFFFF;
const PEN_TILT_UNKNOWN = 0xFF;

// ========== Android UHID 虚拟触控笔协议（scrcpy） ==========
const SC_CONTROL_MSG_TYPE_UHID_CREATE = 12;
const SC_CONTROL_MSG_TYPE_UHID_INPUT = 13;
const SC_CONTROL_MSG_TYPE_UHID_DESTROY = 14;

const UHID_PEN_DEVICE_ID = 3;
const UHID_PEN_DEVICE_NAME = 'Virtual Stylus';
const UHID_PEN_AXIS_MAX = 32767;
const UHID_PEN_PRESSURE_MAX = 32767;
const DEFAULT_ROTATED_DEG = 90;

// HID Digitizer Pen Report Descriptor (9 bytes report)
// 去掉独立 Eraser 位，改用唯一 Tip Switch + Invert 切换橡皮擦，兼容旧版 Android 内核
const PEN_REPORT_DESCRIPTOR = new Uint8Array([
    0x05, 0x0D,       // Usage Page (Digitizers)
    0x09, 0x02,       // Usage (Pen)
    0xA1, 0x01,       // Collection (Application)
    0x09, 0x20,       //   Usage (Stylus)
    0xA1, 0x00,       //   Collection (Physical)

    // Flags: Tip(0), Barrel(1), Invert(2), In Range(3) + 4 bits padding
    0x09, 0x42,       //     Usage (Tip Switch)
    0x09, 0x44,       //     Usage (Barrel Switch)
    0x09, 0x3C,       //     Usage (Invert)
    0x09, 0x32,       //     Usage (In Range)
    0x15, 0x00,       //     Logical Minimum (0)
    0x25, 0x01,       //     Logical Maximum (1)
    0x75, 0x01,       //     Report Size (1)
    0x95, 0x04,       //     Report Count (4)
    0x81, 0x02,       //     Input (Data, Variable, Absolute)

    0x95, 0x01,       //     Report Count (1)
    0x75, 0x04,       //     Report Size (4)
    0x81, 0x01,       //     Input (Constant)

    // Absolute X, Y (0 ~ 32767, 16-bit LE)
    0x05, 0x01,       //     Usage Page (Generic Desktop)
    0x09, 0x30,       //     Usage (X)
    0x09, 0x31,       //     Usage (Y)
    0x15, 0x00,       //     Logical Minimum (0)
    0x26, 0xFF, 0x7F, //     Logical Maximum (32767)
    0x75, 0x10,       //     Report Size (16)
    0x95, 0x02,       //     Report Count (2)
    0x81, 0x02,       //     Input (Data, Variable, Absolute)

    // Tip Pressure (0 ~ 32767, 16-bit LE)
    0x05, 0x0D,       //     Usage Page (Digitizers)
    0x09, 0x30,       //     Usage (Tip Pressure)
    0x15, 0x00,       //     Logical Minimum (0)
    0x26, 0xFF, 0x7F, //     Logical Maximum (32767)
    0x75, 0x10,       //     Report Size (16)
    0x95, 0x01,       //     Report Count (1)
    0x81, 0x02,       //     Input (Data, Variable, Absolute)

    // X Tilt, Y Tilt (-90 ~ 90, 8-bit signed)
    0x09, 0x3D,       //     Usage (X Tilt)
    0x09, 0x3E,       //     Usage (Y Tilt)
    0x15, 0xA6,       //     Logical Minimum (-90)
    0x25, 0x5A,       //     Logical Maximum (90)
    0x75, 0x08,       //     Report Size (8)
    0x95, 0x02,       //     Report Count (2)
    0x81, 0x02,       //     Input (Data, Variable, Absolute)

    0xC0,             //   End Collection (Physical)
    0xC0,             // End Collection (Application)
]);

function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
}

function getPenToolType(event, fallbackTool = PEN_TOOL.PEN) {
    if (!event) return fallbackTool;
    const isEraser = ((event.buttons ?? 0) & 32) !== 0 || event.button === 5;
    if (isEraser) return PEN_TOOL.ERASER;
    if (event.button === 0 || ((event.buttons ?? 0) & 1) !== 0) return PEN_TOOL.PEN;
    return fallbackTool;
}

function getPenButtonsMask(event) {
    const raw = event?.buttons ?? 0;
    let mask = PEN_BUTTON.NONE;
    if (raw & 2) mask |= PEN_BUTTON.PRIMARY;
    if (raw & 4) mask |= PEN_BUTTON.SECONDARY;
    if (raw & 8) mask |= PEN_BUTTON.TERTIARY;
    return mask;
}

function getPenPressure(event, inContact) {
    if (!inContact) return 0;
    const p = typeof event?.pressure === 'number' && event.pressure > 0 ? event.pressure : 0.5;
    return Math.round(clamp(p, 0, 1) * 65535);
}

/**
 * 浏览器 PointerEvent tiltX/tiltY (-90~90, +X右/+Y下)
 * -> Sunshine/Moonlight 极坐标 tilt (0~90) 与 rotation (0~360, 正北为 0° 顺时针)
 */
function getPenTiltAndRotation(event) {
    if (!event || (typeof event.tiltX !== 'number' && typeof event.tiltY !== 'number')) {
        return { tilt: PEN_TILT_UNKNOWN, rotation: PEN_ROT_UNKNOWN };
    }

    const tiltX = clamp(event.tiltX || 0, -90, 90);
    const tiltY = clamp(event.tiltY || 0, -90, 90);

    if (tiltX === 0 && tiltY === 0) {
        return { tilt: 0, rotation: PEN_ROT_UNKNOWN };
    }

    if (Math.abs(tiltX) >= 90 || Math.abs(tiltY) >= 90) {
        const az = Math.round(((Math.atan2(tiltX, -tiltY) * 180) / Math.PI + 360) % 360);
        return { tilt: 90, rotation: az };
    }

    const tx = Math.tan((tiltX * Math.PI) / 180);
    const ty = Math.tan((tiltY * Math.PI) / 180);
    const tilt = clamp(Math.round((Math.atan(Math.hypot(tx, ty)) * 180) / Math.PI), 0, 90);
    const rotation = Math.round(((Math.atan2(tx, -ty) * 180) / Math.PI + 360) % 360);
    return { tilt, rotation };
}

function toUhidAxis(val) {
    return Math.round((clamp(val, 0, 65535) * UHID_PEN_AXIS_MAX) / 65535);
}

function unrotateCoords(x, y, rotation, max = 65535) {
    switch (rotation) {
        case 90:
            return { x: max - y, y: x };
        case 180:
            return { x: max - x, y: max - y };
        case 270:
            return { x: y, y: max - x };
        default:
            return { x, y };
    }
}

function unrotateTilt(tiltX, tiltY, rotation) {
    switch (rotation) {
        case 90:
            return { tiltX: -tiltY, tiltY: tiltX };
        case 180:
            return { tiltX: -tiltX, tiltY: -tiltY };
        case 270:
            return { tiltX: tiltY, tiltY: -tiltX };
        default:
            return { tiltX, tiltY };
    }
}

function buildUhidPenFlags(toolType, buttons, inContact, inRange) {
    if (!inRange) return 0;

    let flags = 0x08; // bit 3: In Range
    if (inContact) flags |= 0x01; // bit 0: Tip Switch
    if (toolType === PEN_TOOL.ERASER) {
        flags |= 0x04; // bit 2: Invert
    } else if ((buttons & PEN_BUTTON.PRIMARY) !== 0) {
        flags |= 0x02; // bit 1: Barrel Switch
    }
    return flags;
}

function createUhidPenCreatePacket(deviceID = UHID_PEN_DEVICE_ID) {
    const nameBytes = new TextEncoder().encode(UHID_PEN_DEVICE_NAME).slice(0, 255);
    const descriptor = PEN_REPORT_DESCRIPTOR;

    const buffer = new ArrayBuffer(8 + nameBytes.length + 2 + descriptor.length);
    const view = new DataView(buffer);
    const uint8View = new Uint8Array(buffer);

    let offset = 0;
    view.setUint8(offset, SC_CONTROL_MSG_TYPE_UHID_CREATE); offset += 1;
    view.setUint16(offset, deviceID, false); offset += 2;
    view.setUint16(offset, 0x18d1, false); offset += 2; // Vendor: Google
    view.setUint16(offset, 0x0002, false); offset += 2; // Product: Stylus
    view.setUint8(offset, nameBytes.length); offset += 1;

    if (nameBytes.length > 0) {
        uint8View.set(nameBytes, offset);
        offset += nameBytes.length;
    }

    view.setUint16(offset, descriptor.length, false); offset += 2;
    uint8View.set(descriptor, offset);
    return buffer;
}

function createUhidPenInputPacket(
    flags,
    x,
    y,
    pressure = 0,
    tiltX = 0,
    tiltY = 0,
    deviceID = UHID_PEN_DEVICE_ID
) {
    const reportSize = 9;
    const buffer = new ArrayBuffer(1 + 2 + 2 + reportSize);
    const view = new DataView(buffer);

    let offset = 0;
    view.setUint8(offset, SC_CONTROL_MSG_TYPE_UHID_INPUT); offset += 1;
    view.setUint16(offset, deviceID, false); offset += 2;
    view.setUint16(offset, reportSize, false); offset += 2;

    view.setUint8(offset, flags); offset += 1;
    view.setUint16(offset, clamp(x, 0, UHID_PEN_AXIS_MAX), true); offset += 2;
    view.setUint16(offset, clamp(y, 0, UHID_PEN_AXIS_MAX), true); offset += 2;
    view.setUint16(offset, clamp(pressure, 0, UHID_PEN_PRESSURE_MAX), true); offset += 2;
    view.setInt8(offset, clamp(Math.round(tiltX || 0), -90, 90)); offset += 1;
    view.setInt8(offset, clamp(Math.round(tiltY || 0), -90, 90)); offset += 1;
    return buffer;
}

function createUhidPenDestroyPacket(deviceID = UHID_PEN_DEVICE_ID) {
    const buffer = new ArrayBuffer(3);
    const view = new DataView(buffer);
    view.setUint8(0, SC_CONTROL_MSG_TYPE_UHID_DESTROY);
    view.setUint16(1, deviceID, false);
    return buffer;
}

export default definePlugin({
    id: 'scrmux.builtin.pen',
    name: 'Native Stylus Pen',
    version: '1.1.0',
    description: 'Unified stylus pen input: UHID virtual stylus for scrcpy/Android, native Pen packets for Sunshine/Windows/Linux.',
    author: 'scrmux',
    match: {
        abilities: ['can_input'],
        platforms: ['linux', 'windows', 'android'],
        requiredPermissionMask: 0b010, // PERMISSION_CONTROL
    },
    permissions: [PERMISSIONS.INPUT],

    setup(ctx) {
        const surface = ctx.screen.getInputSurface();
        if (!surface) return;

        // 正在接触屏幕的笔状态
        // { domPointerId, lastCoords, toolType, buttons }
        let activePen = null;
        const HOVER_LEAVE_TIMEOUT_MS = 200;
        let hoverLeaveTimer = null;

        // 悬停状态
        const hoverState = {
            inRange: false,
            lastCoords: null,
            toolType: PEN_TOOL.PEN,
            buttons: PEN_BUTTON.NONE,
        };

        // UHID 生命周期与屏幕自适应旋转状态
        let uhidPenCreated = false;
        let uhidPenInRange = false;
        let naturalIsLandscape = null;
        let currentRotation = 0;

        const isPenBlocked = () => ctx.screen.isPointerLocked();
        const canUseUhidPen = () => Boolean(ctx.net.getCapabilities()?.canUhid?.());

        function sendPenUHID(packet) {
            // console.log("[pen] sending UHID packet:", packet);
            ctx.net.sendUHID(packet, PERMISSIONS.INPUT);
        }

        function ensureUhidPenCreated() {
            if (uhidPenCreated) return true;
            if (!canUseUhidPen()) return false;
            sendPenUHID(createUhidPenDestroyPacket());
            sendPenUHID(createUhidPenCreatePacket());
            uhidPenCreated = true;
            return true;
        }

        function destroyUhidPen() {
            if (!uhidPenCreated) return;
            sendPenUHID(createUhidPenDestroyPacket());
            uhidPenCreated = false;
            uhidPenInRange = false;
        }

        function inferRotation(width, height, explicitRotation) {
            if (typeof explicitRotation === 'number') {
                return ((explicitRotation % 360) + 360) % 360;
            }
            if (!width || !height || width === height) return 0;

            const isLandscape = width > height;
            if (naturalIsLandscape === null) {
                naturalIsLandscape = isLandscape;
                return 0;
            }
            return isLandscape === naturalIsLandscape ? 0 : DEFAULT_ROTATED_DEG;
        }

        function clearHoverLeaveTimer() {
            if (hoverLeaveTimer !== null) {
                clearTimeout(hoverLeaveTimer);
                hoverLeaveTimer = null;
            }
        }

        function scheduleHoverLeave(delay = HOVER_LEAVE_TIMEOUT_MS) {
            clearHoverLeaveTimer();
            hoverLeaveTimer = setTimeout(() => {
                hoverLeaveTimer = null;
                if (!activePen && hoverState.inRange) {
                    leaveHoverRange();
                }
            }, delay);
        }

        function sendPenState(action, coords, event = null, overrides = {}) {
            const inContact = action === PEN_ACTION.DOWN || action === PEN_ACTION.MOVE;
            const inRange = action !== PEN_ACTION.HOVER_LEAVE && action !== PEN_ACTION.CANCEL;
            const targetCoords = coords || activePen?.lastCoords || hoverState.lastCoords || { x: 0, y: 0 };

            const toolType = overrides.toolType ?? getPenToolType(event, activePen?.toolType ?? hoverState.toolType);
            const buttons = overrides.buttons ?? (event ? getPenButtonsMask(event) : PEN_BUTTON.NONE);
            const pressure = inContact ? getPenPressure(event, true) : 0;

            // 路径 1：支持 UHID（Android / scrcpy）-> 走自定义 UHID 虚拟数位笔
            if (canUseUhidPen()) {
                if (!ensureUhidPenCreated()) return;
                // 已经处于离屏态时，避免重复发送空的 InRange=0 报告
                if (!inRange && !uhidPenInRange) return;

                uhidPenInRange = inRange;
                const flags = buildUhidPenFlags(toolType, buttons, inContact, inRange);
                const mapped = unrotateCoords(targetCoords.x, targetCoords.y, currentRotation, 65535);
                const x = toUhidAxis(mapped.x);
                const y = toUhidAxis(mapped.y);
                const uhidPressure = Math.round((pressure * UHID_PEN_PRESSURE_MAX) / 65535);

                const rawTiltX = inRange ? (event?.tiltX ?? 0) : 0;
                const rawTiltY = inRange ? (event?.tiltY ?? 0) : 0;
                const { tiltX, tiltY } = unrotateTilt(rawTiltX, rawTiltY, currentRotation);

                sendPenUHID(createUhidPenInputPacket(flags, x, y, uhidPressure, tiltX, tiltY));
                return;
            }

            // 路径 2：Sunshine / Windows / Linux -> 走原生 Pen 二进制包
            const { tilt, rotation } = !inRange
                ? { tilt: PEN_TILT_UNKNOWN, rotation: PEN_ROT_UNKNOWN }
                : getPenTiltAndRotation(event);


            ctx.net.sendPen({
                action,
                toolType,
                buttons,
                posX: targetCoords.x,
                posY: targetCoords.y,
                pressure,
                rotation,
                tilt,
            });
        }

        function releaseActivePen(action = PEN_ACTION.CANCEL, event = null) {
            if (!activePen) return;
            const { domPointerId, lastCoords, toolType, buttons: prevButtons } = activePen;
            activePen = null;

            const coords =
                (event ? ctx.screen.normalizeCoords(event.clientX, event.clientY) : null) ||
                lastCoords;

            const eventButtons = event ? getPenButtonsMask(event) : PEN_BUTTON.NONE;
            // Windows Chromium 的 pointerup 会清零 event.buttons，UP 包需保留落笔时的侧键位
            const releaseButtons =
                action === PEN_ACTION.UP && eventButtons === PEN_BUTTON.NONE
                    ? prevButtons
                    : eventButtons;

            hoverState.lastCoords = coords;
            hoverState.toolType = toolType;
            hoverState.buttons = eventButtons;

            sendPenState(action, coords, event, { toolType, buttons: releaseButtons });

            if (action === PEN_ACTION.UP) {
                // 如果 UP 继承了侧键，立刻补发一帧松开侧键的 HOVER，防止侧键卡在按下态
                if (releaseButtons !== eventButtons) {
                    sendPenState(PEN_ACTION.HOVER, coords, event, { toolType, buttons: eventButtons });
                }
                hoverState.inRange = true;
                scheduleHoverLeave(150);
            } else {
                clearHoverLeaveTimer();
                hoverState.inRange = false;
            }

            try {
                if (surface.hasPointerCapture?.(domPointerId)) {
                    surface.releasePointerCapture(domPointerId);
                }
            } catch { }
        }

        function leaveHoverRange() {
            clearHoverLeaveTimer();
            if (!hoverState.inRange) return;
            hoverState.inRange = false;
            hoverState.buttons = PEN_BUTTON.NONE;
            sendPenState(PEN_ACTION.HOVER_LEAVE, hoverState.lastCoords, null, {
                toolType: hoverState.toolType,
                buttons: PEN_BUTTON.NONE,
            });
        }
        function resetAllPenStates() {
            if (activePen) {
                releaseActivePen(PEN_ACTION.CANCEL);
            }
            leaveHoverRange();
        }

        // 挂载时若已支持 UHID，提前注册虚拟数位笔，避免首笔 100~300ms 注册竞态丢包
        if (canUseUhidPen()) {
            ensureUhidPenCreated();
        }

        const offResolutionChange = ctx.screen.onResolutionChange(({ width, height, rotation }) => {
            const nextRotation = inferRotation(width, height, rotation);
            if (nextRotation === currentRotation) return;

            if (canUseUhidPen()) {
                resetAllPenStates();
            }
            currentRotation = nextRotation;
        });

        // ========== Pointer Events（仅处理 pointerType === 'pen'） ==========
        surface.addEventListener(
            'pointerdown',
            (event) => {
                // 切回鼠标操作时立即清掉残留的笔悬停点（不拦截 touch，避免手掌误触打断笔悬停）
                if (event.pointerType === 'mouse') {
                    if (!activePen && hoverState.inRange) leaveHoverRange();
                    return;
                }
                if (event.pointerType !== 'pen' || isPenBlocked()) return;
                event.preventDefault();

                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (!coords) return;

                const prevHoverButtons = hoverState.buttons; // 先记录更新前的悬停按键
                const toolType = getPenToolType(event, hoverState.toolType);
                const buttons = getPenButtonsMask(event);

                hoverState.inRange = true;
                hoverState.lastCoords = coords;
                hoverState.toolType = toolType;
                hoverState.buttons = buttons;

                // 区分“真正落笔（笔尖/橡皮擦）”与“悬停时按笔身侧键”
                const isContact =
                    event.button === 0 ||
                    event.button === 5 ||
                    (event.buttons & (0x01 | 0x20)) !== 0 ||
                    (event.pressure ?? 0) > 0;


                hoverState.inRange = true;
                hoverState.lastCoords = coords;
                hoverState.toolType = toolType;
                hoverState.buttons = buttons;

                if (!isContact) {
                    sendPenState(PEN_ACTION.BUTTON_ONLY, coords, event, { toolType, buttons });
                    scheduleHoverLeave()
                    return;
                }

                if (activePen) {
                    releaseActivePen(PEN_ACTION.CANCEL);
                }

                activePen = {
                    domPointerId: event.pointerId,
                    lastCoords: coords,
                    toolType,
                    buttons,
                };

                try {
                    surface.setPointerCapture(event.pointerId);
                } catch { }
                clearHoverLeaveTimer();
                // 补发一帧带侧键的 HOVER，还原物理笔“按住侧键悬停 -> 落笔”的合法序列
                if (buttons !== PEN_BUTTON.NONE && prevHoverButtons !== buttons) {
                    sendPenState(PEN_ACTION.HOVER, coords, event, { toolType, buttons });
                }
                sendPenState(PEN_ACTION.DOWN, coords, event, { toolType, buttons });
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointermove',
            (event) => {
                if (event.pointerType === 'mouse') {
                    if (!activePen && hoverState.inRange) leaveHoverRange();
                    return;
                }
                if (event.pointerType !== 'pen' || isPenBlocked()) return;

                // 情况 A：正在落笔拖拽
                if (activePen && event.pointerId === activePen.domPointerId) {
                    // 兜底：笔尖和橡皮擦都已物理抬起（不能用 buttons === 0，因为抬笔时可能仍按着侧键）
                    const stillInContact =
                        (event.buttons & (0x01 | 0x20)) !== 0 ||
                        (event.pressure ?? 0) > 0;
                    if (!stillInContact) {
                        releaseActivePen(PEN_ACTION.UP, event);
                        return;
                    }

                    const coalesced = event.getCoalescedEvents?.();
                    const samples = coalesced && coalesced.length > 0 ? coalesced : [event];

                    for (const pt of samples) {
                        const coords = ctx.screen.normalizeCoords(pt.clientX, pt.clientY);
                        if (!coords) continue;

                        const toolType = getPenToolType(pt, activePen.toolType);
                        const buttons = getPenButtonsMask(pt);

                        activePen.lastCoords = coords;
                        activePen.toolType = toolType;
                        activePen.buttons = buttons;
                        hoverState.lastCoords = coords;
                        hoverState.toolType = toolType;
                        hoverState.buttons = buttons;

                        sendPenState(PEN_ACTION.MOVE, coords, pt, { toolType, buttons });
                    }
                    return;
                }

                // 情况 B：未落笔悬停移动
                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (!coords) return;

                const toolType = getPenToolType(event, hoverState.toolType);
                const buttons = getPenButtonsMask(event);

                hoverState.inRange = true;
                hoverState.lastCoords = coords;
                hoverState.toolType = toolType;
                hoverState.buttons = buttons;

                sendPenState(PEN_ACTION.HOVER, coords, event, { toolType, buttons });
                scheduleHoverLeave();
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointerup',
            (event) => {
                if (event.pointerType !== 'pen') return;
                event.preventDefault();

                if (activePen && event.pointerId === activePen.domPointerId) {
                    releaseActivePen(PEN_ACTION.UP, event);
                    return;
                }

                // 悬停态松开侧键
                if (hoverState.inRange) {
                    const coords =
                        ctx.screen.normalizeCoords(event.clientX, event.clientY) ||
                        hoverState.lastCoords;
                    const buttons = getPenButtonsMask(event);
                    hoverState.lastCoords = coords;
                    hoverState.buttons = buttons;
                    sendPenState(PEN_ACTION.BUTTON_ONLY, coords, event, {
                        toolType: hoverState.toolType,
                        buttons,
                    });
                    scheduleHoverLeave();
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointercancel',
            (event) => {
                if (event.pointerType !== 'pen') return;
                if (activePen && event.pointerId === activePen.domPointerId) {
                    releaseActivePen(PEN_ACTION.CANCEL, event);
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'lostpointercapture',
            (event) => {
                if (event.pointerType !== 'pen') return;
                if (activePen && event.pointerId === activePen.domPointerId) {
                    releaseActivePen(PEN_ACTION.CANCEL, event);
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointerleave',
            (event) => {
                if (event.pointerType !== 'pen') return;
                if (!activePen) {
                    leaveHoverRange();
                }
            },
            { signal: ctx.signal }
        );

        // 拦截触控笔按侧键时浏览器弹出的右键菜单
        surface.addEventListener(
            'contextmenu',
            (event) => {
                if (event.pointerType === 'pen' || activePen || hoverState.inRange) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            },
            { signal: ctx.signal }
        );

        // 切后台 / 失焦兜底释放
        window.addEventListener('blur', resetAllPenStates, { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) resetAllPenStates();
            },
            { signal: ctx.signal }
        );

        ctx.onCleanup(() => {
            offResolutionChange?.();
            clearHoverLeaveTimer();
            resetAllPenStates();
            destroyUhidPen();

            naturalIsLandscape = null;
            currentRotation = 0;
        });
    },
});