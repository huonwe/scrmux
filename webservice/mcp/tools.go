package scrmcp

import (
	"context"
	"fmt"
	"log"
	"math"
	"net/http"
	"scrmux/sdriver"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	maxDurationMs    = 10000
	maxWaitCaptureMs = 10000
	maxIdleMs        = 10000
)
const (
	sessionIDDesc     = `Target session IDs from 'list_sessions'. Omit or pass an empty array to broadcast to all active sessions.`
	singleSessionDesc = `Requires a single target session: omit 'session_ids' when only one session is active, or pass a single-element array ["<session_id>"] when multiple sessions exist.`
)

type Sessions struct {
	SessionIDs []string `json:"session_ids,omitempty" jsonschema:"Target session IDs from 'list_sessions'. Omit or pass an empty array to apply the action to all active sessions or only one session exists."`
}
type Wait struct {
	WaitMs uint32 `json:"wait_ms" jsonschema:"Idle or wait duration in milliseconds. Use this when waiting for countdowns, ads, or long loading screens before taking a screenshot. For longer waits, call 'wait' multiple times."`
}
type Duration struct {
	DurationMs uint32 `json:"duration_ms" jsonschema:"Duration in milliseconds. Use this when specifying how long an action should take."`
}

type Point struct {
	X uint32 `json:"x" jsonschema:"Normalized X coordinate from 0 (left edge) to 1000 (right edge)"`
	Y uint32 `json:"y" jsonschema:"Normalized Y coordinate from 0 (top edge) to 1000 (bottom edge)"`
}

type Line struct {
	X1 uint32 `json:"x1" jsonschema:"Start X coordinate (0-1000)"`
	Y1 uint32 `json:"y1" jsonschema:"Start Y coordinate (0-1000)"`
	X2 uint32 `json:"x2" jsonschema:"End X coordinate (0-1000)"`
	Y2 uint32 `json:"y2" jsonschema:"End Y coordinate (0-1000)"`
}

type PointArgs struct {
	Point
	Sessions
}

type LineArgs struct {
	Line
	Sessions
}

// type MouseClickArgs struct {
// 	Point
// 	Sessions
// 	Button string `json:"button,omitempty" jsonschema:"Mouse button: left (default), right, or middle"`
// }

type TouchWaitThenCaptureArgs struct {
	Point
	Sessions
	Duration
	Wait
	Capture bool `json:"capture" jsonschema:"Whether to capture the screen after the touch action and wait duration"`
}

type MouseDoubleClickWaitThenCaptureArgs struct {
	Wait
	Point
	Sessions
	Capture bool `json:"capture" jsonschema:"Whether to capture the screen after the mouse double click and wait duration"`
}

type MouseClickWaitThenCaptureArgs struct {
	Wait
	Point
	Sessions
	Button  string `json:"button,omitempty" jsonschema:"Mouse button: left (default), right, or middle"`
	Capture bool   `json:"capture" jsonschema:"Whether to capture the screen after the mouse click and wait duration"`
}

type RelativeMouseDragArgs struct {
	DX       int    `json:"dx" jsonschema:"Horizontal pixels, positive is right"`
	DY       int    `json:"dy" jsonschema:"Vertical pixels, positive is down"`
	HoldMs   uint32 `json:"hold_ms" jsonschema:"Hold duration in milliseconds. Before move starts, how long to hold the initial position"`
	Steps    uint32 `json:"steps" jsonschema:"Number of steps for the drag"`
	SettleMs uint32 `json:"settle_ms" jsonschema:"Settle duration in milliseconds. After the drag ends, how long to wait before considering it settled"`
	Release  bool   `json:"release" jsonschema:"Whether to release at the end of the drag"`
	Sessions
}

type DragArgs struct {
	Line
	HoldMs   uint32 `json:"hold_ms" jsonschema:"Hold duration in milliseconds. Before move starts, how long to hold the initial position"`
	Steps    uint32 `json:"steps" jsonschema:"Number of steps for the drag"`
	SettleMs uint32 `json:"settle_ms" jsonschema:"Settle duration in milliseconds. After the drag ends, how long to wait before considering it settled"`
	Release  bool   `json:"release" jsonschema:"Whether to release at the end of the drag"`
	Sessions
}

