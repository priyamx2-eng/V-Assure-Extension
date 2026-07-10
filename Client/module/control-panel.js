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
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      this.state = state;
      this.toast = toast;
      this.container = null;
      this.buttons = {};
      this.isPaused = false;

      this._drag = { isDragging: false, startX: 0, startY: 0, offsetX: 0, offsetY: 0 };
    }

    /** Builds and inserts the panel DOM (idempotent — no-ops if already created). */
    create() {
      if (this.container) return;

      this.container = this._buildContainer();
      const buttonsWrapper = this._buildButtonsSection();

      this.container.appendChild(buttonsWrapper);
      document.body.appendChild(this.container);
    }

    /** Shows/hides the panel based on current recording state. */
    updateVisibility() {
      const shouldShow = this.state.isRecording || this.isPaused;
      if (this.container) {
        this.container.style.display = shouldShow ? 'flex' : 'none';
        this._updateButtonStates();
      }
    }

    _updateButtonStates() {
      if (!this.buttons.continue) return;
      this.buttons.continue.disabled = this.state.isRecording;
      this.buttons.pause.disabled = !this.state.isRecording;
      this.buttons.screenshot.disabled = !this.state.isRecording;
      this.buttons.stop.disabled = !this.state.isRecording && !this.isPaused;

      // Update opacity and cursor for disabled state visually
      Object.values(this.buttons).forEach(btn => {
        btn.style.opacity = btn.disabled ? '0.35' : '1';
        btn.style.cursor = btn.disabled ? 'not-allowed' : 'pointer';
      });
    }

    _buildContainer() {
      const container = document.createElement('div');
      container.id = OWN_UI_IDS.panel;
      container.style.cssText = `
        position:fixed;top:20px;right:20px;z-index:2147483647;
        background:#080d14;border:1px solid #1e2d3e;border-radius:20px;padding:6px 8px;
        display:none;flex-direction:row;gap:6px;font-family:'Outfit',sans-serif;
        color:#e2e8f0;box-shadow:0 8px 24px rgba(0,0,0,0.5);
        cursor:move;user-select:none;align-items:center;
      `;
      container.addEventListener('mousedown', this._onDragStart.bind(this));
      document.addEventListener('mouseup', this._onDragEnd.bind(this));
      document.addEventListener('mousemove', this._onDrag.bind(this), { passive: true });
      return container;
    }

    _createPanelButton(icon, title, onClick) {
      const button = document.createElement('button');
      button.innerText = icon;
      button.title = title;
      button.style.cssText = `
        background:#111e2e;border:1px solid #1e2d3e;color:#e2e8f0;
        width:32px;height:32px;border-radius:50%;font-size:14px;cursor:pointer;
        display:flex;align-items:center;justify-content:center;
        transition:all 0.15s;padding:0;outline:none;
      `;
      button.onmouseover = () => { if (!button.disabled) { button.style.background = '#1e2d3e'; button.style.borderColor = '#22d3ee'; } };
      button.onmouseout = () => { if (!button.disabled) { button.style.background = '#111e2e'; button.style.borderColor = '#1e2d3e'; } };

      button.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!button.disabled) onClick(e);
      });

      ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) =>
        button.addEventListener(evt, (e) => e.stopPropagation())
      );

      return button;
    }

    _buildButtonsSection() {
      const wrapper = document.createElement('div');
      wrapper.style.cssText = 'display:flex;flex-direction:row;gap:6px;align-items:center;';

      this.buttons.screenshot = this._createPanelButton('📸', 'Take Screenshot', () => this._onScreenshotClick());
      this.buttons.pause = this._createPanelButton('⏸', 'Pause Recording', () => this._setRecordingState(false, true));
      this.buttons.continue = this._createPanelButton('▶', 'Continue Recording', () => this._setRecordingState(true, false));
      this.buttons.stop = this._createPanelButton('■', 'Stop Recording', () => this._setRecordingState(false, false));

      wrapper.appendChild(this.buttons.screenshot);
      wrapper.appendChild(this.buttons.pause);
      wrapper.appendChild(this.buttons.continue);
      wrapper.appendChild(this.buttons.stop);

      return wrapper;
    }

    async _setRecordingState(isRecording, isPaused = false) {
      this.isPaused = isPaused;
      this.state.isRecording = isRecording;
      await this.state.save();
      await this.state.updateBadge();
      this.updateVisibility();
    }

    async _onScreenshotClick() {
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