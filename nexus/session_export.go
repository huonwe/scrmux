package nexus

import (
	"errors"
	"fmt"
	"math"
	"scrmux/sdriver"
	"time"
)

func (s *ViewSession) sendControl(event sdriver.Event) error {
	select {
	case <-s.done:
		return errors.New("session is closed")
	default:
	}
	if s.Permission&PERMISSION_INPUT == 0 {
		return errors.New("session does not have input permission")
	}
	if s.inputEventHandler == nil {
		return errors.New("input handler is not available")
	}
	if s.isMCP {
		// log.Printf("Sending MCP input event for remote Connection Config: %+v", s.ConnectionConfig)
		mcpEvent := wrapMCPInputEvent(event, s.ConnectionConfig.RemoteUUID)
		s.mcpEventBus <- mcpEvent
	}
	return s.inputEventHandler(event)
}

func validateCoordinates(coords ...uint32) error {
	for _, coord := range coords {
		if coord > 65535 {
			return fmt.Errorf("coordinate %d is outside 0-65535", coord)
		}
	}
	return nil
}

func (s *ViewSession) IDRRequest() error {
	return s.sendControl(sdriver.IDRReqEvent{})
}

// TouchOnce taps a normalized screen coordinate (0-65535).
func (s *ViewSession) TouchOnce(posX, posY uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	if err := s.sendControl(&sdriver.TouchEvent{
		Action: sdriver.INPUT_ACTION_DOWN, PosX: posX, PosY: posY, Pressure: 65535,
	}); err != nil {
		return err
	}
	time.Sleep(30 * time.Millisecond)
	return s.sendControl(&sdriver.TouchEvent{
		Action: sdriver.INPUT_ACTION_UP, PosX: posX, PosY: posY,
	})
}

// AbsClick clicks at a normalized screen coordinate (0-65535) with the given
// sdriver.BUTTON_* mask. Touch-only drivers such as scrcpy treat it as a tap.
func (s *ViewSession) AbsClick(posX, posY, buttons uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	if buttons == 0 {
		buttons = sdriver.BUTTON_PRIMARY
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	// Games and remote UIs need the pointer to hover for a few frames before they accept a press.
	if err := s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE, PosX: posX, PosY: posY,
	}); err != nil {
		return err
	}
	time.Sleep(120 * time.Millisecond)
	if err := s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_DOWN, PosX: posX, PosY: posY, Buttons: buttons,
	}); err != nil {
		return err
	}
	time.Sleep(100 * time.Millisecond)
	return s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_UP, PosX: posX, PosY: posY, Buttons: buttons,
	})
}

func (s *ViewSession) AbsDoubleClickOnce(posX, posY, buttons uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	if buttons == 0 {
		buttons = sdriver.BUTTON_PRIMARY
	}

	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	isPressed := false
	defer func() {
		// 异常退出时兜底释放按键，防止远程端鼠标卡在按下状态
		if isPressed {
			_ = s.sendControl(&sdriver.AbsMouseEvent{
				Action:  sdriver.INPUT_ACTION_UP,
				PosX:    posX,
				PosY:    posY,
				Buttons: buttons,
			})
		}
	}()

	// Games and remote UIs need the pointer to hover for a few frames before they accept a press.
	if err := s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE,
		PosX:   posX,
		PosY:   posY,
	}); err != nil {
		return err
	}
	time.Sleep(120 * time.Millisecond)

	click := func() error {
		if err := s.sendControl(&sdriver.AbsMouseEvent{
			Action:  sdriver.INPUT_ACTION_DOWN,
			PosX:    posX,
			PosY:    posY,
			Buttons: buttons,
		}); err != nil {
			return err
		}
		isPressed = true

		time.Sleep(40 * time.Millisecond)

		if err := s.sendControl(&sdriver.AbsMouseEvent{
			Action:  sdriver.INPUT_ACTION_UP,
			PosX:    posX,
			PosY:    posY,
			Buttons: buttons,
		}); err != nil {
			return err
		}
		isPressed = false
		return nil
	}

	if err := click(); err != nil {
		return err
	}
	time.Sleep(70 * time.Millisecond)
	return click()
}

