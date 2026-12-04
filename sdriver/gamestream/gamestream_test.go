package gamestream

import (
	"bufio"
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/binary"
	"encoding/hex"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"scrmux/consts"
	"scrmux/sdriver"
	"scrmux/sdriver/comm"
	"strings"
	"testing"
	"testing/iotest"
	"time"
)

func TestRSDecodeRecovery(t *testing.T) {
	const (
		dataShards   = 4
		parityShards = 2
		shardLen     = 64
	)
	total := dataShards + parityShards
	shards := make([][]byte, total)
	for i := 0; i < dataShards; i++ {
		shards[i] = make([]byte, shardLen)
		for b := 0; b < shardLen; b++ {
			shards[i][b] = byte((i*37 + b*13 + 7) & 0xFF)
		}
	}
	// Generate parity shards using systematic RS matrix: P[j][i] = inv((parityShards + i) ^ j)
	for j := 0; j < parityShards; j++ {
		shards[dataShards+j] = make([]byte, shardLen)
		for i := 0; i < dataShards; i++ {
			coeff := gfInv[(parityShards+i)^j]
			for b := 0; b < shardLen; b++ {
				shards[dataShards+j][b] ^= gfMul(coeff, shards[i][b])
			}
		}
	}

	orig0 := append([]byte(nil), shards[0]...)
	orig2 := append([]byte(nil), shards[2]...)

	// Drop 2 data shards (shards 0 and 2)
	shards[0] = nil
	shards[2] = nil
	present := []bool{false, true, false, true, true, true}

	if err := rsDecode(shards, present, dataShards, parityShards, shardLen); err != nil {
		t.Fatalf("rsDecode failed: %v", err)
	}
	if !bytes.Equal(shards[0], orig0) {
		t.Fatalf("shard 0 mismatch after recovery")
	}
	if !bytes.Equal(shards[2], orig2) {
		t.Fatalf("shard 2 mismatch after recovery")
	}
}

func TestEncryptControlPacket(t *testing.T) {
	var key [16]byte
	for i := range key {
		key[i] = byte(i + 1)
	}
	blk, err := aes.NewCipher(key[:])
	if err != nil {
		t.Fatal(err)
	}
	aead, err := cipher.NewGCM(blk)
	if err != nil {
		t.Fatal(err)
	}

	payload := []byte{0xAA, 0xBB, 0xCC}
	pkt := encryptControlPacket(aead, 42, 0x0206, payload, true)

	if hdrType := binary.LittleEndian.Uint16(pkt[0:2]); hdrType != 0x0001 {
		t.Fatalf("unexpected header type 0x%x", hdrType)
	}
	if seq := binary.LittleEndian.Uint32(pkt[4:8]); seq != 42 {
		t.Fatalf("unexpected seq %d", seq)
	}

	var iv [12]byte
	binary.LittleEndian.PutUint32(iv[0:4], 42)
	iv[10] = 'C'
	iv[11] = 'C'

	tag := pkt[8:24]
	ct := pkt[24:]
	sealed := append(append([]byte(nil), ct...), tag...)
	plain, err := aead.Open(nil, iv[:], sealed, nil)
	if err != nil {
		t.Fatalf("decrypt failed: %v", err)
	}
	if ptype := binary.LittleEndian.Uint16(plain[0:2]); ptype != 0x0206 {
		t.Fatalf("unexpected inner ptype 0x%x", ptype)
	}
	if plen := binary.LittleEndian.Uint16(plain[2:4]); plen != 3 {
		t.Fatalf("unexpected inner len %d", plen)
	}
	if !bytes.Equal(plain[4:], payload) {
		t.Fatalf("unexpected inner payload %x", plain[4:])
	}
}

