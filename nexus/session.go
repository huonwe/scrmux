package nexus

import (
	"encoding/binary"
	"fmt"
	"log"
	"math"
	"scrmux/consts"
	"scrmux/sdriver"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/rtp"
	"github.com/pion/webrtc/v5"
)

// ViewSession：封装具体传输协议（WebRTC / WS / WT）
type ViewSession struct {
	SessionID        string
	UserID           string
	Permission       Permission
	ConnectionConfig ConnectionConfig
	isMCP            bool
	mcpEventBus      chan sdriver.Event // 用于广播MCP的输入事件
	needScreenshot   bool
	deviceCaps       sdriver.DriverCaps

	useLocalTimestamp bool
	videoTSMapper     *videoTimestampMapper
	audioTSMapper     *audioTimestampMapper

	MasterSessionLock sync.RWMutex
	// 各协议私有字段（WebRTC peerConnection / Track，或 WS/WT Conn）
	// Only used for WebRTC connections, to store the final SDP answer after negotiation.
	FinalSDP2Nexus       string
	videoTrack           *webrtc.TrackLocalStaticRTP
	audioTrack           *webrtc.TrackLocalStaticRTP
	peerConnection       *webrtc.PeerConnection
	audioPacketizer      rtp.Packetizer
	videoPacketizer      rtp.Packetizer
	dataChannelOrdered   *webrtc.DataChannel
	dataChannelUnordered *webrtc.DataChannel

	// For WebSocket connections, to store the connection object
	WSConn       *websocket.Conn
	wsWriteMutex sync.Mutex
	// For Video and Audio transport over WebSocket
	WSConnTransport *websocket.Conn

	// 所有线路公用的回调，用于处理来自前端的控制命令
	inputEventHandler func(event sdriver.Event) error
	inputActionMutex  sync.Mutex

	// 建议内部带一个带缓冲的 sendCh chan AVBox，由独立写协程消费，防止单个慢观众拖垮全局广播
	cacheVideoCh chan sdriver.AVBox // 例如 cap = 64
	cacheAudioCh chan sdriver.AVBox // 例如 cap = 32
	cacheMsgCh   chan sdriver.Event // 例如 cap = 64

	ShouldClose bool
	ShouldStart bool

	mcpStateOnce sync.Once
	mcpState     *mcpCaptureState
	PointerState activePointerState

	done      chan struct{}
	closeOnce sync.Once
}

// WebSocket control ping/pong is 0x66 followed by a four-byte client sequence.
const WebsocketPingType sdriver.EventType = sdriver.EVENT_TYPE_PING_NEXUS

// const AndroidPushFileType sdriver.EventType = 0x67

type websocketPongEvent []byte

func (websocketPongEvent) Type() sdriver.EventType { return WebsocketPingType }

func (v *ViewSession) handleInputMessage(message []byte) error {
	if len(message) == 0 {
		return fmt.Errorf("empty input message")
	}
	if sdriver.EventType(message[0]) == WebsocketPingType {
		if len(message) != 5 {
			return fmt.Errorf("invalid WebSocket ping length: %d", len(message))
		}
		select {
		case <-v.done:
			return fmt.Errorf("WebSocket session is closed")
		case v.cacheMsgCh <- websocketPongEvent(message):
			return nil
		default:
			return fmt.Errorf("WebSocket pong queue is full")
		}
	}
	if v.inputEventHandler == nil {
		return fmt.Errorf("input handler is not available")
	}
	if v.Permission&PERMISSION_INPUT == 0 {
		return nil
	}
	event, err := parseEvent(message)
	if err != nil {
		log.Printf("[nexus] Failed to parse WebSocket control message: %v", err)
		return err
	}
	return v.inputEventHandler(event)
}

func (v *ViewSession) UpdatePermission(newPermission Permission) {
	v.Permission = newPermission
}

func makeWebSocketMediaFrame(kind byte, keyFrame bool, pts uint64, payload []byte) []byte {
	frame := make([]byte, 10+len(payload))
	frame[0] = kind
	if keyFrame {
		frame[1] = 1
	}
	binary.BigEndian.PutUint64(frame[2:10], pts)
	copy(frame[10:], payload)
	return frame
}

