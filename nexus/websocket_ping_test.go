package nexus

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"scrmux/consts"
	"scrmux/sdriver"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestWebSocketPingPong(t *testing.T) {
	serverErrors := make(chan error, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			serverErrors <- err
			return
		}
		defer conn.Close()
		session := &ViewSession{
			ConnectionConfig: ConnectionConfig{Protocol: consts.PROTOCOL_TYPE_WEBSOCKET},
			WSConn:           conn,
			cacheVideoCh:     make(chan sdriver.AVBox),
			cacheAudioCh:     make(chan sdriver.AVBox),
			cacheMsgCh:       make(chan sdriver.Event, 1),
			done:             make(chan struct{}),
			ShouldStart:      true,
		}
		stopped := make(chan struct{})
		go func() {
			defer close(stopped)
			session.PushingAVM()
		}()
		defer func() {
			close(session.done)
			<-stopped
		}()
		_, message, err := conn.ReadMessage()
		if err == nil {
			err = session.handleWebSocketControlMessage(message)
		}
		serverErrors <- err
		if err == nil {
			// Keep the socket open until the client has received the queued pong.
			_, _, _ = conn.ReadMessage()
		}
	}))
	defer server.Close()

	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	ping := []byte{0x66, 0x12, 0x34, 0x56, 0x78}
	if err := conn.WriteMessage(websocket.BinaryMessage, ping); err != nil {
		t.Fatal(err)
	}
	messageType, pong, err := conn.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	if messageType != websocket.BinaryMessage || !bytes.Equal(pong, ping) {
		t.Fatalf("unexpected pong: type=%d data=%x", messageType, pong)
	}
	if err := <-serverErrors; err != nil {
		t.Fatal(err)
	}
}

func TestWebSocketControlPingValidation(t *testing.T) {
	var forwarded []byte
	session := &ViewSession{
		cacheMsgCh: make(chan sdriver.Event, 1),
		done:       make(chan struct{}),
		controlEventHandler: func(message []byte) error {
			forwarded = message
			return nil
		},
	}
	if err := session.handleWebSocketControlMessage([]byte{0x66, 1}); err == nil {
		t.Fatal("malformed ping accepted")
	}
	ping := []byte{0x66, 0, 0, 0, 1}
	if err := session.handleWebSocketControlMessage(ping); err != nil {
		t.Fatal(err)
	}
	if err := session.handleWebSocketControlMessage(ping); err == nil {
		t.Fatal("full pong queue accepted another ping")
	}
	control := []byte{0x01, 0x02}
	if err := session.handleWebSocketControlMessage(control); err != nil || !bytes.Equal(forwarded, control) {
		t.Fatalf("control message was not forwarded: %v", err)
	}
}
