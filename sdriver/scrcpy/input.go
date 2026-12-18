package scrcpy

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"scrmux/sdriver"
	"time"
	"unicode/utf8"
)

func (sd *ScrcpyDriver) SendEvent(event sdriver.Event) error {
	switch e := event.(type) {
	case *sdriver.TouchEvent:
		return sd.SendTouchEvent(e)
	case *sdriver.AbsMouseEvent:
		// A click on a touch device is a tap; hovering (a move with no button held) has no touch equivalent.
		if e.Action == sdriver.INPUT_ACTION_MOVE && e.Buttons == 0 {
			return nil
		}
		return sd.SendTouchEvent(&sdriver.TouchEvent{Action: e.Action, PosX: e.PosX, PosY: e.PosY, Pressure: 65535})
	case *sdriver.MouseEvent:
		return sd.SendMouseEvent(e)
	case *sdriver.KeyEvent:
		return sd.SendKeyEvent(e)
	case *sdriver.TextEvent:
		return sd.SendTextEvent(e)
	case sdriver.TextEvent:
		return sd.SendTextEvent(&e)
	case *sdriver.ScrollEvent:
		sd.SendScrollEvent(e)
	case *sdriver.RotateEvent:
		sd.RotateDevice()
	case sdriver.AndroidStartAppEvent:
		sd.SendAndroidStartAppEvent(e)
	case *sdriver.GetClipboardEvent:
		sd.SendGetClipboardEvent(e)
	case *sdriver.SetClipboardEvent:
		sd.SendSetClipboardEvent(e)
	case *sdriver.UHIDCreateEvent:
		sd.SendUHIDCreateEvent(e)
	case *sdriver.UHIDInputEvent:
		sd.SendUHIDInputEvent(e)
	case *sdriver.UHIDDestroyEvent:
		sd.SendUHIDDestroyEvent(e)
	case *sdriver.IDRReqEvent, sdriver.IDRReqEvent:
		// sd.sendCachedKeyFrame()
		sd.RequestIDR(false)
	// case *sdriver.AndroidFilePushEvent:
	// 	sd.SendAndroidFilePushEvent(e)
	case sdriver.RequestRemoteRTTEvent, *sdriver.RequestRemoteRTTEvent:
		// In ADB Reverse mode, we can't directly measure the RTT to the remote device.
		rtt, err := tcpConnRTT(sd.videoConn) // 建议优先读视频流 socket，数据包持续发送，RTT 更新最及时
		if err == nil {
			ms := uint32(rtt.Round(time.Millisecond).Milliseconds())
			if rtt > 0 && ms == 0 {
				ms = 1
			}
			sd.MsgChan <- sdriver.RespRemoteRTTEvent{RTT: ms}
		}

	default:
		log.Printf("ScrcpyDriver: Unhandled event type: %T", event)
	}

	return nil
}

