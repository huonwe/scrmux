package scrmcp

import (
	"context"
	"errors"
	"scrmux/nexus"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func connectTestClient(t *testing.T, m *MCPManager) *mcp.ClientSession {
	t.Helper()
	ctx := context.Background()
	clientTransport, serverTransport := mcp.NewInMemoryTransports()
	server, err := m.mcpServer.Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Close() })
	client, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { client.Close() })
	return client
}

func TestToolsRegisteredAndReportErrors(t *testing.T) {
	ctx := context.Background()
	client := connectTestClient(t, NewMCPServer(nexus.NewNexus(1200)))

	listed, err := client.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, tool := range listed.Tools {
		names[tool.Name] = true
	}
	for _, name := range []string{"list_devices", "list_sessions", "start_session", "stop_session", "stop_all_sessions",
		"screenshot", "tap", "long_press", "slide", "mouse_click", "mouse_move", "mouse_drag", "scroll", "relative_mouse", "press_key", "hold_key", "input_text"} {
		if !names[name] {
			t.Errorf("tool %s is not registered", name)
		}
	}

	for _, tc := range []struct {
		name string
		args any
	}{
		{"screenshot", SessionArgs{}},
		{"tap", TouchArgs{X: 1, Y: 2}},
		{"tap", TouchArgs{X: 1, Y: 2, SessionID: "all"}},
		{"long_press", LongPressArgs{X: 1, Y: 2}},
		{"slide", SlideArgs{X1: 1, Y1: 2, X2: 3, Y2: 4}},
		{"mouse_click", MouseClickArgs{X: 1, Y: 2}},
		{"mouse_click", MouseClickArgs{X: 1, Y: 2, Button: "side"}},
		{"mouse_move", MouseMoveArgs{X: 1, Y: 2}},
		{"mouse_drag", MouseDragArgs{X1: 1, Y1: 2, X2: 3, Y2: 4}},
		{"scroll", ScrollArgs{Direction: "down"}},
		{"scroll", ScrollArgs{Direction: "sideways"}},
		{"relative_mouse", RelativeMouseArgs{Action: "move", DX: 5}},
		{"relative_mouse", RelativeMouseArgs{Action: "jump"}},
		{"relative_mouse", RelativeMouseArgs{Action: "move", DX: 70000}},
		{"press_key", PressKeyArgs{Key: 66}},
		{"hold_key", HoldKeyArgs{Key: 66}},
		{"input_text", InputTextArgs{Text: "hello", SessionID: "missing"}},
		{"tap", TouchArgs{X: 1001, Y: 2}},
		{"slide", SlideArgs{Duration: 10001}},
		{"stop_session", RemoteArgs{RemoteUUID: "missing"}},
	} {
		result, err := client.CallTool(ctx, &mcp.CallToolParams{Name: tc.name, Arguments: tc.args})
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}
		if !result.IsError {
			t.Errorf("%s: expected tool error, got %+v", tc.name, result)
		}
	}

	result, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "list_sessions", Arguments: struct{}{}})
	if err != nil || result.IsError {
		t.Fatalf("list_sessions: result=%+v err=%v", result, err)
	}
}

func TestSessionResolution(t *testing.T) {
	n := nexus.NewNexus(1200)
	m := NewManager(n)
	for _, id := range []string{"a", "b"} {
		session, err := n.NewViewSession("test", nexus.PERMISSION_CONTROL, "h264", false)
		if err != nil {
			t.Fatal(err)
		}
		m.ownedSessions[id] = session
	}
	if err := m.TouchOnce(1, 1); !errors.Is(err, ErrAmbiguousSession) {
		t.Fatalf("expected ambiguous error, got %v", err)
	}
	if err := m.TouchOnce(1, 1, "missing"); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("expected not found error, got %v", err)
	}
	// Sessions have no driver bound, so every targeted session reports its own failure.
	if err := m.TextAllOnce("x"); err == nil {
		t.Fatal("expected errors from sessions without a driver")
	}
	if _, err := m.Capture(); !errors.Is(err, ErrAmbiguousSession) {
		t.Fatalf("expected ambiguous capture error, got %v", err)
	}
}
