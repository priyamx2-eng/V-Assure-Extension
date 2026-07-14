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
      this.isPaused = false;
      this.stepCounter = 0;
      this.userStep = null;
      // Serial queue: ensures concurrent addStep calls are processed in the
      // exact order they arrive, preventing async reordering races.
      this._stepQueue = Promise.resolve();
    }

    /** Loads persisted state from chrome.storage.local. */
    async load() {
      return new Promise((resolve) => {
        chrome.storage.local.get(['veevaSteps', 'veevaRecording', 'veevaPaused', 'veevaCounter'], (result) => {
          this.steps = result.veevaSteps || [];
          this.stepCounter = result.veevaCounter || 0;
          this.isRecording = result.veevaRecording || false;
          this.isPaused = result.veevaPaused || false;
          resolve();
        });
      });
    }

    /** Persists current state to chrome.storage.local. */
    async save() {
      return new Promise((resolve) => {
        chrome.storage.local.set(
          { veevaSteps: this.steps, veevaRecording: this.isRecording, veevaPaused: this.isPaused, veevaCounter: this.stepCounter },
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
     * Enqueues a step addition onto the serial queue so that concurrent
     * async callers are always processed in arrival order.
     *
     * @returns {Promise<object|null>} The added step, or `null` if it was `null`/a duplicate.
     */
    addStep(step) {
      const result = this._stepQueue.then(() => this._doAddStep(step));
      // The queue advances even if _doAddStep throws, so errors never stall it.
      this._stepQueue = result.catch(() => {});
      return result;
    }

    /** Internal: the actual (non-queued) step-addition logic. */
    async _doAddStep(step) {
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

      // Radio button re-selection must always be captured (spec §5).
      if (step.element?.type === 'radio' || step.element?.radioValue !== undefined) return false;

      const elapsedMs = new Date(step.timestamp) - new Date(last.timestamp);
      const sameActionAndLabel = last.action === step.action && last.element.label === step.element.label;
      if (elapsedMs >= DUPLICATE_STEP_WINDOW_MS || !sameActionAndLabel) return false;

      const sameInputValue = (last.element.inputValue ?? '') === (step.element.inputValue ?? '');
      const sameSelectedValue = (last.element.selectedValue ?? '') === (step.element.selectedValue ?? '');
      return sameInputValue && sameSelectedValue;
    }

    /**
     * Clears only the recorded steps and resets the step counter.
     * Does NOT touch session memory, variables, or random seeds.
     * Used by the "Clear Capture History" action in the popup.
     */
    async clearSteps() {
      this.steps = [];
      this.stepCounter = 0;
      this._stepQueue = Promise.resolve(); // Drain any queued additions.
      await this.save();
      await this.updateBadge();
    }

    /**
     * Full session reset: clears steps, counter, AND random seeds.
     * Session memory (variables) is cleared separately by the caller
     * (RuntimeMessageHandler._restart / popup restartBtn handler).
     * Used by the "Restart" action only.
     */
    async fullReset() {
      this.steps = [];
      this.stepCounter = 0;
      this._stepQueue = Promise.resolve();
      await this.save();
      chrome.storage.local.remove(['veevaRandomSeeds']);
      await this.updateBadge();
    }
  }

  VR.RecordingState = RecordingState;
})();