func (da *ScrcpyDriver) SendTouchEvent(e *sdriver.TouchEvent) error {
	if da.controlConn == nil {
		return errors.New("scrcpy control connection is not available")
	}
	// log.Printf("sending touch event ACTION: %v POS: (%v, %v) BUTTONS: %v POINTERID: %v", e.Action, e.PosX, e.PosY, e.Buttons, e.PointerID)
	// log.Printf("current video width height: %vx%v", da.VideoMeta.Width, da.VideoMeta.Height)
	// 1. 预分配一个固定大小的字节切片 (Scrcpy 协议触摸包固定 28 字节)
	// 这里的 buf 可以在对象池(sync.Pool)里复用，进一步减少 GC
	buf := make([]byte, 32)
	if uint8(e.Type()) != TYPE_INJECT_TOUCH_EVENT {
		log.Printf("Mismatch Event Type: %d\n", e.Type())
		return fmt.Errorf("mismatched touch event type: %d", e.Type())
	}
	normX := float64(e.PosX)
	normY := float64(e.PosY)
	// 将 0~65535 还原为当前视频流的真实像素坐标
	realX := uint32(math.Round((normX / 65535.0) * float64(da.mediaMeta.Width)))
	realY := uint32(math.Round((normY / 65535.0) * float64(da.mediaMeta.Height)))
	// 2. 使用 Put 系列函数直接填充内存，速度极快
	buf[0] = byte(e.Type())                                             // Type
	buf[1] = e.Action                                                   // Action
	binary.BigEndian.PutUint64(buf[2:10], e.PointerID)                  // PointerID (8 bytes)
	binary.BigEndian.PutUint32(buf[10:14], realX)                       // PosX (4 bytes)
	binary.BigEndian.PutUint32(buf[14:18], realY)                       // PosY (4 bytes)
	binary.BigEndian.PutUint16(buf[18:20], uint16(da.mediaMeta.Width))  // Width (2 bytes)
	binary.BigEndian.PutUint16(buf[20:22], uint16(da.mediaMeta.Height)) // Height (2 bytes)
	binary.BigEndian.PutUint16(buf[22:24], e.Pressure)                  // Pressure (2 bytes)
	binary.BigEndian.PutUint32(buf[24:28], e.Buttons)                   // Buttons (4 bytes)
	binary.BigEndian.PutUint32(buf[28:32], e.Buttons)                   // Buttons (4 bytes)

	// 3. 一次性发送
	return da.writeControl(buf)
}

func (da *ScrcpyDriver) SendMouseEvent(e *sdriver.MouseEvent) error {
	// log.Println("Android can't handle mouse events directly. This event will be ignored.")
	return fmt.Errorf("mouse events are not supported on Android via scrcpy")
}

func (da *ScrcpyDriver) SendKeyEvent(e *sdriver.KeyEvent) error {
	if da.controlConn == nil {
		return errors.New("scrcpy control connection is not available")
	}

	buf := make([]byte, 14)

	buf[0] = TYPE_INJECT_KEYCODE                        // Type
	buf[1] = e.Action                                   // Action
	binary.BigEndian.PutUint32(buf[2:6], e.KeyCode)     // KeyCode (4 bytes)
	binary.BigEndian.PutUint32(buf[6:10], e.Repeat)     // Repeat (4 bytes)
	binary.BigEndian.PutUint32(buf[10:14], e.Modifiers) // Meta (4 bytes)

	return da.writeControl(buf)
}

func (da *ScrcpyDriver) writeControl(buf []byte) error {
	if da.controlConn == nil {
		return errors.New("scrcpy control connection is not available")
	}
	n, err := da.controlConn.Write(buf)
	if err != nil {
		return fmt.Errorf("scrcpy control write: %w", err)
	}
	if n != len(buf) {
		return io.ErrShortWrite
	}
	return nil
}

func (da *ScrcpyDriver) SendTextEvent(e *sdriver.TextEvent) error {
	const maxTextBytes = 300
	if !utf8.ValidString(e.Text) {
		return errors.New("text is not valid UTF-8")
	}
	if da.controlConn == nil {
		return errors.New("scrcpy control connection is not available")
	}
	var messages []byte
	text := e.Text
	for len(text) > 0 {
		end := min(len(text), maxTextBytes)
		for end < len(text) && !utf8.RuneStart(text[end]) {
			end--
		}
		offset := len(messages)
		messages = append(messages, make([]byte, 5+end)...)
		messages[offset] = TYPE_INJECT_TEXT
		binary.BigEndian.PutUint32(messages[offset+1:offset+5], uint32(end))
		copy(messages[offset+5:], text[:end])
		text = text[end:]
	}
	if len(messages) == 0 {
		return nil
	}
	return da.writeControl(messages)
}

// 	_, err := da.controlConn.Write(buf)
// 	if err != nil {
// 		log.Printf("Error sending key event: %v\n", err)
// 	}
// }

