package gamestream

import (
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"math"
	"scrmux/sdriver"
	"strings"
	"time"
)

const (
	magicKeyDown           uint32 = 0x00000003
	magicKeyUp             uint32 = 0x00000004
	magicMouseAbs          uint32 = 0x00000005
	magicMouseRel          uint32 = 0x00000007
	magicMouseBtnDown      uint32 = 0x00000008
	magicMouseBtnUp        uint32 = 0x00000009
	magicScroll            uint32 = 0x0000000A
	magicMultiController   uint32 = 0x0000000C
	magicHScroll           uint32 = 0x55000001
	magicTouch             uint32 = 0x55000002
	magicControllerArrival uint32 = 0x55000004

	ctrlChannelGamepadBase uint8 = 0x10

	modShift byte = 0x01
	modCtrl  byte = 0x02
	modAlt   byte = 0x04
	modMeta  byte = 0x08
)

func (d *Driver) SendEvent(event sdriver.Event) error {
	if d.ctrl == nil {
		return errors.New("GameStream control connection is not available")
	}
	// log.Println("[gamestream] sending event:", event, "type:", fmt.Sprintf("%T", event))

	switch e := event.(type) {
	case *sdriver.TextEvent:
		return d.sendTextEvent(e.Text)
	case sdriver.TextEvent:
		return d.sendTextEvent(e.Text)
	case *sdriver.KeyEvent:
		return d.sendKeyEvent(e)
	case sdriver.KeyEvent:
		return d.sendKeyEvent(&e)
	case *sdriver.MouseEvent:
		return d.sendMouseEvent(e)
	case sdriver.MouseEvent:
		return d.sendMouseEvent(&e)
	case *sdriver.AbsMouseEvent:
		return d.sendAbsMouse(e)
	case sdriver.AbsMouseEvent:
		return d.sendAbsMouse(&e)
	case *sdriver.ScrollEvent:
		return d.sendScrollEvent(e)
	case sdriver.ScrollEvent:
		return d.sendScrollEvent(&e)
	case *sdriver.TouchEvent:
		return d.sendTouchEvent(e)
	case sdriver.TouchEvent:
		return d.sendTouchEvent(&e)
	case *sdriver.GamepadEvent:
		return d.sendGamepadEvent(e)
	case sdriver.GamepadEvent:
		return d.sendGamepadEvent(&e)
	case *sdriver.IDRReqEvent, sdriver.IDRReqEvent:
		d.RequestIDR(true)
		return nil
	default:
		return nil
	}
}

func (d *Driver) sendKeyEvent(e *sdriver.KeyEvent) error {
	// log.Printf("[gamestream] sending key event: %v\n", e)
	vk := androidKeyToVK(e.KeyCode)
	if vk == 0 {
		return fmt.Errorf("Android key code %d is not supported by the GameStream driver", e.KeyCode)
	}
	return d.sendVK(vk, e.Action == 0)
}

func (d *Driver) sendMouseEvent(e *sdriver.MouseEvent) error {
	dx := int16(int32(e.DX))
	dy := int16(int32(e.DY))
	if dx != 0 || dy != 0 {
		// NV_REL_MOUSE_MOVE_PACKET: size(4 BE=8) + magic(4 LE=0x07) + deltaX(2 BE) + deltaY(2 BE) = 12 bytes
		pkt := make([]byte, 12)
		binary.BigEndian.PutUint32(pkt[0:4], 8)
		binary.LittleEndian.PutUint32(pkt[4:8], magicMouseRel)
		binary.BigEndian.PutUint16(pkt[8:10], uint16(dx))
		binary.BigEndian.PutUint16(pkt[10:12], uint16(dy))
		if err := d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelMouse, true); err != nil {
			return err
		}
	}

	// Button down/up
	if e.Action == 0 || e.Action == 1 {
		magic := magicMouseBtnDown
		if e.Action == 1 {
			magic = magicMouseBtnUp
		}
		if btn := mapMouseButton(e.Buttons); btn != 0 {
			bp := make([]byte, 9) // size(4) + magic(4) + button(1)
			binary.BigEndian.PutUint32(bp[0:4], 5)
			binary.LittleEndian.PutUint32(bp[4:8], magic)
			bp[8] = btn
			if err := d.ctrl.send(ctrlTypeInputData, bp, ctrlChannelMouse, true); err != nil {
				return err
			}
		}
	}

	// log.Printf("[gamestream] mouse event: action=%d, buttons=%d, wheelX=%d, wheelY=%d, posX=%d, posY=%d", e.Action, e.Buttons, e.WheelDeltaX, e.WheelDeltaY, e.PosX, e.PosY)
	if e.WheelDeltaY != 0 {
		if err := d.sendVScroll(-e.WheelDeltaY); err != nil {
			return err
		}
	}
	if e.WheelDeltaX != 0 {
		if err := d.sendHScroll(e.WheelDeltaX); err != nil {
			return err
		}
	}
	return nil
}

