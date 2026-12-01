package android

import (
	"context"
	"errors"
	"reflect"
	"sort"
	"sync"
	"testing"
	"time"

	"scrmux/utils"
)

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
	devices, err := findAndroidDevices(context.Background(), query, 20*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	want := []DiscoveredService{
		{DeviceID: "phone", IP: "192.0.2.2", Port: 44123, Service: "connect"},
		{DeviceID: "phone", IP: "fe80::1%4", Port: 44123, Service: "connect"},
		{DeviceID: "phone", IP: "192.0.2.2", Port: 37123, Service: "pairing"},
		{DeviceID: "phone", IP: "fe80::1%4", Port: 37123, Service: "pairing"},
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

func TestDiscoveredService(t *testing.T) {
	const service = "_adb-tls-pairing._tcp"
	entry := utils.MDNSEntry{
		Name: "My.Phone._Adb-Tls-Pairing._tcp.Local.", Port: 37123,
		Addresses: []string{"192.0.2.2", "2001:db8::1"},
	}
	got := discoveredServices(entry, service, "pairing")
	want := []DiscoveredService{
		{DeviceID: "My.Phone", IP: "192.0.2.2", Port: 37123, Service: "pairing"},
		{DeviceID: "My.Phone", IP: "2001:db8::1", Port: 37123, Service: "pairing"},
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
		_, err := findAndroidDevices(ctx, query, 2*time.Second)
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
	if _, err := findAndroidDevices(context.Background(), query, time.Second); !errors.Is(err, queryErr) {
		t.Fatalf("expected query error, got %v", err)
	}
}

func TestSplitHostPortIPv6(t *testing.T) {
	host, port, ok := splitHostPort("[fe80::1%4]:5555")
	if !ok || host != "fe80::1%4" || port != 5555 {
		t.Fatalf("got %q, %d, %v", host, port, ok)
	}
}
