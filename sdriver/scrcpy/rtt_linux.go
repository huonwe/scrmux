//go:build linux

package scrcpy

import (
	"net"
	"time"

	"golang.org/x/sys/unix"
)

func readTCPConnRTT(tcpConn *net.TCPConn) (time.Duration, error) {
	rawConn, err := tcpConn.SyscallConn()
	if err != nil {
		return 0, err
	}

	var (
		info    *unix.TCPInfo
		sockErr error
	)
	if err := rawConn.Control(func(fd uintptr) {
		info, sockErr = unix.GetsockoptTCPInfo(int(fd), unix.IPPROTO_TCP, unix.TCP_INFO)
	}); err != nil {
		return 0, err
	}
	if sockErr != nil {
		return 0, sockErr
	}

	// Linux 下 info.Rtt 单位为微秒 (us)
	return time.Duration(info.Rtt) * time.Microsecond, nil
}
