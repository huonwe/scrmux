package webservice

import (
	"errors"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"scrmux/auth"
	"scrmux/consts"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

type CustomClaims = auth.Claims

func (wm *WebMaster) GenerateTokenForPIN() (string, error) {
	// 设置 Token 有效期
	expirationTime := time.Now().Add(72 * time.Hour)

	claims := &CustomClaims{
		Role:        "admin",
		Username:    "PIN",
		LoginMethod: "pin",
		// RegisteredClaims: jwt.RegisteredClaims{
		IssuedAt:  jwt.NewNumericDate(time.Now()),
		ExpiresAt: jwt.NewNumericDate(expirationTime),
		Issuer:    "scrmux",
		// },
	}

	// 使用 HS256 算法进行签名
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	tokenString, err := token.SignedString(wm.jwtSecret)
	return tokenString, err
}

// ---------------------------------------------------------
// 中间件：JWT 认证拦截器
// ---------------------------------------------------------
func (wm *WebMaster) HybridAuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		if wm.isPublicAuthPath(c.Request.URL.Path) {
			c.Next()
			return
		}

		if consts.DEMO_MODE {
			c.Set("userid", "demo")
			c.Set("username", "demo")
			c.Set("role", "admin")
			c.Set("login_method", "demo")
			c.Next()
			return
		}

		var tokenString string

		// 1. 优先尝试从 Cookie 取
		tokenString, _ = c.Cookie("auth_token")

		// 2. 如果 Cookie 没有，尝试从 Header 取
		if tokenString == "" {
			authHeader := c.GetHeader("Authorization")
			if len(authHeader) > 7 && authHeader[:7] == "Bearer " {
				tokenString = authHeader[7:]
			}
		}

		// 3. 都没有，或者验证失败
		claims, err := auth.ParseToken(consts.DB, wm.jwtSecret, tokenString)
		if err != nil && !errors.Is(err, auth.ErrInvalidToken) {
			log.Printf("token validation failed: %v", err)
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "Authentication check failed"})
			return
		}
		if err != nil || claims.Role != "admin" {
			accept := c.GetHeader("Accept")
			if strings.Contains(accept, "text/html") {
				if wm.pin != "" && wm.isTrustedIP(c.ClientIP()) {
					c.Redirect(http.StatusFound, "/unlock")
				} else {
					c.Redirect(http.StatusFound, "/login")
				}
			} else {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			}
			return
		}
		c.Set("userid", strconv.Itoa(claims.ID))
		c.Set("username", claims.Username)
		c.Set("role", claims.Role)
		c.Set("login_method", claims.LoginMethod)

		c.Next()
	}
}
func (wm *WebMaster) isPublicAuthPath(path string) bool {
	switch path {
	case "/unlock", "/api/unlock", "/login", "/api/login", "/setup", "/api/setup":
		return true
	}
	return strings.HasPrefix(path, "/static/")
}

func (wm *WebMaster) isTrustedIP(ip string) bool {
	host := net.ParseIP(ip)
	if host == nil {
		return false
	}
	for _, source := range wm.trustedIPs {
		source = strings.TrimSpace(source)
		if source == "" {
			continue
		}
		if _, network, err := net.ParseCIDR(source); err == nil {
			if network.Contains(host) {
				return true
			}
			continue
		}
		if trusted := net.ParseIP(source); trusted != nil && trusted.Equal(host) {
			return true
		}
	}
	return false
}
