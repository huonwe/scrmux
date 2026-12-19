package scrmcp

import (
	"context"
	"fmt"
	"log"
	"math"
	"net/http"
	"scrmux/nexus"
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
	sessionIDDesc     = `Target session IDs from 'scrmux_list_sessions'. Omit or pass an empty array to broadcast to all active sessions.`
	singleSessionDesc = `Requires a single target session: omit 'session_ids' when only one session is active, or pass a single-element array ["<session_id>"] when multiple sessions exist.`
)

var emptyInputSchema = map[string]any{
	"type":                 "object",
	"properties":           map[string]any{},
	"additionalProperties": false,
}

type Sessions struct {
	SessionIDs []string `json:"session_ids,omitempty" jsonschema:"Target session IDs from 'scrmux_list_sessions'. Omit or pass an empty array to apply the action to all active sessions or when only one session exists."`
}

type Wait struct {
	WaitMs uint32 `json:"wait_ms" jsonschema:"Idle or wait duration in milliseconds (1-10000). Use this when waiting for countdowns, ads, or long loading screens before taking a screenshot. For longer waits, call 'scrmux_wait' multiple times."`
}

type Duration struct {
	DurationMs uint32 `json:"duration_ms,omitempty" jsonschema:"Duration in milliseconds (default 300, max 10000). Controls how long the press, swipe, or drag motion takes."`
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
	DX     int    `json:"dx" jsonschema:"Horizontal pixels, positive is right"`
	DY     int    `json:"dy" jsonschema:"Vertical pixels, positive is down"`
	HoldMs uint32 `json:"hold_ms,omitempty" jsonschema:"Hold duration in milliseconds before movement starts (max 10000)"`
	Duration
	SettleMs uint32 `json:"settle_ms,omitempty" jsonschema:"Settle duration in milliseconds after movement ends before releasing (max 10000)"`
	Release  bool   `json:"release" jsonschema:"Whether to release the button at the end of the drag. If false, call 'scrmux_mouse_release' to finish."`
	Sessions
}

type DragArgs struct {
	Line
	HoldMs uint32 `json:"hold_ms,omitempty" jsonschema:"Hold duration in milliseconds at start position before moving (max 10000)"`
	Duration
	SettleMs uint32 `json:"settle_ms,omitempty" jsonschema:"Settle duration in milliseconds at end position before releasing (max 10000)"`
	Release  bool   `json:"release" jsonschema:"Whether to release at the end. Set false to keep holding while inspecting a screenshot, then call 'scrmux_drag' again to micro-adjust from the current held position or 'scrmux_drag_release' to drop."`
	Sessions
}

type ScrollArgs struct {
	Direction string `json:"direction" jsonschema:"Scroll direction: up, down, left, or right"`
	Point
	Amount int `json:"amount,omitempty" jsonschema:"Wheel scroll delta, default 120, max 1200"`
	Sessions
}

type RelativeMouseArgs struct {
	Action string `json:"action" jsonschema:"move: shift the pointer by dx,dy pixels; click: click the button at the current pointer"`
	DX     int    `json:"dx,omitempty" jsonschema:"Horizontal pixels, positive is right (for move)"`
	DY     int    `json:"dy,omitempty" jsonschema:"Vertical pixels, positive is down (for move)"`
	Button string `json:"button,omitempty" jsonschema:"Mouse button: left (default), right, or middle (for click)"`
	Sessions
}

type FingerMoveArgs struct {
	Line
	Duration
	Sessions
}

type SlideArgs struct {
	Line
	Duration
	Sessions
}

type CurveArgs struct {
	Points     []Point         `json:"points" jsonschema:"Ordered waypoints along the path (min 2 points for a new stroke, or 1+ when continuing after release=false). In catmull_rom mode, 4-12 key points are usually enough; repeat the first point at the end to form a smooth closed shape."`
	Mode       nexus.CurveMode `json:"mode,omitempty" jsonschema:"Interpolation mode (default: catmull_rom). 'catmull_rom': smooth curve passing strictly through every point (best for curves, circles, signatures). 'linear': straight segments with sharp corners (polygons, pattern locks). 'bezier': off-curve control points for quadratic (3 pts) or piecewise cubic (4, 7, 10... pts) Bezier curves."`
	HoldMs     uint32          `json:"hold_ms,omitempty" jsonschema:"Milliseconds to hold after pressing down at the start point before moving (default 0, max 10000)"`
	DurationMs uint32          `json:"duration_ms,omitempty" jsonschema:"Total stroke duration in milliseconds (max 10000). Omit or set 0 to auto-calculate constant speed from path length (recommended)."`
	SettleMs   uint32          `json:"settle_ms,omitempty" jsonschema:"Milliseconds to pause at the end point before releasing to prevent fling/inertia (default 0, max 10000)"`
	Release    *bool           `json:"release,omitempty" jsonschema:"Whether to lift the pointer at the end (default true). Set false to keep holding and chain another curve or drag segment."`
	Sessions
}

