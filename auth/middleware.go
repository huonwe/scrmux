package auth

import (
	"errors"
	"log"
	"net/http"

	"scrmux/consts"

	"github.com/gin-gonic/gin"
)

// RequireAdmin 保护鼠标键盘控制、生成分享链接等高危接口
func (s *Service) RequireAdmin() gin.HandlerFunc {
	return func(c *gin.Context) {
		role, err := s.parseRoleFromCookie(c)
		if err != nil && !errors.Is(err, ErrInvalidToken) {
			log.Printf("token validation failed: %v", err)
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "Authentication check failed"})
			return
		}
		if err != nil || role != "admin" {
			c.AbortWithStatusJSON(403, gin.H{"error": "Need admin privileges"})
			return
		}

		c.Set("role", role)
		c.Next()
	}
}

// RequireViewer 保护画面流，允许 admin 或有效的 viewer
func (s *Service) RequireViewer() gin.HandlerFunc {
	return func(c *gin.Context) {
		role, err := s.parseRoleFromCookie(c)
		if err != nil && !errors.Is(err, ErrInvalidToken) {
			log.Printf("token validation failed: %v", err)
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "Authentication check failed"})
			return
		}
		if err != nil || (role != "admin" && role != "viewer") {
			c.AbortWithStatusJSON(401, gin.H{"error": "Unauthorized to access the stream"})
			return
		}

		c.Set("role", role)
		c.Next()
	}
}

func (s *Service) parseRoleFromCookie(c *gin.Context) (string, error) {
	// 管理员使用 auth_token Cookie 中的 JWT
	if tokenString, err := c.Cookie("auth_token"); err == nil && tokenString != "" {
		claims, err := ParseToken(consts.DB, s.jwtSecret, tokenString)
		if err != nil {
			return "", err
		}
		return claims.Role, nil
	}

	return "", ErrInvalidToken
	// 目前暂未实现分享连接，所以这里直接返回未授权

	// 分享链接使用 share_token Cookie；viewer 需经过数据库校验
	// shareToken, err := c.Cookie("share_token")
	// if err != nil || shareToken == "" {
	// 	return "", errUnauthorized
	// }

	// var exists int
	// err = s.db.QueryRow(`
	//     SELECT 1
	//     FROM share_links
	//     WHERE token = ?
	//       AND is_revoked = 0
	//       AND expires_at > ?
	//     LIMIT 1`,
	// 	shareToken,
	// 	time.Now(),
	// ).Scan(&exists)

	// if err != nil {
	// 	return "", errUnauthorized
	// }

	// return "viewer", nil
}
