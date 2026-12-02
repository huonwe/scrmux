package webservice

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"scrmux/consts"
	db "scrmux/database"

	"github.com/gin-gonic/gin"
)

func TestGameStreamStatusForSavedHosts(t *testing.T) {
	online := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`<root status_code="200"><hostname>host</hostname></root>`))
	}))
	defer online.Close()
	offline := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	onlineAddr := online.Listener.Addr().(*net.TCPAddr)
	offlineAddr := offline.Listener.Addr().(*net.TCPAddr)
	offline.Close()
	invalid := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer invalid.Close()
	invalidAddr := invalid.Listener.Addr().(*net.TCPAddr)
	devices := []deviceView{
		{DeviceInfo: db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_GAMESTREAM, DeviceUUID: "manual", DeviceDisplayName: "Manual host", DeviceIP: onlineAddr.IP.String(), DevicePort: onlineAddr.Port}, DeviceAvailability: "offline"},
		{DeviceInfo: db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_GAMESTREAM, DeviceUUID: "offline", DeviceIP: offlineAddr.IP.String(), DevicePort: offlineAddr.Port}, DeviceAvailability: "online"},
		{DeviceInfo: db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_ANDROID}, DeviceAvailability: "online"},
		{DeviceInfo: db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_GAMESTREAM, DeviceIP: invalidAddr.IP.String(), DevicePort: invalidAddr.Port}},
	}
	if err := updateGameStreamStatuses(context.Background(), devices); err != nil {
		t.Fatal(err)
	}
	if devices[0].DeviceAvailability != "online" || devices[0].DeviceUUID != "manual" || devices[0].DeviceDisplayName != "Manual host" {
		t.Fatalf("online host = %+v", devices[0])
	}
	if devices[1].DeviceAvailability != "offline" || devices[2].DeviceAvailability != "online" {
		t.Fatalf("statuses = %+v", devices)
	}
	if devices[3].DeviceAvailability != "unknown" {
		t.Fatalf("failed protocol response must be unknown: %+v", devices[3])
	}
}

func TestDeviceResponseFieldsAndRename(t *testing.T) {
	database, err := db.InitDB(filepath.Join(t.TempDir(), "devices.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	previous := consts.DB
	consts.DB = database
	defer func() { consts.DB = previous }()
	record := db.DeviceInfo{DeviceUUID: "stable", DeviceType: consts.DEVICE_TYPE_ANDROID, DeviceID: "serial", DeviceDisplayName: "old"}
	if err := db.InsertDevice(database, record); err != nil {
		t.Fatal(err)
	}
	view := buildDeviceViews([]db.DeviceInfo{record}, nil, map[string]string{"serial": "device"}, nil, nil, nil)[0]
	encoded, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	for key := range fields {
		if !strings.HasPrefix(key, "device_") {
			t.Fatalf("device field missing prefix: %q", key)
		}
	}
	if fields["device_display_name"] != "old" || fields["device_availability"] != "online" ||
		fields["device_adb_state"] != "device" || fields["device_pairing"] != "unknown" || fields["device_streaming"] != false {
		t.Fatalf("unexpected device response: %s", encoded)
	}
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/rename", (&WebMaster{}).handleUpdateDeviceDisplayName)
	for _, tt := range []struct {
		body   string
		status int
	}{
		{`{"device_uuid":"stable","display_name":"old field"}`, http.StatusBadRequest},
		{`{"device_uuid":"stable","device_display_name":"new name"}`, http.StatusOK},
	} {
		request := httptest.NewRequest(http.MethodPost, "/rename", strings.NewReader(tt.body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		if recorder.Code != tt.status {
			t.Fatalf("rename status = %d, want %d: %s", recorder.Code, tt.status, recorder.Body.String())
		}
	}
	updated, err := db.QueryDeviceTypeByUUID(database, record.DeviceUUID)
	if err != nil || updated.DeviceDisplayName != "new name" {
		t.Fatalf("renamed device = %+v, error %v", updated, err)
	}
}

func TestGameStreamStatusCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	devices := []deviceView{{DeviceInfo: db.DeviceInfo{DeviceType: consts.DEVICE_TYPE_GAMESTREAM, DeviceIP: "127.0.0.1", DevicePort: 47989}}}
	if err := updateGameStreamStatuses(ctx, devices); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestDeviceViewsKeepRuntimeStatesSeparate(t *testing.T) {
	records := []db.DeviceInfo{
		{DeviceType: consts.DEVICE_TYPE_ANDROID, DeviceID: "authorized"},
		{DeviceType: consts.DEVICE_TYPE_ANDROID, DeviceID: "unauthorized"},
		{DeviceType: consts.DEVICE_TYPE_ANDROID, DeviceID: "missing"},
	}
	states := map[string]string{"authorized": "device", "unauthorized": "unauthorized"}
	views := buildDeviceViews(records, nil, states, nil, nil, nil)
	if views[0].DeviceAvailability != "online" || views[0].DeviceADBState != "device" ||
		views[1].DeviceAvailability != "online" || views[1].DeviceADBState != "unauthorized" ||
		views[2].DeviceAvailability != "offline" || views[2].DeviceADBState != "absent" ||
		views[0].DevicePairing != "unknown" {
		t.Fatalf("unexpected views: %+v", views)
	}
	views = buildDeviceViews(records, nil, states, errors.New("adb failed"), nil, nil)
	for _, view := range views {
		if view.DeviceAvailability != "unknown" || view.DeviceADBState != "unknown" {
			t.Fatalf("failed scan must be unknown: %+v", view)
		}
	}
}
