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

func TestWebSocketPingKeepsControlAndMediaRunning(t *testing.T) {
	connections := make(chan *websocket.Conn, 2)
	done := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		connections <- conn
		<-done
		_ = conn.Close()
	}))
	defer server.Close()
	defer close(done)

	dial := func() (*websocket.Conn, *websocket.Conn) {
		client, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
		if err != nil {
			t.Fatal(err)
		}
		_ = client.SetReadDeadline(time.Now().Add(5 * time.Second))
		return client, <-connections
	}
	control, serverControl := dial()
	defer control.Close()
	media, serverMedia := dial()
	defer media.Close()
	controlEvents := make(chan []byte, 1)
	session := &ViewSession{
		ConnectionConfig: ConnectionConfig{Protocol: consts.PROTOCOL_TYPE_WEBSOCKET},
		WSConn:           serverControl,
		WSConnTransport:  serverMedia,
		cacheVideoCh:     make(chan sdriver.AVBox, 2),
		cacheAudioCh:     make(chan sdriver.AVBox, 2),
		cacheMsgCh:       make(chan sdriver.Event, 2),
		done:             make(chan struct{}),
		ShouldStart:      true,
		controlEventHandler: func(message []byte) error {
			controlEvents <- message
			return nil
		},
	}
	pumpDone := make(chan struct{})
	go func() { session.PushingAVM(); close(pumpDone) }()
	readerDone := make(chan struct{})
	go func() { session.readWebSocketControlMessages(NewNexus(0)); close(readerDone) }()
	defer func() {
		close(session.done)
		<-pumpDone
		_ = control.Close()
		<-readerDone
	}()

	for _, seq := range []byte{1, 2} {
		ping := []byte{byte(WebsocketPingType), 0, 0, 0, seq}
		if err := control.WriteMessage(websocket.BinaryMessage, ping); err != nil {
			t.Fatal(err)
		}
		kind, pong, err := control.ReadMessage()
		if err != nil || kind != websocket.BinaryMessage || !bytes.Equal(pong, ping) {
			t.Fatalf("ping %d: unexpected pong %x, error %v", seq, pong, err)
		}
		session.cacheVideoCh <- sdriver.AVBox{Data: []byte{seq}, Type: 0}
		kind, frame, err := media.ReadMessage()
		if err != nil || kind != websocket.BinaryMessage || len(frame) != 11 || frame[10] != seq {
			t.Fatalf("ping %d: unexpected video frame %x, error %v", seq, frame, err)
		}
	}

	for _, message := range [][]byte{{}, {byte(WebsocketPingType), 1}, {0x01, 0x02}} {
		if err := control.WriteMessage(websocket.BinaryMessage, message); err != nil {
			t.Fatal(err)
		}
	}
	select {
	case got := <-controlEvents:
		if !bytes.Equal(got, []byte{0x01, 0x02}) {
			t.Fatalf("unexpected control event: %x", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("control event was not received after ping")
	}
}
