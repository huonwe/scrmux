// global-settings.js
const GLOBAL_SETTINGS_KEY = 'global_settings';

const DEFAULT_SETTINGS = {
    protocol_transport: "webrtc",
    video_codec: "h265",
    audio_codec: "opus",
    user_language: "English",
    translate_llm_endpoint: "",
    translate_llm_secret: "",
    translate_llm_model: "",
    translate_llm_system_prompt: `你是一个专业的本地化翻译专家。请将用户输入的文本准确翻译成自然、贴合语境的用户指定语言。
严格遵守以下规则：
1. 只输出最终的译文，绝对不要输出任何解释、注释、拼音、原文对照或多余的标点符号。
2. 输入文本来自 OCR 识别，若存在明显的个别错别字、多余空格或识别噪点，请结合语境自动修正后再翻译。
3. 保留原文中的特殊符号（如「」、……、！？、♪ 等）。`,
    _device_config: {},
};

// 1. 私有内存缓存，不暴露到 window 上
let settingsCache = null;

function initSettings() {
    if (settingsCache) return settingsCache;
    let needsSave = false;
    try {
        const stored = localStorage.getItem(GLOBAL_SETTINGS_KEY);
        // 使用浅拷贝合并默认值，防止旧版缓存缺少新增字段
        settingsCache = stored
            ? { ...DEFAULT_SETTINGS, ...JSON.parse(stored) }
            : { ...DEFAULT_SETTINGS };
        needsSave = immigrateSettings(settingsCache) || !stored;
    } catch (e) {
        console.error('Failed to load settings:', e);
        settingsCache = { ...DEFAULT_SETTINGS };
    }
    if (needsSave) {
        try {
            localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settingsCache));
        } catch (e) {
            console.error('Failed to save migrated settings:', e);
        }
    }
    return settingsCache;
}

// 2. 高频读取走内存
export function getSetting(key) {
    const current = initSettings();
    return current[key];
}

// 3. 修改时同时更新内存和 localStorage
export function updateSetting(key, value) {
    const current = initSettings();
    current[key] = value;
    try {
        localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(current));
    } catch (e) {
        console.error('Failed to save settings:', e);
    }
}

function immigrateSettings(settings) {
    let changed = false;
    for (const key of ['translate_llm_system_prompt_galgame', 'language_to_translate']) {
        if (Object.hasOwn(settings, key)) {
            delete settings[key];
            changed = true;
        }
    }

    const devices = settings._device_config;
    if (devices && typeof devices === 'object' && !Array.isArray(devices)) {
        for (const entry of Object.values(devices)) {
            const config = entry?.driver_config;
            if (!config || typeof config !== 'object' || typeof config.video_bit_rate !== 'string') continue;
            const match = config.video_bit_rate.trim().match(/^(\d+(?:\.\d+)?)\s*([kmg])$/i);
            if (!match) continue;
            const factor = { K: 0.001, M: 1, G: 1000 }[match[2].toUpperCase()];
            const mbps = Math.round(Number(match[1]) * factor);
            if (!Number.isSafeInteger(mbps)) {
                console.warn('Cannot migrate video bit rate:', config.video_bit_rate);
                continue;
            }
            config.video_bit_rate = mbps;
            changed = true;
        }
    }
    return changed;
}