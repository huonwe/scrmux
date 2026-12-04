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
	"github.com/pion/webrtc/v5"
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

func TestWebSocketAV1KeyframeFlag(t *testing.T) {
	connections := make(chan *websocket.Conn, 1)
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
	client, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	_ = client.SetReadDeadline(time.Now().Add(5 * time.Second))
	session := &ViewSession{
		Permission:       PERMISSION_READ,
		ConnectionConfig: ConnectionConfig{Protocol: consts.PROTOCOL_TYPE_WEBSOCKET, VideoCodec: consts.CODEC_TYPE_AV1},
		WSConnTransport:  <-connections,
		cacheVideoCh:     make(chan sdriver.AVBox, 2),
		cacheAudioCh:     make(chan sdriver.AVBox, 2),
		cacheMsgCh:       make(chan sdriver.Event, 2),
		done:             make(chan struct{}),
		ShouldStart:      true,
	}
	pumpDone := make(chan struct{})
	go func() { session.PushingAVM(); close(pumpDone) }()
	defer func() { close(session.done); <-pumpDone }()
	for _, key := range []bool{true, false} {
		session.cacheVideoCh <- sdriver.AVBox{Data: []byte{0x32, 1, 0x12}, IsKeyFrame: key}
		_, frame, err := client.ReadMessage()
		if err != nil || len(frame) != 13 || (frame[1] == 1) != key {
			t.Fatalf("key=%v: frame %x, error %v", key, frame, err)
		}
	}
}

func TestAV1WebRTCNegotiationAndPacketization(t *testing.T) {
	_, err := createPeerConnection(ConnectionConfig{
		VideoCodec: consts.CODEC_TYPE_AV1,
		Extra:      map[string]string{"sdp": "a=rtpmap:96 H264/90000"},
	})
	if err == nil || !strings.Contains(err.Error(), "does not offer AV1") {
		t.Fatalf("expected missing AV1 error, got %v", err)
	}
	packetizer, err := GeneratePacketizer(1200, consts.CODEC_TYPE_AV1)
	if err != nil {
		t.Fatal(err)
	}
	// A size-delimited frame OBU in the low-overhead AV1 bitstream format.
	packets := packetizer.Packetize([]byte{0x32, 0x02, 0xaa, 0xbb}, 0)
	if len(packets) == 0 || !bytes.Contains(packets[0].Payload, []byte{0xaa, 0xbb}) {
		t.Fatalf("AV1 OBU was not packetized: %+v", packets)
	}

	client, err := webrtc.NewAPI(webrtc.WithMediaEngine(createMediaEngine([]string{webrtc.MimeTypeAV1, webrtc.MimeTypeOpus}))).NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if _, err := client.AddTransceiverFromKind(webrtc.RTPCodecTypeVideo, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly}); err != nil {
		t.Fatal(err)
	}
	if _, err := client.AddTransceiverFromKind(webrtc.RTPCodecTypeAudio, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly}); err != nil {
		t.Fatal(err)
	}
	offer, err := client.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := client.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	server, err := createPeerConnection(ConnectionConfig{
		VideoCodec: consts.CODEC_TYPE_AV1,
		AudioCodec: consts.CODEC_TYPE_OPUS,
		Extra:      map[string]string{"sdp": offer.SDP},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	video, audio := createAVTrack(webrtc.MimeTypeAV1, false)
	if _, err := server.AddTrack(video); err != nil {
		t.Fatal(err)
	}
	if _, err := server.AddTrack(audio); err != nil {
		t.Fatal(err)
	}
	if err := server.SetRemoteDescription(offer); err != nil {
		t.Fatal(err)
	}
	answer, err := server.CreateAnswer(nil)
	if err != nil || !strings.Contains(strings.ToLower(answer.SDP), "av1/90000") {
		t.Fatalf("AV1 answer missing: %v", err)
	}
	if err := server.SetLocalDescription(answer); err != nil {
		t.Fatal(err)
	}
	if err := client.SetRemoteDescription(answer); err != nil {
		t.Fatal(err)
	}
}
