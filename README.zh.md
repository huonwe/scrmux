<h1 align="center">
  <img src="public/static/favicon/logo.svg" alt="scrmux logo" width="120" />
  <br />
  Scrmux
</h1>
<p align="center">
  <a href="https://github.com/huonwe/scrmux/releases"><img src="https://img.shields.io/github/v/release/huonwe/scrmux?color=blue" alt="GitHub Release"></a>
  <a href="https://hub.docker.com/r/dukihiroi/webscreen"><img src="https://img.shields.io/docker/pulls/dukihiroi/webscreen?logo=docker&label=Docker%20Pulls" alt="Docker Pulls"></a>
  <a href="https://github.com/huonwe/scrmux/commits/main"><img src="https://img.shields.io/github/last-commit/huonwe/scrmux" alt="Last Commit"></a>
  <a href="https://www.gnu.org/licenses/agpl-3.0"><img src="https://img.shields.io/badge/License-AGPL_v3-purple" alt="License: AGPL v3"></a>
  <img src="https://img.shields.io/badge/Deployment-Single_Binary-00ADD8?logo=go&logoColor=white" alt="Single Binary">
  <img src="https://img.shields.io/badge/Arch-amd64%20%7C%20arm64-success" alt="Architectures">
  <img src="https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS%20%7C%20Termux-lightgrey" alt="Platforms">
  <img src="https://img.shields.io/badge/MCP-Streamable_HTTP-8A2BE2" alt="MCP Ready">
  <img src="https://img.shields.io/badge/AI-WebSR%20%2B%20ONNX%20OCR%20%2B%20LLM-ff69b4" alt="AI Enhanced">
</p>


> **面向所有屏幕的统一、零客户端串流中心——专为人类与 AI 智能体打造。**

Scrmux 将你的实体 Android 设备、Redroid 云手机、Sunshine/Wolf 游戏主机、无头 Linux 桌面以及 RK3588 HDMI 采集画面汇集到一个现代化的 Web 控制台中。它以单二进制文件形态打造，兼顾低延迟与易用性，不仅在浏览器中提供原生级的操控体验，还为自主智能体提供原生 MCP（Model Context Protocol）接口——并内置客户端 AI 超分辨率、LLM 翻译以及通行密钥（Passkey）安全认证。

> [!NOTE]
> 为获得最佳性能与兼容性，强烈推荐使用 Chrome 或**基于 Chromium 内核**的浏览器。

> [!NOTE]
> ## MCP 使用提示（使用 MCP 功能前请先阅读）
> ### MCP 功能需要使用 `ffmpeg`。
> - Windows：`winget install Gyan.FFmpeg`
> - Linux：`sudo apt install ffmpeg`
> ### 接口地址为 `/mcp`（Streamable HTTP）。请在请求头中添加 `Authorization=Bearer <mcp_secret>`。可在 `./data/config.yml` 中查看 `mcp_secret`，如果未找到该配置项，请手动添加。
> ### 如果使用在线 LLM API 提供商，请注意保护你的隐私数据。
> ### 如果你在 MCP 智能体之前先连接设备，请勿将视频码率或分辨率设置过高，也不要使用非 H.264 编码器。
> - **建议先让 MCP 智能体启动设备的 `master session`（主会话），然后你再加入串流。** 任务完成后，请记得让智能体关闭会话。
> - 设备的首个会话称为 `master session`（主会话）。当主会话关闭时，所有其他会话也会随之关闭。远程串流参数取决于主会话的配置。

[English](./README.md) • [日本語](./README.jp.md)

