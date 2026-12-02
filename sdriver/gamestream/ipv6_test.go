package gamestream

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"scrmux/consts"
	"scrmux/utils"
)

func TestIPv6HostURLAndSDP(t *testing.T) {
	for _, ip := range []string{"192.0.2.1", "2001:db8::1", "fe80::1%4"} {
		raw := hostURL("http", ip, 47989, "/pair", "a=1")
		u, err := url.Parse(raw)
		if err != nil || u.Hostname() != ip || u.Port() != "47989" {
			t.Fatalf("invalid URL %q: %v", raw, err)
		}
		if strings.Contains(ip, "%") && !strings.Contains(raw, "%25") {
			t.Fatalf("zone not escaped: %s", raw)
		}
		sdp := buildAnnounceSDP(&httpSession{}, &streamConfig{ip: ip}, &rtspResult{})
		address := strings.Split(ip, "%")[0]
		typ := "IPv4"
		if strings.Contains(ip, ":") {
			typ = "IPv6"
		}
		if !strings.Contains(sdp, "IN "+typ+" "+address+"\r\n") {
			t.Fatalf("incorrect SDP: %s", sdp)
		}
	}
}

func TestServerInfoHTTPIPv6(t *testing.T) {
	listener, err := net.Listen("tcp6", "[::1]:0")
	if err != nil {
		t.Skipf("IPv6 loopback unavailable: %v", err)
	}
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/serverinfo" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		_, _ = w.Write([]byte("<root><hostname>IPv6 host</hostname></root>"))
	}))
	server.Listener.Close()
	server.Listener = listener
	server.Start()
	defer server.Close()
	info, err := fetchServerInfoHTTP(server.Client(), "::1", listener.Addr().(*net.TCPAddr).Port)
	if err != nil || info.Hostname != "IPv6 host" {
		t.Fatalf("server info = %+v, error = %v", info, err)
	}
	if err := CheckHostOnline(context.Background(), "::1", listener.Addr().(*net.TCPAddr).Port); err != nil {
		t.Fatalf("IPv6 host status check failed: %v", err)
	}
}

func TestCheckHostOnline(t *testing.T) {
	status := http.StatusOK
	body := `<root status_code="200"><hostname>host</hostname></root>`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/serverinfo" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()
	address := server.Listener.Addr().(*net.TCPAddr)
	check := func() error { return CheckHostOnline(context.Background(), address.IP.String(), address.Port) }
	if err := check(); err != nil {
		t.Fatal(err)
	}
	status = http.StatusServiceUnavailable
	if err := check(); err == nil {
		t.Fatal("HTTP error must not be reported as online")
	}
	status = http.StatusOK
	body = `<root status_code="500"/>`
	if err := check(); err == nil {
		t.Fatal("GameStream error must not be reported as online")
	}
	body = `<html>not a GameStream server</html>`
	if err := check(); err == nil {
		t.Fatal("invalid response must not be reported as online")
	}
	server.Close()
	if err := check(); err == nil {
		t.Fatal("unreachable host must not be reported as online")
	}
}

func TestScopedCertificatePath(t *testing.T) {
	p := serverCertPath("fe80::1%Ethernet/2")
	if strings.ContainsAny(filepath.Base(p), `:\/%`) {
		t.Fatalf("invalid filename: %s", p)
	}
	if serverCertPath("fe80::1%2") == serverCertPath("fe80::1%3") {
		t.Fatal("different interfaces must not share certificates")
	}
	if !strings.HasSuffix(serverCertPath("192.0.2.1"), "server_cert_192.0.2.1.pem") {
		t.Fatal("IPv4 certificate path changed")
	}
}

