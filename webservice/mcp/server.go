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
2. Input tools accept an optional 'session_ids'. Omit it when exactly one session is active or broadcast to all active sessions. 'screenshot' needs a single session.
3. ALWAYS call 'screenshot' first to inspect the current screen if the last action has no screenshot returned or you are unsure of the current state.
4. All coordinates use a normalized 0-1000 integer grid: (0, 0) is the top-left corner, (1000, 1000) is the bottom-right corner, and (500, 500) is the screen center. Aim at the visual center of the target.
5. After each action, call 'screenshot' again to verify the result before the next step if this action did not return a screenshot. If you can't get screenshot, do not proceed blindly; ask user for guidance.
6. To enter text, tap the input field first, then use 'input_text'. Text injection depends on the device and may not support all characters.
7. 'input_text' works there for printable ASCII only. You can use 'set_clipboard' to input text even non-ASCII characters if it's Android devices.
8. Some hosts (for example the Wolf main container / its launcher UI) ignore touch input and can only be navigated with the keyboard. If 'tap' has no visible effect, try 'mouse_click' first; if that also fails, do not keep retrying it: navigate with 'press_key' using arrow/DPAD keys.
9. Desktop devices (GameStream, Linux) are driven with the mouse: 'click', 'doubleclick', 'mouse_move' (hover), 'mouse_release', 'drag', 'scroll'. Use 'relative_mouse' or 'relative_mouse_drag' only when the pointer is captured by a game or remote-desktop window. On Android these map to touch where possible; use 'slide' to scroll.`,
	})

	m := &MCPManager{
		mcpServer: mcpServer,
		manager:   NewManager(n),
	}
	m.InitTools()

	return m
}
