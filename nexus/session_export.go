package nexus

import (
	"errors"
	"fmt"
	"math"
	"scrmux/sdriver"
	"time"
)

const (
	// 固定 100Hz (10ms) 回报率，兼顾触控 UI 流畅度与桌面视角平滑度，避免事件总线积压
	defaultPollingInterval   = 10 * time.Millisecond
	maxInputDurationMs       = 10000
	dragHoldTimeout          = 15 * time.Second
	mouseHoverSettleDuration = 70 * time.Millisecond // 覆盖 60fps 约 4 帧、30fps 约 2 帧
	mouseClickHoldDuration   = 50 * time.Millisecond // 防止 DOWN/UP 落在同一渲染帧内被吞
	mouseMoveDurationMs      = 200                   // 默认鼠标移动插值时长，单位毫秒
)

type activePointerState struct {
	active    bool
	isAndroid bool
	hasPos    bool
	lastX     uint32
	lastY     uint32
	gen       uint64
	timer     *time.Timer
}

func (s *ViewSession) sendControl(event sdriver.Event) error {
	if s.ShouldClose {
		return errors.New("session should already closed")
	}
	if s.Permission&PERMISSION_INPUT == 0 {
		return errors.New("session does not have input permission")
	}
	if s.inputEventHandler == nil {
		return errors.New("input handler is not available")
	}
	if s.isMCP {
		mcpEvent, ok := wrapMCPInputEvent(event, s.ConnectionConfig.RemoteUUID)
		if ok {
			s.mcpEventBus <- mcpEvent
		}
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

func clampDurationMs(ms, fallback uint32) uint32 {
	if ms == 0 {
		return fallback
	}
	if ms > maxInputDurationMs {
		return maxInputDurationMs
	}
	return ms
}

// interpolateSteps 按固定回报率驱动插值，自动补偿 sendControl 的网络/总线耗时
func interpolateSteps(durationMs uint32, minSteps int, emit func(progress float64) error) error {
	duration := time.Duration(durationMs) * time.Millisecond
	steps := int(duration / defaultPollingInterval)
	if steps < minSteps {
		steps = minSteps
	}

	start := time.Now()
	for i := 1; i <= steps; i++ {
		targetTime := start.Add(time.Duration(i) * duration / time.Duration(steps))
		if wait := time.Until(targetTime); wait > 0 {
			time.Sleep(wait)
		}

		var progress float64
		if i == steps || duration == 0 {
			progress = 1.0
		} else {
			progress = float64(time.Since(start)) / float64(duration)
			if progress > 1.0 {
				progress = 1.0
			}
		}

		if err := emit(progress); err != nil {
			return err
		}
	}
	return nil
}

// armPointerWatchdogLocked 在未释放时启动兜底定时器（调用前需持有 inputActionMutex）
func (s *ViewSession) armPointerWatchdogLocked(isAndroid bool, x, y uint32) {
	if s.PointerState.timer != nil {
		s.PointerState.timer.Stop()
	}
	s.PointerState.active = true
	s.PointerState.isAndroid = isAndroid
	s.PointerState.lastX = x
	s.PointerState.lastY = y
	s.PointerState.gen++
	currentGen := s.PointerState.gen

	s.PointerState.timer = time.AfterFunc(dragHoldTimeout, func() {
		s.inputActionMutex.Lock()
		defer s.inputActionMutex.Unlock()
		if !s.PointerState.active || s.PointerState.gen != currentGen {
			return
		}
		_ = s.releasePointerLocked()
	})
}

// releasePointerLocked 内部无锁释放逻辑（调用前需持有 inputActionMutex）
func (s *ViewSession) releasePointerLocked() error {
	if s.PointerState.timer != nil {
		s.PointerState.timer.Stop()
		s.PointerState.timer = nil
	}
	if !s.PointerState.active {
		return nil
	}
	wasAndroid := s.PointerState.isAndroid
	x, y := s.PointerState.lastX, s.PointerState.lastY
	s.PointerState.active = false

	if wasAndroid {
		return s.sendControl(&sdriver.TouchEvent{
			Action: sdriver.INPUT_ACTION_UP, PosX: x, PosY: y, Pressure: 0,
		})
	}
	return s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_UP, PosX: x, PosY: y, Buttons: sdriver.BUTTON_PRIMARY,
	})
}

