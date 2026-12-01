//go:build !windows

package utils

import "net"

func ipv6InterfaceIndex(iface net.Interface) (int, error) {
	return iface.Index, nil
}
