package scrmcp

import (
	"scrmux/nexus"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type MCPManager struct {
	mcpServer   *mcp.Server
	HttpHandler *mcp.StreamableHTTPHandler
	manager     *Manager
}

func NewMCPServer(n *nexus.Nexus) *MCPManager {
	mcpServer := mcp.NewServer(&mcp.Implementation{
		Name:    "scrmux",
		Version: "1.0.0",
	}, &mcp.ServerOptions{
		Instructions: `You control remote screens (Android phones or desktops) through scrmux.
Workflow:
1. Call 'scrmux_list_devices' to find devices, then 'scrmux_start_session' with a device's remote_uuid (returns its session_id). Use 'scrmux_list_sessions' to inspect active sessions, and call 'scrmux_stop_session' or 'scrmux_stop_all_sessions' when finished.
2. Most input tools accept an optional 'session_ids' (omit when one session is active, or broadcast to all). Single-session tools ('scrmux_screenshot', 'scrmux_idr_request', 'scrmux_tap', 'scrmux_click', 'scrmux_doubleclick') require a single active session or a 1-element 'session_ids'.
3. Always inspect the screen via 'scrmux_screenshot' before acting if you are unsure of the current UI state, and verify results after each action unless the action already returned a screenshot ('capture=true' on 'scrmux_tap', 'scrmux_click', or 'scrmux_doubleclick'). If screenshots cannot be captured, do not proceed blindly—ask the user for guidance.
4. All screen coordinates use a normalized 0-1000 integer grid: (0, 0) is top-left, (1000, 1000) is bottom-right, and (500, 500) is center. Aim at the visual center of the target.
5. To enter text, focus the input field first, then call 'scrmux_input_text' (printable ASCII only). On Android, use 'scrmux_set_clipboard' (with paste=true) for non-ASCII/Unicode text such as Chinese.
6. Some hosts (such as the Wolf main container or launcher UI) ignore touch input and require mouse or keyboard navigation. If 'scrmux_tap' has no visible effect, try 'scrmux_click' first; if that also fails, navigate with 'scrmux_key' (arrow/Enter keys) or 'scrmux_key_android_key_code'.
7. Touch & drag controls: use 'scrmux_tap' for taps (set duration_ms > 0 for long-press) and 'scrmux_slide' for swipes/scrolling on Android. 'scrmux_drag' works on both Android touch and desktop mouse: set release=false to keep holding while inspecting a screenshot, call 'scrmux_drag' again to micro-adjust from the current held position, and finish with 'scrmux_drag_release' (auto-releases after 15s). For multi-segment touch paths, use 'scrmux_finger_on', 'scrmux_finger_move', and 'scrmux_finger_off'.
8. Desktop controls (GameStream, Linux): use 'scrmux_click', 'scrmux_doubleclick', 'scrmux_mouse_move' (hover), 'scrmux_mouse_release', 'scrmux_drag', and 'scrmux_scroll'. Use 'scrmux_relative_mouse' or 'scrmux_relative_mouse_drag' only when the pointer is captured by a game or 3D viewport.`,
	})

	m := &MCPManager{
		mcpServer: mcpServer,
		manager:   NewManager(n),
	}
	m.InitTools()

	return m
}
