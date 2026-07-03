/**
 * Veeva Vault Action Recorder — Recording State
 * ─────────────────────────────────────────────
 * Owns the recorder's persisted state (recorded steps, recording flag,
 * step counter, current user-supplied step label) and synchronizes it
 * with `chrome.storage.local`. Also notifies the extension's badge.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const { DUPLICATE_STEP_WINDOW_MS } = VR.Constants;

  class RecordingState {
    constructor() {
      this.steps = [];
      this.isRecording = false;
      this.stepCounter = 0;
      this.userStep = null;
    }

    /** Loads persisted state from chrome.storage.local. */
    async load() {
      return new Promise((resolve) => {
        chrome.storage.local.get(['veevaSteps', 'veevaRecording', 'veevaCounter'], (result) => {
          this.steps = result.veevaSteps || [];
          this.stepCounter = result.veevaCounter || 0;
          this.isRecording = result.veevaRecording || false;
          resolve();
        });
      });
    }

    /** Persists current state to chrome.storage.local. */
    async save() {
      return new Promise((resolve) => {
        chrome.storage.local.set(
          { veevaSteps: this.steps, veevaRecording: this.isRecording, veevaCounter: this.stepCounter },
          resolve
        );
      });
    }

    /** Notifies the extension UI (badge) of the current step count / recording status. */
    async updateBadge() {
      try {
        await chrome.runtime.sendMessage({ type: 'BADGE', count: this.steps.length, recording: this.isRecording });
      } catch {
        // No listener (e.g. popup closed) — safe to ignore.
      }
    }

    /**
     * Adds a step to the recording, after de-duplicating against the
     * immediately preceding step (same action/label/value within
     * DUPLICATE_STEP_WINDOW_MS is treated as a repeat, not a new step —
     * this happens when multiple DOM events fire for one logical action).
     * Persists state and updates the badge on success.
     *
     * @returns {object|null} The added step, or `null` if it was `null`/a duplicate.
     */
    async addStep(step) {
      if (!step) return null;
      if (this._isDuplicateOfLastStep(step)) return null;

      step.step = ++this.stepCounter;
      step.userStep = this.userStep;
      this.steps.push(step);

      await this.save();
      await this.updateBadge();
      return step;
    }

    /** True if `step` is an immediate repeat of the last recorded step. */
    _isDuplicateOfLastStep(step) {
      const last = this.steps[this.steps.length - 1];
      if (!last) return false;

      const elapsedMs = new Date(step.timestamp) - new Date(last.timestamp);
      const sameActionAndLabel = last.action === step.action && last.element.label === step.element.label;
      if (elapsedMs >= DUPLICATE_STEP_WINDOW_MS || !sameActionAndLabel) return false;

      const sameInputValue = (last.element.inputValue ?? '') === (step.element.inputValue ?? '');
      const sameSelectedValue = (last.element.selectedValue ?? '') === (step.element.selectedValue ?? '');
      return sameInputValue && sameSelectedValue;
    }

    /** Clears all recorded steps and resets the counter. */
    async clear() {
      this.steps = [];
      this.stepCounter = 0;
      await this.save();
      // Also clear any persisted random seeds so that the next
      // execution starts fresh (consistent with the Restart contract).
      chrome.storage.local.remove(['veevaRandomSeeds']);
      await this.updateBadge();
    }
  }

  VR.RecordingState = RecordingState;
})();