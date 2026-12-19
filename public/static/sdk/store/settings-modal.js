// /static/sdk/store/settings-modal.js

/**
 * @typedef {Object} SettingsModalStorageApi
 * @property {(pluginId: string) => any} getPlugin
 * @property {(pluginId: string) => Record<string, any>} getData
 * @property {(pluginId: string, patch: Record<string, any>) => void} setData
 * @property {(pluginId: string) => Record<string, any>} resetSettings
 * @property {(pluginId: string) => boolean} hasConfigurator
 * @property {(pluginId: string) => boolean} openCustomConfigurator
 */

/**
 * 插件设置弹窗控制器（支持自定义配置器优先回调与声明式 manifest.settings 表单渲染）
 */
export class PluginSettingsModal {
    /**
     * @param {{
     *   cloneTemplate: (templateId: string) => DocumentFragment,
     *   storageApi: SettingsModalStorageApi,
     * }} deps
     */
    constructor({ cloneTemplate, storageApi }) {
        this.cloneTemplate = cloneTemplate;
        this.storageApi = storageApi;
        /** @type {HTMLDialogElement | null} */
        this.dialog = null;
    }

    /**
     * 绑定 DOM 中的 <dialog> 元素
     * @param {HTMLDialogElement} dialogEl
     */
    attach(dialogEl) {
        this.dialog = dialogEl;
    }

    /**
     * @returns {boolean}
     */
    isOpen() {
        return Boolean(this.dialog?.open);
    }

    /**
     * 判断插件是否可配置（声明了 settings schema 或注册了自定义配置器）
     * @param {any} pluginOrManifest
     * @returns {boolean}
     */
    canConfigure(pluginOrManifest) {
        const id = pluginOrManifest?.manifest?.id || pluginOrManifest?.id;
        const manifest = pluginOrManifest?.manifest || pluginOrManifest;
        return (
            (Array.isArray(manifest?.settings) && manifest.settings.length > 0) ||
            (Boolean(id) && this.storageApi.hasConfigurator(id))
        );
    }

    /**
     * 打开指定插件的配置界面
     * @param {string} pluginId
     * @returns {boolean}
     */
    open(pluginId) {
        if (this.storageApi.openCustomConfigurator(pluginId)) {
            return true;
        }

        const plugin = this.storageApi.getPlugin(pluginId);
        const schema = plugin?.manifest?.settings;
        if (!plugin || !Array.isArray(schema) || schema.length === 0 || !this.dialog) {
            return false;
        }

        const dialog = this.dialog;
        if (dialog.open) dialog.close();

        const currentData = this.storageApi.getData(pluginId);
        dialog.querySelector('[data-field="title"]').textContent = plugin.manifest.name || pluginId;
        dialog.querySelector('[data-field="subtitle"]').textContent = pluginId;

        const fieldsBox = dialog.querySelector('[data-field="fields"]');
        fieldsBox.replaceChildren();

        for (const field of schema) {
            fieldsBox.appendChild(this.#renderField(field, currentData));
        }

        const form = dialog.querySelector('form');
        const closeModal = () => this.close();

        dialog.querySelectorAll('[data-settings-close]').forEach((btn) => {
            btn.onclick = closeModal;
        });
        dialog.onclick = (e) => {
            if (e.target === dialog) closeModal();
        };
        dialog.querySelector('[data-settings-reset]').onclick = () => {
            this.storageApi.resetSettings(pluginId);
            this.open(pluginId);
        };

        form.onsubmit = (e) => {
            e.preventDefault();
            const patch = this.#collectFormPatch(form, schema);
            this.storageApi.setData(pluginId, patch);
            closeModal();
        };

        dialog.showModal();
        return true;
    }

    close() {
        if (this.dialog?.open) {
            this.dialog.close();
        }
    }

    #renderField(field, currentData) {
        const rawVal = Object.prototype.hasOwnProperty.call(currentData, field.key)
            ? currentData[field.key]
            : field.default;

        const tplId =
            field.type === 'boolean'
                ? 'tpl-scrmux-store-setting-boolean'
                : field.type === 'select'
                    ? 'tpl-scrmux-store-setting-select'
                    : field.type === 'textarea'
                        ? 'tpl-scrmux-store-setting-textarea'
                        : 'tpl-scrmux-store-setting-input';

        const fieldFrag = this.cloneTemplate(tplId);
        fieldFrag.querySelector('[data-field="label"]').textContent = field.label || field.key;

        const descEl = fieldFrag.querySelector('[data-field="desc"]');
        if (field.description) {
            descEl.textContent = field.description;
        } else {
            descEl.remove();
        }

        const input = fieldFrag.querySelector('[data-field="input"]');
        input.name = field.key;

        if (field.type === 'boolean') {
            input.checked = Boolean(rawVal);
        } else if (field.type === 'select' && Array.isArray(field.options)) {
            for (const opt of field.options) {
                const optVal = typeof opt === 'object' ? opt.value : opt;
                const optLabel = typeof opt === 'object' ? opt.label : opt;
                input.add(
                    new Option(String(optLabel), String(optVal), false, String(rawVal ?? '') === String(optVal))
                );
            }
        } else if (field.type === 'textarea') {
            input.value = rawVal ?? '';
            if (field.placeholder) input.placeholder = field.placeholder;
            if (field.rows !== undefined) input.rows = Number(field.rows);
        } else {
            input.type = field.type === 'number' ? 'number' : field.type === 'password' ? 'password' : 'text';
            input.value = rawVal ?? '';
            if (field.placeholder) input.placeholder = field.placeholder;
            if (field.type === 'number') {
                if (field.min !== undefined) input.min = String(field.min);
                if (field.max !== undefined) input.max = String(field.max);
                if (field.step !== undefined) input.step = String(field.step);
            }
        }

        return fieldFrag;
    }

    #collectFormPatch(form, schema) {
        const patch = {};
        for (const field of schema) {
            const el = form.elements.namedItem(field.key);
            if (!el) continue;
            if (field.type === 'boolean') {
                patch[field.key] = el.checked;
            } else if (field.type === 'number') {
                patch[field.key] = el.value === '' ? (field.default ?? 0) : Number(el.value);
            } else {
                const matchedOpt = Array.isArray(field.options)
                    ? field.options.find((o) => typeof o === 'object' && String(o.value) === el.value)
                    : null;
                patch[field.key] =
                    matchedOpt && typeof matchedOpt.value === 'number' ? Number(el.value) : el.value;
            }
        }
        return patch;
    }
}