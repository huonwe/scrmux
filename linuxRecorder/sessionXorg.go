package main

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"scrmux/consts"
	"scrmux/linuxRecorder/config"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

func (s *Session) launchXorgSession(width int, height int, frameRate int) error {
	configPath, logPath, err := writeXorgConfig(width, height, 24)
	if err != nil {
		return fmt.Errorf("failed to write Xorg config: %w", err)
	}
	s.xorgConfigPath = configPath
	s.xorgLogPath = logPath

	// 👇 将 "Xorg" 改为 "X" 或者是绝对路径 "/usr/bin/X"
	xorgCmd := exec.Command("X",
		s.X11Display, // 使用我们指定的显示器 :99
		"-config", configPath,
		"-noreset",
		"-nolisten", "tcp",
		// "-keeptty",  // 之前加的这个可以先注释掉
		"-sharevts",
		"+extension", "GLX",
		"+extension", "RANDR",
		"+extension", "RENDER",
		"vt7",
		"-logfile", logPath,
	)
	xorgCmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	xorgCmd.Stderr = os.Stderr
	// Patch for Mali GPU
	// If you have a Mali GPU, you might need to set LD_LIBRARY_PATH to find the driver libraries. Adjust the path as needed for your system.
	if fileExists("/usr/lib/aarch64-linux-gnu/mali") {
		xorgCmd.Env = append(os.Environ(),
			"LD_LIBRARY_PATH=/usr/lib/aarch64-linux-gnu/mali:$LD_LIBRARY_PATH",
		)
	}

	if err := s.SpawnProcess(xorgCmd, "Xorg"); err != nil {
		return err
	}
	return nil

}

func writeXorgConfig(width, height, depth int) (string, string, error) {
	configFile, err := os.CreateTemp("", "scrmux-xorg-*.conf")
	if err != nil {
		return "", "", err
	}
	defer configFile.Close()

	logFile, err := os.CreateTemp("", "scrmux-xorg-*.log")
	if err != nil {
		os.Remove(configFile.Name())
		return "", "", err
	}
	logFile.Close()

	var driver string
	if fileExists("/dev/dri/card0") {
		driver = "modesetting"
	} else {
		driver = "dummy"
	}
	configContent := config.GetXorgConfig(driver, width, height, depth)

	if _, err := configFile.WriteString(configContent); err != nil {
		os.Remove(configFile.Name())
		os.Remove(logFile.Name())
		return "", "", fmt.Errorf("failed to write Xorg config: %w", err)
	}

	return configFile.Name(), logFile.Name(), nil
}

var x11GrabCache sync.Map // key: ffmpegBin -> bool

func supportsX11Grab(ffmpegBin string) bool {
	if v, ok := x11GrabCache.Load(ffmpegBin); ok {
		return v.(bool)
	}
	cmd := exec.Command(ffmpegBin, "-hide_banner", "-demuxers")
	cmd.Env = appendJellyfinEnv(os.Environ(), ffmpegBin)
	out, err := cmd.Output()
	supported := err == nil && strings.Contains(string(out), "x11grab")
	x11GrabCache.Store(ffmpegBin, supported)
	return supported
}

// normalizeFFmpegBitrate 将无单位纯数字码率转换为 FFmpeg 单位（<=500 视为 Mbps，否则为 kbps）。
func normalizeFFmpegBitrate(bitRate string) string {
	s := strings.TrimSpace(bitRate)
	if v, err := strconv.Atoi(s); err == nil && v > 0 {
		if v <= 500 {
			return strconv.Itoa(v) + "M"
		}
		return strconv.Itoa(v) + "k"
	}
	return s
}

