<h1 align="center">
  <img src="public/static/favicon/logo.svg" alt="scrmux logo" width="120" />
  <br />
  Scrmux
</h1>
<p align="center">
  <img src="https://img.shields.io/badge/Code-AI--assisted%20%7C%20No%20vibe%20coding-0ea5e9">
  <a href="https://github.com/huonwe/scrmux/releases"><img src="https://img.shields.io/github/v/release/huonwe/scrmux?style=color=blue" alt="GitHub Release"></a>
  <a href="https://github.com/huonwe/scrmux/stargazers"><img src="https://img.shields.io/github/stars/huonwe/scrmux?style=color=yellow" alt="GitHub Stars"></a>
  <a href="https://hub.docker.com/r/dukihiroi/webscreen"><img src="https://img.shields.io/docker/pulls/dukihiroi/webscreen?style=logo=docker&label=Docker%20Pulls" alt="Docker Pulls"></a>
  <a href="https://github.com/huonwe/scrmux/commits/main"><img src="https://img.shields.io/github/last-commit/huonwe/scrmux" alt="Last Commit"></a>
  <a href="https://www.gnu.org/licenses/agpl-3.0"><img src="https://img.shields.io/badge/License-AGPL_v3-purple" alt="License: AGPL v3"></a>
  <img src="https://img.shields.io/badge/Deployment-Single_Binary-00ADD8?style=logo=go&logoColor=white" alt="Single Binary">
  <img src="https://img.shields.io/badge/Arch-amd64%20%7C%20arm64-success" alt="Architectures">
  <img src="https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS%20%7C%20Termux-lightgrey" alt="Platforms">
  <img src="https://img.shields.io/badge/AI-Real--time%20Super%20Resolution%20%2B%20ONNX%20OCR%20%2B%20LLM-ff69b4" alt="AI Enhanced">
</p>

> **あらゆる画面をつなぐ、クライアントアプリ不要の統合 WebRTC/WebSocket ストリーミングハブ。**

Scrmux は物理 Android 端末、Redroid クラウドフォン、Sunshine/Wolf ゲーミング PC、ヘッドレス Linux デスクトップ、RK3588 HDMI キャプチャ映像を、単一のモダンな Web ダッシュボードに統合します。超低遅延と効率的なワークフローを目指し、ブラウザーでネイティブに近い操作、クライアント側 AI 超解像、LLM 翻訳、パスキー認証を提供します。

> [!NOTE]
> **プロジェクト名変更のお知らせ**：**Webscreen** は **Scrmux**（Screen Multiplexer）に名称を変更しました。Docker をご利用の場合は設定を更新してください。

> [!NOTE]
> 最高の性能と互換性を得るため、Chrome または **Chromium ベースのブラウザー**を強く推奨します。

[English](./README.md) • [简体中文](./README.zh.md)

---

https://github.com/user-attachments/assets/45ff577d-5c82-494b-8246-3e0fb76da47c

<img width="4971" height="2555" alt="紹介画像" src="https://github.com/user-attachments/assets/26454a97-8094-45e2-b255-1d5346ad9949" />

## ⚡ なぜ scrmux なのか？

**Scrmux はすべてを1つの軽量な Web インターフェースに統合します：**

