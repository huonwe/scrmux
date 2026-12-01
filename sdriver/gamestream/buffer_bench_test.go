package gamestream

import (
	"crypto/aes"
	"crypto/cipher"
	"scrmux/sdriver/comm"
	"testing"
)

var benchmarkBuffer []byte

func BenchmarkAudioDecryptBuffer(b *testing.B) {
	block, err := aes.NewCipher(make([]byte, 16))
	if err != nil {
		b.Fatal(err)
	}
	ciphertext := make([]byte, 256)
	iv := make([]byte, aes.BlockSize)
	for _, mode := range []string{"allocate", "linear-copy", "linear-direct"} {
		b.Run(mode, func(b *testing.B) {
			buffer := comm.NewLinearBuffer(4 * 1024 * 1024)
			scratch := make([]byte, len(ciphertext))
			b.ReportAllocs()
			b.SetBytes(int64(len(ciphertext)))
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				var dst []byte
				switch mode {
				case "allocate":
					dst = make([]byte, len(ciphertext))
					cipher.NewCBCDecrypter(block, iv).CryptBlocks(dst, ciphertext)
				case "linear-copy":
					cipher.NewCBCDecrypter(block, iv).CryptBlocks(scratch, ciphertext)
					dst = buffer.Get(len(scratch))
					copy(dst, scratch)
				case "linear-direct":
					dst = buffer.Get(len(ciphertext))
					cipher.NewCBCDecrypter(block, iv).CryptBlocks(dst, ciphertext)
				}
				benchmarkBuffer = dst
			}
		})
	}
}

func BenchmarkVideoShardBuffer(b *testing.B) {
	packet := make([]byte, 1024)
	for _, mode := range []string{"allocate", "linear"} {
		b.Run(mode, func(b *testing.B) {
			scratch := fecScratch{buffer: comm.NewLinearBuffer(videoScratchSize)}
			b.ReportAllocs()
			b.SetBytes(int64(len(packet)))
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				var dst []byte
				if mode == "allocate" {
					dst = make([]byte, len(packet))
				} else {
					if i%255 == 0 {
						scratch.reset()
					}

					dst = scratch.get(len(packet))
				}
				copy(dst, packet)
				benchmarkBuffer = dst
			}
		})
	}
}

func BenchmarkVideoOutputBuffer(b *testing.B) {
	frame := make([]byte, 64*1024)
	for _, mode := range []string{"allocate", "linear"} {
		b.Run(mode, func(b *testing.B) {
			buffer := comm.NewLinearBuffer(4 * 1024 * 1024)
			b.ReportAllocs()
			b.SetBytes(int64(len(frame)))
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				var dst []byte
				if mode == "allocate" {
					dst = make([]byte, len(frame))
				} else {
					dst = buffer.Get(len(frame))
				}
				copy(dst, frame)
				benchmarkBuffer = dst
			}
		})
	}
}
