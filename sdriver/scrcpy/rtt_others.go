//go:build !linux && !darwin && !windows

package scrcpy

import (
	"errors"
	"net"
	"time"
)

func readTCPConnRTT(*net.TCPConn) (time.Duration, error) {
	return 0, errors.New("tcp rtt inspection is not supported on this platform")
}
