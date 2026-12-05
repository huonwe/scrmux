package scrmcp

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"scrmux/sdriver"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	allSessions   = "all"
	maxDurationMs = 10000
)

const sessionIDDesc = `Target session ID from 'list_sessions'. Omit when exactly one session is active; use "all" to apply the action to every active session.`

type SessionArgs struct {
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID from 'list_sessions'. Omit when exactly one session is active"`
}

type TouchArgs struct {
	X         uint32 `json:"x" jsonschema:"Normalized X coordinate from 0 (left edge) to 1000 (right edge), targeting the center of the UI element"`
	Y         uint32 `json:"y" jsonschema:"Normalized Y coordinate from 0 (top edge) to 1000 (bottom edge), targeting the center of the UI element"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type TouchWaitThenCaptureArgs struct {
	WaitMs    uint32 `json:"wait_ms" jsonschema:"Wait duration in milliseconds before capturing the screenshot"`
	X         uint32 `json:"x" jsonschema:"Normalized X coordinate from 0 (left edge) to 1000 (right edge), targeting the center of the UI element"`
	Y         uint32 `json:"y" jsonschema:"Normalized Y coordinate from 0 (top edge) to 1000 (bottom edge), targeting the center of the UI element"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID from 'list_sessions'. Omit when exactly one session is active"`
}

type MouseClickArgs struct {
	X         uint32 `json:"x" jsonschema:"Normalized X coordinate (0-1000) of the click target"`
	Y         uint32 `json:"y" jsonschema:"Normalized Y coordinate (0-1000) of the click target"`
	Button    string `json:"button,omitempty" jsonschema:"Mouse button: left (default), right or middle"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type MouseClickWaitThenCaptureArgs struct {
	WaitMs    uint32 `json:"wait_ms" jsonschema:"Wait duration in milliseconds before capturing the screenshot"`
	X         uint32 `json:"x" jsonschema:"Normalized X coordinate (0-1000) of the click target"`
	Y         uint32 `json:"y" jsonschema:"Normalized Y coordinate (0-1000) of the click target"`
	Button    string `json:"button,omitempty" jsonschema:"Mouse button: left (default), right or middle"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID from 'list_sessions'. Omit when exactly one session is active"`
}

