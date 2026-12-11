package webservice

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http/httptest"
	"scrmux/consts"
	"scrmux/nexus"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

func TestSharedWebSocketAuthentication(t *testing.T) {
	gin.SetMode(gin.TestMode)
	n := nexus.NewNexus(0)
	manager := &ShareManager{grants: make(map[string]*ShareGrant)}
	wm := &WebMaster{Nexus: n, ShareManager: manager}
	router := gin.New()
	router.GET("/shared/screen/ws", wm.handleSharedScreenWS)
	server := httptest.NewServer(router)
	defer server.Close()

	newSession := func(userID string) *nexus.ViewSession {
		t.Helper()
		session, err := n.NewViewSession(userID, nexus.PERMISSION_VIEW, "h264", false)
		if err != nil {
			t.Fatal(err)
		}
		if err := session.ConnectToNexus(n, nexus.ConnectionConfig{Protocol: consts.PROTOCOL_TYPE_WEBTRANSPORT}, nil); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { n.CloseViewSession(session.SessionID) })
		return session
	}

	master := newSession("master")
	token := "token+/test"
	hash := sha256.Sum256([]byte(token))
	viewer := newSession("share:" + hex.EncodeToString(hash[:]))
	other := newSession("other")
	manager.addGrant(&ShareGrant{token_hash: token, master_session_id: master.SessionID, expires_at: time.Now().Add(time.Hour).Unix()})
	manager.addGrant(&ShareGrant{token_hash: "expired", master_session_id: master.SessionID, expires_at: time.Now().Add(-time.Hour).Unix()})
	manager.addGrant(&ShareGrant{token_hash: "missing-master", master_session_id: "missing", expires_at: time.Now().Add(time.Hour).Unix()})

	cases := []struct {
		name, query, payload, status, message string
	}{
		{"missing token", "", `{}`, "error", "Invalid or expired share"},
		{"query token ignored", "?token=token%2B%2Ftest", `{}`, "error", "Invalid or expired share"},
		{"invalid token", "", `{"token":"wrong"}`, "error", "Invalid or expired share"},
		{"expired token", "", `{"token":"expired"}`, "error", "Invalid or expired share"},
		{"malformed message", "", `{`, "error", "Invalid share authentication"},
		{"missing master", "", `{"token":"missing-master"}`, "error", "Shared stream is no longer available"},
		{"valid signaling token", "", `{"token":"token+/test"}`, "error", "Shared stream is no longer available"},
		{"unknown media session", "?transport_for=missing", `{"token":"token+/test"}`, "error", "View session not found"},
		{"wrong media owner", "?transport_for=" + other.SessionID, `{"token":"token+/test"}`, "error", "User ID mismatch"},
		{"valid media token", "?transport_for=" + viewer.SessionID, `{"token":"token+/test"}`, "complete", "WebSocket transport connection established"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			url := "ws" + strings.TrimPrefix(server.URL, "http") + "/shared/screen/ws" + tc.query
			conn, _, err := websocket.DefaultDialer.Dial(url, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			if err := conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
				t.Fatal(err)
			}
			if err := conn.WriteMessage(websocket.TextMessage, []byte(tc.payload)); err != nil {
				t.Fatal(err)
			}
			var response struct {
				Status  string `json:"status"`
				Message string `json:"message"`
			}
			if err := conn.ReadJSON(&response); err != nil {
				t.Fatal(err)
			}
			if response.Status != tc.status || response.Message != tc.message {
				t.Fatalf("unexpected response: %+v", response)
			}
		})
	}

	t.Run("oversized authentication", func(t *testing.T) {
		url := "ws" + strings.TrimPrefix(server.URL, "http") + "/shared/screen/ws"
		conn, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		if err := conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
			t.Fatal(err)
		}
		if err := conn.WriteJSON(map[string]string{"token": strings.Repeat("x", 4096)}); err != nil {
			t.Fatal(err)
		}
		_, _, err = conn.ReadMessage()
		if !websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
			t.Fatalf("expected message-too-big close, got %v", err)
		}
	})
}
