package scrcpy

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"sort"
	"strconv"
	"sync"
	"testing"
	"time"

	"scrmux/utils"
)

func noADBDevices(context.Context) ([]adbDevice, error) {
	return nil, nil
}

func TestFindAndroidDevices(t *testing.T) {
	var mu sync.Mutex
	var services []string
	query := func(ctx context.Context, service string, timeout time.Duration) ([]utils.MDNSEntry, error) {
		if timeout != 20*time.Millisecond {
			t.Errorf("unexpected query timeout: %v", timeout)
		}
		mu.Lock()
		services = append(services, service)
		mu.Unlock()
		port := 44123
		if service == "_adb-tls-pairing._tcp" {
			port = 37123
		}
		entry := utils.MDNSEntry{Name: "phone." + service + ".local.", Port: port, Addresses: []string{"192.0.2.2", "fe80::1%4"}}
		return []utils.MDNSEntry{entry, entry, {Name: "other._unrelated._tcp.local.", Port: 1234, Addresses: []string{"192.0.2.3"}}}, nil
	}
	devices, err := findAndroidDevices(context.Background(), query, noADBDevices, 20*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	want := []DiscoveredService{
		{DeviceID: "phone", IP: "192.0.2.2", IPv6: "fe80::1%4", Addresses: []string{"192.0.2.2", "fe80::1%4"}, Port: 44123, Service: "connect"},
		{DeviceID: "phone", IP: "192.0.2.2", IPv6: "fe80::1%4", Addresses: []string{"192.0.2.2", "fe80::1%4"}, Port: 37123, Service: "pairing"},
	}
	if !reflect.DeepEqual(devices, want) {
		t.Fatalf("devices = %+v, want %+v", devices, want)
	}
	sort.Strings(services)
	expected := []string{"_adb-tls-connect._tcp", "_adb-tls-pairing._tcp", "_adb._tcp"}
	if !reflect.DeepEqual(services, expected) {
		t.Fatalf("services = %v, want %v", services, expected)
	}
}

func TestDiscoveryMergesOnlyRelatedAddresses(t *testing.T) {
	query := func(_ context.Context, service string, _ time.Duration) ([]utils.MDNSEntry, error) {
		if service != "_adb-tls-connect._tcp" {
			return nil, nil
		}
		name := "phone." + service + ".local."
		return []utils.MDNSEntry{
			{Name: name, Port: 5555, Addresses: []string{"192.0.2.1"}},
			{Name: name, Port: 5555, Addresses: []string{"192.0.2.1", "fe80::1%4", "2001:db8::1"}},
			{Name: name, Port: 5555, Addresses: []string{"2001:db8::2"}},
			{Name: name, Port: 5556, Addresses: []string{"192.0.2.1", "fe80::2%4"}},
		}, nil
	}
	list := func(context.Context) ([]adbDevice, error) {
		return []adbDevice{{serial: "[fe80::1%4]:5555", state: "device"}}, nil
	}
	devices, err := findAndroidDevices(context.Background(), query, list, time.Millisecond)
	if err != nil || len(devices) != 3 {
		t.Fatalf("devices = %+v, error %v", devices, err)
	}
	var grouped *DiscoveredService
	for i := range devices {
		if devices[i].Port == 5555 && devices[i].IP == "192.0.2.1" {
			grouped = &devices[i]
		}
	}
	if grouped == nil || !grouped.Connected || !reflect.DeepEqual(grouped.Addresses, []string{"192.0.2.1", "2001:db8::1", "fe80::1%4"}) {
		t.Fatalf("grouped service = %+v", grouped)
	}
}

func TestDiscoveryKeepsConflictingAddressSetsSeparate(t *testing.T) {
	query := func(_ context.Context, service string, _ time.Duration) ([]utils.MDNSEntry, error) {
		if service != "_adb-tls-pairing._tcp" {
			return nil, nil
		}
		name := "phone." + service + ".local."
		return []utils.MDNSEntry{
			{Name: name, Port: 5555, Addresses: []string{"192.0.2.1", "fe80::1%4"}},
			{Name: name, Port: 5555, Addresses: []string{"192.0.2.1", "fe80::2%4"}},
		}, nil
	}
	devices, err := findAndroidDevices(context.Background(), query, noADBDevices, time.Millisecond)
	if err != nil || len(devices) != 2 || len(devices[0].Addresses) != 2 || len(devices[1].Addresses) != 2 {
		t.Fatalf("conflicting discovery = %+v, error %v", devices, err)
	}
}

func TestAddressRetriesRespectDeadline(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	var attempts int
	err := tryAndroidAddresses(ctx, []string{"one", "two", "three", "four"}, func(ctx context.Context, address string) error {
		attempts++
		if address == "one" {
			deadline, ok := ctx.Deadline()
			if !ok || time.Until(deadline) > 1100*time.Millisecond {
				t.Fatalf("first attempt did not reserve time for fallbacks")
			}
		}
		return errors.New("connection refused")
	}, isADBTransportFailure)
	if err == nil || attempts != 4 {
		t.Fatalf("attempts = %d, error = %v", attempts, err)
	}
}

func TestGetDevicesUsesCurrentADBList(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake adb uses a POSIX shell")
	}
	dir := t.TempDir()
	script := `#!/bin/sh
printf '* daemon started successfully\nList of devices attached\nserial-1 device usb:1-1\n192.0.2.1:5555 device\nemulator-5554 offline\nserial-2 unauthorized\n'
`
	if err := os.WriteFile(filepath.Join(dir, "adb"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	devices, err := GetDevices()
	if err != nil {
		t.Fatal(err)
	}
	want := []AndroidDevice{
		{DeviceID: "serial-1", DeviceADBState: "device"},
		{DeviceID: "192.0.2.1:5555", DeviceADBState: "device"},
		{DeviceID: "emulator-5554", DeviceADBState: "offline"},
		{DeviceID: "serial-2", DeviceADBState: "unauthorized"},
	}
	if !reflect.DeepEqual(devices, want) {
		t.Fatalf("devices = %+v, want %+v", devices, want)
	}
}

func TestDiscoveredService(t *testing.T) {
	const service = "_adb-tls-pairing._tcp"
	entry := utils.MDNSEntry{
		Name: "My.Phone._Adb-Tls-Pairing._tcp.Local.", Port: 37123,
		Addresses: []string{"192.0.2.2", "2001:db8::1"},
	}
	got := discoveredServices(entry, service, "pairing")
	want := []DiscoveredService{
		{DeviceID: "My.Phone", IP: "192.0.2.2", IPv6: "2001:db8::1", Addresses: []string{"192.0.2.2", "2001:db8::1"}, Port: 37123, Service: "pairing"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected pairing services: %+v", got)
	}
	entry.Port = 0
	if len(discoveredServices(entry, service, "pairing")) != 0 {
		t.Fatal("a service without a port must not be returned")
	}
}

func TestDiscoveryCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{}, 3)
	release := make(chan struct{})
	defer close(release)
	query := func(ctx context.Context, _ string, _ time.Duration) ([]utils.MDNSEntry, error) {
		started <- struct{}{}
		<-ctx.Done()
		<-release
		return nil, ctx.Err()
	}
	done := make(chan error, 1)
	go func() {
		_, err := findAndroidDevices(ctx, query, noADBDevices, 2*time.Second)
		done <- err
	}()
	for range 3 {
		<-started
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected cancellation, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("discovery did not return promptly on cancellation")
	}
}

func TestDiscoveryQueryError(t *testing.T) {
	queryErr := errors.New("multicast unavailable")
	query := func(_ context.Context, _ string, _ time.Duration) ([]utils.MDNSEntry, error) { return nil, queryErr }
	if _, err := findAndroidDevices(context.Background(), query, noADBDevices, time.Second); !errors.Is(err, queryErr) {
		t.Fatalf("expected query error, got %v", err)
	}
}

func TestDiscoveryConnectedState(t *testing.T) {
	query := func(_ context.Context, service string, _ time.Duration) ([]utils.MDNSEntry, error) {
		if service == "_adb-tls-pairing._tcp" {
			return []utils.MDNSEntry{{Name: "alpha." + service + ".local.", Port: 5555, Addresses: []string{"192.0.2.1"}}}, nil
		}
		if service == "_adb._tcp" {
			return []utils.MDNSEntry{{Name: "delta." + service + ".local.", Port: 5555, Addresses: []string{"192.0.2.6"}}}, nil
		}
		if service != "_adb-tls-connect._tcp" {
			return nil, nil
		}
		return []utils.MDNSEntry{
			{Name: "alpha." + service + ".local.", Port: 5555, Addresses: []string{"192.0.2.1"}},
			{Name: "beta." + service + ".local.", Port: 5556, Addresses: []string{"192.0.2.1"}},
			{Name: "gamma." + service + ".local.", Port: 5555, Addresses: []string{"2001:db8::1"}},
			{Name: "delta." + service + ".local.", Port: 3210, Addresses: []string{"192.0.2.4", "fe80::1%4"}},
			{Name: "offline." + service + ".local.", Port: 5555, Addresses: []string{"192.0.2.3"}},
			{Name: "unauthorized." + service + ".local.", Port: 5555, Addresses: []string{"192.0.2.5"}},
		}, nil
	}
	list := func(context.Context) ([]adbDevice, error) {
		return parseADBDevices(`List of devices attached
192.0.2.1:5555 device
[2001:0db8:0:0:0:0:0:1]:5555 device
delta._adb-tls-connect._tcp.local. device
192.0.2.3:5555 offline
192.0.2.5:5555 unauthorized
`), nil
	}
	devices, err := findAndroidDevices(context.Background(), query, list, time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	want := []DiscoveredService{
		{DeviceID: "beta", IP: "192.0.2.1", Addresses: []string{"192.0.2.1"}, Port: 5556, Service: "connect"},
		{DeviceID: "delta", IP: "192.0.2.6", Addresses: []string{"192.0.2.6"}, Port: 5555, Service: "connect"},
		{DeviceID: "offline", IP: "192.0.2.3", Addresses: []string{"192.0.2.3"}, Port: 5555, Service: "connect"},
		{DeviceID: "unauthorized", IP: "192.0.2.5", Addresses: []string{"192.0.2.5"}, Port: 5555, Service: "connect"},
		{DeviceID: "alpha", IP: "192.0.2.1", Addresses: []string{"192.0.2.1"}, Port: 5555, Service: "connect", Connected: true},
		{DeviceID: "delta", IP: "192.0.2.4", IPv6: "fe80::1%4", Addresses: []string{"192.0.2.4", "fe80::1%4"}, Port: 3210, Service: "connect", Connected: true},
		{DeviceID: "gamma", IP: "2001:db8::1", IPv6: "2001:db8::1", Addresses: []string{"2001:db8::1"}, Port: 5555, Service: "connect", Connected: true},
		{DeviceID: "alpha", IP: "192.0.2.1", Addresses: []string{"192.0.2.1"}, Port: 5555, Service: "pairing"},
	}
	if !reflect.DeepEqual(devices, want) {
		t.Fatalf("devices = %+v, want %+v", devices, want)
	}
}

func TestDiscoveryADBError(t *testing.T) {
	query := func(context.Context, string, time.Duration) ([]utils.MDNSEntry, error) { return nil, nil }
	failure := errors.New("adb unavailable")
	list := func(context.Context) ([]adbDevice, error) { return nil, failure }
	if _, err := findAndroidDevices(context.Background(), query, list, time.Second); !errors.Is(err, failure) {
		t.Fatalf("expected ADB error, got %v", err)
	}
}

func TestDiscoveryCancellationDuringADBList(t *testing.T) {
	query := func(context.Context, string, time.Duration) ([]utils.MDNSEntry, error) { return nil, nil }
	started := make(chan struct{})
	list := func(ctx context.Context) ([]adbDevice, error) {
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		_, err := findAndroidDevices(ctx, query, list, time.Second)
		done <- err
	}()
	<-started
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected cancellation, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("discovery did not return after ADB cancellation")
	}
}

func TestNormalizeDiscoveryIPv6Zone(t *testing.T) {
	interfaces, err := net.Interfaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, iface := range interfaces {
		index, err := utils.IPv6InterfaceIndex(iface)
		if err != nil || iface.Name == "" {
			continue
		}
		base := netip.MustParseAddr("fe80::1234")
		byName := normalizeDiscoveryIP(base.WithZone(iface.Name))
		byIndex := normalizeDiscoveryIP(base.WithZone(strconv.Itoa(index)))
		if byName != byIndex {
			t.Fatalf("name and index zones differ: %s vs %s", byName, byIndex)
		}
		if byName == normalizeDiscoveryIP(base.WithZone(strconv.Itoa(index+1))) {
			t.Fatal("different interfaces must not match")
		}
		return
	}
	t.Skip("no interface with an IPv6 index")
}
