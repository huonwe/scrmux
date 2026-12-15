package scrcpy

import (
	"errors"
	"net"
	"time"

	"golang.org/x/sys/unix"
)

// tcpConnRTT 读取 Linux 内核维护的 TCP 平滑 RTT
func tcpConnRTT(conn net.Conn) (time.Duration, error) {
	tcpConn, ok := conn.(*net.TCPConn)
	if !ok {
		return 0, errors.New("not a *net.TCPConn")
	}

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