type ScrollArgs struct {
	Direction string `json:"direction" jsonschema:"Scroll direction: up, down, left, or right"`
	Point
	Amount int `json:"amount,omitempty" jsonschema:"Number of wheel delta, default 120, max 1200"`
	Sessions
}

type RelativeMouseArgs struct {
	Action string `json:"action" jsonschema:"move: shift the pointer by dx,dy pixels; click: click the button at the current pointer; drag: hold the button while shifting by dx,dy"`
	DX     int    `json:"dx,omitempty" jsonschema:"Horizontal pixels, positive is right (for move and drag)"`
	DY     int    `json:"dy,omitempty" jsonschema:"Vertical pixels, positive is down (for move and drag)"`
	Button string `json:"button,omitempty" jsonschema:"Mouse button: left (default), right, or middle (for click and drag)"`
	Duration
	Sessions
}

// type LongPressArgs struct {
// 	Point
// 	Duration
// 	Sessions
// }

type FingerMoveArgs struct {
	Line
	Duration
	Sessions
}

// type FingerDragArgs struct {
// 	Line
// 	Duration
// 	Sessions
// }

type SlideArgs struct {
	Line
	Duration
	Sessions
}

type InputTextArgs struct {
	Text string `json:"text" jsonschema:"Text string to type into the currently focused input field"`
	Sessions
}

type KeyArgs struct {
	Key       string   `json:"key" jsonschema:"W3CKeyboardEventCode, e.g., 'Enter', 'ArrowUp', 'KeyA', 'Digit3', 'F1', 'ShiftLeft'"`
	Modifiers []string `json:"modifiers,omitempty" jsonschema:"List of modifier keys (Shift, Control, Alt, Meta)"`
	Release   bool     `json:"release" jsonschema:"Whether to release the key (for key up)"`
	Sessions
}

type KeyAndroidKeyCodeArgs struct {
	AndroidKeyCode uint32   `json:"android_key_code" jsonschema:"Android key code to press"`
	Modifiers      []string `json:"modifiers,omitempty" jsonschema:"List of modifier keys (Shift, Ctrl, Alt, Meta)"`
	Release        bool     `json:"release" jsonschema:"Whether to release the key after pressing"`
	Sessions
}

type SetClipboardArgs struct {
	Text  string `json:"text" jsonschema:"Clipboard text content to set"`
	Paste bool   `json:"paste" jsonschema:"Whether to paste the content after setting"`
	Sessions
}

type StartSessionArgs struct {
	RemoteUUID     string `json:"remote_uuid" jsonschema:"Device remote_uuid from 'list_devices'"`
	NeedScreenshot bool   `json:"need_screenshot" jsonschema:"Whether need 'screenshot' method. If anything is not mentioned, you should pass true. Only pass false when somewhere explicitly tell you to do so."`
}

type RemoteArgs struct {
	RemoteUUID string `json:"remote_uuid" jsonschema:"Device remote_uuid from 'list_devices'"`
}

type DevicesOutput struct {
	Devices []DeviceMCPView `json:"devices"`
}

type SessionsOutput struct {
	Sessions []sessionInfo `json:"sessions"`
}

func validateCoords(coords ...uint32) error {
	for _, v := range coords {
		if v > 1000 {
			return fmt.Errorf("coordinate %d is outside 0-1000", v)
		}
	}
	return nil
}

func parseButton(name string) (uint32, error) {
	switch strings.ToLower(name) {
	case "", "left":
		return sdriver.BUTTON_PRIMARY, nil
	case "right":
		return sdriver.BUTTON_SECONDARY, nil
	case "middle":
		return sdriver.BUTTON_TERTIARY, nil
	}
	return 0, fmt.Errorf("unknown button %q, expected left, right or middle", name)
}

func validateDelta(vals ...int) error {
	for _, v := range vals {
		if v < math.MinInt16 || v > math.MaxInt16 {
			return fmt.Errorf("delta %d is outside %d..%d", v, math.MinInt16, math.MaxInt16)
		}
	}
	return nil
}

func rawCoord(v uint32) uint32 { return v * 65535 / 1000 }

