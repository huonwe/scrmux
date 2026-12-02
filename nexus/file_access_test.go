package nexus

import (
	"scrmux/sdriver"
	"testing"
)

type fileTestDriver struct {
	sdriver.SDriver
	caps sdriver.DriverCaps
}

func (d fileTestDriver) Capabilities() sdriver.DriverCaps { return d.caps }

func TestAndroidFileDeviceAuthorization(t *testing.T) {
	n := NewNexus(0)
	n.sessionToRemote["master"] = "remote"
	n.sessionToRemote["viewer"] = "remote"
	b := &remoteBinding{
		RemoteConfig:    RemoteConfig{"device_id": "device"},
		masterSessionID: "master",
		sdriver:         fileTestDriver{caps: sdriver.DriverCaps{IsAndroid: true, CanControl: true}},
		viewers: map[string]*ViewSession{
			"master": {UserID: "1"},
			"viewer": {UserID: "0"},
		},
	}
	n.bindings["remote"] = b
	for _, tt := range []struct {
		session, user string
		found, allow  bool
	}{
		{"master", "1", true, true},
		{"viewer", "0", true, false},
		{"viewer", "1", true, false},
		{"missing", "1", false, false},
	} {
		device, found, allowed := n.AndroidFileDevice(tt.session, tt.user)
		if found != tt.found || allowed != tt.allow || (allowed && device != "device") {
			t.Fatalf("session %q user %q: device=%q found=%v allowed=%v", tt.session, tt.user, device, found, allowed)
		}
	}
	b.sdriver = fileTestDriver{caps: sdriver.DriverCaps{CanControl: true}}
	if _, _, allowed := n.AndroidFileDevice("master", "1"); allowed {
		t.Fatal("non-Android device was allowed")
	}
	delete(b.viewers, "master")
	if _, _, allowed := n.AndroidFileDevice("viewer", "0"); allowed {
		t.Fatal("session without master was allowed")
	}
}