func (d *Driver) sendAbsMouse(e *sdriver.AbsMouseEvent) error {
	// NV_ABS_MOUSE_MOVE_PACKET: size(4 BE=14) + magic(4 LE=0x05) + x(2 BE) + y(2 BE) + unused(2) + width(2 BE) + height(2 BE) = 18 bytes
	width, height := d.meta.Width, d.meta.Height
	if width < 1 || height < 1 || width > math.MaxInt16 || height > math.MaxInt16 {
		return fmt.Errorf("invalid GameStream video size %dx%d for absolute mouse", width, height)
	}
	if e.PosX > 65535 || e.PosY > 65535 {
		return fmt.Errorf("absolute mouse position (%d, %d) is outside 0-65535", e.PosX, e.PosY)
	}
	x := int(math.Round(float64(e.PosX) / 65535.0 * float64(width-1)))
	y := int(math.Round(float64(e.PosY) / 65535.0 * float64(height-1)))

	pkt := make([]byte, 18)
	binary.BigEndian.PutUint32(pkt[0:4], 14)
	binary.LittleEndian.PutUint32(pkt[4:8], magicMouseAbs)
	binary.BigEndian.PutUint16(pkt[8:10], uint16(x))
	binary.BigEndian.PutUint16(pkt[10:12], uint16(y))
	// pkt[12:14] = 0 (unused)
	binary.BigEndian.PutUint16(pkt[14:16], uint16(width))
	binary.BigEndian.PutUint16(pkt[16:18], uint16(height))
	if err := d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelMouse, true); err != nil {
		return err
	}

	btn := mapMouseButton(e.Buttons)
	if btn == 0 || (e.Action != sdriver.INPUT_ACTION_DOWN && e.Action != sdriver.INPUT_ACTION_UP) {
		return nil
	}
	magic := magicMouseBtnDown
	if e.Action == sdriver.INPUT_ACTION_UP {
		magic = magicMouseBtnUp
	}
	bp := make([]byte, 9) // size(4) + magic(4) + button(1)
	binary.BigEndian.PutUint32(bp[0:4], 5)
	binary.LittleEndian.PutUint32(bp[4:8], magic)
	bp[8] = btn
	return d.ctrl.send(ctrlTypeInputData, bp, ctrlChannelMouse, true)
}

func (d *Driver) sendScrollEvent(e *sdriver.ScrollEvent) error {
	if e.PosX > 0 || e.PosY > 0 {
		log.Println("NOTE: GameStream scroll event can't have a position; ignoring PosX and PosY")
	}

	if int16(e.VScroll) != 0 {
		// log.Println("[gamestream] vertical scroll:", e.VScroll)
		if err := d.sendVScroll(e.VScroll); err != nil {
			return err
		}
	}
	if int16(e.HScroll) != 0 {
		// log.Println("[gamestream] horizontal scroll:", e.HScroll)
		if err := d.sendHScroll(e.HScroll); err != nil {
			return err
		}
	}
	return nil
}

func (d *Driver) sendVScroll(amt int16) error {
	pkt := make([]byte, 14) // size(4) + magic(4) + amt1(2) + amt2(2) + zero(2)
	binary.BigEndian.PutUint32(pkt[0:4], 10)
	binary.LittleEndian.PutUint32(pkt[4:8], magicScroll)
	binary.BigEndian.PutUint16(pkt[8:10], uint16(amt))
	binary.BigEndian.PutUint16(pkt[10:12], uint16(amt))
	return d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelMouse, true)
}

