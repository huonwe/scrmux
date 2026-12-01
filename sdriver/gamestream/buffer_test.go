package gamestream

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"encoding/binary"
	"net"
	"scrmux/consts"
	"scrmux/sdriver"
	"scrmux/sdriver/comm"
	"testing"
	"time"
)

func testUDP(t *testing.T) (*net.UDPConn, *net.UDPConn) {
	t.Helper()
	receiver, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	sender, err := net.DialUDP("udp4", nil, receiver.LocalAddr().(*net.UDPAddr))
	if err != nil {
		receiver.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() {
		sender.Close()
		receiver.Close()
	})
	return receiver, sender
}

func receiveBox(t *testing.T, ch <-chan sdriver.AVBox) sdriver.AVBox {
	t.Helper()
	select {
	case box, ok := <-ch:
		if !ok {
			t.Fatal("media loop stopped")
		}
		return box
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for media")
		return sdriver.AVBox{}
	}
}

func TestAudioLoopBuffer(t *testing.T) {
	for _, encrypted := range []bool{false, true} {
		t.Run(map[bool]string{false: "plain", true: "encrypted"}[encrypted], func(t *testing.T) {
			receiver, sender := testUDP(t)
			d := &Driver{audioChan: make(chan sdriver.AVBox, 2), done: make(chan struct{}), startTime: time.Now()}
			var key [16]byte
			const keyID = 123
			finished := make(chan struct{})
			go func() {
				d.audioLoop(receiver, sender.LocalAddr().(*net.UDPAddr), &rtspResult{audioEncrypted: encrypted}, key, keyID)
				close(finished)
			}()
			t.Cleanup(func() {
				close(d.done)
				receiver.Close()
				<-finished
			})

			opus := []byte{1, 2, 3, 4, 5}
			payload := opus
			if encrypted {
				payload = make([]byte, aes.BlockSize)
				copy(payload, opus)
				for i := len(opus); i < len(payload); i++ {
					payload[i] = byte(len(payload) - len(opus))
				}
				block, err := aes.NewCipher(key[:])
				if err != nil {
					t.Fatal(err)
				}
				var iv [aes.BlockSize]byte
				binary.BigEndian.PutUint32(iv[:4], keyID+7)
				cipher.NewCBCEncrypter(block, iv[:]).CryptBlocks(payload, payload)
			}
			packet := make([]byte, rtpHeaderSize+len(payload))
			packet[1] = rtpPayloadAudioOpus
			binary.BigEndian.PutUint16(packet[2:4], 7)
			copy(packet[rtpHeaderSize:], payload)
			if encrypted {
				block, err := aes.NewCipher(key[:])
				if err != nil {
					t.Fatal(err)
				}
				var iv [aes.BlockSize]byte
				binary.BigEndian.PutUint32(iv[:4], keyID+7)
				invalid := append([]byte(nil), packet...)
				cipher.NewCBCEncrypter(block, iv[:]).CryptBlocks(invalid[rtpHeaderSize:], make([]byte, aes.BlockSize))
				if _, err := sender.Write(invalid); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := sender.Write(packet); err != nil {
				t.Fatal(err)
			}
			box := receiveBox(t, d.audioChan)
			if box.Type != 1 || !bytes.Equal(box.Data, opus) {
				t.Fatalf("unexpected audio: %+v", box)
			}
		})
	}
}

func videoPacket(frame uint32, block, last, index, parityPercent int, payload []byte) []byte {
	packet := make([]byte, rtpHeaderSize+nvVideoPacketSize+len(payload))
	nv := packet[rtpHeaderSize : rtpHeaderSize+nvVideoPacketSize]
	binary.LittleEndian.PutUint32(nv[4:8], frame)
	nv[11] = byte(block<<4 | last<<6)
	binary.LittleEndian.PutUint32(nv[12:16], uint32(1<<22|index<<12|parityPercent<<4))
	copy(packet[rtpHeaderSize+nvVideoPacketSize:], payload)
	return packet
}

func TestVideoLoopFECAndEncryption(t *testing.T) {
	for _, encrypted := range []bool{false, true} {
		t.Run(map[bool]string{false: "plain", true: "encrypted"}[encrypted], func(t *testing.T) {
			receiver, sender := testUDP(t)
			d := &Driver{
				cfg:       &streamConfig{bitrate: 10000},
				videoChan: make(chan sdriver.AVBox, 2),
				done:      make(chan struct{}),
				startTime: time.Now(),
				meta:      sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_H264},
			}
			var key [16]byte
			block, err := aes.NewCipher(key[:])
			if err != nil {
				t.Fatal(err)
			}
			aead, err := cipher.NewGCM(block)
			if err != nil {
				t.Fatal(err)
			}
			firstPayload := append(make([]byte, 8), 0, 0, 0, 1, 0x65, 0x12)
			parity := videoPacket(1, 0, 1, 1, 100, firstPayload)
			last := videoPacket(1, 1, 1, 0, 0, []byte{0x34, 0x56})
			rtsp := &rtspResult{videoPacketSize: len(parity) - rtpHeaderSize - 4}
			if encrypted {
				rtsp.encryptionEnabled = ssEncVideo
			}
			finished := make(chan struct{})
			go func() {
				d.videoLoop(receiver, sender.LocalAddr().(*net.UDPAddr), rtsp, key)
				close(finished)
			}()
			t.Cleanup(func() {
				close(d.done)
				receiver.Close()
				<-finished
			})

			for i, packet := range [][]byte{parity, last} {
				if encrypted {
					var nonce [12]byte
					nonce[0] = byte(i + 1)
					sealed := aead.Seal(nil, nonce[:], packet, nil)
					ciphertext, tag := sealed[:len(packet)], sealed[len(packet):]
					wire := make([]byte, encVideoHeaderSize+len(ciphertext))
					copy(wire[:12], nonce[:])
					copy(wire[16:32], tag)
					copy(wire[32:], ciphertext)
					packet = wire
					if i == 0 {
						invalid := append([]byte(nil), packet...)
						invalid[16] ^= 0x80
						if _, err := sender.Write(invalid); err != nil {
							t.Fatal(err)
						}
					}
				}
				if _, err := sender.Write(packet); err != nil {
					t.Fatal(err)
				}
			}
			box := receiveBox(t, d.videoChan)
			want := []byte{0, 0, 0, 1, 0x65, 0x12, 0x34, 0x56}
			if box.Type != 0 || !bytes.Equal(box.Data, want) {
				t.Fatalf("got video %x, want %x", box.Data, want)
			}
			next := videoPacket(2, 0, 0, 0, 0, append(make([]byte, 8), 0, 0, 0, 1, 0x41, 0x77))
			if encrypted {
				var nonce [12]byte
				nonce[0] = 3
				sealed := aead.Seal(nil, nonce[:], next, nil)
				wire := make([]byte, encVideoHeaderSize+len(next))
				copy(wire[:12], nonce[:])
				copy(wire[16:32], sealed[len(next):])
				copy(wire[32:], sealed[:len(next)])
				next = wire
			}
			if _, err := sender.Write(next); err != nil {
				t.Fatal(err)
			}
			nextBox := receiveBox(t, d.videoChan)
			nextWant := []byte{0, 0, 0, 1, 0x41, 0x77}
			if !bytes.Equal(nextBox.Data, nextWant) || !bytes.Equal(box.Data, want) {
				t.Fatalf("unexpected video after scratch reuse: first %x, next %x", box.Data, nextBox.Data)
			}
		})
	}
}

