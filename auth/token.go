package auth

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/golang-jwt/jwt/v5"
)

var ErrInvalidToken = errors.New("invalid or revoked token")

func ParseToken(database *sql.DB, secret []byte, tokenString string) (*Claims, error) {
	claims := &Claims{}
	token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodHS256 {
			return nil, ErrInvalidToken
		}
		return secret, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithIssuer("scrmux"))
	if err != nil || !token.Valid || (claims.Role != "admin" && claims.Role != "viewer") {
		return nil, ErrInvalidToken
	}
	if claims.LoginMethod == "pin" && claims.ID == 0 && claims.Role == "admin" {
		return claims, nil
	}
	if claims.ID <= 0 {
		return nil, ErrInvalidToken
	}
	if database == nil {
		return nil, errors.New("authentication database is unavailable")
	}
	var version int64
	err = database.QueryRow(`SELECT COALESCE(v.version, 0) FROM users u
		LEFT JOIN auth_token_versions v ON v.user_id = u.id
		WHERE u.id = ? AND u.username = ? AND u.role = ?`, claims.ID, claims.Username, claims.Role).Scan(&version)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrInvalidToken
	}
	if err != nil {
		return nil, fmt.Errorf("check token version: %w", err)
	}
	if claims.TokenVersion != version {
		return nil, ErrInvalidToken
	}
	return claims, nil
}
