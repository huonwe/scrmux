package main

import (
	"bytes"
	"os"
	"os/exec"
	"runtime"
	"scrmux/consts"
	"strings"
	"sync"
)

const jellyfinFFmpegPath = "/usr/lib/jellyfin-ffmpeg/ffmpeg"

var encoderProbeCache sync.Map // key: "ffmpegBin|encoder" -> bool

func isExecutableFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir() && info.Mode()&0111 != 0
}

// resolveFFmpegBinary 优先返回 /usr/lib/jellyfin-ffmpeg/ffmpeg，否则回退到 PATH 中的 ffmpeg。
func resolveFFmpegBinary() string {
	if isExecutableFile(jellyfinFFmpegPath) {
		return jellyfinFFmpegPath
	}
	if p, err := exec.LookPath("ffmpeg"); err == nil {
		return p
	}
	return "ffmpeg"
}

func appendJellyfinEnv(env []string, ffmpegBin string) []string {
	if ffmpegBin != jellyfinFFmpegPath {
		return env
	}
	const jfLib = "/usr/lib/jellyfin-ffmpeg/lib"
	for i, kv := range env {
		if strings.HasPrefix(kv, "LD_LIBRARY_PATH=") {
			oldVal := strings.TrimPrefix(kv, "LD_LIBRARY_PATH=")
			if !strings.Contains(oldVal, jfLib) {
				if oldVal == "" {
					env[i] = "LD_LIBRARY_PATH=" + jfLib
				} else {
					env[i] = "LD_LIBRARY_PATH=" + jfLib + ":" + oldVal
				}
			}
			return env
		}
	}
	return append(env, "LD_LIBRARY_PATH="+jfLib)
}

// resolveBestEncoder 按优先级探测可用编码器：RKMPP -> Intel -> NVIDIA -> AMD -> 软件编码。
func resolveBestEncoder(ffmpegBin string, codec string) string {
	isHEVC := codec == "hevc" || codec == consts.CODEC_TYPE_H265
	var candidates []string
	if isHEVC {
		candidates = []string{
			"hevc_rkmpp", // 1. Rockchip RKMPP
			"hevc_qsv",   // 2. Intel QSV
			"hevc_vaapi", //    Intel / AMD VAAPI
			"hevc_nvenc", // 3. NVIDIA NVENC
			"hevc_amf",   // 4. AMD AMF
		}
	} else {
		candidates = []string{
			"h264_rkmpp", // 1. Rockchip RKMPP
			"h264_qsv",   // 2. Intel QSV
			"h264_vaapi", //    Intel / AMD VAAPI
			"h264_nvenc", // 3. NVIDIA NVENC
			"h264_amf",   // 4. AMD AMF
		}
	}

	for _, enc := range candidates {
		if hasEncoderWithBin(ffmpegBin, enc) {
			return enc
		}
	}
	if isHEVC {
		return "libx265"
	}
	return "libx264"
}

// GetBestH264Encoder 自动检测最佳 H.264 编码器（优先 Jellyfin FFmpeg）。
func GetBestH264Encoder() string {
	return resolveBestEncoder(resolveFFmpegBinary(), consts.CODEC_TYPE_H264)
}

// GetBestHEVCEncoder 自动检测最佳 H.265 (HEVC) 编码器（优先 Jellyfin FFmpeg）。
func GetBestHEVCEncoder() string {
	return resolveBestEncoder(resolveFFmpegBinary(), consts.CODEC_TYPE_H265)
}

// HasEncoder 使用默认解析出的 FFmpeg 验证编码器及真实硬件驱动是否可用。
func HasEncoder(name string) bool {
	return hasEncoderWithBin(resolveFFmpegBinary(), name)
}