type InputTextArgs struct {
	Text string `json:"text" jsonschema:"Text string to type into the currently focused input field"`
	Sessions
}

type KeyArgs struct {
	Key       string   `json:"key" jsonschema:"W3CKeyboardEventCode, e.g., 'Enter', 'ArrowUp', 'KeyA', 'Digit3', 'F1', 'ShiftLeft'"`
	Modifiers []string `json:"modifiers,omitempty" jsonschema:"List of modifier keys (Shift, Control, Alt, Meta)"`
	Release   bool     `json:"release" jsonschema:"Whether to release the key after pressing (set false only if holding a key)"`
	Sessions
}

type KeyReleaseArgs struct {
	Key       string   `json:"key" jsonschema:"W3CKeyboardEventCode to release, e.g., 'Enter', 'ArrowUp', 'KeyA', 'ShiftLeft'"`
	Modifiers []string `json:"modifiers,omitempty" jsonschema:"List of modifier keys (Shift, Control, Alt, Meta)"`
	Sessions
}

type KeyAndroidKeyCodeArgs struct {
	AndroidKeyCode uint32   `json:"android_key_code" jsonschema:"Android key code to press (e.g., 3 for Home, 4 for Back)"`
	Modifiers      []string `json:"modifiers,omitempty" jsonschema:"List of modifier keys (Shift, Ctrl, Alt, Meta)"`
	Release        bool     `json:"release" jsonschema:"Whether to release the key after pressing"`
	Sessions
}

type KeyAndroidKeyCodeReleaseArgs struct {
	AndroidKeyCode uint32   `json:"android_key_code" jsonschema:"Android key code to release"`
	Modifiers      []string `json:"modifiers,omitempty" jsonschema:"List of modifier keys (Shift, Ctrl, Alt, Meta)"`
	Sessions
}

type SetClipboardArgs struct {
	Text  string `json:"text" jsonschema:"Clipboard text content to set"`
	Paste bool   `json:"paste" jsonschema:"Whether to paste the content after setting"`
	Sessions
}

type StartSessionArgs struct {
	RemoteUUID     string `json:"remote_uuid" jsonschema:"Device remote_uuid from 'scrmux_list_devices'"`
	NeedScreenshot bool   `json:"need_screenshot" jsonschema:"Whether need 'scrmux_screenshot' method. If anything is not mentioned, you should pass true. Only pass false when somewhere explicitly tell you to do so."`
}

type RemoteArgs struct {
	RemoteUUID string `json:"remote_uuid" jsonschema:"Device remote_uuid from 'scrmux_list_devices'"`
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

func validateDelta32(vals ...int) error {
	for _, v := range vals {
		if v < math.MinInt32 || v > math.MaxInt32 {
			return fmt.Errorf("delta %d is outside %d..%d", v, math.MinInt32, math.MaxInt32)
		}
	}
	return nil
}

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
	jpegBytes, err := m.manager.Capture(false, ids...)
	if err != nil {
		return nil, err
	}
	return &mcp.CallToolResult{
		Content: []mcp.Content{
			&mcp.TextContent{Text: msg + " Current screen captured (normalized coordinate space: 0-1000)."},
			&mcp.ImageContent{Data: jpegBytes, MIMEType: "image/jpeg"},
		},
	}, nil
}

func textResult(format string, a ...any) *mcp.CallToolResult {
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: fmt.Sprintf(format, a...)}}}
}