func TestEmitVideoFrameSplitsNALs(t *testing.T) {
	d := &Driver{
		videoChan: make(chan sdriver.AVBox, 8),
		done:      make(chan struct{}),
		meta:      sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_H264},
	}

	// SPS (type 7) + PPS (type 8) + IDR (type 5)
	annexB := []byte{
		0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1E,
		0x00, 0x00, 0x00, 0x01, 0x68, 0xCE, 0x3C, 0x80,
		0x00, 0x00, 0x01, 0x65, 0x88, 0x84,
	}
	waitingForIDR := true
	isIDR := d.emitVideoFrame(annexB, 1, false, &waitingForIDR, comm.NewLinearBuffer(1024), 1024)
	if !isIDR || waitingForIDR {
		t.Fatalf("expected IDR frame and waitingForIDR cleared")
	}
	if len(d.videoChan) != 1 {
		t.Fatalf("expected 1 bundled Annex-B keyframe box, got %d", len(d.videoChan))
	}
	keyframe := <-d.videoChan
	expected := []byte{
		0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1E,
		0x00, 0x00, 0x00, 0x01, 0x68, 0xCE, 0x3C, 0x80,
		0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84,
	}
	if keyframe.NoDuration || !bytes.Equal(keyframe.Data, expected) {
		t.Fatalf("unexpected bundled keyframe box: %+v", keyframe)
	}
}

func TestParseConfig(t *testing.T) {
	cfg, err := parseConfig(map[string]string{
		"device_ip":      "192.168.1.10",
		"video_codec":    consts.CODEC_TYPE_H265,
		"video_bit_rate": "58.2",
		"resolution":     "2560x1440",
		"frame_rate":     "120",
	})
	if err != nil {
		t.Fatalf("parseConfig failed: %v", err)
	}
	if cfg.bitrate != 58200 || cfg.width != 2560 || cfg.height != 1440 || cfg.fps != 120 || cfg.codec != consts.CODEC_TYPE_H265 {
		t.Fatalf("unexpected parsed config: %+v", cfg)
	}
}

func TestH265IRAPTypes(t *testing.T) {
	d := &Driver{meta: sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_H265}}
	for nalType := byte(15); nalType <= 22; nalType++ {
		isKey := false
		d.updateConfigOrCheckIDR([]byte{nalType << 1, 1}, &isKey)
		if isKey != (nalType >= 16 && nalType <= 21) {
			t.Errorf("NAL type %d: unexpected keyframe status %v", nalType, isKey)
		}
	}
}

func TestRequestIDRThrottle(t *testing.T) {
	d := &Driver{}
	d.RequestIDR(false)
	first := d.lastIDRReq
	d.RequestIDR(false)
	if !d.lastIDRReq.Equal(first) {
		t.Fatal("non-forced request bypassed the cooldown")
	}
	d.lastIDRReq = time.Now().Add(-time.Second)
	expired := d.lastIDRReq
	d.RequestIDR(false)
	if !d.lastIDRReq.After(expired) {
		t.Fatal("request after cooldown was not accepted")
	}
	d.lastIDRReq = time.Now().Add(-time.Millisecond)
	forcedBefore := d.lastIDRReq
	d.RequestIDR(true)
	if !d.lastIDRReq.After(forcedBefore) {
		t.Fatal("forced request did not bypass the cooldown")
	}
}

func TestAV1Negotiation(t *testing.T) {
	cfg, err := parseConfig(map[string]string{"device_ip": "127.0.0.1", "video_codec": "av1"})
	if err != nil || cfg.codec != consts.CODEC_TYPE_AV1 {
		t.Fatalf("AV1 configuration: %v, %v", cfg, err)
	}
	sdp := buildAnnounceSDP(&httpSession{}, cfg, &rtspResult{})
	if !strings.Contains(sdp, "a=x-nv-vqos[0].bitStreamFormat:2 ") {
		t.Fatalf("AV1 bitstream format missing from SDP: %s", sdp)
	}
	for _, tc := range []struct {
		sdp   string
		modes int
		want  bool
	}{
		{"a=rtpmap:98 AV1/90000", 0, true},
		{"a=rtpmap:98 AV1/90000", 0x10000, true},
		{"a=rtpmap:98 AV1/90000", 1, false},
		{"a=rtpmap:98 H264/90000", 0x10000, false},
	} {
		if got := supportsAV1Main8(tc.sdp, tc.modes); got != tc.want {
			t.Errorf("supportsAV1Main8(%q, %#x) = %v", tc.sdp, tc.modes, got)
		}
	}
}

