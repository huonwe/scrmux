package utils

import (
	"fmt"
	"net"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// IPv6InterfaceIndex returns the interface index used for IPv6 zone identifiers.
func IPv6InterfaceIndex(iface net.Interface) (int, error) {
	size := uint32(15000)
	for {
		buf := make([]byte, size)
		first := (*windows.IpAdapterAddresses)(unsafe.Pointer(&buf[0]))
		err := windows.GetAdaptersAddresses(syscall.AF_UNSPEC, 0, 0, first, &size)
		if err == windows.ERROR_BUFFER_OVERFLOW && size > uint32(len(buf)) {
			continue
		}
		if err != nil {
			return 0, fmt.Errorf("get adapter addresses: %w", err)
		}
		for adapter := first; adapter != nil; adapter = adapter.Next {
			if adapter.IfIndex == uint32(iface.Index) || (adapter.IfIndex == 0 && adapter.Ipv6IfIndex == uint32(iface.Index)) {
				if adapter.Ipv6IfIndex == 0 {
					return 0, fmt.Errorf("adapter %s has no IPv6 index", iface.Name)
				}
				return int(adapter.Ipv6IfIndex), nil
			}
		}
		return 0, fmt.Errorf("adapter %s not found", iface.Name)
	}
}
