const translations = {
    // App & Navigation
    app_title: { en: "scrmux Console", cn: "scrmux 控制台", jp: "scrmux コンソール" },
    refresh: { en: "Refresh", cn: "刷新", jp: "更新" },
    close: { en: "Close", cn: "关闭", jp: "閉じる" },
    cancel: { en: "Cancel", cn: "取消", jp: "キャンセル" },
    confirm: { en: "OK", cn: "确定", jp: "OK" },
    save_settings: { en: "Save Settings", cn: "保存设置", jp: "設定を保存" },
    clear_local_storage: { en: "Clear local storage", cn: "清空本地存储", jp: "ローカルストレージを消去" },
    confirm_clear_local_storage: { en: "Clear all local storage for this site, including global settings, device configurations, ignored devices, and language preference? The page will reload.", cn: "确定清空此网站的所有本地存储（包括全局设置、设备配置、忽略列表和语言偏好）？页面将重新加载。", jp: "グローバル設定、デバイス設定、非表示リスト、言語設定を含むこのサイトのすべてのローカルストレージを消去しますか？ページが再読み込みされます。" },
    clear_local_storage_failed: { en: "Could not clear local storage", cn: "无法清空本地存储", jp: "ローカルストレージを消去できませんでした" },
    // Device List & Status
    connected_devices: { en: "Connected Devices", cn: "已连接设备", jp: "接続済みデバイス" },
    manage_devices_subtitle: { en: "Manage and stream your devices", cn: "管理和串流您的设备", jp: "デバイスの管理とストリーミング" },
    scanning_devices: { en: "Scanning devices...", cn: "正在扫描设备...", jp: "デバイスをスキャン中..." },
    no_devices: { en: "No devices connected", cn: "未连接设备", jp: "デバイスが接続されていません" },
    refreshed_found: { en: "Refreshed: Found {n} devices", cn: "已刷新：发现 {n} 台设备", jp: "更新完了：{n} 台のデバイスが見つかりました" },
    toggle_ignored_devices: { en: "Show/Hide ignored devices", cn: "显示/隐藏已忽略设备", jp: "非表示デバイスの表示切替" },
    ignore_device: { en: "Ignore Device", cn: "忽略设备", jp: "デバイスを非表示" },
    unignore_device: { en: "Unignore Device", cn: "取消忽略", jp: "非表示を解除" },
    device_ignored: { en: "Device ignored", cn: "设备已忽略", jp: "デバイスを非表示にしました" },
    device_unignored: { en: "Device unignored", cn: "设备已取消忽略", jp: "非表示を解除しました" },
    rename_device: { en: "Edit Display Name", cn: "修改显示名称", jp: "表示名を変更" },
    display_name: { en: "Display Name", cn: "显示名称", jp: "表示名" },
    enter_display_name: { en: "Enter device display name", cn: "输入设备显示名称", jp: "デバイスの表示名を入力" },
    device_renamed: { en: "Display name updated", cn: "设备名称已更新", jp: "表示名を更新しました" },
    update_failed: { en: "Failed to update display name", cn: "更新显示名称失败", jp: "表示名の更新に失敗しました" },
    device_manager: { en: "Device Manager", cn: "设备管理", jp: "デバイス管理" },
    usb_devices: { en: "USB Devices", cn: "USB 设备", jp: "USB デバイス" },
    wireless_devices: { en: "Wireless Devices", cn: "无线设备", jp: "ワイヤレスデバイス" },
    other_devices: { en: "Other Devices", cn: "其他设备", jp: "その他のデバイス" },
    no_wireless_devices: { en: "No wireless devices yet: use the Android pairing or connection buttons.", cn: "暂无无线设备：使用 Android 的配对或连接按钮。", jp: "ワイヤレスデバイスはありません。Android のペアリングまたは接続ボタンを使用してください。" },
    refresh_usb_auth: { en: "Refresh & request authorization", cn: "刷新并请求授权", jp: "更新して認証を要求" },
    no_usb_devices: { en: "No USB device detected: connect the phone with a data cable and enable USB debugging.", cn: "未检测到 USB 设备：请用数据线连接手机，并在手机上开启 USB 调试。", jp: "USB デバイスが見つかりません。データケーブルで接続し、USB デバッグを有効にしてください。" },
    remove_device: { en: "Remove from list", cn: "从列表移除", jp: "リストから削除" },
    confirm_remove_device: { en: "Remove \"{name}\" from the device list? It may reappear on refresh if it is still discoverable.", cn: "从设备列表移除「{name}」？如果设备仍可被发现，刷新时会再次出现。", jp: "「{name}」をリストから削除しますか？デバイスが引き続き検出可能な場合、更新時に再び表示されます。" },
    device_removed: { en: "Removed from the list", cn: "已从列表移除", jp: "リストから削除しました" },
    remove_device_failed: { en: "Failed to remove device", cn: "移除设备失败", jp: "デバイスの削除に失敗しました" },
    rescanning_usb: { en: "Refreshing USB devices and requesting authorization...", cn: "正在刷新 USB 设备并请求授权…", jp: "USB デバイスを更新し、認証を要求しています…" },
    rescan_done: { en: "Authorization requested again, please confirm on the phone", cn: "已重新请求授权，请在手机上确认", jp: "認証を再要求しました。端末で確認してください" },
    add_wireless_device: { en: "Add Wireless Device", cn: "添加无线设备", jp: "ワイヤレスデバイスを追加" },
    disconnect: { en: "Disconnect", cn: "断开", jp: "切断" },
    reconnect: { en: "Reconnect", cn: "重连", jp: "再接続" },
    device_events: { en: "Device Events", cn: "设备事件", jp: "デバイスイベント" },
    no_events: { en: "No device events yet", cn: "暂无设备事件", jp: "デバイスイベントはありません" },
    device_disconnected: { en: "Disconnected", cn: "已断开", jp: "切断しました" },
    reconnecting: { en: "Reconnecting...", cn: "正在重连…", jp: "再接続中…" },
    connecting: { en: "Connecting...", cn: "正在连接…", jp: "接続中…" },
    wireless_added: { en: "Wireless device connected", cn: "无线设备已连接", jp: "ワイヤレスデバイスを接続しました" },
    waiting_authorization: { en: "Waiting for authorization", cn: "等待授权", jp: "認証待ち" },
    device_unavailable: { en: "Device unavailable", cn: "设备不可用", jp: "デバイス利用不可" },
    usb_unauthorized_hint: { en: "Waiting for USB debugging authorization: check the phone/tablet screen and tap \"Allow USB debugging\".", cn: "设备等待 USB 调试授权：请查看手机/平板屏幕，点击“允许 USB 调试”。", jp: "USB デバッグの認証待ちです。端末の画面で「USB デバッグを許可」をタップしてください。" },
    // Streaming & Remote Config
    start_stream: { en: "Start Stream", cn: "开始串流", jp: "ストリーミング開始" },
    starting_stream: { en: "Starting stream...", cn: "正在启动串流...", jp: "ストリーミングを開始中..." },
    join_stream: { en: "Join Stream", cn: "加入串流", jp: "ストリーミングに参加" },
    joining_stream: { en: "Joining stream...", cn: "正在加入串流...", jp: "ストリーミングに参加中..." },
    streaming_active: { en: "Streaming", cn: "串流中", jp: "配信中" },
    remote_config: { en: "Remote Config", cn: "远端配置", jp: "リモート設定" },
    remote_config_readonly_subtitle: { en: "Active stream remote configuration (read-only)", cn: "当前活动串流的远端配置参数（只读）", jp: "現在配信中のリモート設定パラメータ（読み取り専用）" },
    runtime_parameters: { en: "Runtime Parameters", cn: "运行时参数", jp: "ランタイムパラメータ" },
    // Pairing & Connection Modals
    connect_device: { en: "Connect Device", cn: "连接设备", jp: "デバイス接続" },
    connect_new_device: { en: "Connect New Device", cn: "连接新设备", jp: "新しいデバイスを接続" },
    ip_address: { en: "IP Address", cn: "IP 地址", jp: "IPアドレス" },
    port_default: { en: "Port (Default 5555)", cn: "端口 (默认 5555)", jp: "ポート (デフォルト 5555)" },
    connect: { en: "Connect", cn: "连接", jp: "接続" },
    enter_ip: { en: "Please enter IP address", cn: "请输入 IP 地址", jp: "IPアドレスを入力してください" },
    connected_success: { en: "Connected successfully!", cn: "连接成功！", jp: "接続成功！" },
    connection_failed: { en: "Connection failed", cn: "连接失败", jp: "接続失敗" },
    connection_closing: { en: "Connection is closing", cn: "连接正在关闭", jp: "接続を閉じています" },
    android_pair: { en: "Android Pair", cn: "Android 配对", jp: "Android ペアリング" },
    android_connect_paired: { en: "Connect paired device", cn: "连接已配对设备", jp: "ペアリング済みデバイスを接続" },
    android_connect_hint: { en: "Select a paired device's connection service, or enter its IP address and connection port from Wireless debugging. Discovery does not confirm pairing.", cn: "选择已配对设备的连接服务，或输入手机无线调试页面显示的 IP 地址和连接端口。发现服务不代表已配对。", jp: "ペアリング済みデバイスの接続サービスを選ぶか、ワイヤレスデバッグ画面の IP アドレスと接続ポートを入力してください。サービスの検出だけではペアリング済みとは限りません。" },
    port_wireless: { en: "Port (Wireless Debugging Port)", cn: "端口 (无线调试端口)", jp: "ポート (ワイヤレスデバッグポート)" },
    pair_code: { en: "Pairing Code (6 digits)", cn: "配对码 (6位)", jp: "ペアリングコード (6桁)" },
    pair: { en: "Pair", cn: "配对", jp: "ペアリング" },
    fill_all_fields: { en: "Please fill all fields", cn: "请填写所有字段", jp: "すべてのフィールドを入力してください" },
    pair_success: { en: "Pairing successful! You can connect now", cn: "配对成功！现在可以连接了", jp: "ペアリング成功！接続可能です" },
    pair_failed: { en: "Pairing request failed", cn: "配对请求失败", jp: "ペアリング要求失敗" },
    android_discovery_hint: { en: "Open “Pair device with pairing code” in Wireless debugging on your phone, select its pairing service and enter the six-digit code. If no service is found, you can also pair by QR code.", cn: "可在手机无线调试中打开配对码页面，然后选择配对服务并输入六位码；未发现配对服务时也可扫码配对。", jp: "端末のワイヤレスデバッグでペア設定コード画面を開き、検出されたサービスを選んで6桁のコードを入力してください。サービスが見つからない場合は QR コードでもペアリングできます。" },
    android_scanning: { en: "Discovering Android wireless debugging services...", cn: "正在发现 Android 无线调试服务...", jp: "Android ワイヤレスデバッグサービスを検索中..." },
    android_no_services: { en: "No Android wireless debugging services found. Refresh or enter the address manually.", cn: "未发现 Android 无线调试服务，可刷新或手动输入地址。", jp: "Android ワイヤレスデバッグサービスが見つかりません。更新するか、アドレスを手動で入力してください。" },
    android_no_pair_services: { en: "No pairing service found. Open the pairing-code screen on your phone and refresh, or enter the pairing address manually.", cn: "未发现配对服务。请在手机打开配对码页面并刷新，或手动输入配对地址。", jp: "ペアリングサービスが見つかりません。端末でペアリングコード画面を開いて更新するか、アドレスを手動で入力してください。" },
    android_qr_hint: { en: "No pairing service found. In Wireless debugging on your phone, select “Pair device with QR code” and scan this code. Alternatively, open the pairing-code screen and refresh.", cn: "未发现配对服务。请在手机无线调试中选择“使用二维码配对设备”，扫描下方二维码。也可打开配对码页面并刷新。", jp: "ペアリングサービスが見つかりません。端末のワイヤレスデバッグで「QRコードによるデバイスのペア設定」を選び、このコードをスキャンしてください。またはペア設定コード画面を開いて更新してください。" },
    android_qr_alt: { en: "Android pairing QR code", cn: "Android 配对二维码", jp: "Android ペアリング QR コード" },
    android_qr_waiting: { en: "Waiting for the phone to scan...", cn: "等待手机扫码配对...", jp: "端末のスキャンを待っています..." },
    android_qr_expired: { en: "The QR code has expired.", cn: "二维码已过期。", jp: "QR コードの有効期限が切れました。" },
    android_qr_failed: { en: "Failed to generate the pairing QR code.", cn: "生成配对二维码失败。", jp: "ペアリング QR コードを生成できませんでした。" },
    android_qr_retry: { en: "Refresh to try again.", cn: "请刷新重试。", jp: "更新してもう一度お試しください。" },
    android_no_connect_services: { en: "No connection services found. Refresh or enter the connection address manually.", cn: "未发现连接服务，可刷新或手动输入连接地址。", jp: "接続サービスが見つかりません。更新するか、接続アドレスを手動で入力してください。" },
    android_invalid_discovery: { en: "Invalid discovery response", cn: "发现服务返回的数据无效", jp: "検出結果が無効です" },
    android_invalid_response: { en: "Invalid Android API response", cn: "Android 接口返回的数据无效", jp: "Android API の応答が無効です" },
    android_pair_service: { en: "Pairing", cn: "配对服务", jp: "ペアリング" },
    android_connect_service: { en: "Connect", cn: "连接服务", jp: "接続" },
    android_already_connected: { en: "Connected", cn: "已连接", jp: "接続済み" },
    android_manual_pair_hint: { en: "Enter pairing address manually", cn: "手动输入配对地址", jp: "ペアリングアドレスを手動入力" },
    android_pair_port: { en: "Pairing port", cn: "配对端口", jp: "ペアリングポート" },
    android_enter_pair_code: { en: "Enter the six-digit pairing code shown on your phone.", cn: "请输入手机显示的六位配对码。", jp: "端末に表示された6桁のペアリングコードを入力してください。" },
    android_invalid_code: { en: "Enter the six-digit pairing code shown on your phone", cn: "请输入手机显示的六位配对码", jp: "端末に表示された6桁のペアリングコードを入力してください" },
    android_invalid_port: { en: "Enter a port between 1 and 65535", cn: "请输入 1 到 65535 之间的端口", jp: "1～65535のポートを入力してください" },
    android_pairing: { en: "Pairing...", cn: "正在配对...", jp: "ペアリング中..." },
    android_paired_hint: { en: "Paired. Close this dialog and select “Connect paired device”. Pairing and connection ports may differ.", cn: "配对成功，请关闭窗口并点击“连接已配对设备”。配对端口和连接端口可能不同。", jp: "ペアリングできました。この画面を閉じて「ペアリング済みデバイスを接続」を選択してください。ペアリングと接続のポートは異なる場合があります。" },
    gamestream_pair: { en: "GameStream Pair", cn: "GameStream 配对", jp: "GameStream ペアリング" },
    gamestream_pair_title: { en: "GameStream Pairing", cn: "GameStream 设备配对", jp: "GameStream デバイスペアリング" },
    gamestream_scanning: { en: "Discovering GameStream hosts...", cn: "正在发现局域网 GameStream 设备...", jp: "LAN内の GameStream ホストを検索中..." },
    gamestream_no_devices: { en: "No GameStream / Sunshine hosts found on the network", cn: "未发现网络中的 GameStream / Sunshine 服务端", jp: "ネットワーク上に GameStream / Sunshine ホストが見つかりません" },
    gamestream_manual_pair_hint: { en: "Enter the GameStream host address manually", cn: "手动输入 GameStream 主机地址", jp: "GameStream ホストのアドレスを手動入力" },
    gamestream_port_default: { en: "Port (default 47989)", cn: "端口 (默认 47989)", jp: "ポート（デフォルト 47989）" },
    gamestream_pin: { en: "Pairing PIN (4 digits)", cn: "配对 PIN 码 (4位)", jp: "ペアリング PIN (4桁)" },
    gamestream_pair_waiting: { en: "Enter this PIN on the GameStream host to complete pairing. Waiting for the pairing result...", cn: "请前往 GameStream 服务端输入此 PIN 码完成配对，正在等待配对结果...", jp: "GameStream ホストでこの PIN を入力してペアリングを完了してください。結果を待っています..." },
    gamestream_paired_badge: { en: "Paired", cn: "已配对", jp: "ペアリング済" },
    gamestream_unpaired_badge: { en: "Unpaired", cn: "未配对", jp: "未ペアリング" },
    // Global & Device Settings
    global_settings: { en: "Global Settings", cn: "全局设置", jp: "グローバル設定" },
    global_settings_subtitle: { en: "Configure default universal stream parameters and system options", cn: "配置默认通用串流参数与系统全局选项", jp: "デフォルトの共通配信パラメータとシステム設定" },
    universal_stream_defaults: { en: "Universal Stream Defaults", cn: "通用串流默认参数", jp: "共通ストリーミング既定値" },
    general_and_translation_settings: { en: "General & Translation Settings", cn: "全局与翻译选项", jp: "全般・翻訳設定" },
    configure_device: { en: "Configure Device", cn: "配置设备", jp: "デバイス設定" },
    config_device_title: { en: "Configure {serial}", cn: "配置 {serial}", jp: "{serial} の設定" },
    configure_subtitle: { en: "Set per-device streaming parameters (leave universal fields empty to inherit global settings)", cn: "设置单设备串流参数（通用项留空则继承全局设置）", jp: "個別デバイスの配信設定（共通項目を空欄にするとグローバル設定を継承します）" },
    universal_device_overrides: { en: "Universal Parameters (Leave empty to inherit global)", cn: "通用参数（留空继承全局）", jp: "共通パラメータ（空欄でグローバル設定を継承）" },
    driver_specific_settings: { en: "Device Driver Parameters", cn: "设备驱动参数", jp: "デバイスドライバー設定" },
    inherit_global: { en: "Inherit global setting", cn: "继承全局设置", jp: "グローバル設定を継承" },
    enabled: { en: "Enabled (true)", cn: "启用 (true)", jp: "有効 (true)" },
    disabled: { en: "Disabled (false)", cn: "禁用 (false)", jp: "無効 (false)" },
    select_auto_default: { en: "-- Default / Auto --", cn: "-- 默认 / 自动 --", jp: "-- デフォルト / 自動 --" },
    no_configurable_options: { en: "No configurable options available", cn: "暂无可配置项", jp: "設定可能な項目がありません" },
    config_saved: { en: "Configuration saved", cn: "配置已保存", jp: "設定を保存しました" },
    default_config: { en: "Default Config", cn: "默认配置", jp: "デフォルト設定" },
    error_no_device_config: { en: "No device configuration found. Please set up the device configuration in the console.", cn: "未找到设备配置，请在控制台设置设备配置。", jp: "デバイス設定が見つかりません。コンソールでデバイス設定を行ってください。" },
    // Global Setting Keys
    transport_protocol: { en: "Transport Protocol", cn: "传输协议", jp: "転送プロトコル" },
    protocol_transport: { en: "Transport Protocol", cn: "传输协议", jp: "転送プロトコル" },
    video_codec: { en: "Video Codec", cn: "视频编码", jp: "ビデオコーデック" },
    audio_codec: { en: "Audio Codec", cn: "音频编码", jp: "オーディオコーデック" },
    user_language: { en: "User Language", cn: "用户语言", jp: "表示言語" },
    language_to_translate: { en: "Target Translation Language", cn: "目标翻译语言", jp: "翻訳先言語" },
    translate_llm_endpoint: { en: "Translation LLM Endpoint", cn: "翻译 LLM 接口地址", jp: "翻訳 LLM エンドポイント" },
    translate_llm_secret: { en: "Translation LLM API Key", cn: "翻译 LLM 密钥", jp: "翻訳 LLM API キー" },
    translate_llm_model: { en: "Translation LLM Model", cn: "翻译 LLM 模型", jp: "翻訳 LLM モデル" },
    translate_llm_system_prompt: { en: "Translation System Prompt", cn: "翻译系统提示词", jp: "翻訳システムプロンプト" },
    translate_llm_system_prompt_galgame: { en: "Galgame Translation System Prompt", cn: "Galgame 翻译系统提示词", jp: "Galgame 翻訳システムプロンプト" },
    // Stream & Driver Parameters
    audio: { en: "Audio", cn: "音频", jp: "オーディオ" },
    video: { en: "Video", cn: "视频", jp: "ビデオ" },
    control: { en: "Control", cn: "控制", jp: "コントロール" },
    display: { en: "Display (Experimental)", cn: "显示 (实验性)", jp: "ディスプレイ (実験的)" },
    video_encoder: { en: "Video Encoder", cn: "视频编码器", jp: "ビデオエンコーダ" },
    video_bit_rate: { en: "Video Bitrate", cn: "视频比特率", jp: "ビデオビットレート" },
    bitrate: { en: "Bitrate (Mbps)", cn: "比特率 (Mbps)", jp: "ビットレート (Mbps)" },
    no_video_codec_options: { en: "Disable video codec options", cn: "禁用视频编解码器选项", jp: "ビデオコーデックオプションを無効化" },
    video_codec_options: { en: "Video Codec Options", cn: "视频编解码器选项", jp: "ビデオコーデックオプション" },
    use_video_codec_options: { en: "Send video_codec_options", cn: "携带 video_codec_options 参数", jp: "video_codec_options を送信" },
    codec_options_placeholder: { en: "e.g. i-frame-interval=10", cn: "例如: i-frame-interval=10", jp: "例: i-frame-interval=10" },
    av_sync: { en: "AV Sync", cn: "音画同步", jp: "AV同期" },
    use_local_timestamp: { en: "Use Local Timestamp", cn: "使用本地时间戳", jp: "ローカルタイムスタンプを使用" },
    max_fps: { en: "Max FPS", cn: "最大 FPS", jp: "最大 FPS" },
    frame_rate: { en: "Frame Rate", cn: "帧率", jp: "フレームレート" },
    resolution: { en: "Resolution", cn: "分辨率", jp: "解像度" },
    max_size: { en: "Max Size", cn: "最大尺寸", jp: "最大サイズ" },
    h264: { en: "H.264", cn: "H.264", jp: "H.264" },
    h265: { en: "H.265", cn: "H.265", jp: "H.265" },
    av1: { en: "AV1", cn: "AV1", jp: "AV1" },
    opus: { en: "Opus", cn: "Opus", jp: "Opus" },
    audio_enable: { en: "Enable Audio", cn: "启用音频", jp: "オーディオを有効化" },
    new_display: { en: "New Display", cn: "新显示器", jp: "新しいディスプレイ" },
    leave_empty_disable: { en: "Leave empty to disable", cn: "留空以禁用此选项", jp: "無効にする場合は空欄" },
    backend: { en: "Backend", cn: "后端", jp: "バックエンド" },
    // Stream Viewer Controls
    fullscreen: { en: "Fullscreen", cn: "全屏", jp: "全画面" },
    volume_up: { en: "Volume +", cn: "音量+", jp: "音量 +" },
    volume_down: { en: "Volume -", cn: "音量-", jp: "音量 -" },
    power: { en: "Power", cn: "电源", jp: "電源" },
    back: { en: "Back", cn: "返回", jp: "戻る" },
    home: { en: "Home", cn: "主页", jp: "ホーム" },
    menu: { en: "Menu", cn: "菜单", jp: "メニュー" },
    rotate: { en: "Rotate", cn: "旋转", jp: "回転" },
    set_clipboard: { en: "Set Clipboard (Browser -> Device)", cn: "设置剪贴板 (浏览器 -> 设备)", jp: "クリップボード送信 (ブラウザ -> デバイス)" },
    uhid_mouse: { en: "UHID Mouse", cn: "UHID 鼠标", jp: "UHID マウスモード" },
    uhid_keyboard: { en: "UHID Keyboard", cn: "UHID 键盘", jp: "UHID キーボードモード" },
    screen_off: { en: "Screen OFF (privacy)", cn: "息屏（隐私保护）", jp: "画面オフ（プライバシー保護）" },
    uhid_gamepad: { en: "UHID Gamepad", cn: "UHID 手柄", jp: "UHID ゲームパッドモード" },
    gamestream_touch_on: { en: "Touch mode enabled", cn: "触控模式已开启", jp: "タッチモードを有効にしました" },
    gamestream_touch_off: { en: "Touch mode disabled", cn: "触控模式已关闭", jp: "タッチモードを無効にしました" },
    gamestream_trackpad_on: { en: "Trackpad mode enabled", cn: "触摸板模式已开启", jp: "トラックパッドモードを有効にしました" },
    // Errors & Auth
    error_from_server: { en: "Error from server: {msg}", cn: "服务器错误：{msg}", jp: "サーバーエラー：{msg}" },
    call_api_failed: { en: "API request failed", cn: "API 请求失败", jp: "APIリクエストに失敗しました" },
    error_empty_sdp_answer: { en: "Received empty SDP answer from server. WebRTC connection cannot be established.", cn: "从服务器收到空的 SDP 答案，无法建立 WebRTC 连接。", jp: "サーバーから空のSDPアンサーが受信されました。WebRTC接続を確立できません。" },
    unlock_now_verifying: { en: "Verifying...", cn: "正在验证...", jp: "検証中..." },
    unlock_please_enter_pin: { en: "Please enter the PIN to unlock", cn: "请输入 PIN 码以解锁", jp: "ロック解除するにはPINを入力してください" },
    unlock_enter_6_digits: { en: "Please enter 6-digit PIN code", cn: "请输入 6 位 PIN 码", jp: "6桁のPINコードを入力してください" },
    unlock_temporarily_locked: { en: "Temporarily Locked", cn: "已暂时锁定", jp: "一時的にロック中" },
    unlock_too_many_attempts: { en: "Too many failed attempts. Please try again in {seconds} seconds", cn: "多次尝试失败，请在 {seconds} 秒后重试", jp: "失敗の試み回数が多すぎます。{seconds} 秒後にもう一度お試しください" },
    unlock_locked_message: { en: "Locked due to multiple failed attempts", cn: "由于多次尝试失败，已被锁定", jp: "複数回の失敗によりロックされています" },
    unlock_wrong_password: { en: "Wrong PIN, {leftTries} attempts remaining", cn: "密码错误，还剩 {leftTries} 次尝试", jp: "PINが間違っています。残り {leftTries} 回の試行があります" },
    unlock_forgot_password: { en: "Forgot PIN?", cn: "忘记密码？", jp: "PINを忘れた方" },
    unlock_contact_admin: { en: "Please contact the administrator to reset", cn: "请联系管理员重置", jp: "管理者に連絡してリセットしてください" },
    unlock_success: { en: "Unlock Successful", cn: "解锁成功", jp: "ロック解除成功" },
    unlock_welcome: { en: "Welcome to scrmux Management Console", cn: "欢迎进入 scrmux 管理控制台", jp: "scrmux 管理コンソールへようこそ" },
    unlock_network_error: { en: "Network error, please try again", cn: "网络错误，请重试", jp: "ネットワークエラー。もう一度お試しください" },
    unlock_verify_success: { en: "Verification successful", cn: "验证成功", jp: "検証成功" },
};