func isKeyFrameVideo(payload []byte, codec string) bool {
	if len(payload) == 0 {
		return false
	}

	if codec == consts.CODEC_TYPE_H264 {
		for i := 0; i+4 <= len(payload); {
			naluSize := int(binary.BigEndian.Uint32(payload[i : i+4]))
			i += 4
			if naluSize <= 0 || i+naluSize > len(payload) {
				break
			}
			if payload[i]&0x1f == 5 {
				return true
			}
			i += naluSize
		}
	}

	if codec == consts.CODEC_TYPE_H265 {
		for i := 0; i+4 <= len(payload); {
			naluSize := int(binary.BigEndian.Uint32(payload[i : i+4]))
			i += 4
			if naluSize <= 0 || i+naluSize > len(payload) {
				break
			}
			nalType := (payload[i] >> 1) & 0x3f
			if nalType >= 16 && nalType <= 21 {
				return true
			}
			i += naluSize
		}
	}

	startCodeOffsets := make([]int, 0, 4)
	for i := 0; i+3 < len(payload); i++ {
		if payload[i] == 0 && payload[i+1] == 0 && payload[i+2] == 1 {
			startCodeOffsets = append(startCodeOffsets, i+3)
			i += 2
			continue
		}
		if i+4 <= len(payload) && payload[i] == 0 && payload[i+1] == 0 &&
			payload[i+2] == 0 && payload[i+3] == 1 {
			startCodeOffsets = append(startCodeOffsets, i+4)
			i += 3
		}
	}

	switch codec {
	case consts.CODEC_TYPE_H264:
		for _, offset := range startCodeOffsets {
			if offset < len(payload) && payload[offset]&0x1f == 5 {
				return true
			}
		}
		if len(startCodeOffsets) == 0 && payload[0]&0x1f == 5 {
			return true
		}
	case consts.CODEC_TYPE_H265, "hevc":
		for _, offset := range startCodeOffsets {
			if offset < len(payload) {
				nalType := (payload[offset] >> 1) & 0x3f
				if nalType >= 16 && nalType <= 21 {
					return true
				}
			}
		}
		if len(startCodeOffsets) == 0 && (payload[0]>>1)&0x3f >= 16 &&
			(payload[0]>>1)&0x3f <= 21 {
			return true
		}
	}
	return false
}

// 非阻塞写入：如果某个观众网络极卡导致缓冲区满，直接丢帧保护其他观众
func (v *ViewSession) PushingAVM() {
	if v.cacheVideoCh == nil || v.cacheAudioCh == nil || v.cacheMsgCh == nil {
		log.Printf("[nexus] PushPacket: videoCh or audioCh is nil, reject to pushing")
		return
	}
	if v.Permission&PERMISSION_VIEW == 0 {
		log.Printf("[nexus] ViewSession %s does not have read permission, cannot push AV", v.SessionID)
		return
	}
	if v.isMCP {
		log.Printf("[nexus] ViewSession %s is an MCP session, skipping AV pushing", v.SessionID)
		return
	}
	log.Println("[nexus] ViewSession PushingAVBox started, sessionID:", v.SessionID, "protocol:", v.ConnectionConfig.Protocol)
	if v.ConnectionConfig.Protocol == consts.PROTOCOL_TYPE_WEBSOCKET {
		time_start := time.Now()
		for {
			if !v.ShouldStart {
				if time.Since(time_start) > 5*time.Second {
					log.Printf("[nexus] ViewSession %s waiting to start for too long, exiting", v.SessionID)
					v.Close()
					return
				}
				time.Sleep(100 * time.Millisecond)
				continue
			}
			select {
			case box := <-v.cacheVideoCh:
				frame := makeWebSocketMediaFrame(0, box.IsKeyFrame || isKeyFrameVideo(box.Data, v.ConnectionConfig.VideoCodec), box.PTS, box.Data)
				// log.Printf("[nexus ws] ViewSession %s pushing video frame: PTS=%d, size=%d bytes", v.SessionID, box.PTS, len(box.Data))
				if err := v.WSConnTransport.WriteMessage(websocket.BinaryMessage, frame); err != nil {
					log.Printf("[nexus] ViewSession %s video WriteMessage failed: %v", v.SessionID, err)
					v.Close()
					return
				}
			case box := <-v.cacheAudioCh:
				frame := makeWebSocketMediaFrame(1, false, box.PTS, box.Data)
				if err := v.WSConnTransport.WriteMessage(websocket.BinaryMessage, frame); err != nil {
					log.Printf("[nexus] ViewSession %s audio WriteMessage failed: %v", v.SessionID, err)
					v.Close()
					return
				}
			case event := <-v.cacheMsgCh:
				if err := v.HandleMsg(event); err != nil {
					log.Printf("[nexus] ViewSession %s HandleMsg failed: %v", v.SessionID, err)
				}
			case <-v.done:
				log.Printf("[nexus] ViewSession %s done, exiting PushingBox goroutine", v.SessionID)
				return
			}
		}
	}

	if v.ConnectionConfig.Protocol == consts.PROTOCOL_TYPE_WEBRTC {
		for {
			select {
			case box := <-v.cacheVideoCh:
				ts := v.videoTSMapper.NextTimestamp(box)
				packets := v.videoPacketizer.Packetize(box.Data, 0)
				for _, packet := range packets {
					packet.Timestamp = ts
					_ = v.videoTrack.WriteRTP(packet)
				}
				// nalTypeF := func(payloadBuf byte) byte { return (payloadBuf >> 1) & 0x3F }
				// naltype := nalTypeF(box.Data[0]) // 注意：box.Data 前 4 字节是起始码
				// log.Printf("[nexus] Pushed video frame: PTS=%d, RTP TS=%d, size=%d bytes, NAL type=%d, sessionID=%s", box.PTS, ts, len(box.Data), naltype, v.SessionID)
			case box := <-v.cacheAudioCh:
				// Audio
				ts := v.audioTSMapper.NextTimestamp(box)
				packets := v.audioPacketizer.Packetize(box.Data, 0)
				for _, packet := range packets {
					packet.Timestamp = ts
					_ = v.audioTrack.WriteRTP(packet)
				}
			case event := <-v.cacheMsgCh:
				if err := v.HandleMsg(event); err != nil {
					log.Printf("[nexus] ViewSession %s HandleMsg failed: %v", v.SessionID, err)
				}
			// log.Printf("[nexus] Pushed audio frame: PTS=%d, RTP TS=%d, size=%d bytes", box.PTS, ts, len(box.Data))
			case <-v.done:
				log.Printf("[nexus] ViewSession %s done, exiting PushingBox goroutine", v.SessionID)
				return
			}
		}
	}
}

