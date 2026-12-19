package sdriver

type EventType uint8

type Event interface {
	Type() EventType
}

type SampleEvent interface {
	Event
	GetContent() []byte
}

const (
	// Basic Events
	EVENT_TYPE_KEY    EventType = 0x00
	EVENT_TYPE_MOUSE  EventType = 0x01
	EVENT_TYPE_TOUCH  EventType = 0x02
	EVENT_TYPE_SCROLL EventType = 0x03
	EVENT_TYPE_PEN    EventType = 0x04

	// Clipboard Events Agent -> Driver
	EVENT_TYPE_GET_CLIPBOARD EventType = 0x08
	EVENT_TYPE_SET_CLIPBOARD EventType = 0x09

	EVENT_TYPE_ANDROID_START_APP EventType = 0x10
	// Clipboard Events Driver -> Agent -> Web
	EVENT_TYPE_RECEIVE_CLIPBOARD EventType = 0x17

	// Command
	EVENT_TYPE_DISPLAY_OFF EventType = 0x0A
	EVENT_TYPE_ROTATE      EventType = 0x0B

	// UHID Events
	EVENT_TYPE_UHID_CREATE  EventType = 0x0C
	EVENT_TYPE_UHID_INPUT   EventType = 0x0D
	EVENT_TYPE_UHID_DESTROY EventType = 0x0E

	EVENT_TYPE_OPEN_HARD_KEYBOARD_SETTINGS EventType = 0x0F
	EVENT_TYPE_RESET_VIDEO                 EventType = 0x11
	EVENT_TYPE_GS_GAMEPAD                  EventType = 0x20
	EVENT_TYPE_TEXT                        EventType = 0x21

	EVENT_TYPE_REQ_IDR EventType = EVENT_TYPE_RESET_VIDEO
	// -> Web Toast Message
	EVENT_TYPE_TEXT_MSG EventType = 0x64
	// MCP input events from the agent to the driver
	EVENT_TYPE_MCP_INPUT EventType = 0x80
	// When resolution changes
	EVENT_TYPE_UPDATE_VIDEO_META EventType = 0x65
	// This event will be handled by the nexus. Wouldn't be forwarded to the sdriver.
	EVENT_TYPE_PING_NEXUS         EventType = 0x66 // FRONTEND -> NEXUS -> FRONTEND
	EVENT_TYPE_REQUEST_REMOTE_RTT EventType = 0x67 // FRONTEND -> NEXUS -> REMOTE
	EVENT_TYPE_RESP_REMOTE_RTT    EventType = 0x68 // REMOTE -> NEXUS -> FRONTEND

	// EVENT_TYPE_ANDROID_FILE_PUSH EventType = 0x67
)

// 鼠标动作枚举
const (
	INPUT_ACTION_DOWN        uint8 = 0
	INPUT_ACTION_UP          uint8 = 1
	INPUT_ACTION_MOVE        uint8 = 2
	INPUT_ACTION_CANCEL      uint8 = 3
	INPUT_ACTION_HOVER       uint8 = 4
	INPUT_ACTION_BUTTON_ONLY uint8 = 5 // 新增：悬停/静止时仅侧键变化
	INPUT_ACTION_HOVER_LEAVE uint8 = 6 // 新增：笔尖离开感应区（非常重要）
)

const (
	PEN_TOOL_UNKNOWN uint8 = 0x00
	PEN_TOOL_PEN     uint8 = 0x01
	PEN_TOOL_ERASER  uint8 = 0x02

	PEN_BTN_PRIMARY   uint8 = 0x01 // 第一侧键 (对应浏览器 buttons & 2)
	PEN_BTN_SECONDARY uint8 = 0x02 // 第二侧键
	PEN_BTN_TERTIARY  uint8 = 0x04 // 第三侧键

	PEN_ROT_UNKNOWN  uint16 = 0xFFFF
	PEN_TILT_UNKNOWN uint8  = 0xFF
)

const (
	BUTTON_PRIMARY   uint32 = 1 << 0 // 1: 左键
	BUTTON_SECONDARY uint32 = 1 << 1 // 2: 右键
	BUTTON_TERTIARY  uint32 = 1 << 2 // 4: 中键
	BUTTON_X1        uint32 = 1 << 3 // 8: 侧键后退
	BUTTON_X2        uint32 = 1 << 4 // 16: 侧键前进
)

const (
	COPY_KEY_NONE uint8 = 0
	COPY_KEY_COPY uint8 = 1
	COPY_KEY_CUT  uint8 = 2
)

type RequestRemoteRTTEvent struct{}

func (e RequestRemoteRTTEvent) Type() EventType {
	return EVENT_TYPE_REQUEST_REMOTE_RTT
}

type RespRemoteRTTEvent struct {
	RTT uint32 // 4B (offset 0)
}

func (e RespRemoteRTTEvent) Type() EventType {
	return EVENT_TYPE_RESP_REMOTE_RTT
}

type MCPInputEvent struct {
	RemoteUUID string    // 16B (offset 0)
	PointerID  uint64    // 8B  (offset 16)
	PosX       uint32    // 4B  (offset 24)
	PosY       uint32    // 4B  (offset 28)
	DX         int32     // 4B  (offset 32)
	DY         int32     // 4B  (offset 36)
	Buttons    uint32    // 4B  (offset 40)
	Key        uint32    // 4B  (offset 44)
	Pressure   uint16    // 2B  (offset 48)
	InputType  EventType // 1B  (offset 50)
	Action     uint8     // 1B  (offset 51)
	// 4B tail padding -> 56B
}

func (e MCPInputEvent) Type() EventType {
	return EVENT_TYPE_MCP_INPUT
}

