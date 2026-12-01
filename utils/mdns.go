package utils

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/miekg/dns"
	"golang.org/x/net/ipv4"
	"golang.org/x/net/ipv6"
)

type MDNSEntry struct {
	Name      string
	Port      int
	Addresses []string
}

type mdnsTarget struct {
	iface net.Interface
	ipv6  bool
	zone  string
}

// DiscoverMDNS queries each multicast-capable interface and address family.
func DiscoverMDNS(ctx context.Context, service string, timeout time.Duration) ([]MDNSEntry, error) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil, fmt.Errorf("list mDNS interfaces: %w", err)
	}
	var targets []mdnsTarget
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagMulticast == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			log.Printf("[mdns] cannot list addresses for %s: %v", iface.Name, err)
			continue
		}
		var v4, v6 bool
		for _, addr := range addrs {
			prefix, err := netip.ParsePrefix(addr.String())
			if err != nil {
				log.Printf("[mdns] invalid interface address %s on %s: %v", addr, iface.Name, err)
				continue
			}
			ip := prefix.Addr().Unmap()
			if ip.IsUnspecified() || ip.IsLoopback() {
				continue
			}
			if ip.Is4() {
				v4 = true
			} else {
				v6 = true
			}
		}
		var zone string
		if v6 {
			index, err := IPv6InterfaceIndex(iface)
			if err != nil {
				log.Printf("[mdns] cannot determine IPv6 interface for %s: %v", iface.Name, err)
			} else {
				zone = strconv.Itoa(index)
				ipv6Iface := iface
				ipv6Iface.Index = index
				targets = append(targets, mdnsTarget{iface: ipv6Iface, ipv6: true, zone: zone})
			}
		}
		if v4 {
			targets = append(targets, mdnsTarget{iface: iface, zone: zone})
		}
	}
	return discoverMDNS(ctx, service, timeout, targets, queryMDNSTarget)
}

