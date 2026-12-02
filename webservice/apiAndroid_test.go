package webservice

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"scrmux/consts"
	db "scrmux/database"

	"github.com/gin-gonic/gin"
	"github.com/skip2/go-qrcode"
)

func TestAndroidPairAndConnect(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake adb uses a POSIX shell")
	}
	dir := t.TempDir()
	adb := `#!/bin/sh
case "$1" in
  pair)
    if { [ "$2" = "[2001:db8::1]:37123" ] || [ "$2" = "[fe80::1%4]:37123" ]; } && { [ "$3" = "000123" ] || [ "$3" = "0123456789abcdef0123456789abcdef" ]; }; then
      echo "Successfully paired to $2"
    else
      echo "Failed to pair"
    fi ;;
  connect)
    if [ "$2" = "192.0.2.1:5555" ]; then
      printf '* daemon started successfully\nconnected to %s\n' "$2"
    elif [ "$2" = "192.0.2.3:5555" ]; then
      echo "unexpected output"
    else
      echo "failed to connect to $2"
    fi ;;
  devices) echo "List of devices attached" ;;
esac
`
	if err := os.WriteFile(filepath.Join(dir, "adb"), []byte(adb), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("scrmux_datadir", dir)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	wm := &WebMaster{}
	router.POST("/api/android/pair", wm.handleAndroidPair)
	router.POST("/api/android/qr/pair", wm.handleAndroidQRPair)
	router.POST("/api/android/connect", wm.handleAndroidConnect)

	tests := []struct {
		name, path, body string
		status           int
		result           string
	}{
		{"pair IPv6 and leading zeros", "/api/android/pair", `{"device_ip":"2001:db8::1","device_port":37123,"code":"000123"}`, 200, "paired"},
		{"pair scoped IPv6", "/api/android/pair", `{"device_ip":"fe80::1%4","device_port":37123,"code":"000123"}`, 200, "paired"},
		{"reject unscoped link-local IPv6", "/api/android/pair", `{"device_ip":"fe80::1","device_port":37123,"code":"000123"}`, 400, ""},
		{"pair failure", "/api/android/pair", `{"device_ip":"2001:db8::1","device_port":37123,"code":"111111"}`, 502, ""},
		{"invalid code", "/api/android/pair", `{"device_ip":"192.0.2.1","device_port":1234,"code":"12345"}`, 400, ""},
		{"QR password is not a six digit code", "/api/android/pair", `{"device_ip":"2001:db8::1","device_port":37123,"code":"0123456789abcdef0123456789abcdef"}`, 400, ""},
		{"QR pairing", "/api/android/qr/pair", `{"device_ip":"2001:db8::1","device_port":37123,"password":"0123456789abcdef0123456789abcdef"}`, 200, "paired"},
		{"reject invalid QR password", "/api/android/qr/pair", `{"device_ip":"2001:db8::1","device_port":37123,"password":"123456"}`, 400, ""},
		{"missing pair port", "/api/android/pair", `{"device_ip":"192.0.2.1","code":"123456"}`, 400, ""},
		{"invalid address", "/api/android/connect", `{"device_ip":"bad address","device_port":5555}`, 400, ""},
		{"invalid port", "/api/android/connect", `{"device_ip":"192.0.2.1","device_port":65536}`, 400, ""},
		{"malformed JSON", "/api/android/connect", `{`, 400, ""},
		{"connect failure with zero exit code", "/api/android/connect", `{"device_ip":"192.0.2.2","device_port":5555}`, 502, ""},
		{"connect unexpected response", "/api/android/connect", `{"device_ip":"192.0.2.3","device_port":5555}`, 502, ""},
		{"connect default port", "/api/android/connect", `{"device_ip":"192.0.2.1"}`, 200, "connected"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodPost, tt.path, strings.NewReader(tt.body))
			request.Header.Set("Content-Type", "application/json")
			router.ServeHTTP(recorder, request)
			if recorder.Code != tt.status {
				t.Fatalf("status = %d, body = %s; want %d", recorder.Code, recorder.Body.String(), tt.status)
			}

			var body map[string]any
			if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if tt.result != "" && body["status"] != tt.result {
				t.Fatalf("status = %v; want %s", body["status"], tt.result)
			}
			if tt.result == "" && body["error"] == nil {
				t.Fatalf("missing error in %v", body)
			}
		})
	}
	if _, err := os.Stat(filepath.Join(dir, "devices.json")); !os.IsNotExist(err) {
		t.Fatalf("Android connect must not create an ADB manager registry, stat error: %v", err)
	}
}