func TestParseRTSPResponseBody(t *testing.T) {
	const sdp = "v=0\r\na=rtpmap:98 AV1/90000\r\n"
	for _, tc := range []struct {
		name     string
		response string
		describe bool
		want     string
		wantErr  string
	}{
		{"Wolf SDP without length", "RTSP/1.0 200 OK\r\nCSeq: 2\r\n\r\n" + sdp, true, sdp, ""},
		{"SDP with length", fmt.Sprintf("RTSP/1.0 200 OK\r\nContent-Length: %d\r\n\r\n%s", len(sdp), sdp), true, sdp, ""},
		{"empty SDP", "RTSP/1.0 200 OK\r\n\r\n", true, "", ""},
		{"other response without length", "RTSP/1.0 200 OK\r\n\r\nignored", false, "", ""},
		{"failed DESCRIBE without length", "RTSP/1.0 404 Not Found\r\n\r\nignored", true, "", ""},
		{"zero length", "RTSP/1.0 200 OK\r\nContent-Length: 0\r\n\r\nignored", true, "", ""},
		{"truncated body", "RTSP/1.0 200 OK\r\nContent-Length: 4\r\n\r\nabc", true, "", "unexpected EOF"},
		{"negative length", "RTSP/1.0 200 OK\r\nContent-Length: -1\r\n\r\n", true, "", "invalid Content-Length"},
		{"invalid length", "RTSP/1.0 200 OK\r\nContent-Length: x\r\n\r\n", true, "", "invalid Content-Length"},
		{"oversized length", fmt.Sprintf("RTSP/1.0 200 OK\r\nContent-Length: %d\r\n\r\n", maxRTSPBodyLength+1), true, "", "invalid Content-Length"},
		{"maximum EOF body", "RTSP/1.0 200 OK\r\n\r\n" + strings.Repeat("x", maxRTSPBodyLength), true, strings.Repeat("x", maxRTSPBodyLength), ""},
		{"oversized EOF body", "RTSP/1.0 200 OK\r\n\r\n" + strings.Repeat("x", maxRTSPBodyLength+1), true, "", "exceeds"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp, err := parseRTSPResponse(iotest.OneByteReader(strings.NewReader(tc.response)), tc.describe)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("error = %v, want %q", err, tc.wantErr)
				}
				return
			}
			if err != nil || resp.body != tc.want {
				t.Fatalf("response = %+v, error = %v", resp, err)
			}
			if tc.name == "Wolf SDP without length" && !supportsAV1Main8(resp.body, 0x10000) {
				t.Fatal("Wolf SDP must advertise AV1")
			}
		})
	}
}

