/**
 * Veeva Vault Action Recorder — Control Panel
 * ─────────────────────────────────────────────
 * Renders the draggable on-page control panel: a "current step" label
 * input and a screenshot button. Visible only while recording.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const StepFactory = VR.StepFactory;
  const { OWN_UI_IDS } = VR.Constants;

  class ControlPanel {
    /**
     * @param {import('./07-recording-state.js').RecordingState} state
     * @param {import('./08-toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      this.state = state;
      this.toast = toast;
      this.container = null;
      this.stepInput = null;

      this._drag = { isDragging: false, startX: 0, startY: 0, offsetX: 0, offsetY: 0 };
    }

    /** Builds and inserts the panel DOM (idempotent — no-ops if already created). */
    create() {
      if (this.container) return;

      this.container = this._buildContainer();
      this.stepInput = this._buildStepInputSection();
      const screenshotButton = this._buildScreenshotButton();

      this.container.appendChild(this.stepInput.wrapper);
      this.container.appendChild(screenshotButton);
      document.body.appendChild(this.container);
    }

    /** Shows/hides the panel based on current recording state. */
    updateVisibility() {
      if (this.container) this.container.style.display = this.state.isRecording ? 'flex' : 'none';
    }

    _buildContainer() {
      const container = document.createElement('div');
      container.id = OWN_UI_IDS.panel;
      container.style.cssText = `
        position:fixed;top:20px;right:20px;z-index:2147483647;
        background:#080d14;border:1px solid #1e2d3e;border-radius:8px;padding:12px;
        display:none;flex-direction:column;gap:10px;font-family:'Outfit',sans-serif;
        color:#e2e8f0;box-shadow:0 8px 24px rgba(0,0,0,0.5);width:180px;
        cursor:move;user-select:none;
      `;
      container.addEventListener('mousedown', this._onDragStart.bind(this));
      document.addEventListener('mouseup', this._onDragEnd.bind(this));
      document.addEventListener('mousemove', this._onDrag.bind(this), { passive: true });
      return container;
    }

    _buildStepInputSection() {
      const wrapper = document.createElement('div');
      wrapper.style.cssText = 'display:flex;flex-direction:column;gap:4px;';

      const label = document.createElement('label');
      label.innerText = 'Current Step:';
      label.style.cssText = 'font-size:11px;color:#6b8094;font-weight:600;';

      const input = document.createElement('input');
      input.type = 'text';
      input.id = OWN_UI_IDS.stepInput;
      input.placeholder = 'e.g., Step 1';
      input.setAttribute('autocomplete', 'off');
      input.style.cssText = `
        background:#111e2e;border:1px solid #253545;color:#e2e8f0;
        padding:6px 8px;border-radius:4px;font-size:12px;outline:none;
      `;

      // Prevent keystrokes in the panel's own input from being picked up
      // by the page-wide recording listeners.
      ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) =>
        input.addEventListener(evt, (e) => e.stopPropagation())
      );

      input.addEventListener('change', () => this._onStepLabelChange(input));

      wrapper.appendChild(label);
      wrapper.appendChild(input);
      return { wrapper, input };
    }

    async _onStepLabelChange(input) {
      const value = input.value.trim();
      this.state.userStep = value || null;
      if (!value) return;

      const step = await this.state.addStep(StepFactory.buildStepMarker(value));
      if (step) this.toast.show(step);
    }

    _buildScreenshotButton() {
      const button = document.createElement('button');
      button.innerText = '📷 Screenshot';
      button.style.cssText = `
        background:#253545;border:1px solid #1e2d3e;color:#e2e8f0;
        padding:8px 10px;border-radius:4px;font-size:12px;cursor:pointer;
        font-weight:600;transition:background 0.15s;
      `;
      button.onmouseover = () => { button.style.background = '#1e2d3e'; };
      button.onmouseout = () => { button.style.background = '#253545'; };
      button.addEventListener('click', (e) => this._onScreenshotClick(e));
      return button;
    }

    async _onScreenshotClick(e) {
      e.stopPropagation();
      e.preventDefault();
      const step = await this.state.addStep(StepFactory.buildScreenshotStep());
      if (step) this.toast.show(step);
    }

    _onDragStart(e) {
      if (['INPUT', 'BUTTON'].includes(e.target.tagName)) return;
      this._drag.startX = e.clientX - this._drag.offsetX;
      this._drag.startY = e.clientY - this._drag.offsetY;
      this._drag.isDragging = true;
    }

    _onDragEnd() {
      this._drag.isDragging = false;
    }

    _onDrag(e) {
      if (!this._drag.isDragging) return;
      e.preventDefault();
      this._drag.offsetX = e.clientX - this._drag.startX;
      this._drag.offsetY = e.clientY - this._drag.startY;
      requestAnimationFrame(() => {
        if (this.container) {
          this.container.style.transform = `translate3d(${this._drag.offsetX}px, ${this._drag.offsetY}px, 0)`;
        }
      });
    }
  }

  VR.ControlPanel = ControlPanel;
})();