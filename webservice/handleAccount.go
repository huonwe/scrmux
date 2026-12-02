package webservice

import (
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"scrmux/consts"

	"github.com/gin-gonic/gin"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"golang.org/x/crypto/bcrypt"
)

type accountUser struct {
	id          int
	name        string
	handle      []byte
	credentials []webauthn.Credential
}

func (u *accountUser) WebAuthnID() []byte                         { return u.handle }
func (u *accountUser) WebAuthnName() string                       { return u.name }
func (u *accountUser) WebAuthnDisplayName() string                { return u.name }
func (u *accountUser) WebAuthnCredentials() []webauthn.Credential { return u.credentials }

type ceremony struct {
	Session webauthn.SessionData `json:"session"`
	Name    string               `json:"name,omitempty"`
}

var errInvalidCeremony = errors.New("invalid or expired WebAuthn session")

func accountUserByName(name string) (*accountUser, error) {
	u := &accountUser{}
	query := `SELECT u.id, u.username, s.user_handle FROM users u
		JOIN user_security s ON s.user_id = u.id WHERE u.role = 'admin'`
	args := []any{}
	if name != "" {
		query += " AND u.username = ?"
		args = append(args, name)
	}
	if err := consts.DB.QueryRow(query+" ORDER BY u.id LIMIT 1", args...).Scan(&u.id, &u.name, &u.handle); err != nil {
		return nil, err
	}
	rows, err := consts.DB.Query("SELECT credential FROM passkeys WHERE user_id = ?", u.id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var data []byte
		var credential webauthn.Credential
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(data, &credential); err != nil {
			return nil, err
		}
		u.credentials = append(u.credentials, credential)
	}
	return u, rows.Err()
}

func sameOrigin(c *gin.Context) (*url.URL, error) {
	origin, err := url.Parse(c.GetHeader("Origin"))
	if err != nil || origin == nil || (origin.Scheme != "https" && origin.Scheme != "http") ||
		origin.Host == "" || !strings.EqualFold(origin.Host, c.Request.Host) ||
		origin.User != nil || origin.Path != "" || origin.RawQuery != "" || origin.Fragment != "" {
		return nil, errors.New("invalid request origin")
	}
	return origin, nil
}

func passkeyRP(c *gin.Context) (*webauthn.WebAuthn, string, error) {
	origin, err := sameOrigin(c)
	if err != nil {
		return nil, "", err
	}
	host := strings.ToLower(origin.Hostname())
	if origin.Scheme != "https" || net.ParseIP(host) != nil || host == "localhost" || !strings.Contains(host, ".") {
		return nil, "", errors.New("passkeys require HTTPS and a domain name")
	}
	w, err := webauthn.New(&webauthn.Config{
		RPID: host, RPDisplayName: "scrmux", RPOrigins: []string{origin.String()},
		AuthenticatorSelection: protocol.AuthenticatorSelection{UserVerification: protocol.VerificationRequired},
	})
	return w, origin.String(), err
}

func accountError(c *gin.Context, err error) {
	log.Printf("account operation failed: %v", err)
	c.JSON(http.StatusInternalServerError, gin.H{"error": "Account operation failed"})
}

func requireSameOrigin(c *gin.Context) bool {
	if _, err := sameOrigin(c); err != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "Invalid request origin"})
		return false
	}
	return true
}

func (wm *WebMaster) denyPINLogin() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetString("login_method") == "pin" {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Account settings are unavailable with PIN login"})
			return
		}
		c.Next()
	}
}

func (wm *WebMaster) handleAccount(c *gin.Context) {
	u, err := accountUserByName("")
	if err != nil {
		accountError(c, err)
		return
	}
	var enabled bool
	if err := consts.DB.QueryRow("SELECT password_enabled FROM user_security WHERE user_id = ?", u.id).Scan(&enabled); err != nil {
		accountError(c, err)
		return
	}
	rows, err := consts.DB.Query("SELECT id, name, rp_id, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at, rowid", u.id)
	if err != nil {
		accountError(c, err)
		return
	}
	defer rows.Close()
	keys := make([]gin.H, 0)
	for rows.Next() {
		var id []byte
		var name, rpID string
		var created time.Time
		if err := rows.Scan(&id, &name, &rpID, &created); err != nil {
			accountError(c, err)
			return
		}
		keys = append(keys, gin.H{"id": base64.RawURLEncoding.EncodeToString(id), "name": name, "rp_id": rpID, "created_at": created})
	}
	if err := rows.Err(); err != nil {
		accountError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"username": u.name, "password_enabled": enabled, "passkeys": keys})
}

