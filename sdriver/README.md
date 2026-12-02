## 配对时

### Android

同一 mDNS 服务发现的地址会合并；后端按 IPv4 优先、IPv6 其次尝试。

配对码和二维码配对都使用这套规则。只有超时、连接拒绝等连接类错误才会尝试下一个地址；配对码错误不会重试。

手动输入时只使用输入的地址。地址排序 · 重试逻辑

### GameStream

双栈地址满足关联条件时合并显示。如果其中一个地址已有本地配对凭据，优先选择它；否则使用发现结果排序后的第一个地址，不保证是 IPv4。

配对请求只发送选中的一个 device_ip，失败后不会自动尝试另一个地址；手动配对使用手动输入的地址。

凭据按 IP 分别保存；IPv4 已配对不代表 IPv6 也有本地凭据。


### 开始串流时
前端在 launchStream 中生成参数：

Android：发送记录里的 device_ip；但 scrcpy 实际使用的是 device_id，即 ADB serial，通过 adb -s 选设备。如果是 IPv6-only 记录，device_ip 可能为空，但 serial 仍可包含 IPv6 地址。

GameStream：依次取 device_connection_ip → device_ip → device_ipv6。其中 device_connection_ip 由后端优先选择原有且有凭据的地址，再选其他有凭据的地址。

设备配置中的同名参数会覆盖前端上述默认值。GameStream 串流时不会因选中地址不可达而自动切换：即使另一个地址的状态探测成功，所选地址仍可能连接失败。若加入已有串流，则复用现有连接。

Android 和 GameStream 的视频码率以 Mbps 设置（1–100），滑条按步长调整，数字框可输入小数，例如 `8.5` 表示 8.5 Mbps。实际码率分别四舍五入到 bps 和 kbps。带单位后缀的旧设备配置会迁移为 Mbps 数字，非整数值四舍五入；迁移后不在范围内的值需要手动调整。