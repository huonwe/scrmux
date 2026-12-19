package gamestream

import (
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"math"
	"scrmux/sdriver"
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
	magicPen               uint32 = 0x55000003 // 新增：SS_PEN_MAGIC
	magicControllerArrival uint32 = 0x55000004

	ctrlChannelGamepadBase uint8 = 0x10

	liRotUnknown  uint16 = 0xFFFF
	liTiltUnknown uint8  = 0xFF
)

func (d *Driver) SendEvent(event sdriver.Event) error {
	if d.ctrl == nil {
		return errors.New("GameStream control connection is not available")
	}
	// log.Println("[gamestream] sending event:", event, "type:", fmt.Sprintf("%T", event))

	switch e := event.(type) {
	case sdriver.TextEvent:
		return d.sendTextEvent(e.Text)
	case sdriver.KeyEvent:
		return d.sendKeyEvent(e)
	case sdriver.MouseEvent:
		return d.sendMouseEvent(e)
	case sdriver.AbsMouseEvent:
		return d.sendAbsMouse(e)
	case sdriver.ScrollEvent:
		return d.sendScrollEvent(e)
	case sdriver.TouchEvent:
		return d.sendTouchEvent(e)
	case sdriver.PenEvent:
		return d.sendPenEvent(e)
	case sdriver.GamepadEvent:
		return d.sendGamepadEvent(e)
	case sdriver.IDRReqEvent:
		d.RequestIDR(true)
		return nil
	case sdriver.RequestRemoteRTTEvent:
		d.QueryRemoteRTT()
		return nil
	default:
		return nil
	}
}

func (d *Driver) QueryRemoteRTT() {
	if d.ctrl == nil || d.ctrl.enet == nil {
		return
	}
	duration := d.ctrl.enet.RTT()
	if duration < 0 {
		duration = 0
	}
	// log.Printf("[gamestream] Remote RTT: %v", duration)
	ms := uint32(duration.Round(time.Millisecond).Milliseconds())
	if duration > 0 && ms == 0 {
		ms = 1
	}

	select {
	case d.msgChan <- sdriver.RespRemoteRTTEvent{RTT: ms}:
	default:
	}
}

const (
	gsBtnLeft   uint8 = 0x01
	gsBtnMiddle uint8 = 0x02
	gsBtnRight  uint8 = 0x03
	gsBtnX1     uint8 = 0x04
	gsBtnX2     uint8 = 0x05
)

func extractMouseButtons(mask uint32) []uint8 {
	var btns []uint8
	if mask&0x01 != 0 {
		btns = append(btns, gsBtnLeft)
	}
	if mask&0x02 != 0 {
		btns = append(btns, gsBtnRight)
	}
	if mask&0x04 != 0 {
		btns = append(btns, gsBtnMiddle)
	}
	if mask&0x08 != 0 {
		btns = append(btns, gsBtnX1)
	}
	if mask&0x10 != 0 {
		btns = append(btns, gsBtnX2)
	}
	return btns
}

func (d *Driver) sendMouseEvent(e sdriver.MouseEvent) error {
	dx := int16(e.DX)
	dy := int16(e.DY)
	if dx != 0 || dy != 0 {
		pkt := make([]byte, 12)
		binary.BigEndian.PutUint32(pkt[0:4], 8)
		binary.LittleEndian.PutUint32(pkt[4:8], magicMouseRel)
		binary.BigEndian.PutUint16(pkt[8:10], uint16(dx))
		binary.BigEndian.PutUint16(pkt[10:12], uint16(dy))
		if err := d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelMouse, true); err != nil {
			return err
		}
	}

	if e.Action == 0 || e.Action == 1 {
		magic := uint32(magicMouseBtnDown) // 0x08
		if e.Action == 1 {
			magic = uint32(magicMouseBtnUp) // 0x09
		}
		d.sendMouseButtons(magic, e.Buttons)
	}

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

func (d *Driver) sendMouseButtons(magic uint32, mask uint32) error {
	for _, btn := range extractMouseButtons(mask) {
		bp := make([]byte, 9) // size(4) + magic(4) + button(1)
		binary.BigEndian.PutUint32(bp[0:4], 5)
		binary.LittleEndian.PutUint32(bp[4:8], magic)
		bp[8] = btn
		if err := d.ctrl.send(ctrlTypeInputData, bp, ctrlChannelMouse, true); err != nil {
			return err
		}
	}
	return nil
}

func (d *Driver) sendAbsMouse(e sdriver.AbsMouseEvent) error {
	// 1. 断触或切后台取消时，不移动光标（避免 (0,0) 跳变），直接释放所有已按下的键
	if e.Action == sdriver.INPUT_ACTION_CANCEL {
		if d.absButtons != 0 {
			released := d.absButtons
			d.absButtons = 0
			return d.sendMouseButtons(magicMouseBtnUp, released)
		}
		return nil
	}

	// 2. 发送绝对坐标移动包（NV_ABS_MOUSE_MOVE_PACKET: 18 bytes）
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
	binary.BigEndian.PutUint16(pkt[14:16], uint16(width))
	binary.BigEndian.PutUint16(pkt[16:18], uint16(height))
	if err := d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelMouse, true); err != nil {
		return err
	}

	// 3. 处理按键按下与释放（兼容 UP 时传释放位或传 0 两种协议约定）
	switch e.Action {
	case sdriver.INPUT_ACTION_DOWN:
		if e.Buttons != 0 {
			d.absButtons |= e.Buttons
			return d.sendMouseButtons(magicMouseBtnDown, e.Buttons)
		}
	case sdriver.INPUT_ACTION_UP:
		releaseMask := e.Buttons
		if releaseMask == 0 {
			releaseMask = d.absButtons
		}
		d.absButtons &^= releaseMask
		if releaseMask != 0 {
			return d.sendMouseButtons(magicMouseBtnUp, releaseMask)
		}
	}

	return nil
}