func (s *ViewSession) pointerDownLocked(isAndroid bool, x, y uint32) error {
	if isAndroid {
		return s.sendControl(&sdriver.TouchEvent{
			Action: sdriver.INPUT_ACTION_DOWN, PosX: x, PosY: y, Pressure: 65535,
		})
	}
	if err := s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE, PosX: x, PosY: y,
	}); err != nil {
		return err
	}
	time.Sleep(100 * time.Millisecond)
	return s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_DOWN, PosX: x, PosY: y, Buttons: sdriver.BUTTON_PRIMARY,
	})
}

func (s *ViewSession) pointerMoveLocked(isAndroid bool, x, y uint32) error {
	if isAndroid {
		return s.sendControl(&sdriver.TouchEvent{
			Action: sdriver.INPUT_ACTION_MOVE, PosX: x, PosY: y, Pressure: 65535,
		})
	}
	return s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE, PosX: x, PosY: y, Buttons: sdriver.BUTTON_PRIMARY,
	})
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

	if s.PointerState.active {
		_ = s.releasePointerLocked()
	}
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

	if s.PointerState.active {
		_ = s.releasePointerLocked()
	}
	if err := s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE, PosX: posX, PosY: posY,
	}); err != nil {
		return err
	}
	time.Sleep(mouseHoverSettleDuration)
	if err := s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_DOWN, PosX: posX, PosY: posY, Buttons: buttons,
	}); err != nil {
		return err
	}
	time.Sleep(mouseClickHoldDuration)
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

	if s.PointerState.active {
		_ = s.releasePointerLocked()
	}

	isPressed := false
	defer func() {
		if isPressed {
			_ = s.sendControl(&sdriver.AbsMouseEvent{
				Action:  sdriver.INPUT_ACTION_UP,
				PosX:    posX,
				PosY:    posY,
				Buttons: buttons,
			})
		}
	}()

	if err := s.sendControl(&sdriver.AbsMouseEvent{
		Action: sdriver.INPUT_ACTION_MOVE,
		PosX:   posX,
		PosY:   posY,
	}); err != nil {
		return err
	}
	time.Sleep(mouseHoverSettleDuration)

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

		time.Sleep(mouseClickHoldDuration)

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
	time.Sleep(mouseHoverSettleDuration)
	return click()
}

// AbsMove smoothly moves the pointer to a normalized screen coordinate (0-65535)
// at a fixed polling rate without clicking.
func (s *ViewSession) AbsMove(posX, posY uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}

	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if s.PointerState.active {
		_ = s.releasePointerLocked()
	}

	// 首次移动尚无历史坐标时，直接定位并记录当前位置
	if !s.PointerState.hasPos {
		s.PointerState.lastX = posX
		s.PointerState.lastY = posY
		s.PointerState.hasPos = true
		return s.sendControl(&sdriver.AbsMouseEvent{
			Action: sdriver.INPUT_ACTION_MOVE,
			PosX:   posX,
			PosY:   posY,
		})
	}

	startX, startY := s.PointerState.lastX, s.PointerState.lastY
	if startX == posX && startY == posY {
		return nil
	}

	prevX, prevY := startX, startY
	fStartX, fStartY := float64(startX), float64(startY)
	deltaX, deltaY := float64(posX)-fStartX, float64(posY)-fStartY

	err := interpolateSteps(mouseMoveDurationMs, 1, func(progress float64) error {
		curX := uint32(math.Round(fStartX + deltaX*progress))
		curY := uint32(math.Round(fStartY + deltaY*progress))
		if curX == prevX && curY == prevY {
			return nil
		}
		prevX, prevY = curX, curY
		return s.sendControl(&sdriver.AbsMouseEvent{
			Action: sdriver.INPUT_ACTION_MOVE,
			PosX:   curX,
			PosY:   curY,
		})
	})

	s.PointerState.lastX = prevX
	s.PointerState.lastY = prevY
	return err
}

