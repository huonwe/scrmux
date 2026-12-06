package nexus

import "strings"

// Android KeyEvent KeyCode 常量 (源自 android.view.KeyEvent)
const (
	KEYCODE_UNKNOWN            = 0
	KEYCODE_SOFT_LEFT          = 1
	KEYCODE_SOFT_RIGHT         = 2
	KEYCODE_HOME               = 3
	KEYCODE_BACK               = 4
	KEYCODE_CALL               = 5
	KEYCODE_ENDCALL            = 6
	KEYCODE_0                  = 7
	KEYCODE_1                  = 8
	KEYCODE_2                  = 9
	KEYCODE_3                  = 10
	KEYCODE_4                  = 11
	KEYCODE_5                  = 12
	KEYCODE_6                  = 13
	KEYCODE_7                  = 14
	KEYCODE_8                  = 15
	KEYCODE_9                  = 16
	KEYCODE_STAR               = 17
	KEYCODE_POUND              = 18
	KEYCODE_DPAD_UP            = 19
	KEYCODE_DPAD_DOWN          = 20
	KEYCODE_DPAD_LEFT          = 21
	KEYCODE_DPAD_RIGHT         = 22
	KEYCODE_DPAD_CENTER        = 23
	KEYCODE_VOLUME_UP          = 24
	KEYCODE_VOLUME_DOWN        = 25
	KEYCODE_POWER              = 26
	KEYCODE_CAMERA             = 27
	KEYCODE_CLEAR              = 28
	KEYCODE_A                  = 29
	KEYCODE_B                  = 30
	KEYCODE_C                  = 31
	KEYCODE_D                  = 32
	KEYCODE_E                  = 33
	KEYCODE_F                  = 34
	KEYCODE_G                  = 35
	KEYCODE_H                  = 36
	KEYCODE_I                  = 37
	KEYCODE_J                  = 38
	KEYCODE_K                  = 39
	KEYCODE_L                  = 40
	KEYCODE_M                  = 41
	KEYCODE_N                  = 42
	KEYCODE_O                  = 43
	KEYCODE_P                  = 44
	KEYCODE_Q                  = 45
	KEYCODE_R                  = 46
	KEYCODE_S                  = 47
	KEYCODE_T                  = 48
	KEYCODE_U                  = 49
	KEYCODE_V                  = 50
	KEYCODE_W                  = 51
	KEYCODE_X                  = 52
	KEYCODE_Y                  = 53
	KEYCODE_Z                  = 54
	KEYCODE_COMMA              = 55
	KEYCODE_PERIOD             = 56
	KEYCODE_ALT_LEFT           = 57
	KEYCODE_ALT_RIGHT          = 58
	KEYCODE_SHIFT_LEFT         = 59
	KEYCODE_SHIFT_RIGHT        = 60
	KEYCODE_TAB                = 61
	KEYCODE_SPACE              = 62
	KEYCODE_SYM                = 63
	KEYCODE_EXPLORER           = 64
	KEYCODE_ENVELOPE           = 65
	KEYCODE_ENTER              = 66
	KEYCODE_DEL                = 67 // 退格键 (Backspace)
	KEYCODE_GRAVE              = 68 // `
	KEYCODE_MINUS              = 69 // -
	KEYCODE_EQUALS             = 70 // =
	KEYCODE_LEFT_BRACKET       = 71 // [
	KEYCODE_RIGHT_BRACKET      = 72 // ]
	KEYCODE_BACKSLASH          = 73 // \
	KEYCODE_SEMICOLON          = 74 // ;
	KEYCODE_APOSTROPHE         = 75 // '
	KEYCODE_SLASH              = 76 // /
	KEYCODE_AT                 = 77 // @
	KEYCODE_NUM                = 78
	KEYCODE_HEADSETHOOK        = 79
	KEYCODE_FOCUS              = 80
	KEYCODE_PLUS               = 81 // +
	KEYCODE_MENU               = 82
	KEYCODE_NOTIFICATION       = 83
	KEYCODE_SEARCH             = 84
	KEYCODE_MEDIA_PLAY_PAUSE   = 85
	KEYCODE_MEDIA_STOP         = 86
	KEYCODE_MEDIA_NEXT         = 87
	KEYCODE_MEDIA_PREVIOUS     = 88
	KEYCODE_MEDIA_REWIND       = 89
	KEYCODE_MEDIA_FAST_FORWARD = 90
	KEYCODE_MUTE               = 91
	KEYCODE_PAGE_UP            = 92
	KEYCODE_PAGE_DOWN          = 93
	KEYCODE_PICTSYMBOLS        = 94
	KEYCODE_SWITCH_CHARSET     = 95
	KEYCODE_ESCAPE             = 111
	KEYCODE_FORWARD_DEL        = 112 // 删除键 (Delete)
	KEYCODE_CTRL_LEFT          = 113
	KEYCODE_CTRL_RIGHT         = 114
	KEYCODE_CAPS_LOCK          = 115
	KEYCODE_SCROLL_LOCK        = 116
	KEYCODE_META_LEFT          = 117
	KEYCODE_META_RIGHT         = 118
	KEYCODE_FUNCTION           = 119
	KEYCODE_SYSRQ              = 120 // PrintScreen
	KEYCODE_BREAK              = 121 // Pause/Break
	KEYCODE_MOVE_HOME          = 122 // 光标行首 (Home)
	KEYCODE_MOVE_END           = 123 // 光标行尾 (End)
	KEYCODE_INSERT             = 124
	KEYCODE_FORWARD            = 125
	KEYCODE_MEDIA_PLAY         = 126
	KEYCODE_MEDIA_PAUSE        = 127
	KEYCODE_MEDIA_CLOSE        = 128
	KEYCODE_MEDIA_EJECT        = 129
	KEYCODE_MEDIA_RECORD       = 130
	KEYCODE_F1                 = 131
	KEYCODE_F2                 = 132
	KEYCODE_F3                 = 133
	KEYCODE_F4                 = 134
	KEYCODE_F5                 = 135
	KEYCODE_F6                 = 136
	KEYCODE_F7                 = 137
	KEYCODE_F8                 = 138
	KEYCODE_F9                 = 139
	KEYCODE_F10                = 140
	KEYCODE_F11                = 141
	KEYCODE_F12                = 142
	KEYCODE_NUM_LOCK           = 143
	KEYCODE_NUMPAD_0           = 144
	KEYCODE_NUMPAD_1           = 145
	KEYCODE_NUMPAD_2           = 146
	KEYCODE_NUMPAD_3           = 147
	KEYCODE_NUMPAD_4           = 148
	KEYCODE_NUMPAD_5           = 149
	KEYCODE_NUMPAD_6           = 150
	KEYCODE_NUMPAD_7           = 151
	KEYCODE_NUMPAD_8           = 152
	KEYCODE_NUMPAD_9           = 153
	KEYCODE_NUMPAD_DIVIDE      = 154
	KEYCODE_NUMPAD_MULTIPLY    = 155
	KEYCODE_NUMPAD_SUBTRACT    = 156
	KEYCODE_NUMPAD_ADD         = 157
	KEYCODE_NUMPAD_DOT         = 158
	KEYCODE_NUMPAD_COMMA       = 159
	KEYCODE_NUMPAD_ENTER       = 160
	KEYCODE_NUMPAD_EQUALS      = 161
	KEYCODE_NUMPAD_LEFT_PAREN  = 162
	KEYCODE_NUMPAD_RIGHT_PAREN = 163
	KEYCODE_VOLUME_MUTE        = 164
	KEYCODE_INFO               = 165
	KEYCODE_CHANNEL_UP         = 166
	KEYCODE_CHANNEL_DOWN       = 167
	KEYCODE_ZOOM_IN            = 168
	KEYCODE_ZOOM_OUT           = 169
	KEYCODE_TV                 = 170
	KEYCODE_WINDOW             = 171
	KEYCODE_GUIDE              = 172
	KEYCODE_DVR                = 173
	KEYCODE_BOOKMARK           = 174
	KEYCODE_CAPTIONS           = 175
	KEYCODE_SETTINGS           = 176
	KEYCODE_APP_SWITCH         = 187
	KEYCODE_LANGUAGE_SWITCH    = 204
	KEYCODE_MANNER_MODE        = 205
	KEYCODE_3D_MODE            = 206
	KEYCODE_CONTACTS           = 207
	KEYCODE_CALENDAR           = 208
	KEYCODE_MUSIC              = 209
	KEYCODE_CALCULATOR         = 210
	KEYCODE_ZENKAKU_HANKAKU    = 211
	KEYCODE_EISU               = 212
	KEYCODE_MUHENKAN           = 213
	KEYCODE_HENKAN             = 214
	KEYCODE_KATAKANA_HIRAGANA  = 215
	KEYCODE_YEN                = 216
	KEYCODE_RO                 = 217
	KEYCODE_KANA               = 218
	KEYCODE_ASSIST             = 219
	KEYCODE_BRIGHTNESS_DOWN    = 220
	KEYCODE_BRIGHTNESS_UP      = 221
	KEYCODE_SLEEP              = 223
	KEYCODE_WAKEUP             = 224
	KEYCODE_SOFT_SLEEP         = 276
	KEYCODE_CUT                = 277
	KEYCODE_COPY               = 278
	KEYCODE_PASTE              = 279
	KEYCODE_REFRESH            = 285
)