func TestRTSPBodyFramingOnOpenConnection(t *testing.T) {
	for _, tc := range []struct {
		name     string
		response string
		describe bool
		want     string
		wantErr  string
	}{
		{"non-DESCRIBE without length", "RTSP/1.0 200 OK\r\n\r\n", false, "", ""},
		{"DESCRIBE with length", "RTSP/1.0 200 OK\r\nContent-Length: 3\r\n\r\nabc", true, "abc", ""},
		{"DESCRIBE missing EOF", "RTSP/1.0 200 OK\r\n\r\nabc", true, "", "timeout"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client, server := net.Pipe()
			defer client.Close()
			defer server.Close()
			if err := client.SetReadDeadline(time.Now().Add(200 * time.Millisecond)); err != nil {
				t.Fatal(err)
			}
			done := make(chan error, 1)
			go func() {
				_, err := io.WriteString(server, tc.response)
				done <- err
			}()
			resp, err := parseRTSPResponse(client, tc.describe)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("error = %v, want %q", err, tc.wantErr)
				}
			} else if err != nil || resp.body != tc.want {
				t.Fatalf("response = %+v, error = %v", resp, err)
			}
			if err := <-done; err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestRTSPDescribeWithoutLength(t *testing.T) {
	for _, encrypted := range []bool{false, true} {
		t.Run(fmt.Sprintf("encrypted=%t", encrypted), func(t *testing.T) {
			listener, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			block, err := aes.NewCipher(make([]byte, 16))
			if err != nil {
				t.Fatal(err)
			}
			aead, err := cipher.NewGCM(block)
			if err != nil {
				t.Fatal(err)
			}
			const sdp = "v=0\r\na=rtpmap:98 AV1/90000\r\n"
			serverDone := make(chan error, 1)
			go func() {
				conn, err := listener.Accept()
				if err != nil {
					serverDone <- err
					return
				}
				defer conn.Close()
				_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
				if encrypted {
					_, err = readEncryptedRTSPFrame(conn)
				} else {
					reader := bufio.NewReader(conn)
					for {
						var line string
						line, err = reader.ReadString('\n')
						if err != nil || line == "\r\n" {
							break
						}
					}
				}
				if err != nil {
					serverDone <- err
					return
				}
				response := []byte("RTSP/1.0 200 OK\r\nCSeq: 1\r\n\r\n" + sdp)
				if encrypted {
					var iv [12]byte
					binary.LittleEndian.PutUint32(iv[:4], 1)
					iv[10], iv[11] = 'H', 'R'
					sealed := aead.Seal(nil, iv[:], response, nil)
					wire := make([]byte, encRTSPHeaderLength+len(response))
					binary.BigEndian.PutUint32(wire[:4], encryptedRTSPBit|uint32(len(response)))
					binary.BigEndian.PutUint32(wire[4:8], 1)
					copy(wire[8:24], sealed[len(response):])
					copy(wire[24:], sealed[:len(response)])
					response = wire
				}
				_, err = conn.Write(response[:len(response)/2])
				if err == nil {
					_, err = conn.Write(response[len(response)/2:])
				}
				serverDone <- err
			}()
			host, port, err := net.SplitHostPort(listener.Addr().String())
			if err != nil {
				t.Fatal(err)
			}
			rc := &rtspClient{dialHost: host, port: port, encrypted: encrypted, aead: aead}
			resp, err := rc.do("DESCRIBE", "/", nil, "")
			if err != nil || resp.body != sdp || !supportsAV1Main8(resp.body, 0x10000) {
				t.Fatalf("DESCRIBE response = %+v, error = %v", resp, err)
			}
			if err := <-serverDone; err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestParseBitrateKbps(t *testing.T) {
	for _, tc := range []struct {
		input string
		want  int
	}{
		{"1M", 1000},
		{"100M", 100000},
		{"8", 8000},
		{"58.2", 58200},
		{"1.0006", 1001},
		{"100", 100000},
		{"1500K", 1500},
	} {
		got, err := parseBitrateKbps(tc.input)
		if err != nil || got != tc.want {
			t.Errorf("parseBitrateKbps(%q) = %d, %v; want %d", tc.input, got, err, tc.want)
		}
	}
	for _, input := range []string{"0", "-1", "NaN", "Inf", "invalid", "9223372036854775807"} {
		if _, err := parseBitrateKbps(input); err == nil {
			t.Errorf("parseBitrateKbps(%q) should fail", input)
		}
	}
}

func TestParseServerCertHex(t *testing.T) {
	priv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "Sunshine"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
	}
	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatal(err)
	}
	pemBytes := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})

	// Sunshine sends hex-encoded PEM
	if cert, err := parseServerCertHex(hex.EncodeToString(pemBytes)); err != nil || !bytes.Equal(cert.Raw, der) {
		t.Fatalf("PEM-in-hex parse failed: err=%v", err)
	}
	// GFE sends hex-encoded DER
	if cert, err := parseServerCertHex(hex.EncodeToString(der)); err != nil || !bytes.Equal(cert.Raw, der) {
		t.Fatalf("DER-in-hex parse failed: err=%v", err)
	}
}