func (da *ScrcpyDriver) RotateDevice() {
	if da.controlConn == nil {
		return
	}
	log.Println("Sending Rotate Device command...")
	msg := []byte{TYPE_ROTATE_DEVICE}
	_, err := da.controlConn.Write(msg)
	if err != nil {
		log.Printf("Error sending rotate command: %v\n", err)
	}
	// da.mediaMeta.Width, da.mediaMeta.Height = da.mediaMeta.Height, da.mediaMeta.Width
}

func (da *ScrcpyDriver) SendScrollEvent(e *sdriver.ScrollEvent) {
	if da.controlConn == nil {
		return
	}
	// Scroll Event Structure (21 bytes):
	// 0: Type (1 byte)
	// 1-4: PosX (4 bytes)
	// 5-8: PosY (4 bytes)
	// 9-10: Width (2 bytes)
	// 11-12: Height (2 bytes)
	// 13-14: HScroll (2 bytes)
	// 15-16: VScroll (2 bytes)
	// 17-20: Buttons (4 bytes)

	normX := float64(e.PosX)
	normY := float64(e.PosY)
	// 将 0~65535 还原为当前视频流的真实像素坐标
	realX := uint32(math.Round((normX / 65535.0) * float64(da.mediaMeta.Width)))
	realY := uint32(math.Round((normY / 65535.0) * float64(da.mediaMeta.Height)))
	// log.Printf("Scroll event real coordinates: X=%d, Y=%d", realX, realY)
	buf := make([]byte, 21)
	buf[0] = TYPE_INJECT_SCROLL_EVENT
	binary.BigEndian.PutUint32(buf[1:5], realX)
	binary.BigEndian.PutUint32(buf[5:9], realY)
	binary.BigEndian.PutUint16(buf[9:11], uint16(da.mediaMeta.Width))
	binary.BigEndian.PutUint16(buf[11:13], uint16(da.mediaMeta.Height))
	binary.BigEndian.PutUint16(buf[13:15], uint16(e.HScroll))
	binary.BigEndian.PutUint16(buf[15:17], uint16(e.VScroll))
	binary.BigEndian.PutUint32(buf[17:21], e.Buttons)

	_, err := da.controlConn.Write(buf)
	if err != nil {
		log.Printf("Error sending scroll event: %v\n", err)
	}
}

func (da *ScrcpyDriver) SendAndroidStartAppEvent(e sdriver.AndroidStartAppEvent) {
	if da.controlConn == nil {
		return
	}
	packageName := e.PackageName
	log.Printf("Sending Start App command for package: %q", packageName)
	msg := make([]byte, 1+1+len(packageName))
	msg[0] = TYPE_START_APP
	msg[1] = byte(len(packageName))
	copy(msg[2:], []byte(packageName))
	_, err := da.controlConn.Write(msg)
	if err != nil {
		log.Printf("Error sending start app event: %v\n", err)
	}
}

func (da *ScrcpyDriver) SendSetClipboardEvent(e *sdriver.SetClipboardEvent) {
	if da.controlConn == nil {
		return
	}

	data := e.Content
	length := len(data)

	// Structure:
	// Type (1)
	// Sequence (8)
	// Paste (1)
	// Length (4)
	// Content (length)

	buf := make([]byte, 1+8+1+4+length)

	buf[0] = byte(e.Type())
	binary.BigEndian.PutUint64(buf[1:9], e.Sequence) // Sequence
	if e.Paste {
		buf[9] = 1
	} else {
		buf[9] = 0
	}
	binary.BigEndian.PutUint32(buf[10:14], uint32(length))
	copy(buf[14:], data)

	_, err := da.controlConn.Write(buf)
	if err != nil {
		log.Printf("Error sending set clipboard event: %v\n", err)
	}
}