// RelativeMouseDrag holds a button while moving the pointer by a total signed delta at a fixed polling rate.
func (s *ViewSession) RelativeMouseDrag(deltaX, deltaY int32, holdMs, durationMs, settleMs uint32, release bool) error {
	if s.deviceCaps.IsAndroid() {
		return fmt.Errorf("relative mouse drag is not supported on Android")
	}
	holdMs = clampDurationMs(holdMs, 0)
	durationMs = clampDurationMs(durationMs, 300)
	settleMs = clampDurationMs(settleMs, 0)

	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if err := s.sendControl(&sdriver.MouseEvent{
		Action: sdriver.INPUT_ACTION_DOWN, Buttons: sdriver.BUTTON_PRIMARY,
	}); err != nil {
		return err
	}
	if holdMs > 0 {
		time.Sleep(time.Duration(holdMs) * time.Millisecond)
	}

	var sentX, sentY int32
	err := interpolateSteps(durationMs, 1, func(progress float64) error {
		targetX := int32(math.Round(float64(deltaX) * progress))
		targetY := int32(math.Round(float64(deltaY) * progress))
		stepX, stepY := targetX-sentX, targetY-sentY
		sentX, sentY = targetX, targetY
		if stepX == 0 && stepY == 0 {
			return nil
		}
		return s.sendControl(&sdriver.MouseEvent{
			Action: sdriver.INPUT_ACTION_MOVE, DX: stepX, DY: stepY,
		})
	})
	if err != nil {
		releaseErr := s.sendControl(&sdriver.MouseEvent{
			Action: sdriver.INPUT_ACTION_UP, Buttons: sdriver.BUTTON_PRIMARY,
		})
		return errors.Join(err, releaseErr)
	}

	if settleMs > 0 {
		time.Sleep(time.Duration(settleMs) * time.Millisecond)
	}
	if !release {
		return nil
	}
	return s.sendControl(&sdriver.MouseEvent{
		Action: sdriver.INPUT_ACTION_UP, Buttons: sdriver.BUTTON_PRIMARY,
	})
}

func (s *ViewSession) MouseRelease() error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.MouseEvent{Action: sdriver.INPUT_ACTION_UP, Buttons: sdriver.BUTTON_PRIMARY})
}

func (s *ViewSession) AndroidScroll(posX, posY uint32, wheelDeltaX, wheelDeltaY int16) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()
	return s.sendControl(&sdriver.ScrollEvent{
		PosX: posX, PosY: posY, HScroll: wheelDeltaX, VScroll: wheelDeltaY,
	})
}

// RelativeMouseWheel scrolls the wheel. Positive deltaY scrolls down, positive deltaX scrolls right.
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

// Slide swipes between normalized screen coordinates (0-65535) at a fixed polling rate.
func (s *ViewSession) Slide(posX1, posY1, posX2, posY2 uint32, durationMs uint32) error {
	if err := validateCoordinates(posX1, posY1, posX2, posY2); err != nil {
		return err
	}
	durationMs = clampDurationMs(durationMs, 300)

	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if s.PointerState.active {
		_ = s.releasePointerLocked()
	}

	if err := s.sendControl(&sdriver.TouchEvent{
		Action: sdriver.INPUT_ACTION_DOWN, PosX: posX1, PosY: posY1, Pressure: 65535,
	}); err != nil {
		return err
	}

	prevX, prevY := posX1, posY1
	startX, startY := float64(posX1), float64(posY1)
	deltaX, deltaY := float64(posX2)-startX, float64(posY2)-startY

	err := interpolateSteps(durationMs, 2, func(progress float64) error {
		curX := uint32(math.Round(startX + deltaX*progress))
		curY := uint32(math.Round(startY + deltaY*progress))
		if curX == prevX && curY == prevY {
			return nil
		}
		prevX, prevY = curX, curY
		return s.sendControl(&sdriver.TouchEvent{
			Action: sdriver.INPUT_ACTION_MOVE, PosX: curX, PosY: curY, Pressure: 65535,
		})
	})

	upErr := s.sendControl(&sdriver.TouchEvent{
		Action: sdriver.INPUT_ACTION_UP, PosX: posX2, PosY: posY2,
	})
	return errors.Join(err, upErr)
}

func (s *ViewSession) FingerPressThenRelease(posX, posY, durationMs uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	durationMs = clampDurationMs(durationMs, 300)
	return s.Slide(posX, posY, posX, posY, durationMs)
}

// FingerOn presses down at (posX, posY) and records position in PointerState for subsequent FingerMove / FingerOff.
func (s *ViewSession) FingerOn(posX, posY uint32) error {
	if err := validateCoordinates(posX, posY); err != nil {
		return err
	}
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if s.PointerState.active {
		_ = s.releasePointerLocked()
	}

	if err := s.sendControl(&sdriver.TouchEvent{
		Action:   sdriver.INPUT_ACTION_DOWN,
		PosX:     posX,
		PosY:     posY,
		Pressure: 65535,
	}); err != nil {
		return err
	}

	s.armPointerWatchdogLocked(true, posX, posY)
	return nil
}