[在线演示](https://demo.scrmux.dev)

---

<img width="1920" height="1080" alt="heart" src="https://github.com/user-attachments/assets/72c039e4-8a2c-48f2-ba52-33232c66ed8a" />


## ⚡ 为什么选择 scrmux？

- 🤖 **原生支持 MCP**：为智能体时代而生——通过原生视觉采集与输入控制，让每一台已连接的手机或桌面成为 LLM 的实时操作环境（需要外部 `ffmpeg` 软件包）。
- 🏹 **限权屏幕共享**：一键将屏幕分享给好友。支持自定义控制权限与限时访问——一旦你的串流会话结束，分享链接将自动失效。
- 🔍 **客户端 WebSR 超分辨率**：直接在浏览器中通过 WebGPU/WebGL 着色器对低清串流进行超分增强——在带宽受限的网络下或游玩老游戏时，无需额外消耗服务器 GPU 即可获得清晰文字与锐利画面。
- 🌐 **即时 LLM OCR 翻译**：正在玩未汉化的游戏或观看外语直播？框选屏幕上的任意区域，即可通过你偏好的 LLM 接口实时提取并翻译文字。
- 📁 **Android 双向文件传输**：将文件直接拖放到远程屏幕上即可保存至 `/sdcard/Download`（`.apk` 文件会自动安装）。你也可以使用侧边栏的文件浏览器浏览并下载 Android 设备中的文件。
- 🧩 **[社区插件商店](https://github.com/scrmux/scrmux-plugins)**：通过一键安装、热插拔的扩展定制每次会话——在透明的权限沙箱保护下安装额外插件，或使用 `@scrmux/sdk` 开发并实时热重载你自己的插件。

## ✨ 支持的后端与能力

| 后端 | 视频与音频 | 输入与控制 | 附加特性 |
| :--- | :--- | :--- | :--- |
| **Android (`scrcpy`)** | 低延迟 H.264 / H.265 + 音频 | 多点触控（支持压感）、UHID 鼠标 / 键盘 / 手柄 | 双向文件传输、剪贴板同步、Web 终端 |
| **GameStream (`Sunshine` / `Wolf`)** | 低延迟 H.264 / H.265 + 音频 | 鼠标、键盘、触控、手柄 | AV1 需要宿主机和浏览器同时支持 |
| **VNC** | H.264 / H.265 视频 | 鼠标、键盘 | - |
| **Linux (`Xvfb` / `Xorg` / `Sway`)** | H.264 / H.265（在 Xorg/Sway 下支持 GPU 加速） | 鼠标、键盘、触控（`uinput` / `seatd`） | 尚待维护 |
| **RK3588 (`rk3588-hdmirx`)** | 通过 RKMPP 硬件编码采集 HDMI 输入 | 仅查看 | 已在 OrangePi 5 Plus Armbian 厂商内核上测试 |


<details>
<summary><b>📦 快速开始（Docker）</b></summary>

```yaml
services:
  scrmux:
    image: dukihiroi/scrmux:latest
    container_name: scrmux
    network_mode: host
    restart: unless-stopped
    devices:
      - /dev/dri:/dev/dri
    volumes:
      - ./data:/scrmux/data
    environment:
      - TLS=true
      - LISTEN=0.0.0.0:8081
```

你也可以在 `data/config.yml` 中修改或添加配置项。
</details>


在串流视图中，统计按钮可切换一个大约每秒更新一次的信息浮层。它会显示源分辨率，以及开启超分辨率时的输出画布尺寸与已完成渲染帧率（FPS），同时显示视频负载码率与解码帧率（这两个帧率均非显示器刷新率）。在浏览器支持的情况下，WebRTC 还会显示 RTT、RTP 丢包率与抖动；WebSocket 则会显示其解码器队列、自开启浮层以来的客户端跳帧数，以及浏览器到 scrmux 控制连接的应用层 RTT（并非到远程设备的延迟）。不可用的数值显示为 `—`。

要在 GameStream 中使用 AV1，请在对应设备的视频编解码器设置中选择它。宿主机必须声明支持 AV1 Main 8-bit，且浏览器必须在所选的 WebRTC 或 WebSocket 传输方式下支持 AV1。

## 🛠️ 前置条件

scrmux 采用三层架构：**浏览器（查看端）** ↔ **scrmux 服务端（中继/宿主机）** ↔ **目标设备（被控端）**。

### 1. 浏览器端（客户端）
- **现代 Web 浏览器**：支持 **WebCodecs** 硬件解码的 Chrome、Edge、Safari 或 Firefox。
- **HTTPS 环境** *（推荐）*：如需使用 **WebSR 超分辨率**、**剪贴板同步**或 **WebSocket** 串流模式，则必须使用 HTTPS。


### 2. 服务端（运行 scrmux 的机器）
根据你计划托管的后端类型，在服务器（Linux、Windows、macOS、Docker 或 Termux）上准备相应环境：

适用于所有目标：如需使用 `mcp`，均需要安装 `ffmpeg`。

| 目标后端 | 服务端依赖要求 |
| :--- | :--- |
| **GameStream (`Sunshine` / `Wolf`)、VNC** | `ffmpeg` |
| **Android (`scrcpy`)** | `PATH` 中包含 `adb`（`android-tools`）。*（如缺失，scrmux 会尝试自动下载。）* 没有 Opus 编码器的设备还需要在 `PATH` 中安装支持 AAC 解码和 `libopus` 编码的 `ffmpeg`；否则音频将被禁用。AAC 回退方案支持 48 kHz 立体声 AAC-LC。 |
| **Linux 虚拟桌面** | `xvfb`、`ffmpeg`、`xfce4`、`sway`、`wf-recorder` 和 `seatd`（以及用于鼠标/键盘注入的 `uinput` 权限）。 |
| **RK3588 HDMI 输入** | 启用了 `rk3588-hdmirx` 的 Armbian/厂商内核、支持 RKMPP 的 FFmpeg（例如 `/usr/lib/jellyfin-ffmpeg/ffmpeg`）、`v4l-utils`，以及执行 `sudo chmod 666 /dev/mpp_service`。 |

<details>
<summary><b>📦 Linux 服务器快速安装与运行（Debian / Ubuntu）</b></summary>

```bash
# 1. 安装 Android 串流的最小依赖：
sudo apt update && sudo apt install -y adb ffmpeg

# 可选：安装 Linux 无头虚拟桌面（Xorg / Sway）所需依赖：
# sudo apt install -y xvfb ffmpeg xfce4 sway wf-recorder seatd

# 2. 下载最新的 scrmux 二进制文件（amd64）及默认配置：
mkdir -p scrmux/data && cd scrmux
curl -fL https://github.com/scrmux/scrmux/releases/latest/download/scrmux-linux-amd64 -o scrmux
curl -fsSL https://raw.githubusercontent.com/huonwe/scrmux/main/config.yml -o ./data/config.yml
chmod +x scrmux

# 3. 启动 scrmux 并启用 TLS（访问 https://<你的IP>:8081）：
./scrmux --tls
```

Linux 桌面后端注意事项：
- Xorg 模式可能需要以 root 身份运行 scrmux。
- Sway 模式依赖 `wf-recorder` 进行屏幕采集。
- 输入透传（键盘/鼠标）需要加载 `uinput` 内核模块并配置正确的 `seatd` 权限。
</details>

### 3. 目标设备端（被控设备）
Android 设备：手机上无需安装任何应用。只需开启「开发者选项」→「USB 调试」或「无线调试」（支持配对码）。

控制台直接从 ADB 读取 Android 设备，不区分传输方式。此前保存的设备在被移除前会一直以离线状态显示在列表中；如果 ADB 仍能检测到该设备，刷新后会重新出现。

设备标识、显示名称和连接地址存储在 SQLite 中；升级时会保留现有的 UUID。设备可用性与 ADB 状态会在刷新设备列表时实时检查，不会被持久化存储。已保存的 GameStream 宿主机（包括手动配对的宿主机）会通过 HTTP `/serverinfo` 进行检测；若探测失败但无法确认其处于离线状态，则会显示为未知（unknown）。本地保存的配对凭据并不保证宿主机仍然接受该凭据。

设备支持存储 IPv4 和 IPv6 地址。GameStream 仅在同一 mDNS 服务广播时才会关联一对地址；已存在的独立记录和 UUID 不会被合并。串流时会优先使用最初配对的地址，凭据按地址分别存储；可用性检测会同时检查两个地址。Android 设备仍以 ADB 序列号作为唯一标识，而非设备名称。

PC / 云游戏宿主机：必须已安装并运行 Sunshine 或 Wolf。

要配对 GameStream 宿主机，请在控制台中选择 **GameStream Pair** 并点击发现的宿主机，或展开手动输入区域填写其地址和端口（默认为 47989）。在控制台等待配对完成期间，于宿主机端输入显示的四位 PIN 码即可。

HDMI 信号源（适用于 RK3588）：连接到开发板 HDMI-in 接口的任意标准 HDMI 输出设备（PC、游戏机、相机等）。

### 账户与通行密钥（Passkeys）

点击控制台中的账户图标，即可添加或删除通行密钥、修改密码，以及启用或禁用密码登录。通行密钥需要受浏览器信任的 HTTPS 域名以及兼容 WebAuthn 的浏览器，且会与创建时的域名绑定。选择通行密钥登录前，请先输入管理员用户名。

禁用密码登录前，请先为当前域名注册一个通行密钥。在禁用密码登录的状态下，无法删除最后一个通行密钥。修改或禁用密码不会吊销现有会话，也不会禁用受信任 IP 的 PIN 登录。请妥善保管 SQLite 数据库和可用的通行密钥；更换域名之前，请先启用密码登录，以便在新域名上登录并添加通行密钥。

如果忘记密码，请运行 `./scrmux -D ./data --reset-password <username>`。该命令会重置指定用户的密码、启用密码登录、吊销其现有的账户令牌、一次性打印一个随机密码，然后退出且不启动服务。请注意保护终端输出内容。PIN 令牌不与单个用户绑定，因此不会被吊销；现有的串流连接也不会被立即断开。

## 🚀 使用方法

### 方式 1：使用预编译二进制文件

前往 [Releases](https://github.com/huonwe/scrmux/releases) 页面下载最新的二进制文件。

然后执行：
```bash
mkdir ./data
curl -fsSL [https://raw.githubusercontent.com/huonwe/scrmux/main/config.yml](https://raw.githubusercontent.com/huonwe/scrmux/main/config.yml) -o ./data/config.yml
# 你可能需要在此修改部分配置。
```

```bash
# 配对并连接 Android 设备
adb pair <你的 Android 设备 IP>
adb connect <你的 Android 设备 IP>

./scrmux --tls
```

然后在浏览器中打开：`https://<ip_listen>:<port_listen>`

### 方式 2：从源码构建

通常只需运行 `make` 即可完成构建。

> **Termux 注意事项**：如果在 Termux 上进行原生构建，必须运行 `go build -ldflags "-checklinkname=0"`。

```bash
git clone [https://github.com/huonwe/scrmux.git](https://github.com/huonwe/scrmux.git)
cd scrmux
make
```

### 方式 3：Docker

```yaml
services:
  scrmux:
    image: dukihiroi/scrmux:latest
    container_name: scrmux
    network_mode: host
    restart: unless-stopped
    devices:
      - /dev/dri:/dev/dri
    volumes:
      - ./data:/scrmux/data
    environment:
      - TLS=true
      - LISTEN=0.0.0.0:8081

```

你也可以在 `data/config.yml` 中修改或添加以下选项：
- `listen`：字符串类型。服务器监听的 IP 地址与端口，默认为 `127.0.0.1:8081`。
- `tls`：布尔类型。是否启用内置 TLS。
- `domain`：字符串类型。需要包含在 TLS 证书中的域名。
- `jwt_secret`：字符串类型。
- `mcp_secret`：高强度的私密令牌，所有 `/mcp` 请求都必须通过 `Authorization: Bearer <mcp_secret>` 携带该令牌。新生成的配置会自动包含一个随机令牌；现有配置请手动设置。如果为空，MCP 将不可用。通过网络访问时请使用 HTTPS。
- `disable_mcp`：布尔类型。是否禁用 `/mcp`。
- `trusted_ips`：字符串列表。来自这些 IP 的访问可以使用 PIN 解锁。
- `pin`：字符串类型。必须为 6 位数字。
- `mtu`：整数类型。
- `udp_range_start`：整数类型。
- `udp_range_end`：整数类型。
- `ice_servers`：字符串列表。

命令行参数和环境变量的值将覆盖 `config.yml` 中的配置。

#### Android 配对

在 **Android** 分组中，选择 **Pair**（配对），并保持手机停留在**「使用配对码配对设备」**界面。选择自动发现的配对服务并输入六位配对码，或者展开手动输入区域填写信息。配对完成后，关闭弹窗并选择 **Connect paired device**（连接已配对设备），选择发现的连接服务或手动输入其地址。发现连接服务并不代表设备已完成配对，且连接端口可能与配对端口不同。

与在线 `adb devices` 条目匹配的连接服务会标记为 **Connected**（已连接）并排在列表末尾。刷新列表可更新其状态。

如果未发现配对服务，请使用手机上的**「无线调试 → 使用二维码配对设备」**扫描显示的二维码。服务端会自动发现手机并完成配对；二维码在两分钟后过期，过期后请刷新。二维码配对要求网络支持 mDNS 服务发现。

Android 和 GameStream 服务发现会通过 IPv4 和 IPv6 查询支持组播的网络接口。链路本地（Link-local）IPv6 地址会包含接口区域标识（zone）。

同一 Android mDNS 服务广播的多个地址会合并显示在一起。配对与连接时会优先尝试 IPv4，再回退到 IPv6；配对仅在发生传输错误时回退，配对码错误等情况不会触发回退。手动输入时仅会使用所填写的地址。主设备列表仍以 ADB 序列号标识设备，不会合并已有记录。

---

## 🤝 致谢

本项目基于并集成了多个开源项目、模型与运行时：

- **[scrcpy](https://github.com/Genymobile/scrcpy)** — 用于 Android 屏幕采集与设备控制的预编译 `scrcpy-server` 二进制文件。
- **[Pion WebRTC](https://github.com/pion/webrtc)** — 纯 Go 实现的 WebRTC API，驱动实时音视频与数据传输。
- **[WebSR](https://github.com/sb2702/websr)** — 超分辨率着色器/推理实现及预训练模型权重。
- **[Anime4K](https://github.com/bloc97/anime4k)** — 超分辨率预训练模型权重。
- **[PaddleOCR (PP-OCR)](https://github.com/PaddlePaddle/PaddleOCR)** — 预训练文本检测与识别模型（由客户端在运行时从 Hugging Face 动态获取）。

## 📄 许可证

本项目采用 **GNU Affero General Public License v3.0** 或更高版本（`AGPL-3.0-or-later`）开源协议授权——详情请参阅 [LICENSE](LICENSE) 文件。