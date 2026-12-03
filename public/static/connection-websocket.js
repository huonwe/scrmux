import { StreamWorker, GetSessionConfigValue } from './connection.js';
import { getSetting } from './global-settings.js';

export function SetupWebSocketTransport(session_id, shareToken) {
    console.log("Session ID received:", session_id);
    const sessionID = session_id;
    const streamWorker = StreamWorker();
    streamWorker.postMessage({ type: 'start-websocket', session_id: sessionID, video_codec: GetSessionConfigValue('video_codec') || getSetting('video_codec'), audio_codec: GetSessionConfigValue('audio_codec') || getSetting('audio_codec'), shareToken });

}