func (s *Session) StartFFmpeg(codec string, resolution string, bitRate string, frameRate int) error {
	ffmpegBin := resolveFFmpegBinary()
	sysFFmpeg := "ffmpeg"
	if p, err := exec.LookPath("ffmpeg"); err == nil {
		sysFFmpeg = p
	}

	var bestEncoder string
	switch codec {
	case consts.CODEC_TYPE_H264:
		bestEncoder = resolveBestEncoder(ffmpegBin, consts.CODEC_TYPE_H264)
	case consts.CODEC_TYPE_H265, "hevc":
		codec = "hevc" // 统一格式名，供 ffmpeg 的 -f 参数使用
		bestEncoder = resolveBestEncoder(ffmpegBin, consts.CODEC_TYPE_H265)
	default:
		return fmt.Errorf("不支持的编码格式: %s", codec)
	}

	isSoftware := bestEncoder == "libx264" || bestEncoder == "libx265"
	hasGrab := supportsX11Grab(ffmpegBin)

	// 若选中的 ffmpeg 不支持 x11grab 且最终回退到了软编，直接用系统 ffmpeg 单进程执行
	if !hasGrab && isSoftware {
		ffmpegBin = sysFFmpeg
		hasGrab = true
	}

	normBitRate := normalizeFFmpegBitrate(bitRate)
	log.Printf("FFmpeg binary: %s (x11grab=%v), Encoder: %s, Bitrate: %s\n", ffmpegBin, hasGrab, bestEncoder, normBitRate)

	var encArgs []string
	if strings.HasSuffix(bestEncoder, "_vaapi") {
		encArgs = append(encArgs, "-vaapi_device", "/dev/dri/renderD128")
	}

	// 根据是否支持 x11grab 决定输入源：直接抓屏 或 从 pipe:0 接收系统 ffmpeg 的 rawvideo
	if hasGrab {
		encArgs = append(encArgs,
			"-f", "x11grab",
			"-framerate", strconv.Itoa(frameRate),
			"-video_size", resolution,
			"-i", s.X11Display,
		)
	} else {
		encArgs = append(encArgs,
			"-fflags", "nobuffer",
			"-flags", "low_delay",
			"-threads", "2",
			"-f", "rawvideo",
			"-pix_fmt", "bgr0",
			"-s", resolution,
			"-r", strconv.Itoa(frameRate),
			"-i", "pipe:0",
		)
	}

	switch {
	case strings.HasSuffix(bestEncoder, "_rkmpp"):
		encArgs = append(encArgs,
			"-c:v", bestEncoder,
			"-rc_mode", "CBR",
		)
	case strings.HasSuffix(bestEncoder, "_vaapi"):
		encArgs = append(encArgs,
			"-vf", "format=nv12,hwupload",
			"-c:v", bestEncoder,
			"-rc_mode", "CBR",
		)
	case strings.HasSuffix(bestEncoder, "_nvenc"):
		encArgs = append(encArgs,
			"-c:v", bestEncoder,
			"-preset", "p1",
			"-tune", "ull",
			"-rc", "cbr",
			"-zerolatency", "1",
			"-pix_fmt", "yuv420p",
		)
	case strings.HasSuffix(bestEncoder, "_qsv"):
		encArgs = append(encArgs,
			"-c:v", bestEncoder,
			"-preset", "veryfast",
			"-look_ahead", "0",
			"-pix_fmt", "nv12",
		)
	case strings.HasSuffix(bestEncoder, "_amf"):
		encArgs = append(encArgs,
			"-c:v", bestEncoder,
			"-usage", "ultralowlatency",
			"-rc", "cbr",
			"-pix_fmt", "yuv420p",
		)
	default: // libx264 / libx265
		encArgs = append(encArgs,
			"-c:v", bestEncoder,
			"-preset", "ultrafast",
			"-tune", "zerolatency",
			"-pix_fmt", "yuv420p",
		)
	}

	encArgs = append(encArgs,
		"-b:v", normBitRate,
		"-maxrate", normBitRate,
		"-g", "120",
		"-bf", "0",
	)

	if codec == consts.CODEC_TYPE_H264 {
		encArgs = append(encArgs,
			"-profile:v", "baseline",
			"-level", "4.1",
		)
	} else if codec == "hevc" {
		encArgs = append(encArgs,
			"-profile:v", "main",
		)
	}

	encArgs = append(encArgs,
		"-f", codec,
		"pipe:3",
	)

	// 创建编码输出管道 (pipe:3)
	pr, pw, err := os.Pipe()
	if err != nil {
		return err
	}

	eBin, eArgs := wrapWithBigCoreAffinity(ffmpegBin, encArgs)
	encCmd := exec.CommandContext(s.ctx, eBin, eArgs...)
	encCmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	encCmd.ExtraFiles = []*os.File{pw}
	encCmd.Stderr = os.Stderr

	var grabPipeR, grabPipeW *os.File
	if hasGrab {
		encCmd.Env = appendJellyfinEnv(append(os.Environ(), fmt.Sprintf("DISPLAY=%s", s.X11Display)), ffmpegBin)
		encCmd.Stdin = nil
	} else {
		// 双进程模式：系统 ffmpeg 负责 x11grab -> 管道 -> jellyfin-ffmpeg 负责 rkmpp 硬编
		grabPipeR, grabPipeW, err = os.Pipe()
		if err != nil {
			pw.Close()
			pr.Close()
			return err
		}

		grabArgs := []string{
			"-hide_banner", "-loglevel", "error",
			"-threads", "1",
			"-f", "x11grab",
			"-framerate", strconv.Itoa(frameRate),
			"-video_size", resolution,
			"-i", s.X11Display,
			"-f", "rawvideo",
			"-pix_fmt", "bgr0",
			"pipe:1",
		}
		gBin, gArgs := wrapWithBigCoreAffinity(sysFFmpeg, grabArgs)
		grabCmd := exec.CommandContext(s.ctx, gBin, gArgs...)
		grabCmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		grabCmd.Env = append(os.Environ(), fmt.Sprintf("DISPLAY=%s", s.X11Display))
		grabCmd.Stdout = grabPipeW
		grabCmd.Stderr = os.Stderr

		if err := grabCmd.Start(); err != nil {
			grabPipeR.Close()
			grabPipeW.Close()
			pw.Close()
			pr.Close()
			return fmt.Errorf("x11grab 采集进程启动失败: %w", err)
		}
		// 父进程关闭写入端，确保编码器退出时采集进程能收到 SIGPIPE 随之退出
		grabPipeW.Close()
		go func() { _ = grabCmd.Wait() }()

		encCmd.Env = appendJellyfinEnv(os.Environ(), ffmpegBin)
		encCmd.Stdin = grabPipeR
	}

	log.Printf("Running FFmpeg command: %s\n", strings.Join(encCmd.Args, " "))

	if err := s.SpawnProcess(encCmd, "FFmpeg"); err != nil {
		log.Printf("FFmpeg 启动失败: %v", err)
		if grabPipeR != nil {
			grabPipeR.Close()
		}
		pw.Close()
		pr.Close()
		return err
	}

	if grabPipeR != nil {
		grabPipeR.Close()
	}
	pw.Close()

	s.recorderOutput = pr
	return nil
}
func (s *Session) X11RunXfce4Session() {
	// 等待 1 秒让 Xvfb 初始化完成
	cmd := exec.CommandContext(s.ctx, "dbus-run-session", "xfce4-session")
	cmd.Env = append(os.Environ(), "DISPLAY="+s.X11Display)
	if err := s.SpawnProcess(cmd, "xfce4-session"); err != nil {
		log.Println("failed to start Xfce4 session:", err)
	}
}

