const translations = {
    // App & Navigation
    app_title: { en: "Scrmux", cn: "Scrmux", jp: "Scrmux" },
    refresh: { en: "Refresh", cn: "刷新", jp: "更新" },
    close: { en: "Close", cn: "关闭", jp: "閉じる" },
    cancel: { en: "Cancel", cn: "取消", jp: "キャンセル" },
    create: { en: "Create", cn: "创建", jp: "作成" },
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
    remove_device: { en: "Remove from list", cn: "从列表移除", jp: "リストから削除" },
    confirm_remove_device: { en: "Remove \"{name}\" from the device list? It may reappear on refresh if it is still discoverable.", cn: "从设备列表移除「{name}」？如果设备仍可被发现，刷新时会再次出现。", jp: "「{name}」をリストから削除しますか？デバイスが引き続き検出可能な場合、更新時に再び表示されます。" },
    device_removed: { en: "Removed from the list", cn: "已从列表移除", jp: "リストから削除しました" },
    device_availability_online: { en: "Online", cn: "在线", jp: "オンライン" },
    device_availability_offline: { en: "Offline", cn: "离线", jp: "オフライン" },
    device_availability_unknown: { en: "Unknown", cn: "状态未知", jp: "状態不明" },
    device_adb_unauthorized: { en: "ADB unauthorized", cn: "ADB 未授权", jp: "ADB 未認証" },
    device_pairing_credentials: { en: "Local pairing credentials", cn: "本地配对凭据", jp: "ローカルのペアリング認証情報あり" },
    device_pairing_no_credentials: { en: "No local pairing credentials", cn: "未发现本地配对凭据", jp: "ローカルのペアリング認証情報なし" },
    remove_device_failed: { en: "Failed to remove device", cn: "移除设备失败", jp: "デバイスの削除に失敗しました" },
    connecting: { en: "Connecting...", cn: "正在连接…", jp: "接続中…" },
    // Streaming & Remote Config
    start_stream: { en: "Start Stream", cn: "开始串流", jp: "ストリーミング開始" },
    starting_stream: { en: "Starting stream...", cn: "正在启动串流...", jp: "ストリーミングを開始中..." },
    join_stream: { en: "Join Stream", cn: "加入串流", jp: "ストリーミングに参加" },
    joining_stream: { en: "Joining stream...", cn: "正在加入串流...", jp: "ストリーミングに参加中..." },
    streaming_active: { en: "Streaming", cn: "串流中", jp: "配信中" },
    share_title: { en: "Share stream", cn: "分享串流", jp: "配信を共有" },
    share_warning: { en: "Anyone with the link can use the selected permissions until it expires. The link will no longer be valid if the stream ends.", cn: "任何持有链接的人都能在有效期内使用所选权限。当前串流结束后链接将失效。", jp: "リンクを持つ人は有効期限まで選択した権限を使用できます。ストリームが終了するとリンクは無効になります。" },
    share_permissions: { en: "Permissions", cn: "权限", jp: "権限" },
    share_read: { en: "Read: Access video, audio, and clipboard events", cn: "读取：画面,音频和剪贴板事件", jp: "読み取り：映像音声の視聴とクリップボードイベントのアクセス" },
    share_write: { en: "Write: send control events", cn: "写入：发送控制事件", jp: "書き込み：操作イベントの送信" },
    share_advanced: { en: "Advanced functions: access or transfer files", cn: "高级功能：访问或传输文件", jp: "高度な機能：ファイルのアクセスや転送" },
    share_expiry: { en: "Expires in", cn: "有效期", jp: "有効期間" },
    share_one_hour: { en: "1 hour", cn: "1 小时", jp: "1時間" },
    share_one_day: { en: "1 day", cn: "1 天", jp: "1日" },
    share_one_week: { en: "1 week", cn: "1 周", jp: "1週間" },
    share_generate: { en: "Generate link", cn: "生成链接", jp: "リンクを生成" },
    share_link: { en: "Share link", cn: "分享链接", jp: "共有リンク" },
    share_copy: { en: "Copy", cn: "复制", jp: "コピー" },
    share_copied: { en: "Link copied", cn: "链接已复制", jp: "リンクをコピーしました" },
    share_copy_failed: { en: "Could not copy. Select and copy the link manually.", cn: "复制失败，请手动复制选中的链接。", jp: "コピーできませんでした。選択したリンクを手動でコピーしてください。" },
    share_session_not_ready: { en: "Session is not ready", cn: "会话尚未就绪", jp: "セッションの準備ができていません" },
    share_invalid_response: { en: "Invalid server response", cn: "服务器响应无效", jp: "サーバーの応答が無効です" },
    share_failed: { en: "Failed to generate link: {msg}", cn: "生成链接失败：{msg}", jp: "リンクの生成に失敗しました：{msg}" },
    share_join_title: { en: "Join shared stream", cn: "加入分享的串流", jp: "共有配信に参加" },
    share_stream_info: { en: "Stream information", cn: "串流信息", jp: "配信情報" },
    share_connection_settings: { en: "Connection settings", cn: "连接设置", jp: "接続設定" },
    share_language_selector: { en: "Choose language", cn: "选择语言", jp: "言語を選択" },
    share_device_type: { en: "Device type", cn: "设备类型", jp: "デバイスの種類" },
    share_expires_at: { en: "Expires at", cn: "过期时间", jp: "有効期限" },
    share_invalid_link: { en: "Invalid share link", cn: "分享链接无效", jp: "共有リンクが無効です" },
    share_authenticating: { en: "Verifying share link…", cn: "正在验证分享链接…", jp: "共有リンクを確認中…" },
    share_connection_error: { en: "Share connection failed", cn: "分享连接失败", jp: "共有接続に失敗しました" },
    share_connection_closed: { en: "Share connection closed. Reload the page to try again.", cn: "分享连接已关闭，请刷新页面重试。", jp: "共有接続が切断されました。ページを再読み込みしてください。" },
    share_join_failed: { en: "Could not join stream: {msg}", cn: "加入串流失败：{msg}", jp: "配信に参加できませんでした：{msg}" },
    share_config_protocol_transport_description: { en: "Connection protocol to use.", cn: "选择使用的连接协议。", jp: "使用する接続プロトコルを選択します。" },
    share_config_av_sync_description: { en: "Enable A/V sync. Only for WebRTC. Useful when watching videos, but may introduce additional latency.", cn: "启用音画同步，仅适用于 WebRTC。观看视频时有帮助，但可能增加延迟。", jp: "音声と映像を同期します。WebRTC 専用です。動画視聴に便利ですが、遅延が増える場合があります。" },
    share_config_dont_trust_remote_timestamp_description: { en: "Do not trust the remote timestamp. May reduce latency in some cases, but can make video less smooth and degrade A/V sync.", cn: "不信任远端时间戳。某些情况下可降低延迟，但可能导致画面不流畅并影响音画同步。", jp: "リモートのタイムスタンプを信頼しません。状況によって遅延を減らせますが、映像が滑らかでなくなり、音声と映像の同期が悪化する場合があります。" },
    remote_config: { en: "Remote Config", cn: "远端配置", jp: "リモート設定" },
    remote_config_readonly_subtitle: { en: "Active stream remote configuration (read-only)", cn: "当前活动串流的远端配置参数（只读）", jp: "現在配信中のリモート設定パラメータ（読み取り専用）" },
    runtime_parameters: { en: "Runtime Parameters", cn: "运行时参数", jp: "ランタイムパラメータ" },
    stream_tools: { en: "Stream tools", cn: "串流工具", jp: "配信ツール" },
    // Pairing & Connection Modals
    connect_device: { en: "Connect Device", cn: "连接设备", jp: "デバイス接続" },
    connect_new_device: { en: "Connect New Device", cn: "连接新设备", jp: "新しいデバイスを接続" },
    ip_address: { en: "IP Address", cn: "IP 地址", jp: "IPアドレス" },
    port_default: { en: "Port", cn: "端口", jp: "ポート" },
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
    android_qr_pair_hint: { en: "Pair with QR code", cn: "使用二维码配对", jp: "QRコードでペアリング" },
    android_qr_hint: { en: "In Wireless debugging on your phone, select “Pair device with QR code” and scan this code.", cn: "请在手机无线调试中选择“使用二维码配对设备”，扫描下方二维码", jp: "端末のワイヤレスデバッグで「QRコードによるデバイスのペア設定」を選び、このコードをスキャンしてください。" },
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
    create_vnc_device: { en: "Create VNC Device", cn: "创建 VNC 设备", jp: "VNC デバイスを作成" },
    password: { en: "Password", cn: "密码", jp: "パスワード" },
    // Global & Device Settings
    global_settings: { en: "Global Settings", cn: "全局设置", jp: "グローバル設定" },
    account_settings: { en: "Account settings", cn: "账户设置", jp: "アカウント設定" },
    account_login: { en: "Sign in with account", cn: "使用账户登录", jp: "アカウントでログイン" },
    passkeys: { en: "Passkeys", cn: "通行密钥", jp: "パスキー" },
    passkey_name: { en: "Passkey name", cn: "密钥名称", jp: "パスキー名" },
    passkey_add: { en: "Add passkey", cn: "添加密钥", jp: "パスキーを追加" },
    passkey_unavailable: { en: "Passkeys require HTTPS, a domain name, and a compatible browser.", cn: "密钥需要 HTTPS、域名和兼容的浏览器。", jp: "パスキーには HTTPS、ドメイン名、対応ブラウザーが必要です。" },
    passkey_empty: { en: "No passkeys registered", cn: "尚未创建密钥", jp: "パスキーは登録されていません" },
    passkey_delete: { en: "Delete passkey", cn: "删除密钥", jp: "パスキーを削除" },
    passkey_delete_confirm: { en: "Delete passkey \"{name}\"?", cn: "确定删除密钥「{name}」？", jp: "パスキー「{name}」を削除しますか？" },
    password_login: { en: "Password login", cn: "密码登录", jp: "パスワードログイン" },
    password_login_hint: { en: "Register a passkey for this domain before disabling password login. Enable it before deleting the last passkey.", cn: "禁用密码登录前，请先为当前域名创建密钥。删除最后一个密钥前，请先启用密码登录。", jp: "パスワードログインを無効にする前に、このドメインのパスキーを登録してください。最後のパスキーを削除する前にパスワードログインを有効にしてください。" },
    current_password: { en: "Current password", cn: "当前密码", jp: "現在のパスワード" },
    new_password: { en: "New password", cn: "新密码", jp: "新しいパスワード" },
    confirm_password: { en: "Confirm password", cn: "确认密码", jp: "パスワードの確認" },
    change_password: { en: "Change password", cn: "修改密码", jp: "パスワードを変更" },
    password_mismatch: { en: "Passwords do not match", cn: "两次输入的密码不一致", jp: "パスワードが一致しません" },
    account_saved: { en: "Account settings updated", cn: "账户设置已更新", jp: "アカウント設定を更新しました" },
    global_settings_subtitle: { en: "Configure default universal stream parameters and system options", cn: "配置默认通用串流参数与系统全局选项", jp: "デフォルトの共通配信パラメータとシステム設定" },
    universal_stream_defaults: { en: "Universal Stream Defaults", cn: "通用串流默认参数", jp: "共通ストリーミング既定値" },
    general_settings: { en: "General Settings", cn: "全局选项", jp: "全般設定" },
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
    file_drop_title: { en: "Release to send to device", cn: "松开鼠标，发送到设备", jp: "離すとデバイスに送信します" },
    file_drop_hint: { en: "APKs will be installed automatically; other files will be pushed to the device", cn: "APK 将自动安装，其他文件将推送到设备", jp: "APK は自動でインストールされ、その他のファイルはデバイスに転送されます" },
    file_session_not_ready: { en: "Session not ready, cannot send file", cn: "会话未就绪，无法发送文件", jp: "セッションの準備ができていないため、ファイルを送信できません" },
    file_sending: { en: "Sending {name}…", cn: "正在发送 {name}…", jp: "{name} を送信中…" },
    file_done: { en: "Done", cn: "完成", jp: "完了" },
    file_send_failed: { en: "Failed to send {name}: {msg}", cn: "发送 {name} 失败：{msg}", jp: "{name} の送信に失敗しました：{msg}" },
    // Translation Keys
    transport_protocol: { en: "Transport Protocol", cn: "传输协议", jp: "転送プロトコル" },
    protocol_transport: { en: "Transport Protocol", cn: "传输协议", jp: "転送プロトコル" },
    video_codec: { en: "Video Codec", cn: "视频编码", jp: "ビデオコーデック" },
    audio_codec: { en: "Audio Codec", cn: "音频编码", jp: "オーディオコーデック" },
    user_language: { en: "User Language", cn: "用户语言", jp: "表示言語" },
    translate_llm_endpoint: { en: "Translation LLM Endpoint", cn: "翻译 LLM 接口地址", jp: "翻訳 LLM エンドポイント" },
    translate_llm_secret: { en: "Translation LLM API Key", cn: "翻译 LLM 密钥", jp: "翻訳 LLM API キー" },
    translate_llm_model: { en: "Translation LLM Model", cn: "翻译 LLM 模型", jp: "翻訳 LLM モデル" },
    translate_llm_system_prompt: { en: "Translation System Prompt", cn: "翻译系统提示词", jp: "翻訳システムプロンプト" },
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
    dont_trust_remote_timestamp: { en: "Don't Trust Remote Timestamp", cn: "不信任远端时间戳", jp: "リモートタイムスタンプを信頼しない" },
    max_fps: { en: "Max FPS", cn: "最大 FPS", jp: "最大 FPS" },
    frame_rate: { en: "Frame Rate", cn: "帧率", jp: "フレームレート" },
    resolution: { en: "Resolution", cn: "分辨率", jp: "解像度" },
    intra_refresh: { en: "Intra Refresh", cn: "帧内刷新", jp: "イントラリフレッシュ" },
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
    uhid_gamepad: { en: "UHID Gamepad", cn: "UHID 手柄", jp: "UHID ゲームパッドモード" },
    gamestream_touch_on: { en: "Touch mode enabled", cn: "触控模式已开启", jp: "タッチモードを有効にしました" },
    gamestream_touch_off: { en: "Touch mode disabled", cn: "触控模式已关闭", jp: "タッチモードを無効にしました" },
    gamestream_trackpad_on: { en: "Trackpad mode enabled", cn: "触摸板模式已开启", jp: "トラックパッドモードを有効にしました" },
    file_manager: { en: "Files", cn: "文件管理器", jp: "ファイル管理" },
    file_close: { en: "Close", cn: "关闭", jp: "閉じる" },
    file_parent: { en: "Parent directory", cn: "上一级目录", jp: "親フォルダー" },
    file_refresh: { en: "Refresh", cn: "刷新", jp: "更新" },
    file_access_denied: { en: "Access denied or path does not exist", cn: "无权限访问或路径不存在", jp: "アクセス権がないか、パスが存在しません" },
    file_loading: { en: "Loading…", cn: "正在加载…", jp: "読み込み中…" },
    file_empty: { en: "This directory is empty", cn: "此目录为空", jp: "このフォルダーは空です" },
    file_downloading: { en: "Downloading {name}…", cn: "正在下载 {name}…", jp: "{name} をダウンロード中…" },
    file_error: { en: "Error: {msg}", cn: "错误：{msg}", jp: "エラー：{msg}" },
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

    // --- 商店导航与基础操作 ---
    store_title: { en: "Plugin Store", cn: "插件商店", jp: "プラグインストア" },
    store_tab_discover: { en: "Discover", cn: "发现商店", jp: "ストア" },
    store_tab_installed: { en: "Installed", cn: "已安装管理", jp: "インストール済み" },
    store_tab_dev: { en: "Developer", cn: "本地调试", jp: "開発者デバッグ" },
    store_close: { en: "Close (Esc)", cn: "关闭 (Esc)", jp: "閉じる (Esc)" },
    store_search_placeholder: { en: "Search plugins by name, ID, author, or tag...", cn: "搜索插件名称、ID、作者或标签...", jp: "プラグイン名、ID、作者、タグで検索..." },
    store_btn_refresh: { en: "Refresh", cn: "刷新列表", jp: "更新" },
    store_loading: { en: "Fetching plugin registry...", cn: "正在从商店源拉取插件清单...", jp: "ストアからプラグイン一覧を取得中..." },
    store_fetch_error: { en: "Failed to load plugin list", cn: "商店列表加载失败", jp: "プラグイン一覧の読み込みに失敗しました" },
    store_invalid_registry: { en: "Invalid registry.json format: missing plugins array", cn: "registry.json 格式无效：缺少 plugins 数组", jp: "無効な registry.json 形式です：plugins 配列がありません" },
    store_empty_discover: { en: "No matching community plugins found", cn: "未找到匹配的社区插件", jp: "一致するコミュニティプラグインが見つかりません" },

    // --- 平台、能力、协议与分类筛选 ---
    store_filter_all_platforms: { en: "All Platforms", cn: "全部平台", jp: "すべてのプラットフォーム" },
    store_filter_all_categories: { en: "All Categories", cn: "全部分类", jp: "すべてのカテゴリ" },
    store_category_input: { en: "Input", cn: "输入控制", jp: "入力制御" },
    store_category_gamepad: { en: "Gamepad", cn: "游戏手柄", jp: "ゲームパッド" },
    store_category_utilities: { en: "Utilities", cn: "实用工具", jp: "ユーティリティ" },
    store_category_automation: { en: "Automation", cn: "自动化与宏", jp: "自動化・マクロ" },
    store_category_display: { en: "Display & HUD", cn: "画面与悬浮窗", jp: "画面・HUD" },
    store_category_agent_tool: { en: "Agent Tools", cn: "Agent 工具", jp: "Agent ツール" },
    store_category_agent_skill: { en: "Agent Skills", cn: "Agent 技能", jp: "Agent スキル" },

    store_platform_android: { en: "Android", cn: "Android", jp: "Android" },
    store_platform_linux: { en: "Linux", cn: "Linux", jp: "Linux" },
    store_platform_windows: { en: "Windows", cn: "Windows", jp: "Windows" },
    store_platform_macos: { en: "macOS", cn: "macOS", jp: "macOS" },
    store_platform_unknown: { en: "Other Platform", cn: "其他平台", jp: "その他のプラットフォーム" },

    store_ability_can_clipboard: { en: "Clipboard Sync", cn: "剪贴板同步", jp: "クリップボード同期" },
    store_ability_can_uhid: { en: "UHID Virtual Hardware", cn: "UHID 虚拟外设", jp: "UHID 仮想ハードウェア" },
    store_ability_can_input: { en: "Input Control", cn: "远程输入控制", jp: "入力制御" },
    store_ability_can_audio: { en: "Audio Stream", cn: "音频传输", jp: "オーディオストリーム" },
    store_ability_can_video: { en: "Video Stream", cn: "视频画面流", jp: "ビデオストリーム" },

    store_protocol_scrcpy: { en: "Scrcpy", cn: "Scrcpy", jp: "Scrcpy" },
    store_protocol_sunshine: { en: "Sunshine", cn: "Sunshine", jp: "Sunshine" },
    store_protocol_gamestream: { en: "GameStream", cn: "GameStream", jp: "GameStream" },
    store_protocol_vnc: { en: "VNC", cn: "VNC", jp: "VNC" },
    store_protocol_unknown: { en: "Other Protocol", cn: "其他协议", jp: "その他のプロトコル" },

    // --- 卡片与详情页 ---
    store_by_author: { en: "by {author}", cn: "by {author}", jp: "作者: {author}" },
    store_perm_count: { en: "{count} permissions", cn: "申请 {count} 项权限", jp: "{count} 個の権限を要求" },
    store_btn_details: { en: "Details", cn: "详情", jp: "詳細" },
    store_btn_install: { en: "Install", cn: "安装", jp: "インストール" },
    store_btn_uninstall: { en: "Uninstall", cn: "卸载", jp: "アンインストール" },
    store_badge_installed: { en: "Installed", cn: "已安装", jp: "インストール済み" },
    store_detail_title: { en: "Plugin Details & Permissions", cn: "插件详情与权限审查", jp: "プラグイン詳細と権限の確認" },
    store_detail_subtitle: { en: "{name} ({id} v{version})", cn: "{name} ({id} v{version})", jp: "{name} ({id} v{version})" },
    store_detail_entry_url: { en: "Entry URL: {url}", cn: "入口地址: {url}", jp: "エントリーURL: {url}" },

    // --- 运行环境要求 ---
    store_req_section_title: { en: "Runtime Environment Requirements", cn: "运行环境要求", jp: "動作環境要件" },
    store_req_platforms: { en: "Supported Platforms", cn: "支持平台", jp: "対応プラットフォーム" },
    store_req_abilities: { en: "Required Device Capabilities", cn: "所需设备能力", jp: "必要なデバイス機能" },
    store_req_protocols: { en: "Supported Streaming Protocols", cn: "支持串流协议", jp: "対応ストリーミングプロトコル" },
    store_req_all_platforms: { en: "All Platforms", cn: "全平台通用", jp: "全プラットフォーム対応" },
    store_req_no_abilities: { en: "No Special Capabilities Required", cn: "无特殊设备能力要求", jp: "特別なデバイス機能は不要" },
    store_req_all_protocols: { en: "All Protocols", cn: "支持所有串流协议", jp: "全ストリーミングプロトコル対応" },

    // --- 权限审查 ---
    store_perm_section_title: { en: "Requested Permissions", cn: "申请权限清单", jp: "要求される権限" },
    store_perm_empty: { en: "This plugin does not request any sensitive permissions.", cn: "该插件未申请任何敏感权限。", jp: "このプラグインは機密権限を要求していません。" },
    store_perm_custom_desc: { en: "Custom or extended permission declared by the plugin", cn: "插件声明的自定义或扩展权限", jp: "プラグインが宣言したカスタムまたは拡張権限" },
    store_perm_level_high: { en: "Sensitive", cn: "敏感权限", jp: "機密権限" },
    store_perm_level_warn: { en: "Control", cn: "控制权限", jp: "制御権限" },
    store_perm_level_safe: { en: "Basic", cn: "基础权限", jp: "基本権限" },

    // store_perm_input_mouse_label: { en: "Mouse Control", cn: "鼠标控制", jp: "マウス制御" },
    // store_perm_input_mouse_desc: { en: "Send mouse movement, clicks, and scroll events to the remote device", cn: "发送鼠标移动、点击与滚轮事件到远端设备", jp: "リモートデバイスへマウス移動・クリック・スクロールイベントを送信" },
    // store_perm_input_keyboard_label: { en: "Keyboard Control", cn: "键盘控制", jp: "キーボード制御" },
    // store_perm_input_keyboard_desc: { en: "Send keystrokes and shortcut combinations to the remote device", cn: "发送按键与组合快捷键到远端设备", jp: "リモートデバイスへキー入力やショートカットを送信" },
    // store_perm_input_touch_label: { en: "Touch Simulation", cn: "触控模拟", jp: "タッチ操作エミュレーション" },
    // store_perm_input_touch_desc: { en: "Inject single-touch or multi-touch gestures onto the remote screen", cn: "向远端屏幕注入单点或多点触控手势", jp: "リモート画面へシングル・マルチタッチジェスチャーを送信" },
    // store_perm_input_gamepad_label: { en: "Gamepad Emulation", cn: "手柄仿真", jp: "ゲームパッドエミュレーション" },
    // store_perm_input_gamepad_desc: { en: "Create virtual controllers and send analog stick and button inputs", cn: "创建虚拟手柄并发送摇杆与按键输入", jp: "仮想コントローラーを作成しスティックやボタン入力を送信" },
    // store_perm_clipboard_read_label: { en: "Read Clipboard", cn: "读取剪贴板", jp: "クリップボード読み取り" },
    // store_perm_clipboard_read_desc: { en: "Read local or synced remote clipboard contents", cn: "读取本地或远端同步的剪贴板内容", jp: "ローカルまたはリモート同期されたクリップボードの内容を読み取り" },
    // store_perm_clipboard_write_label: { en: "Write Clipboard", cn: "写入剪贴板", jp: "クリップボード書き込み" },
    // store_perm_clipboard_write_desc: { en: "Write text to the local or remote device clipboard", cn: "向本地或远端设备写入剪贴板文本", jp: "ローカルまたはリモートデバイスのクリップボードへテキストを書き込み" },
    // store_perm_net_custom_label: { en: "Extended Message Channel", cn: "扩展消息通道", jp: "拡張メッセージチャネル" },
    // store_perm_net_custom_desc: { en: "Send and receive custom plugin protocol packets (0x80–0xFE)", cn: "收发插件自定义协议数据包 (0x80–0xFE)", jp: "プラグイン独自のプロトコルパケット (0x80–0xFE) を送受信" },
    // store_perm_net_raw_label: { en: "Raw Packet Transmission", cn: "底层原始发包", jp: "生パケット送信" },
    // store_perm_net_raw_desc: { en: "Send arbitrary binary frames directly over the control connection", cn: "直接向控制连接发送任意二进制数据帧", jp: "制御接続へ任意のバイナリフレームを直接送信" },
    // store_perm_screen_read_label: { en: "Read Screen Data", cn: "读取画面信息", jp: "画面情報の読み取り" },
    // store_perm_screen_read_desc: { en: "Access remote canvas dimensions, video stream frames, or screenshots", cn: "读取远程画布尺寸、视频流帧或截图数据", jp: "リモートキャンバスのサイズ、映像フレーム、スクリーンショットを取得" },
    // store_perm_ui_toolbar_label: { en: "Toolbar Buttons", cn: "工具栏按钮", jp: "ツールバーボタン" },
    // store_perm_ui_toolbar_desc: { en: "Add action buttons or separators to the top control bar", cn: "在顶部控制栏添加操作按钮或分隔符", jp: "上部コントロールバーに操作ボタンや区切り線を追加" },
    // store_perm_ui_overlay_label: { en: "Screen Overlay", cn: "屏幕悬浮层", jp: "画面オーバーレイ" },
    // store_perm_ui_overlay_desc: { en: "Render custom overlay UI above the remote video screen", cn: "在远程视频画面上方渲染自定义浮层 UI", jp: "リモート映像の上にカスタムオーバーレイ UI を描画" },
    store_perm_storage_label: { en: "Local Storage", cn: "本地配置存储", jp: "ローカルストレージ" },
    store_perm_storage_desc: { en: "Save isolated plugin settings in browser localStorage", cn: "在浏览器 localStorage 中保存插件独立配置", jp: "ブラウザの localStorage にプラグイン固有の設定を保存" },

    store_btn_cancel: { en: "Cancel", cn: "取消", jp: "キャンセル" },
    store_btn_confirm_install: { en: "Authorize & Install", cn: "确认授权并安装", jp: "許可してインストール" },
    store_btn_installing: { en: "Installing...", cn: "正在安装...", jp: "インストール中..." },
    store_install_failed: { en: "Plugin installation failed: {error}", cn: "插件安装失败: {error}", jp: "プラグインのインストールに失敗しました: {error}" },

    // --- 已安装管理 ---
    store_empty_installed: { en: "No plugins registered yet", cn: "当前没有已注册的插件", jp: "登録されているプラグインはありません" },
    store_section_external: { en: "Community & External Plugins", cn: "社区与外部插件", jp: "コミュニティ・外部プラグイン" },
    store_section_builtin: { en: "Built-in System Plugins", cn: "系统内置能力插件", jp: "システム組み込みプラグイン" },
    store_section_empty: { en: "No {section}", cn: "暂无{section}", jp: "{section}はありません" },
    store_status_disabled: { en: "Disabled", cn: "已禁用", jp: "無効" },
    store_status_error: { en: "Load Error", cn: "加载异常", jp: "読み込みエラー" },
    store_status_running: { en: "Running", cn: "运行中", jp: "実行中" },
    store_status_standby: { en: "Standby (Device Mismatch)", cn: "待命 (设备不匹配)", jp: "待機中 (デバイス不一致)" },
    store_toggle_title: { en: "Enable / Disable Plugin", cn: "热插拔启用/禁用", jp: "プラグインの有効/無効を切り替え" },
    store_btn_reload: { en: "Hot Reload", cn: "热重载", jp: "ホットリロード" },
    store_btn_remove: { en: "Uninstall Plugin", cn: "卸载插件", jp: "プラグインを削除" },
    store_settings_save: { en: "Save", cn: "保存", jp: "保存" },
    store_settings_reset: { en: "Reset to Default", cn: "恢复默认", jp: "デフォルトに戻す" },
    store_btn_settings: { en: "Plugin Settings", cn: "插件设置", jp: "プラグイン設定" },

    // --- 新增精简权限（可直接追加到 i18n 字典中） ---
    store_perm_input_label: { en: "Input Control", cn: "输入控制", jp: "入力制御" },
    store_perm_input_desc: {
        en: "Send mouse, keyboard, touch, gamepad, and UHID events, and request pointer lock.",
        cn: "发送鼠标、键盘、触摸、手柄与 UHID 输入事件，以及请求指针锁定。",
        jp: "マウス・キーボード・タッチ・ゲームパッド・UHID入力の送信およびポインターロックの要求。",
    },
    store_perm_clipboard_label: { en: "Clipboard Access", cn: "剪贴板读写", jp: "クリップボード" },
    store_perm_clipboard_desc: {
        en: "Read from and write to the remote device's clipboard.",
        cn: "读取和写入远端设备的剪贴板内容。",
        jp: "リモート端末のクリップボードの読み取りおよび書き込み。",
    },
    store_perm_screen_label: { en: "Screen & Stream", cn: "画面与流读取", jp: "画面・ストリーム取得" },
    store_perm_screen_desc: {
        en: "Read remote and super-resolution canvas frames, stream worker, and rendering stats.",
        cn: "读取远端与超分画布、视频流 Worker 及渲染统计信息。",
        jp: "リモート画面・超解像キャンバス、ストリームWorker、描画統計へのアクセス。",
    },
    store_perm_ui_label: { en: "UI & Toolbar", cn: "界面与工具栏", jp: "UI・ツールバー" },
    store_perm_ui_desc: {
        en: "Add toolbar buttons, customize toolbar layout, inject styles, and create screen overlays.",
        cn: "添加工具栏按钮、调整工具栏布局、注入样式以及创建屏幕叠加层。",
        jp: "ツールバーボタンの追加、レイアウト変更、スタイル注入、オーバーレイの作成。",
    },
    store_perm_network_label: { en: "Network Protocol", cn: "网络与自定义协议", jp: "ネットワーク・独自プロトコル" },
    store_perm_network_desc: {
        en: "Send and receive custom protocol opcodes or raw binary packets over the control channel.",
        cn: "通过控制通道收发自定义 Opcode 数据包或发送原始二进制包。",
        jp: "制御チャネル経由でのカスタムOpcode送受信および生バイナリパケット送信。",
    },

    // --- 如需一并对齐已有两项，可参考替换 ---
    store_perm_storage_label: { en: "Local Storage", cn: "本地存储", jp: "ローカルストレージ" },
    store_perm_storage_desc: {
        en: "Save and read plugin settings in isolated local storage (granted by default).",
        cn: "在插件专属的隔离存储空间中读写配置数据（默认授予）。",
        jp: "プラグイン専用の隔離ストレージに設定データを保存・読み込み（デフォルト許可）。",
    },
    store_perm_system_label: { en: "System Control", cn: "系统级权限", jp: "システム制御" },
    store_perm_system_desc: {
        en: "Access internal host system operations such as synchronizing input surface bounds.",
        cn: "调用宿主内部系统级操作（如同步输入层边界等）。",
        jp: "入力サーフェス領域の同期など、ホスト内部のシステム操作を実行。",
    },

    // --- 本地调试 ---
    store_dev_title: { en: "Local Developer Loader", cn: "本地开发者调试加载器", jp: "ローカル開発者デバッグローダー" },
    store_dev_desc: {
        en: "Run <code>npm run build && npm run preview</code> in the <code>scrmux-plugins</code> repository, then enter the local ESM bundle URL below to mount and hot-debug in real time.",
        cn: "在 <code>scrmux-plugins</code> 仓库运行 <code>npm run build && npm run preview</code> 后，可直接输入本地 ESM 产物地址进行实时挂载与热调试。",
        jp: "<code>scrmux-plugins</code> リポジトリで <code>npm run build && npm run preview</code> を実行後、ローカルの ESM ビルド URL を入力してリアルタイムにマウント・デバッグできます。",
    },

    // --- Toolbar Layout ---
    toolbar_layout_title: { en: "Toolbar Layout", cn: "控制栏布局", jp: "ツールバー配置" },
    toolbar_layout_desc: {
        en: "Drag or use arrows to reorder. Fold separators collapse buttons until the next separator.",
        cn: "拖拽或使用箭头调整顺序。可折叠分隔符会收起其后方所有按钮，直到下一个分隔符。",
        jp: "ドラッグまたは矢印で並べ替えます。折りたたみ区切りは次の区切りまでのボタンを収納します。"
    },
    toolbar_layout_add_sep: { en: "Separator", cn: "普通分隔符", jp: "区切り線" },
    toolbar_layout_add_fold: { en: "Fold Group", cn: "可折叠分隔符", jp: "折りたたみ区切り" },
    toolbar_layout_reset: { en: "Reset Default", cn: "恢复默认", jp: "デフォルトに戻す" },
    toolbar_layout_reset_done: { en: "Toolbar layout reset to default", cn: "已恢复默认控制栏布局", jp: "ツールバー配置をリセットしました" },
    toolbar_layout_hint: {
        en: "Changes apply immediately. Inactive device buttons keep their slot.",
        cn: "修改实时生效；当前设备不支持的按钮会保留排序占位。",
        jp: "変更は即座に反映されます。非対応デバイスのボタンも位置を保持します。"
    },
    toolbar_layout_done: { en: "Done", cn: "完成", jp: "完了" },
    toolbar_layout_sep_label: { en: "Separator", cn: "普通分隔符", jp: "区切り線" },
    toolbar_layout_system_anchor: { en: "System Anchor", cn: "系统区锚点", jp: "システム基準" },
    toolbar_layout_fold_label: { en: "Collapsible Group (Fold)", cn: "可折叠分隔符", jp: "折りたたみ区切り" },
    toolbar_layout_folded_badge: { en: "Folded", cn: "已折叠", jp: "収納対象" },
    toolbar_layout_active: { en: "Active", cn: "已挂载", jp: "有効" },
    toolbar_layout_standby: { en: "Standby", cn: "待机占位", jp: "待機中" },

    store_dev_placeholder: { en: "http://localhost:4173/plugins/macro-bar/index.js", cn: "http://localhost:4173/plugins/macro-bar/index.js", jp: "http://localhost:4173/plugins/macro-bar/index.js" },
    store_dev_load: { en: "Load & Mount", cn: "加载并挂载", jp: "読み込んでマウント" },
    store_dev_loading: { en: "Loading...", cn: "加载中...", jp: "読み込み中..." },
    store_dev_invalid_module: { en: "Target module does not default-export a valid definePlugin({...}) object", cn: "目标模块未默认导出有效的 definePlugin({...}) 对象", jp: "対象モジュールが有効な definePlugin({...}) オブジェクトをデフォルトエクスポートしていません" },
    store_dev_load_failed: { en: "Failed to load local plugin: {error}", cn: "本地插件加载失败: {error}", jp: "ローカルプラグインの読み込みに失敗しました: {error}" },

    toolbar_layout_push_cloud: { en: "Push to Cloud", cn: "推送到云端", jp: "クラウドにプッシュ" },
    toolbar_layout_pull_cloud: { en: "Pull from Cloud", cn: "从云端拉取", jp: "クラウドから取得" },
    toolbar_layout_push_done: { en: "Pushed to Cloud", cn: "已推送到云端", jp: "クラウドにプッシュ済み" },
    toolbar_layout_pull_done: { en: "Pulled from Cloud", cn: "已从云端拉取", jp: "クラウドから取得済み" },
    toolbar_layout_pull_empty: { en: "No Cloud Data", cn: "云端无数据", jp: "クラウドにデータがありません" },
    toolbar_layout_sync_unauthorized: { en: "Unauthorized", cn: "未授权", jp: "未認可" },
    toolbar_layout_sync_failed: { en: "Sync Failed", cn: "同步失败", jp: "同期に失敗しました" },

};

