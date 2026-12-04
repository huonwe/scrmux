package scrcpy

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"scrmux/sdriver"
	"strings"
	"testing"
	"unicode/utf8"
)

type testControlConn struct {
	net.Conn
	written []byte
	err     error
	short   bool
}

func (c *testControlConn) Write(data []byte) (int, error) {
	if c.err != nil {
		return 0, c.err
	}
	if c.short {
		return len(data) - 1, nil
	}
	c.written = append(c.written, data...)
	return len(data), nil
}

func TestSendTextEventChunksUTF8(t *testing.T) {
	conn := &testControlConn{}
	d := &ScrcpyDriver{controlConn: conn}
	text := strings.Repeat("a", 299) + "中文" + strings.Repeat("b", 310)
	if err := d.SendEvent(&sdriver.TextEvent{Text: text}); err != nil {
		t.Fatal(err)
	}
	var decoded strings.Builder
	data := conn.written
	count := 0
	for len(data) > 0 {
		if len(data) < 5 || data[0] != TYPE_INJECT_TEXT {
			t.Fatalf("invalid text packet header: %x", data)
		}
		size := int(binary.BigEndian.Uint32(data[1:5]))
		if size > 300 || size > len(data)-5 || !utf8.Valid(data[5:5+size]) {
			t.Fatalf("invalid text packet length %d", size)
		}
		decoded.Write(data[5 : 5+size])
		data = data[5+size:]
		count++
	}
	if count != 3 || decoded.String() != text {
		t.Fatalf("got %d packets with text %q", count, decoded.String())
	}
}

func TestControlErrors(t *testing.T) {
	want := errors.New("write failed")
	d := &ScrcpyDriver{controlConn: &testControlConn{err: want}}
	for _, event := range []sdriver.Event{
		&sdriver.TextEvent{Text: "hello"},
		&sdriver.TouchEvent{},
		&sdriver.KeyEvent{},
	} {
		if err := d.SendEvent(event); !errors.Is(err, want) {
			t.Errorf("%T: got %v", event, err)
		}
	}
	d.controlConn = &testControlConn{short: true}
	if err := d.SendTextEvent(&sdriver.TextEvent{Text: "x"}); !errors.Is(err, io.ErrShortWrite) {
		t.Fatalf("short write: %v", err)
	}
	conn := &testControlConn{}
	d.controlConn = conn
	if err := d.SendTextEvent(&sdriver.TextEvent{Text: string([]byte{0xff})}); err == nil || !bytes.Equal(conn.written, nil) {
		t.Fatalf("invalid UTF-8: err=%v written=%x", err, conn.written)
	}
	d.controlConn = nil
	if err := d.SendTextEvent(&sdriver.TextEvent{Text: "x"}); err == nil {
		t.Fatal("expected unavailable connection error")
	}
}