func (d *Driver) sendHScroll(amt int16) error {
	pkt := make([]byte, 10) // size(4) + magic(4) + scrollAmount(2)
	binary.BigEndian.PutUint32(pkt[0:4], 6)
	binary.LittleEndian.PutUint32(pkt[4:8], magicHScroll)
	binary.BigEndian.PutUint16(pkt[8:10], uint16(amt))
	return d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelMouse, true)
}

func (d *Driver) sendTouchEvent(e *sdriver.TouchEvent) error {
	var evType byte = 0x03 // LI_TOUCH_EVENT_MOVE
	evType = toSunshineTouchEvent(e.Action)

	nx := float32(e.PosX) / 65535.0
	ny := float32(e.PosY) / 65535.0

	// SS_TOUCH_PACKET: size(4) + magic(4) + eventType(1) + zero(1) + rotation(2) + pointerId(4) + x(4) + y(4) + pressureOrDistance(4) + contactAreaMajor(4) + contactAreaMinor(4) = 36 bytes
	pkt := make([]byte, 36)
	binary.BigEndian.PutUint32(pkt[0:4], 32)
	binary.LittleEndian.PutUint32(pkt[4:8], magicTouch)
	pkt[8] = evType
	binary.LittleEndian.PutUint16(pkt[10:12], 0)
	binary.LittleEndian.PutUint32(pkt[12:16], uint32(e.PointerID))
	binary.LittleEndian.PutUint32(pkt[16:20], math.Float32bits(nx))
	binary.LittleEndian.PutUint32(pkt[20:24], math.Float32bits(ny))
	binary.LittleEndian.PutUint32(pkt[24:28], math.Float32bits(float32(e.Pressure)/65535.0))
	// log.Println("Sent Touch: Action", e.Action, "PointerID", e.PointerID, "PosX", e.PosX, "PosY", e.PosY, "Pressure", e.Pressure)
	return d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelTouch, true)
}

func (d *Driver) sendGamepadEvent(e *sdriver.GamepadEvent) error {
	num := e.ControllerNumber & 0x03
	ch := ctrlChannelGamepadBase + num

	d.inputMu.Lock()
	needArrival := !d.padArrived[num] && (e.ActiveGamepadMask&(1<<num)) != 0
	if needArrival {
		d.padArrived[num] = true
	}
	if (e.ActiveGamepadMask & (1 << num)) == 0 {
		d.padArrived[num] = false
	}
	d.inputMu.Unlock()

	if needArrival {
		// SS_CONTROLLER_ARRIVAL_PACKET (16 bytes): size(4 BE=12) + magic(4 LE) + controllerNumber(1) + type(1=Xbox 0x01) + capabilities(2 LE=0x03) + supportedButtonFlags(4 LE)
		arr := make([]byte, 16)
		binary.BigEndian.PutUint32(arr[0:4], 12)
		binary.LittleEndian.PutUint32(arr[4:8], magicControllerArrival)
		arr[8] = num
		arr[9] = 0x01 // Xbox controller
		binary.LittleEndian.PutUint16(arr[10:12], 0x0003)
		binary.LittleEndian.PutUint32(arr[12:16], 0x0000FFFF)
		if err := d.ctrl.send(ctrlTypeInputData, arr, ch, true); err != nil {
			return err
		}
	}

	// NV_MULTI_CONTROLLER_PACKET (34 bytes: size=30 + 4-byte size prefix)
	pkt := make([]byte, 34)
	binary.BigEndian.PutUint32(pkt[0:4], 30)
	binary.LittleEndian.PutUint32(pkt[4:8], magicMultiController)
	binary.LittleEndian.PutUint16(pkt[8:10], 0x001A) // MC_HEADER_B
	binary.LittleEndian.PutUint16(pkt[10:12], uint16(num))
	binary.LittleEndian.PutUint16(pkt[12:14], e.ActiveGamepadMask)
	binary.LittleEndian.PutUint16(pkt[14:16], 0x0014) // MC_MID_B
	binary.LittleEndian.PutUint16(pkt[16:18], uint16(e.Buttons&0xFFFF))
	pkt[18] = e.LeftTrigger
	pkt[19] = e.RightTrigger
	binary.LittleEndian.PutUint16(pkt[20:22], uint16(e.LeftStickX))
	binary.LittleEndian.PutUint16(pkt[22:24], uint16(e.LeftStickY))
	binary.LittleEndian.PutUint16(pkt[24:26], uint16(e.RightStickX))
	binary.LittleEndian.PutUint16(pkt[26:28], uint16(e.RightStickY))
	binary.LittleEndian.PutUint16(pkt[28:30], 0x009C) // MC_TAIL_A
	binary.LittleEndian.PutUint16(pkt[30:32], uint16(e.Buttons>>16))
	binary.LittleEndian.PutUint16(pkt[32:34], 0x0055) // MC_TAIL_B
	return d.ctrl.send(ctrlTypeInputData, pkt, ch, true)
}

