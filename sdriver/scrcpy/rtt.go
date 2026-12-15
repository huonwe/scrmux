package scrcpy

import (
	"errors"
	"net"
	"time"
)

// tcpConnRTT 读取操作系统内核维护的 TCP 平滑 RTT
func tcpConnRTT(conn net.Conn) (time.Duration, error) {
	if addr, ok := conn.RemoteAddr().(*net.TCPAddr); ok && addr.IP.IsLoopback() {
		return 0, errors.New("loopback connection")
	}
	tcpConn, ok := conn.(*net.TCPConn)
	if !ok {
		return 0, errors.New("not a *net.TCPConn")
	}
	return readTCPConnRTT(tcpConn)
}
