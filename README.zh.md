**将任意浏览器变成 AI 增强的通用远程屏幕。**

通过单个自托管 Go 二进制文件串流 **Android**、**GameStream (Sunshine/Wolf)**、**Linux 桌面** 以及 **RK3588 HDMI-in** —— 内置客户端 **WebSR 超分辨率（Anime4K 模型）** 和 **LLM OCR 实时翻译** 加持。

> [!NOTE]
> **项目更名**：**Webscreen** 现已更名为 **Scrmux**（Unified Web Screen Multiplexer，统一网页屏幕多路复用器）。
> 原有的 GitHub 链接将自动重定向。请将您的 CLI 命令、配置文件路径以及 Docker 镜像引用更新为 `scrmux`。

[English](./README.md) • [日本語](./README.jp.md)

---

## ⚡ 为什么选择 scrmux？

大多数远程串流工具迫使你在多个应用之间来回切换、忍受低码率下的模糊画质，或者手动截图翻译外语文本。**Scrmux 将所有功能整合进一个轻量级的 Web 界面中：**

* 🔍 **客户端 WebSR 超分辨率**：直接利用浏览器的 WebGPU/WebGL 着色器对低码率画面进行实时超分 —— 无需消耗额外的服务端 GPU 算力，即可在受限网络下获得锐利的文字和清晰的游戏画面。
* 🌐 **即时 LLM OCR 翻译**：正在玩未汉化的外语游戏或观看外语直播？只需在屏幕上框选任意区域，即可通过你偏好的 LLM 接口实时提取并翻译文本。
* 🧩 **全能串流中枢**：在一个统一的仪表盘中管理物理 Android 手机、**Redroid** 云手机、**Sunshine/Wolf** 游戏主机、无头 **Linux** 桌面以及 **RK3588 HDMI-in** 采集画面。
* 🚀 **客户端零安装**：原生支持 Linux、Windows、macOS、Docker 和 **Android Termux**（`amd64` & `arm64`）。通过任意现代浏览器使用 WebRTC 或 WebSocket 即可访问，无需安装任何客户端 App。

## 🎯 适用人群

* **NAS 与 Homelab 玩家**：在 Unraid、TrueNAS 或 fnOS 上通过单个容器托管 Redroid 云手机、Linux 工作区以及 Wolf 游戏串流。
* **游戏玩家与直播观众**：在电脑或平板浏览器上畅玩外语游戏或手游，享受实时 AI 翻译与画质超分增强。
* **单板机（SBC）与硬件折腾玩家**：直接将 OrangePi 5 Plus（`rk3588-hdmirx`）硬件编码的 H.264/H.265 视频流推送到任意浏览器。

## ✨ 支持的后端与功能特性

| 后端 | 音视频支持 | 输入与控制 | 附加特性 |
| --- | --- | --- | --- |
| **Android (`scrcpy`)** | 低延迟 H.264 / H.265 + 音频 | 多点触控（支持压感）、UHID 鼠标 / 键盘 / 手柄 | 无线 ADB 配对、剪贴板同步、完美支持 Redroid |
| **GameStream (`Sunshine` / `Wolf`)** | 低延迟 H.264 / H.265 + 音频 | 鼠标、键盘、触控、手柄 | 完整桌面与云游戏支持 |
| **Linux (`Xvfb` / `Xorg` / `Sway`)** | H.264 / H.265（Xorg/Sway 支持 GPU 硬件加速） | 鼠标、键盘、触控（`uinput` / `seatd`） | 无头（Headless）虚拟桌面 |
| **RK3588 (`rk3588-hdmirx`)** | 通过 RKMPP 硬件编码采集 HDMI-in | 仅观看 | 已在 OrangePi 5 Plus Armbian 厂商内核上测试通过 |

串流页面的统计按钮可开关浮层，约每秒更新一次。浮层分别显示源分辨率和启用时超分输出画布的尺寸及完成渲染帧率，以及视频载荷码率和解码帧率（两种帧率均不是屏幕显示帧率）。WebRTC 在浏览器支持时还显示 RTT、RTP 丢包率及抖动；WebSocket 显示解码队列、开启浮层以来客户端跳过的包数，以及浏览器到 scrmux 控制连接的应用层 RTT（不是到远端设备的 RTT）。不可用的值显示为 `—`。

## 🛠️ 环境准备

scrmux 采用三层架构：**浏览器（观看端）** ↔ **scrmux 服务端（中继/宿主机）** ↔ **目标设备（受控端）**。

### 1. 浏览器端（客户端）

* **现代 Web 浏览器**：支持 **WebRTC** 硬件解码（**H.264 High Profile** 或 **H.265 Main Profile**）的 Chrome、Edge、Safari 或 Firefox。
* **HTTPS 环境** *（推荐）*：如需使用 **WebSR 超分辨率**、**剪贴板同步** 或 **WebSocket** 串流模式，则必须启用 HTTPS。

