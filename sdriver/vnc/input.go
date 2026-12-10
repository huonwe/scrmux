package vnc

import (
	"errors"
	"fmt"
	"math"
	"scrmux/sdriver"
	"strings"
	"time"
)

const (
	// VNC PointerEvent buttonMask bit definitions (RFC 6143 §7.5.5)
	vncBtnLeft       uint8 = 1 << 0
	vncBtnMiddle     uint8 = 1 << 1
	vncBtnRight      uint8 = 1 << 2
	vncBtnWheelUp    uint8 = 1 << 3
	vncBtnWheelDown  uint8 = 1 << 4
	vncBtnWheelLeft  uint8 = 1 << 5
	vncBtnWheelRight uint8 = 1 << 6
)

func (d *Driver) SendEvent(event sdriver.Event) error {
	if d.rfb == nil {
		return errors.New("vnc: control connection is not available")
	}
	if d.cfg.viewOnly {
		if _, ok := event.(*sdriver.IDRReqEvent); !ok {
			if _, ok2 := event.(sdriver.IDRReqEvent); !ok2 {
				return nil
			}
		}
	}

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
	case *sdriver.IDRReqEvent, sdriver.IDRReqEvent:
		d.RequestIDR(true)
		return nil
	default:
		return nil
	}
}

const (
	ametaShiftMask    uint32 = 0x01 | 0x40 | 0x80       // AMETA_SHIFT_ON | LEFT | RIGHT
	ametaAltMask      uint32 = 0x02 | 0x10 | 0x20       // AMETA_ALT_ON | LEFT | RIGHT
	ametaCtrlMask     uint32 = 0x1000 | 0x2000 | 0x4000 // AMETA_CTRL_ON | LEFT | RIGHT
	ametaMetaMask     uint32 = 0x10000 | 0x20000 | 0x40000
	ametaCapsLockMask uint32 = 0x100000 // AMETA_CAPS_LOCK_ON
)

const (
	vncModShift uint8 = 1 << iota // 1
	vncModCtrl                    // 2
	vncModAlt                     // 4
	vncModMeta                    // 8
)
const (
	xkShiftL   uint32 = 0xFFE1
	xkShiftR   uint32 = 0xFFE2
	xkControlL uint32 = 0xFFE3
	xkControlR uint32 = 0xFFE4
	xkMetaL    uint32 = 0xFFE7
	xkMetaR    uint32 = 0xFFE8
	xkAltL     uint32 = 0xFFE9
	xkAltR     uint32 = 0xFFEA
	xkSuperL   uint32 = 0xFFEB
	xkSuperR   uint32 = 0xFFEC
)

var vncModTable = []struct {
	ametaMask uint32
	modBit    uint8
	keySym    uint32
}{
	{ametaShiftMask, vncModShift, xkShiftL},
	{ametaCtrlMask, vncModCtrl, xkControlL},
	{ametaAltMask, vncModAlt, xkAltL},
	{ametaMetaMask, vncModMeta, xkSuperL},
}

func (d *Driver) sendKeyEvent(e *sdriver.KeyEvent) error {
	baseKeySym := androidKeyToKeySym(e.KeyCode)
	if baseKeySym == 0 {
		return fmt.Errorf("vnc: unsupported Android key code %d", e.KeyCode)
	}

	down := e.Action == 0
	if down && e.Repeat > 0 {
		return nil
	}

	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	if isModifierKeySym(baseKeySym) {
		d.updateModifierState(baseKeySym, down)
		return d.rfb.sendKeyEvent(down, baseKeySym)
	}

	if down {
		if err := d.syncModifiers(e.Modifiers); err != nil {
			return err
		}

		// 根据 Shift / CapsLock 将基础 KeySym 转换为实际字符对应的 KeySym（如 '/' -> '?'）
		keySym := applyModifiersToKeySym(baseKeySym, e.Modifiers)
		if d.pressedKeySyms == nil {
			d.pressedKeySyms = make(map[uint32]uint32)
		}
		d.pressedKeySyms[e.KeyCode] = keySym

		return d.rfb.sendKeyEvent(true, keySym)
	}

	// 抬起时优先释放 DOWN 阶段实际发出的 KeySym，避免先松开 Shift 导致 KeySym 不匹配
	keySym := baseKeySym
	if prev, ok := d.pressedKeySyms[e.KeyCode]; ok {
		keySym = prev
		delete(d.pressedKeySyms, e.KeyCode)
	}

	if err := d.rfb.sendKeyEvent(false, keySym); err != nil {
		return err
	}
	return d.syncModifiers(e.Modifiers)
}

