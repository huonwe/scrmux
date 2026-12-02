package auth

import (
	"path/filepath"
	"testing"

	db "scrmux/database"

	"golang.org/x/crypto/bcrypt"
)

func TestResetPasswordRollsBackOnTokenRevocationFailure(t *testing.T) {
	database, err := db.InitDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	oldHash, err := bcrypt.GenerateFromPassword([]byte("previous-password"), bcrypt.DefaultCost)
	if err != nil {
		t.Fatal(err)
	}
	_, err = database.Exec(`INSERT INTO users (username, password_hash, role) VALUES ('admin', ?, 'admin');
		INSERT INTO user_security (user_id, user_handle, password_enabled) VALUES (1, randomblob(32), 0);
		INSERT INTO auth_token_versions (user_id, version) VALUES (1, 5);
		CREATE TRIGGER reject_token_revocation BEFORE UPDATE OF version ON auth_token_versions
		BEGIN SELECT RAISE(FAIL, 'revocation failed'); END;`, string(oldHash))
	if err != nil {
		t.Fatal(err)
	}
	if err := ResetPassword(database, "admin", "new-password"); err == nil {
		t.Fatal("expected token revocation to fail")
	}
	var hash string
	var enabled bool
	var version int
	if err := database.QueryRow(`SELECT u.password_hash, s.password_enabled, v.version FROM users u
		JOIN user_security s ON s.user_id = u.id
		JOIN auth_token_versions v ON v.user_id = u.id WHERE u.username = 'admin'`).Scan(&hash, &enabled, &version); err != nil {
		t.Fatal(err)
	}
	if hash != string(oldHash) || enabled || version != 5 {
		t.Fatal("failed reset did not roll back password, login setting and token version")
	}
}