// Android KeyEvent MetaState 修饰键掩码常量
const (
	META_NONE           uint32 = 0
	META_SHIFT_ON              = 0x01
	META_ALT_ON                = 0x02
	META_SYM_ON                = 0x04
	META_FUNCTION_ON           = 0x08
	META_ALT_LEFT_ON           = 0x10
	META_ALT_RIGHT_ON          = 0x20
	META_SHIFT_LEFT_ON         = 0x40
	META_SHIFT_RIGHT_ON        = 0x80
	META_CTRL_ON               = 0x1000
	META_CTRL_LEFT_ON          = 0x2000
	META_CTRL_RIGHT_ON         = 0x4000
	META_META_ON               = 0x10000
	META_META_LEFT_ON          = 0x20000
	META_META_RIGHT_ON         = 0x40000
	META_CAPS_LOCK_ON          = 0x100000
	META_NUM_LOCK_ON           = 0x200000
	META_SCROLL_LOCK_ON        = 0x400000
)

// BrowserKeyEvent 对应前端 KeyboardEvent 序列化结构
type BrowserKeyEvent struct {
	Code       string `json:"code"`       // 物理键码，如 "KeyA", "ShiftLeft", "NumpadEnter"
	Key        string `json:"key"`        // 逻辑键值，如 "a", "A", "Enter", "ArrowUp"
	KeyCode    uint32 `json:"keyCode"`    // 传统数字 keyCode（兜底用）
	ShiftKey   bool   `json:"shiftKey"`   // 是否按下 Shift
	CtrlKey    bool   `json:"ctrlKey"`    // 是否按下 Ctrl
	AltKey     bool   `json:"altKey"`     // 是否按下 Alt
	MetaKey    bool   `json:"metaKey"`    // 是否按下 Meta (Win/Command)
	CapsLock   bool   `json:"capsLock"`   // 可选：CapsLock 状态
	NumLock    bool   `json:"numLock"`    // 可选：NumLock 状态
	ScrollLock bool   `json:"scrollLock"` // 可选：ScrollLock 状态
}

