package vnc

import (
	"crypto/des"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
	"time"
)

const (
	rfbSecInvalid = 0
	rfbSecNone    = 1
	rfbSecVNCAuth = 2

	// Client-to-Server message types (RFC 6143)
	rfbMsgSetPixelFormat           = 0
	rfbMsgSetEncodings             = 2
	rfbMsgFramebufferUpdateRequest = 3
	rfbMsgKeyEvent                 = 4
	rfbMsgPointerEvent             = 5
	rfbMsgClientCutText            = 6

	// Server-to-Client message types
	rfbSrvFramebufferUpdate   = 0
	rfbSrvSetColourMapEntries = 1
	rfbSrvBell                = 2
	rfbSrvServerCutText       = 3

	// Supported encodings (RFC 6143)
	encodingRaw         int32 = 0
	encodingCopyRect    int32 = 1
	encodingZlib        int32 = 6
	encodingDesktopSize int32 = -223
)

type rfbClient struct {
	conn    net.Conn
	writeMu sync.Mutex

	width       int
	height      int
	desktopName string
}

func dialRFB(cfg *vncConfig) (*rfbClient, error) {
	addr := net.JoinHostPort(cfg.ip, fmt.Sprintf("%d", cfg.port))
	conn, err := net.DialTimeout("tcp", addr, 8*time.Second)
	if err != nil {
		return nil, fmt.Errorf("vnc: dial %s failed: %w", addr, err)
	}
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))

	c := &rfbClient{conn: conn}
	if err := c.handshake(cfg); err != nil {
		_ = conn.Close()
		return nil, err
	}

	_ = conn.SetDeadline(time.Time{})
	return c, nil
}

func (c *rfbClient) handshake(cfg *vncConfig) error {
	// 1. ProtocolVersion (12 bytes)
	var verBuf [12]byte
	if _, err := io.ReadFull(c.conn, verBuf[:]); err != nil {
		return fmt.Errorf("vnc: read version: %w", err)
	}
	if string(verBuf[:4]) != "RFB " {
		return fmt.Errorf("vnc: invalid protocol banner %q", string(verBuf[:]))
	}
	if _, err := c.conn.Write([]byte("RFB 003.008\n")); err != nil {
		return fmt.Errorf("vnc: write version: %w", err)
	}

	// 2. Security negotiation (RFB 3.8)
	var numSec [1]byte
	if _, err := io.ReadFull(c.conn, numSec[:]); err != nil {
		return fmt.Errorf("vnc: read security types count: %w", err)
	}
	if numSec[0] == 0 {
		reason, _ := readRFBString(c.conn)
		return fmt.Errorf("vnc: server rejected connection: %s", reason)
	}

	secTypes := make([]byte, numSec[0])
	if _, err := io.ReadFull(c.conn, secTypes); err != nil {
		return fmt.Errorf("vnc: read security types: %w", err)
	}

	chosen := byte(rfbSecInvalid)
	hasNone, hasVNCAuth := false, false
	for _, t := range secTypes {
		if t == rfbSecNone {
			hasNone = true
		} else if t == rfbSecVNCAuth {
			hasVNCAuth = true
		}
	}
	if hasNone {
		chosen = rfbSecNone
	} else if hasVNCAuth {
		chosen = rfbSecVNCAuth
	} else {
		return fmt.Errorf("vnc: no supported security type in %v (supports None=1, VNCAuth=2)", secTypes)
	}

	if _, err := c.conn.Write([]byte{chosen}); err != nil {
		return fmt.Errorf("vnc: select security type: %w", err)
	}

	if chosen == rfbSecVNCAuth {
		if cfg.password == "" {
			return errors.New("vnc: server requires VNC authentication but no password was provided")
		}
		var challenge [16]byte
		if _, err := io.ReadFull(c.conn, challenge[:]); err != nil {
			return fmt.Errorf("vnc: read auth challenge: %w", err)
		}
		resp, err := vncEncryptChallenge(cfg.password, challenge[:])
		if err != nil {
			return err
		}
		if _, err := c.conn.Write(resp); err != nil {
			return fmt.Errorf("vnc: write auth response: %w", err)
		}
	}

	// 3. SecurityResult
	var secRes uint32
	if err := binary.Read(c.conn, binary.BigEndian, &secRes); err != nil {
		return fmt.Errorf("vnc: read security result: %w", err)
	}
	if secRes != 0 {
		reason, _ := readRFBString(c.conn)
		return fmt.Errorf("vnc: authentication failed (code=%d): %s", secRes, reason)
	}

	// 4. ClientInit & ServerInit
	sharedFlag := byte(0)
	if cfg.shared {
		sharedFlag = 1
	}
	if _, err := c.conn.Write([]byte{sharedFlag}); err != nil {
		return fmt.Errorf("vnc: write ClientInit: %w", err)
	}

	var initHdr [24]byte
	if _, err := io.ReadFull(c.conn, initHdr[:]); err != nil {
		return fmt.Errorf("vnc: read ServerInit: %w", err)
	}
	c.width = int(binary.BigEndian.Uint16(initHdr[0:2]))
	c.height = int(binary.BigEndian.Uint16(initHdr[2:4]))
	nameLen := binary.BigEndian.Uint32(initHdr[20:24])
	if nameLen > 0 && nameLen < 65536 {
		nameBuf := make([]byte, nameLen)
		if _, err := io.ReadFull(c.conn, nameBuf); err != nil {
			return fmt.Errorf("vnc: read desktop name: %w", err)
		}
		c.desktopName = string(nameBuf)
	}
	if c.width <= 0 || c.height <= 0 {
		return fmt.Errorf("vnc: invalid framebuffer dimensions %dx%d", c.width, c.height)
	}

	// 5. 协商 32-bit BGRA 像素格式与编码优先级（CopyRect > Zlib > Raw > DesktopSize）
	if err := c.sendSetPixelFormatBGRA(); err != nil {
		return err
	}
	return c.sendSetEncodings([]int32{
		encodingCopyRect,
		encodingZlib,
		encodingRaw,
		encodingDesktopSize,
	})
}