func (d *Driver) sendScrollEvent(e sdriver.ScrollEvent) error {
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

func (d *Driver) sendTouchEvent(e sdriver.TouchEvent) error {
	// log.Println("[gamestream] sending touch event:", e)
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

func (d *Driver) sendPenEvent(e sdriver.PenEvent) error {
	evType := toSunshineTouchEvent(e.Action)
	// log.Println("[gamestream] sending pen event:", e)

	nx := float32(e.PosX) / 65535.0
	ny := float32(e.PosY) / 65535.0

	var pressure float32
	if evType == 0x01 || evType == 0x03 { // DOWN 或 MOVE 传压感
		pressure = float32(e.Pressure) / 65535.0
	}

	toolType := e.ToolType
	if toolType > 0x02 {
		toolType = 0x01 // 默认 LI_TOOL_TYPE_PEN
	}

	rotation := e.Rotation
	if rotation > 360 && rotation != liRotUnknown {
		rotation = liRotUnknown
	}

	tilt := e.Tilt
	if tilt > 90 && tilt != liTiltUnknown {
		tilt = liTiltUnknown
	}

	// SS_PEN_PACKET (36 bytes):
	// [0:4]   size (BE uint32 = 32)
	// [4:8]   magic (LE uint32 = 0x55000003)
	// [8]     eventType (uint8)
	// [9]     toolType (uint8: 0=Unknown, 1=Pen, 2=Eraser)
	// [10]    penButtons (uint8: 1=Primary, 2=Secondary, 4=Tertiary)
	// [11]    zero (uint8 = 0)
	// [12:16] x (LE float32, 0.0~1.0)
	// [16:20] y (LE float32, 0.0~1.0)
	// [20:24] pressureOrDistance (LE float32)
	// [24:26] rotation (LE uint16, 0..360 or 0xFFFF)
	// [26]    tilt (uint8, 0..90 or 0xFF)
	// [27]    zero2 (uint8 = 0)
	// [28:32] contactAreaMajor (LE float32 = 0)
	// [32:36] contactAreaMinor (LE float32 = 0)
	pkt := make([]byte, 36)
	binary.BigEndian.PutUint32(pkt[0:4], 32)
	binary.LittleEndian.PutUint32(pkt[4:8], magicPen)
	pkt[8] = evType
	pkt[9] = toolType
	pkt[10] = e.Buttons
	// pkt[11] = 0
	binary.LittleEndian.PutUint32(pkt[12:16], math.Float32bits(nx))
	binary.LittleEndian.PutUint32(pkt[16:20], math.Float32bits(ny))
	binary.LittleEndian.PutUint32(pkt[20:24], math.Float32bits(pressure))
	binary.LittleEndian.PutUint16(pkt[24:26], rotation)
	pkt[26] = tilt
	// pkt[27] = 0
	// pkt[28:36] contactAreaMajor / Minor 保持 0

	return d.ctrl.send(ctrlTypeInputData, pkt, ctrlChannelPen, true)
}

func (d *Driver) sendGamepadEvent(e sdriver.GamepadEvent) error {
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

// func mapMouseButton(buttons uint32) byte {
// 	switch {
// 	case buttons&sdriver.BUTTON_PRIMARY != 0:
// 		return 1
// 	case buttons&sdriver.BUTTON_TERTIARY != 0:
// 		return 2
// 	case buttons&sdriver.BUTTON_SECONDARY != 0:
// 		return 3
// 	case buttons&sdriver.BUTTON_X1 != 0:
// 		return 4
// 	case buttons&sdriver.BUTTON_X2 != 0:
// 		return 5
// 	default:
// 		return 0
// 	}
// }

// 0 -> 0 (DOWN), 1 -> 1 (UP), 2 -> 2 (MOVE), 3 -> 3 (CANCEL)
// SunshineDriver：在发送给 Sunshine / limelight 前做一次枚举映射
func toSunshineTouchEvent(action uint8) uint8 {
	switch action {
	case 0: // DOWN -> LI_TOUCH_EVENT_DOWN
		return 0x01
	case 1: // UP -> LI_TOUCH_EVENT_UP
		return 0x02
	case 2: // MOVE -> LI_TOUCH_EVENT_MOVE
		return 0x03
	case 3: // CANCEL -> LI_TOUCH_EVENT_CANCEL
		return 0x04
	case 4: // HOVER -> LI_TOUCH_EVENT_HOVER
		return 0x00
	case 5: // BUTTON_ONLY -> LI_TOUCH_EVENT_BUTTON_ONLY
		return 0x05
	case 6: // HOVER_LEAVE -> LI_TOUCH_EVENT_HOVER_LEAVE
		return 0x06
	default:
		return 0x00
	}
}