type MouseMoveArgs struct {
	X         uint32 `json:"x" jsonschema:"Normalized X coordinate (0-1000) to move the pointer to"`
	Y         uint32 `json:"y" jsonschema:"Normalized Y coordinate (0-1000) to move the pointer to"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type MouseDragArgs struct {
	X1        uint32 `json:"x1" jsonschema:"Start X (0-1000)"`
	Y1        uint32 `json:"y1" jsonschema:"Start Y (0-1000)"`
	X2        uint32 `json:"x2" jsonschema:"End X (0-1000)"`
	Y2        uint32 `json:"y2" jsonschema:"End Y (0-1000)"`
	Button    string `json:"button,omitempty" jsonschema:"Mouse button held during the drag: left (default), right or middle"`
	Duration  uint32 `json:"duration_ms,omitempty" jsonschema:"Drag duration in milliseconds, default 500, max 10000"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type ScrollArgs struct {
	Direction string  `json:"direction" jsonschema:"Scroll direction: up, down, left or right"`
	Amount    int     `json:"amount,omitempty" jsonschema:"Number of wheel notches, default 3, max 50"`
	X         *uint32 `json:"x,omitempty" jsonschema:"Optional X (0-1000) to point at before scrolling, so the right pane/list receives the wheel"`
	Y         *uint32 `json:"y,omitempty" jsonschema:"Optional Y (0-1000) to point at before scrolling; must be given together with x"`
	SessionID string  `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type RelativeMouseArgs struct {
	Action    string `json:"action" jsonschema:"move: shift the pointer by dx,dy pixels; click: click the button at the current pointer; drag: hold the button while shifting by dx,dy"`
	DX        int    `json:"dx,omitempty" jsonschema:"Horizontal pixels, positive is right (move and drag)"`
	DY        int    `json:"dy,omitempty" jsonschema:"Vertical pixels, positive is down (move and drag)"`
	Button    string `json:"button,omitempty" jsonschema:"left (default), right or middle (click and drag)"`
	Duration  uint32 `json:"duration_ms,omitempty" jsonschema:"Drag duration in milliseconds, default 500, max 10000"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type LongPressArgs struct {
	X         uint32 `json:"x" jsonschema:"Normalized X coordinate (0-1000) of the target element"`
	Y         uint32 `json:"y" jsonschema:"Normalized Y coordinate (0-1000) of the target element"`
	Duration  uint32 `json:"duration,omitempty" jsonschema:"Hold duration in milliseconds (default 800, max 10000)"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type SlideArgs struct {
	X1        uint32 `json:"x1" jsonschema:"Starting normalized X coordinate (0-1000)"`
	Y1        uint32 `json:"y1" jsonschema:"Starting normalized Y coordinate (0-1000)"`
	X2        uint32 `json:"x2" jsonschema:"Ending normalized X coordinate (0-1000)"`
	Y2        uint32 `json:"y2" jsonschema:"Ending normalized Y coordinate (0-1000)"`
	Duration  uint32 `json:"duration,omitempty" jsonschema:"Swipe duration in milliseconds (e.g. 300 for normal scroll, 600 for slow drag; default 300, max 10000)"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type InputTextArgs struct {
	Text      string `json:"text" jsonschema:"Text string to type into the currently focused input field"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type PressKeyArgs struct {
	Key       uint32 `json:"key" jsonschema:"System navigation or action key to press. Use Android key codes."`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
}

type HoldKeyArgs struct {
	Key       uint32 `json:"key" jsonschema:"Android key code to hold down"`
	Duration  uint32 `json:"duration,omitempty" jsonschema:"Hold duration in milliseconds (default 300, max 10000)"`
	SessionID string `json:"session_id,omitempty" jsonschema:"Target session ID, omit if only one session is active, or \"all\" for every session"`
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

func validateDuration(ms uint32) error {
	if ms > maxDurationMs {
		return fmt.Errorf("duration %dms exceeds the %dms limit", ms, maxDurationMs)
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

func sessionIDs(sessionID string) ([]string, error) {
	if sessionID == allSessions {
		return nil, errors.New(`screenshot requires a single session; session_id "all" is not supported`)
	}
	if sessionID != "" {
		return []string{sessionID}, nil
	}
	return nil, nil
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

func (m *MCPManager) captureResult(ids []string, msg string) (*mcp.CallToolResult, error) {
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

// route sends an action to one session, the only active session, or all sessions.
func route(sessionID string, one func(ids ...string) error, all func() error) error {
	switch sessionID {
	case "":
		return one()
	case allSessions:
		return all()
	default:
		return one(sessionID)
	}
}

// addAction registers a tool whose handler only returns a status message.
func addAction[A any](m *MCPManager, name, description string, run func(A) (string, error)) {
	mcp.AddTool(m.mcpServer, &mcp.Tool{Name: name, Description: description},
		func(ctx context.Context, req *mcp.CallToolRequest, args A) (*mcp.CallToolResult, any, error) {
			msg, err := run(args)
			if err != nil {
				return nil, nil, err
			}
			return textResult("%s", msg), nil, nil
		})
}

func (m *MCPManager) InitTools() {
	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "list_devices",
		Description: "List known devices (Android, Linux, Rockchip HDMI-RX, GameStream) with availability, pairing and streaming state. Use a device's remote_uuid with 'start_session'. Call this first when no session is active. May take a few seconds because it probes hosts.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args struct{}) (*mcp.CallToolResult, DevicesOutput, error) {
		return nil, DevicesOutput{Devices: m.manager.ListDevices()}, nil
	})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "list_sessions",
		Description: "List active control sessions with their remote_uuid and session_id. The session_id is what input tools accept to choose a target.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args struct{}) (*mcp.CallToolResult, SessionsOutput, error) {
		return nil, SessionsOutput{Sessions: m.manager.ListOwnedSessions()}, nil
	})

	addAction(m, "start_session",
		"Start a control session for a device by its remote_uuid (from 'list_devices'). Replaces an existing session for the same device. Required before screenshot or input. Returns an error if the device is offline or unpaired.",
		func(a RemoteArgs) (string, error) {
			if err := m.manager.StartSession(a.RemoteUUID); err != nil {
				return "", err
			}
			return "Session started for " + a.RemoteUUID + ". Call 'list_sessions' for its session_id and 'screenshot' to see the screen. The first frame may take a few seconds.", nil
		})

	addAction(m, "stop_session",
		"Stop the control session for one device by its remote_uuid and release the connection.",
		func(a RemoteArgs) (string, error) {
			if err := m.manager.StopSession(a.RemoteUUID); err != nil {
				return "", err
			}
			return "Session stopped for " + a.RemoteUUID + ".", nil
		})

	addAction(m, "stop_all_sessions",
		"Stop every active control session. Call this when the task is finished.",
		func(struct{}) (string, error) {
			if err := m.manager.StopAllSessions(); err != nil {
				return "", err
			}
			return "All sessions stopped.", nil
		})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "screenshot",
		Description: "Capture the current live screen of a session and return a JPEG image. Always call this first before deciding where to tap or swipe, and after actions to confirm the result. Fails with 'no keyframe received yet' right after start_session; retry in a few seconds. Needs a single session: pass session_id if several are active.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args SessionArgs) (*mcp.CallToolResult, any, error) {
		var ids []string
		if args.SessionID != "" {
			ids = []string{args.SessionID}
		}
		jpegBytes, err := m.manager.Capture(ids...)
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

	addAction(m, "tap",
		"Tap/click a single point on the screen using normalized coordinates (0-1000). Use this to open apps, click buttons, select items, or focus an input box. "+sessionIDDesc,
		func(a TouchArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			x, y := rawCoord(a.X), rawCoord(a.Y)
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.TouchOnce(x, y, ids...) },
				func() error { return m.manager.TouchAllOnce(x, y) })
			return fmt.Sprintf("Tapped at (%d, %d).", a.X, a.Y), err
		})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "tap_wait_then_screenshot",
		Description: "Tap a single point using normalized coordinates (0-1000), wait for wait_ms milliseconds, then capture and return the live screen JPEG. Useful when tapping triggers an animation or page load. Needs a single session: pass session_id if several are active.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, a TouchWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		if err := validateDuration(a.WaitMs); err != nil {
			return nil, nil, err
		}
		ids, err := sessionIDs(a.SessionID)
		if err != nil {
			return nil, nil, err
		}
		if err := m.manager.TouchOnce(rawCoord(a.X), rawCoord(a.Y), ids...); err != nil {
			return nil, nil, err
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		res, err := m.captureResult(ids, fmt.Sprintf("Tapped at (%d, %d) and waited %dms. Current screen captured (normalized coordinate space: 0-1000).", a.X, a.Y, a.WaitMs))
		return res, nil, err
	})

	addAction(m, "mouse_click",
		"Move the mouse pointer to normalized coordinates (0-1000) and click a mouse button (left by default, or right/middle). Prefer this over 'tap' on desktop GameStream devices (Wolf, Sunshine, PCs) where touch input is ignored; on Android devices it behaves like 'tap' regardless of button. "+sessionIDDesc,
		func(a MouseClickArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			buttons, err := parseButton(a.Button)
			if err != nil {
				return "", err
			}
			x, y := rawCoord(a.X), rawCoord(a.Y)
			err = route(a.SessionID,
				func(ids ...string) error { return m.manager.AbsClick(x, y, buttons, ids...) },
				func() error { return m.manager.AbsClickAll(x, y, buttons) })
			return fmt.Sprintf("Clicked at (%d, %d).", a.X, a.Y), err
		})

	mcp.AddTool(m.mcpServer, &mcp.Tool{
		Name:        "mouse_click_wait_then_screenshot",
		Description: "Move the mouse pointer to normalized coordinates (0-1000), click a mouse button (left by default, or right/middle), wait for wait_ms milliseconds, then capture and return the live screen JPEG. Prefer this over 'tap_wait_then_screenshot' on desktop GameStream devices. Needs a single session: pass session_id if several are active.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, a MouseClickWaitThenCaptureArgs) (*mcp.CallToolResult, any, error) {
		if err := validateCoords(a.X, a.Y); err != nil {
			return nil, nil, err
		}
		if err := validateDuration(a.WaitMs); err != nil {
			return nil, nil, err
		}
		buttons, err := parseButton(a.Button)
		if err != nil {
			return nil, nil, err
		}
		ids, err := sessionIDs(a.SessionID)
		if err != nil {
			return nil, nil, err
		}
		if err := m.manager.AbsClick(rawCoord(a.X), rawCoord(a.Y), buttons, ids...); err != nil {
			return nil, nil, err
		}
		if err := sleepCtx(ctx, a.WaitMs); err != nil {
			return nil, nil, err
		}
		res, err := m.captureResult(ids, fmt.Sprintf("Clicked at (%d, %d) and waited %dms. Current screen captured (normalized coordinate space: 0-1000).", a.X, a.Y, a.WaitMs))
		return res, nil, err
	})

	addAction(m, "mouse_move",
		"Move the mouse pointer to normalized coordinates (0-1000) without clicking. Use it to hover (tooltips, hover menus) on desktop devices. No effect on Android. "+sessionIDDesc,
		func(a MouseMoveArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			x, y := rawCoord(a.X), rawCoord(a.Y)
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.AbsMove(x, y, ids...) },
				func() error { return m.manager.AbsMoveAll(x, y) })
			return fmt.Sprintf("Pointer moved to (%d, %d).", a.X, a.Y), err
		})

	addAction(m, "mouse_drag",
		"Press a mouse button at the start point, drag to the end point (normalized 0-1000) and release. Use it for selecting text, moving windows, sliders, or drag-and-drop on desktop devices. On Android it behaves like 'slide'. "+sessionIDDesc,
		func(a MouseDragArgs) (string, error) {
			if err := validateCoords(a.X1, a.Y1, a.X2, a.Y2); err != nil {
				return "", err
			}
			if err := validateDuration(a.Duration); err != nil {
				return "", err
			}
			buttons, err := parseButton(a.Button)
			if err != nil {
				return "", err
			}
			x1, y1, x2, y2 := rawCoord(a.X1), rawCoord(a.Y1), rawCoord(a.X2), rawCoord(a.Y2)
			err = route(a.SessionID,
				func(ids ...string) error { return m.manager.AbsDrag(x1, y1, x2, y2, buttons, a.Duration, ids...) },
				func() error { return m.manager.AbsDragAll(x1, y1, x2, y2, buttons, a.Duration) })
			return fmt.Sprintf("Dragged from (%d, %d) to (%d, %d).", a.X1, a.Y1, a.X2, a.Y2), err
		})

	addAction(m, "scroll",
		"Scroll the mouse wheel up/down/left/right on desktop devices (GameStream/Wolf, Linux). Optionally pass x and y to point at the area to scroll first. On Android use 'slide' instead (swipe up to scroll down). "+sessionIDDesc,
		func(a ScrollArgs) (string, error) {
			amount := a.Amount
			if amount == 0 {
				amount = 3
			}
			if amount < 0 || amount > 50 {
				return "", fmt.Errorf("amount %d is outside 1-50", a.Amount)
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
			if (a.X == nil) != (a.Y == nil) {
				return "", errors.New("x and y must be given together")
			}
			var x, y uint32
			if a.X != nil {
				if err := validateCoords(*a.X, *a.Y); err != nil {
					return "", err
				}
				x, y = rawCoord(*a.X), rawCoord(*a.Y)
			}
			err := route(a.SessionID,
				func(ids ...string) error {
					if a.X != nil {
						if err := m.manager.AbsMove(x, y, ids...); err != nil {
							return err
						}
					}
					return m.manager.MouseWheel(dx, dy, ids...)
				},
				func() error {
					if a.X != nil {
						if err := m.manager.AbsMoveAll(x, y); err != nil {
							return err
						}
					}
					return m.manager.MouseWheelAll(dx, dy)
				})
			return fmt.Sprintf("Scrolled %s by %d.", strings.ToLower(a.Direction), amount), err
		})

	addAction(m, "relative_mouse",
		"Relative mouse control for desktop devices where the pointer is captured (games, remote-desktop apps, 3D viewports) and absolute coordinates do not work. action=move shifts the pointer by dx,dy pixels; action=click clicks at the current pointer; action=drag holds a button while shifting by dx,dy. Otherwise prefer 'mouse_click' and 'mouse_drag'. "+sessionIDDesc,
		func(a RelativeMouseArgs) (string, error) {
			if err := validateDelta(a.DX, a.DY); err != nil {
				return "", err
			}
			if err := validateDuration(a.Duration); err != nil {
				return "", err
			}
			buttons, err := parseButton(a.Button)
			if err != nil {
				return "", err
			}
			dx, dy := int16(a.DX), int16(a.DY)
			switch strings.ToLower(a.Action) {
			case "move":
				err = route(a.SessionID,
					func(ids ...string) error { return m.manager.RelativeMove(dx, dy, ids...) },
					func() error { return m.manager.RelativeMoveAll(dx, dy) })
			case "click":
				err = route(a.SessionID,
					func(ids ...string) error { return m.manager.RelativeClick(buttons, ids...) },
					func() error { return m.manager.RelativeClickAll(buttons) })
			case "drag":
				err = route(a.SessionID,
					func(ids ...string) error { return m.manager.RelativeDrag(dx, dy, buttons, a.Duration, ids...) },
					func() error { return m.manager.RelativeDragAll(dx, dy, buttons, a.Duration) })
			default:
				return "", fmt.Errorf("unknown action %q, expected move, click or drag", a.Action)
			}
			return "Relative mouse " + strings.ToLower(a.Action) + " done.", err
		})

	addAction(m, "long_press",
		"Press and hold at normalized coordinates (0-1000) for a duration. Useful for context menus, app shortcuts, or text selection. "+sessionIDDesc,
		func(a LongPressArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			dur := defaultDuration(a.Duration, 800)
			if err := validateDuration(dur); err != nil {
				return "", err
			}
			x, y := rawCoord(a.X), rawCoord(a.Y)
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.Press(x, y, dur, ids...) },
				func() error { return m.manager.PressAll(x, y, dur) })
			return fmt.Sprintf("Long pressed at (%d, %d) for %dms.", a.X, a.Y, dur), err
		})

	addAction(m, "slide",
		"Swipe or scroll from (x1, y1) to (x2, y2) in normalized coordinates (0-1000). To scroll DOWN the page (reveal lower content), swipe UP (e.g., y1=800 to y2=200). To go to the next horizontal page on the right, swipe LEFT (x1=800 to x2=200). "+sessionIDDesc,
		func(a SlideArgs) (string, error) {
			if err := validateCoords(a.X1, a.Y1, a.X2, a.Y2); err != nil {
				return "", err
			}
			dur := defaultDuration(a.Duration, 300)
			if err := validateDuration(dur); err != nil {
				return "", err
			}
			x1, y1, x2, y2 := rawCoord(a.X1), rawCoord(a.Y1), rawCoord(a.X2), rawCoord(a.Y2)
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.Slide(x1, y1, x2, y2, dur, ids...) },
				func() error { return m.manager.SlideAll(x1, y1, x2, y2, dur) })
			return fmt.Sprintf("Swiped from (%d, %d) to (%d, %d) in %dms.", a.X1, a.Y1, a.X2, a.Y2, dur), err
		})

	addAction(m, "press_key",
		"Press and release an Android key code, for example 4 (Back), 3 (Home), 66 (Enter), 187 (Recent apps). GameStream desktops support only mapped keys. "+sessionIDDesc,
		func(a PressKeyArgs) (string, error) {
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.KeyOnce(a.Key, ids...) },
				func() error { return m.manager.KeyAllOnce(a.Key) })
			return fmt.Sprintf("Pressed key: %d", a.Key), err
		})

	addAction(m, "hold_key",
		"Hold an Android key code down for a duration, then release it. Use for long-press key actions such as holding Power or Volume. "+sessionIDDesc,
		func(a HoldKeyArgs) (string, error) {
			dur := defaultDuration(a.Duration, 300)
			if err := validateDuration(dur); err != nil {
				return "", err
			}
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.KeyPress(a.Key, dur, ids...) },
				func() error { return m.manager.KeyPressAll(a.Key, dur) })
			return fmt.Sprintf("Held key %d for %dms.", a.Key, dur), err
		})

	addAction(m, "input_text",
		"Type text into the currently focused field. Tap the field first. Android text injection may not support all Unicode characters; check the result with a screenshot. On GameStream devices the text is typed as US-layout key presses: only printable ASCII, newline and tab work, and the target must be focused and use an English input method. "+sessionIDDesc,
		func(a InputTextArgs) (string, error) {
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.TextOnce(a.Text, ids...) },
				func() error { return m.manager.TextAllOnce(a.Text) })
			return "Text input sent; verify the result on screen.", err
		})

	m.HttpHandler = mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		return m.mcpServer
	}, &mcp.StreamableHTTPOptions{
		Stateless:                  true, // 无状态模式，方便水平扩展或短连接调用
		DisableLocalhostProtection: true,
		JSONResponse:               true,
	})
}
