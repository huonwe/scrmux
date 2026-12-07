.PHONY: all build-LinuxRecorder build-main clean ci

# --- 变量定义 ---
PATH := /usr/local/go/bin:$(PATH)
GOOS ?= $(shell go env GOOS)
GOARCH ?= $(shell go env GOARCH)

EXE :=
ifeq ($(GOOS),windows)
	EXE := .exe
endif

# --- 版本信息自动获取 (支持外部传入覆盖) ---
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo "dev")
COMMIT  ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo "none")
BUILD_TIME := $(shell date -u '+%Y-%m-%dT%H:%M:%SZ')

# --- 链接参数配置 ---
LDFLAGS := -s -w \
	-X 'main.Version=$(VERSION)' \
	-X 'main.Commit=$(COMMIT)' \
	-X 'main.BuildTime=$(BUILD_TIME)'

ifeq ($(GOOS),android)
	LDFLAGS += -checklinkname=0
endif

# --- 路径配置 ---
RECORDER_DIR := sdriver/linux/bin
RECORDER_BIN := recorder
RECORDER_OUT := $(RECORDER_DIR)/$(RECORDER_BIN)

DIST_DIR ?= dist
SUFFIX ?= -$(GOOS)-$(GOARCH)
MAIN_OUT := $(DIST_DIR)/scrmux$(SUFFIX)$(EXE)

# --- 构建目标 ---
all: build-main

ci: all

build-main:
	@echo ">> [2/2] Building Main App ($(VERSION)) for $(GOOS)/$(GOARCH)..."
	@echo "   Output: $(MAIN_OUT)"
	@mkdir -p $(dir $(MAIN_OUT))
	go build -v -ldflags "$(LDFLAGS)" -o "$(MAIN_OUT)" .

clean:
	rm -f scrmux* $(RECORDER_DIR)/*
	rm -rf dist