// applyModifiersToKeySym 按美式键盘布局将未偏移的 KeySym 转换为 Shift/CapsLock 后的 KeySym
func applyModifiersToKeySym(keySym uint32, meta uint32) uint32 {
	shift := meta&ametaShiftMask != 0
	capsLock := meta&ametaCapsLockMask != 0

	// 字母 a-z (0x0061..0x007A)：Shift 与 CapsLock 异或决定大小写
	if keySym >= 'a' && keySym <= 'z' {
		if shift != capsLock {
			return keySym - 0x20 // 转为 'A'..'Z' (0x0041..0x005A)
		}
		return keySym
	}

	if !shift {
		return keySym
	}

	// 数字 0-9 (0x0030..0x0039) -> )!@#$%^&*(
	if keySym >= '0' && keySym <= '9' {
		const shiftedDigits = ")!@#$%^&*("
		return uint32(shiftedDigits[keySym-'0'])
	}

	// 标点符号 Shift 映射
	switch keySym {
	case '`': // 0x0060
		return '~' // 0x007E
	case '-': // 0x002D
		return '_' // 0x005F
	case '=': // 0x003D
		return '+' // 0x002B
	case '[': // 0x005B
		return '{' // 0x007B
	case ']': // 0x005D
		return '}' // 0x007D
	case '\\': // 0x005C
		return '|' // 0x007C
	case ';': // 0x003B
		return ':' // 0x003A
	case '\'': // 0x0027
		return '"' // 0x0022
	case ',': // 0x002C
		return '<' // 0x003C
	case '.': // 0x002E
		return '>' // 0x003E
	case '/': // 0x002F
		return '?' // 0x003F
	default:
		return keySym
	}
}

func (d *Driver) syncModifiers(meta uint32) error {
	for _, m := range vncModTable {
		want := meta&m.ametaMask != 0
		have := d.activeMods&m.modBit != 0
		if want == have {
			continue
		}
		if err := d.rfb.sendKeyEvent(want, m.keySym); err != nil {
			return err
		}
		if want {
			d.activeMods |= m.modBit
		} else {
			d.activeMods &^= m.modBit
		}
	}
	return nil
}

func (d *Driver) updateModifierState(keySym uint32, down bool) {
	var bit uint8
	switch keySym {
	case xkShiftL, xkShiftR:
		bit = vncModShift
	case xkControlL, xkControlR:
		bit = vncModCtrl
	case xkAltL, xkAltR:
		bit = vncModAlt
	case xkMetaL, xkMetaR, xkSuperL, xkSuperR:
		bit = vncModMeta
	default:
		return
	}
	if down {
		d.activeMods |= bit
	} else {
		d.activeMods &^= bit
	}
}

func isModifierKeySym(ks uint32) bool {
	return ks >= 0xFFE1 && ks <= 0xFFEE
}

// sendTextEvent 支持 ASCII 以及通过 X11 Unicode KeySym (0x01000000 | rune) 直接输入多语言字符。
func (d *Driver) sendTextEvent(text string) error {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	if text == "" {
		return nil
	}

	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	for _, r := range text {
		keySym, shift := runeToKeySym(r)
		if keySym == 0 {
			continue
		}
		if shift {
			if err := d.rfb.sendKeyEvent(true, 0xFFE1); err != nil { // XK_Shift_L
				return err
			}
		}
		if err := d.rfb.sendKeyEvent(true, keySym); err != nil {
			return err
		}
		time.Sleep(6 * time.Millisecond)
		if err := d.rfb.sendKeyEvent(false, keySym); err != nil {
			return err
		}
		if shift {
			if err := d.rfb.sendKeyEvent(false, 0xFFE1); err != nil {
				return err
			}
		}
		time.Sleep(8 * time.Millisecond)
	}
	return nil
}