func TestVideoBufferSizeAndOversizedFrame(t *testing.T) {
	for _, tt := range []struct{ bitrate, size int }{
		{0, minVideoBufferSize},
		{1, minVideoBufferSize},
		{10000, minVideoBufferSize},
		{minVideoBufferSize / 250, minVideoBufferSize},
		{minVideoBufferSize/250 + 1, (minVideoBufferSize/250 + 1) * 250},
		{40000, 10_000_000},
		{maxVideoBufferSize / 250, maxVideoBufferSize / 250 * 250},
		{maxVideoBufferSize/250 + 1, maxVideoBufferSize},
		{int(^uint(0) >> 1), maxVideoBufferSize},
	} {
		if size := videoBufferSizeForBitrateKbps(tt.bitrate); size != tt.size {
			t.Errorf("bitrate %d: size %d, want %d", tt.bitrate, size, tt.size)
		}

	}

	d := &Driver{videoChan: make(chan sdriver.AVBox, 2), done: make(chan struct{}), meta: sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_H264}}
	waiting := false
	buffer := comm.NewLinearBuffer(1)
	frame := []byte{0, 0, 0, 1, 0x41, 0x42}
	d.emitVideoFrame(frame, 1, &waiting, buffer, 1)
	box := <-d.videoChan
	buffer.Get(1)[0] = 0xff
	if !bytes.Equal(box.Data, frame) {
		t.Fatalf("oversized frame changed: %x", box.Data)
	}
}

func TestFECScratchDoesNotWrapInFrame(t *testing.T) {
	scratch := fecScratch{buffer: comm.NewLinearBuffer(videoScratchSize)}
	first := scratch.get(videoScratchSize)
	first[0] = 42
	overflow := scratch.get(1)
	overflow[0] = 99
	if first[0] != 42 {
		t.Fatal("scratch overflow overwrote a live shard")
	}
	scratch.reset()
	reused := scratch.get(1)
	reused[0] = 7
	if first[0] != 7 {
		t.Fatal("scratch was not reused after reset")
	}
}
