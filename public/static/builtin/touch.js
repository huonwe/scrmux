// /static/builtin/touch.js
import { definePlugin, INPUT_ACTION, PERMISSIONS } from '@scrmux/sdk';

const WIN_HOVER_PRE_DELAY_MS = 16; // Hover 到 Down 的预热间隔（约 1 帧）
const WIN_MIN_HOLD_MS = 45;        // 最小按压保持时间（约 2~3 帧），防止 Windows 轻点被吞

// ========== UHID 虚拟触控笔协议定义 ==========
const SC_CONTROL_MSG_TYPE_UHID_CREATE = 12;
const SC_CONTROL_MSG_TYPE_UHID_INPUT = 13;
const SC_CONTROL_MSG_TYPE_UHID_DESTROY = 14;

// 使用独立 ID
const UHID_PEN_DEVICE_ID = 10;
const UHID_PEN_DEVICE_NAME = 'Virtual Stylus';
const UHID_PEN_AXIS_MAX = 32767;
const UHID_PEN_PRESSURE_MAX = 32767;

// HID Digitizer Pen Report Descriptor (9 bytes report)
// 去掉独立的 Eraser 位，改用唯一的 Tip Switch + Invert 切换橡皮擦，避免旧版 Android 内核覆写 BTN_TOUCH
const PEN_REPORT_DESCRIPTOR = new Uint8Array([
    0x05, 0x0D,       // Usage Page (Digitizers)
    0x09, 0x02,       // Usage (Pen)
    0xA1, 0x01,       // Collection (Application)
    0x09, 0x20,       //   Usage (Stylus)
    0xA1, 0x00,       //   Collection (Physical)

    // Flags: Tip(0), Barrel(1), Invert(2), In Range(3)
    0x09, 0x42,       //     Usage (Tip Switch)
    0x09, 0x44,       //     Usage (Barrel Switch)
    0x09, 0x3C,       //     Usage (Invert)
    0x09, 0x32,       //     Usage (In Range)
    0x15, 0x00,       //     Logical Minimum (0)
    0x25, 0x01,       //     Logical Maximum (1)
    0x75, 0x01,       //     Report Size (1)
    0x95, 0x04,       //     Report Count (4)
    0x81, 0x02,       //     Input (Data, Variable, Absolute)

    // 4 bits padding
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


// 将当前画面的归一化坐标 (0~65535) 逆旋转回设备自然物理方向 (0°)
// 90  = 逆时针旋转 90°（Surface.ROTATION_90，手机顶部在左）
// 180 = 倒置（Surface.ROTATION_180）
// 270 = 顺时针旋转 90°（Surface.ROTATION_270，手机顶部在右）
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
// normalizeCoords 返回 0 ~ 65535，线性映射到 UHID 绝对轴 0 ~ 32767
function toUhidAxis(val) {
    return Math.round((clamp(val, 0, 65535) * UHID_PEN_AXIS_MAX) / 65535);
}

function createUhidPenCreatePacket(deviceID = UHID_PEN_DEVICE_ID) {
    const nameBytes = new TextEncoder().encode(UHID_PEN_DEVICE_NAME).slice(0, 255);
    const descriptor = PEN_REPORT_DESCRIPTOR;

    // Header: Type(1) + ID(2) + Vendor(2) + Prod(2) + NameSize(1) + Name + DescSize(2) + Desc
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
    view.setUint16(offset, deviceID, false); offset += 2;   // scrcpy header: big-endian
    view.setUint16(offset, reportSize, false); offset += 2; // scrcpy header: big-endian

    // HID Report payload: little-endian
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

function buildUhidPenFlags(event, inContact, inRange) {
    if (!inRange) return 0;

    let flags = 0x08; // bit 3: In Range
    const buttons = event?.buttons ?? 0;
    const isEraser = (buttons & 32) !== 0 || event?.button === 5;
    const isBarrel = (buttons & 2) !== 0;

    if (inContact) flags |= 0x01; // bit 0: Tip Switch（笔尖与橡皮擦共用唯一接触位）
    if (isEraser) {
        flags |= 0x04;            // bit 2: Invert
    } else if (isBarrel) {
        flags |= 0x02;            // bit 1: Barrel Switch
    }
    return flags;
}

function getUhidPenPressure(event, inContact) {
    if (!inContact) return 0;
    const p = typeof event?.pressure === 'number' && event.pressure > 0 ? event.pressure : 0.5;
    return Math.round(clamp(p, 0, 1) * UHID_PEN_PRESSURE_MAX);
}

function getTouchPressure(event) {
    if (event.pointerType === 'mouse') {
        return 65535;
    }
    const fallback = event.pointerType === 'pen' ? 0.5 : 1.0;
    const pressure = typeof event.pressure === 'number' && event.pressure > 0
        ? event.pressure
        : fallback;
    return Math.round(clamp(pressure, 0, 1) * 65535);
}

export default definePlugin({
    id: 'scrmux.builtin.touch',
    name: 'Direct Touch Screen',
    version: '2.1.0',
    description: 'Unified Pointer Events handler for multi-touch, UHID/fallback stylus pen, and mouse-to-touch emulation.',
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

        let touchScreenEnabled = false;
        let isUnmounting = false;

        // UHID 触控笔运行状态（惰性创建，仅在检测到 pen 事件且 canUhid() 为真时初始化）
        let uhidPenCreated = false;
        let uhidPenInRange = false;
        let lastUhidPenCoords = null;

        // 统一维护所有活跃指针（mouse / touch / pen）
        // domPointerId -> { sdkPtrId: number | null, pointerType: string, useUhid: boolean, lastCoords: { x, y } }
        const activePointers = new Map();
        // sdkPtrId -> { downTime, downTimer, upTimer, downSent }（Windows DirectTouch 按压保持状态）
        const touchHoldState = new Map();

        const canUseUhidPen = () => Boolean(ctx.net.getCapabilities()?.canUhid?.());

        // 手机自然物理方向为 portrait；如果是自然横屏平板可改为 'landscape'
        const NATURAL_ORIENTATION = 'portrait';
        // 仅靠宽高无法区分 90°(顶部在左) 和 270°(顶部在右)，默认按最常见的 90° 处理
        const DEFAULT_ROTATED_DEG = 90;
        let naturalIsLandscape = null; // 首次收到有效分辨率时确定基准方向
        let currentRotation = 0;


        function inferRotation(width, height, explicitRotation) {
            // 若 SDK/后端提供了真实旋转角 (0 | 90 | 180 | 270)，直接以它为准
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

        const offResolutionChange = ctx.screen.onResolutionChange(({ width, height, rotation }) => {
            const nextRotation = inferRotation(width, height, rotation);
            console.log('[pen-rot]', { width, height, rotation, nextRotation });
            if (nextRotation === currentRotation) return;

            // 旋转瞬间先抬笔并离屏，防止在屏幕上拉出一条跨屏斜线
            releasePointersByType(['pen'], INPUT_ACTION.CANCEL);
            leaveUhidPenRange();
            currentRotation = nextRotation;
        });

        function sendPenUHID(packet) {
            ctx.net.sendUHID(packet, PERMISSIONS.INPUT_TOUCH);
        }

        function ensureUhidPenCreated() {
            if (uhidPenCreated) return true;
            if (!canUseUhidPen()) return false;
            sendPenUHID(createUhidPenDestroyPacket());
            sendPenUHID(createUhidPenCreatePacket());
            uhidPenCreated = true;
            return true;
        }

        function sendUhidPenReport(coords, event, inContact, inRange = true) {
            if (!ensureUhidPenCreated()) return;
            const targetCoords = coords || lastUhidPenCoords;
            if (!targetCoords) return;

            lastUhidPenCoords = targetCoords;
            uhidPenInRange = inRange;

            const flags = buildUhidPenFlags(event, inContact, inRange);

            // 按当前屏幕旋转角逆旋转回自然方向坐标
            const mapped = unrotateCoords(targetCoords.x, targetCoords.y, currentRotation, 65535);
            const x = toUhidAxis(mapped.x);
            const y = toUhidAxis(mapped.y);

            const pressure = getUhidPenPressure(event, inContact);
            const rawTiltX = inRange ? (event?.tiltX ?? 0) : 0;
            const rawTiltY = inRange ? (event?.tiltY ?? 0) : 0;
            const { tiltX, tiltY } = unrotateTilt(rawTiltX, rawTiltY, currentRotation);

            sendPenUHID(createUhidPenInputPacket(flags, x, y, pressure, tiltX, tiltY));
        }

        function leaveUhidPenRange() {
            if (!uhidPenCreated || !uhidPenInRange) return;
            sendUhidPenReport(lastUhidPenCoords, null, false, false);
        }

        function destroyUhidPen() {
            if (!uhidPenCreated) return;
            leaveUhidPenRange();
            sendPenUHID(createUhidPenDestroyPacket());
            uhidPenCreated = false;
            uhidPenInRange = false;
            lastUhidPenCoords = null;
        }

        function allocatePointerId(fallbackId) {
            const used = new Set();
            for (const ptr of activePointers.values()) {
                if (ptr.sdkPtrId !== null) used.add(ptr.sdkPtrId);
            }
            for (let id = 0; id < 10; id++) {
                if (!used.has(id)) return id;
            }
            return Math.abs(fallbackId) % 10;
        }

        function sendTouchEvent(
            action,
            ptrId,
            x,
            y,
            pressure = 65535,
            buttons = 1,
            bypassPreWarm = false
        ) {
            if (bypassPreWarm || !ctx.net.getCapabilities()?.isWindows()) {
                ctx.net.sendTouch(action, ptrId, x, y, pressure, buttons);
                return;
            }

            // ========== Windows DirectTouch 增强逻辑 ==========
            if (action === INPUT_ACTION.DOWN) {
                const prev = touchHoldState.get(ptrId);
                if (prev?.downTimer) clearTimeout(prev.downTimer);
                if (prev?.upTimer) clearTimeout(prev.upTimer);

                const state = {
                    downTime: performance.now(),
                    downTimer: null,
                    upTimer: null,
                    downSent: false,
                };
                touchHoldState.set(ptrId, state);

                ctx.net.sendTouch(INPUT_ACTION.HOVER, ptrId, x, y, 0, 0);

                state.downTimer = setTimeout(() => {
                    state.downTimer = null;
                    if (touchHoldState.get(ptrId) !== state) return;
                    state.downSent = true;
                    state.downTime = performance.now();
                    ctx.net.sendTouch(INPUT_ACTION.DOWN, ptrId, x, y, pressure, buttons);
                }, WIN_HOVER_PRE_DELAY_MS);
                return;
            }

            if (action === INPUT_ACTION.MOVE) {
                const state = touchHoldState.get(ptrId);
                if (state && !state.downSent) {
                    ctx.net.sendTouch(INPUT_ACTION.HOVER, ptrId, x, y, 0, 0);
                } else {
                    ctx.net.sendTouch(INPUT_ACTION.MOVE, ptrId, x, y, pressure, buttons);
                }
                return;
            }

            if (action === INPUT_ACTION.CANCEL) {
                const state = touchHoldState.get(ptrId);
                if (state) {
                    if (state.downTimer) clearTimeout(state.downTimer);
                    if (state.upTimer) clearTimeout(state.upTimer);
                    touchHoldState.delete(ptrId);
                }
                ctx.net.sendTouch(INPUT_ACTION.CANCEL, ptrId, x, y, 0, 0);
                return;
            }

            if (action === INPUT_ACTION.UP) {
                const state = touchHoldState.get(ptrId);
                if (!state) {
                    ctx.net.sendTouch(INPUT_ACTION.UP, ptrId, x, y, 0, 0);
                    return;
                }

                const sendRelease = () => {
                    if (state.downTimer) clearTimeout(state.downTimer);
                    if (state.upTimer) clearTimeout(state.upTimer);
                    touchHoldState.delete(ptrId);
                    ctx.net.sendTouch(INPUT_ACTION.UP, ptrId, x, y, 0, 0);
                };

                if (!state.downSent) {
                    state.upTimer = setTimeout(sendRelease, WIN_HOVER_PRE_DELAY_MS + WIN_MIN_HOLD_MS);
                    return;
                }

                const elapsed = performance.now() - state.downTime;
                const remaining = WIN_MIN_HOLD_MS - elapsed;
                if (remaining > 0) {
                    state.upTimer = setTimeout(sendRelease, remaining);
                } else {
                    sendRelease();
                }
            }
        }

        function releasePointer(domPointerId, action = INPUT_ACTION.CANCEL, event = null) {
            const ptr = activePointers.get(domPointerId);
            if (!ptr) return;

            activePointers.delete(domPointerId);

            const coords =
                (event ? ctx.screen.normalizeCoords(event.clientX, event.clientY) : null) ||
                ptr.lastCoords;

            if (ptr.useUhid) {
                // UP 时保持 In Range（悬停态），CANCEL 时直接离屏（In Range = 0）
                const keepInRange = action === INPUT_ACTION.UP;
                sendUhidPenReport(coords, event, false, keepInRange);
            } else if (coords && ptr.sdkPtrId !== null) {
                sendTouchEvent(
                    action,
                    ptr.sdkPtrId,
                    coords.x,
                    coords.y,
                    0,
                    0,
                    ptr.pointerType === 'pen'
                );
            }

            try {
                if (surface.hasPointerCapture?.(domPointerId)) {
                    surface.releasePointerCapture(domPointerId);
                }
            } catch { }
        }

        function releasePointersByType(types, action = INPUT_ACTION.CANCEL) {
            for (const [domPointerId, ptr] of [...activePointers.entries()]) {
                if (types.includes(ptr.pointerType)) {
                    releasePointer(domPointerId, action);
                }
            }
        }

        function releaseAllInputs() {
            for (const domPointerId of [...activePointers.keys()]) {
                releasePointer(domPointerId, INPUT_ACTION.CANCEL);
            }
            leaveUhidPenRange();
        }

        function clearAllHoldTimers() {
            for (const state of touchHoldState.values()) {
                if (state.downTimer) clearTimeout(state.downTimer);
                if (state.upTimer) clearTimeout(state.upTimer);
            }
            touchHoldState.clear();
        }

        // 1. 注册到默认 'pointer' 互斥槽位
        const touchMode = ctx.input.registerMode('direct-touch', {
            onActivate() {
                touchScreenEnabled = true;
                if (canUseUhidPen()) {
                    ensureUhidPenCreated();
                }
            },
            onDeactivate() {
                touchScreenEnabled = false;
                releasePointersByType(['touch', 'pen'], INPUT_ACTION.CANCEL);
                destroyUhidPen();
            },
        });

        ctx.input.onSlotChange('pointer', (activeFullId) => {
            if (!activeFullId && !isUnmounting) {
                touchMode.activate();
            }
        });

        ctx.input.onSlotChange('mouse', (activeMouseMode) => {
            if (activeMouseMode) {
                releasePointersByType(['mouse'], INPUT_ACTION.CANCEL);
            }
        });

        const isMouseEmulationBlocked = () =>
            ctx.screen.isPointerLocked() || Boolean(ctx.input.getActiveMode('mouse'));

        function canAcceptPointerDown(event) {
            switch (event.pointerType) {
                case 'mouse':
                    return !isMouseEmulationBlocked() && event.button === 0;
                case 'touch':
                    return touchScreenEnabled;
                case 'pen':
                    return touchScreenEnabled && !ctx.screen.isPointerLocked();
                default:
                    return false;
            }
        }

        // ========== 2. 统一 Pointer Events 分流处理 ==========
        surface.addEventListener(
            'pointerdown',
            (event) => {
                if (!canAcceptPointerDown(event)) return;

                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (!coords) return;

                if (event.pointerType !== 'mouse') {
                    event.preventDefault();
                }

                if (activePointers.has(event.pointerId)) {
                    releasePointer(event.pointerId, INPUT_ACTION.CANCEL);
                }

                const isPen = event.pointerType === 'pen';
                const useUhid = isPen && canUseUhidPen();
                const sdkPtrId = useUhid ? null : allocatePointerId(event.pointerId);

                activePointers.set(event.pointerId, {
                    sdkPtrId,
                    pointerType: event.pointerType,
                    useUhid,
                    lastCoords: coords,
                });

                try {
                    surface.setPointerCapture(event.pointerId);
                } catch { }

                if (useUhid) {
                    sendUhidPenReport(coords, event, true, true);
                } else {
                    const buttons = isPen ? (event.buttons || 1) : 1;
                    sendTouchEvent(
                        INPUT_ACTION.DOWN,
                        sdkPtrId,
                        coords.x,
                        coords.y,
                        getTouchPressure(event),
                        buttons,
                        isPen
                    );
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointermove',
            (event) => {
                const ptr = activePointers.get(event.pointerId);

                // 未落笔时的触控笔悬停
                if (!ptr) {
                    if (
                        event.pointerType === 'pen' &&
                        touchScreenEnabled &&
                        !ctx.screen.isPointerLocked()
                    ) {
                        const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                        if (!coords) return;

                        if (canUseUhidPen()) {
                            sendUhidPenReport(coords, event, false, true);
                        } else if (ctx.net.getCapabilities()?.isWindows()) {
                            const hoverPtrId = allocatePointerId(event.pointerId);
                            ctx.net.sendTouch(INPUT_ACTION.HOVER, hoverPtrId, coords.x, coords.y, 0, 0);
                        }
                    }
                    return;
                }

                if (ptr.pointerType === 'mouse' && isMouseEmulationBlocked()) {
                    releasePointer(event.pointerId, INPUT_ACTION.CANCEL, event);
                    return;
                }

                // 兜底：物理按键或笔尖已抬起但漏触发 pointerup
                if (
                    (ptr.pointerType === 'mouse' && (event.buttons & 1) === 0) ||
                    (ptr.pointerType === 'pen' && event.buttons === 0)
                ) {
                    releasePointer(event.pointerId, INPUT_ACTION.UP, event);
                    return;
                }

                // 触控笔：展开合并采样点并实时直发
                if (ptr.pointerType === 'pen') {
                    const coalesced = event.getCoalescedEvents?.();
                    const samples = coalesced && coalesced.length > 0 ? coalesced : [event];

                    for (const pt of samples) {
                        const coords = ctx.screen.normalizeCoords(pt.clientX, pt.clientY);
                        if (!coords) continue;

                        // console.log('Pen sample coords:', coords);
                        ptr.lastCoords = coords;
                        if (ptr.useUhid) {
                            sendUhidPenReport(coords, pt, true, true);
                        } else {
                            sendTouchEvent(
                                INPUT_ACTION.MOVE,
                                ptr.sdkPtrId,
                                coords.x,
                                coords.y,
                                getTouchPressure(pt),
                                pt.buttons || 1,
                                true
                            );
                        }
                    }
                    return;
                }

                // 鼠标与触屏：直接发送（浏览器已按刷新率合批 pointermove）
                const coords = ctx.screen.normalizeCoords(event.clientX, event.clientY);
                if (coords) {
                    ptr.lastCoords = coords;
                    sendTouchEvent(
                        INPUT_ACTION.MOVE,
                        ptr.sdkPtrId,
                        coords.x,
                        coords.y,
                        getTouchPressure(event),
                        1,
                        false
                    );
                }
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointerup',
            (event) => {
                if (!activePointers.has(event.pointerId)) return;
                if (event.pointerType !== 'mouse') {
                    event.preventDefault();
                }
                releasePointer(event.pointerId, INPUT_ACTION.UP, event);
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'pointercancel',
            (event) => {
                if (!activePointers.has(event.pointerId)) return;
                releasePointer(event.pointerId, INPUT_ACTION.CANCEL, event);
            },
            { signal: ctx.signal }
        );

        surface.addEventListener(
            'lostpointercapture',
            (event) => {
                if (!activePointers.has(event.pointerId)) return;
                releasePointer(event.pointerId, INPUT_ACTION.CANCEL, event);
            },
            { signal: ctx.signal }
        );

        // 触控笔离开感应区时发送 In Range = 0，避免远端残留悬停光标
        surface.addEventListener(
            'pointerleave',
            (event) => {
                if (event.pointerType === 'pen' && !activePointers.has(event.pointerId)) {
                    leaveUhidPenRange();
                }
            },
            { signal: ctx.signal }
        );

        // 3. 切后台 / 失焦兜底释放
        window.addEventListener('blur', releaseAllInputs, { signal: ctx.signal });
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.hidden) releaseAllInputs();
            },
            { signal: ctx.signal }
        );

        // 4. 插件卸载清理
        ctx.onCleanup(() => {
            isUnmounting = true;
            offResolutionChange?.();
            releaseAllInputs();
            clearAllHoldTimers();
            destroyUhidPen();
        });

        if (!ctx.input.getActiveMode('pointer')) {
            touchMode.activate();
        }
    },
});