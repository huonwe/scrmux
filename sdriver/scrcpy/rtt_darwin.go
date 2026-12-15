//go:build darwin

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
		info    *unix.TCPConnectionInfo
		sockErr error
	)
	if err := rawConn.Control(func(fd uintptr) {
		info, sockErr = unix.GetsockoptTCPConnectionInfo(int(fd), unix.IPPROTO_TCP, unix.TCP_CONNECTION_INFO)
	}); err != nil {
		return 0, err
	}
	if sockErr != nil {
		return 0, sockErr
	}

	// macOS XNU 内核下 info.Srtt 单位为毫秒 (ms)
	return time.Duration(info.Srtt) * time.Millisecond, nil
}
