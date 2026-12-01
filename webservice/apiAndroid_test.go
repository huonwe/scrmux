package webservice

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestAndroidPairAndConnect(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake adb uses a POSIX shell")
	}
	dir := t.TempDir()
	adb := `#!/bin/sh
case "$1" in
  pair)
    if { [ "$2" = "[2001:db8::1]:37123" ] || [ "$2" = "[fe80::1%4]:37123" ]; } && [ "$3" = "000123" ]; then
      echo "Successfully paired to $2"
    else
      echo "Failed to pair"
    fi ;;
  connect)
    if [ "$2" = "192.0.2.1:5555" ]; then
      printf '* daemon started successfully\nconnected to %s\n' "$2"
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
		{"missing pair port", "/api/android/pair", `{"device_ip":"192.0.2.1","code":"123456"}`, 400, ""},
		{"invalid address", "/api/android/connect", `{"device_ip":"bad address","device_port":5555}`, 400, ""},
		{"invalid port", "/api/android/connect", `{"device_ip":"192.0.2.1","device_port":65536}`, 400, ""},
		{"malformed JSON", "/api/android/connect", `{`, 400, ""},
		{"connect failure with zero exit code", "/api/android/connect", `{"device_ip":"192.0.2.2","device_port":5555}`, 502, ""},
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
}