func (wm *WebMaster) handleAccountPassword(c *gin.Context) {
	if !requireSameOrigin(c) {
		return
	}
	var req struct {
		Password        string `json:"password"`
		CurrentPassword string `json:"current_password"`
	}
	if c.ShouldBindJSON(&req) != nil || len(req.Password) < 8 || len(req.Password) > 72 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Password must be 8–72 bytes"})
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		accountError(c, err)
		return
	}
	wm.authMu.Lock()
	defer wm.authMu.Unlock()
	u, err := accountUserByName("")
	if err == nil {
		var current string
		err = consts.DB.QueryRow("SELECT password_hash FROM users WHERE id = ?", u.id).Scan(&current)
		if err == nil && bcrypt.CompareHashAndPassword([]byte(current), []byte(req.CurrentPassword)) != nil {
			c.JSON(http.StatusForbidden, gin.H{"error": "Current password is incorrect"})
			return
		}
	}
	if err == nil {
		_, err = consts.DB.Exec("UPDATE users SET password_hash = ? WHERE id = ?", string(hash), u.id)
	}
	if err != nil {
		accountError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Password updated"})
}

func (wm *WebMaster) handlePasswordEnabled(c *gin.Context) {
	if !requireSameOrigin(c) {
		return
	}
	var req struct {
		Enabled *bool `json:"enabled"`
	}
	if c.ShouldBindJSON(&req) != nil || req.Enabled == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}
	wm.authMu.Lock()
	defer wm.authMu.Unlock()
	u, err := accountUserByName("")
	if err != nil {
		accountError(c, err)
		return
	}
	if !*req.Enabled {
		w, _, rpErr := passkeyRP(c)
		if rpErr != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Disable password login from an HTTPS domain with a registered passkey"})
			return
		}
		var count int
		err = consts.DB.QueryRow("SELECT count(*) FROM passkeys WHERE user_id = ? AND rp_id = ?", u.id, w.Config.RPID).Scan(&count)
		if err != nil {
			accountError(c, err)
			return
		}
		if count == 0 {
			c.JSON(http.StatusConflict, gin.H{"error": "Register a passkey for this domain before disabling password login"})
			return
		}
	}
	if _, err := consts.DB.Exec("UPDATE user_security SET password_enabled = ? WHERE user_id = ?", *req.Enabled, u.id); err != nil {
		accountError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Password login updated"})
}

func (wm *WebMaster) handlePasskeyDelete(c *gin.Context) {
	if !requireSameOrigin(c) {
		return
	}
	var req struct {
		ID string `json:"id"`
	}
	if c.ShouldBindJSON(&req) != nil || req.ID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}
	id, err := base64.RawURLEncoding.DecodeString(req.ID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid passkey ID"})
		return
	}
	wm.authMu.Lock()
	defer wm.authMu.Unlock()
	u, err := accountUserByName("")
	if err != nil {
		accountError(c, err)
		return
	}
	var enabled bool
	var count int
	err = consts.DB.QueryRow(`SELECT password_enabled, (SELECT count(*) FROM passkeys WHERE user_id = ?) FROM user_security WHERE user_id = ?`, u.id, u.id).Scan(&enabled, &count)
	if err != nil {
		accountError(c, err)
		return
	}
	if !enabled && count <= 1 {
		c.JSON(http.StatusConflict, gin.H{"error": "Enable password login before deleting the last passkey"})
		return
	}
	result, err := consts.DB.Exec("DELETE FROM passkeys WHERE id = ? AND user_id = ?", id, u.id)
	if err != nil {
		accountError(c, err)
		return
	}
	n, err := result.RowsAffected()
	if err != nil {
		accountError(c, err)
		return
	}
	if n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "Passkey not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Passkey deleted"})
}

