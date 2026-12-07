package main

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"scrmux/consts"
	"scrmux/linuxRecorder/config"
	"time"
)

func (s *Session) initWaylandEnv() error {
	xdgRuntimeDir := os.Getenv("XDG_RUNTIME_DIR")
	if xdgRuntimeDir == "" {
		xdgRuntimeDir = fmt.Sprintf("/run/user/%d", os.Getuid())
		err := os.MkdirAll(xdgRuntimeDir, 0700)
		if err != nil {
			return fmt.Errorf("Create XDG_RUNTIME_DIR Failed: %v", err)
		}
		os.Setenv("XDG_RUNTIME_DIR", xdgRuntimeDir)
	}

	s.xdgRuntimeDir = xdgRuntimeDir

	// 启动前清理残留的 Wayland Socket 和 Sway IPC Socket，避免冲突
	files, _ := filepath.Glob(filepath.Join(xdgRuntimeDir, "wayland-[0-9]*"))
	for _, f := range files {
		os.Remove(f)
	}
	files, _ = filepath.Glob(filepath.Join(xdgRuntimeDir, "sway-ipc.*.sock"))
	for _, f := range files {
		os.Remove(f)
	}
	return nil
}

func (s *Session) launchWaylandSession(width int, height int, frameRate int) error {
	if s.xdgRuntimeDir == "" {
		return fmt.Errorf("XDG_RUNTIME_DIR is not set")
	}
	swayConfig := filepath.Join(s.xdgRuntimeDir, "sway-headless.conf")
	configContent := config.GetSwayHeadlessConf(width, height, fmt.Sprintf("%d", frameRate))
	os.WriteFile(swayConfig, []byte(configContent), 0600)

	swayCmd := exec.CommandContext(s.ctx, "sway", "--unsupported-gpu", "-c", swayConfig)
	// swayEnv := envWithoutKey(os.Environ(), "WLR_LIBINPUT_NO_DEVICES")
	swayCmd.Env = append(os.Environ(),
		// 必须同时开启 headless 和 libinput
		"WLR_BACKENDS=headless,libinput",
		// 告诉 libseat 去找 seatd 代理，不要自己动 tty
		"SEATD_SOCK=/run/seatd.sock",
		// 此处设为 1 只是为了“跳过由0个设备引发的启动时崩溃”，绝不会禁用 libinput
		"WLR_LIBINPUT_NO_DEVICES=1",
		// "WLR_RENDERER=pixman", // 强制使用软件渲染，避免某些 GPU 驱动的兼容性问题
	)
	swayCmd.Stdout = os.Stdout
	swayCmd.Stderr = os.Stderr

	if err := s.SpawnProcess(swayCmd, "Sway"); err != nil {
		return err
	}
	return nil
}