func mapMouseButton(buttons uint32) byte {
	switch {
	case buttons&sdriver.BUTTON_PRIMARY != 0:
		return 1
	case buttons&sdriver.BUTTON_TERTIARY != 0:
		return 2
	case buttons&sdriver.BUTTON_SECONDARY != 0:
		return 3
	case buttons&sdriver.BUTTON_X1 != 0:
		return 4
	case buttons&sdriver.BUTTON_X2 != 0:
		return 5
	default:
		return 0
	}
}

// 0 -> 0 (DOWN), 1 -> 1 (UP), 2 -> 2 (MOVE), 3 -> 3 (CANCEL)
// SunshineDriver：在发送给 Sunshine / limelight 前做一次枚举映射
func toSunshineTouchEvent(action uint8) uint8 {
	switch action {
	case 0: // 统一 DOWN -> Sunshine LI_TOUCH_EVENT_DOWN
		return 0x01
	case 1: // 统一 UP   -> Sunshine LI_TOUCH_EVENT_UP
		return 0x02
	case 2: // 统一 MOVE -> Sunshine LI_TOUCH_EVENT_MOVE (或悬停 0x00)
		return 0x03
	case 3: // 统一 CANCEL -> Sunshine LI_TOUCH_EVENT_CANCEL
		return 0x04
	case 4: // 统一 HOVER -> Sunshine LI_TOUCH_EVENT_HOVER
		return 0x00
	default:
		return 0x00
	}
}

func androidKeyToVK(code uint32) uint16 {
	// Letters A-Z: Android 29..54 -> VK 0x41..0x5A
	if code >= 29 && code <= 54 {
		return uint16('A' + (code - 29))
	}
	// Digits 0-9: Android 7..16 -> VK 0x30..0x39
	if code >= 7 && code <= 16 {
		return uint16('0' + (code - 7))
	}
	// F1-F12: Android 131..142 -> VK 0x70..0x7B
	if code >= 131 && code <= 142 {
		return uint16(0x70 + (code - 131))
	}
	if code >= 144 && code <= 153 {
		return uint16(0x60 + (code - 144)) // NUMPAD0..NUMPAD9
	}
	switch code {
	case 66:
		return 0x0D // Enter
	case 67:
		return 0x08 // Backspace
	case 61:
		return 0x09 // Tab
	case 62:
		return 0x20 // Space
	case 111:
		return 0x1B // Escape
	case 112:
		return 0x2E // Delete
	case 124:
		return 0x2D // Insert
	case 122:
		return 0x24 // Home
	case 123:
		return 0x23 // End
	case 143:
		return 0x90 // NUM_LOCK
	case 154:
		return 0x6F // NUMPAD_DIVIDE
	case 155:
		return 0x6A // NUMPAD_MULTIPLY
	case 156:
		return 0x6D // NUMPAD_SUBTRACT
	case 157:
		return 0x6B // NUMPAD_ADD
	case 158:
		return 0x6E // NUMPAD_DECIMAL
	case 160:
		return 0x0D // NUMPAD_ENTER
	case 92:
		return 0x21 // PageUp
	case 93:
		return 0x22 // PageDown
	case 19:
		return 0x26 // Up
	case 20:
		return 0x28 // Down
	case 21:
		return 0x25 // Left
	case 22:
		return 0x27 // Right
	case 23:
		return 0x0D // DPAD_CENTER -> Enter
	case 59:
		return 0xA0 // LShift
	case 60:
		return 0xA0 // RShift -> LShift
	case 113:
		return 0xA2 // LCtrl
	case 114:
		return 0xA3 // RCtrl
	case 57:
		return 0xA4 // LAlt
	case 58:
		return 0xA5 // RAlt
	case 117:
		return 0x5B // LWin
	case 118:
		return 0x5C // RWin
	case 115:
		return 0x14 // CapsLock
	case 68:
		return 0xC0 // Grave
	case 69:
		return 0xBD // Minus
	case 70:
		return 0xBB // Equals
	case 71:
		return 0xDB // LBracket
	case 72:
		return 0xDD // RBracket
	case 73:
		return 0xDC // Backslash
	case 74:
		return 0xBA // Semicolon
	case 75:
		return 0xDE // Apostrophe
	case 55:
		return 0xBC // Comma
	case 56:
		return 0xBE // Period
	case 76:
		return 0xBF // Slash
	default:
		return 0
	}
}