func saveCeremony(c *gin.Context, userID int, kind, origin string, data ceremony) error {
	value := make([]byte, 32)
	if _, err := rand.Read(value); err != nil {
		return err
	}
	id := base64.RawURLEncoding.EncodeToString(value)
	encoded, err := json.Marshal(data)
	if err != nil {
		return err
	}
	if _, err := consts.DB.Exec("DELETE FROM webauthn_sessions WHERE expires_at <= ?", time.Now().Unix()); err != nil {
		return err
	}
	result, err := consts.DB.Exec(`INSERT INTO webauthn_sessions
		SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM webauthn_sessions) < 1000`,
		id, userID, kind, origin, encoded, time.Now().Add(5*time.Minute).Unix())
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return errors.New("too many pending WebAuthn sessions")
	}
	http.SetCookie(c.Writer, &http.Cookie{Name: "webauthn_session", Value: id, Path: "/api/", MaxAge: 300, HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
	return nil
}

func takeCeremony(c *gin.Context, kind, origin string) (int, ceremony, error) {
	var userID int
	var data ceremony
	id, err := c.Cookie("webauthn_session")
	if err != nil {
		return 0, data, err
	}
	http.SetCookie(c.Writer, &http.Cookie{Name: "webauthn_session", Value: "", Path: "/api/", MaxAge: -1, HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
	var encoded []byte
	err = consts.DB.QueryRow("DELETE FROM webauthn_sessions WHERE id = ? AND kind = ? AND origin = ? AND expires_at > ? RETURNING user_id, data", id, kind, origin, time.Now().Unix()).Scan(&userID, &encoded)
	if err != nil {
		return 0, data, err
	}
	err = json.Unmarshal(encoded, &data)
	return userID, data, err
}

func ceremonyUser(c *gin.Context, kind, origin string) (*accountUser, ceremony, error) {
	userID, session, err := takeCeremony(c, kind, origin)
	if errors.Is(err, sql.ErrNoRows) || errors.Is(err, http.ErrNoCookie) {
		return nil, session, errInvalidCeremony
	}
	if err != nil {
		return nil, session, err
	}
	u, err := accountUserByName("")
	if err != nil {
		return nil, session, err
	}
	if u.id != userID {
		return nil, session, errInvalidCeremony
	}
	return u, session, nil
}

func (wm *WebMaster) handlePasskeyRegistrationBegin(c *gin.Context) {
	w, origin, err := passkeyRP(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if c.ShouldBindJSON(&req) != nil || strings.TrimSpace(req.Name) == "" || len(req.Name) > 100 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Enter a passkey name (up to 100 bytes)"})
		return
	}
	u, err := accountUserByName("")
	if err != nil {
		accountError(c, err)
		return
	}
	exclusions := make([]protocol.CredentialDescriptor, 0, len(u.credentials))
	for _, cred := range u.credentials {
		exclusions = append(exclusions, cred.Descriptor())
	}
	options, session, err := w.BeginRegistration(u, webauthn.WithExclusions(exclusions))
	if err == nil {
		err = saveCeremony(c, u.id, "registration", origin, ceremony{Session: *session, Name: strings.TrimSpace(req.Name)})
	}
	if err != nil {
		accountError(c, err)
		return
	}
	c.JSON(http.StatusOK, options)
}

func (wm *WebMaster) handlePasskeyRegistrationFinish(c *gin.Context) {
	w, origin, err := passkeyRP(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	wm.authMu.Lock()
	defer wm.authMu.Unlock()
	u, session, err := ceremonyUser(c, "registration", origin)
	if err != nil {
		if errors.Is(err, errInvalidCeremony) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Registration session expired"})
		} else {
			accountError(c, err)
		}
		return
	}
	credential, err := w.FinishRegistration(u, session.Session, c.Request)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Passkey registration failed"})
		return
	}
	encoded, err := json.Marshal(credential)
	if err == nil {
		_, err = consts.DB.Exec("INSERT INTO passkeys (id, user_id, rp_id, name, credential) VALUES (?, ?, ?, ?, ?)", credential.ID, u.id, w.Config.RPID, session.Name, encoded)
	}
	if err != nil {
		accountError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Passkey registered"})
}

func (wm *WebMaster) handlePasskeyLoginBegin(c *gin.Context) {
	w, origin, err := passkeyRP(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	var req struct {
		Username string `json:"username"`
	}
	if c.ShouldBindJSON(&req) != nil || strings.TrimSpace(req.Username) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Enter your username"})
		return
	}
	u, err := accountUserByName(strings.TrimSpace(req.Username))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "Passkey login unavailable"})
		} else {
			accountError(c, err)
		}
		return
	}
	options, session, err := w.BeginLogin(u)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Passkey login unavailable"})
		return
	}
	if err := saveCeremony(c, u.id, "login", origin, ceremony{Session: *session}); err != nil {
		accountError(c, err)
		return
	}
	c.JSON(http.StatusOK, options)
}

func (wm *WebMaster) handlePasskeyLoginFinish(c *gin.Context) {
	w, origin, err := passkeyRP(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	wm.authMu.Lock()
	defer wm.authMu.Unlock()
	u, session, err := ceremonyUser(c, "login", origin)
	if err != nil {
		if errors.Is(err, errInvalidCeremony) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Login session expired"})
		} else {
			accountError(c, err)
		}
		return
	}
	credential, err := w.FinishLogin(u, session.Session, c.Request)
	if err != nil || credential.Authenticator.CloneWarning {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Passkey verification failed"})
		return
	}
	encoded, err := json.Marshal(credential)
	if err == nil {
		var result sql.Result
		result, err = consts.DB.Exec("UPDATE passkeys SET credential = ? WHERE id = ? AND user_id = ? AND rp_id = ?", encoded, credential.ID, u.id, w.Config.RPID)
		if err == nil {
			var n int64
			n, err = result.RowsAffected()
			if err == nil && n != 1 {
				err = fmt.Errorf("passkey no longer exists for this domain")
			}
		}
	}
	if err != nil {
		accountError(c, err)
		return
	}
	token, err := wm.authService.LoginWithPasskey(u.id, u.name)
	if err != nil {
		accountError(c, err)
		return
	}
	c.SetCookie("auth_token", token, 7*24*60*60, "/", "", true, true)
	c.JSON(http.StatusOK, gin.H{"message": "Success", "token": token})
}
