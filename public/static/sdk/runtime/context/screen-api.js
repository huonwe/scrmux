// /static/sdk/runtime/context/screen-api.js
import {
    getRemoteCanvas,
    getSrCanvas,
    getInputSurface,
    getCanvasContainer,
    RequestPointerLock,
    ExitPointerLock,
    PointerLocked,
    RequestFullScreen,
    syncInputSurfaceBounds,
} from '../../../screen.js';
import { CurrentVideoResolution } from '../../../connection.js';
import { NormalizeCoords } from './coordinate.js';
import { PERMISSIONS } from '../../permissions.js';

/** 默认宿主屏幕与画布适配器（可按同签名整体替换） */
export const defaultScreenAdapter = Object.freeze({
    getRemoteCanvas,
    getSrCanvas,
    getInputSurface,
    getCanvasContainer,
    normalizeCoords: NormalizeCoords,
    getVideoResolution: CurrentVideoResolution,
    requestFullscreen: RequestFullScreen,
    requestPointerLock: RequestPointerLock,
    exitPointerLock: ExitPointerLock,
    isPointerLocked: PointerLocked,
    syncInputSurfaceBounds,
});

/**
 * 构建插件上下文中的 ctx.screen 能力对象
 * @param {{
 *   guard: import('../../permissions.js').PermissionGuard,
 *   invokeService: (serviceName: string, ...args: any[]) => any,
 * }} deps
 * @param {typeof defaultScreenAdapter} [adapter]
 */
export function createScreenApi(deps, adapter = defaultScreenAdapter) {
    const { guard, signal, invokeService, onResolutionChange } = deps;

    return Object.freeze({
        onResolutionChange(callback, options = { immediate: true }) {
            if (!onResolutionChange || signal?.aborted) return () => { };
            const off = onResolutionChange(callback, options);
            signal?.addEventListener('abort', off, { once: true });
            return off;
        },
        getRemoteCanvas() {
            guard.require(PERMISSIONS.SCREEN, 'screen.getRemoteCanvas()');
            return adapter.getRemoteCanvas();
        },
        getSrCanvas() {
            guard.require(PERMISSIONS.SCREEN, 'screen.getSrCanvas()');
            return adapter.getSrCanvas();
        },
        getInputSurface() {
            guard.require(PERMISSIONS.INPUT, 'screen.getInputSurface()');
            return adapter.getInputSurface();
        },
        getContainer() {
            return adapter.getCanvasContainer();
        },
        normalizeCoords(clientX, clientY) {
            return adapter.normalizeCoords(clientX, clientY);
        },
        getVideoResolution() {
            return adapter.getVideoResolution();
        },
        requestFullscreen() {
            adapter.requestFullscreen();
        },
        requestPointerLock() {
            guard.require(PERMISSIONS.INPUT, 'screen.requestPointerLock()');
            adapter.requestPointerLock();
        },
        exitPointerLock() {
            adapter.exitPointerLock();
        },
        isPointerLocked() {
            return adapter.isPointerLocked();
        },
        getSrStats() {
            return (
                invokeService('websr:getStats') || {
                    fps: null,
                    outputResolution: undefined,
                }
            );
        },
        setSrStatsEnabled(enabled) {
            guard.require(PERMISSIONS.SCREEN, 'screen.setSrStatsEnabled()');
            invokeService('websr:setStatsEnabled', Boolean(enabled));
        },
        requestSrStats() {
            guard.require(PERMISSIONS.SCREEN, 'screen.requestSrStats()');
            invokeService('websr:requestStats');
        },
        syncInputSurfaceBounds() {
            guard.require(PERMISSIONS.SYSTEM, 'screen.syncInputSurfaceBounds()');
            adapter.syncInputSurfaceBounds();
        },
    });
}