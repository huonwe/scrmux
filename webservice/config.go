package webservice

import (
	"crypto/rand"
	"encoding/base64"
	"log"
	"net"
	"os"
	"scrmux/consts"
	"strconv"

	"github.com/goccy/go-yaml"
)

func GenerateJWTSecret() string {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		log.Fatalf("Failed to generate JWT secret: %v", err)
	}
	return base64.StdEncoding.EncodeToString(secret)
}

type WebMasterConfig struct {
	Listen string `yaml:"listen"`

	TLS    bool   `yaml:"tls"`
	Domain string `yaml:"domain"`

	JWTSecret  string   `yaml:"jwt_secret"`
	MCPSecret  string   `yaml:"mcp_secret"`
	DisableMCP bool     `yaml:"disable_mcp"`
	TrustedIPs []string `yaml:"trusted_ips"`
	PIN        string   `yaml:"pin"`
	MTU        uint16   `yaml:"mtu"`

	UDP_RANGE_START uint16   `yaml:"udp_range_start"`
	UDP_RANGE_END   uint16   `yaml:"udp_range_end"`
	ICE_SERVERS     []string `yaml:"ice_servers"`
}

// LoadConfig 首次创建配置时直接生成随机密钥并保存
func LoadConfig(path string) (WebMasterConfig, error) {
	defaultConfig := WebMasterConfig{
		Domain:     "localhost",
		Listen:     "127.0.0.1:8081",
		TLS:        false,
		JWTSecret:  "",
		MCPSecret:  "",
		DisableMCP: false,
		TrustedIPs: []string{"127.0.0.1", "::1"},
		PIN:        "000000",
		MTU:        1400,

		UDP_RANGE_START: 51200,
		UDP_RANGE_END:   51210,
		ICE_SERVERS:     []string{"stun:stun.l.google.com:19302"},
	}

	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			// 首次运行：生成随机密钥并写入 config.yml
			defaultConfig.JWTSecret = GenerateJWTSecret()
			defaultConfig.MCPSecret = GenerateJWTSecret()
			if err := SaveConfig(path, defaultConfig); err != nil {
				log.Printf("Failed to save default config: %v\n", err)
				return defaultConfig, err
			}
			log.Printf("Created default config with generated JWT and MCP secrets at %s\n", path)
			consts.UDP_RANGE_START = defaultConfig.UDP_RANGE_START
			consts.UDP_RANGE_END = defaultConfig.UDP_RANGE_END
			consts.ICE_SERVERS = defaultConfig.ICE_SERVERS
			return defaultConfig, nil
		}
		return defaultConfig, err
	}

	userConfig := defaultConfig
	if err := yaml.Unmarshal(data, &userConfig); err != nil {
		return defaultConfig, err
	}

	type deprecatedKeys struct {
		ListenIP   string `yaml:"ip_listen"`
		ListenPort int    `yaml:"port_listen"`
	}

	var depKeys deprecatedKeys
	if err := yaml.Unmarshal(data, &depKeys); err == nil {
		if depKeys.ListenIP != "" || depKeys.ListenPort != 0 {
			userConfig.Listen = net.JoinHostPort(depKeys.ListenIP, strconv.Itoa(depKeys.ListenPort))
			log.Printf("Deprecated keys: ip_listen=%s, port_listen=%d", depKeys.ListenIP, depKeys.ListenPort)
			log.Println("Changed to listen=", userConfig.Listen)
			err := SaveConfig(path, userConfig)
			if err != nil {
				log.Printf("Failed to immigrate config for deprecated keys: %v\n", err)
			}
		}
	}

	consts.UDP_RANGE_START = userConfig.UDP_RANGE_START
	consts.UDP_RANGE_END = userConfig.UDP_RANGE_END
	consts.ICE_SERVERS = userConfig.ICE_SERVERS
	log.Printf("Loaded user config from %s", path) // 不要直接打印 userConfig 结构体，避免泄露 JWTSecret 和 PIN
	return userConfig, nil
}

func SaveConfig(path string, config WebMasterConfig) error {
	data, err := yaml.Marshal(config)
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0600)
}
