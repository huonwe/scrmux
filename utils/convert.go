package utils

import (
	"fmt"
	"math"
	"strconv"
)

// ParseMbps converts Mbps to the nearest whole unit at the requested scale.
func ParseMbps(value string, unitsPerMbps int) (int, error) {
	mbps, err := strconv.ParseFloat(value, 64)
	if err != nil || math.IsNaN(mbps) || math.IsInf(mbps, 0) {
		return 0, fmt.Errorf("invalid Mbps value: %q", value)
	}
	scaled := math.Round(mbps * float64(unitsPerMbps))
	maxInt := float64(int(^uint(0) >> 1))
	if scaled >= maxInt || scaled <= -maxInt {
		return 0, fmt.Errorf("Mbps value out of range: %q", value)
	}
	return int(scaled), nil
}

func ParseBitrate(bitrateStr string) (int, error) {
	var bitrate int
	var multiplier int = 1

	if len(bitrateStr) == 0 {
		return 0, nil
	}

	lastChar := bitrateStr[len(bitrateStr)-1]
	switch lastChar {
	case 'K', 'k':
		multiplier = 1000
		bitrateStr = bitrateStr[:len(bitrateStr)-1]
	case 'M', 'm':
		multiplier = 1000000
		bitrateStr = bitrateStr[:len(bitrateStr)-1]
	case 'G', 'g':
		multiplier = 1000000000
		bitrateStr = bitrateStr[:len(bitrateStr)-1]
	}

	var err error
	bitrate, err = strconv.Atoi(bitrateStr)
	if err != nil {
		return 0, fmt.Errorf("invalid bitrate format: %s", bitrateStr)
	}

	return bitrate * multiplier, nil
}
