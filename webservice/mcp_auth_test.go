package webservice

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/gin-gonic/gin"
)

func TestMCPRouteBearerAuthentication(t *testing.T) {
	gin.SetMode(gin.TestMode)
	wm := New(WebMasterConfig{MCPSecret: "test-mcp-secret"}, fstest.MapFS{
		"static/test.txt": &fstest.MapFile{Data: []byte("test")},
	})
	wm.setRouter()

	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodDelete} {
		for _, tc := range []struct {
			name    string
			headers []string
			want    int
		}{
			{"missing", nil, http.StatusUnauthorized},
			{"wrong secret", []string{"Bearer wrong"}, http.StatusUnauthorized},
			{"wrong scheme", []string{"Basic test-mcp-secret"}, http.StatusUnauthorized},
			{"empty token", []string{"Bearer "}, http.StatusUnauthorized},
			{"extra token", []string{"Bearer test-mcp-secret extra"}, http.StatusUnauthorized},
			{"duplicate headers", []string{"Bearer test-mcp-secret", "Bearer wrong"}, http.StatusUnauthorized},
			{"valid", []string{"Bearer test-mcp-secret"}, 0},
			{"case insensitive scheme", []string{"bearer test-mcp-secret"}, 0},
		} {
			t.Run(method+"/"+tc.name, func(t *testing.T) {
				req := httptest.NewRequest(method, "/mcp?token=test-mcp-secret", nil)
				req.AddCookie(&http.Cookie{Name: "auth_token", Value: "test-mcp-secret"})
				for _, h := range tc.headers {
					req.Header.Add("Authorization", h)
				}
				rec := httptest.NewRecorder()
				wm.router.ServeHTTP(rec, req)
				if tc.want != 0 && rec.Code != tc.want {
					t.Fatalf("got status %d, want %d", rec.Code, tc.want)
				}
				if tc.want == http.StatusUnauthorized && rec.Header().Get("WWW-Authenticate") != `Bearer realm="mcp"` {
					t.Fatalf("missing Bearer challenge: %v", rec.Header())
				}
				if tc.want == 0 && (rec.Code == http.StatusUnauthorized || rec.Code == http.StatusServiceUnavailable) {
					t.Fatalf("valid credential rejected: %d", rec.Code)
				}
			})
		}
	}

	req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}`,
	))
	req.Header.Set("Authorization", "Bearer test-mcp-secret")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	rec := httptest.NewRecorder()
	wm.router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"protocolVersion"`) {
		t.Fatalf("authenticated MCP initialization failed: status=%d body=%s", rec.Code, rec.Body.String())
	}

	wmEmpty := New(WebMasterConfig{}, fstest.MapFS{"static/test.txt": &fstest.MapFile{Data: []byte("test")}})
	wmEmpty.setRouter()
	for _, header := range []string{"", "Bearer ", "Bearer test-mcp-secret"} {
		req := httptest.NewRequest(http.MethodPost, "/mcp", nil)
		req.Header.Set("Authorization", header)
		rec := httptest.NewRecorder()
		wmEmpty.router.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("empty secret and header %q: got %d", header, rec.Code)
		}
	}
	rec = httptest.NewRecorder()
	wmEmpty.router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/ping", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("unrelated route returned %d", rec.Code)
	}
}
