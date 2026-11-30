package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"flag"
	"io/fs"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"scrmux/consts"
	db "scrmux/database"
	"scrmux/webservice"
	"strconv"
	"syscall"

	"github.com/gin-gonic/gin"
)

//go:embed public
var publicFS embed.FS

func main() {
	gin.SetMode(gin.ReleaseMode)

	var DATA_DIR string
	var TLS bool
	var DOMAIN string
	var IP string
	var PORT int
	flag.StringVar(&DATA_DIR, "D", getEnvString("DATA_DIR", "./data"), "directory to store data")
	envTLS, envTLSSet := getEnvBool("TLS")
	flag.BoolVar(&TLS, "tls", envTLS, "enable TLS")
	flag.StringVar(&DOMAIN, "domain", getEnvString("DOMAIN", ""), "Domain name for the server")
	flag.StringVar(&IP, "ip", getEnvString("IP", ""), "IP address to bind the server to")
	flag.IntVar(&PORT, "port", getEnvInt("PORT", 0), "server port")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pub, _ := fs.Sub(publicFS, "public")
	if err := os.MkdirAll(DATA_DIR, 0755); err != nil {
		log.Printf("create data dir failed: %v\n", err)
		return
	}
	config, err := webservice.LoadConfig(filepath.Join(DATA_DIR, "config.yml"))
	if err != nil {
		log.Fatalf("Failed to load config.yml: %v", err)
	}
	consts.DATA_DIR = DATA_DIR

	log.Printf("Loading database from: %s", filepath.Join(DATA_DIR, "scrmux.db"))
	MyDataBase, err := db.InitDB(filepath.Join(DATA_DIR, "scrmux.db"))
	if err != nil {
		log.Fatalf("Failed to initialize database: %v", err)
	}
	consts.DB = MyDataBase

	if IP != "" {
		config.IP_Listen = IP
	}
	if PORT > 0 {
		config.Port_Listen = PORT
	}
	if DOMAIN != "" {
		config.Domain = DOMAIN
	}
	// 判断命令行或环境变量是否显式指定了 TLS
	tlsExplicitlySet := envTLSSet
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "tls" {
			tlsExplicitlySet = true
		}
	})
	if tlsExplicitlySet {
		config.TLS = TLS
	}

	if config.JWTSecret == "" || config.JWTSecret == "change_before_use" {
		log.Fatalln(consts.ColorRed + "JWT secret is not set or is the default value! Please set a proper JWT secret in the config.yml" + consts.ColorReset)
	}

	webMaster := webservice.New(config, pub)
	log.Printf("Data directory: %s", DATA_DIR)
	log.Printf("Listening on %s:%d", config.IP_Listen, config.Port_Listen)
	log.Printf("TLS enabled: %v", config.TLS)
	log.Printf("Trusted IPs: %v", config.TrustedIPs)
	go webMaster.Serve(config.IP_Listen, config.Port_Listen, config.TLS, config.Domain)

	<-ctx.Done()
	log.Println("Closing...")
	webMaster.Close()
	_ = consts.DB.Close()

}

func getEnvBool(key string) (val bool, ok bool) {
	if raw, exists := os.LookupEnv(key); exists && raw != "" {
		if parsed, err := strconv.ParseBool(raw); err == nil {
			return parsed, true
		}
	}
	return false, false
}
func getEnvString(key string, fallback string) string {
	if val, ok := os.LookupEnv(key); ok {
		return val
	}
	return fallback
}
func getEnvInt(key string, fallback int) int {
	if val, ok := os.LookupEnv(key); ok {
		if parsed, err := strconv.Atoi(val); err == nil {
			return parsed
		}
	}
	return fallback
}

func GenerateJWTSecret() string {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		log.Fatalf("Failed to generate JWT secret: %v", err)
	}
	return base64.StdEncoding.EncodeToString(secret)
}