type TouchEvent struct {
	Action    uint8
	PointerID uint64
	PosX      uint32
	PosY      uint32
	// Width     uint16
	// Height    uint16
	Pressure uint16
	Buttons  uint32
}

func (e TouchEvent) Type() EventType {
	return EVENT_TYPE_TOUCH
}

type PenEvent struct {
	Action   uint8  // DOWN / UP / MOVE / CANCEL / HOVER / BUTTON_ONLY / HOVER_LEAVE
	ToolType uint8  // 0=Unknown, 1=Pen, 2=Eraser
	Buttons  uint8  // Bitmask: 1=Primary, 2=Secondary, 4=Tertiary
	PosX     uint16 // 0..65535
	PosY     uint16 // 0..65535
	Pressure uint16 // 0..65535（Hover 时可传 0）
	Rotation uint16 // 0..360 度，未知传 0xFFFF
	Tilt     uint8  // 0..90 度（与屏幕法线夹角），未知传 0xFF
}

func (e PenEvent) Type() EventType {
	return EVENT_TYPE_PEN
}

type MouseEvent struct {
	Action      uint8
	DX          int32
	DY          int32
	Buttons     uint32
	WheelDeltaX int16
	WheelDeltaY int16
}

func (e MouseEvent) Type() EventType {
	return EVENT_TYPE_MOUSE
}

// AbsMouseEvent positions the pointer at a normalized (0-65535) coordinate.
// Action DOWN/UP additionally presses/releases Buttons; MOVE only moves.
type AbsMouseEvent struct {
	Action  uint8
	PosX    uint32
	PosY    uint32
	Buttons uint32
}

func (e AbsMouseEvent) Type() EventType {
	return EVENT_TYPE_MOUSE
}

type KeyEvent struct {
	Action    uint8
	KeyCode   uint32
	Repeat    uint32 // 重复次数
	Modifiers uint32 // 修饰键状态 (例如 Ctrl/Alt/Shift)
}

func (e KeyEvent) Type() EventType {
	return EVENT_TYPE_KEY
}

type TextEvent struct {
	Text string
}

func (e TextEvent) Type() EventType {
	return EVENT_TYPE_TEXT
}

type ScrollEvent struct {
	PosX uint32
	PosY uint32
	// Width   uint16
	// Height  uint16
	HScroll int16
	VScroll int16
	Buttons uint32
}

func (e ScrollEvent) Type() EventType {
	return EVENT_TYPE_SCROLL
}

type RotateEvent struct {
}

type AndroidStartAppEvent struct {
	PackageName string
}

func (e AndroidStartAppEvent) Type() EventType {
	return EVENT_TYPE_ANDROID_START_APP
}

func (e RotateEvent) Type() EventType {
	return EVENT_TYPE_ROTATE
}

type UHIDCreateEvent struct {
	ID             uint16 // 设备 ID (对应官方的 id 字段)
	VendorID       uint16
	ProductID      uint16
	NameSize       uint8
	Name           []byte
	ReportDescSize uint16
	ReportDesc     []byte
}

func (e UHIDCreateEvent) Type() EventType {
	return EVENT_TYPE_UHID_CREATE
}

type UHIDInputEvent struct {
	ID   uint16 // 设备 ID (对应官方的 id 字段)
	Size uint16
	Data []byte
}

func (e UHIDInputEvent) Type() EventType {
	return EVENT_TYPE_UHID_INPUT
}

type UHIDDestroyEvent struct {
	ID uint16 // 设备 ID (对应官方的 id 字段)
}

func (e UHIDDestroyEvent) Type() EventType {
	return EVENT_TYPE_UHID_DESTROY
}

type StartAppEvent struct {
	PackageName string
}

type IDRReqEvent struct{}

func (e IDRReqEvent) Type() EventType {
	return EVENT_TYPE_REQ_IDR
}

type GamepadEvent struct {
	ControllerNumber  uint8
	ActiveGamepadMask uint16
	Buttons           uint32
	LeftTrigger       uint8
	RightTrigger      uint8
	LeftStickX        int16
	LeftStickY        int16
	RightStickX       int16
	RightStickY       int16
}

func (e GamepadEvent) Type() EventType {
	return EVENT_TYPE_GS_GAMEPAD
}

type GetClipboardEvent struct {
	CopyKey uint8 // 是否模拟复制按键
}

// type AndroidFilePushEvent struct {
// 	FileName string
// 	Content  []byte
// }

// func (e AndroidFilePushEvent) Type() EventType {
// 	return EVENT_TYPE_ANDROID_FILE_PUSH
// }

func (e GetClipboardEvent) Type() EventType {
	return EVENT_TYPE_GET_CLIPBOARD
}

type SetClipboardEvent struct {
	Sequence uint64 // 序列号
	Paste    bool   // 是否模拟粘贴
	Content  []byte // 剪贴板文本内容
}

func (e SetClipboardEvent) Type() EventType {
	return EVENT_TYPE_SET_CLIPBOARD
}

type ReceiveClipboardEvent struct {
	Content []byte // 剪贴板文本内容
}

func (e ReceiveClipboardEvent) Type() EventType {
	return EVENT_TYPE_RECEIVE_CLIPBOARD
}

func (e ReceiveClipboardEvent) GetContent() []byte {
	return e.Content
}

type TextMsgEvent struct {
	Msg string
}

func (e TextMsgEvent) Type() EventType {
	return EVENT_TYPE_TEXT_MSG
}

type UpdateVideoMetaEvent struct {
	Width  uint32
	Height uint32
}

func (e UpdateVideoMetaEvent) Type() EventType {
	return EVENT_TYPE_UPDATE_VIDEO_META
}