const languageLocales = { en: 'en', zh: 'cn', ja: 'jp' };

class I18n {
    constructor() {
        const saved = localStorage.getItem('scrmux_lang');
        const browserLang = (navigator.language || 'en').slice(0, 2);
        this.lang = ['en', 'zh', 'ja'].includes(saved)
            ? saved
            : (['en', 'zh', 'ja'].includes(browserLang) ? browserLang : 'en');
    }

    setLang(lang) {
        if (!['en', 'zh', 'ja'].includes(lang)) return;
        this.lang = lang;
        localStorage.setItem('scrmux_lang', lang);
        this.apply();
    }

    t(key, params = {}) {
        const locale = languageLocales[this.lang];
        let str = translations[key]?.[locale] || translations[key]?.en || key;
        if (params && typeof params === 'object') {
            Object.keys(params).forEach((k) => {
                str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(params[k]));
            });
        }
        return str;
    }

    apply() {
        document.documentElement.lang = this.lang === 'zh' ? 'zh-CN' : this.lang;

        document.querySelectorAll('[data-i18n]').forEach((el) => {
            const key = el.getAttribute('data-i18n');
            if (el.tagName === 'INPUT' && el.hasAttribute('placeholder')) {
                el.setAttribute('placeholder', this.t(key));
            } else {
                el.textContent = this.t(key);
            }
        });

        document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
            const key = el.getAttribute('data-i18n-placeholder');
            el.setAttribute('placeholder', this.t(key));
        });

        document.querySelectorAll('[data-i18n-title]').forEach((el) => {
            const key = el.getAttribute('data-i18n-title');
            el.setAttribute('title', this.t(key));
        });

        document.querySelectorAll('.lang-btn').forEach((btn) => {
            if (btn.dataset.lang === this.lang) {
                btn.classList.add('active', 'text-[var(--md-sys-color-primary)]', 'font-bold');
                btn.classList.remove('text-gray-400');
            } else {
                btn.classList.remove('active', 'text-[var(--md-sys-color-primary)]', 'font-bold');
                btn.classList.add('text-gray-400');
            }
        });
    }
}

export const i18n = new I18n();
export default i18n;

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => i18n.apply());
} else {
    i18n.apply();
}