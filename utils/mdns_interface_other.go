//go:build !windows

package utils

import "net"

// IPv6InterfaceIndex returns the interface index used for IPv6 zone identifiers.
func IPv6InterfaceIndex(iface net.Interface) (int, error) {
	return iface.Index, nil
}
