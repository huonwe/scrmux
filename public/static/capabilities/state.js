let uhidKeyboardEnabled = false;
export function UHIDKeyboardEnabled() {
    return uhidKeyboardEnabled;
}
export function setUHIDKeyboardEnabled(enable = true) {
    uhidKeyboardEnabled = enable;
}
export function setUHIDKeyboardDisabled() {
    uhidKeyboardEnabled = false;
}

let uhidMouseEnabled = false;
export function UHIDMouseEnabled() {
    return uhidMouseEnabled;
}
export function setUHIDMouseEnable(enable = true) {
    uhidMouseEnabled = enable;
}
export function setUHIDMouseDisabled() {
    uhidMouseEnabled = false;
}

let gsTrackpadEnabled = false;
export function GSTrackpadEnabled() {
    return gsTrackpadEnabled;
}
export function setGSTrackpadEnabled(enable = true) {
    gsTrackpadEnabled = enable;
}
export function setGSTrackpadDisabled() {
    gsTrackpadEnabled = false;
}
export function toggleGSTrackpad() {
    gsTrackpadEnabled = !gsTrackpadEnabled;
}
