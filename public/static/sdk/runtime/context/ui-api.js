// /static/sdk/runtime/context/ui-api.js
import { getCanvasContainer, ShowToast } from '../../../screen.js';
import { toolbarManager as defaultToolbarManager } from '../../toolbar-manager.js';
import { PERMISSIONS } from '../../permissions.js';

/** 默认宿主 UI 适配器（可按同签名整体替换） */
export const defaultUiAdapter = Object.freeze({
    toolbarManager: defaultToolbarManager,
    getCanvasContainer,
    showToast: ShowToast,
});

/**
 * 构建插件专属的工具栏控制器（卸载时自动回滚 CSS 变量、类名、拖拽配置和附加节点）
 */
function createToolbarController({ guard, signal, toolbarManager }) {
    const appliedVars = new Set();
    const appliedClasses = new Set();
    const cleanups = [];
    let modifiedDraggable = false;

    const cleanupAll = () => {
        const el = toolbarManager?.container;
        if (el) {
            for (const prop of appliedVars) el.style.removeProperty(prop);
            for (const cls of appliedClasses) el.classList.remove(cls);
        }
        appliedVars.clear();
        appliedClasses.clear();

        if (modifiedDraggable && toolbarManager) {
            modifiedDraggable = false;
            toolbarManager.setDraggable(true, {
                snap: true,
                autoOrientation: true,
                handleSelector: null,
            });
        }
        while (cleanups.length > 0) {
            try {
                cleanups.pop()();
            } catch {
                // ignore
            }
        }
    };

    if (signal) {
        if (signal.aborted) {
            cleanupAll();
        } else {
            signal.addEventListener('abort', cleanupAll, { once: true });
        }
    }

    return Object.freeze({
        getToolbarState() {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.getToolbarState()');
            return toolbarManager.getFloatingState();
        },
        setVars(varMap) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.setVars()');
            const el = toolbarManager.container;
            if (!el || !varMap || typeof varMap !== 'object' || signal?.aborted) return;
            for (const [key, val] of Object.entries(varMap)) {
                const cssVar = key.startsWith('--') ? key : `--scrmux-tb-${key}`;
                if (val === null || val === undefined || val === '') {
                    el.style.removeProperty(cssVar);
                    appliedVars.delete(cssVar);
                } else {
                    el.style.setProperty(cssVar, String(val));
                    appliedVars.add(cssVar);
                }
            }
        },
        addClass(...tokens) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.addClass()');
            const el = toolbarManager.container;
            if (!el || signal?.aborted) return;
            for (const token of tokens) {
                if (typeof token !== 'string') continue;
                for (const cls of token.trim().split(/\s+/)) {
                    if (!cls) continue;
                    el.classList.add(cls);
                    appliedClasses.add(cls);
                }
            }
        },
        removeClass(...tokens) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.removeClass()');
            const el = toolbarManager.container;
            if (!el) return;
            for (const token of tokens) {
                if (typeof token !== 'string') continue;
                for (const cls of token.trim().split(/\s+/)) {
                    if (!cls) continue;
                    el.classList.remove(cls);
                    appliedClasses.delete(cls);
                }
            }
        },
        addChrome(element, slot = 'before') {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.addChrome()');
            if (signal?.aborted) return () => { };
            const dispose = toolbarManager.addChrome(element, slot);
            cleanups.push(dispose);
            return dispose;
        },
        setOrientation(orientation) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.setOrientation()');
            toolbarManager.setOrientation(orientation);
        },
        setAnchor(anchor, offsetRatio) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.setAnchor()');
            toolbarManager.setAnchor(anchor, offsetRatio);
        },
        setPosition(pos) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.setPosition()');
            toolbarManager.setPosition(pos);
        },
        setDraggable(enabled, options) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.setDraggable()');
            if (signal?.aborted) return;
            modifiedDraggable = true;
            toolbarManager.setDraggable(enabled, options);
        },
        on(event, handler) {
            guard.require(PERMISSIONS.UI, 'ui.toolbar.on()');
            if (signal?.aborted) return () => { };
            const off = toolbarManager.on(event, handler);
            cleanups.push(off);
            return off;
        },
    });
}

/**
 * 构建插件上下文中的 ctx.ui 能力对象
 * @param {{
 *   pluginId: string,
 *   guard: import('../../permissions.js').PermissionGuard,
 *   signal?: AbortSignal,
 *   trackElement: (el: Element) => void,
 *   registerConfigurator?: (cb: Function) => () => void,
 * }} deps
 * @param {typeof defaultUiAdapter} [adapter]
 */
export function createUiApi(deps, adapter = defaultUiAdapter) {
    const { pluginId, guard, signal, trackElement, registerConfigurator } = deps;
    const { toolbarManager } = adapter;

    return Object.freeze({
        toolbar: createToolbarController({ guard, signal, toolbarManager }),
        toast(message, duration = 2200) {
            adapter.showToast(message, duration);
        },
        onConfigure(callback) {
            if (!registerConfigurator || signal?.aborted) return () => { };
            const off = registerConfigurator(callback);
            signal?.addEventListener('abort', off, { once: true });
            return off;
        },
        addButton(options) {
            guard.require(PERMISSIONS.UI, 'ui.addButton()');
            return toolbarManager.bindButton(pluginId, options, {
                signal,
                hasToolbarPermission: true,
            });
        },
        createOverlay(className = '') {
            guard.require(PERMISSIONS.UI, 'ui.createOverlay()');
            const container = adapter.getCanvasContainer();
            if (!container) throw new Error('[scrmux/sdk] #screen-container is not available.');
            if (getComputedStyle(container).position === 'static') {
                container.style.position = 'relative';
            }
            const layer = document.createElement('div');
            layer.className = `scrmux-plugin-overlay ${className}`.trim();
            layer.dataset.pluginId = pluginId;
            Object.assign(layer.style, {
                position: 'absolute',
                inset: '0',
                pointerEvents: 'none',
                zIndex: '20',
            });
            container.appendChild(layer);
            trackElement(layer);
            return layer;
        },
        injectStyle(cssText) {
            guard.require(PERMISSIONS.UI, 'ui.injectStyle()');
            const style = document.createElement('style');
            style.dataset.pluginId = pluginId;
            style.textContent = cssText;
            document.head.appendChild(style);
            trackElement(style);
            return style;
        },
        injectStyleUrl(url) {
            guard.require(PERMISSIONS.UI, 'ui.injectStyleUrl()');
            const link = document.createElement('link');
            link.dataset.pluginId = pluginId;
            link.rel = 'stylesheet';
            link.href = url;
            document.head.appendChild(link);
            trackElement(link);
            return link;
        },
        getToolbarLayout() {
            guard.require(PERMISSIONS.UI, 'ui.getToolbarLayout()');
            return toolbarManager.getToolbarLayout();
        },
        setToolbarLayout(tokens) {
            guard.require(PERMISSIONS.UI, 'ui.setToolbarLayout()');
            toolbarManager.setToolbarLayout(tokens);
        },
        resetToolbarLayout() {
            guard.require(PERMISSIONS.UI, 'ui.resetToolbarLayout()');
            toolbarManager.resetToolbarLayout();
        },
    });
}