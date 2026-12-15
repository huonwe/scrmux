//go:build windows

package scrcpy

import (
	"net"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// SIO_TCP_INFO = _WSAIORW(IOC_VENDOR, 39)
const sioTCPInfo = 0xD8000027

// 对应 Windows mstcpip.h 中的 TCP_INFO_v0（88 字节）
type tcpInfoV0 struct {
	State             uint32
	Mss               uint32
	ConnectionTimeMs  uint64
	TimestampsEnabled uint8
	_                 [3]byte // 4 字节对齐填充
	RttUs             uint32
	MinRttUs          uint32
	BytesInFlight     uint32
	Cwnd              uint32
	SndWnd            uint32
	RcvWnd            uint32
	RcvBuf            uint32
	BytesOut          uint64
	BytesIn           uint64
	BytesReordered    uint32
	BytesRetrans      uint32
	FastRetrans       uint32
	DupAcksIn         uint32
	TimeoutEpisodes   uint32
	SynRetrans        uint8
	_                 [3]byte // 结构体尾部对齐填充
}

func readTCPConnRTT(tcpConn *net.TCPConn) (time.Duration, error) {
	rawConn, err := tcpConn.SyscallConn()
	if err != nil {
		return 0, err
	}

	var (
		infoVersion   uint32 = 0 // 请求 TCP_INFO_v0
		info          tcpInfoV0
		bytesReturned uint32
		sockErr       error
	)
	if err := rawConn.Control(func(fd uintptr) {
		sockErr = windows.WSAIoctl(
			windows.Handle(fd),
			sioTCPInfo,
			(*byte)(unsafe.Pointer(&infoVersion)),
			uint32(unsafe.Sizeof(infoVersion)),
			(*byte)(unsafe.Pointer(&info)),
			uint32(unsafe.Sizeof(info)),
			&bytesReturned,
			nil,
			0,
		)
	}); err != nil {
		return 0, err
	}
	if sockErr != nil {
		return 0, sockErr
	}

	// Windows 下 info.RttUs 单位为微秒 (us)
	return time.Duration(info.RttUs) * time.Microsecond, nil
}