// AndroidKeyEvent 转换后的 Android 按键事件
type AndroidKeyEvent struct {
	KeyCode   uint32 // Android KEYCODE_*
	MetaState uint32 // Android META_* 位掩码组合
	Matched   bool   // 是否成功匹配到有效键值
}

// ConvertBrowserKeyToAndroid 将浏览器键盘事件转换为 Android KeyCode 与 MetaState
func ConvertBrowserKeyToAndroid(ev BrowserKeyEvent) AndroidKeyEvent {
	meta := buildMetaState(ev)

	// 1. 优先通过 W3C KeyboardEvent.code (物理键位) 精确匹配
	if ev.Code != "" {
		if kc, ok := codeToKeyCode[ev.Code]; ok {
			return AndroidKeyEvent{
				KeyCode:   kc,
				MetaState: meta,
				Matched:   true,
			}
		}
	}

	// 2. 降级通过 W3C KeyboardEvent.key (逻辑键值) 匹配
	if ev.Key != "" {
		// 2a. 功能键 / 命名键匹配
		if kc, ok := keyToKeyCode[ev.Key]; ok {
			return AndroidKeyEvent{
				KeyCode:   kc,
				MetaState: meta,
				Matched:   true,
			}
		}

		// 2b. 单字符 ASCII 匹配（处理虚拟键盘或无 code 场景下的大小写与 Shift 符号）
		if len(ev.Key) == 1 {
			ch := ev.Key[0]
			if ch >= 'a' && ch <= 'z' {
				return AndroidKeyEvent{
					KeyCode:   KEYCODE_A + uint32(ch-'a'),
					MetaState: meta,
					Matched:   true,
				}
			}
			if ch >= 'A' && ch <= 'Z' {
				return AndroidKeyEvent{
					KeyCode:   KEYCODE_A + uint32(ch-'A'),
					MetaState: meta | META_SHIFT_ON,
					Matched:   true,
				}
			}
			if ch >= '0' && ch <= '9' {
				return AndroidKeyEvent{
					KeyCode:   KEYCODE_0 + uint32(ch-'0'),
					MetaState: meta,
					Matched:   true,
				}
			}
			if sym, ok := asciiSymbolMap[ch]; ok {
				if sym.needShift {
					meta |= META_SHIFT_ON
				}
				return AndroidKeyEvent{
					KeyCode:   sym.keyCode,
					MetaState: meta,
					Matched:   true,
				}
			}
		}
	}

	// 3. 兼容旧版浏览器仅传数字 keyCode 的兜底匹配
	if ev.KeyCode > 0 {
		if kc, ok := legacyKeyCodeToAndroid(ev.KeyCode); ok {
			return AndroidKeyEvent{
				KeyCode:   kc,
				MetaState: meta,
				Matched:   true,
			}
		}
	}

	return AndroidKeyEvent{
		KeyCode:   KEYCODE_UNKNOWN,
		MetaState: meta,
		Matched:   false,
	}
}

