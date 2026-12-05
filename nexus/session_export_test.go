package nexus

import (
	"errors"
	"scrmux/sdriver"
	"testing"
	"time"
)

func TestControlMethodsPropagateErrors(t *testing.T) {
	want := errors.New("driver failure")
	s := &ViewSession{Permission: PERMISSION_CONTROL, done: make(chan struct{})}
	s.inputEventHandler = func(event sdriver.Event) error { return want }
	for name, call := range map[string]func() error{
		"touch": func() error { return s.TouchOnce(1, 2) },
		"slide": func() error { return s.Slide(1, 2, 3, 4, 1) },
		"key":   func() error { return s.KeyOnce(66) },
		"text":  func() error { return s.TextOnce("hello") },
	} {
		if err := call(); !errors.Is(err, want) {
			t.Errorf("%s: got %v", name, err)
		}
	}
}

func TestControlPermissionAndSlideRelease(t *testing.T) {
	s := &ViewSession{done: make(chan struct{})}
	if err := s.TextOnce("hello"); err == nil {
		t.Fatal("expected permission error")
	}
	s.Permission = PERMISSION_CONTROL
	if err := s.TextOnce("hello"); err == nil {
		t.Fatal("expected missing handler error")
	}
	want := errors.New("move failed")
	var actions []uint8
	s.inputEventHandler = func(event sdriver.Event) error {
		e := event.(*sdriver.TouchEvent)
		actions = append(actions, e.Action)
		if e.Action == sdriver.INPUT_ACTION_MOVE {
			return want
		}
		return nil
	}
	if err := s.Slide(10, 20, 30, 40, 1); !errors.Is(err, want) {
		t.Fatalf("slide: %v", err)
	}
	if len(actions) != 3 || actions[0] != sdriver.INPUT_ACTION_DOWN || actions[1] != sdriver.INPUT_ACTION_MOVE || actions[2] != sdriver.INPUT_ACTION_UP {
		t.Fatalf("unexpected actions: %v", actions)
	}
	close(s.done)
	if err := s.TouchOnce(1, 1); err == nil {
		t.Fatal("expected closed session error")
	}
	if err := s.TouchOnce(65536, 1); err == nil {
		t.Fatal("expected coordinate error")
	}
}

func TestTextOnceSendsText(t *testing.T) {
	s := &ViewSession{Permission: PERMISSION_CONTROL, done: make(chan struct{})}
	var received string
	s.inputEventHandler = func(event sdriver.Event) error {
		received = event.(*sdriver.TextEvent).Text
		return nil
	}
	if err := s.TextOnce("hello 中文"); err != nil || received != "hello 中文" {
		t.Fatalf("received %q, err=%v", received, err)
	}
}

func TestControlMethodsSendActions(t *testing.T) {
	s := &ViewSession{Permission: PERMISSION_CONTROL, done: make(chan struct{})}
	var events []sdriver.Event
	s.inputEventHandler = func(event sdriver.Event) error {
		events = append(events, event)
		return nil
	}
	if err := s.TouchOnce(1, 2); err != nil {
		t.Fatal(err)
	}
	if err := s.KeyOnce(66); err != nil {
		t.Fatal(err)
	}
	if len(events) != 4 {
		t.Fatalf("got %d events", len(events))
	}
	down, ok1 := events[0].(*sdriver.TouchEvent)
	up, ok2 := events[1].(*sdriver.TouchEvent)
	keyDown, ok3 := events[2].(*sdriver.KeyEvent)
	keyUp, ok4 := events[3].(*sdriver.KeyEvent)
	if !ok1 || !ok2 || !ok3 || !ok4 ||
		down.Action != sdriver.INPUT_ACTION_DOWN || up.Action != sdriver.INPUT_ACTION_UP ||
		down.PosX != 1 || up.PosY != 2 || keyDown.KeyCode != 66 ||
		keyDown.Action != sdriver.INPUT_ACTION_DOWN || keyUp.Action != sdriver.INPUT_ACTION_UP {
		t.Fatalf("unexpected events: %+v", events)
	}
}

func TestPressDoesNotDeadlock(t *testing.T) {
	s := &ViewSession{Permission: PERMISSION_CONTROL, done: make(chan struct{})}
	var actions []uint8
	s.inputEventHandler = func(event sdriver.Event) error {
		actions = append(actions, event.(*sdriver.TouchEvent).Action)
		return nil
	}
	finished := make(chan error, 1)
	go func() { finished <- s.FingerPressThenRelease(10, 20, 1) }()
	select {
	case err := <-finished:
		if err != nil || actions[0] != sdriver.INPUT_ACTION_DOWN || actions[len(actions)-1] != sdriver.INPUT_ACTION_UP {
			t.Fatalf("err=%v actions=%v", err, actions)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Press deadlocked")
	}
}

func TestAbsClickHoversThenClicks(t *testing.T) {
	s := &ViewSession{Permission: PERMISSION_CONTROL, done: make(chan struct{})}
	var events []*sdriver.AbsMouseEvent
	s.inputEventHandler = func(event sdriver.Event) error {
		events = append(events, event.(*sdriver.AbsMouseEvent))
		return nil
	}
	if err := s.AbsClickOnce(100, 200, 0); err != nil {
		t.Fatal(err)
	}
	if len(events) != 3 || events[0].Action != sdriver.INPUT_ACTION_MOVE || events[1].Action != sdriver.INPUT_ACTION_DOWN ||
		events[2].Action != sdriver.INPUT_ACTION_UP || events[1].Buttons != sdriver.BUTTON_PRIMARY {
		t.Fatalf("events=%+v", events)
	}
	if err := s.AbsClickOnce(70000, 0, 0); err == nil {
		t.Fatal("expected coordinate error")
	}
}

func TestRelativeMouseDragSendsIncrements(t *testing.T) {
	s := &ViewSession{Permission: PERMISSION_CONTROL, done: make(chan struct{})}
	var events []*sdriver.MouseEvent
	s.inputEventHandler = func(event sdriver.Event) error {
		events = append(events, event.(*sdriver.MouseEvent))
		return nil
	}
	if err := s.RelativeMouseDrag(-100, 50, 0, 100); err != nil {
		t.Fatal(err)
	}
	var sumX, sumY int32
	for _, e := range events {
		if e.Action == sdriver.INPUT_ACTION_MOVE {
			sumX += int32(e.DX)
			sumY += int32(e.DY)
		}
	}
	first, last := events[0], events[len(events)-1]
	if sumX != -100 || sumY != 50 || first.Action != sdriver.INPUT_ACTION_DOWN || last.Action != sdriver.INPUT_ACTION_UP || first.Buttons != sdriver.BUTTON_PRIMARY {
		t.Fatalf("sum=(%d,%d) first=%+v last=%+v", sumX, sumY, first, last)
	}
}