* 🤖 **MCP Ready**: Ready for the agentic era — turn every connected phone or desktop into a real-time playground for LLMs with native vision capture and input control (external ffmpeg package needed).
* 🏹 **権限を制限した画面共有**：ワンクリックで友人に画面を共有し、操作権限と有効期間を設定できます。配信終了時に共有リンクは自動的に失効します。
* 🔍 **クライアント側 WebSR 超解像**：ブラウザの WebGPU/WebGL シェーダーを使用して映像をアップスケール。サーバー側の GPU 負荷を増やさず、帯域幅が制限された環境や古いゲームでも鮮明な文字と映像を実現します。
* 🌐 **即時 LLM OCR 翻訳**：未翻訳の海外ゲームをプレイ中、または外国語の配信を視聴中ですか？画面上の任意の領域をドラッグして選択するだけで、お好みの LLM エンドポイントを介してテキストをリアルタイムに抽出・翻訳できます。
* 📁 **Android 双方向ファイル転送**：ファイルを遠隔画面にドラッグ＆ドロップすると `/sdcard/Download` に保存されます（`.apk` は自動的にインストール）。サイドバーのファイルマネージャーから Android 端末のファイルを閲覧・ダウンロードすることもできます。
* 🧩 **オールインワン・ストリーミングハブ**：物理 Android 端末、**Redroid** クラウドフォン、**Sunshine/Wolf** ゲーミング PC、ヘッドレス **Linux** デスクトップ、および **RK3588 HDMI-in** キャプチャ映像を、単一の統合ダッシュボードから一元管理できます。
* 🚀 **クライアント側セットアップ不要**：Linux、Windows、macOS、Docker、および **Android Termux**（`amd64` & `arm64`）でネイティブ動作。最新のブラウザから WebRTC または WebSocket 経由ですべてにアクセスでき、専用クライアントアプリは不要です。
* 🔒 **パスキーでログイン**：パスキーでデータとデバイスを保護し、パスワード入力の手間を省けます。
* 🧩 **[Community Plugin Store](https://github.com/huonwe/scrmux-plugins)**: Customize every session with one-click, hot-swappable extensions — install macro bars, UHID virtual gamepads, or trackpad modes with transparent permission sandboxing, or build and live-reload your own plugins using `@scrmux/sdk`.


## 🎯 主な対象ユーザー

* **NAS & ホームラボ愛好家**：Unraid、TrueNAS、または fnOS 上の単一コンテナ内で、Redroid クラウドフォン、Linux ワークスペース、Wolf ゲームストリーミングをまとめてホストしたい方。
* **ゲーマー & 配信視聴者**：PC やタブレットのブラウザから、リアルタイム AI 翻訳と高画質アップスケーリング機能付きで海外ゲームやモバイルゲームを快適にプレイしたい方。
* **SBC & ハードウェア愛好家**：OrangePi 5 Plus（`rk3588-hdmirx`）からハードウェアエンコードされた H.264/H.265 映像を任意のブラウザへ直接ストリーミングしたい方。

## ✨ 対応バックエンドと機能一覧

| バックエンド | 映像・音声 | 入力・操作 | 追加機能 |
| --- | --- | --- | --- |
| **Android (`scrcpy`)** | 低遅延 H.264 / H.265 + 音声 | マルチタッチ（筆圧対応）、UHID マウス / キーボード / ゲームパッド | 双方向ファイル転送、クリップボード同期 |
| **GameStream (`Sunshine` / `Wolf`)** | 低遅延 H.264 / H.265 + 音声 | マウス、キーボード、タッチ、ゲームパッド | AV1 にはホストとブラウザーの対応が必要 |
| **Linux (`Xvfb` / `Xorg` / `Sway`)** | H.264 / H.265（Xorg/Sway では GPU アクセラレーション対応） | マウス、キーボード、タッチ（`uinput` / `seatd`） | - |
| **RK3588 (`rk3588-hdmirx`)** | RKMPP ハードウェアエンコードによる HDMI-in 入力 | 視聴のみ（View-only） | OrangePi 5 Plus Armbian ベンダーカーネルで動作確認済み |

配信画面の統計ボタンで表示を切り替えられ、約1秒ごとに更新されます。ソース解像度、超解像が有効な場合の出力キャンバスサイズと描画完了 FPS、映像ペイロードのビットレートとデコード FPS を表示します（どちらの FPS も画面の表示 FPS ではありません）。WebRTC ではブラウザーが提供する場合に RTT、RTP 損失率、ジッターも表示します。WebSocket ではデコーダーキュー、統計表示を有効にしてからのクライアント側スキップ数、およびブラウザーと scrmux 間の制御接続におけるアプリケーションレベルの RTT（遠隔デバイスまでの RTT ではありません）を表示します。取得できない値は `—` と表示されます。

## 🛠️ 動作要件・事前準備

scrmux は **ブラウザ（視聴側）** ↔ **scrmux サーバー（中継/ホスト）** ↔ **ターゲットデバイス（操作対象）** の3層アーキテクチャを採用しています。

### 1. ブラウザ側（クライアント）

* **最新の Web ブラウザ**：**WebCodecs** ハードウェアデコードに対応した Chrome、Edge、Safari、または Firefox。
* **HTTPS 環境** *（推奨）*：**WebSR 超解像**、**クリップボード同期**、または **WebSocket** ストリーミングモードを使用する場合に必要です。

---

### 2. サーバー側（scrmux を実行する環境）

ホストするバックエンドに応じて、サーバー（Linux、Windows、macOS、Docker、または Termux）上に必要な環境を準備してください：

| ターゲットバックエンド | サーバー側の要件 |
| --- | --- |
| **GameStream (`Sunshine` / `Wolf`)** | **追加の依存関係なし** —— 単一の scrmux バイナリのみでそのまま動作します。 |
| **Android (`scrcpy`)** | `PATH` に `adb`（`android-tools`）が含まれていること。*（見つからない場合、scrmux が自動的にダウンロードを試みます。）* Opus エンコーダーのない端末には、AAC デコードと `libopus` エンコードに対応した `ffmpeg` も `PATH` に必要です。ない場合は音声が無効になります。AAC フォールバックは 48 kHz ステレオの AAC-LC に対応します。 |
| **Linux 仮想デスクトップ** | `xvfb`、`ffmpeg`、`xfce4`、`sway`、`wf-recorder`、および `seatd`（加えてマウス/キーボード入力エミュレーション用の `uinput` 権限）。 |
| **RK3588 HDMI-in** | `rk3588-hdmirx` が有効化された Armbian/ベンダーカーネル、RKMPP 対応の FFmpeg（例：`/usr/lib/jellyfin-ffmpeg/ffmpeg`）、`v4l-utils`、および `sudo chmod 666 /dev/mpp_service` の実行。 |

```bash
# 1. Android ストリーミング用の最小限の依存パッケージをインストール:
sudo apt update && sudo apt install -y adb

# オプション: Linux ヘッドレス仮想デスクトップ (Xorg / Sway) 用の依存パッケージをインストール:
# sudo apt install -y xvfb ffmpeg xfce4 sway wf-recorder seatd

# 2. 最新の scrmux バイナリ (amd64) とデフォルト設定ファイルをダウンロード:
mkdir -p scrmux/data && cd scrmux
curl -fL https://github.com/huonwe/scrmux/releases/rolling/download/scrmux-linux-amd64 -o scrmux
curl -fsSL https://raw.githubusercontent.com/huonwe/scrmux/main/config.yml -o ./data/config.yml
chmod +x scrmux

# 3. TLS を有効にして scrmux を起動（https://<あなたのIP>:8081 にアクセス）:
./scrmux --tls

```

Linux デスクトップバックエンドに関する注意事項：

* Xorg モードでは、scrmux を root 権限で実行する必要がある場合があります。
* Sway モードの画面キャプチャには wf-recorder を使用します。
* 入力パススルー（キーボード/マウス）には、uinput カーネルモジュールと適切な seatd 権限が必要です。

### 3. ターゲットデバイス側（操作対象デバイス）

Android デバイス：スマホ側へのアプリインストールは不要です。「開発者向けオプション」→「USB デバッグ」または「ワイヤレスデバッグ」（ペアリングコード対応）を有効にするだけです。

コンソールは接続方式を区別せず、ADB のデバイス一覧を直接読み取ります。保存済みで ADB に表示されないデバイスはオフラインとして残り、手動で削除できます。ADB に表示されるデバイスは更新時に再表示されます。

デバイスの識別情報、表示名、接続先は SQLite に保存し、アップグレード時も UUID を維持します。オンライン状態と ADB 状態は一覧更新時に確認し、保存しません。手動でペアリングしたホストを含む GameStream ホストは HTTP `/serverinfo` で確認し、オフラインと判断できないエラーは状態不明と表示します。ローカルのペアリング認証情報があっても、ホストが引き続き受け入れるとは限りません。

デバイスには IPv4 と IPv6 を保存できます。GameStream では同一の mDNS サービスが通知する一組のアドレスのみ関連付け、既存の別レコードと UUID は統合しません。ストリーミングは元のペアリング済みアドレスを優先し、認証情報はアドレスごとに保存します。オンライン確認は両方を試します。Android は名前ではなく ADB serial で識別します。

PC / クラウドゲーミングホスト：Sunshine または Wolf がインストールされ、起動している必要があります。

GameStream ホストをペアリングするには、コンソールで **GameStream ペアリング** を選び、検出されたホストをクリックするか、手動入力欄を開いてアドレスとポート（既定値 47989）を入力します。表示された4桁の PIN をホスト側で入力し、完了を待ちます。

HDMI ソース（RK3588 用）：任意の標準 HDMI 出力機器（PC、ゲーム機、カメラなど）をボードの HDMI-in ポートに接続してください。

### アカウントとパスキー

コンソール上部のアカウントアイコンから、複数のパスキーの追加・削除、パスワードの変更、パスワードログインの有効・無効を設定できます。パスキーにはブラウザーが信頼する HTTPS ドメインと WebAuthn 対応ブラウザーが必要で、作成時のドメインに紐づきます。ログイン時は管理者ユーザー名を入力してからパスキーログインを選択してください。

パスワードログインを無効にする前に、現在のドメインでパスキーを登録してください。無効時は最後のパスキーを削除できません。パスワードの変更・無効化は既存セッションを失効させず、信頼された IP からの PIN ログインも無効にしません。SQLite データベースと使用可能なパスキーを保管してください。ドメインを変更する前にパスワードログインを有効にし、新ドメインでログインしてパスキーを追加してください。

パスワードを忘れた場合は `./scrmux -D ./data --reset-password <ユーザー名>` を実行してください。指定ユーザーのパスワードを再設定し、パスワードログインを有効にして既存のアカウントトークンを失効させます。ランダムな新しいパスワードを一度表示して、サービスを起動せずに終了します。端末の出力を保護してください。PIN トークンは特定ユーザーに紐づかないため失効せず、確立済みのストリーミング接続も直ちには切断されません。

## 🚀 使い方

### 方法 1：ビルド済みバイナリを使用

[Releases](https://github.com/huonwe/scrmux/releases) ページから最新のバイナリをダウンロードします。

次に、以下のコマンドを実行します：

```bash
mkdir ./data
curl -fsSL https://raw.githubusercontent.com/huonwe/scrmux/main/config.yml -o ./data/config.yml
# 必要に応じて設定ファイルの内容を編集してください。

```

```bash
# Android デバイスをペアリングして接続
adb pair <Android デバイスの IP>
adb connect <Android デバイスの IP>

./scrmux --tls

```

ブラウザを開き、`https://<あなたのIP>:8081` にアクセスしてください。

### 方法 2：ソースからビルド

通常は `make` を実行するだけでビルドできます。

> **Termux に関する注意**：Termux 上でネイティブビルドを行う場合は、`go build -ldflags "-checklinkname=0"` を実行する必要があります。

```bash
git clone https://github.com/huonwe/scrmux.git
cd scrmux
make

```

### 方法 3：Docker

```yaml
services:
  scrmux:
    image: dukihiroi/scrmux:latest
    container_name: scrmux
    network_mode: host
    restart: unless-stopped
    volumes:
      - /dev/bus/usb:/dev/bus/usb
      - ./data:/scrmux/data
    privileged: true
    environment:
      - TLS=true
      - LISTEN="0.0.0.0:8081"


```

`data/config.yml` では以下の設定も変更・追加できます：

- `listen`：文字列。サーバーの待受アドレス。既定値は `127.0.0.1:8081`。
- `tls`：真偽値。内蔵 TLS を有効にするかどうか。
- `domain`：文字列。TLS 証明書に含めるドメイン。
- `jwt_secret`：文字列。
- `mcp_secret`：MCP 専用の強力な秘密トークン。`/mcp` へのアクセスには `Authorization: Bearer <mcp_secret>` が必要です。新規設定では自動生成されますが、既存設定には手動で追加してください。空の場合 MCP は利用できません。ネットワーク経由では HTTPS を使用してください。
- `trusted_ips`：文字列のリスト。これらの IP からのアクセスでは PIN 解除を利用できます。
- `pin`：文字列。6桁の数字を指定します。
- `mtu`、`udp_range_start`、`udp_range_end`：整数。
- `ice_servers`：文字列のリスト。

コマンドライン引数と環境変数は `config.yml` の値より優先されます。

#### Android のペアリング

事前に[ワイヤレスデバッグ](https://developer.android.com/studio/debug/dev-options#enable)で Android デバイスをペアリングしておく必要があります。「ペアリング コードによるデバイスのペアリング」にも対応しています。

**Android** グループの **ペアリング** を選び、端末の「ペア設定コードによるデバイスのペア設定」画面を開いたまま、検出されたペアリングサービスを選んで6桁のコードを入力します。手動入力欄も利用できます。完了後は画面を閉じて **ペアリング済みデバイスを接続** を選び、検出された接続サービスまたは手動入力で接続します。接続サービスの検出だけではペアリング済みとは限らず、接続ポートはペアリングポートと異なる場合があります。

`adb devices` のオンライン端末と一致する接続サービスには **接続済み** と表示し、一覧の末尾に配置します。状態は更新ボタンで更新できます。

ペアリングサービスが見つからない場合は、端末の **ワイヤレスデバッグ → QRコードによるデバイスのペア設定** で表示された QR コードをスキャンしてください。端末の検出後、自動的にペアリングされます。QR コードは2分で期限切れになりますので、更新して再生成してください。QR ペアリングにはネットワーク上で mDNS 検出が動作する必要があります。

Android と GameStream の検出は、マルチキャスト対応インターフェースで IPv4 と IPv6 を使用します。リンクローカル IPv6 アドレスにはインターフェースのゾーンが含まれます。

同じ Android mDNS サービスのアドレスはまとめて表示します。ペアリングと接続は IPv4 を優先し、次に IPv6 を試します。ペアリング時の切り替えは通信エラーの場合のみ行い、コードの誤りなどでは再試行しません。手動入力では入力したアドレスのみを使います。メイン一覧は引き続き ADB serial で識別し、既存レコードを統合しません。


*注意：ストリーミング開始後に画面が真っ暗な場合は、端末の物理音量ボタンを押すなどして画面表示に変化を与えると、フレームが強制的に更新されます。*

---

## 📖 ドキュメント

* [開発者向けドキュメント](doc/dev)

---

## ❓ よくある質問 (FAQ)

**Q：カスタム Android デバイスで `MediaCodec 0x80001001 Exception` のクラッシュが発生します。**

* 通常、H.264 High Profile（`profile=8`）との互換性が原因です。
* **解決方法**：`video_codec_options` で `profile=1` を設定してください。

---

## 🤝 謝辞

本プロジェクトは以下のオープンソースプロジェクト、モデル、ランタイムを利用・統合しています：

* **[scrcpy](https://github.com/Genymobile/scrcpy)** — Android 画面のキャプチャと端末操作に使用するビルド済み `scrcpy-server`。
* **[Pion WebRTC](https://github.com/pion/webrtc)** — リアルタイムのメディア・データ転送を支える純 Go 製 WebRTC 実装。
* **[WebSR](https://github.com/sb2702/websr)** — 超解像シェーダー・推論の実装と学習済みモデルの重み。
* **[Anime4K](https://github.com/bloc97/anime4k)** — 超解像用の学習済みモデルの重み。
* **[PaddleOCR (PP-OCR)](https://github.com/PaddlePaddle/PaddleOCR)** — 学習済みテキスト検出・認識モデル（実行時にクライアントが Hugging Face から取得）。

* 接続関連のバグを修正してくださった [@Enterpr1se0](https://github.com/Enterpr1se0) 氏と [@rogniceguy-max](https://github.com/rogniceguy-max) 氏に深く感謝いたします！
* 未使用の sdriver リソース解放バグの修正してくださった [youyoudezhuzhu/webscreen](https://github.com/youyoudezhuzhu/webscreen) に深く感謝いたします！
* 超解像技術の利用にあたり、[websr](https://github.com/sb2702/websr) に感謝いたします。

## 📄 ライセンス

本プロジェクトは **GNU Affero General Public License v3.0** 以降（`AGPL-3.0-or-later`）の下でライセンスされています。詳細は [LICENSE](LICENSE) を参照してください。