func buildMetaState(ev BrowserKeyEvent) uint32 {
	meta := META_NONE

	if ev.ShiftKey {
		meta |= META_SHIFT_ON
		switch ev.Code {
		case "ShiftLeft":
			meta |= META_SHIFT_LEFT_ON
		case "ShiftRight":
			meta |= META_SHIFT_RIGHT_ON
		}
	}
	if ev.CtrlKey {
		meta |= META_CTRL_ON
		switch ev.Code {
		case "ControlLeft":
			meta |= META_CTRL_LEFT_ON
		case "ControlRight":
			meta |= META_CTRL_RIGHT_ON
		}
	}
	if ev.AltKey {
		meta |= META_ALT_ON
		switch ev.Code {
		case "AltLeft":
			meta |= META_ALT_LEFT_ON
		case "AltRight":
			meta |= META_ALT_RIGHT_ON
		}
	}
	if ev.MetaKey {
		meta |= META_META_ON
		switch ev.Code {
		case "MetaLeft", "OSLeft":
			meta |= META_META_LEFT_ON
		case "MetaRight", "OSRight":
			meta |= META_META_RIGHT_ON
		}
	}

	if ev.CapsLock {
		meta |= META_CAPS_LOCK_ON
	}
	if ev.NumLock {
		meta |= META_NUM_LOCK_ON
	}
	if ev.ScrollLock {
		meta |= META_SCROLL_LOCK_ON
	}

	return meta
}

type symbolMapping struct {
	keyCode   uint32
	needShift bool
}

var asciiSymbolMap = map[byte]symbolMapping{
	'`':  {KEYCODE_GRAVE, false},
	'~':  {KEYCODE_GRAVE, true},
	'!':  {KEYCODE_1, true},
	'@':  {KEYCODE_AT, false},
	'#':  {KEYCODE_POUND, false},
	'$':  {KEYCODE_4, true},
	'%':  {KEYCODE_5, true},
	'^':  {KEYCODE_6, true},
	'&':  {KEYCODE_7, true},
	'*':  {KEYCODE_STAR, false},
	'(':  {KEYCODE_9, true},
	')':  {KEYCODE_0, true},
	'-':  {KEYCODE_MINUS, false},
	'_':  {KEYCODE_MINUS, true},
	'=':  {KEYCODE_EQUALS, false},
	'+':  {KEYCODE_PLUS, false},
	'[':  {KEYCODE_LEFT_BRACKET, false},
	'{':  {KEYCODE_LEFT_BRACKET, true},
	']':  {KEYCODE_RIGHT_BRACKET, false},
	'}':  {KEYCODE_RIGHT_BRACKET, true},
	'\\': {KEYCODE_BACKSLASH, false},
	'|':  {KEYCODE_BACKSLASH, true},
	';':  {KEYCODE_SEMICOLON, false},
	':':  {KEYCODE_SEMICOLON, true},
	'\'': {KEYCODE_APOSTROPHE, false},
	'"':  {KEYCODE_APOSTROPHE, true},
	',':  {KEYCODE_COMMA, false},
	'<':  {KEYCODE_COMMA, true},
	'.':  {KEYCODE_PERIOD, false},
	'>':  {KEYCODE_PERIOD, true},
	'/':  {KEYCODE_SLASH, false},
	'?':  {KEYCODE_SLASH, true},
}