// AbsMove moves the pointer to a normalized screen coordinate (0-65535) without clicking.
func (s *ViewSession) AbsMove(posX, posY uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.AbsMouseEvent{Action: sdriver.INPUT_ACTION_MOVE, PosX: posX, PosY: posY})
}

// RelativeMouseDrag holds a button while moving the pointer by a total signed delta
func (s *ViewSession) RelativeMouseDrag(deltaX, deltaY int16, hold_ms uint32, steps uint32, settle_ms uint32, release bool) error {
	if s.deviceCaps.IsAndroid() {
		return fmt.Errorf("relative mouse drag is not supported on Android")
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	if err := s.sendControl(&sdriver.MouseEvent{Action: sdriver.INPUT_ACTION_DOWN, Buttons: sdriver.BUTTON_PRIMARY}); err != nil {
		return err
	}
	time.Sleep(time.Duration(hold_ms) * time.Millisecond)
	// steps, stepDuration := dragSteps(1000)
	// Each MOVE carries the increment since the previous step, not the running total.
	var sentX, sentY int32
	for i := 1; i <= int(steps); i++ {
		time.Sleep(time.Duration(10) * time.Millisecond)
		progress := float64(i) / float64(steps)
		targetX := int32(math.Round(float64(deltaX) * progress))
		targetY := int32(math.Round(float64(deltaY) * progress))
		stepX, stepY := targetX-sentX, targetY-sentY
		sentX, sentY = targetX, targetY
		if stepX == 0 && stepY == 0 {
			continue
		}
		if err := s.sendControl(&sdriver.MouseEvent{
			Action: sdriver.INPUT_ACTION_MOVE, DX: int32(stepX), DY: int32(stepY),
		}); err != nil {
			releaseErr := s.sendControl(&sdriver.MouseEvent{Action: sdriver.INPUT_ACTION_UP, Buttons: sdriver.BUTTON_PRIMARY})
			return errors.Join(err, releaseErr)
		}
	}
	time.Sleep(time.Duration(settle_ms) * time.Millisecond)
	if !release {
		return nil
	}
	return s.sendControl(&sdriver.MouseEvent{Action: sdriver.INPUT_ACTION_UP, Buttons: sdriver.BUTTON_PRIMARY})
}

// AbsDrag presses a button at the start point, moves to the end point and releases it.
func (s *ViewSession) absDrag(posX1, posY1, posX2, posY2, hold_ms uint32, steps uint32, settle_ms uint32, release bool) error {
	if err := validateCoordinates(posX1, posY1, posX2, posY2); err != nil {
		return err
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	if err := s.sendControl(&sdriver.AbsMouseEvent{Action: sdriver.INPUT_ACTION_MOVE, PosX: posX1, PosY: posY1}); err != nil {
		return err
	}
	time.Sleep(100 * time.Millisecond)
	if err := s.sendControl(&sdriver.AbsMouseEvent{Action: sdriver.INPUT_ACTION_DOWN, PosX: posX1, PosY: posY1, Buttons: sdriver.BUTTON_PRIMARY}); err != nil {
		return err
	}
	time.Sleep(time.Duration(hold_ms) * time.Millisecond)
	currX, currY := posX1, posY1
	for i := 1; i <= int(steps); i++ {
		time.Sleep(10 * time.Millisecond)
		progress := float64(i) / float64(steps)
		currX = uint32(math.Round(float64(posX1) + (float64(posX2)-float64(posX1))*progress))
		currY = uint32(math.Round(float64(posY1) + (float64(posY2)-float64(posY1))*progress))
		if err := s.sendControl(&sdriver.AbsMouseEvent{Action: sdriver.INPUT_ACTION_MOVE, PosX: currX, PosY: currY, Buttons: sdriver.BUTTON_PRIMARY}); err != nil {
			releaseErr := s.sendControl(&sdriver.AbsMouseEvent{Action: sdriver.INPUT_ACTION_UP, PosX: currX, PosY: currY, Buttons: sdriver.BUTTON_PRIMARY})
			return errors.Join(err, releaseErr)
		}
	}
	time.Sleep(time.Duration(settle_ms) * time.Millisecond)
	if !release {
		return nil
	}
	return s.sendControl(&sdriver.AbsMouseEvent{Action: sdriver.INPUT_ACTION_UP, PosX: posX2, PosY: posY2, Buttons: sdriver.BUTTON_PRIMARY})
}

func (s *ViewSession) MouseRelease() error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.MouseEvent{Action: sdriver.INPUT_ACTION_UP, Buttons: sdriver.BUTTON_PRIMARY})
}

