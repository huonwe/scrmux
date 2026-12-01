package gamestream

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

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
}