func discoverMDNS(ctx context.Context, service string, timeout time.Duration, targets []mdnsTarget, query func(context.Context, string, time.Duration, mdnsTarget) ([]MDNSEntry, error)) ([]MDNSEntry, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(targets) == 0 {
		return nil, errors.New("no multicast-capable network interfaces with IP addresses")
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	type result struct {
		entries []MDNSEntry
		err     error
	}
	results := make(chan result, len(targets))
	for _, target := range targets {
		go func(target mdnsTarget) {
			entries, err := query(ctx, service, timeout, target)
			if err != nil {
				family := "IPv4"
				if target.ipv6 {
					family = "IPv6"
				}
				err = fmt.Errorf("%s (%s): %w", target.iface.Name, family, err)
			}
			results <- result{entries: entries, err: err}
		}(target)
	}
	var entries []MDNSEntry
	var failures []error
	for range targets {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case result := <-results:
			if result.err != nil {
				failures = append(failures, result.err)
				log.Printf("[mdns] %s discovery failed on %v", service, result.err)
			} else {
				entries = append(entries, result.entries...)
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(failures) == len(targets) {
		return nil, fmt.Errorf("mDNS discovery of %s failed: %w", service, errors.Join(failures...))
	}
	return entries, nil
}

type mdnsRecords struct {
	service   string
	instances map[string]string
	hosts     map[string]string
	ports     map[string]int
	addresses map[string]map[string]bool
	queried   map[string]bool
	zone      string
}

func newMDNSRecords(service, zone string) *mdnsRecords {
	return &mdnsRecords{
		service:   strings.ToLower(dns.Fqdn(service + ".local")),
		instances: make(map[string]string), hosts: make(map[string]string),
		ports: make(map[string]int), addresses: make(map[string]map[string]bool),
		queried: make(map[string]bool), zone: zone,
	}
}

func (r *mdnsRecords) add(msg *dns.Msg) {
	if !msg.Response {
		return
	}
	records := append(append(append([]dns.RR(nil), msg.Answer...), msg.Ns...), msg.Extra...)
	for _, record := range records {
		if record.Header().Ttl == 0 {
			continue
		}
		name := strings.ToLower(record.Header().Name)
		switch rr := record.(type) {
		case *dns.PTR:
			if name == r.service {
				r.instances[strings.ToLower(rr.Ptr)] = rr.Ptr
			}
		case *dns.SRV:
			r.hosts[name] = strings.ToLower(rr.Target)
			r.ports[name] = int(rr.Port)
		case *dns.A:
			r.addAddress(name, rr.A)
		case *dns.AAAA:
			r.addAddress(name, rr.AAAA)
		}
	}
}

func (r *mdnsRecords) addAddress(name string, raw net.IP) {
	ip, ok := netip.AddrFromSlice(raw)
	if !ok {
		return
	}
	ip = ip.Unmap()
	if ip.IsUnspecified() || ip.IsLoopback() || ip.IsMulticast() {
		return
	}
	if ip.Is6() && ip.IsLinkLocalUnicast() {
		if r.zone == "" {
			return
		}
		ip = ip.WithZone(r.zone)
	}
	if r.addresses[name] == nil {
		r.addresses[name] = make(map[string]bool)
	}
	r.addresses[name][ip.String()] = true
}

func (r *mdnsRecords) entries() []MDNSEntry {
	var entries []MDNSEntry
	for key, name := range r.instances {
		port := r.ports[key]
		if port == 0 {
			continue
		}
		var addresses []string
		for addr := range r.addresses[r.hosts[key]] {
			addresses = append(addresses, addr)
		}
		if len(addresses) > 0 {
			sort.Strings(addresses)
			entries = append(entries, MDNSEntry{Name: name, Port: port, Addresses: addresses})
		}
	}
	return entries
}

func queryMDNSTarget(ctx context.Context, service string, timeout time.Duration, target mdnsTarget) ([]MDNSEntry, error) {
	network := "udp4"
	group := &net.UDPAddr{IP: net.IPv4(224, 0, 0, 251), Port: 5353}
	if target.ipv6 {
		network = "udp6"
		group = &net.UDPAddr{IP: net.ParseIP("ff02::fb"), Port: 5353, Zone: strconv.Itoa(target.iface.Index)}
	}
	multicast, err := net.ListenMulticastUDP(network, &target.iface, group)
	if err != nil {
		return nil, fmt.Errorf("join multicast: %w", err)
	}
	defer multicast.Close()
	unicast, err := net.ListenUDP(network, nil)
	if err != nil {
		return nil, fmt.Errorf("listen for unicast: %w", err)
	}
	defer unicast.Close()
	if target.ipv6 {
		if err := ipv6.NewPacketConn(unicast).SetMulticastInterface(&target.iface); err != nil {
			return nil, fmt.Errorf("set multicast interface: %w", err)
		}
	} else if err := ipv4.NewPacketConn(unicast).SetMulticastInterface(&target.iface); err != nil {
		return nil, fmt.Errorf("set multicast interface: %w", err)
	}

	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	type packet struct {
		msg *dns.Msg
		err error
	}
	packets := make(chan packet, 32)
	read := func(readPacket func([]byte) (int, int, error), checkInterface bool) {
		buf := make([]byte, 65535)
		for {
			n, ifaceIndex, err := readPacket(buf)
			if err != nil {
				select {
				case packets <- packet{err: err}:
				case <-ctx.Done():
				}
				return
			}
			if checkInterface && ifaceIndex != target.iface.Index {
				continue
			}
			msg := new(dns.Msg)
			if err := msg.Unpack(buf[:n]); err != nil {
				continue
			}
			select {
			case packets <- packet{msg: msg}:
			case <-ctx.Done():
				return
			}
		}
	}
	if runtime.GOOS == "windows" {
		// x/net does not expose packet interface metadata on Windows.
		go read(func(buf []byte) (int, int, error) {
			n, src, err := multicast.ReadFromUDP(buf)
			if src != nil && src.Zone != "" && src.Zone != target.iface.Name && src.Zone != strconv.Itoa(target.iface.Index) {
				return n, 0, err
			}
			return n, target.iface.Index, err
		}, true)
	} else if target.ipv6 {
		conn := ipv6.NewPacketConn(multicast)
		if err := conn.SetControlMessage(ipv6.FlagInterface, true); err != nil {
			return nil, fmt.Errorf("enable interface information: %w", err)
		}
		go read(func(buf []byte) (int, int, error) {
			n, cm, _, err := conn.ReadFrom(buf)
			if cm == nil {
				return n, 0, err
			}
			return n, cm.IfIndex, err
		}, true)
	} else {
		conn := ipv4.NewPacketConn(multicast)
		if err := conn.SetControlMessage(ipv4.FlagInterface, true); err != nil {
			return nil, fmt.Errorf("enable interface information: %w", err)
		}
		go read(func(buf []byte) (int, int, error) {
			n, cm, _, err := conn.ReadFrom(buf)
			if cm == nil {
				return n, 0, err
			}
			return n, cm.IfIndex, err
		}, true)
	}
	go read(func(buf []byte) (int, int, error) {
		n, _, err := unicast.ReadFromUDP(buf)
		return n, 0, err
	}, false)
	send := func(name string, qtype uint16) error {
		msg := new(dns.Msg)
		msg.SetQuestion(name, qtype)
		msg.Id = 0
		msg.RecursionDesired = false
		msg.Question[0].Qclass |= 1 << 15
		buf, err := msg.Pack()
		if err != nil {
			return err
		}
		_, err = unicast.WriteToUDP(buf, group)
		return err
	}
	records := newMDNSRecords(service, target.zone)
	if err := send(records.service, dns.TypePTR); err != nil {
		return nil, fmt.Errorf("send query: %w", err)
	}
	for {
		select {
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return records.entries(), nil
			}
			return nil, ctx.Err()
		case p := <-packets:
			if p.err != nil {
				return nil, fmt.Errorf("receive response: %w", p.err)
			}
			records.add(p.msg)
			for key := range records.instances {
				if records.ports[key] == 0 && !records.queried["srv:"+key] {
					records.queried["srv:"+key] = true
					if err := send(key, dns.TypeSRV); err != nil {
						return nil, fmt.Errorf("query service: %w", err)
					}
				}
				host := records.hosts[key]
				if host != "" && !records.queried["host:"+host] {
					records.queried["host:"+host] = true
					for _, qtype := range []uint16{dns.TypeA, dns.TypeAAAA} {
						if err := send(host, qtype); err != nil {
							return nil, fmt.Errorf("query host: %w", err)
						}
					}
				}
			}
		}
	}
}
