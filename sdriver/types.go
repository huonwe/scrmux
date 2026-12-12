package sdriver

// type DriverConfig map[string]string
type ConfigParamDescription struct {
	Name     string   `json:"name"`
	Type     string   `json:"type"`
	Required bool     `json:"required"`
	Default  any      `json:"default,omitempty"`
	Options  []string `json:"options,omitempty"`
	Max      int      `json:"max,omitempty"`
	Min      int      `json:"min,omitempty"`
	Step     int      `json:"step,omitempty"`
	Unit     string   `json:"unit,omitempty"`
	// if true, the frontend can show this config param more prominently, like in a badge or highlight it in the UI, to indicate it's important or commonly used.
	Badge bool `json:"badge,omitempty"`

	Description string `json:"description"`
}
type AVBox struct {
	Data       []byte // H.264/H.265/AV1/.../Opus 裸流数据
	PTS        uint64 // 相对开始时间的 PTS (Presentation Timestamp)
	Type       int    // 0: video, 1: audio
	NoDuration bool   // 是否不占用时间轴（如某些特殊的配置帧）
	IsKeyFrame bool   // 由驱动确认的完整视频关键帧
}

type MediaMeta struct {
	VideoCodec string `json:"video_codec"`
	Width      uint32 `json:"width"`
	Height     uint32 `json:"height"`
	FPS        uint32 `json:"fps"`
	AudioCodec string `json:"audio_codec"`
}

type DriverCaps struct {
	Abilities byte `json:"abilities"` // 0b00001: can_clipboard, 0b00010: can_uhid, 0b00100: can_input, 0b01000: can_audio, 0b10000: can_video
	Platform  byte `json:"platform"`  // 0b0001: Android, 0b0010: Linux, 0b0100: Windows, 0b1000: MacOS
	Protocol  byte `json:"protocol"`  // 0b11: Scrcpy, 0b10: Sunshine/GameStream, 0b01: VNC, 0b00: Unknown
}

func (d DriverCaps) IsAndroid() bool {
	return d.Platform == PLATFORM_ANDROID
}
func (d DriverCaps) IsLinux() bool {
	return d.Platform == PLATFORM_LINUX
}
func (d DriverCaps) IsWindows() bool {
	return d.Platform == PLATFORM_WINDOWS
}
func (d DriverCaps) IsMacOS() bool {
	return d.Platform == PLATFORM_MACOS
}
func (d DriverCaps) IsUnknown() bool {
	return d.Platform == PLATFORM_UNKNOWN
}

func (d DriverCaps) CanClipboard() bool {
	return (d.Abilities & ABILITY_CAN_CLIPBOARD) != 0
}
func (d DriverCaps) CanUHID() bool {
	return (d.Abilities & ABILITY_CAN_UHID) != 0
}
func (d DriverCaps) CanInput() bool {
	return (d.Abilities & ABILITY_CAN_INPUT) != 0
}
func (d DriverCaps) CanAudio() bool {
	return (d.Abilities & ABILITY_CAN_AUDIO) != 0
}
func (d DriverCaps) CanVideo() bool {
	return (d.Abilities & ABILITY_CAN_VIDEO) != 0
}
func (d DriverCaps) CanShell() bool {
	return (d.Abilities & ABILITY_CAN_SHELL) != 0
}

const (
	ABILITY_CAN_CLIPBOARD = 0b000001
	ABILITY_CAN_UHID      = 0b000010
	ABILITY_CAN_INPUT     = 0b000100
	ABILITY_CAN_AUDIO     = 0b001000
	ABILITY_CAN_VIDEO     = 0b010000
	ABILITY_CAN_SHELL     = 0b100000
	PLATFORM_UNKNOWN      = 0b0000
	PLATFORM_ANDROID      = 0b0001
	PLATFORM_LINUX        = 0b0010
	PLATFORM_WINDOWS      = 0b0100
	PLATFORM_MACOS        = 0b1000

	PROTOCOL_SCRCPY     = 0b11
	PROTOCOL_SUNSHINE   = 0b10
	PROTOCOL_GAMESTREAM = 0b10
	PROTOCOL_VNC        = 0b01
	PROTOCOL_UNKNOWN    = 0b00
)
