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
1. Call 'list_devices' to find devices, then 'start_session' with a device's remote_uuid. Use 'list_sessions' to see active sessions and their session_id values. Call 'stop_session' or 'stop_all_sessions' when finished.
2. Input tools accept an optional 'session_id'. Omit it when exactly one session is active; with several sessions you must pass a session_id, or pass "all" to broadcast the action to every active session. 'screenshot' needs a single session.
3. ALWAYS call 'screenshot' first to inspect the current screen if the last action has no screenshot returned or you are unsure of the current state.
4. All coordinates use a normalized 0-1000 integer grid: (0, 0) is the top-left corner, (1000, 1000) is the bottom-right corner, and (500, 500) is the screen center. Aim at the visual center of the target.
5. After each action, call 'screenshot' again to verify the result before the next step if this action did not return a screenshot.
6. To enter text, tap the input field first, then use 'input_text'. Text injection depends on the device and may not support all characters.
7. Key codes are Android key codes (for example 4 Back, 3 Home, 66 Enter, 187 Recent apps). Desktop GameStream devices support only mapped keys; 'input_text' works there for printable ASCII only (typed as keystrokes).
8. Some GameStream hosts (for example the Wolf main container / its launcher UI) ignore touch input and can only be navigated with the keyboard. If 'tap' has no visible effect on a GameStream device, try 'mouse_click' first; if that also fails, do not keep retrying it: navigate with 'press_key' using arrow/DPAD keys (19 Up, 20 Down, 21 Left, 22 Right), 66 Enter to confirm and 4 Back to cancel, and screenshot after each key.
9. Desktop devices (GameStream, Linux) are driven with the mouse: 'mouse_click' (left/right/middle), 'mouse_doubleclick', 'mouse_move' (hover), 'mouse_drag', 'scroll'. Use 'relative_mouse' only when the pointer is captured by a game or remote-desktop window. On Android these map to touch where possible; use 'slide' to scroll.`,
	})

	m := &MCPManager{
		mcpServer: mcpServer,
		manager:   NewManager(n),
	}
	m.InitTools()

	return m
}