func TestDiscoverDevicesDualStack(t *testing.T) {
	query := func(_ context.Context, service string, _ time.Duration) ([]utils.MDNSEntry, error) {
		return []utils.MDNSEntry{
			{Name: "PC." + service + ".local.", Port: 47989, Addresses: []string{"192.0.2.1", "fe80::1%2"}},
			{Name: "PC." + service + ".local.", Port: 47989, Addresses: []string{"192.0.2.1"}},
		}, nil
	}
	devices, err := discoverDevices(context.Background(), query, func(ip string) bool { return ip == "192.0.2.1" })
	if err != nil || len(devices) != 2 || !devices[0].Paired || devices[1].Paired || devices[1].IP != "fe80::1%2" {
		t.Fatalf("devices = %+v, err = %v", devices, err)
	}
	paired := pairedDevices(devices)
	if len(paired) != 1 || paired[0].IP != "192.0.2.1" || paired[0].IPv6 != "fe80::1%2" || paired[0].PreferredIP != "192.0.2.1" {
		t.Fatalf("paired dual-stack host = %+v", paired)
	}
	grouped := GroupDiscoveredDevices(devices)
	if len(grouped) != 1 || grouped[0].IP != "192.0.2.1" || len(grouped[0].Addresses) != 2 {
		t.Fatalf("grouped discovery = %+v", grouped)
	}
	devices, err = discoverDevices(context.Background(), query, func(ip string) bool { return ip == "fe80::1%2" })
	if err != nil {
		t.Fatal(err)
	}
	paired = pairedDevices(devices)
	if len(paired) != 1 || paired[0].IP != "192.0.2.1" || paired[0].IPv6 != "fe80::1%2" || paired[0].PreferredIP != "fe80::1%2" {
		t.Fatalf("IPv6-paired dual-stack host = %+v", paired)
	}
	grouped = GroupDiscoveredDevices(devices)
	if len(grouped) != 1 || grouped[0].IP != "fe80::1%2" || !grouped[0].Paired {
		t.Fatalf("grouped IPv6-paired discovery = %+v", grouped)
	}
}

func TestDiscoverDoesNotMergeSameNamedHosts(t *testing.T) {
	query := func(_ context.Context, service string, _ time.Duration) ([]utils.MDNSEntry, error) {
		return []utils.MDNSEntry{
			{Name: "PC." + service + ".local.", Port: 47989, Addresses: []string{"192.0.2.1"}},
			{Name: "PC." + service + ".local.", Port: 47989, Addresses: []string{"2001:db8::1"}},
		}, nil
	}
	found, err := discoverDevices(context.Background(), query, func(string) bool { return true })
	if err != nil || len(pairedDevices(found)) != 2 {
		t.Fatalf("separate hosts = %+v, error %v", found, err)
	}
}

func TestDiscoverDoesNotMergeAmbiguousAddresses(t *testing.T) {
	query := func(_ context.Context, service string, _ time.Duration) ([]utils.MDNSEntry, error) {
		return []utils.MDNSEntry{
			{Name: "one." + service + ".local.", Port: 47989, Addresses: []string{"192.0.2.1", "2001:db8::1"}},
			{Name: "two." + service + ".local.", Port: 47989, Addresses: []string{"192.0.2.2", "2001:db8::1"}},
		}, nil
	}
	found, err := discoverDevices(context.Background(), query, func(string) bool { return true })
	if err != nil || len(pairedDevices(found)) != 3 || len(GroupDiscoveredDevices(found)) != 3 {
		t.Fatalf("ambiguous addresses = %+v, error %v", found, err)
	}
}
func TestPreferredAddressUsesAddressSpecificCredentials(t *testing.T) {
	previous := consts.DATA_DIR
	consts.DATA_DIR = t.TempDir()
	defer func() { consts.DATA_DIR = previous }()
	if err := os.MkdirAll(filepath.Join(consts.DATA_DIR, "gamestream_auth"), 0700); err != nil {
		t.Fatal(err)
	}
	v4, v6 := "192.0.2.1", "fe80::1%4"
	if err := os.WriteFile(serverCertPath(v6), []byte("certificate"), 0600); err != nil {
		t.Fatal(err)
	}
	if got := PreferredAddress(v4, v4, v6); got != v6 {
		t.Fatalf("unpaired preferred address selected: %q", got)
	}
	if err := os.WriteFile(serverCertPath(v4), []byte("certificate"), 0600); err != nil {
		t.Fatal(err)
	}
	if got := PreferredAddress(v6, v4, v6); got != v6 {
		t.Fatalf("previously paired address not retained: %q", got)
	}
}