// Remote -> SDriver -> ViewSession -> Client (WebSocket/WebRTC)
func (v *ViewSession) HandleMsg(event sdriver.Event) error {
	var msg []byte
	eType := event.Type()
	switch eType {

	case WebsocketPingType:
		msg = event.(websocketPongEvent)
	case sdriver.EVENT_TYPE_RESP_REMOTE_RTT:
		msg = make([]byte, 1)
		msg[0] = byte(sdriver.EVENT_TYPE_RESP_REMOTE_RTT)

	case sdriver.EVENT_TYPE_RECEIVE_CLIPBOARD:
		event := event.(sdriver.SampleEvent)
		content := event.GetContent()
		msg = make([]byte, 1+len(content))
		copy(msg[1:], content)
		msg[0] = byte(sdriver.EVENT_TYPE_RECEIVE_CLIPBOARD)
		// if !yield(msg) {
		// 	return
		// }
	case sdriver.EVENT_TYPE_TEXT_MSG:
		event := event.(sdriver.TextMsgEvent)
		content := []byte(event.Msg)
		msg = make([]byte, 1+len(content))
		copy(msg[1:], content)
		msg[0] = byte(sdriver.EVENT_TYPE_TEXT_MSG)
		// if !yield(msg) {
		// 	return
		// }
	case sdriver.EVENT_TYPE_UPDATE_VIDEO_META:
		event := event.(sdriver.UpdateVideoMetaEvent)
		content := make([]byte, 8)
		binary.BigEndian.PutUint32(content[0:4], event.Width)
		binary.BigEndian.PutUint32(content[4:8], event.Height)
		msg = make([]byte, 1+len(content))
		copy(msg[1:], content)
		msg[0] = byte(sdriver.EVENT_TYPE_UPDATE_VIDEO_META)
		// if !yield(msg) {
		// 	return
		// }
	case sdriver.EVENT_TYPE_MCP_INPUT:
		var mcpEvt sdriver.MCPInputEvent
		switch ev := event.(type) {
		case sdriver.MCPInputEvent:
			mcpEvt = ev
		case *sdriver.MCPInputEvent:
			if ev == nil {
				return fmt.Errorf("nil *sdriver.MCPInputEvent")
			}
			mcpEvt = *ev
		default:
			return fmt.Errorf("unexpected type for EVENT_TYPE_MCP_INPUT: %T", event)
		}
		if mcpEvt.RemoteUUID != v.ConnectionConfig.RemoteUUID {
			return nil
		}

		uuidBytes := []byte(mcpEvt.RemoteUUID)
		if len(uuidBytes) > math.MaxUint16 {
			uuidBytes = uuidBytes[:math.MaxUint16]
		}

		const fixedHeaderLen = 39 // 1 (type) + 36 (fixed fields) + 2 (uuid len)
		msg = make([]byte, fixedHeaderLen+len(uuidBytes))

		msg[0] = byte(sdriver.EVENT_TYPE_MCP_INPUT) // 0x80
		msg[1] = byte(mcpEvt.InputType)
		msg[2] = mcpEvt.Action
		binary.BigEndian.PutUint64(msg[3:11], mcpEvt.PointerID)
		binary.BigEndian.PutUint32(msg[11:15], mcpEvt.PosX)
		binary.BigEndian.PutUint32(msg[15:19], mcpEvt.PosY)
		binary.BigEndian.PutUint32(msg[19:23], uint32(mcpEvt.DX))
		binary.BigEndian.PutUint32(msg[23:27], uint32(mcpEvt.DY))
		binary.BigEndian.PutUint16(msg[27:29], mcpEvt.Pressure)
		binary.BigEndian.PutUint32(msg[29:33], mcpEvt.Buttons)
		binary.BigEndian.PutUint32(msg[33:37], mcpEvt.Key)
		binary.BigEndian.PutUint16(msg[37:39], uint16(len(uuidBytes)))
		copy(msg[39:], uuidBytes)

	default:
		return fmt.Errorf("Unhandled event type in HandleMsg: %d", eType)
	}
	// log.Printf("[nexus] Handling message of type: %d", eType)
	switch v.ConnectionConfig.Protocol {
	case consts.PROTOCOL_TYPE_WEBSOCKET:
		v.wsWriteMutex.Lock()
		err := v.WSConn.WriteMessage(websocket.BinaryMessage, msg)
		v.wsWriteMutex.Unlock()
		return err
	case consts.PROTOCOL_TYPE_WEBRTC:
		if v.dataChannelUnordered != nil {
			v.dataChannelUnordered.Send(msg)
		}
	}

	return nil
}