func TestAndroidDualStackFallback(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake adb uses a POSIX shell")
	}
	dir := t.TempDir()
	script := `#!/bin/sh
printf '%s %s\n' "$1" "$2" >> "$ADB_TEST_LOG"
case "$1:$2:$3" in
  pair:192.0.2.1:37123:111111) echo "incorrect pairing code"; exit 1 ;;
  pair:192.0.2.1:37123:*) echo "connection refused"; exit 1 ;;
  pair:\[2001:db8::1\]:37123:*) echo "Successfully paired to $2" ;;
  connect:192.0.2.1:5555:*) echo "failed to connect to $2" ;;
  connect:192.0.2.4:5555:*) echo "connected to $2" ;;
  connect:\[2001:db8::1\]:5555:*) echo "connected to $2" ;;
  *) echo "unexpected request"; exit 1 ;;
esac
`
	if err := os.WriteFile(filepath.Join(dir, "adb"), []byte(script), 0755); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(dir, "adb.log")
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("ADB_TEST_LOG", logPath)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	wm := &WebMaster{}
	router.POST("/pair", wm.handleAndroidPair)
	router.POST("/qr", wm.handleAndroidQRPair)
	router.POST("/connect", wm.handleAndroidConnect)

	for _, tt := range []struct {
		name, path, body string
		status           int
		want             string
	}{
		{"pair fallback", "/pair", `{"device_ip":"2001:db8::1","device_addresses":["2001:db8::1","192.0.2.1"],"device_port":37123,"code":"000123"}`, 200, "pair 192.0.2.1:37123\npair [2001:db8::1]:37123\n"},
		{"qr fallback", "/qr", `{"device_ip":"192.0.2.1","device_addresses":["192.0.2.1","2001:db8::1"],"device_port":37123,"password":"0123456789abcdef0123456789abcdef"}`, 200, "pair 192.0.2.1:37123\npair [2001:db8::1]:37123\n"},
		{"connect fallback", "/connect", `{"device_ip":"2001:db8::1","device_addresses":["2001:db8::1","192.0.2.1"],"device_port":5555}`, 200, "connect 192.0.2.1:5555\nconnect [2001:db8::1]:5555\n"},
		{"ipv4 success stops", "/connect", `{"device_ip":"2001:db8::1","device_addresses":["2001:db8::1","192.0.2.4"],"device_port":5555}`, 200, "connect 192.0.2.4:5555\n"},
		{"both connections fail", "/connect", `{"device_ip":"192.0.2.1","device_addresses":["192.0.2.1","2001:db8::2"],"device_port":5555}`, 502, "connect 192.0.2.1:5555\nconnect [2001:db8::2]:5555\n"},
		{"wrong code is not retried", "/pair", `{"device_ip":"192.0.2.1","device_addresses":["192.0.2.1","2001:db8::1"],"device_port":37123,"code":"111111"}`, 502, "pair 192.0.2.1:37123\n"},
		{"reject invalid alternate", "/connect", `{"device_ip":"192.0.2.1","device_addresses":["fe80::1"],"device_port":5555}`, 400, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if err := os.WriteFile(logPath, nil, 0600); err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest(http.MethodPost, tt.path, strings.NewReader(tt.body))
			request.Header.Set("Content-Type", "application/json")
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, request)
			if recorder.Code != tt.status {
				t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
			}
			got, err := os.ReadFile(logPath)
			if err != nil || string(got) != tt.want {
				t.Fatalf("attempts = %q, want %q; error %v", got, tt.want, err)
			}
		})
	}
}

