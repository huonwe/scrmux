package webservice

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"testing/fstest"

	"scrmux/auth"
	"scrmux/consts"
	db "scrmux/database"

	"github.com/fxamacker/cbor/v2"
	"github.com/gin-gonic/gin"
)

func TestAccountPasskeyAndPasswordFlow(t *testing.T) {
	database, err := db.InitDB(filepath.Join(t.TempDir(), "account.db"))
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
	gin.SetMode(gin.TestMode)
	var assets fs.FS = fstest.MapFS{"static/test": {Data: []byte("test")}}
	wm := &WebMaster{authService: service, jwtSecret: []byte("test-secret"), staticFS: assets}
	wm.setRouter()
	token, err := service.Login("admin", "old-password")
	if err != nil {
		t.Fatal(err)
	}

	request := func(path string, body any, cookie *http.Cookie, origin string) *httptest.ResponseRecorder {
		t.Helper()
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "https://example.test"+path, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", origin)
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		wm.router.ServeHTTP(rec, req)
		return rec
	}
	admin := &http.Cookie{Name: "auth_token", Value: token}
	assertStatus := func(rec *httptest.ResponseRecorder, status int) {
		t.Helper()
		if rec.Code != status {
			t.Fatalf("status = %d, want %d: %s", rec.Code, status, rec.Body.String())
		}
	}
	const origin = "https://example.test"
	assertStatus(request("/api/account/password-enabled", gin.H{"enabled": false}, admin, origin), http.StatusConflict)
	assertStatus(request("/api/account/password", gin.H{"password": "changed-password", "current_password": "old-password"}, admin, "https://evil.test"), http.StatusForbidden)
	assertStatus(request("/api/account/password", gin.H{"password": "changed-password", "current_password": "wrong-password"}, admin, origin), http.StatusForbidden)
	assertStatus(request("/api/account/password", gin.H{"password": "changed-password"}, admin, origin), http.StatusForbidden)
	pinToken, err := wm.GenerateTokenForPIN()
	if err != nil {
		t.Fatal(err)
	}
	assertStatus(request("/api/account/password", gin.H{"password": "changed-password", "current_password": "old-password"}, &http.Cookie{Name: "auth_token", Value: pinToken}, origin), http.StatusForbidden)
	assertStatus(request("/api/account/password", gin.H{"password": "changed-password", "current_password": "old-password"}, admin, origin), http.StatusOK)
	if _, err := service.Login("admin", "old-password"); err == nil {
		t.Fatal("old password still accepted")
	}
	if _, err := service.Login("admin", "changed-password"); err != nil {
		t.Fatal(err)
	}

	privateKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	credentialID := []byte("test-credential-id")
	encodedID := base64.RawURLEncoding.EncodeToString(credentialID)
	begin := request("/api/account/passkey/begin", gin.H{"name": "Test key"}, admin, origin)
	assertStatus(begin, http.StatusOK)
	challenge := readChallenge(t, begin)
	cookie := findCookie(t, begin, "webauthn_session")
	publicKey, err := cbor.Marshal(map[int]any{
		1: 2, 3: -7, -1: 1,
		-2: privateKey.X.FillBytes(make([]byte, 32)),
		-3: privateKey.Y.FillBytes(make([]byte, 32)),
	})
	if err != nil {
		t.Fatal(err)
	}
	rpHash := sha256.Sum256([]byte("example.test"))
	authData := append([]byte{}, rpHash[:]...)
	authData = append(authData, 0x45, 0, 0, 0, 0)
	authData = append(authData, make([]byte, 16)...)
	authData = binary.BigEndian.AppendUint16(authData, uint16(len(credentialID)))
	authData = append(authData, credentialID...)
	authData = append(authData, publicKey...)
	attestation, err := cbor.Marshal(map[string]any{"fmt": "none", "authData": authData, "attStmt": map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	clientData := clientDataJSON(t, "webauthn.create", challenge, origin)
	attestationBody := gin.H{
		"id": encodedID, "rawId": encodedID, "type": "public-key",
		"response": gin.H{"clientDataJSON": rawURL(clientData), "attestationObject": rawURL(attestation)},
	}
	finish := func(path string, body any, session *http.Cookie, authenticated bool, requestOrigin string) *httptest.ResponseRecorder {
		t.Helper()
		data, _ := json.Marshal(body)
		req := httptest.NewRequest(http.MethodPost, origin+path, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", requestOrigin)
		req.AddCookie(session)
		if authenticated {
			req.AddCookie(admin)
		}
		rec := httptest.NewRecorder()
		wm.router.ServeHTTP(rec, req)
		return rec
	}
	assertStatus(finish("/api/account/passkey/finish", attestationBody, cookie, true, origin), http.StatusOK)
	assertStatus(finish("/api/account/passkey/finish", attestationBody, cookie, true, origin), http.StatusBadRequest)
	secondID := []byte("second-key")
	secondBegin := request("/api/account/passkey/begin", gin.H{"name": "Second key"}, admin, origin)
	assertStatus(secondBegin, http.StatusOK)
	secondData := append([]byte{}, rpHash[:]...)
	secondData = append(secondData, 0x45, 0, 0, 0, 0)
	secondData = append(secondData, make([]byte, 16)...)
	secondData = binary.BigEndian.AppendUint16(secondData, uint16(len(secondID)))
	secondData = append(secondData, secondID...)
	secondData = append(secondData, publicKey...)
	secondAttestation, err := cbor.Marshal(map[string]any{"fmt": "none", "authData": secondData, "attStmt": map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	secondBody := gin.H{
		"id": rawURL(secondID), "rawId": rawURL(secondID), "type": "public-key",
		"response": gin.H{"clientDataJSON": rawURL(clientDataJSON(t, "webauthn.create", readChallenge(t, secondBegin), origin)), "attestationObject": rawURL(secondAttestation)},
	}
	assertStatus(finish("/api/account/passkey/finish", secondBody, findCookie(t, secondBegin, "webauthn_session"), true, origin), http.StatusOK)
	accountReq := httptest.NewRequest(http.MethodGet, origin+"/api/account", nil)
	accountReq.AddCookie(admin)
	accountRec := httptest.NewRecorder()
	wm.router.ServeHTTP(accountRec, accountReq)
	assertStatus(accountRec, http.StatusOK)
	var account struct {
		PasswordEnabled bool `json:"password_enabled"`
		Passkeys        []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"passkeys"`
	}
	if err := json.Unmarshal(accountRec.Body.Bytes(), &account); err != nil || !account.PasswordEnabled || len(account.Passkeys) != 2 || account.Passkeys[0].ID != encodedID || account.Passkeys[0].Name != "Test key" || account.Passkeys[1].ID != rawURL(secondID) {
		t.Fatalf("unexpected account response: %s (%v)", accountRec.Body.String(), err)
	}
	assertStatus(request("/api/account/password-enabled", gin.H{"enabled": false}, admin, origin), http.StatusOK)
	if _, err := service.Login("admin", "changed-password"); err == nil {
		t.Fatal("disabled password still accepted")
	}
	assertStatus(request("/api/account/passkey/delete", gin.H{"id": rawURL(secondID)}, admin, origin), http.StatusOK)
	assertStatus(request("/api/account/passkey/delete", gin.H{"id": encodedID}, admin, origin), http.StatusConflict)

	badLogin := request("/api/passkey/login/begin", gin.H{"username": "admin"}, nil, origin)
	assertStatus(badLogin, http.StatusOK)
	badCookie := findCookie(t, badLogin, "webauthn_session")
	badClient := clientDataJSON(t, "webauthn.get", readChallenge(t, badLogin), origin)
	badData := append([]byte{}, rpHash[:]...)
	badData = append(badData, 0x05, 0, 0, 0, 1)
	badAssertion := gin.H{
		"id": encodedID, "rawId": encodedID, "type": "public-key",
		"response": gin.H{"clientDataJSON": rawURL(badClient), "authenticatorData": rawURL(badData), "signature": rawURL([]byte("invalid"))},
	}
	assertStatus(finish("/api/passkey/login/finish", badAssertion, badCookie, false, origin), http.StatusUnauthorized)
	assertStatus(finish("/api/passkey/login/finish", badAssertion, badCookie, false, origin), http.StatusBadRequest)

	login := request("/api/passkey/login/begin", gin.H{"username": "admin"}, nil, origin)
	assertStatus(login, http.StatusOK)
	challenge = readChallenge(t, login)
	cookie = findCookie(t, login, "webauthn_session")
	clientData = clientDataJSON(t, "webauthn.get", challenge, origin)
	authData = append([]byte{}, rpHash[:]...)
	authData = append(authData, 0x05, 0, 0, 0, 1)
	clientHash := sha256.Sum256(clientData)
	signatureHash := sha256.Sum256(append(append([]byte{}, authData...), clientHash[:]...))
	signature, err := ecdsa.SignASN1(rand.Reader, privateKey, signatureHash[:])
	if err != nil {
		t.Fatal(err)
	}
	assertionBody := gin.H{
		"id": encodedID, "rawId": encodedID, "type": "public-key",
		"response": gin.H{"clientDataJSON": rawURL(clientData), "authenticatorData": rawURL(authData), "signature": rawURL(signature)},
	}
	assertStatus(finish("/api/passkey/login/finish", assertionBody, cookie, false, "https://evil.test"), http.StatusBadRequest)
	loginFinish := finish("/api/passkey/login/finish", assertionBody, cookie, false, origin)
	assertStatus(loginFinish, http.StatusOK)
	loginCookie := findCookie(t, loginFinish, "auth_token")
	if !loginCookie.Secure || !loginCookie.HttpOnly {
		t.Fatal("passkey login cookie must be Secure and HttpOnly")
	}
	claims, err := auth.ParseToken(consts.DB, wm.jwtSecret, loginCookie.Value)
	if err != nil || claims.LoginMethod != "passkey" || claims.Username != "admin" {
		t.Fatalf("unexpected passkey login claims: %+v, %v", claims, err)
	}
	assertStatus(finish("/api/passkey/login/finish", assertionBody, cookie, false, origin), http.StatusBadRequest)
	assertStatus(request("/api/account/password-enabled", gin.H{"enabled": true}, admin, origin), http.StatusOK)
	assertStatus(request("/api/account/passkey/delete", gin.H{"id": encodedID}, admin, origin), http.StatusOK)
}

func TestPasskeyRequiresHTTPSDomainAndSameOrigin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tt := range []struct {
		url, origin string
		valid       bool
	}{
		{"https://example.test", "https://example.test", true},
		{"https://example.test:8443", "https://example.test:8443", true},
		{"http://example.test", "http://example.test", false},
		{"https://127.0.0.1", "https://127.0.0.1", false},
		{"https://localhost", "https://localhost", false},
		{"https://example.test", "https://evil.test", false},
		{"https://example.test", "", false},
	} {
		t.Run(tt.url+"_"+tt.origin, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, tt.url, nil)
			c.Request.Header.Set("Origin", tt.origin)
			_, _, err := passkeyRP(c)
			if (err == nil) != tt.valid {
				t.Fatalf("passkeyRP error = %v, valid = %v", err, tt.valid)
			}
		})
	}
}

func rawURL(data []byte) string { return base64.RawURLEncoding.EncodeToString(data) }

func readChallenge(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var options struct {
		PublicKey struct {
			Challenge string `json:"challenge"`
		} `json:"publicKey"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &options); err != nil || options.PublicKey.Challenge == "" {
		t.Fatalf("invalid options: %s, %v", rec.Body.String(), err)
	}
	return options.PublicKey.Challenge
}

func clientDataJSON(t *testing.T, kind, challenge, origin string) []byte {
	t.Helper()
	data, err := json.Marshal(gin.H{"type": kind, "challenge": challenge, "origin": origin})
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func findCookie(t *testing.T, rec *httptest.ResponseRecorder, name string) *http.Cookie {
	t.Helper()
	for _, cookie := range rec.Result().Cookies() {
		if cookie.Name == name {
			return cookie
		}
	}
	t.Fatalf("missing cookie %s", name)
	return nil
}