func (v *ViewSession) SetMCP(needScreenshot bool) {
	v.isMCP = true
	v.needScreenshot = needScreenshot
	v.Permission = 0b111
}

func (v *ViewSession) IsMCP() bool {
	return v.isMCP
}

func (v *ViewSession) Close() {
	v.closeOnce.Do(func() {
		if v.WSConn != nil {
			v.wsWriteMutex.Lock()
			_ = v.WSConn.WriteJSON(map[string]string{"msg": "This view session is going to be closed", "status": "closing"})
			v.wsWriteMutex.Unlock()
		}
		close(v.done) // 通知发送协程和 PushAVM 安全退出，不关闭 data channel
		v.ShouldClose = true
		switch v.ConnectionConfig.Protocol {
		case consts.PROTOCOL_TYPE_WEBSOCKET:
			if v.WSConn != nil {
				_ = v.WSConn.Close()
			}
		case consts.PROTOCOL_TYPE_WEBRTC:
			if v.dataChannelUnordered != nil {
				_ = v.dataChannelUnordered.Close()
				_ = v.dataChannelOrdered.Close() // 如果有顺序通道，也关闭
				_ = v.peerConnection.Close()
			}
		}
		v.inputActionMutex.Lock()
		if v.PointerState.timer != nil {
			v.PointerState.timer.Stop()
			v.PointerState.timer = nil
		}
		v.PointerState.active = false
		v.inputActionMutex.Unlock()
	})
}

// Done returns a channel that is closed when the ViewSession is closed.
func (v *ViewSession) Done() <-chan struct{} {
	return v.done
}

func (v *ViewSession) HavePermissionAdvanced() bool {
	return v.Permission&0b001 != 0
}

func (v *ViewSession) HavePermissionInput() bool {
	return v.Permission&0b010 != 0
}

func (v *ViewSession) HavePermissionView() bool {
	return v.Permission&0b100 != 0
}
