package webservice

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestDownloadAndroidFile(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake adb uses a POSIX shell")
	}
	dir := t.TempDir()
	adb := `#!/bin/sh
case "$5" in *broken*) printf partial; exit 1;; esac
exec /bin/sh -c "$5"
`
	if err := os.WriteFile(filepath.Join(dir, "adb"), []byte(adb), 0755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	name := filepath.Join(dir, "name ' with spaces.txt")
	if err := os.WriteFile(name, []byte("file content"), 0644); err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.GET("/download", func(c *gin.Context) {
		downloadAndroidFile(c, "device", c.Query("path"))
	})
	for _, tt := range []struct {
		path string
		code int
		body string
	}{
		{name, http.StatusOK, "file content"},
		{filepath.Join(dir, "missing"), http.StatusForbidden, "Access denied"},
		{filepath.Join(dir, "broken"), http.StatusBadGateway, "Failed to download"},
	} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/download?path="+url.QueryEscape(tt.path), nil))
		if rec.Code != tt.code || !strings.Contains(rec.Body.String(), tt.body) {
			t.Fatalf("path %q: status=%d body=%q", tt.path, rec.Code, rec.Body.String())
		}
		if tt.code == http.StatusOK && !strings.Contains(rec.Header().Get("Content-Disposition"), "attachment") {
			t.Fatal("missing download disposition")
		}
	}
}

func TestAndroidFilePath(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tt := range []struct {
		query string
		dir   bool
		want  string
		ok    bool
	}{
		{"", true, "/sdcard", true},
		{"path=%2Fa%2F..%2Fb", false, "/b", true},
		{"path=relative", false, "", false},
		{"path=%2Fa%00b", false, "", false},
		{"", false, "", false},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodGet, "/?"+tt.query, nil)
		got, ok := androidFilePath(c, tt.dir)
		if got != tt.want || ok != tt.ok {
			t.Fatalf("query %q: path=%q ok=%v", tt.query, got, ok)
		}
	}
}