func vncEncryptChallenge(password string, challenge []byte) ([]byte, error) {
	var key [8]byte
	for i := 0; i < len(password) && i < 8; i++ {
		key[i] = reverseBits(password[i])
	}
	blk, err := des.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	out := make([]byte, 16)
	blk.Encrypt(out[0:8], challenge[0:8])
	blk.Encrypt(out[8:16], challenge[8:16])
	return out, nil
}

func reverseBits(b byte) byte {
	b = (b&0xF0)>>4 | (b&0x0F)<<4
	b = (b&0xCC)>>2 | (b&0x33)<<2
	b = (b&0xAA)>>1 | (b&0x55)<<1
	return b
}

func readRFBString(r io.Reader) (string, error) {
	var n uint32
	if err := binary.Read(r, binary.BigEndian, &n); err != nil {
		return "", err
	}
	if n == 0 || n > 65536 {
		return "", nil
	}
	buf := make([]byte, n)
	if _, err := io.ReadFull(r, buf); err != nil {
		return "", err
	}
	return string(buf), nil
}

func (c *rfbClient) writeBytes(pkt []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	_, err := c.conn.Write(pkt)
	return err
}

func (c *rfbClient) sendSetPixelFormatBGRA() error {
	var pkt [20]byte
	pkt[0] = rfbMsgSetPixelFormat
	pkt[4] = 32 // bits-per-pixel
	pkt[5] = 24 // depth
	pkt[6] = 0  // little-endian (B, G, R, X)
	pkt[7] = 1  // true-colour
	binary.BigEndian.PutUint16(pkt[8:10], 255)
	binary.BigEndian.PutUint16(pkt[10:12], 255)
	binary.BigEndian.PutUint16(pkt[12:14], 255)
	pkt[14] = 16 // red-shift
	pkt[15] = 8  // green-shift
	pkt[16] = 0  // blue-shift
	return c.writeBytes(pkt[:])
}

func (c *rfbClient) sendSetEncodings(encs []int32) error {
	pkt := make([]byte, 4+4*len(encs))
	pkt[0] = rfbMsgSetEncodings
	binary.BigEndian.PutUint16(pkt[2:4], uint16(len(encs)))
	for i, enc := range encs {
		binary.BigEndian.PutUint32(pkt[4+i*4:8+i*4], uint32(enc))
	}
	return c.writeBytes(pkt)
}

func (c *rfbClient) sendFramebufferUpdateRequest(incremental bool, x, y, w, h uint16) error {
	var pkt [10]byte
	pkt[0] = rfbMsgFramebufferUpdateRequest
	if incremental {
		pkt[1] = 1
	}
	binary.BigEndian.PutUint16(pkt[2:4], x)
	binary.BigEndian.PutUint16(pkt[4:6], y)
	binary.BigEndian.PutUint16(pkt[6:8], w)
	binary.BigEndian.PutUint16(pkt[8:10], h)
	return c.writeBytes(pkt[:])
}

func (c *rfbClient) sendKeyEvent(down bool, keySym uint32) error {
	var pkt [8]byte
	pkt[0] = rfbMsgKeyEvent
	if down {
		pkt[1] = 1
	}
	binary.BigEndian.PutUint32(pkt[4:8], keySym)
	return c.writeBytes(pkt[:])
}

func (c *rfbClient) sendPointerEvent(buttonMask uint8, x, y uint16) error {
	var pkt [6]byte
	pkt[0] = rfbMsgPointerEvent
	pkt[1] = buttonMask
	binary.BigEndian.PutUint16(pkt[2:4], x)
	binary.BigEndian.PutUint16(pkt[4:6], y)
	return c.writeBytes(pkt[:])
}

func (c *rfbClient) sendClientCutText(text string) error {
	pkt := make([]byte, 8+len(text))
	pkt[0] = rfbMsgClientCutText
	binary.BigEndian.PutUint32(pkt[4:8], uint32(len(text)))
	copy(pkt[8:], text)
	return c.writeBytes(pkt)
}

func (c *rfbClient) close() {
	if c != nil && c.conn != nil {
		_ = c.conn.Close()
	}
}