func (d *Driver) sendMouseEvent(e *sdriver.MouseEvent) error {
	d.fbMu.RLock()
	w, h := d.fbWidth, d.fbHeight
	d.fbMu.RUnlock()
	// log.Println("Mouse event received:", e)
	if w <= 0 || h <= 0 {
		return nil
	}

	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	if e.DX != 0 || e.DY != 0 {
		nx := clampInt(int(d.mouseX)+int(e.DX), 0, w-1)
		ny := clampInt(int(d.mouseY)+int(e.DY), 0, h-1)
		d.mouseX = uint16(nx)
		d.mouseY = uint16(ny)
		// log.Println("Mouse moved to:", d.mouseX, d.mouseY)
		if err := d.rfb.sendPointerEvent(d.buttonMask, d.mouseX, d.mouseY); err != nil {
			return err
		}
	}

	if e.Action == 0 || e.Action == 1 {
		bit := mapVNCButton(e.Buttons)
		if bit != 0 {
			if e.Action == 0 {
				d.buttonMask |= bit
			} else {
				d.buttonMask &^= bit
			}
			if err := d.rfb.sendPointerEvent(d.buttonMask, d.mouseX, d.mouseY); err != nil {
				return err
			}
		}
	}

	if e.WheelDeltaY != 0 {
		if err := d.pulseWheelLocked(e.WheelDeltaY < 0, true); err != nil {
			return err
		}
	}
	if e.WheelDeltaX != 0 {
		if err := d.pulseWheelLocked(e.WheelDeltaX > 0, false); err != nil {
			return err
		}
	}
	return nil
}

func (d *Driver) sendAbsMouse(e *sdriver.AbsMouseEvent) error {
	d.fbMu.RLock()
	w, h := d.fbWidth, d.fbHeight
	d.fbMu.RUnlock()
	if w < 1 || h < 1 {
		return fmt.Errorf("vnc: invalid framebuffer size %dx%d", w, h)
	}
	if e.PosX > 65535 || e.PosY > 65535 {
		return fmt.Errorf("vnc: absolute mouse position (%d, %d) outside 0-65535", e.PosX, e.PosY)
	}

	x := uint16(math.Round(float64(e.PosX) / 65535.0 * float64(w-1)))
	y := uint16(math.Round(float64(e.PosY) / 65535.0 * float64(h-1)))

	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	d.mouseX = x
	d.mouseY = y

	bit := mapVNCButton(e.Buttons)
	if bit != 0 {
		switch e.Action {
		case sdriver.INPUT_ACTION_DOWN:
			d.buttonMask |= bit
		case sdriver.INPUT_ACTION_UP:
			d.buttonMask &^= bit
		}
	}
	return d.rfb.sendPointerEvent(d.buttonMask, d.mouseX, d.mouseY)
}

func (d *Driver) sendScrollEvent(e *sdriver.ScrollEvent) error {
	d.inputMu.Lock()
	defer d.inputMu.Unlock()
	// log.Println("Scroll event:", e)
	if e.VScroll != 0 {
		if err := d.pulseWheelLocked(e.VScroll > 0, true); err != nil {
			return err
		}
	}
	if e.HScroll != 0 {
		if err := d.pulseWheelLocked(e.HScroll > 0, false); err != nil {
			return err
		}
	}
	return nil
}

// sendTouchEvent 将单指触控转换为 VNC 左键指针拖拽，保证移动端触控可用。
func (d *Driver) sendTouchEvent(e *sdriver.TouchEvent) error {
	if e.PointerID != 0 {
		return nil
	}
	d.fbMu.RLock()
	w, h := d.fbWidth, d.fbHeight
	d.fbMu.RUnlock()
	if w < 1 || h < 1 {
		return nil
	}

	x := uint16(math.Round(float64(clampInt(int(e.PosX), 0, 65535)) / 65535.0 * float64(w-1)))
	y := uint16(math.Round(float64(clampInt(int(e.PosY), 0, 65535)) / 65535.0 * float64(h-1)))

	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	d.mouseX = x
	d.mouseY = y
	switch e.Action {
	case 0: // DOWN
		d.touchDown = true
		d.buttonMask |= vncBtnLeft
	case 1, 3: // UP / CANCEL
		d.touchDown = false
		d.buttonMask &^= vncBtnLeft
	}
	return d.rfb.sendPointerEvent(d.buttonMask, d.mouseX, d.mouseY)
}

func (d *Driver) pulseWheelLocked(positive bool, vertical bool) error {
	var btn uint8
	if vertical {
		if positive {
			btn = vncBtnWheelUp
		} else {
			btn = vncBtnWheelDown
		}
	} else {
		if positive {
			btn = vncBtnWheelRight
		} else {
			btn = vncBtnWheelLeft
		}
	}
	if err := d.rfb.sendPointerEvent(d.buttonMask|btn, d.mouseX, d.mouseY); err != nil {
		return err
	}
	return d.rfb.sendPointerEvent(d.buttonMask, d.mouseX, d.mouseY)
}

