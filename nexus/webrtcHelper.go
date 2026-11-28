package nexus

import (
	"fmt"
	"scrmux/consts"

	"github.com/pion/rtp"
	"github.com/pion/rtp/codecs"
)

func GeneratePacketizer(mtu uint16, videoCodec string) (rtp.Packetizer, error) {
	switch videoCodec {
	case consts.CODEC_TYPE_H264:
		return rtp.NewPacketizer(
			mtu,
			0,
			0,
			&codecs.H264Payloader{},
			rtp.NewRandomSequencer(),
			90000,
		), nil
	case consts.CODEC_TYPE_H265:
		return rtp.NewPacketizer(
			mtu,
			0,
			0,
			&codecs.H265Payloader{},
			rtp.NewRandomSequencer(),
			90000,
		), nil
	case consts.CODEC_TYPE_AV1:
		return rtp.NewPacketizer(
			mtu,
			0,
			0,
			&codecs.AV1Payloader{},
			rtp.NewRandomSequencer(),
			90000,
		), nil
	default:
		return nil, fmt.Errorf("unsupported video codec: %s", videoCodec)
	}
}