---

### 2. 服务端（运行 scrmux 的机器）

根据你计划托管的后端类型，在服务器（Linux、Windows、macOS、Docker 或 Termux）上准备相应的运行环境：

| 目标后端 | 服务端依赖要求 |
| --- | --- |
| **GameStream (`Sunshine` / `Wolf`)** | **零额外依赖** —— 单个 scrmux 二进制文件开箱即用。 |
| **Android (`scrcpy`)** | 环境变量 `PATH` 中包含 `adb`（`android-tools`）。*（若未安装，scrmux 会尝试自动下载。）* |
| **Linux 虚拟桌面** | `xvfb`、`ffmpeg`、`xfce4`、`sway`、`wf-recorder` 和 `seatd`（以及用于鼠标/键盘注入的 `uinput` 权限）。 |
| **RK3588 HDMI-in** | 启用了 `rk3588-hdmirx` 的 Armbian/厂商内核、支持 RKMPP 的 FFmpeg（例如 `/usr/lib/jellyfin-ffmpeg/ffmpeg`）、`v4l-utils`，以及执行 `sudo chmod 666 /dev/mpp_service`。 |

```bash
# 1. 安装 Android 串流所需的最小依赖：
sudo apt update && sudo apt install -y adb

# 可选：安装 Linux 无头虚拟桌面 (Xorg / Sway) 所需依赖：
# sudo apt install -y xvfb ffmpeg xfce4 sway wf-recorder seatd

# 2. 下载最新的 scrmux 二进制文件 (amd64) 和默认配置文件：
mkdir -p scrmux/data && cd scrmux
curl -fL https://github.com/huonwe/scrmux/releases/latest/download/scrmux-linux-amd64 -o scrmux
curl -fsSL https://raw.githubusercontent.com/huonwe/scrmux/main/config.yml -o ./data/config.yml
chmod +x scrmux

# 3. 启动 scrmux 并开启 TLS（随后访问 https://<你的IP>:8081）：
./scrmux --tls

```

Linux 桌面后端注意事项：

* Xorg 模式可能需要以 root 权限运行 scrmux。
* Sway 模式依赖 wf-recorder 进行屏幕录制采集。
* 输入穿透（键盘/鼠标）需要加载 uinput 内核模块并配置正确的 seatd 权限。

### 3. 目标设备端（受控设备）

Android 设备：手机端无需安装任何 App，只需开启“开发者选项” → “USB 调试”或“无线调试”（支持配对码连接）。

Android 串流界面的文件按钮可浏览设备文件系统（默认 `/sdcard`），点击文件下载；可访问的路径由设备的 ADB shell 权限决定，只有设备主会话所属用户可以使用。下载时服务端会先将文件暂存到系统临时目录，浏览器也会缓存下载内容，因此大文件需要足够的服务端临时磁盘空间和浏览器资源。

控制台直接读取 ADB 设备列表，不区分连接方式。已保存但不在 ADB 列表中的设备会显示为离线，可手动移除；仍被 ADB 报告的设备在刷新后会重新出现。

设备身份、显示名称和连接地址保存在 SQLite 中，升级时保留原 UUID。在线状态和 ADB 状态仅在刷新设备列表时检查，不写入数据库。GameStream 主机（包括手动配对的主机）通过 HTTP `/serverinfo` 检查；无法确定离线的探测错误显示为状态未知。本地存在配对凭据不保证主机仍认可该凭据。

设备可记录 IPv4 和 IPv6 地址。GameStream 发现结果仅在同一 mDNS 服务明确提供一对地址时关联；已有的独立记录及其 UUID 不会自动合并。串流优先使用原有已配对地址，配对凭据按地址分别保存；在线状态检查会尝试两个地址。Android 仍按 ADB serial 识别，不能仅凭名称合并。

PC / 云游戏主机：必须安装并运行 Sunshine 或 Wolf。

配对 GameStream 主机时，在控制台点击 **GameStream 配对**，选择发现的主机，或展开手动输入区域并输入地址和端口（默认 47989），然后在主机端输入页面显示的四位 PIN 码，等待配对完成。

HDMI 信号源（用于 RK3588）：任意标准 HDMI 输出设备（PC、游戏主机、相机等）连接至开发板的 HDMI-in 接口即可。

### 账户与通行密钥

在控制台顶部的账户图标中，可以添加多个通行密钥、删除密钥、修改密码和启用或禁用密码登录。创建和使用密钥需要通过受浏览器信任的 HTTPS 域名访问，并使用支持 WebAuthn 的浏览器；密钥绑定到创建时的域名。登录时先填写管理员用户名，再选择密钥登录。