// W3C KeyboardEvent.code -> Android KEYCODE_* 完整映射表
var codeToKeyCode = map[string]uint32{
	// 字母区
	"KeyA": KEYCODE_A, "KeyB": KEYCODE_B, "KeyC": KEYCODE_C, "KeyD": KEYCODE_D,
	"KeyE": KEYCODE_E, "KeyF": KEYCODE_F, "KeyG": KEYCODE_G, "KeyH": KEYCODE_H,
	"KeyI": KEYCODE_I, "KeyJ": KEYCODE_J, "KeyK": KEYCODE_K, "KeyL": KEYCODE_L,
	"KeyM": KEYCODE_M, "KeyN": KEYCODE_N, "KeyO": KEYCODE_O, "KeyP": KEYCODE_P,
	"KeyQ": KEYCODE_Q, "KeyR": KEYCODE_R, "KeyS": KEYCODE_S, "KeyT": KEYCODE_T,
	"KeyU": KEYCODE_U, "KeyV": KEYCODE_V, "KeyW": KEYCODE_W, "KeyX": KEYCODE_X,
	"KeyY": KEYCODE_Y, "KeyZ": KEYCODE_Z,

	// 主键盘数字区
	"Digit0": KEYCODE_0, "Digit1": KEYCODE_1, "Digit2": KEYCODE_2,
	"Digit3": KEYCODE_3, "Digit4": KEYCODE_4, "Digit5": KEYCODE_5,
	"Digit6": KEYCODE_6, "Digit7": KEYCODE_7, "Digit8": KEYCODE_8,
	"Digit9": KEYCODE_9,

	// 功能键 F1-F12
	"F1": KEYCODE_F1, "F2": KEYCODE_F2, "F3": KEYCODE_F3, "F4": KEYCODE_F4,
	"F5": KEYCODE_F5, "F6": KEYCODE_F6, "F7": KEYCODE_F7, "F8": KEYCODE_F8,
	"F9": KEYCODE_F9, "F10": KEYCODE_F10, "F11": KEYCODE_F11, "F12": KEYCODE_F12,

	// 修饰键与锁定键
	"ShiftLeft":    KEYCODE_SHIFT_LEFT,
	"ShiftRight":   KEYCODE_SHIFT_RIGHT,
	"ControlLeft":  KEYCODE_CTRL_LEFT,
	"ControlRight": KEYCODE_CTRL_RIGHT,
	"AltLeft":      KEYCODE_ALT_LEFT,
	"AltRight":     KEYCODE_ALT_RIGHT,
	"MetaLeft":     KEYCODE_META_LEFT,
	"MetaRight":    KEYCODE_META_RIGHT,
	"OSLeft":       KEYCODE_META_LEFT,  // Firefox 兼容
	"OSRight":      KEYCODE_META_RIGHT, // Firefox 兼容
	"CapsLock":     KEYCODE_CAPS_LOCK,
	"NumLock":      KEYCODE_NUM_LOCK,
	"ScrollLock":   KEYCODE_SCROLL_LOCK,
	"Fn":           KEYCODE_FUNCTION,

	// 控制与编辑键
	"Enter":       KEYCODE_ENTER,
	"Escape":      KEYCODE_ESCAPE,
	"Backspace":   KEYCODE_DEL,
	"Tab":         KEYCODE_TAB,
	"Space":       KEYCODE_SPACE,
	"Delete":      KEYCODE_FORWARD_DEL,
	"Insert":      KEYCODE_INSERT,
	"Home":        KEYCODE_MOVE_HOME,
	"End":         KEYCODE_MOVE_END,
	"PageUp":      KEYCODE_PAGE_UP,
	"PageDown":    KEYCODE_PAGE_DOWN,
	"PrintScreen": KEYCODE_SYSRQ,
	"Pause":       KEYCODE_BREAK,
	"ContextMenu": KEYCODE_MENU,

	// 方向键
	"ArrowUp":    KEYCODE_DPAD_UP,
	"ArrowDown":  KEYCODE_DPAD_DOWN,
	"ArrowLeft":  KEYCODE_DPAD_LEFT,
	"ArrowRight": KEYCODE_DPAD_RIGHT,

	// 标点符号区
	"Minus":         KEYCODE_MINUS,
	"Equal":         KEYCODE_EQUALS,
	"BracketLeft":   KEYCODE_LEFT_BRACKET,
	"BracketRight":  KEYCODE_RIGHT_BRACKET,
	"Backslash":     KEYCODE_BACKSLASH,
	"IntlBackslash": KEYCODE_BACKSLASH,
	"Semicolon":     KEYCODE_SEMICOLON,
	"Quote":         KEYCODE_APOSTROPHE,
	"Backquote":     KEYCODE_GRAVE,
	"Comma":         KEYCODE_COMMA,
	"Period":        KEYCODE_PERIOD,
	"Slash":         KEYCODE_SLASH,
	"IntlRo":        KEYCODE_RO,
	"IntlYen":       KEYCODE_YEN,

	// 小键盘区 (Numpad)
	"Numpad0":          KEYCODE_NUMPAD_0,
	"Numpad1":          KEYCODE_NUMPAD_1,
	"Numpad2":          KEYCODE_NUMPAD_2,
	"Numpad3":          KEYCODE_NUMPAD_3,
	"Numpad4":          KEYCODE_NUMPAD_4,
	"Numpad5":          KEYCODE_NUMPAD_5,
	"Numpad6":          KEYCODE_NUMPAD_6,
	"Numpad7":          KEYCODE_NUMPAD_7,
	"Numpad8":          KEYCODE_NUMPAD_8,
	"Numpad9":          KEYCODE_NUMPAD_9,
	"NumpadDivide":     KEYCODE_NUMPAD_DIVIDE,
	"NumpadMultiply":   KEYCODE_NUMPAD_MULTIPLY,
	"NumpadSubtract":   KEYCODE_NUMPAD_SUBTRACT,
	"NumpadAdd":        KEYCODE_NUMPAD_ADD,
	"NumpadDecimal":    KEYCODE_NUMPAD_DOT,
	"NumpadComma":      KEYCODE_NUMPAD_COMMA,
	"NumpadEnter":      KEYCODE_NUMPAD_ENTER,
	"NumpadEqual":      KEYCODE_NUMPAD_EQUALS,
	"NumpadParenLeft":  KEYCODE_NUMPAD_LEFT_PAREN,
	"NumpadParenRight": KEYCODE_NUMPAD_RIGHT_PAREN,

	// 多媒体与音量控制
	"AudioVolumeUp":      KEYCODE_VOLUME_UP,
	"AudioVolumeDown":    KEYCODE_VOLUME_DOWN,
	"AudioVolumeMute":    KEYCODE_VOLUME_MUTE,
	"VolumeUp":           KEYCODE_VOLUME_UP,
	"VolumeDown":         KEYCODE_VOLUME_DOWN,
	"VolumeMute":         KEYCODE_VOLUME_MUTE,
	"MediaPlayPause":     KEYCODE_MEDIA_PLAY_PAUSE,
	"MediaStop":          KEYCODE_MEDIA_STOP,
	"MediaTrackNext":     KEYCODE_MEDIA_NEXT,
	"MediaTrackPrevious": KEYCODE_MEDIA_PREVIOUS,
	"MediaRewind":        KEYCODE_MEDIA_REWIND,
	"MediaFastForward":   KEYCODE_MEDIA_FAST_FORWARD,
	"MediaPlay":          KEYCODE_MEDIA_PLAY,
	"MediaPause":         KEYCODE_MEDIA_PAUSE,
	"MediaRecord":        KEYCODE_MEDIA_RECORD,
	"Eject":              KEYCODE_MEDIA_EJECT,

	// 浏览器与系统快捷键
	"BrowserBack":       KEYCODE_BACK,
	"BrowserForward":    KEYCODE_FORWARD,
	"BrowserRefresh":    KEYCODE_REFRESH,
	"BrowserStop":       KEYCODE_MEDIA_STOP,
	"BrowserSearch":     KEYCODE_SEARCH,
	"BrowserFavorites":  KEYCODE_BOOKMARK,
	"BrowserHome":       KEYCODE_HOME,
	"LaunchMail":        KEYCODE_ENVELOPE,
	"LaunchCalculator":  KEYCODE_CALCULATOR,
	"LaunchCalendar":    KEYCODE_CALENDAR,
	"LaunchContacts":    KEYCODE_CONTACTS,
	"LaunchMusicPlayer": KEYCODE_MUSIC,
	"Sleep":             KEYCODE_SLEEP,
	"WakeUp":            KEYCODE_WAKEUP,
	"Power":             KEYCODE_POWER,

	// 东亚语言 / IME 功能键
	"KanaMode":       KEYCODE_KATAKANA_HIRAGANA,
	"Katakana":       KEYCODE_KANA,
	"Hiragana":       KEYCODE_KANA,
	"ZenkakuHankaku": KEYCODE_ZENKAKU_HANKAKU,
	"Convert":        KEYCODE_HENKAN,
	"NonConvert":     KEYCODE_MUHENKAN,
	"Lang1":          KEYCODE_LANGUAGE_SWITCH,
	"Lang2":          KEYCODE_EISU,
}