func defaultDuration(v, def uint32) uint32 {
	if v == 0 {
		return def
	}
	return v
}

func sleepCtx(ctx context.Context, ms uint32) error {
	if ms == 0 {
		return nil
	}
	timer := time.NewTimer(time.Duration(ms) * time.Millisecond)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func (m *MCPManager) captureResult(ids []string, msg string, capture bool) (*mcp.CallToolResult, error) {
	if !capture {
		return &mcp.CallToolResult{
			Content: []mcp.Content{
				&mcp.TextContent{Text: msg},
			},
		}, nil
	}
	jpegBytes, err := m.manager.Capture(ids...)
	if err != nil {
		return nil, err
	}
	return &mcp.CallToolResult{
		Content: []mcp.Content{
			&mcp.TextContent{Text: msg},
			&mcp.ImageContent{Data: jpegBytes, MIMEType: "image/jpeg"},
		},
	}, nil
}

func textResult(format string, a ...any) *mcp.CallToolResult {
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: fmt.Sprintf(format, a...)}}}
}

// addAction registers a tool whose handler only returns a status message.
func addAction[A any](m *MCPManager, name, description string, run func(context.Context, A) (string, error)) {
	mcp.AddTool(m.mcpServer, &mcp.Tool{Name: name, Description: description},
		func(ctx context.Context, req *mcp.CallToolRequest, args A) (*mcp.CallToolResult, any, error) {
			msg, err := run(ctx, args)
			if err != nil {
				return nil, nil, err
			}
			return textResult("%s", msg), nil, nil
		})
}

