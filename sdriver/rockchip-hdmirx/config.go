package rockchiphdmirx

import "scrmux/sdriver"

func ConfigDescription() []sdriver.ConfigParamDescription {
	return []sdriver.ConfigParamDescription{
		{Name: "device", Type: "string", Required: false, Default: "auto", Description: "HDMI RX V4L2 device, e.g. /dev/video0"},
		{Name: "ffmpeg", Type: "string", Required: false, Default: "/usr/lib/jellyfin-ffmpeg/ffmpeg", Description: "FFmpeg executable with RKMPP encoders"},
		// {Name: "video_codec", Type: "string", Required: true, Default: consts.CODEC_TYPE_H264, Options: []string{consts.CODEC_TYPE_H264, consts.CODEC_TYPE_H265}, Badge: true, Description: "hardware video codec"},
		{Name: "video_bit_rate", Type: "slider", Required: true, Default: 8, Unit: "Mbps", Min: 1, Max: 100, Step: 1, Badge: true, Description: "video bit rate"},
		{Name: "frame_rate", Type: "integer", Required: false, Default: 60, Options: []string{"30", "60", "90", "120"}, Description: "capture frame rate"},
		{Name: "resolution", Type: "string", Required: true, Default: "1920x1080", Options: []string{"3840x2160", "2560x1600", "2560x1440", "1920x1080", "1280x720"}, Badge: true, Description: "resolution (might not work)"},
	}
}