// addAction registers a tool whose handler only returns a status message.
func addAction[A any](m *MCPManager, name, description string, run func(context.Context, A) (string, error)) {
	tool := &mcp.Tool{Name: name, Description: description}
	var zero A
	if _, ok := any(zero).(struct{}); ok {
		tool.InputSchema = emptyInputSchema
	}
	mcp.AddTool(m.mcpServer, tool,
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
		Name:        "scrmux_list_devices",
		Description: "List known devices (Android, Linux, Rockchip HDMI-RX, GameStream) with availability, pairing, and streaming state. Use a device's remote_uuid with 'scrmux_start_session'. Call this first when no session is active (may take a few seconds to probe hosts).",
		InputSchema: emptyInputSchema,
	}, func(ctx context.Context, req *mcp.CallToolRequest, args struct{}) (*mcp.CallToolResult, DevicesOutput, error) {
		return nil, DevicesOutput{Devices: m.manager.ListDevices()}, nil
	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "scrmux_list_sessions",
		Description: "List active control sessions with their remote_uuid and session_id. Pass these IDs via 'session_ids' in input and screenshot tools to target specific sessions.",
		InputSchema: emptyInputSchema,
	}, func(ctx context.Context, req *mcp.CallToolRequest, args struct{}) (*mcp.CallToolResult, SessionsOutput, error) {
		return nil, SessionsOutput{Sessions: m.manager.ListOwnedSessions()}, nil
	})

	addAction(m, "scrmux_start_session",
		"Start a control session for a device by its remote_uuid (from 'scrmux_list_devices'). Replaces any existing session for the same device. Required before taking screenshots or sending input; fails if the device is offline or unpaired. You should always set 'need_screenshot' to true unless you explicitly do not need to use the screenshot method.",
		func(ctx context.Context, a StartSessionArgs) (string, error) {
			log.Printf("Starting session for remote UUID: %s, need screenshot: %v", a.RemoteUUID, a.NeedScreenshot)
			sessionID, err := m.manager.StartSession(a.RemoteUUID, a.NeedScreenshot)
			if err != nil {
				return "", err
			}
			return "Session started for " + a.RemoteUUID + " with session ID " + sessionID + ".", nil
		})

	addAction(m, "scrmux_stop_session",
		"Stop the control session for a device by its remote_uuid and release the connection.",
		func(ctx context.Context, a RemoteArgs) (string, error) {
			if err := m.manager.StopSessionByRemoteUUID(a.RemoteUUID); err != nil {
				return "", err
			}
			return "Session stopped for " + a.RemoteUUID + ".", nil
		})

	addAction(m, "scrmux_stop_all_sessions",
		"Stop every active control session. Call this when the task is finished.",
		func(ctx context.Context, a struct{}) (string, error) {
			if err := m.manager.StopAllSessions(); err != nil {
				return "", err
			}
			return "All sessions stopped.", nil
		})

	addAction(m, "scrmux_wait",
		"Wait/sleep for a specified duration (max 10000ms) without performing any input. Useful for letting animations settle, waiting out countdowns, or pausing during long app loads before calling 'scrmux_screenshot'.",
		func(ctx context.Context, a Wait) (string, error) {
			if a.WaitMs == 0 || a.WaitMs > maxIdleMs {
				return "", fmt.Errorf("wait_ms %d must be between 1 and %d; call 'scrmux_wait' multiple times for longer waits", a.WaitMs, maxIdleMs)
			}
			if err := sleepCtx(ctx, a.WaitMs); err != nil {
				return "", err
			}
			return fmt.Sprintf("Waited %dms.", a.WaitMs), nil
		})

	type screenshotArgs struct {
		Grid       bool     `json:"grid,omitempty" jsonschema:"Overlay a 10x10 coordinate reference grid (lines every 100 units, labeled 100-900 in 0-1000 space; X left-to-right, Y top-to-bottom). Set to true when estimating precise click/touch coordinates; leave false for a clean view when reading small text or verifying results."`
		SessionIDs []string `json:"session_ids,omitempty" jsonschema:"Target session ID(s) to capture."`
	}

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name: "scrmux_screenshot",
		Description: "Capture the live screen of a session as a JPEG image in a normalized 0-1000 coordinate space (top-left is 0,0; bottom-right is 1000,1000). " +
			"Set 'grid' to true to overlay a labeled 10x10 reference grid (every 100 units) for accurate click/touch targeting, or keep it false for an unobstructed view. " +
			"Unavailable when 'need_screenshot' is set to false during 'scrmux_start_session'. " +
			"Call this before acting to inspect the UI, and after actions to verify results. " +
			"May return 'no keyframe received yet' immediately after 'scrmux_start_session'—use 'scrmux_idr_request' and retry after a brief pause. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, args screenshotArgs) (*mcp.CallToolResult, any, error) {
		jpegBytes, err := m.manager.Capture(args.Grid, args.SessionIDs...)
		if err != nil {
			return nil, nil, err
		}

		hint := "Current screen captured (normalized coordinate space: 0-1000; top-left is 0,0, bottom-right is 1000,1000)."
		if args.Grid {
			hint = "Current screen captured with a 0-1000 coordinate grid: major solid cyan lines every 100 units, minor dashed lines every 50 units, edge labels (100-900) on top/left, and center intersection labels (x,y) at multiples of 200. Interpolate between grid lines to calculate click/touch coordinates."
		}

		return &mcp.CallToolResult{
			Content: []mcp.Content{
				&mcp.TextContent{Text: hint},
				&mcp.ImageContent{Data: jpegBytes, MIMEType: "image/jpeg"},
			},
		}, nil, nil
	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "scrmux_idr_request",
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

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "scrmux_tap",
		Description: "Tap (or long-press when duration_ms > 0) a point on touch screens using normalized coordinates (0-1000), optionally wait wait_ms milliseconds, and capture the screen when capture=true. For desktop hosts (GameStream/Wolf/Linux), prefer 'scrmux_click'. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, a TouchWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		capped := false
		if a.WaitMs > maxWaitCaptureMs {
			a.WaitMs = maxWaitCaptureMs
			capped = true
		}
		if a.DurationMs > 0 {
			dur := a.DurationMs
			if dur > maxDurationMs {
				dur = maxDurationMs
			}
			if err := m.manager.FingerPressThenRelease(norm1000To65535(a.X), norm1000To65535(a.Y), dur, a.SessionIDs...); err != nil {
				return nil, nil, err
			}
		} else {
			if err := m.manager.TouchOnce(norm1000To65535(a.X), norm1000To65535(a.Y), a.SessionIDs...); err != nil {
				return nil, nil, err
			}
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		msg := fmt.Sprintf("Tapped at (%d, %d) and waited %dms.", a.X, a.Y, a.WaitMs)
		if capped {
			msg = fmt.Sprintf("Tapped at (%d, %d) and waited %dms (capped at max %dms; use 'scrmux_wait' for longer waits).", a.X, a.Y, a.WaitMs, maxWaitCaptureMs)
		}
		res, err := m.captureResult(a.SessionIDs, msg, a.Capture)
		return res, nil, err
	})

	addAction(m, "scrmux_slide",
		"Swipe or scroll smoothly from (x1, y1) to (x2, y2) in normalized coordinates (0-1000) at a fixed 100Hz polling rate. To scroll DOWN a page (reveal lower content), swipe UP (e.g. y1=800 to y2=200); to move to the next page on the right, swipe LEFT (x1=800 to x2=200). "+sessionIDDesc,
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
			err := m.manager.Slide(norm1000To65535(a.X1), norm1000To65535(a.Y1), norm1000To65535(a.X2), norm1000To65535(a.Y2), dur, a.SessionIDs...)
			if capped {
				return fmt.Sprintf("Swiped from (%d, %d) to (%d, %d) in %dms (capped at max %dms; combine 'scrmux_finger_on', 'scrmux_finger_move', and 'scrmux_finger_off' for longer swipes).", a.X1, a.Y1, a.X2, a.Y2, dur, maxDurationMs), err
			}
			return fmt.Sprintf("Swiped from (%d, %d) to (%d, %d) in %dms.", a.X1, a.Y1, a.X2, a.Y2, dur), err
		})

	addAction(m, "scrmux_finger_on",
		"Touch down at normalized coordinates (0-1000) without releasing. Only use for multi-segment gestures combined with 'scrmux_finger_move' and 'scrmux_finger_off'; prefer 'scrmux_slide' or 'scrmux_drag' for standard drags. "+sessionIDDesc,
		func(ctx context.Context, a PointArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			err := m.manager.FingerOn(norm1000To65535(a.X), norm1000To65535(a.Y), a.SessionIDs...)
			return fmt.Sprintf("Finger placed at (%d, %d).", a.X, a.Y), err
		})

	addAction(m, "scrmux_finger_move",
		"Move an active touch smoothly to (x2, y2) in normalized coordinates (0-1000) without releasing. If 'scrmux_finger_on' is active, continues from the current held finger position; otherwise interpolates from (x1, y1). Follow with 'scrmux_finger_off' to finish. "+sessionIDDesc,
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
			err := m.manager.FingerMove(norm1000To65535(a.X1), norm1000To65535(a.Y1), norm1000To65535(a.X2), norm1000To65535(a.Y2), dur, a.SessionIDs...)
			if capped {
				return fmt.Sprintf("Finger moved to (%d, %d) in %dms (capped at max %dms).", a.X2, a.Y2, dur, maxDurationMs), err
			}
			return fmt.Sprintf("Finger moved to (%d, %d) in %dms.", a.X2, a.Y2, dur), err
		})

	addAction(m, "scrmux_finger_off",
		"Lift the finger at its current tracked position to finish a multi-step gesture started with 'scrmux_finger_on'. "+sessionIDDesc,
		func(ctx context.Context, a Sessions) (string, error) {
			err := m.manager.FingerOff(a.SessionIDs...)
			return "Finger released.", err
		})

	addAction(m, "scrmux_drag",
		"Drag smoothly from (x1, y1) to (x2, y2) in normalized coordinates (0-1000) at a fixed 100Hz polling rate (works on both Android touch and desktop mouse). Set release=false to keep holding so you can inspect a screenshot, call 'scrmux_drag' again to micro-adjust from the current held position, and finish with 'scrmux_drag_release' (auto-releases after 15s if left held). "+sessionIDDesc,
		func(ctx context.Context, a DragArgs) (string, error) {
			if err := validateCoords(a.X1, a.Y1, a.X2, a.Y2); err != nil {
				return "", err
			}
			holdMs := a.HoldMs
			if holdMs > maxDurationMs {
				holdMs = maxDurationMs
			}
			dur := defaultDuration(a.DurationMs, 300)
			if dur > maxDurationMs {
				dur = maxDurationMs
			}
			settleMs := a.SettleMs
			if settleMs > maxDurationMs {
				settleMs = maxDurationMs
			}
			err := m.manager.Drag(norm1000To65535(a.X1), norm1000To65535(a.Y1), norm1000To65535(a.X2), norm1000To65535(a.Y2), holdMs, dur, settleMs, a.Release, a.SessionIDs...)
			return fmt.Sprintf("Dragged from (%d, %d) to (%d, %d) in %dms (release: %v).", a.X1, a.Y1, a.X2, a.Y2, dur, a.Release), err
		})

	addAction(m, "scrmux_drag_release",
		"Release an active drag gesture at its current held position. Use after calling 'scrmux_drag' with release=false. "+sessionIDDesc,
		func(ctx context.Context, a Sessions) (string, error) {
			err := m.manager.DragRelease(a.SessionIDs...)
			return "Drag released.", err
		})

	addAction(m, "scrmux_curve",
		"Draw a continuous stroke along a curved or multi-segment path (e.g. sketching, signatures, pattern unlock, curved gestures). Prefer this over drag/slide whenever the path has turns or curves. Leave duration_ms unset or 0 to auto-scale speed to path length. Supports Android touch and desktop mouse. "+sessionIDDesc, func(ctx context.Context, a CurveArgs) (string, error) {
			pts := make([]nexus.Point, len(a.Points))
			for i, p := range a.Points {
				if p.X > 1000 || p.Y > 1000 {
					return "", fmt.Errorf("points[%d] (%d,%d) is outside 0-1000", i, p.X, p.Y)
				}
				x := norm1000To65535(p.X)

				y := norm1000To65535(p.Y)
				pts[i] = nexus.Point{X: x, Y: y}
			}
			release := true
			if a.Release != nil {
				release = *a.Release
			}

			err := m.manager.Curve(pts, a.Mode, a.HoldMs, a.DurationMs, a.SettleMs, release, a.SessionIDs...)
			return "Curve executed.", err
		})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "scrmux_click",
		Description: "Move the pointer to normalized coordinates (0-1000), click a mouse button (left by default, or right/middle), optionally wait wait_ms milliseconds, and capture the screen when capture=true. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, a MouseClickWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		capped := false
		if a.WaitMs > maxWaitCaptureMs {
			a.WaitMs = maxWaitCaptureMs
			capped = true
		}
		buttons, err := parseButton(a.Button)
		if err != nil {
			return nil, nil, err
		}
		if err := m.manager.AbsClick(norm1000To65535(a.X), norm1000To65535(a.Y), buttons, a.SessionIDs...); err != nil {
			return nil, nil, err
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		msg := fmt.Sprintf("Clicked at (%d, %d) and waited %dms.", a.X, a.Y, a.WaitMs)
		if capped {
			msg = fmt.Sprintf("Clicked at (%d, %d) and waited %dms (capped at max %dms; use 'scrmux_wait' for longer waits).", a.X, a.Y, a.WaitMs, maxWaitCaptureMs)
		}
		res, err := m.captureResult(a.SessionIDs, msg, a.Capture)
		return res, nil, err
	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "scrmux_doubleclick",
		Description: "Move the pointer to normalized coordinates (0-1000), double-click the left mouse button, optionally wait wait_ms milliseconds, and capture the screen when capture=true. " + singleSessionDesc,
	}, func(ctx context.Context, req *mcp.CallToolRequest, a MouseDoubleClickWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		capped := false
		if a.WaitMs > maxWaitCaptureMs {
			a.WaitMs = maxWaitCaptureMs
			capped = true
		}
		if err := m.manager.AbsDoubleClick(norm1000To65535(a.X), norm1000To65535(a.Y), 0, a.SessionIDs...); err != nil {
			return nil, nil, err
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		msg := fmt.Sprintf("Double-clicked at (%d, %d) and waited %dms.", a.X, a.Y, a.WaitMs)
		if capped {
			msg = fmt.Sprintf("Double-clicked at (%d, %d) and waited %dms (capped at max %dms; use 'scrmux_wait' for longer waits).", a.X, a.Y, a.WaitMs, maxWaitCaptureMs)
		}
		res, err := m.captureResult(a.SessionIDs, msg, a.Capture)
		return res, nil, err
	})

	addAction(m, "scrmux_mouse_move",
		"Move the mouse pointer to normalized coordinates (0-1000) without clicking, useful for hover menus and tooltips on desktop devices (no effect on Android). "+sessionIDDesc,
		func(ctx context.Context, a PointArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			err := m.manager.AbsMove(norm1000To65535(a.X), norm1000To65535(a.Y), a.SessionIDs...)
			return fmt.Sprintf("Pointer moved to (%d, %d).", a.X, a.Y), err
		})

	addAction(m, "scrmux_mouse_release",
		"Release the mouse left button on desktop devices (GameStream/Wolf, Linux). "+sessionIDDesc,
		func(ctx context.Context, a Sessions) (string, error) {
			err := m.manager.MouseRelease(a.SessionIDs...)
			return "Mouse button released.", err
		})

	addAction(m, "scrmux_scroll",
		"Scroll the mouse wheel on desktop devices (GameStream/Wolf, Linux). Optionally pass x and y to point at the area to scroll first. On Android use 'scrmux_slide' instead. "+sessionIDDesc,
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
			if a.X != 0 || a.Y != 0 {
				if err := validateCoords(a.X, a.Y); err != nil {
					return "", err
				}
				if err := m.manager.AbsMove(norm1000To65535(a.X), norm1000To65535(a.Y), a.SessionIDs...); err != nil {
					return "", err
				}
				if err := sleepCtx(ctx, 50); err != nil {
					return "", err
				}
			}

			if err := m.manager.RelativeMouseWheel(dx, dy, a.SessionIDs...); err != nil {
				return "", err
			}
			return fmt.Sprintf("Scrolled %s (axis: dx=%d, dy=%d).", a.Direction, dx, dy), nil
		})

	addAction(m, "scrmux_relative_mouse",
		"Relative mouse control for desktop environments where the pointer is captured (games, remote-desktop apps, 3D viewports) and absolute coordinates fail: action=move shifts by dx,dy pixels; action=click clicks at the current position. "+sessionIDDesc,
		func(ctx context.Context, a RelativeMouseArgs) (string, error) {
			if err := validateDelta(a.DX, a.DY); err != nil {
				return "", err
			}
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
				return "", fmt.Errorf("unknown action %q, expected move or click", a.Action)
			}
			return "Relative mouse " + strings.ToLower(a.Action) + " done.", err
		})

	addAction(m, "scrmux_relative_mouse_drag",
		"Relative mouse drag for desktop environments where the pointer is captured (games, 3D camera rotation, remote-desktop apps). Smoothly shifts by dx,dy pixels over duration_ms at a fixed 100Hz polling rate. Android does not support relative mouse drag. "+sessionIDDesc,
		func(ctx context.Context, a RelativeMouseDragArgs) (string, error) {
			if err := validateDelta32(a.DX, a.DY); err != nil {
				return "", err
			}
			holdMs := a.HoldMs
			if holdMs > maxDurationMs {
				holdMs = maxDurationMs
			}
			dur := defaultDuration(a.DurationMs, 300)
			if dur > maxDurationMs {
				dur = maxDurationMs
			}
			settleMs := a.SettleMs
			if settleMs > maxDurationMs {
				settleMs = maxDurationMs
			}
			err := m.manager.RelativeMouseDrag(int32(a.DX), int32(a.DY), holdMs, dur, settleMs, a.Release, a.SessionIDs...)
			return fmt.Sprintf("Relative mouse dragged by (%d, %d) in %dms (release: %v).", a.DX, a.DY, dur, a.Release), err
		})

	addAction(m, "scrmux_key",
		"Press a keyboard key with optional modifiers and release flag (set release=false to hold, then call 'scrmux_key_release'). "+sessionIDDesc,
		func(ctx context.Context, a KeyArgs) (string, error) {
			err := m.manager.Key(a.Key, a.Modifiers, a.Release, a.SessionIDs...)
			return fmt.Sprintf("Key %s pressed (release: %v).", a.Key, a.Release), err
		})

	addAction(m, "scrmux_key_release",
		"Release a previously held keyboard key. "+sessionIDDesc,
		func(ctx context.Context, a KeyReleaseArgs) (string, error) {
			err := m.manager.KeyRelease(a.Key, a.Modifiers, a.SessionIDs...)
			return fmt.Sprintf("Key %s released.", a.Key), err
		})

	addAction(m, "scrmux_key_android_key_code",
		"Press a key by Android key code with optional modifiers and release flag (set release=false to hold, then call 'scrmux_key_android_key_code_release') (e.g., 3 for Home, 4 for Back). Also works on non-Android devices mapped via scrcpy/driver keycodes. "+sessionIDDesc,
		func(ctx context.Context, a KeyAndroidKeyCodeArgs) (string, error) {
			err := m.manager.KeyAndroidKeyCode(a.AndroidKeyCode, a.Modifiers, a.Release, a.SessionIDs...)
			return fmt.Sprintf("Android key code %d pressed (release: %v).", a.AndroidKeyCode, a.Release), err
		})

	addAction(m, "scrmux_key_android_key_code_release",
		"Release a previously held key by Android key code. "+sessionIDDesc,
		func(ctx context.Context, a KeyAndroidKeyCodeReleaseArgs) (string, error) {
			err := m.manager.KeyAndroidKeyCodeRelease(a.AndroidKeyCode, a.Modifiers, a.SessionIDs...)
			return fmt.Sprintf("Android key code %d released.", a.AndroidKeyCode), err
		})

	addAction(m, "scrmux_input_text",
		"Type text into the currently focused input field (tap or click the field first). Android text injection may not support all Unicode characters—verify with a screenshot. On GameStream hosts, text is typed as US-layout keystrokes (printable ASCII, newline, and tab only; ensure an English IME is active). "+sessionIDDesc,
		func(ctx context.Context, a InputTextArgs) (string, error) {
			err := m.manager.Text(a.Text, a.SessionIDs...)
			return "Text input sent; verify the result on screen.", err
		})

	addAction(m, "scrmux_set_clipboard",
		"Set the clipboard content with optional paste flag. Useful for inputting non-ASCII/Unicode text (like Chinese) on Android where 'scrmux_input_text' may fail. Only works on Android. "+sessionIDDesc,
		func(ctx context.Context, a SetClipboardArgs) (string, error) {
			err := m.manager.SetClipboard(a.Text, a.Paste, a.SessionIDs...)
			return fmt.Sprintf("Clipboard set (paste: %v).", a.Paste), err
		})

	m.HttpHandler = mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		return m.mcpServer
	}, &mcp.StreamableHTTPOptions{
		Stateless:                  true,
		DisableLocalhostProtection: true,
		JSONResponse:               true,
	})
}
