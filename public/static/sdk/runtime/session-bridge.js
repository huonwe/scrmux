// /static/sdk/runtime/session-bridge.js
import { Capability } from '../capability.js';

/**
 * @typedef {'idle' | 'loading' | 'streaming' | 'connected' | 'no-signal'} SessionStateName
 *
 * @typedef {Object} SessionStateSnapshot
 * @property {SessionStateName} state
 * @property {any} detail
 * @property {number} updatedAt
 *
 * @typedef {Object} RemoteStatsSnapshot
 * @property {number | null} remoteRTT
 */

/**
 * 会话状态、远端能力握手与插件匹配规则桥接层
 */
export class SessionBridge {
    constructor() {
        /** @type {{ width: number, height: number } | null} */
        this.videoResolution = null;
        /** @type {Set<(res: { width: number, height: number }) => void>} */
        this.resolutionListeners = new Set();

        /** @type {Capability | null} */
        this.currentCaps = null;
        /** @type {number | null} */
        this.currentPermission = null;

        /** @type {SessionStateSnapshot} */
        this.sessionState = {
            state: 'idle',
            detail: null,
            updatedAt: Date.now(),
        };

        /** @type {RemoteStatsSnapshot} */
        this.remoteStats = {
            remoteRTT: null,
        };

        /** @type {Set<(snapshot: SessionStateSnapshot) => void>} */
        this.stateListeners = new Set();
    }

    /**
 * 更新当前视频流分辨率，变化时通知所有订阅者
 * @param {number} width
 * @param {number} height
 * @returns {boolean} 是否实际发生了变化
 */
    setVideoResolution(width, height) {
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
            return false;
        }
        if (this.videoResolution && this.videoResolution.width === width && this.videoResolution.height === height) {
            return false;
        }

        this.videoResolution = { width, height };
        const snapshot = this.getVideoResolution();
        for (const listener of Array.from(this.resolutionListeners)) {
            try {
                listener(snapshot);
            } catch (err) {
                console.error('[SessionBridge] Resolution listener error:', err);
            }
        }
        return true;
    }

    clearVideoResolution() {
        this.videoResolution = null;
    }

    /**
     * @returns {{ width: number, height: number } | null}
     */
    getVideoResolution() {
        return this.videoResolution ? { ...this.videoResolution } : null;
    }

    /**
     * @param {(res: { width: number, height: number }) => void} listener
     * @param {{ immediate?: boolean }} [options]
     * @returns {() => void}
     */
    onResolutionChange(listener, { immediate = false } = {}) {
        if (typeof listener !== 'function') return () => { };
        this.resolutionListeners.add(listener);
        if (immediate && this.videoResolution) {
            try {
                listener(this.getVideoResolution());
            } catch (err) {
                console.error('[SessionBridge] Resolution listener error:', err);
            }
        }
        return () => this.resolutionListeners.delete(listener);
    }

    /**
     * @param {SessionStateName} state
     * @param {any} [detail]
     * @returns {SessionStateSnapshot}
     */
    setState(state, detail = null) {
        this.sessionState = {
            state,
            detail,
            updatedAt: Date.now(),
        };
        const snapshot = this.getState();
        for (const listener of Array.from(this.stateListeners)) {
            try {
                listener(snapshot);
            } catch (err) {
                console.error('[SessionBridge] Session state listener error:', err);
            }
        }
        return snapshot;
    }

    /**
     * @returns {SessionStateSnapshot}
     */
    getState() {
        return { ...this.sessionState };
    }

    /**
     * @param {(snapshot: SessionStateSnapshot) => void} listener
     * @param {{ immediate?: boolean }} [options]
     * @returns {() => void}
     */
    onStateChange(listener, { immediate = false } = {}) {
        if (typeof listener !== 'function') return () => { };
        this.stateListeners.add(listener);
        if (immediate) {
            try {
                listener(this.getState());
            } catch (err) {
                console.error('[SessionBridge] Session state listener error:', err);
            }
        }
        return () => this.stateListeners.delete(listener);
    }

    /**
     * @param {number | null} rtt
     */
    setRemoteRTT(rtt) {
        this.remoteStats.remoteRTT = rtt;
    }

    /**
     * @returns {RemoteStatsSnapshot}
     */
    getRemoteStats() {
        return { ...this.remoteStats };
    }

    /**
     * @param {Capability | Record<string, any> | null | undefined} caps
     * @param {number | null | undefined} permission
     */
    setCapabilities(caps, permission) {
        this.currentCaps = caps instanceof Capability
            ? caps
            : new Capability(caps || { platform: 0, abilities: 0, protocol: 0 });
        this.currentPermission = typeof permission === 'number' ? permission : 0;
    }

    clearCapabilities() {
        this.currentCaps = null;
        this.currentPermission = null;
    }

    /**
     * @returns {{ caps: Capability | null, permission: number | null }}
     */
    getContext() {
        return {
            caps: this.currentCaps,
            permission: this.currentPermission,
        };
    }

    /**
     * @returns {boolean}
     */
    hasActiveCapabilities() {
        return Boolean(this.currentCaps && typeof this.currentPermission === 'number' && this.currentPermission > 0);
    }

    /**
     * 判定插件 manifest 是否满足当前会话环境与权限掩码
     * @param {Record<string, any> | null | undefined} manifest
     * @returns {boolean}
     */
    isEligible(manifest) {
        // 常驻全局插件不依赖会话能力握手，启用即允许挂载
        if (manifest?.scope === 'global') {
            return true;
        }

        if (!this.currentCaps || this.currentPermission === null) {
            return false;
        }

        const match = manifest?.match;
        if (!match) {
            return true;
        }

        if (Array.isArray(match.abilities)) {
            for (const capKey of match.abilities) {
                if (!this.currentCaps.checkAbility(capKey)) return false;
            }
        }

        if (Array.isArray(match.platforms)) {
            let platformMatched = false;
            for (const platform of match.platforms) {
                if (this.currentCaps.checkPlatform(platform)) {
                    platformMatched = true;
                    break;
                }
            }
            if (!platformMatched) return false;
        }

        if (Array.isArray(match.protocols)) {
            let protocolMatched = false;
            for (const proto of match.protocols) {
                if (this.currentCaps.checkProtocol(proto)) {
                    protocolMatched = true;
                    break;
                }
            }
            if (!protocolMatched) return false;
        }

        if (typeof match.requiredPermissionMask === 'number') {
            if ((this.currentPermission & match.requiredPermissionMask) !== match.requiredPermissionMask) {
                return false;
            }
        }

        return true;
    }

    clearListeners() {
        this.stateListeners.clear();
        this.resolutionListeners.clear();
    }
}