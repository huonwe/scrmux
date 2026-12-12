// Backend Definition for platform, abilities, and protocol constants
// const (
// 	ABILITY_CAN_CLIPBOARD = 0b000001
// 	ABILITY_CAN_UHID      = 0b000010
// 	ABILITY_CAN_INPUT     = 0b000100
// 	ABILITY_CAN_AUDIO     = 0b001000
// 	ABILITY_CAN_VIDEO     = 0b010000
// 	ABILITY_CAN_SHELL     = 0b100000
// 	PLATFORM_OTHER        = 0b0000
// 	PLATFORM_ANDROID      = 0b0001
// 	PLATFORM_LINUX        = 0b0010
// 	PLATFORM_WINDOWS      = 0b0100
// 	PLATFORM_MACOS        = 0b1000

// 	PROTOCOL_SCRCPY     = 0b11
// 	PROTOCOL_SUNSHINE   = 0b10
// 	PROTOCOL_GAMESTREAM = 0b10
// 	PROTOCOL_VNC        = 0b01
// 	PROTOCOL_OTHER    = 0b00
// )

// type DriverCaps struct {
// 	Abilities byte `json:"abilities"` // 0b00001: can_clipboard, 0b00010: can_uhid, 0b00100: can_input, 0b01000: can_audio, 0b10000: can_video
// 	Platform  byte `json:"platform"`  // 0b0001: Android, 0b0010: Linux, 0b0100: Windows, 0b1000: MacOS
// 	Protocol byte `json:"protocol"` // 0b11: Scrcpy, 0b10: Sunshine/GameStream, 0b01: VNC, 0b00: Unknown
// }

const PLATFORM_ANDROID = 0b0001;
const PLATFORM_LINUX = 0b0010;
const PLATFORM_WINDOWS = 0b0100;
const PLATFORM_MACOS = 0b1000;
const PLATFORM_OTHER = 0b0000;

const ABILITY_CAN_CLIPBOARD = 0b000001;
const ABILITY_CAN_UHID = 0b000010;
const ABILITY_CAN_INPUT = 0b000100;
const ABILITY_CAN_AUDIO = 0b001000;
const ABILITY_CAN_VIDEO = 0b010000;
const ABILITY_CAN_SHELL = 0b100000;

const PROTOCOL_SCRCPY = 0b11;
const PROTOCOL_SUNSHINE = 0b10;
const PROTOCOL_GAMESTREAM = 0b10;
const PROTOCOL_VNC = 0b01;
const PROTOCOL_OTHER = 0b00;

// 这个类接收caps对象，实现一系列便捷函数。
export class Capability {

    constructor(caps) {
        this.caps = caps;
    }

    isAndroid() {
        return (this.caps.platform & PLATFORM_ANDROID) !== 0;
    }

    isLinux() {
        return (this.caps.platform & PLATFORM_LINUX) !== 0;
    }

    isWindows() {
        return (this.caps.platform & PLATFORM_WINDOWS) !== 0;
    }

    isMacOS() {
        return (this.caps.platform & PLATFORM_MACOS) !== 0;
    }

    isPlatformOther() {
        return (this.caps.platform & PLATFORM_OTHER) !== 0;
    }

    canClipboard() {
        return (this.caps.abilities & ABILITY_CAN_CLIPBOARD) !== 0;
    }

    canUhid() {
        return (this.caps.abilities & ABILITY_CAN_UHID) !== 0;
    }

    canInput() {
        return (this.caps.abilities & ABILITY_CAN_INPUT) !== 0;
    }

    canShell() {
        return (this.caps.abilities & ABILITY_CAN_SHELL) !== 0;
    }

    canAudio() {
        return (this.caps.abilities & ABILITY_CAN_AUDIO) !== 0;
    }

    canVideo() {
        return (this.caps.abilities & ABILITY_CAN_VIDEO) !== 0;
    }

    isProtocolScrcpy() {
        return (this.caps.protocol & PROTOCOL_SCRCPY) !== 0;
    }

    isProtocolSunshine() {
        return (this.caps.protocol & PROTOCOL_SUNSHINE) !== 0;
    }

    isProtocolGamestream() {
        return (this.caps.protocol & PROTOCOL_GAMESTREAM) !== 0;
    }

    isProtocolVnc() {
        return (this.caps.protocol & PROTOCOL_VNC) !== 0;
    }

    isProtocolOther() {
        return this.caps.protocol == PROTOCOL_OTHER;
    }

    checkAbility(ability) {
        switch (ability) {
            case "can_clipboard":
                return this.canClipboard();
            case "can_uhid":
                return this.canUhid();
            case "can_input":
                return this.canInput();
            case "can_audio":
                return this.canAudio();
            case "can_video":
                return this.canVideo();
            case "can_shell":
                return this.canShell();
            default:
                return (this.caps.abilities & ability) !== 0;
        }
    }
    checkProtocol(protocol) {
        switch (protocol) {
            case "scrcpy":
                return this.isProtocolScrcpy();
            case "sunshine":
                return this.isProtocolSunshine();
            case "gamestream":
                return this.isProtocolGamestream();
            case "vnc":
                return this.isProtocolVnc();
            case "other":
                return this.isProtocolOther();
            default:
                return (this.caps.protocol & protocol) !== 0;
        }
    }
    checkPlatform(platform) {
        switch (platform) {
            case "android":
                return this.isAndroid();
            case "linux":
                return this.isLinux();
            case "windows":
                return this.isWindows();
            case "macos":
                return this.isMacOS();
            case "other":
                return this.isPlatformOther();
            default:
                return (this.caps.platform & platform) !== 0;
        }
    }
}