func (s *Session) X11RunCmd(cmdStr string) {
	cmd := exec.CommandContext(s.ctx, "bash", "-c", cmdStr)
	cmd.Env = append(os.Environ(), "DISPLAY="+s.X11Display)

	// 对于直接通过 runCmd 运行的随意短命令，我们也走统一后台防僵尸处理即可
	if err := s.SpawnProcess(cmd, "x11-runcmd"); err != nil {
		log.Println("failed to run command:", err)
	}
}

func (s *Session) waitX11Ready() error {
	// 等待 Xvfb 的 Socket 文件生成，最多等 5 秒
	tmpDir := os.Getenv("TMPDIR")
	if tmpDir == "" {
		tmpDir = "/tmp"
	}
	socketFile := filepath.Join(tmpDir, ".X11-unix", fmt.Sprintf("X%s", strings.TrimPrefix(s.X11Display, ":")))
	xvfbReady := false
	for i := 0; i < 50; i++ { // 50 * 100ms = 5秒
		if _, err := os.Stat(socketFile); err == nil {
			xvfbReady = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}

	if !xvfbReady {
		return fmt.Errorf("Xvfb Timeout! Socket file not found: %s", socketFile)
	}
	s.X11RunXfce4Session()
	return nil
}

func (s *Session) findX11Display() {
	tmpDir := "/tmp/.X11-unix"
	for i := 0; i < 20; i++ {
		files, _ := filepath.Glob(filepath.Join(tmpDir, "X*"))
		if len(files) > 0 {
			for _, f := range files {
				displayNum := strings.TrimPrefix(filepath.Base(f), "X")
				s.X11Display = ":" + displayNum
			}
			log.Printf("Found Xwayland display: %s\n", s.X11Display)
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
}