func TestRegisterAndroidDevicesBySerial(t *testing.T) {
	database, err := db.InitDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	previous := consts.DB
	consts.DB = database
	defer func() { consts.DB = previous }()

	wm := &WebMaster{}
	for _, id := range []string{"serial-1", "serial-2"} {
		if err := wm.registerDevice(db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_ANDROID, DeviceID: id}); err != nil {
			t.Fatal(err)
		}
	}
	if err := wm.registerDevice(db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_LINUX, DeviceID: "serial-1", DeviceIP: "127.0.0.1"}); err != nil {
		t.Fatal(err)
	}
	devices, err := db.QueryAllDevices(database)
	if err != nil {
		t.Fatal(err)
	}
	if len(devices) != 3 {
		t.Fatalf("got %d devices; want 3 distinct identities", len(devices))
	}
	if err := db.UpdateDeviceDisplayNameByUUID(database, devices[0].DeviceUUID, "renamed"); err != nil {
		t.Fatal(err)
	}
	if err := wm.registerDevice(db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_ANDROID, DeviceID: devices[0].DeviceID}); err != nil {
		t.Fatal(err)
	}
	updated, err := db.QueryDeviceTypeByUUID(database, devices[0].DeviceUUID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.DeviceDisplayName != "renamed" {
		t.Fatalf("updated device = %+v", updated)
	}
	devices, err = db.QueryAllDevices(database)
	if err != nil || len(devices) != 3 {
		t.Fatalf("after refresh got %d devices, error %v", len(devices), err)
	}
	if err := db.DeleteDeviceByUUID(database, devices[1].DeviceUUID); err != nil {
		t.Fatal(err)
	}
	if err := wm.registerDevice(db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_ANDROID, DeviceID: devices[0].DeviceID}); err != nil {
		t.Fatal(err)
	}
	devices, err = db.QueryAllDevices(database)
	if err != nil || len(devices) != 2 {
		t.Fatalf("removed device returned after refresh: %+v, error %v", devices, err)
	}
}

func TestAndroidQR(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/api/android/qr", (&WebMaster{}).handleAndroidQR)
	var previous string
	for range 2 {
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/android/qr", nil))
		if recorder.Code != http.StatusOK || recorder.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("status = %d, headers = %v", recorder.Code, recorder.Header())
		}

		var result struct {
			Service  string `json:"service"`
			Password string `json:"password"`
			Image    string `json:"image"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(result.Service, "studio-") || len(result.Service) != 23 || len(result.Password) != 32 || result.Service == previous {
			t.Fatalf("invalid or reused challenge: %q", result.Service)
		}
		previous = result.Service
		const prefix = "data:image/png;base64,"
		if !strings.HasPrefix(result.Image, prefix) {
			t.Fatal("invalid image format")
		}
		image, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(result.Image, prefix))
		if err != nil {
			t.Fatal(err)
		}
		expected, err := qrcode.Encode("WIFI:T:ADB;S:"+result.Service+";P:"+result.Password+";;", qrcode.Medium, 256)
		if err != nil || !bytes.Equal(image, expected) {
			t.Fatal("QR image does not encode the returned credentials")
		}
	}
}

func TestAndroidQRPairCancelsADB(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake adb uses a POSIX shell")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "adb"), []byte("#!/bin/sh\nexec sleep 10\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	router := gin.New()
	router.POST("/api/android/qr/pair", (&WebMaster{}).handleAndroidQRPair)
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	request := httptest.NewRequest(http.MethodPost, "/api/android/qr/pair", strings.NewReader(`{"device_ip":"192.0.2.1","device_port":1234,"password":"0123456789abcdef0123456789abcdef"}`)).WithContext(ctx)
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	start := time.Now()
	router.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusBadGateway || time.Since(start) > 3*time.Second {
		t.Fatalf("cancelled request returned status %d after %s", recorder.Code, time.Since(start))
	}
}