// W3C KeyboardEvent.key -> Android KEYCODE_* 降级映射表
var keyToKeyCode = map[string]uint32{
	"Enter":       KEYCODE_ENTER,
	"Escape":      KEYCODE_ESCAPE,
	"Esc":         KEYCODE_ESCAPE,
	"Backspace":   KEYCODE_DEL,
	"Tab":         KEYCODE_TAB,
	" ":           KEYCODE_SPACE,
	"Spacebar":    KEYCODE_SPACE,
	"Delete":      KEYCODE_FORWARD_DEL,
	"Del":         KEYCODE_FORWARD_DEL,
	"Insert":      KEYCODE_INSERT,
	"Home":        KEYCODE_MOVE_HOME,
	"End":         KEYCODE_MOVE_END,
	"PageUp":      KEYCODE_PAGE_UP,
	"PageDown":    KEYCODE_PAGE_DOWN,
	"PrintScreen": KEYCODE_SYSRQ,
	"Pause":       KEYCODE_BREAK,
	"Clear":       KEYCODE_CLEAR,
	"ContextMenu": KEYCODE_MENU,
	"Menu":        KEYCODE_MENU,

	// 方向键（含旧版浏览器命名）
	"ArrowUp":    KEYCODE_DPAD_UP,
	"Up":         KEYCODE_DPAD_UP,
	"ArrowDown":  KEYCODE_DPAD_DOWN,
	"Down":       KEYCODE_DPAD_DOWN,
	"ArrowLeft":  KEYCODE_DPAD_LEFT,
	"Left":       KEYCODE_DPAD_LEFT,
	"ArrowRight": KEYCODE_DPAD_RIGHT,
	"Right":      KEYCODE_DPAD_RIGHT,

	// 修饰键
	"Shift":      KEYCODE_SHIFT_LEFT,
	"Control":    KEYCODE_CTRL_LEFT,
	"Alt":        KEYCODE_ALT_LEFT,
	"AltGraph":   KEYCODE_ALT_RIGHT,
	"Meta":       KEYCODE_META_LEFT,
	"OS":         KEYCODE_META_LEFT,
	"Super":      KEYCODE_META_LEFT,
	"CapsLock":   KEYCODE_CAPS_LOCK,
	"NumLock":    KEYCODE_NUM_LOCK,
	"ScrollLock": KEYCODE_SCROLL_LOCK,
	"Fn":         KEYCODE_FUNCTION,
	"Symbol":     KEYCODE_SYM,

	// 功能键
	"F1": KEYCODE_F1, "F2": KEYCODE_F2, "F3": KEYCODE_F3, "F4": KEYCODE_F4,
	"F5": KEYCODE_F5, "F6": KEYCODE_F6, "F7": KEYCODE_F7, "F8": KEYCODE_F8,
	"F9": KEYCODE_F9, "F10": KEYCODE_F10, "F11": KEYCODE_F11, "F12": KEYCODE_F12,

	// 多媒体与系统键
	"AudioVolumeUp":      KEYCODE_VOLUME_UP,
	"VolumeUp":           KEYCODE_VOLUME_UP,
	"AudioVolumeDown":    KEYCODE_VOLUME_DOWN,
	"VolumeDown":         KEYCODE_VOLUME_DOWN,
	"AudioVolumeMute":    KEYCODE_VOLUME_MUTE,
	"VolumeMute":         KEYCODE_VOLUME_MUTE,
	"MediaPlayPause":     KEYCODE_MEDIA_PLAY_PAUSE,
	"MediaStop":          KEYCODE_MEDIA_STOP,
	"MediaTrackNext":     KEYCODE_MEDIA_NEXT,
	"MediaTrackPrevious": KEYCODE_MEDIA_PREVIOUS,
	"MediaRewind":        KEYCODE_MEDIA_REWIND,
	"MediaFastForward":   KEYCODE_MEDIA_FAST_FORWARD,
	"MediaPlay":          KEYCODE_MEDIA_PLAY,
	"MediaPause":         KEYCODE_MEDIA_PAUSE,
	"MediaClose":         KEYCODE_MEDIA_CLOSE,
	"MediaRecord":        KEYCODE_MEDIA_RECORD,
	"Eject":              KEYCODE_MEDIA_EJECT,

	// Android 导航与编辑快捷键
	"BrowserBack":      KEYCODE_BACK,
	"GoBack":           KEYCODE_BACK,
	"BrowserForward":   KEYCODE_FORWARD,
	"BrowserRefresh":   KEYCODE_REFRESH,
	"BrowserSearch":    KEYCODE_SEARCH,
	"BrowserFavorites": KEYCODE_BOOKMARK,
	"BrowserHome":      KEYCODE_HOME,
	"GoHome":           KEYCODE_HOME,
	"AppSwitch":        KEYCODE_APP_SWITCH,
	"Select":           KEYCODE_DPAD_CENTER,
	"ZoomIn":           KEYCODE_ZOOM_IN,
	"ZoomOut":          KEYCODE_ZOOM_OUT,
	"ChannelUp":        KEYCODE_CHANNEL_UP,
	"ChannelDown":      KEYCODE_CHANNEL_DOWN,
	"Guide":            KEYCODE_GUIDE,
	"Info":             KEYCODE_INFO,
	"Settings":         KEYCODE_SETTINGS,
	"Cut":              KEYCODE_CUT,
	"Copy":             KEYCODE_COPY,
	"Paste":            KEYCODE_PASTE,
	"Find":             KEYCODE_SEARCH,
	"Power":            KEYCODE_POWER,
	"Sleep":            KEYCODE_SLEEP,
	"WakeUp":           KEYCODE_WAKEUP,
	"BrightnessUp":     KEYCODE_BRIGHTNESS_UP,
	"BrightnessDown":   KEYCODE_BRIGHTNESS_DOWN,
	"LaunchMail":       KEYCODE_ENVELOPE,
	"LaunchCalculator": KEYCODE_CALCULATOR,
	"LaunchCalendar":   KEYCODE_CALENDAR,
	"LaunchContacts":   KEYCODE_CONTACTS,

	// IME 键值
	"ZenkakuHankaku":   KEYCODE_ZENKAKU_HANKAKU,
	"Hankaku":          KEYCODE_ZENKAKU_HANKAKU,
	"Zenkaku":          KEYCODE_ZENKAKU_HANKAKU,
	"Eisu":             KEYCODE_EISU,
	"Alphanumeric":     KEYCODE_EISU,
	"NonConvert":       KEYCODE_MUHENKAN,
	"Convert":          KEYCODE_HENKAN,
	"HiraganaKatakana": KEYCODE_KATAKANA_HIRAGANA,
	"Hiragana":         KEYCODE_KANA,
	"Katakana":         KEYCODE_KANA,
	"KanaMode":         KEYCODE_KANA,
	"KanjiMode":        KEYCODE_ZENKAKU_HANKAKU,
	"HangulMode":       KEYCODE_LANGUAGE_SWITCH,
}

