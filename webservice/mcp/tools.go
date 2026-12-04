package scrmcp

import (
	"context"
	"fmt"
	"net/http"
	"scrmux/sdriver"
	"strings"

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

type MouseClickArgs struct {
	X         uint32 `json:"x" jsonschema:"Normalized X coordinate (0-1000) of the click target"`
	Y         uint32 `json:"y" jsonschema:"Normalized Y coordinate (0-1000) of the click target"`
	Button    string `json:"button,omitempty" jsonschema:"Mouse button: left (default), right or middle"`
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

func rawCoord(v uint32) uint32 { return v * 65535 / 1000 }

func defaultDuration(v, def uint32) uint32 {
	if v == 0 {
		return def
	}
	return v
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

	addAction(m, "mouse_click",
		"Move the mouse pointer to normalized coordinates (0-1000) and click a mouse button (left by default, or right/middle). Prefer this over 'tap' on desktop GameStream devices (Wolf, Sunshine, PCs) where touch input is ignored; on Android devices it behaves like 'tap' regardless of button. "+sessionIDDesc,
		func(a MouseClickArgs) (string, error) {
			if err := validateCoords(a.X, a.Y); err != nil {
				return "", err
			}
			var buttons uint32
			switch strings.ToLower(a.Button) {
			case "", "left":
				buttons = sdriver.BUTTON_PRIMARY
			case "right":
				buttons = sdriver.BUTTON_SECONDARY
			case "middle":
				buttons = sdriver.BUTTON_TERTIARY
			default:
				return "", fmt.Errorf("unknown button %q, expected left, right or middle", a.Button)
			}
			x, y := rawCoord(a.X), rawCoord(a.Y)
			err := route(a.SessionID,
				func(ids ...string) error { return m.manager.AbsClick(x, y, buttons, ids...) },
				func() error { return m.manager.AbsClickAll(x, y, buttons) })
			return fmt.Sprintf("Clicked at (%d, %d).", a.X, a.Y), err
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