func (s *ViewSession) AndroidScroll(posX, posY uint32, wheelDeltaX, wheelDeltaY int16) error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.ScrollEvent{
		PosX: posX, PosY: posY, HScroll: wheelDeltaX, VScroll: wheelDeltaY,
	})
}

// RelativeMouseWheel scrolls the wheel. Positive deltaY scrolls down, positive deltaX scrolls right.
// The wheel has no dedicated action: any action other than DOWN/UP (here MOVE with zero motion) only scrolls.
func (s *ViewSession) RelativeMouseWheel(wheelDeltaX, wheelDeltaY int16) error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.MouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE, WheelDeltaX: wheelDeltaX, WheelDeltaY: wheelDeltaY,
	})
}

func (s *ViewSession) RelativeMouseClick(buttons uint32) error {
	if buttons == 0 {
		buttons = sdriver.BUTTON_PRIMARY
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	if err := s.sendControl(&sdriver.MouseEvent{
		Action: sdriver.INPUT_ACTION_DOWN, Buttons: buttons,
	}); err != nil {
		return err
	}
	time.Sleep(50 * time.Millisecond)
	return s.sendControl(&sdriver.MouseEvent{
		Action: sdriver.INPUT_ACTION_UP, Buttons: buttons,
	})
}

// RelativeMouseMove moves the pointer by a signed delta in pixels.
func (s *ViewSession) RelativeMouseMove(deltaX, deltaY int16) error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.MouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE, DX: int32(deltaX), DY: int32(deltaY),
	})
}