func (m *MCPManager) InitTools() {
	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "list_devices",
		Description: "List known devices (Android, Linux, Rockchip HDMI-RX, GameStream) with availability, pairing, and streaming state. Use a device's remote_uuid with 'start_session'. Call this first when no session is active (may take a few seconds to probe hosts).",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args struct{}) (*mcp.CallToolResult, DevicesOutput, error) {
		return nil, DevicesOutput{Devices: m.manager.ListDevices()}, nil
	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "list_sessions",
		Description: "List active control sessions with their remote_uuid and session_id. Pass these IDs via 'session_ids' in input and screenshot tools to target specific sessions.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args struct{}) (*mcp.CallToolResult, SessionsOutput, error) {
		return nil, SessionsOutput{Sessions: m.manager.ListOwnedSessions()}, nil
	})

	addAction(m, "start_session",
		"Start a control session for a device by its remote_uuid (from 'list_devices'). Replaces any existing session for the same device. Required before taking screenshots or sending input; fails if the device is offline or unpaired. You should always set 'need_screenshot' to true unless you explicitly do not need to use the screenshot method.",
		func(ctx context.Context, a StartSessionArgs) (string, error) {
			log.Printf("Starting session for remote UUID: %s, need screenshot: %v", a.RemoteUUID, a.NeedScreenshot)
			if err := m.manager.StartSession(a.RemoteUUID, a.NeedScreenshot); err != nil {
				return "", err
			}
			return "Session started for " + a.RemoteUUID + ". Call 'list_sessions' for its session_id and 'screenshot' to view the screen (the first frame may take a few seconds).", nil
		})

	addAction(m, "stop_session",
		"Stop the control session for a device by its remote_uuid and release the connection.",
		func(ctx context.Context, a RemoteArgs) (string, error) {
			if err := m.manager.StopSessionByRemoteUUID(a.RemoteUUID); err != nil {
				return "", err
			}
			return "Session stopped for " + a.RemoteUUID + ".", nil
		})

	addAction(m, "stop_all_sessions",
		"Stop every active control session. Call this when the task is finished.",
		func(ctx context.Context, a struct{}) (string, error) {
			if err := m.manager.StopAllSessions(); err != nil {
				return "", err
			}
			return "All sessions stopped.", nil
		})

	addAction(m, "wait",
		"Wait/sleep for a specified duration (max 5000ms) without performing any input. Useful for letting animations settle, waiting out countdowns, or pausing during long app loads before calling 'screenshot'.",
		func(ctx context.Context, a Wait) (string, error) { // 注意：若复用 addAction，需让 addAction 把 ctx 透传给 run
			if a.WaitMs == 0 || a.WaitMs > maxIdleMs {
				return "", fmt.Errorf("wait_ms %d must be between 1 and %d; call 'wait' multiple times for longer waits", a.WaitMs, maxIdleMs)
			}
			if err := sleepCtx(ctx, a.WaitMs); err != nil {
				return "", err
			}
			return fmt.Sprintf("Waited %dms.", a.WaitMs), nil
		})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "screenshot",
		Description: "Capture the live screen of a session and return a JPEG image (normalized 0-1000 grid). Unavailable when 'need_screenshot' is set to false during 'start_session'. Call this before acting to inspect the UI, and after actions to verify results. May return 'no keyframe received yet' immediately after 'start_session'—use 'idr_request' and retry after a brief pause. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, args Sessions) (*mcp.CallToolResult, any, error) {
		jpegBytes, err := m.manager.Capture(args.SessionIDs...)
		if err != nil {
			return nil, nil, err
		}
		return &mcp.CallToolResult{
			Content: []mcp.Content{
				&mcp.TextContent{Text: "Current screen captured (normalized coordinate space: 0-1000)."},
				&mcp.ImageContent{Data: jpegBytes, MIMEType: "image/jpeg"},
			},
		}, nil, nil
	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "idr_request",
		Description: "Request an IDR (Instantaneous Decoder Refresh) frame from the session. Useful for ensuring a keyframe is available for capture or streaming. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, args Sessions) (*mcp.CallToolResult, any, error) {
		if err := m.manager.IDRRequest(args.SessionIDs...); err != nil {
			return nil, nil, err
		}
		return &mcp.CallToolResult{
			Content: []mcp.Content{
				&mcp.TextContent{Text: "IDR request sent. Don't do it too frequently."},
			},
		}, nil, nil
	})

	// addAction(m, "tap",
	// 	"Tap a single point on the screen using normalized coordinates (0-1000). Use to open apps, click buttons, select items, or focus input fields. "+sessionIDDesc,
	// 	func(ctx context.Context, a PointArgs) (string, error) {
	// 		if err := validateCoords(a.X, a.Y); err != nil {
	// 			return "", err
	// 		}
	// 		err := m.manager.TouchOnce(rawCoord(a.X), rawCoord(a.Y), a.SessionIDs...)
	// 		return fmt.Sprintf("Tapped at (%d, %d).", a.X, a.Y), err
	// 	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "tap",
		Description: "Tap or press a point using normalized coordinates (0-1000) with duration_ms specifying the press duration, wait for wait_ms milliseconds, then capture and return the live screen JPEG. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, a TouchWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		capped := false
		if a.WaitMs > maxWaitCaptureMs {
			a.WaitMs = maxWaitCaptureMs
			capped = true
		}
		if err := m.manager.TouchOnce(rawCoord(a.X), rawCoord(a.Y), a.SessionIDs...); err != nil {
			return nil, nil, err
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		if capped {
			res, err := m.captureResult(a.SessionIDs, fmt.Sprintf("Tapped at (%d, %d) and waited %dms (capped at max %dms; use `wait` for waiting longer). Current screen captured (normalized coordinate space: 0-1000).", a.X, a.Y, a.WaitMs, maxWaitCaptureMs), a.Capture)
			return res, nil, err
		}
		res, err := m.captureResult(a.SessionIDs, fmt.Sprintf("Tapped at (%d, %d) and waited %dms. Current screen captured (normalized coordinate space: 0-1000).", a.X, a.Y, a.WaitMs), a.Capture)
		return res, nil, err

	})

	// addAction(m, "finger_press_then_release",
	// 	"Press and hold at normalized coordinates (0-1000) for a duration, then release. Use for long-press context menus, app shortcuts, or text selection. "+sessionIDDesc,
	// 	func(ctx context.Context, a LongPressArgs) (string, error) {
	// 		if err := validateCoords(a.X, a.Y); err != nil {
	// 			return "", err
	// 		}
	// 		capped := false
	// 		dur := defaultDuration(a.DurationMs, 800)
	// 		if dur > maxDurationMs {
	// 			dur = maxDurationMs
	// 			capped = true
	// 		}
	// 		err := m.manager.FingerPressThenRelease(rawCoord(a.X), rawCoord(a.Y), dur, a.SessionIDs...)
	// 		if capped {
	// 			return fmt.Sprintf("Long pressed at (%d, %d) for %dms (capped at max %dms; Combine `finger_on`, `idle`, and `finger_off` for longer presses).", a.X, a.Y, dur, maxDurationMs), err
	// 		}
	// 		return fmt.Sprintf("Long pressed at (%d, %d) for %dms.", a.X, a.Y, dur), err
	// 	})

	addAction(m, "slide",
		"Swipe or scroll from (x1, y1) to (x2, y2) in normalized coordinates (0-1000). To scroll DOWN a page (reveal lower content), swipe UP (e.g. y1=800 to y2=200); to move to the next page on the right, swipe LEFT (x1=800 to x2=200). "+sessionIDDesc,
		func(ctx context.Context, a SlideArgs) (string, error) {
			if err := validateCoords(a.X1, a.Y1, a.X2, a.Y2); err != nil {
				return "", err
			}
			capped := false
			dur := defaultDuration(a.DurationMs, 300)
			if dur > maxDurationMs {
				dur = maxDurationMs
				capped = true
			}
			err := m.manager.Slide(rawCoord(a.X1), rawCoord(a.Y1), rawCoord(a.X2), rawCoord(a.Y2), dur, a.SessionIDs...)
			if capped {
				return fmt.Sprintf("Swiped from (%d, %d) to (%d, %d) in %dms (capped at max %dms; Combine `finger_on`, `finger_move`, and `finger_off` for longer swipes).", a.X1, a.Y1, a.X2, a.Y2, dur, maxDurationMs), err
			}
			return fmt.Sprintf("Swiped from (%d, %d) to (%d, %d) in %dms.", a.X1, a.Y1, a.X2, a.Y2, dur), err
		})

	addAction(m, "finger_on",
		"Touch down at normalized coordinates (0-1000) without releasing. Only use for multi-step gestures combined with 'finger_move' and 'finger_off'; prefer 'slide' or 'finger_drag' for simple drags. "+sessionIDDesc,
		func(ctx context.Context, a PointArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}

			err := m.manager.FingerOn(rawCoord(a.X), rawCoord(a.Y), a.SessionIDs...)
			// if capped {
			// 	return fmt.Sprintf("Finger placed at (%d, %d) for %dms (capped at max %dms)", a.X, a.Y, dur, maxDurationMs), err
			// }
			return fmt.Sprintf("Finger placed at (%d, %d).", a.X, a.Y), err
		})

	addAction(m, "finger_move",
		"Move an active touch from (x1, y1) to (x2, y2) in normalized coordinates (0-1000) without releasing. Must be preceded by 'finger_on' and followed by 'finger_off'. "+sessionIDDesc,
		func(ctx context.Context, a FingerMoveArgs) (string, error) {
			if err := validateCoords(a.X1, a.Y1, a.X2, a.Y2); err != nil {
				return "", err
			}
			capped := false
			dur := defaultDuration(a.DurationMs, 300)
			if dur > maxDurationMs {
				dur = maxDurationMs
				capped = true
			}
			err := m.manager.FingerMove(rawCoord(a.X1), rawCoord(a.Y1), rawCoord(a.X2), rawCoord(a.Y2), dur, a.SessionIDs...)
			if capped {
				return fmt.Sprintf("Finger moved from (%d, %d) to (%d, %d) for %dms (capped at max %dms).", a.X1, a.Y1, a.X2, a.Y2, dur, maxDurationMs), err
			}
			return fmt.Sprintf("Finger moved from (%d, %d) to (%d, %d) for %dms.", a.X1, a.Y1, a.X2, a.Y2, dur), err
		})

	addAction(m, "finger_off",
		"Lift the finger at normalized coordinates (0-1000) to finish a multi-step gesture started with 'finger_on'. "+sessionIDDesc,
		func(ctx context.Context, a PointArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			err := m.manager.FingerOff(rawCoord(a.X), rawCoord(a.Y), a.SessionIDs...)
			return fmt.Sprintf("Finger released at (%d, %d).", a.X, a.Y), err
		})

	addAction(m, "drag",
		"Drag a finger smoothly from (x1, y1) to (x2, y2) in normalized coordinates (0-1000) and optional release. Use for drag-and-drop/hold, or gesture locks. Requires 'drag_release' to finish if not released. "+sessionIDDesc,
		func(ctx context.Context, a DragArgs) (string, error) {
			if err := validateCoords(a.X1, a.Y1, a.X2, a.Y2); err != nil {
				return "", err
			}

			err := m.manager.Drag(rawCoord(a.X1), rawCoord(a.Y1), rawCoord(a.X2), rawCoord(a.Y2), a.HoldMs, a.Steps, a.SettleMs, a.Release, a.SessionIDs...)

			return fmt.Sprintf("Finger dragged from (%d, %d) to (%d, %d) for %dms.", a.X1, a.Y1, a.X2, a.Y2, a.HoldMs), err
		})
	addAction(m, "drag_release",
		"Release a drag gesture at the current finger position. Must be preceded by 'drag'. "+sessionIDDesc,
		func(ctx context.Context, a PointArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			err := m.manager.DragRelease(rawCoord(a.X), rawCoord(a.Y), a.SessionIDs...)
			return fmt.Sprintf("Drag released at (%d, %d).", a.X, a.Y), err
		})

	// addAction(m, "click",
	// 	"Move the pointer to normalized coordinates (0-1000) and click a mouse button (left by default, or right/middle). Prefer this over 'tap' on desktop GameStream devices (Wolf, Sunshine, PCs) where touch input is ignored; on Android it maps to 'tap'. "+sessionIDDesc,
	// 	func(ctx context.Context, a MouseClickArgs) (string, error) {
	// 		if err := validateCoords(a.X, a.Y); err != nil {
	// 			return "", err
	// 		}
	// 		buttons, err := parseButton(a.Button)
	// 		if err != nil {
	// 			return "", err
	// 		}
	// 		err = m.manager.AbsClick(rawCoord(a.X), rawCoord(a.Y), buttons, a.SessionIDs...)
	// 		return fmt.Sprintf("Clicked at (%d, %d).", a.X, a.Y), err
	// 	})

	// addAction(m, "mouse_doubleclick",
	// 	"Move the pointer to normalized coordinates (0-1000) and double-click the left mouse button. "+sessionIDDesc,
	// 	func(ctx context.Context, a PointArgs) (string, error) {
	// 		if err := validateCoords(a.X, a.Y); err != nil {
	// 			return "", err
	// 		}
	// 		err := m.manager.AbsDoubleClick(rawCoord(a.X), rawCoord(a.Y), 0, a.SessionIDs...)
	// 		return fmt.Sprintf("Double-clicked at (%d, %d).", a.X, a.Y), err
	// 	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "click",
		Description: "Move the pointer to normalized coordinates (0-1000), click a mouse button (left by default, or right/middle), wait for wait_ms milliseconds, then capture and return the live screen JPEG. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, a MouseClickWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		capped := false
		if a.WaitMs > maxDurationMs {
			a.WaitMs = maxDurationMs
			capped = true
		}
		// if err := validateWaitCaptureMs(a.WaitMs); err != nil {
		// 	return nil, nil, err
		// }
		buttons, err := parseButton(a.Button)
		if err != nil {
			return nil, nil, err
		}
		if err := m.manager.AbsClick(rawCoord(a.X), rawCoord(a.Y), buttons, a.SessionIDs...); err != nil {
			return nil, nil, err
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		res, err := m.captureResult(a.SessionIDs, fmt.Sprintf("Clicked at (%d, %d) and waited %dms. Current screen captured (normalized coordinate space: 0-1000).", a.X, a.Y, a.WaitMs), a.Capture)
		if capped {
			return res, nil, fmt.Errorf("Wait time capped at max %dms. Use `idle` to wait longer.", maxDurationMs)
		}
		return res, nil, err
	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "doubleclick",
		Description: "Move the pointer to normalized coordinates (0-1000), double-click the left mouse button, wait for wait_ms milliseconds, then capture and return the live screen JPEG. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, a MouseDoubleClickWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		capped := false
		if a.WaitMs > maxDurationMs {
			a.WaitMs = maxDurationMs
			capped = true
		}
		// if err := validateWaitCaptureMs(a.WaitMs); err != nil {
		// 	return nil, nil, err
		// }
		if err := m.manager.AbsDoubleClick(rawCoord(a.X), rawCoord(a.Y), 0, a.SessionIDs...); err != nil {
			return nil, nil, err
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		res, err := m.captureResult(a.SessionIDs, fmt.Sprintf("Double-clicked at (%d, %d) and waited %dms. Current screen captured (normalized coordinate space: 0-1000).", a.X, a.Y, a.WaitMs), a.Capture)
		if capped {
			return res, nil, fmt.Errorf("Wait time capped at max %dms. Use `idle` to wait longer.", maxDurationMs)
		}
		return res, nil, err
	})

	addAction(m, "mouse_move",
		"Move the mouse pointer to normalized coordinates (0-1000) without clicking, useful for hover menus and tooltips on desktop devices (no effect on Android). "+sessionIDDesc,
		func(ctx context.Context, a PointArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			err := m.manager.AbsMove(rawCoord(a.X), rawCoord(a.Y), a.SessionIDs...)
			return fmt.Sprintf("Pointer moved to (%d, %d).", a.X, a.Y), err
		})

	addAction(m, "mouse_release",
		"Release the mouse left button on desktop devices (GameStream/Wolf, Linux). "+sessionIDDesc,
		func(ctx context.Context, a Sessions) (string, error) {
			err := m.manager.MouseRelease(a.SessionIDs...)
			return "Mouse button released.", err
		})

	addAction(m, "scroll",
		"Scroll the mouse wheel on desktop devices (GameStream/Wolf, Linux). Optionally pass non-zero x and y to point at the area to scroll first. On Android use 'slide' instead. "+sessionIDDesc,
		func(ctx context.Context, a ScrollArgs) (string, error) {
			amount := a.Amount
			if amount == 0 {
				amount = 120
			}
			if amount > 1200 {
				amount = 1200
			}

			var dx, dy int16
			switch strings.ToLower(a.Direction) {
			case "down":
				dy = int16(amount)
			case "up":
				dy = -int16(amount)
			case "right":
				dx = int16(amount)
			case "left":
				dx = -int16(amount)
			default:
				return "", fmt.Errorf("unknown direction %q, expected up, down, left or right", a.Direction)
			}
			if a.X != 0 && a.Y != 0 {

				if err := validateCoords(a.X, a.Y); err != nil {
					return "", err
				}
				if err := m.manager.AbsMove(rawCoord(a.X), rawCoord(a.Y), a.SessionIDs...); err != nil {
					return "", err
				}
				// 给主机侧落地的时间，否则 wheel 会打在上一个位置
				select {
				case <-ctx.Done():
					return "", ctx.Err()
				case <-time.After(50 * time.Millisecond):
				}
			}

			if err := m.manager.RelativeMouseWheel(dx, dy, a.SessionIDs...); err != nil {
				return "", err
			}
			return fmt.Sprintf("Scrolled %s (axis: dx=%d, dy=%d)", a.Direction, dx, dy), nil
		})

	addAction(m, "relative_mouse",
		"Relative mouse control for desktop environments where the pointer is captured (games, remote-desktop apps, 3D viewports) and absolute coordinates fail: action=move shifts by dx,dy pixels; action=click clicks at the current position. "+sessionIDDesc,
		func(ctx context.Context, a RelativeMouseArgs) (string, error) {
			if err := validateDelta(a.DX, a.DY); err != nil {
				return "", err
			}
			dur := defaultDuration(a.DurationMs, 500)
			capped := false
			if dur > maxDurationMs {
				dur = maxDurationMs
				capped = true
			}
			// if err := validateDuration(dur); err != nil {
			// 	return "", err
			// }
			buttons, err := parseButton(a.Button)
			if err != nil {
				return "", err
			}
			dx, dy := int16(a.DX), int16(a.DY)
			switch strings.ToLower(a.Action) {
			case "move":
				err = m.manager.RelativeMouseMove(dx, dy, a.SessionIDs...)
			case "click":
				err = m.manager.RelativeMouseClick(buttons, a.SessionIDs...)
			default:
				return "", fmt.Errorf("unknown action %q, expected move, click or drag", a.Action)
			}
			if capped {
				return fmt.Sprintf("Relative mouse %s done (duration capped at max %dms).", strings.ToLower(a.Action), maxDurationMs), err
			}
			return "Relative mouse " + strings.ToLower(a.Action) + " done.", err
		})

	addAction(m, "relative_mouse_drag",
		"Relative mouse drag for desktop environments where the pointer is captured (games, remote-desktop apps, 3D viewports). Android does not support relative mouse drag."+sessionIDDesc,
		func(ctx context.Context, a RelativeMouseDragArgs) (string, error) {
			if err := validateDelta(a.DX, a.DY); err != nil {
				return "", err
			}
			dx, dy := int16(a.DX), int16(a.DY)
			return "Relative mouse drag done.", m.manager.RelativeMouseDrag(dx, dy, a.HoldMs, a.Steps, a.SettleMs, a.Release, a.SessionIDs...)

		})

	addAction(m, "key",
		"Press a key with optional release flag."+sessionIDDesc,
		func(ctx context.Context, a KeyArgs) (string, error) {
			err := m.manager.Key(a.Key, a.Modifiers, a.Release, a.SessionIDs...)
			return fmt.Sprintf("key: %s (release: %v)", a.Key, a.Release), err
		})

	addAction(m, "key_release",
		"Release a key."+sessionIDDesc,
		func(ctx context.Context, a KeyArgs) (string, error) {
			a.Release = true
			err := m.manager.KeyRelease(a.Key, a.Modifiers, a.SessionIDs...)
			return fmt.Sprintf("key: %s (release: %v)", a.Key, a.Release), err
		})

	addAction(m, "key_android_key_code",
		"Press an Android key with optional release flag. Also can be used to non-Android devices. Useful when you want to send a key that only exists on Android, e.g., Home(3)."+sessionIDDesc,
		func(ctx context.Context, a KeyAndroidKeyCodeArgs) (string, error) {
			err := m.manager.KeyAndroidKeyCode(a.AndroidKeyCode, a.Modifiers, a.Release, a.SessionIDs...)
			return fmt.Sprintf("Android key code: %d (release: %v)", a.AndroidKeyCode, a.Release), err
		})

	addAction(m, "key_android_key_code_release",
		"Release an Android key. Also can be used to non-Android devices."+sessionIDDesc,
		func(ctx context.Context, a KeyAndroidKeyCodeArgs) (string, error) {
			err := m.manager.KeyAndroidKeyCodeRelease(a.AndroidKeyCode, a.Modifiers, a.SessionIDs...)
			return fmt.Sprintf("Android key code: %d (release: true)", a.AndroidKeyCode), err
		})

	addAction(m, "input_text",
		"Type text into the currently focused input field (tap or click the field first). Android text injection may not support all Unicode characters—verify with a screenshot. On GameStream hosts, text is typed as US-layout keystrokes (printable ASCII, newline, and tab only; ensure an English IME is active). "+sessionIDDesc,
		func(ctx context.Context, a InputTextArgs) (string, error) {
			err := m.manager.Text(a.Text, a.SessionIDs...)
			return "Text input sent; verify the result on screen.", err
		})

	addAction(m, "set_clipboard",
		"Set the clipboard content with optional paste flag. Useful for inputting non-ASCII/Unicode text (like Chinese) on Android where 'input_text' may fail. Only works on Android."+sessionIDDesc,
		func(ctx context.Context, a SetClipboardArgs) (string, error) {
			err := m.manager.SetClipboard(a.Text, a.Paste, a.SessionIDs...)
			return fmt.Sprintf("Clipboard set (paste: %v)", a.Paste), err
		})

	m.HttpHandler = mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		return m.mcpServer
	}, &mcp.StreamableHTTPOptions{
		Stateless:                  true,
		DisableLocalhostProtection: true,
		JSONResponse:               true,
	})
}