func (s *Session) waitWaylandReady() error {
	xdgRuntimeDir := os.Getenv("XDG_RUNTIME_DIR")
	if xdgRuntimeDir == "" {
		xdgRuntimeDir = fmt.Sprintf("/run/user/%d", os.Getuid())
		log.Printf("Warn: XDG_RUNTIME_DIR not set, defaulting to %s\n", xdgRuntimeDir)
	}
	for i := 0; i < 50; i++ {
		if s.displayName == "" {
			files, _ := filepath.Glob(filepath.Join(xdgRuntimeDir, "wayland-[0-9]*"))
			if len(files) > 0 {
				s.displayName = filepath.Base(files[0])
			}
		}
		if s.swaySock == "" {
			files, _ := filepath.Glob(filepath.Join(xdgRuntimeDir, "sway-ipc.*.sock"))
			if len(files) > 0 {
				s.swaySock = filepath.Base(files[0])
			}
		}
		if s.displayName != "" && s.swaySock != "" {
			log.Printf("Wayland session ready: DISPLAY=%s, SWAYSOCK=%s\n", s.displayName, s.swaySock)
			return nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	return fmt.Errorf("Sway headless Timeout")
}

// 补充类似于 XvfbSession 的 RunCmd 命令
func (s *Session) WaylandRunCmd(cmdStr string) int {
	cmd := exec.CommandContext(s.ctx, "swaymsg", "exec", cmdStr)

	xdgRuntimeDir := os.Getenv("XDG_RUNTIME_DIR")
	if xdgRuntimeDir == "" {
		xdgRuntimeDir = fmt.Sprintf("/run/user/%d", os.Getuid())
	}

	swaySock := s.swaySock
	if swaySock != "" && !filepath.IsAbs(swaySock) {
		swaySock = filepath.Join(xdgRuntimeDir, swaySock)
	}

	cmd.Env = append(os.Environ(),
		fmt.Sprintf("XDG_RUNTIME_DIR=%s", xdgRuntimeDir),
	)
	if swaySock != "" {
		cmd.Env = append(cmd.Env, fmt.Sprintf("SWAYSOCK=%s", swaySock))
	}

	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr

	// swaymsg 本身是个执行完就会马上退出的短命命令
	if err := s.SpawnProcess(cmd, "swaymsg"); err != nil {
		log.Println("启动命令失败:", err)
		return -1
	}
	return 0
}

func (s *Session) StartWfRecorder(codec string, resolution string, bitRate string, frameRate int) error {
	// wf-recorder 依赖系统 libavcodec，使用 PATH 中的 ffmpeg 探测系统支持的编码器
	sysFFmpeg := "ffmpeg"
	if p, err := exec.LookPath("ffmpeg"); err == nil {
		sysFFmpeg = p
	}

	var encoder string
	switch codec {
	case consts.CODEC_TYPE_H264:
		encoder = resolveBestEncoder(sysFFmpeg, consts.CODEC_TYPE_H264)
	case "hevc", consts.CODEC_TYPE_H265:
		codec = "hevc" // wf-recorder 里统一叫 hevc
		encoder = resolveBestEncoder(sysFFmpeg, consts.CODEC_TYPE_H265)
	default:
		return fmt.Errorf("不支持的编码格式: %s", codec)
	}

	pr, pw, err := os.Pipe()
	if err != nil {
		return err
	}

	args := []string{
		"--output", "HEADLESS-1",
		"--muxer", codec,
		"--codec", encoder,
		"--file", "/dev/fd/3",
		"-x", "yuv420p",
		"-D",
	}

	// 仅软编附加 preset/tune 与 x264/x265 私有参数，避免硬件编码器拒收未知参数
	if encoder == "libx264" || encoder == "libx265" {
		args = append(args,
			"-p", "preset=veryfast",
			"-p", "tune=zerolatency",
		)
	}

	if codec == consts.CODEC_TYPE_H264 {
		args = append(args,
			"-p", "profile=baseline",
			"-p", "level=4.1",
		)
		if encoder == "libx264" {
			args = append(args, "-p", "x264-params=sliced-threads=0:slices=1:aq-mode=2")
		}
	} else if codec == "hevc" {
		args = append(args, "-p", "profile=main")
	}

	log.Printf("Starting wf-recorder with codec %s, encoder %s, resolution %s, bitrate %s, framerate %d\n", codec, encoder, resolution, bitRate, frameRate)

	args = append(args,
		"-p", "b="+bitRate,
		"-p", "g=120",
		"-p", "keyint_min=120",
		"-p", "scenecut=0",
	)
	if encoder == "libx264" || encoder == "libx265" {
		args = append(args, "-p", "slices=1")
	}

	cmd := exec.CommandContext(s.ctx, "wf-recorder", args...)
	xdgRuntimeDir := os.Getenv("XDG_RUNTIME_DIR")
	cmd.Env = append(os.Environ(),
		fmt.Sprintf("XDG_RUNTIME_DIR=%s", xdgRuntimeDir),
		fmt.Sprintf("WAYLAND_DISPLAY=%s", s.displayName),
	)
	cmd.ExtraFiles = []*os.File{pw}
	cmd.Stdin = nil
	cmd.Stderr = os.Stderr

	if err := s.SpawnProcess(cmd, "wf-recorder"); err != nil {
		pw.Close()
		pr.Close()
		return err
	}

	pw.Close()
	s.recorderOutput = pr
	return nil
}