func hasEncoderWithBin(ffmpegBin string, name string) bool {
	cacheKey := ffmpegBin + "|" + name
	if v, ok := encoderProbeCache.Load(cacheKey); ok {
		return v.(bool)
	}

	var args []string
	if strings.HasSuffix(name, "_vaapi") {
		if _, err := os.Stat("/dev/dri/renderD128"); err != nil {
			encoderProbeCache.Store(cacheKey, false)
			return false
		}
		args = []string{
			"-hide_banner", "-v", "error",
			"-vaapi_device", "/dev/dri/renderD128",
			"-f", "lavfi", "-i", "color=c=black:s=256x256",
			"-vf", "format=nv12,hwupload",
			"-vframes", "1", "-c:v", name, "-f", "null", "-",
		}
	} else {
		args = []string{
			"-hide_banner", "-v", "error",
			"-f", "lavfi", "-i", "color=c=black:s=256x256",
			"-vframes", "1", "-c:v", name, "-f", "null", "-",
		}
	}

	cmd := exec.Command(ffmpegBin, args...)
	cmd.Env = appendJellyfinEnv(os.Environ(), ffmpegBin)
	ok := cmd.Run() == nil
	encoderProbeCache.Store(cacheKey, ok)
	return ok
}

func wrapWithBigCoreAffinity(bin string, args []string) (string, []string) {
	if runtime.NumCPU() >= 8 {
		if tasksetBin, err := exec.LookPath("taskset"); err == nil {
			return tasksetBin, append([]string{"-c", "4-7", bin}, args...)
		}
	}
	return bin, args
}

// SplitNALU 是 bufio.SplitFunc 的实现，用于切分 H.264 Annex B 流
// 它会返回包含起始码（00 00 00 01）在内的完整 NALU
func SplitNALU(data []byte, atEOF bool) (advance int, token []byte, err error) {
	// log.Println("NALU Data:", string(data))

	if atEOF && len(data) == 0 {
		return 0, nil, nil
	}
	// 查找起始码前缀 00 00 01
	// H.264 起始码可能是 00 00 01 (3 bytes) 或 00 00 00 01 (4 bytes)
	// 我们主要查找 00 00 01，然后判断前面是否还有一个 0

	// start 变量记录当前包的起始位置（包含起始码）
	start := 0

	// 如果数据开头不是 00 00 01 或 00 00 00 01，说明可能有些垃圾数据或上一包的残余（理论上不应发生）
	// 但为了健壮性，我们可以先定位到第一个起始码
	firstStart := bytes.Index(data, []byte{0, 0, 1})
	if firstStart == -1 {
		if atEOF {
			return len(data), nil, nil // 丢弃无法解析的数据
		}
		return 0, nil, nil // 等待更多数据
	}

	// 调整 start 位置，包含前导的 00 (如果是 4 字节起始码)
	if firstStart > 0 && data[firstStart-1] == 0 {
		start = firstStart - 1
	} else {
		start = firstStart
	}

	// 从 start + 3 开始查找*下一个*起始码
	// +3 是为了跳过当前的 00 00 01
	nextStart := bytes.Index(data[start+3:], []byte{0, 0, 1})

	if nextStart != -1 {
		// 找到了下一个起始码的位置（相对于 data[start+3:]）
		// 绝对位置是 start + 3 + nextStart
		end := start + 3 + nextStart

		// 检查下一个起始码前面是否还有一个 0 (构成 00 00 00 01)
		if data[end-1] == 0 {
			end--
		}

		// 返回当前完整的 NALU (从 start 到 end)
		// advance 设为 end，表示我们消费了这么多数据
		return end, data[start:end], nil
	}

	// 如果没找到下一个起始码，且已经 EOF，则剩余所有数据就是一个 NALU
	if atEOF {
		return len(data), data[start:], nil
	}

	// 如果没找到下一个起始码，且未 EOF，则请求更多数据
	// 注意：这里如果不返回 start 之前的垃圾数据，会导致 buffer 堆积，
	// 所以如果 start > 0，我们应该先丢弃 start 之前的垃圾
	if start > 0 {
		return start, nil, nil
	}

	return 0, nil, nil
}

func GetNalType(data []byte) byte {
	// 简单的辅助函数，用于日志，需跳过起始码
	// 找到第一个非0字节（通常是1），下一字节就是 header
	for i := 0; i < len(data)-1; i++ {
		if data[i] == 0 && data[i+1] == 1 {
			if i+2 < len(data) {
				return data[i+2] & 0x1F
			}
		}
	}
	return 0
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}
