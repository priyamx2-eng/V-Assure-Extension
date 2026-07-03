/**
 * Veeva Vault Action Recorder — Toast Notifier
 * ─────────────────────────────────────────────
 * Renders a small fixed-position "last action recorded" notification.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const {
    OWN_UI_IDS,
    TOAST_COLORS_BY_ACTION,
    TOAST_DEFAULT_COLOR,
    TOAST_DISPLAY_MS,
    ELEMENT_TYPE_DISPLAY_NAMES,
  } = VR.Constants;

  class ToastNotifier {
    constructor() {
      this.element = null;
      this.hideTimer = null;
    }

    /** Lazily creates the toast DOM element on first use. */
    _ensureElement() {
      if (this.element) return;
      this.element = document.createElement('div');
      this.element.id = OWN_UI_IDS.toast;
      this.element.style.cssText = `
        position:fixed;bottom:20px;right:20px;z-index:2147483647;
        background:#0f172a;color:#e2e8f0;font:600 11px/1.4 'SF Mono',monospace;
        padding:9px 13px;border-radius:8px;border-left:3px solid #22d3ee;
        box-shadow:0 8px 24px rgba(0,0,0,0.5);pointer-events:none;
        transition:opacity 0.25s ease;max-width:300px;
      `;
      document.body.appendChild(this.element);
    }

    /** Shows a toast summarizing the given step, auto-hiding after TOAST_DISPLAY_MS. */
    show(step) {
      if (!step) return;
      this._ensureElement();

      const color = TOAST_COLORS_BY_ACTION[step.action] || TOAST_DEFAULT_COLOR;
      const label = step.element.label || step.element.type;
      const value = step.element.inputValue || step.element.selectedValue || '';
      const humanType = ELEMENT_TYPE_DISPLAY_NAMES[step.element.type] || step.element.type;
      const userStepPrefix = step.userStep ? `[${step.userStep}] ` : '';
      const valueSuffix = value ? ` → "${value}"` : '';

      this.element.style.borderLeftColor = color;
      this.element.innerHTML =
        `<span style="color:${color};text-transform:uppercase;font-size:9px;letter-spacing:.08em;">` +
        `#${step.step} ${step.action} · ${humanType}</span><br>` +
        `<span style="color:#f1f5f9;">${userStepPrefix}${label}${valueSuffix}</span>`;
      this.element.style.opacity = '1';

      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        if (this.element) this.element.style.opacity = '0';
      }, TOAST_DISPLAY_MS);
    }
  }

  VR.ToastNotifier = ToastNotifier;
})();