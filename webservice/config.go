package webservice

import (
	"crypto/rand"
	"encoding/base64"
	"log"
	"os"
	"scrmux/consts"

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
	Domain      string `yaml:"domain"`
	IP_Listen   string `yaml:"ip_listen"`
	Port_Listen int    `yaml:"port_listen"`
	TLS         bool   `yaml:"tls"`

	JWTSecret  string   `yaml:"jwt_secret"`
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
		Domain:      "localhost",
		IP_Listen:   "127.0.0.1",
		Port_Listen: 8081,
		JWTSecret:   "",
		TrustedIPs:  []string{"127.0.0.1", "::1"},
		PIN:         "000000",
		MTU:         1400,

		UDP_RANGE_START: 51200,
		UDP_RANGE_END:   51210,
		ICE_SERVERS:     []string{"stun:stun.l.google.com:19302"},
	}

	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			// 首次运行：生成随机密钥并写入 config.yml
			defaultConfig.JWTSecret = GenerateJWTSecret()
			if err := SaveConfig(path, defaultConfig); err != nil {
				log.Printf("Failed to save default config: %v\n", err)
				return defaultConfig, err
			}
			log.Printf("Created default config with generated JWT secret at %s\n", path)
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
