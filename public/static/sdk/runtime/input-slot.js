// /static/sdk/runtime/input-slot.js

/**
 * @typedef {Object} InputModeCallbacks
 * @property {() => void} [onActivate]
 * @property {() => void} [onDeactivate]
 */

/**
 * @typedef {Object} InputModeHandle
 * @property {() => boolean} activate
 * @property {() => void} deactivate
 * @property {() => boolean} toggle
 * @property {() => boolean} isActive
 * @property {() => void} dispose
 */

/**
 * 互斥输入模式仲裁器（解决 Trackpad / Touch / Mouse / Gamepad 抢占事件冲突）
 */
export class InputSlotManager {
    constructor() {
        /** @type {Map<string, { activeModeId: string | null, modes: Map<string, any>, listeners: Set<Function> }>} */
        this.slots = new Map();
    }

    #ensureSlot(slotName) {
        if (!this.slots.has(slotName)) {
            this.slots.set(slotName, {
                activeModeId: null,
                modes: new Map(),
                listeners: new Set(),
            });
        }
        return this.slots.get(slotName);
    }

    /**
     * @param {string} pluginId
     * @param {string} slotName
     * @param {string} modeId
     * @param {InputModeCallbacks} [callbacks]
     * @returns {InputModeHandle}
     */
    registerMode(pluginId, slotName, modeId, callbacks = {}) {
        const slot = this.#ensureSlot(slotName);
        const fullId = `${pluginId}:${modeId}`;
        if (slot.modes.has(fullId)) {
            throw new Error(`[scrmux/sdk] Input mode "${fullId}" is already registered in slot "${slotName}".`);
        }

        const entry = {
            fullId,
            pluginId,
            modeId,
            onActivate: typeof callbacks.onActivate === 'function' ? callbacks.onActivate : () => { },
            onDeactivate: typeof callbacks.onDeactivate === 'function' ? callbacks.onDeactivate : () => { },
        };
        slot.modes.set(fullId, entry);

        const activate = () => {
            if (!slot.modes.has(fullId)) return false;
            if (slot.activeModeId === fullId) return true;

            const hadPrev = Boolean(slot.activeModeId);
            if (slot.activeModeId) {
                const prev = slot.modes.get(slot.activeModeId);
                slot.activeModeId = null;
                try {
                    prev?.onDeactivate();
                } catch (err) {
                    console.error(`[scrmux/sdk] Error deactivating mode "${prev?.fullId}":`, err);
                }
            }

            slot.activeModeId = fullId;
            try {
                entry.onActivate();
            } catch (err) {
                slot.activeModeId = null;
                console.error(`[scrmux/sdk] Error activating mode "${fullId}":`, err);
                if (hadPrev) {
                    this.#notify(slotName, null);
                }
                return false;
            }

            this.#notify(slotName, fullId);
            return true;
        };

        const deactivate = () => {
            if (slot.activeModeId !== fullId) return;
            slot.activeModeId = null;
            try {
                entry.onDeactivate();
            } catch (err) {
                console.error(`[scrmux/sdk] Error deactivating mode "${fullId}":`, err);
            }
            this.#notify(slotName, null);
        };

        const toggle = () => {
            if (slot.activeModeId === fullId) {
                deactivate();
                return false;
            }
            return activate();
        };

        const isActive = () => slot.activeModeId === fullId;

        const dispose = () => {
            deactivate();
            slot.modes.delete(fullId);
        };

        return Object.freeze({ activate, deactivate, toggle, isActive, dispose });
    }

    /**
     * @param {string} [slotName]
     * @returns {string | null}
     */
    getActiveMode(slotName = 'pointer') {
        return this.slots.get(slotName)?.activeModeId ?? null;
    }

    /**
     * @param {string} slotName
     * @param {(activeFullId: string | null) => void} listener
     * @param {AbortSignal} [signal]
     * @returns {() => void}
     */
    onSlotChange(slotName, listener, signal) {
        if (typeof listener !== 'function' || signal?.aborted) {
            return () => { };
        }
        const slot = this.#ensureSlot(slotName);
        slot.listeners.add(listener);
        const off = () => slot.listeners.delete(listener);
        if (signal) {
            signal.addEventListener('abort', off, { once: true });
        }
        return off;
    }

    /**
     * @param {string} pluginId
     */
    unregisterPlugin(pluginId) {
        for (const [slotName, slot] of this.slots.entries()) {
            for (const [fullId, entry] of Array.from(slot.modes.entries())) {
                if (entry.pluginId !== pluginId) continue;
                if (slot.activeModeId === fullId) {
                    slot.activeModeId = null;
                    try {
                        entry.onDeactivate();
                    } catch (err) {
                        console.error(`[scrmux/sdk] Error deactivating mode "${fullId}":`, err);
                    }
                    this.#notify(slotName, null);
                }
                slot.modes.delete(fullId);
            }
        }
    }

    clear() {
        for (const [slotName, slot] of this.slots.entries()) {
            if (slot.activeModeId) {
                const active = slot.modes.get(slot.activeModeId);
                slot.activeModeId = null;
                try {
                    active?.onDeactivate();
                } catch {
                    // ignore
                }
                this.#notify(slotName, null);
            }
            slot.modes.clear();
            slot.listeners.clear();
        }
        this.slots.clear();
    }

    #notify(slotName, activeFullId) {
        const slot = this.slots.get(slotName);
        if (!slot) return;
        for (const fn of Array.from(slot.listeners)) {
            try {
                fn(activeFullId);
            } catch (err) {
                console.error('[scrmux/sdk] Slot change listener error:', err);
            }
        }
    }
}