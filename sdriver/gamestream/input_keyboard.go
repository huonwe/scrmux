package gamestream

import (
	"encoding/binary"
	"errors"
	"fmt"
	"scrmux/sdriver"
	"strings"
	"time"
)

const (
	ametaShiftMask uint32 = 0x01 | 0x40 | 0x80       // AMETA_SHIFT_ON | LEFT | RIGHT
	ametaAltMask   uint32 = 0x02 | 0x10 | 0x20       // AMETA_ALT_ON | LEFT | RIGHT
	ametaCtrlMask  uint32 = 0x1000 | 0x2000 | 0x4000 // AMETA_CTRL_ON | LEFT | RIGHT
	ametaMetaMask  uint32 = 0x10000 | 0x20000 | 0x40000

	sunshineModShift uint8 = 0x01
	sunshineModCtrl  uint8 = 0x02
	sunshineModAlt   uint8 = 0x04
	sunshineModMeta  uint8 = 0x08

	defaultKeyHoldDelay = 8 * time.Millisecond
	defaultKeyInterval  = 12 * time.Millisecond
)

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

func (d *Driver) sendKeyEvent(e *sdriver.KeyEvent) error {
	// log.Println("sendKeyEvent:", e)
	vk := androidKeyToVK(e.KeyCode)
	if vk == 0 {
		return fmt.Errorf("unsupported android key code: %d", e.KeyCode)
	}

	down := e.Action == 0
	if down && e.Repeat > 0 {
		return nil
	}

	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	d.modifiers = androidModifiersToSunshine(e.Modifiers)
	return d.sendVK(vk, down)
}

func (d *Driver) sendTextEvent(text string) (err error) {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")

	actions := make([]keyAction, 0, len(text))
	for _, r := range text {
		vk, shift, ok := runeToVK(r)
		if !ok {
			return fmt.Errorf("unsupported character %q (only printable ASCII, newline and tab are supported)", r)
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

	d.inputMu.Lock()
	defer d.inputMu.Unlock()

	if err := d.releaseAllModifiers(); err != nil {
		return err
	}
	defer func() {
		if relErr := d.releaseAllModifiers(); relErr != nil {
			err = errors.Join(err, relErr)
		}
	}()

	for i, act := range actions {
		if err := d.sendKeyStroke(act.vk, act.shift, holdDelay); err != nil {
			return err
		}
		if i < len(actions)-1 {
			time.Sleep(interDelay)
		}
	}
	return nil
}

func (d *Driver) sendKeyStroke(vk uint16, shift bool, holdDelay time.Duration) error {
	if shift {
		if err := d.sendVK(0xA0, true); err != nil {
			return err
		}
	}

	err := d.sendVK(vk, true)
	if err == nil {
		time.Sleep(holdDelay)
		err = d.sendVK(vk, false)
	}

	if shift {
		if upErr := d.sendVK(0xA0, false); upErr != nil {
			err = errors.Join(err, upErr)
		}
	}
	return err
}

func (d *Driver) releaseAllModifiers() error {
	var errs []error
	for _, vk := range modifierVKs {
		if err := d.sendVK(vk, false); err != nil {
			errs = append(errs, err)
		}
	}
	d.modifiers = 0
	return errors.Join(errs...)
}

func (d *Driver) sendVK(vk uint16, down bool) error {
	if vk > 0x7FFF {
		return fmt.Errorf("invalid virtual key code 0x%X: exceeds 15-bit range", vk)
	}

	d.updateModifierState(vk, down)

	magic := magicKeyDown
	if !down {
		magic = magicKeyUp
	}

	// NV_KEYBOARD_PACKET: size(4 BE) + magic(4 LE) + flags(1) + keyCode(2 LE) + modifiers(1) + zero2(2)
	pkt := make([]byte, 14)
	binary.BigEndian.PutUint32(pkt[0:4], 10)
	binary.LittleEndian.PutUint32(pkt[4:8], magic)
	pkt[8] = 0
	binary.LittleEndian.PutUint16(pkt[9:11], 0x8000|vk)
	pkt[11] = d.modifiers
	return d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelKey, true)
}

func (d *Driver) updateModifierState(vk uint16, down bool) {
	var mask uint8
	switch vk {
	case 0x10, 0xA0, 0xA1:
		mask = sunshineModShift
	case 0x11, 0xA2, 0xA3:
		mask = sunshineModCtrl
	case 0x12, 0xA4, 0xA5:
		mask = sunshineModAlt
	case 0x5B, 0x5C:
		mask = sunshineModMeta
	default:
		return
	}
	if down {
		d.modifiers |= mask
	} else {
		d.modifiers &^= mask
	}
}

func androidModifiersToSunshine(meta uint32) uint8 {
	var mods uint8
	if meta&ametaShiftMask != 0 {
		mods |= sunshineModShift
	}
	if meta&ametaCtrlMask != 0 {
		mods |= sunshineModCtrl
	}
	if meta&ametaAltMask != 0 {
		mods |= sunshineModAlt
	}
	if meta&ametaMetaMask != 0 {
		mods |= sunshineModMeta
	}
	return mods
}

func isModifierVK(vk uint16) bool {
	switch vk {
	case 0x10, 0xA0, 0xA1, 0x11, 0xA2, 0xA3, 0x12, 0xA4, 0xA5, 0x5B, 0x5C:
		return true
	default:
		return false
	}
}

func androidKeyToVK(code uint32) uint16 {
	switch {
	case code >= 29 && code <= 54: // A-Z
		return uint16('A' + (code - 29))
	case code >= 7 && code <= 16: // 0-9
		return uint16('0' + (code - 7))
	case code >= 131 && code <= 142: // F1-F12
		return uint16(0x70 + (code - 131))
	case code >= 144 && code <= 153: // Numpad 0-9
		return uint16(0x60 + (code - 144))
	}

	switch code {
	case 66, 160, 23: // Enter, Numpad Enter, DPAD_CENTER
		return 0x0D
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
		return 0x90 // NumLock
	case 154:
		return 0x6F // Numpad /
	case 155:
		return 0x6A // Numpad *
	case 156:
		return 0x6D // Numpad -
	case 157:
		return 0x6B // Numpad +
	case 158:
		return 0x6E // Numpad .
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
	case 59:
		return 0xA0 // LShift
	case 60:
		return 0xA1 // RShift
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

	for _, k := range []struct {
		vk    uint16
		plain rune
		shift rune
	}{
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