func (da *ScrcpyDriver) SendGetClipboardEvent(e *sdriver.GetClipboardEvent) {
	if da.controlConn == nil {
		return
	}

	// Structure:
	// Type (1)
	// CopyKey (1)
	buf := make([]byte, 2)
	buf[0] = byte(e.Type())
	buf[1] = e.CopyKey

	_, err := da.controlConn.Write(buf)
	if err != nil {
		log.Printf("Error sending get clipboard event: %v\n", err)
	}
}

func (da *ScrcpyDriver) SendUHIDCreateEvent(e *sdriver.UHIDCreateEvent) {
	if da.controlConn == nil {
		return
	}

	nameSize := uint8(len(e.Name)) // 强转为 uint8

	// 包总大小:
	// 1(Type) + 2(ID) + 2(Vendor) + 2(Product) + 1(NameSize) + N(Name) + 2(DescSize) + N(Desc)
	totalSize := 1 + 2 + 2 + 2 + 1 + int(nameSize) + 2 + int(e.ReportDescSize)

	buf := make([]byte, totalSize)
	offset := 0

	// 1. Type
	buf[offset] = byte(e.Type())
	offset++

	// 2. ID
	binary.BigEndian.PutUint16(buf[offset:], e.ID)
	offset += 2

	// 3. Vendor
	binary.BigEndian.PutUint16(buf[offset:], e.VendorID)
	offset += 2

	// 4. Product
	binary.BigEndian.PutUint16(buf[offset:], e.ProductID)
	offset += 2

	// 5. Name Size (关键修改：只写 1 个字节)
	buf[offset] = nameSize
	offset++

	// 6. Name Data
	if nameSize > 0 {
		copy(buf[offset:], e.Name)
		offset += int(nameSize)
	}

	// 7. Desc Size (这里依然是 2 字节，因为 Java 里是 parseByteArray(2))
	binary.BigEndian.PutUint16(buf[offset:], e.ReportDescSize)
	offset += 2

	// 8. Desc Data
	copy(buf[offset:], e.ReportDesc)

	// log.Printf("Sending UHID_CREATE (Final Fix): ID=%d NameLen=%d", e.ID, nameSize)

	_, err := da.controlConn.Write(buf)
	if err != nil {
		log.Printf("Error sending uhid create event: %v\n", err)
	}
}

func (da *ScrcpyDriver) SendUHIDInputEvent(e *sdriver.UHIDInputEvent) {
	if da.controlConn == nil {
		return
	}
	// Scrcpy UHID Input Protocol:
	// [1] Type
	// [2] ID (uint16)
	// [2] Size (uint16)
	// [N] Data

	totalSize := 1 + 2 + 2 + int(e.Size)
	buf := make([]byte, totalSize)

	offset := 0
	buf[offset] = byte(e.Type())
	offset++
	binary.BigEndian.PutUint16(buf[offset:], e.ID)
	offset += 2
	binary.BigEndian.PutUint16(buf[offset:], e.Size)
	offset += 2
	copy(buf[offset:], e.Data)

	_, err := da.controlConn.Write(buf)
	if err != nil {
		log.Printf("Error sending uhid input event: %v\n", err)
	}
}

func (da *ScrcpyDriver) SendUHIDDestroyEvent(e *sdriver.UHIDDestroyEvent) {
	if da.controlConn == nil {
		return
	}
	// Scrcpy UHID Destroy Protocol:
	// [1] Type
	// [2] ID (uint16)

	buf := make([]byte, 3)
	buf[0] = byte(e.Type())
	binary.BigEndian.PutUint16(buf[1:], e.ID)

	_, err := da.controlConn.Write(buf)
	if err != nil {
		log.Printf("Error sending uhid destroy event: %v\n", err)
	}
}

func (da *ScrcpyDriver) sendKeyFrameRequest() error {
	if da.controlConn == nil {
		return nil
	}
	msg := []byte{TYPE_RESET_VIDEO}
	//<-da.VideoChan
	_, err := da.controlConn.Write(msg)
	if err != nil {
		log.Printf("Error sending keyframe request: %v\n", err)
		return err
	}
	return nil
}