// legacyKeyCodeToAndroid 传统 DOM keyCode 兜底映射
func legacyKeyCodeToAndroid(domKeyCode uint32) (uint32, bool) {
	if domKeyCode >= 65 && domKeyCode <= 90 { // A-Z
		return KEYCODE_A + (domKeyCode - 65), true
	}
	if domKeyCode >= 48 && domKeyCode <= 57 { // 0-9
		return KEYCODE_0 + (domKeyCode - 48), true
	}
	if domKeyCode >= 96 && domKeyCode <= 105 { // Numpad 0-9
		return KEYCODE_NUMPAD_0 + (domKeyCode - 96), true
	}
	if domKeyCode >= 112 && domKeyCode <= 123 { // F1-F12
		return KEYCODE_F1 + (domKeyCode - 112), true
	}

	switch domKeyCode {
	case 8:
		return KEYCODE_DEL, true
	case 9:
		return KEYCODE_TAB, true
	case 13:
		return KEYCODE_ENTER, true
	case 16:
		return KEYCODE_SHIFT_LEFT, true
	case 17:
		return KEYCODE_CTRL_LEFT, true
	case 18:
		return KEYCODE_ALT_LEFT, true
	case 19:
		return KEYCODE_BREAK, true
	case 20:
		return KEYCODE_CAPS_LOCK, true
	case 27:
		return KEYCODE_ESCAPE, true
	case 32:
		return KEYCODE_SPACE, true
	case 33:
		return KEYCODE_PAGE_UP, true
	case 34:
		return KEYCODE_PAGE_DOWN, true
	case 35:
		return KEYCODE_MOVE_END, true
	case 36:
		return KEYCODE_MOVE_HOME, true
	case 37:
		return KEYCODE_DPAD_LEFT, true
	case 38:
		return KEYCODE_DPAD_UP, true
	case 39:
		return KEYCODE_DPAD_RIGHT, true
	case 40:
		return KEYCODE_DPAD_DOWN, true
	case 45:
		return KEYCODE_INSERT, true
	case 46:
		return KEYCODE_FORWARD_DEL, true
	case 91:
		return KEYCODE_META_LEFT, true
	case 92:
		return KEYCODE_META_RIGHT, true
	case 93:
		return KEYCODE_MENU, true
	case 106:
		return KEYCODE_NUMPAD_MULTIPLY, true
	case 107:
		return KEYCODE_NUMPAD_ADD, true
	case 109:
		return KEYCODE_NUMPAD_SUBTRACT, true
	case 110:
		return KEYCODE_NUMPAD_DOT, true
	case 111:
		return KEYCODE_NUMPAD_DIVIDE, true
	case 144:
		return KEYCODE_NUM_LOCK, true
	case 145:
		return KEYCODE_SCROLL_LOCK, true
	case 186:
		return KEYCODE_SEMICOLON, true
	case 187:
		return KEYCODE_EQUALS, true
	case 188:
		return KEYCODE_COMMA, true
	case 189:
		return KEYCODE_MINUS, true
	case 190:
		return KEYCODE_PERIOD, true
	case 191:
		return KEYCODE_SLASH, true
	case 192:
		return KEYCODE_GRAVE, true
	case 219:
		return KEYCODE_LEFT_BRACKET, true
	case 220:
		return KEYCODE_BACKSLASH, true
	case 221:
		return KEYCODE_RIGHT_BRACKET, true
	case 222:
		return KEYCODE_APOSTROPHE, true
	default:
		return KEYCODE_UNKNOWN, false
	}
}

// IsIMECompositionKey 判断是否为浏览器输入法组合事件（此类事件通常不应直接触发硬件 KeyCode，而应走文本注入）
func IsIMECompositionKey(ev BrowserKeyEvent) bool {
	return ev.Key == "Process" || strings.EqualFold(ev.Code, "Unidentified") && ev.KeyCode == 229
}