func mapVNCButton(buttons uint32) uint8 {
	switch {
	case buttons&sdriver.BUTTON_PRIMARY != 0:
		return vncBtnLeft
	case buttons&sdriver.BUTTON_TERTIARY != 0:
		return vncBtnMiddle
	case buttons&sdriver.BUTTON_SECONDARY != 0:
		return vncBtnRight
	default:
		return 0
	}
}

func runeToKeySym(r rune) (uint32, bool) {
	switch r {
	case '\n':
		return 0xFF0D, false // XK_Return
	case '\t':
		return 0xFF09, false // XK_Tab
	}
	if r >= 0x20 && r <= 0x7E {
		shift := r >= 'A' && r <= 'Z'
		return uint32(r), shift
	}
	if r > 0x7E {
		// X11 KeySym Unicode 扩展映射
		return 0x01000000 | uint32(r), false
	}
	return 0, false
}

func androidKeyToKeySym(code uint32) uint32 {
	// Letters A-Z -> lowercase XK_a..XK_z (由修饰键决定大小写)
	if code >= 29 && code <= 54 {
		return uint32('a' + (code - 29))
	}
	// Digits 0-9 -> XK_0..XK_9
	if code >= 7 && code <= 16 {
		return uint32('0' + (code - 7))
	}
	// F1-F12 -> XK_F1..XK_F12 (0xFFBE..0xFFC9)
	if code >= 131 && code <= 142 {
		return 0xFFBE + (code - 131)
	}
	// Numpad 0-9 -> XK_KP_0..XK_KP_9 (0xFFB0..0xFFB9)
	if code >= 144 && code <= 153 {
		return 0xFFB0 + (code - 144)
	}

	switch code {
	case 66, 23:
		return 0xFF0D // XK_Return
	case 67:
		return 0xFF08 // XK_BackSpace
	case 61:
		return 0xFF09 // XK_Tab
	case 62:
		return 0x0020 // XK_space
	case 111:
		return 0xFF1B // XK_Escape
	case 112:
		return 0xFFFF // XK_Delete
	case 124:
		return 0xFF63 // XK_Insert
	case 122:
		return 0xFF50 // XK_Home
	case 123:
		return 0xFF57 // XK_End
	case 92:
		return 0xFF55 // XK_Page_Up
	case 93:
		return 0xFF56 // XK_Page_Down
	case 19:
		return 0xFF52 // XK_Up
	case 20:
		return 0xFF54 // XK_Down
	case 21:
		return 0xFF51 // XK_Left
	case 22:
		return 0xFF53 // XK_Right
	case 59:
		return 0xFFE1 // XK_Shift_L
	case 60:
		return 0xFFE2 // XK_Shift_R
	case 113:
		return 0xFFE3 // XK_Control_L
	case 114:
		return 0xFFE4 // XK_Control_R
	case 57:
		return 0xFFE9 // XK_Alt_L
	case 58:
		return 0xFFEA // XK_Alt_R
	case 117:
		return 0xFFEB // XK_Super_L
	case 118:
		return 0xFFEC // XK_Super_R
	case 115:
		return 0xFFE5 // XK_Caps_Lock
	case 143:
		return 0xFF7F // XK_Num_Lock
	case 154:
		return 0xFFAF // XK_KP_Divide
	case 155:
		return 0xFFAA // XK_KP_Multiply
	case 156:
		return 0xFFAD // XK_KP_Subtract
	case 157:
		return 0xFFAB // XK_KP_Add
	case 158:
		return 0xFFAE // XK_KP_Decimal
	case 160:
		return 0xFF8D // XK_KP_Enter
	case 68:
		return 0x0060 // XK_grave
	case 69:
		return 0x002D // XK_minus
	case 70:
		return 0x003D // XK_equal
	case 71:
		return 0x005B // XK_bracketleft
	case 72:
		return 0x005D // XK_bracketright
	case 73:
		return 0x005C // XK_backslash
	case 74:
		return 0x003B // XK_semicolon
	case 75:
		return 0x0027 // XK_apostrophe
	case 55:
		return 0x002C // XK_comma
	case 56:
		return 0x002E // XK_period
	case 76:
		return 0x002F // XK_slash
	default:
		return 0
	}
}

func clampInt(v, minVal, maxVal int) int {
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}