const (
	defaultKeyHoldDelay = 8 * time.Millisecond
	defaultKeyInterval  = 12 * time.Millisecond
)

// 覆盖左右修饰键及通用修饰键（L/R Shift, Ctrl, Alt, Win + 通用 VK_SHIFT/CONTROL/MENU）
var modifierVKs = []uint16{
	0xA0, 0xA1, // VK_LSHIFT, VK_RSHIFT
	0xA2, 0xA3, // VK_LCONTROL, VK_RCONTROL
	0xA4, 0xA5, // VK_LMENU, VK_RMENU
	0x5B, 0x5C, // VK_LWIN, VK_RWIN
	0x10, 0x11, 0x12, // VK_SHIFT, VK_CONTROL, VK_MENU
}

type keyAction struct {
	vk    uint16
	shift bool
}

// sendTextEvent types text as US-layout key presses, since GameStream has no text channel.
//
// 注意：
// 1. 映射表基于标准美式键盘布局（US QWERTY），宿主切换为其他键盘布局或开启 IME 中文/日文输入法时符号映射会偏移。
// 2. GameStream 协议无法查询宿主当前 Caps Lock 状态，调用前需确保宿主 Caps Lock 处于关闭状态。
func (d *Driver) sendTextEvent(text string) (err error) {
	// 1. 统一换行符（处理 Windows / 剪贴板常见的 \r\n 与孤立 \r）
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")

	// 2. 单次遍历完成校验与虚拟键映射
	actions := make([]keyAction, 0, len(text))
	for _, r := range text {
		vk, shift, ok := runeToVK(r)
		if !ok {
			return fmt.Errorf("character %q cannot be typed on a GameStream device (only printable ASCII, newline and tab are supported)", r)
		}
		actions = append(actions, keyAction{vk: vk, shift: shift})
	}
	if len(actions) == 0 {
		return nil
	}

	holdDelay := d.keyHoldDelay
	if holdDelay <= 0 {
		holdDelay = defaultKeyHoldDelay
	}
	interDelay := d.keyInterval
	if interDelay <= 0 {
		interDelay = defaultKeyInterval
	}

	// 3. 整段文本发送期间持有 inputMu，防止并发按键交叉污染修饰键状态或打乱字符顺序
	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	// 4. 进场清场 + 退出兜底清场，消除残留的 Shift/Ctrl/Alt/Win 状态
	if err := d.releaseAllModifiersLocked(); err != nil {
		return err
	}
	defer func() {
		if relErr := d.releaseAllModifiersLocked(); relErr != nil {
			err = errors.Join(err, relErr)
		}
	}()

	for i, act := range actions {
		if err := d.sendKeyStrokeLocked(act.vk, act.shift, holdDelay); err != nil {
			return err
		}
		if i < len(actions)-1 {
			time.Sleep(interDelay)
		}
	}
	return nil
}

