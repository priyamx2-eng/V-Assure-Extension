/**
 * Veeva Vault Action Recorder — Runtime Message Handler
 * ─────────────────────────────────────────────
 * Handles messages from the extension's background script / popup
 * (start/stop/restart recording, state queries, and memory store/fetch
 * step injection).
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const StepFactory = VR.StepFactory;
  const SessionMemory = VR.SessionMemory;
  const VariableService = VR.VariableService;

  class RuntimeMessageHandler {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     * @param {import('./control-panel.js').ControlPanel} panel
     * @param {import('./upload-capture.js').UploadDetector} [uploadDetector]
     */
    constructor(state, toast, panel, uploadDetector) {
      this.state = state;
      this.toast = toast;
      this.panel = panel;
      this.uploadDetector = uploadDetector || null;
      this._handlers = {
        START: () => {
          this.panel.isPaused = false;
          return this._setRecording(true);
        },
        STOP: () => {
          this.panel.isPaused = false;
          return this._setRecording(false);
        },
        PAUSE: () => {
          this.panel.isPaused = true;
          return this._setRecording(false);
        },
        PLAY: () => {
          this.panel.isPaused = false;
          return this._setRecording(true);
        },
        SCREENSHOT: () => this._takeScreenshot(),
        RESTART: () => {
          this.panel.isPaused = false;
          return this._restart();
        },
        CLEAR_STEPS: () => this._clearSteps(),
        GET_STATE: () => this._getState(),
        GET_KB: () => this._getKnowledgeBase(),
        MEMORY_STORE: (msg) => this._memoryStore(msg),
        MEMORY_FETCH: (msg) => this._memoryFetch(msg),
      };
    }

    /** Registers this handler with `chrome.runtime.onMessage`. */
    listen() {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        this._dispatch(message, sendResponse);
        return true; // Keep the message channel open for the async response.
      });
    }

    async _dispatch(message, sendResponse) {
      try {
        const handler = this._handlers[message.type];
        const response = handler ? await handler(message) : undefined;
        sendResponse(response);
      } catch (error) {
        sendResponse({ error: error.message });
      }
    }

    async _setRecording(isRecording) {
      this.state.isRecording = isRecording;
      await this.state.save();
      await this.state.updateBadge();
      this.panel.updateVisibility();
      return { ok: true };
    }

    async _restart() {
      this.state.isRecording = false;
      await this.state.fullReset();     // Clears steps, counter, random seeds.
      await SessionMemory.clear();      // Wipes all generated variable→value pairs.
      if (this.uploadDetector) {
        this.uploadDetector.reset();    // Clears the seen-filenames Set.
      }
      this.panel.updateVisibility();
      return { ok: true };
    }

    /**
     * Clears only the recorded steps (and their counter).
     * Leaves session memory / variables / seeds untouched.
     * Called by the popup's "Clear Capture History" action.
     */
    async _clearSteps() {
      await this.state.clearSteps();
      return { ok: true };
    }

    async _takeScreenshot() {
      const step = await this.state.addStep(StepFactory.buildScreenshotStep());
      if (step) this.toast.show(step);
      return { ok: true, step };
    }

    _getState() {
      return { steps: this.state.steps, isRecording: this.state.isRecording, stepCounter: this.state.stepCounter };
    }

    _getKnowledgeBase() {
      return { kb: this.state.steps.map((s) => s._kb).filter(Boolean) };
    }

    async _memoryStore(msg) {
      const varName = msg.varName?.trim();
      const value = msg.value?.trim();
      if (!varName || !value) {
        throw new Error('Missing variable name or value.');
      }
      if (VariableService.isDuplicate(varName)) {
        throw new Error('Variable already exists. Please choose another variable name.');
      }

      await VariableService.register(varName, value);
      const step = await this.state.addStep(StepFactory.buildMemoryStoreStep(varName, value));
      if (step) this.toast.show(step);
      return { ok: true, step };
    }

    async _memoryFetch(msg) {
      const varName = msg.varName?.trim();
      if (!varName) {
        throw new Error('Missing variable name.');
      }
      if (!SessionMemory.has(varName)) {
        throw new Error(`Variable '${varName}' not found in session memory.`);
      }

      // Resolve the actual value BEFORE recording the step so the popup
      // can write it to the clipboard only after the step is committed.
      const value = SessionMemory.get(varName);

      const step = await this.state.addStep(StepFactory.buildMemoryFetchStep(varName));
      if (step) this.toast.show(step);
      // Return the actual value so the caller can write it to the clipboard
      // AFTER the step is already in the queue (ordering guarantee).
      return { ok: true, step, value };
    }
  }

  VR.RuntimeMessageHandler = RuntimeMessageHandler;
})();