禁用密码登录前，必须先为当前域名创建密钥；密码登录关闭时不能删除最后一个密钥。修改密码或禁用密码登录不会撤销已有登录会话，也不会禁用受信任 IP 的 PIN 登录。请保留 SQLite 数据库及可用的密钥；更换域名前请先启用密码登录，以便在新域名登录并创建新密钥。

忘记密码时，可执行 `./scrmux -D ./data --reset-password <用户名>`。命令会重置指定用户的密码、启用密码登录并撤销其已有账户令牌，输出一次随机新密码后退出，不启动服务。请保护终端输出。PIN 令牌不属于特定用户，不会被撤销；已建立的串流连接也不会立即断开。

## 🚀 使用方法

### 方式一：使用预编译二进制文件

从 [Releases](https://github.com/huonwe/scrmux/releases) 页面下载最新的二进制文件。

然后执行：

```bash
mkdir ./data
curl -fsSL https://raw.githubusercontent.com/huonwe/scrmux/main/config.yml -o ./data/config.yml
# 你可能需要在此处修改部分配置项。

```

```bash
# 配对并连接 Android 设备
adb pair <你的 Android 设备 IP>
adb connect <你的 Android 设备 IP>

./scrmux --tls

```

随后打开浏览器访问：`https://<你的IP>:8081`

### 方式二：从源码编译

通常情况下，直接运行 `make` 即可完成编译。

> **Termux 注意事项**：如果在 Termux 上进行原生编译，必须运行 `go build -ldflags "-checklinkname=0"`。

```bash
git clone https://github.com/huonwe/scrmux.git
cd scrmux
make

```

### 方式三：Docker 部署

```yaml
services:
  scrmux:
    image: dukihiroi/scrmux:latest
    container_name: scrmux
    network_mode: host
    restart: unless-stopped
    volumes:
      - /dev/bus/usb:/dev/bus/usb
    privileged: true
    environment:
      - TLS=true
      - IP="0.0.0.0"
      - PORT=8081


```

> 💡 **提示**：考虑到 WebRTC 的 UDP 流量传输以及 USB 设备连接的稳定性，强烈建议使用 `host` 网络模式。

#### Android 设备配对

你可能需要先通过[无线调试](https://developer.android.com/studio/debug/dev-options#enable)配对你的 Android 设备，支持“使用配对码配对设备”。

在 **Android** 分组中选择 **配对**，在手机上打开并保持“使用配对码配对设备”页面，选择发现的配对服务并输入六位配对码，也可以展开手动输入区域。配对成功后关闭窗口，点击 **连接已配对设备**，选择发现的连接服务或手动输入连接地址。发现连接服务并不代表已配对，连接端口可能与配对端口不同。

与 `adb devices` 中在线设备匹配的连接服务会标记为 **已连接** 并排在列表末尾；点击刷新可更新状态。

未发现配对服务时，可在手机的 **无线调试 → 使用二维码配对设备** 中扫描显示的二维码。服务端发现手机后会自动配对；二维码两分钟后过期，可点击刷新重新生成。二维码配对需要网络中的 mDNS 发现正常工作。

Android 和 GameStream 发现会在支持组播的网卡上分别使用 IPv4 和 IPv6。链路本地 IPv6 地址包含网卡作用域。

同一 Android mDNS 服务提供的地址会合并显示。配对或连接时先尝试 IPv4，再尝试 IPv6；配对仅在连接类错误时回退，配对码错误等不会自动重试。手动输入只使用填写的地址。设备主列表仍按 ADB serial 识别，不会自动合并已有记录。


*注意：开启串流后如果画面黑屏，只需触发一次界面变化（例如按一下手机物理音量键）即可强制刷新画面帧。*

---

## 📖 文档

* [开发者文档](doc/dev)

---

## ❓ 常见问题 (FAQ)

**Q：在部分定制 Android 设备上出现崩溃：`MediaCodec 0x80001001 Exception`？**

* 这通常是由 H.264 High Profile（`profile=8`）兼容性问题导致的。
* **解决方法**：在 `video_codec_options` 中设置 `profile=1`。

---

## 🤝 致谢

* 衷心感谢 [@Enterpr1se0](https://github.com/Enterpr1se0) 和 [@rogniceguy-max](https://github.com/rogniceguy-max) 修复连接相关 Bug！
* 衷心感谢 [youyoudezhuzhu/scrmux](https://github.com/youyoudezhuzhu/scrmux) 修复未使用的 sdriver 资源释放 Bug！
* 感谢 [websr](https://github.com/sb2702/websr) 提供的超分辨率技术支持。

## 📄 开源协议

本项目基于 **GNU Affero General Public License v3.0** 协议开源。