const languageLocales = { en: 'en', zh: 'cn', ja: 'jp' };
const STORAGE_KEY = 'scrmux_lang';
const ACTIVE_LANG_CLASSES = ['active', 'text-[var(--md-sys-color-primary)]', 'font-bold'];

function pickInitialLang() {
    const supported = Object.keys(languageLocales);
    const stored = localStorage.getItem(STORAGE_KEY);
    if (supported.includes(stored)) return stored;
    const browser = (navigator.language || '').slice(0, 2);
    return supported.includes(browser) ? browser : 'en';
}

class I18n {
    constructor() {
        this.lang = pickInitialLang();
    }

    setLang(lang) {
        if (!Object.hasOwn(languageLocales, lang)) return;
        this.lang = lang;
        localStorage.setItem(STORAGE_KEY, lang);
        this.apply();
    }

    // Look up `key` in the current locale, fall back to English, then to the key
    // itself; `{name}` placeholders are filled from `params`.
    t(key, params) {
        const entry = translations[key] || {};
        const text = entry[languageLocales[this.lang]] || entry.en || key;
        if (!params || typeof params !== 'object') return text;
        return text.replace(/\{(\w+)\}/g, (match, name) =>
            Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match);
    }

    apply() {
        document.documentElement.lang = this.lang === 'zh' ? 'zh-CN' : this.lang;

        for (const el of document.querySelectorAll('[data-i18n]')) {
            const text = this.t(el.getAttribute('data-i18n'));
            if (el.tagName === 'INPUT' && el.hasAttribute('placeholder')) {
                el.placeholder = text;
            } else {
                el.textContent = text;
            }
        }
        for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
            el.placeholder = this.t(el.getAttribute('data-i18n-placeholder'));
        }
        for (const el of document.querySelectorAll('[data-i18n-title]')) {
            el.title = this.t(el.getAttribute('data-i18n-title'));
        }

        for (const btn of document.querySelectorAll('.lang-btn')) {
            const selected = btn.dataset.lang === this.lang;
            btn.classList.toggle('text-gray-400', !selected);
            ACTIVE_LANG_CLASSES.forEach((cls) => btn.classList.toggle(cls, selected));
        }
    }
}

export const i18n = new I18n();
export default i18n;

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => i18n.apply());
} else {
    i18n.apply();
}

