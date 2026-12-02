package webservice

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"scrmux/auth"
	"scrmux/consts"
	db "scrmux/database"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

func TestResetRevokesAccountTokensInAllMiddleware(t *testing.T) {
	database, err := db.InitDB(filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	previous := consts.DB
	consts.DB = database
	defer func() { consts.DB = previous }()
	service := auth.NewService("test-secret")
	if err := service.SetupAdmin("admin", "old-password"); err != nil {
		t.Fatal(err)
	}
	hash, err := bcrypt.GenerateFromPassword([]byte("other-password"), bcrypt.DefaultCost)
	if err != nil {
		t.Fatal(err)
	}
	_, err = database.Exec(`INSERT INTO users (username, password_hash, role) VALUES ('other', ?, 'admin');
		INSERT INTO user_security (user_id, user_handle) SELECT id, randomblob(32) FROM users WHERE username = 'other'`, string(hash))
	if err != nil {
		t.Fatal(err)
	}
	passwordToken, err := service.Login("admin", "old-password")
	if err != nil {
		t.Fatal(err)
	}
	passkeyToken, err := service.LoginWithPasskey(1, "admin")
	if err != nil {
		t.Fatal(err)
	}
	otherToken, err := service.Login("other", "other-password")
	if err != nil {
		t.Fatal(err)
	}
	wm := &WebMaster{jwtSecret: []byte("test-secret"), authService: service}
	pinToken, err := wm.GenerateTokenForPIN()
	if err != nil {
		t.Fatal(err)
	}

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(wm.HybridAuthMiddleware())
	router.GET("/api/auth/status", wm.handleAuthStatus)
	router.GET("/protected", func(c *gin.Context) { c.Status(http.StatusOK) })
	standalone := gin.New()
	standalone.GET("/admin", service.RequireAdmin(), func(c *gin.Context) { c.Status(http.StatusOK) })
	standalone.GET("/viewer", service.RequireViewer(), func(c *gin.Context) { c.Status(http.StatusOK) })

	request := func(engine *gin.Engine, path, token string, bearer bool) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if bearer {
			req.Header.Set("Authorization", "Bearer "+token)
		} else {
			req.AddCookie(&http.Cookie{Name: "auth_token", Value: token})
		}
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec.Code
	}
	for _, token := range []string{passwordToken, passkeyToken, otherToken, pinToken} {
		if got := request(router, "/protected", token, false); got != http.StatusOK {
			t.Fatalf("valid token returned %d before reset", got)
		}
	}
	if err := auth.ResetPassword(database, "admin", "new-password"); err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{passwordToken, passkeyToken} {
		for _, path := range []string{"/protected", "/api/auth/status"} {
			for _, bearer := range []bool{false, true} {
				if got := request(router, path, token, bearer); got != http.StatusUnauthorized {
					t.Fatalf("%s bearer=%v: revoked token returned %d", path, bearer, got)
				}
			}
		}
		if got := request(standalone, "/admin", token, false); got != http.StatusForbidden {
			t.Fatalf("RequireAdmin accepted revoked token: %d", got)
		}
		if got := request(standalone, "/viewer", token, false); got != http.StatusUnauthorized {
			t.Fatalf("RequireViewer accepted revoked token: %d", got)
		}
	}
	newPasswordToken, err := service.Login("admin", "new-password")
	if err != nil {
		t.Fatal(err)
	}
	newPasskeyToken, err := service.LoginWithPasskey(1, "admin")
	if err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{newPasswordToken, newPasskeyToken, otherToken, pinToken} {
		if got := request(router, "/api/auth/status", token, false); got != http.StatusOK {
			t.Fatalf("valid token returned %d after reset", got)
		}
	}
	if err := database.Close(); err != nil {
		t.Fatal(err)
	}
	if got := request(router, "/protected", newPasswordToken, false); got != http.StatusInternalServerError {
		t.Fatalf("database error returned %d, want 500", got)
	}
}
