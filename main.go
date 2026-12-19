package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"scrmux/auth"
	"scrmux/consts"
	db "scrmux/database"
	"scrmux/webservice"
	"strconv"
	"strings"
	"syscall"

	"github.com/gin-gonic/gin"
	"golang.org/x/term"
)

//go:embed public
var publicFS embed.FS

var (
	Version   = "dev"
	Commit    = "none"
	BuildTime = "unknown"
)

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "-v" || os.Args[1] == "--version") {
		fmt.Printf("scrmux %s (commit: %s, built at: %s)\n", Version, Commit, BuildTime)
		return
	}
	consts.VERSION = Version
	consts.COMMIT = Commit
	consts.BUILD_TIME = BuildTime
	gin.SetMode(gin.ReleaseMode)

	var DATA_DIR string
	var TLS bool
	var DOMAIN string
	var LISTEN string
	var resetUsername string

	var demo bool
	// var PORT int
	flag.StringVar(&DATA_DIR, "D", getEnvString("DATA_DIR", "./data"), "directory to store data")
	envTLS, envTLSSet := getEnvBool("TLS")
	flag.BoolVar(&TLS, "tls", envTLS, "enable TLS")
	flag.StringVar(&DOMAIN, "domain", getEnvString("DOMAIN", ""), "Domain name for the server")
	flag.StringVar(&LISTEN, "listen", getEnvString("LISTEN", ""), "IP address to bind the server to")
	flag.StringVar(&resetUsername, "reset-password", "", "reset a user's password and exit")
	// flag.IntVar(&PORT, "port", getEnvInt("PORT", 0), "server port")
	envDemo, envDemoSet := getEnvBool("DEMO")
	flag.BoolVar(&demo, "demo", envDemo, "enable demo mode")
	flag.Parse()

	if envDemoSet {
		demo = envDemo
	}

	if demo {
		consts.DEMO_MODE = true
		log.Println("Running in demo mode")
	}

	resetRequested := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "reset-password" {
			resetRequested = true
		}
	})
	if resetRequested {
		if err := resetPassword(DATA_DIR, resetUsername, os.Stdout); err != nil {
			log.Fatalf("Password reset failed: %v", err)
		}
		return
	}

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

	if LISTEN != "" {
		config.Listen = LISTEN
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
		fatalWithPause("JWT secret is not set or is the default value! Please set a proper JWT secret in the config.yml")
	}
	if !config.DisableMCP && (config.MCPSecret == "" || config.MCPSecret == "change_before_use") {
		fatalWithPause("MCP secret is not set or is the default value! Please set a proper MCP secret in the config.yml")
	}

	webMaster := webservice.New(config, pub)
	log.Printf("Data directory: %s", DATA_DIR)
	log.Printf("Listening on %s", config.Listen)
	log.Printf("TLS enabled: %v", config.TLS)
	log.Printf("Trusted IPs: %v", config.TrustedIPs)
	go webMaster.Serve(config.Listen, config.TLS, config.Domain)

	<-ctx.Done()
	log.Println("Closing...")
	webMaster.Close()
	_ = consts.DB.Close()

}

func resetPassword(dataDir, username string, output io.Writer) error {
	if strings.TrimSpace(username) == "" {
		return fmt.Errorf("username must not be empty")
	}
	dbPath := filepath.Join(dataDir, "scrmux.db")
	info, err := os.Stat(dbPath)
	if err != nil {
		return fmt.Errorf("access database: %w", err)
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("database path is not a regular file")
	}
	database, err := db.InitDB(dbPath)
	if err != nil {
		return fmt.Errorf("initialize database: %w", err)
	}
	defer database.Close()

	random := make([]byte, 24)
	if _, err := rand.Read(random); err != nil {
		return fmt.Errorf("generate password: %w", err)
	}
	password := base64.RawURLEncoding.EncodeToString(random)
	if err := auth.ResetPassword(database, username, password); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(output, "New password for %q: %s\n", username, password); err != nil {
		return fmt.Errorf("write new password: %w", err)
	}
	return nil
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

func fatalWithPause(message string) {
	log.Println(consts.ColorRed + message + consts.ColorReset)
	waitAnyKey()
	os.Exit(1)
}

func waitAnyKey() {
	fd := int(os.Stdin.Fd())
	if !term.IsTerminal(fd) {
		return // 非交互式终端（如重定向、后台服务）直接跳过
	}
	fmt.Print("Press any key to continue...\r\n")
	oldState, err := term.MakeRaw(fd)
	if err != nil {
		return
	}
	defer term.Restore(fd, oldState)

	var buf [1]byte
	_, _ = os.Stdin.Read(buf[:])
	fmt.Println()
}