// FingerMove interpolates touch movement at a fixed polling rate and updates PointerState.
func (s *ViewSession) FingerMove(posX1, posY1, posX2, posY2, durationMs uint32) error {
	if err := validateCoordinates(posX1, posY1, posX2, posY2); err != nil {
		return err
	}
	durationMs = clampDurationMs(durationMs, 300)

	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	startX, startY := posX1, posY1
	if s.PointerState.active && s.PointerState.isAndroid {
		startX, startY = s.PointerState.lastX, s.PointerState.lastY
	}

	prevX, prevY := startX, startY
	fStartX, fStartY := float64(startX), float64(startY)
	deltaX, deltaY := float64(posX2)-fStartX, float64(posY2)-fStartY

	err := interpolateSteps(durationMs, 1, func(progress float64) error {
		curX := uint32(math.Round(fStartX + deltaX*progress))
		curY := uint32(math.Round(fStartY + deltaY*progress))
		if curX == prevX && curY == prevY {
			return nil
		}
		prevX, prevY = curX, curY
		return s.sendControl(&sdriver.TouchEvent{
			Action:   sdriver.INPUT_ACTION_MOVE,
			PosX:     curX,
			PosY:     curY,
			Pressure: 65535,
		})
	})

	if s.PointerState.active && s.PointerState.isAndroid {
		if err != nil {
			s.PointerState.lastX, s.PointerState.lastY = prevX, prevY
			return errors.Join(err, s.releasePointerLocked())
		}
		s.armPointerWatchdogLocked(true, prevX, prevY)
	}
	return err
}

// FingerOff releases the currently pressed finger using the last tracked PointerState coordinates.
func (s *ViewSession) FingerOff() error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if !s.PointerState.active || !s.PointerState.isAndroid {
		return nil
	}
	return s.releasePointerLocked()
}

// Drag supports both initial drag and continuation micro-adjustments after release=false.
func (s *ViewSession) Drag(posX1, posY1, posX2, posY2, holdMs, durationMs, settleMs uint32, release bool) error {
	if err := validateCoordinates(posX1, posY1, posX2, posY2); err != nil {
		return err
	}
	holdMs = clampDurationMs(holdMs, 0)
	durationMs = clampDurationMs(durationMs, 300)
	settleMs = clampDurationMs(settleMs, 0)
	isAndroid := s.deviceCaps.IsAndroid()

	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if s.PointerState.active && s.PointerState.isAndroid != isAndroid {
		_ = s.releasePointerLocked()
	}

	var startX, startY uint32
	if s.PointerState.active {
		// 续接微调：跳过 hover 与 DOWN，从上次停留坐标平滑移动到新目标
		startX, startY = s.PointerState.lastX, s.PointerState.lastY
	} else {
		startX, startY = posX1, posY1
		if err := s.pointerDownLocked(isAndroid, startX, startY); err != nil {
			return err
		}
		s.PointerState.active = true
		if holdMs > 0 {
			time.Sleep(time.Duration(holdMs) * time.Millisecond)
		}
	}

	prevX, prevY := startX, startY
	fStartX, fStartY := float64(startX), float64(startY)
	deltaX, deltaY := float64(posX2)-fStartX, float64(posY2)-fStartY

	err := interpolateSteps(durationMs, 1, func(progress float64) error {
		curX := uint32(math.Round(fStartX + deltaX*progress))
		curY := uint32(math.Round(fStartY + deltaY*progress))
		if curX == prevX && curY == prevY {
			return nil
		}
		prevX, prevY = curX, curY
		return s.pointerMoveLocked(isAndroid, curX, curY)
	})

	s.PointerState.isAndroid = isAndroid
	s.PointerState.lastX, s.PointerState.lastY = prevX, prevY

	if err != nil {
		return errors.Join(err, s.releasePointerLocked())
	}

	if settleMs > 0 {
		time.Sleep(time.Duration(settleMs) * time.Millisecond)
	}

	if release {
		return s.releasePointerLocked()
	}

	s.armPointerWatchdogLocked(isAndroid, prevX, prevY)
	return nil
}

// DragRelease releases any active pointer hold at its last tracked coordinates.
func (s *ViewSession) DragRelease() error {
	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if !s.PointerState.active {
		return nil
	}
	return s.releasePointerLocked()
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
	"Control": ametaCtrl,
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
			Modifiers: 0,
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