// sendKeyStrokeLocked 发送单次完整按键（含按压保持时长与必定执行的 Shift 抬起清理）。
func (d *Driver) sendKeyStrokeLocked(vk uint16, shift bool, holdDelay time.Duration) error {
	if shift {
		if err := d.sendVKLocked(0xA0, true); err != nil {
			return err
		}
	}

	err := d.sendVKLocked(vk, true)
	if err == nil {
		time.Sleep(holdDelay)
		err = d.sendVKLocked(vk, false)
	}

	// 无论主键 down/up 是否出错，只要按下了 Shift 就必须尝试释放并合并错误
	if shift {
		if upErr := d.sendVKLocked(0xA0, false); upErr != nil {
			err = errors.Join(err, upErr)
		}
	}

	return err
}

// releaseAllModifiersLocked 强制释放所有修饰键并归零本地修饰键状态。
func (d *Driver) releaseAllModifiersLocked() error {
	var errs []error
	for _, vk := range modifierVKs {
		if err := d.sendVKLocked(vk, false); err != nil {
			errs = append(errs, err)
		}
	}
	d.modifiers = 0
	return errors.Join(errs...)
}

func runeToVK(r rune) (vk uint16, shift bool, ok bool) {
	switch {
	case r >= 'a' && r <= 'z':
		return uint16('A' + (r - 'a')), false, true
	case r >= 'A' && r <= 'Z':
		return uint16(r), true, true
	case r >= '0' && r <= '9':
		return uint16(r), false, true
	case r == ' ':
		return 0x20, false, true
	case r == '\n':
		return 0x0D, false, true
	case r == '\t':
		return 0x09, false, true
	}

	const shifted = ")!@#$%^&*("
	if i := strings.IndexRune(shifted, r); i >= 0 {
		return uint16('0' + i), true, true
	}

	type key struct {
		vk    uint16
		plain rune
		shift rune
	}
	for _, k := range []key{
		{0xC0, '`', '~'}, {0xBD, '-', '_'}, {0xBB, '=', '+'}, {0xDB, '[', '{'}, {0xDD, ']', '}'},
		{0xDC, '\\', '|'}, {0xBA, ';', ':'}, {0xDE, '\'', '"'}, {0xBC, ',', '<'}, {0xBE, '.', '>'}, {0xBF, '/', '?'},
	} {
		if r == k.plain {
			return k.vk, false, true
		}
		if r == k.shift {
			return k.vk, true, true
		}
	}
	return 0, false, false
}

func (d *Driver) sendVK(vk uint16, down bool) error {
	d.inputMu.Lock()
	defer d.inputMu.Unlock()
	return d.sendVKLocked(vk, down)
}

func (d *Driver) sendVKLocked(vk uint16, down bool) error {
	if vk > 0x7FFF {
		return fmt.Errorf("invalid virtual key code 0x%X: exceeds 15-bit range", vk)
	}

	magic := magicKeyDown
	if !down {
		magic = magicKeyUp
	}

	// 请确保 updateModifierState 同时识别 0xA0/0xA1（以及 0x10），使 pkt[11] 与显式按键事件保持同步
	d.updateModifierState(vk, down)
	mods := d.modifiers

	// NV_KEYBOARD_PACKET: size(4 BE) + magic(4 LE) + flags(1) + keyCode(2 LE) + modifiers(1) + zero2(2) = 14 bytes
	pkt := make([]byte, 14)
	binary.BigEndian.PutUint32(pkt[0:4], 10)
	binary.LittleEndian.PutUint32(pkt[4:8], magic)
	pkt[8] = 0
	binary.LittleEndian.PutUint16(pkt[9:11], 0x8000|vk)
	pkt[11] = mods
	return d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelKey, true)
}

func (d *Driver) updateModifierState(vk uint16, down bool) {
	var mask uint8
	switch vk {
	case 0x10, 0xA0, 0xA1: // Shift
		mask = 0x01
	case 0x11, 0xA2, 0xA3: // Ctrl
		mask = 0x02
	case 0x12, 0xA4, 0xA5: // Alt
		mask = 0x04
	case 0x5B, 0x5C: // Win / Meta
		mask = 0x08
	default:
		return
	}
	if down {
		d.modifiers |= mask
	} else {
		d.modifiers &^= mask
	}
}
