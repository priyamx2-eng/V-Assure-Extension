/**
 * Veeva Vault Action Recorder — Upload Capture
 * ─────────────────────────────────────────────
 * Detects completed file uploads by watching `#inboxFileList` (or whichever
 * container is configured via UPLOAD_FILE_LIST_ID) for new child elements
 * using a MutationObserver.
 *
 * Each newly detected file produces exactly one step:
 *   "Upload 'upload-testdata-docs/<filename>' to the <section> section."
 *
 * What is intentionally NOT captured:
 * • Clicks on the upload button / file-chooser trigger
 * • The file-open dialog
 * • Drag-and-drop events
 * • Upload progress / percentage updates
 * • Preview rendering
 * • Any DOM mutation that doesn't add a new file entry to the list
 *
 * Duplicate prevention:
 * • A Set of already-captured filenames is maintained in memory.
 * • It survives Start/Stop/Clear cycles (per spec: only Restart resets it).
 * • reset() is called by RuntimeMessageHandler on RESTART.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const StepFactory = VR.StepFactory;
  const { UPLOAD_FILE_LIST_ID, UPLOAD_BASE_PATH } = VR.Constants;

  // ── Section label resolution ────────────────────────────────────────────────

  /**
   * Resolves a human-readable section label from the DOM surrounding the
   * file list container. Walks up looking for heading, label, or section-title
   * elements. Falls back to "Upload Files".
   * @param {Element} listEl - The #inboxFileList element.
   */
  function resolveUploadSection(listEl) {
    if (!listEl) return 'Upload Files';

    // Walk up from the container looking for headings and titled wrappers
    let node = listEl.parentElement;
    for (let depth = 0; depth < 8 && node; depth++) {
      // Check heading tags first (most reliable)
      for (const headingTag of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) {
        const heading = node.querySelector(headingTag);
        if (heading && heading !== listEl) {
          const text = TextUtils.clean(heading.innerText || heading.textContent || '');
          if (text && text.length <= 60) return text;
        }
      }

      // Check for label-like elements
      const labelEl = node.querySelector(
        'label, [class*="section-title"], [class*="sectionTitle"], ' +
        '[class*="panel-title"], [class*="panelTitle"], ' +
        '[class*="upload-label"], [class*="uploadLabel"], ' +
        '[class*="section-header"], [class*="sectionHeader"]'
      );
      if (labelEl && labelEl !== listEl && !labelEl.contains(listEl)) {
        const text = TextUtils.clean(labelEl.innerText || labelEl.textContent || '');
        if (text && text.length <= 60) return text;
      }

      // Check the node's own aria-label / title
      const ariaLabel = (node.getAttribute('aria-label') || '').trim();
      if (ariaLabel && ariaLabel.length <= 60) return ariaLabel;
      const title = (node.getAttribute('title') || '').trim();
      if (title && title.length <= 60 && !/choose/i.test(title)) return title;

      node = node.parentElement;
    }

    return 'Upload Files';
  }

  // ── Filename extraction ─────────────────────────────────────────────────────

  /**
   * Extracts the filename from a newly added list-item element.
   * Tries progressively broader selectors.
   * @param {Element} node - A newly added child of #inboxFileList.
   * @returns {string|null}
   */
  function extractFilename(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;

    // 1. Explicit data attributes
    const dataName = node.getAttribute('data-filename') ||
                     node.getAttribute('data-name') ||
                     node.getAttribute('data-file');
    if (dataName) return dataName.trim();

    // 2. A link or span with a class hinting at filename
    const nameEl = node.querySelector(
      '[class*="filename"], [class*="file-name"], [class*="fileName"], ' +
      '[class*="file-title"], [class*="fileTitle"], ' +
      '[class*="doc-name"], [class*="docName"], ' +
      'a[download], a[href*="."], span, div'
    );
    if (nameEl) {
      const raw = (nameEl.getAttribute('download') ||
                   nameEl.getAttribute('title') ||
                   nameEl.innerText ||
                   nameEl.textContent || '').trim();
      const cleaned = TextUtils.clean(raw);
      if (cleaned && cleaned.includes('.') && cleaned.length <= 255) return cleaned;
    }

    // 3. Whole node text (e.g. when the item is a plain <li>)
    const nodeText = TextUtils.clean(node.innerText || node.textContent || '');
    if (nodeText && nodeText.includes('.') && nodeText.length <= 255 && !nodeText.includes('\n')) {
      return nodeText;
    }

    return null;
  }

  // ── UploadDetector class ───────────────────────────────────────────────────

  /**
   * Observes `#inboxFileList` for new child nodes and records one upload
   * step per unique filename, in the order they appear.
   */
  class UploadDetector {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      this.state = state;
      this.toast = toast;
      this._observer = null;
      this._seenFilenames = new Set(); // Survives clear; reset only on Restart
      this._listEl = null;
      this._section = 'Upload Files';
    }

    /**
     * Starts observing #inboxFileList. Safe to call multiple times —
     * re-uses the same observer if already active.
     */
    observe() {
      if (this._observer) return; // Already running

      // #inboxFileList may not exist yet; defer until it appears
      this._listEl = document.getElementById(UPLOAD_FILE_LIST_ID);
      if (!this._listEl) {
        this._waitForList();
        return;
      }
      this._startObserving(this._listEl);
    }

    /** Stops the MutationObserver. */
    disconnect() {
      if (this._observer) {
        this._observer.disconnect();
        this._observer = null;
      }
    }

    /**
     * Clears the seen-filenames Set.
     * Called ONLY on session Restart — not on Stop or Clear Steps.
     */
    reset() {
      this._seenFilenames.clear();
    }

    // ── Private ────────────────────────────────────────────────────────────

    /** Polls for #inboxFileList until it appears, then starts observing. */
    _waitForList() {
      const interval = setInterval(() => {
        const el = document.getElementById(UPLOAD_FILE_LIST_ID);
        if (el) {
          clearInterval(interval);
          this._listEl = el;
          this._startObserving(el);
        }
      }, 500);
    }

    _startObserving(listEl) {
      this._section = resolveUploadSection(listEl);

      this._observer = new MutationObserver((mutations) => {
        if (!this.state.isRecording) return;

        for (const mutation of mutations) {
          if (mutation.type !== 'childList') continue;
          for (const addedNode of mutation.addedNodes) {
            this._processAddedNode(addedNode);
          }
        }
      });

      this._observer.observe(listEl, { childList: true, subtree: false });

      // Also snapshot any files already in the list (already uploaded before
      // recording started) so they are not emitted as "new" later.
      for (const child of listEl.children) {
        const filename = extractFilename(child);
        if (filename) this._seenFilenames.add(filename);
      }
    }

    async _processAddedNode(node) {
      const filename = extractFilename(node);
      if (!filename) return;
      if (this._seenFilenames.has(filename)) return; // Duplicate guard

      this._seenFilenames.add(filename);

      // Refresh section label each time (may have changed if user navigated)
      if (this._listEl) this._section = resolveUploadSection(this._listEl);

      const step = StepFactory.buildFileUploadStep(filename, this._section);
      const added = await this.state.addStep(step);
      if (added) this.toast.show(added);
    }
  }

  VR.UploadDetector = UploadDetector;
  // Expose UPLOAD_BASE_PATH so other modules can reference it if needed
  // (already available via VR.Constants, but aliased here for clarity)
  VR.UPLOAD_BASE_PATH = UPLOAD_BASE_PATH;
})();
