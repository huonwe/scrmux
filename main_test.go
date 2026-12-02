package main

import (
	"context"
	"errors"
	"flag"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"scrmux/auth"
	"scrmux/consts"
	db "scrmux/database"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

func TestResetPasswordHelperProcess(t *testing.T) {
	if os.Getenv("SCRMUX_TEST_RESET") != "1" {
		return
	}
	os.Args = []string{"scrmux", "--reset-password", os.Getenv("SCRMUX_TEST_USERNAME"), "-D", os.Getenv("SCRMUX_TEST_DATA")}
	flag.CommandLine = flag.NewFlagSet("scrmux", flag.ExitOnError)
	main()
	os.Exit(0)
}

func runResetCommand(t *testing.T, dataDir, username string) (string, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestResetPasswordHelperProcess$")
	cmd.Env = append(os.Environ(), "SCRMUX_TEST_RESET=1", "SCRMUX_TEST_DATA="+dataDir, "SCRMUX_TEST_USERNAME="+username)
	output, err := cmd.CombinedOutput()
	if ctx.Err() != nil {
		t.Fatal("reset command did not exit without starting the service")
	}
	return string(output), err
}

func TestResetPasswordCommand(t *testing.T) {
	dataDir := t.TempDir()
	path := filepath.Join(dataDir, "scrmux.db")
	database, err := db.InitDB(path)
	if err != nil {
		t.Fatal(err)
	}
	oldHash, err := bcrypt.GenerateFromPassword([]byte("previous-password"), bcrypt.DefaultCost)
	if err != nil {
		t.Fatal(err)
	}
	_, err = database.Exec(`INSERT INTO users (username, password_hash, role) VALUES ('admin', ?, 'admin'), ('other', ?, 'viewer');
		INSERT INTO user_security (user_id, user_handle, password_enabled)
		SELECT id, randomblob(32), 0 FROM users`, string(oldHash), string(oldHash))
	if err != nil {
		t.Fatal(err)
	}
	var handle []byte
	if err := database.QueryRow("SELECT user_handle FROM user_security WHERE user_id = 1").Scan(&handle); err != nil {
		t.Fatal(err)
	}
	secret := []byte("test-secret")
	sign := func(claims auth.Claims) string {
		t.Helper()
		claims.RegisteredClaims = jwt.RegisteredClaims{Issuer: "scrmux", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))}
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(secret)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	oldPasswordToken := sign(auth.Claims{ID: 1, Username: "admin", Role: "admin", LoginMethod: "password"})
	oldPasskeyToken := sign(auth.Claims{ID: 1, Username: "admin", Role: "admin", LoginMethod: "passkey"})
	otherToken := sign(auth.Claims{ID: 2, Username: "other", Role: "viewer", LoginMethod: "password"})
	for _, token := range []string{oldPasswordToken, oldPasskeyToken, otherToken} {
		if _, err := auth.ParseToken(database, secret, token); err != nil {
			t.Fatalf("existing token rejected before reset: %v", err)
		}
	}
	if _, err := database.Exec("DROP TABLE auth_token_versions"); err != nil {
		t.Fatal(err)
	}
	if err := database.Close(); err != nil {
		t.Fatal(err)
	}

	output, err := runResetCommand(t, dataDir, "admin")
	if err != nil {
		t.Fatalf("reset failed: %v: %s", err, output)
	}
	const prefix = "New password for \"admin\": "
	if !strings.HasPrefix(output, prefix) {
		t.Fatalf("unexpected reset output: %q", output)
	}
	password := strings.TrimSpace(strings.TrimPrefix(output, prefix))
	if len(password) != 32 {
		t.Fatalf("generated password length = %d, want 32", len(password))
	}
	if _, err := os.Stat(filepath.Join(dataDir, "config.yml")); !os.IsNotExist(err) {
		t.Fatalf("reset should not create a configuration file: %v", err)
	}

	database, err = db.InitDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	for _, token := range []string{oldPasswordToken, oldPasskeyToken} {
		if _, err := auth.ParseToken(database, secret, token); !errors.Is(err, auth.ErrInvalidToken) {
			t.Fatalf("old token was not revoked: %v", err)
		}
	}
	if _, err := auth.ParseToken(database, secret, otherToken); err != nil {
		t.Fatalf("another user's token was revoked: %v", err)
	}
	var hash string
	var enabled bool
	var afterHandle []byte
	if err := database.QueryRow(`SELECT u.password_hash, s.password_enabled, s.user_handle
		FROM users u JOIN user_security s ON s.user_id = u.id WHERE u.username = 'admin'`).Scan(&hash, &enabled, &afterHandle); err != nil {
		t.Fatal(err)
	}
	if !enabled || string(handle) != string(afterHandle) || bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		t.Fatal("reset password, login setting or passkey handle was not preserved correctly")
	}
	previousDB := consts.DB
	consts.DB = database
	defer func() { consts.DB = previousDB }()
	newToken, err := auth.NewService(string(secret)).Login("admin", password)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := auth.ParseToken(database, secret, newToken); err != nil {
		t.Fatalf("new login token rejected: %v", err)
	}
	var otherHash string
	if err := database.QueryRow("SELECT password_hash FROM users WHERE username = 'other'").Scan(&otherHash); err != nil || otherHash != string(oldHash) {
		t.Fatalf("other user changed: %v", err)
	}
	if output, err := runResetCommand(t, dataDir, "missing"); err == nil || !strings.Contains(output, "not found") {
		t.Fatalf("missing user should fail: %v, %s", err, output)
	}
	if output, err := runResetCommand(t, dataDir, ""); err == nil || !strings.Contains(output, "username must not be empty") {
		t.Fatalf("empty username should fail: %v, %s", err, output)
	}
	output, err = runResetCommand(t, dataDir, "admin")
	if err != nil {
		t.Fatalf("second reset failed: %v: %s", err, output)
	}
	if _, err := auth.ParseToken(database, secret, newToken); !errors.Is(err, auth.ErrInvalidToken) {
		t.Fatalf("second reset did not revoke the new token: %v", err)
	}
	var version int
	if err := database.QueryRow("SELECT version FROM auth_token_versions WHERE user_id = 1").Scan(&version); err != nil || version != 2 {
		t.Fatalf("token version after two resets = %d, error %v", version, err)
	}
	if _, err := auth.ParseToken(database, secret, otherToken); err != nil {
		t.Fatalf("another user's token was revoked by a second reset: %v", err)
	}
}

func TestResetPasswordDoesNotCreateDatabase(t *testing.T) {
	dir := t.TempDir()
	if output, err := runResetCommand(t, dir, "admin"); err == nil {
		t.Fatalf("missing database should fail: %s", output)
	}
	if _, err := os.Stat(filepath.Join(dir, "scrmux.db")); !os.IsNotExist(err) {
		t.Fatalf("reset should not create a database: %v", err)
	}
}