// SlideOnce swipes between normalized screen coordinates (0-65535).
func (s *ViewSession) Slide(posX1, posY1, posX2, posY2 uint32, durationMs uint32) error {
	if err := validateCoordinates(posX1, posY1, posX2, posY2); err != nil {
		return err
	}
	if durationMs == 0 {
		durationMs = 300
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	if err := s.sendControl(&sdriver.TouchEvent{
		Action: sdriver.INPUT_ACTION_DOWN, PosX: posX1, PosY: posY1, Pressure: 65535,
	}); err != nil {
		return err
	}

	duration := time.Duration(durationMs) * time.Millisecond
	steps := int(duration / (16 * time.Millisecond))
	if steps < 2 {
		steps = 2
	}
	stepDuration := duration / time.Duration(steps)
	startX, startY := float64(posX1), float64(posY1)
	deltaX, deltaY := float64(posX2)-startX, float64(posY2)-startY
	currX, currY := posX1, posY1
	for i := 1; i <= steps; i++ {
		time.Sleep(stepDuration)
		progress := float64(i) / float64(steps)
		currX = uint32(math.Round(startX + deltaX*progress))
		currY = uint32(math.Round(startY + deltaY*progress))
		if err := s.sendControl(&sdriver.TouchEvent{
			Action: sdriver.INPUT_ACTION_MOVE, PosX: currX, PosY: currY, Pressure: 65535,
		}); err != nil {
			releaseErr := s.sendControl(&sdriver.TouchEvent{
				Action: sdriver.INPUT_ACTION_UP, PosX: currX, PosY: currY,
			})
			return errors.Join(err, releaseErr)
		}
	}
	time.Sleep(50 * time.Millisecond)
	return s.sendControl(&sdriver.TouchEvent{
		Action: sdriver.INPUT_ACTION_UP, PosX: posX2, PosY: posY2,
	})
}

func (s *ViewSession) FingerPressThenRelease(posX, posY, durationMs uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	if durationMs == 0 {
		durationMs = 300
	}
	return s.Slide(posX, posY, posX, posY, durationMs)
}

func (s *ViewSession) FingerOn(posX, posY uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	// if durationMs == 0 {
	// 	durationMs = 300
	// }
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if err := s.sendControl(&sdriver.TouchEvent{
		Action:   sdriver.INPUT_ACTION_DOWN,
		PosX:     posX,
		PosY:     posY,
		Pressure: 65535,
	}); err != nil {
		return err
	}
	time.Sleep(1000 * time.Millisecond)
	return nil
}

func (s *ViewSession) FingerMove(posX1, posY1, posX2, posY2, durationMs uint32) error {
	if err := validateCoordinates(posX1, posY1, posX2, posY2); err != nil {
		return err
	}
	if durationMs == 0 {
		durationMs = 300
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	// 按约 15ms 一帧（~66Hz）进行线性插值，避免坐标瞬移导致游戏或滚动列表无法识别拖拽
	const frameIntervalMs = 15
	steps := int(durationMs / frameIntervalMs)
	if steps < 1 {
		steps = 1
	}
	stepSleep := time.Duration(durationMs) * time.Millisecond / time.Duration(steps)

	deltaX := float64(posX2) - float64(posX1)
	deltaY := float64(posY2) - float64(posY1)

	for i := 1; i <= steps; i++ {
		progress := float64(i) / float64(steps)
		curX := uint32(math.Round(float64(posX1) + deltaX*progress))
		curY := uint32(math.Round(float64(posY1) + deltaY*progress))

		if err := s.sendControl(&sdriver.TouchEvent{
			Action:   sdriver.INPUT_ACTION_MOVE,
			PosX:     curX,
			PosY:     curY,
			Pressure: 65535,
		}); err != nil {
			return err
		}
		time.Sleep(stepSleep)
	}
	return nil
}

func (s *ViewSession) FingerOff(posX, posY uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	return s.sendControl(&sdriver.TouchEvent{
		Action:   sdriver.INPUT_ACTION_UP,
		PosX:     posX,
		PosY:     posY,
		Pressure: 0,
	})
}

func (s *ViewSession) fingerDrag(posX1, posY1, posX2, posY2, hold_ms uint32, steps uint32, settle_ms uint32, release bool) error {
	if err := validateCoordinates(posX1, posY1, posX2, posY2); err != nil {
		return err
	}

	isPressed := false
	needCleanup := true
	releaseX, releaseY := posX1, posY1

	defer func() {
		// 仅在中间步骤报错提前返回时补发抬起，正常结束（含 release=false）不再触发
		if needCleanup && isPressed {
			_ = s.FingerOff(releaseX, releaseY)
		}
	}()

	if err := s.FingerOn(posX1, posY1); err != nil {
		return err
	}
	isPressed = true
	time.Sleep(time.Duration(hold_ms) * time.Millisecond)

	if err := s.FingerMove(posX1, posY1, posX2, posY2, uint32(steps)*10); err != nil {
		return err
	}
	releaseX, releaseY = posX2, posY2
	time.Sleep(time.Duration(settle_ms) * time.Millisecond)

	if release {
		if err := s.FingerOff(posX2, posY2); err != nil {
			return err
		}
		isPressed = false
	}

	needCleanup = false
	return nil
}

func (s *ViewSession) Drag(posX1, posY1, posX2, posY2, hold_ms uint32, steps uint32, settle_ms uint32, release bool) error {
	if s.deviceCaps.IsAndroid() {
		return s.fingerDrag(posX1, posY1, posX2, posY2, hold_ms, steps, settle_ms, release)
	}
	return s.absDrag(posX1, posY1, posX2, posY2, hold_ms, steps, settle_ms, release)
}

func (s *ViewSession) DragRelease(posX, posY uint32) error {
	if s.deviceCaps.IsAndroid() {
		return s.FingerOff(posX, posY)
	}
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.AbsMouseEvent{
		Action:  sdriver.INPUT_ACTION_UP,
		PosX:    posX,
		PosY:    posY,
		Buttons: sdriver.BUTTON_PRIMARY,
	})
}

const (
	ametaShift uint32 = 0x01 | 0x40       // AMETA_SHIFT_ON | AMETA_SHIFT_LEFT_ON
	ametaAlt   uint32 = 0x02 | 0x10       // AMETA_ALT_ON | AMETA_ALT_LEFT_ON
	ametaCtrl  uint32 = 0x1000 | 0x2000   // AMETA_CTRL_ON | AMETA_CTRL_LEFT_ON
	ametaMeta  uint32 = 0x10000 | 0x20000 // AMETA_META_ON | AMETA_META_LEFT_ON
)

var modifierToMeta = map[string]uint32{
	"Shift":   ametaShift,
	"Ctrl":    ametaCtrl,
	"Control": ametaCtrl, // 兼容 W3C KeyboardEvent.key 标准名称
	"Alt":     ametaAlt,
	"Meta":    ametaMeta,
}

func parseModifiers(modifiers []string) uint32 {
	var result uint32
	for _, mod := range modifiers {
		if m, ok := modifierToMeta[mod]; ok {
			result |= m
		}
	}
	return result
}

func (s *ViewSession) Key(W3CKeyboardEventKey string, modifiers []string, release bool) error {
	androidKeyCode, ok := codeToKeyCode[W3CKeyboardEventKey]
	if !ok || androidKeyCode == 0 {
		return fmt.Errorf("unsupported key: %s", W3CKeyboardEventKey)
	}
	return s.KeyAndroidKeyCode(androidKeyCode, modifiers, release)
}

func (s *ViewSession) KeyAndroidKeyCode(AndroidKeyCode uint32, modifiers []string, release bool) error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if err := s.sendControl(&sdriver.KeyEvent{
		Action:    sdriver.INPUT_ACTION_DOWN,
		KeyCode:   AndroidKeyCode,
		Modifiers: parseModifiers(modifiers),
	}); err != nil {
		return err
	}
	if release {
		time.Sleep(30 * time.Millisecond)
		return s.sendControl(&sdriver.KeyEvent{
			Action:    sdriver.INPUT_ACTION_UP,
			KeyCode:   AndroidKeyCode,
			Modifiers: 0, // 单次组合键释放时清零修饰位，防止 Sunshine 修饰键残留
		})
	}
	return nil
}

func (s *ViewSession) KeyRelease(W3CKeyboardEventKey string, modifiers []string) error {
	androidKeyCode, ok := codeToKeyCode[W3CKeyboardEventKey]
	if !ok || androidKeyCode == 0 {
		return fmt.Errorf("unsupported key: %s", W3CKeyboardEventKey)
	}
	return s.KeyAndroidKeyCodeRelease(androidKeyCode, modifiers)
}

func (s *ViewSession) KeyAndroidKeyCodeRelease(AndroidKeyCode uint32, modifiers []string) error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	return s.sendControl(&sdriver.KeyEvent{
		Action:    sdriver.INPUT_ACTION_UP,
		KeyCode:   AndroidKeyCode,
		Modifiers: parseModifiers(modifiers),
	})
}

func (s *ViewSession) Text(text string) error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.TextEvent{Text: text})
}

func (s *ViewSession) SetClipboard(text string, paste bool) error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	content := []byte(text)
	return s.sendControl(&sdriver.SetClipboardEvent{Sequence: 0, Paste: paste, Content: content})
}
