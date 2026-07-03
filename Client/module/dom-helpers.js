/**
 * Veeva Vault Action Recorder — DOM Helpers
 * ─────────────────────────────────────────────
 * Small standalone DOM utility functions that don't belong to any single
 * larger module. `getElementKind` reads `VR.ElementInspector` and
 * `VR.Constants` lazily at call time (not at file-load time), so this file
 * can be loaded before or after 04-element-inspector.js without issue.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;

  /**
   * Builds the most stable short CSS selector for an element.
   * Priority: #id → [data-test] → [data-action] → tag + first two classes.
   * @param {Element} el
   * @returns {string}
   */
  function buildBestSelector(el) {
    if (!el) return '';
    if (el.id) return `#${CSS.escape(el.id)}`;
    const dataTest = el.getAttribute('data-test');
    if (dataTest) return `[data-test="${CSS.escape(dataTest)}"]`;
    const dataAction = el.getAttribute('data-action');
    if (dataAction) return `[data-action="${CSS.escape(dataAction)}"]`;
    const tag = el.tagName.toLowerCase();
    const classes = Array.from(el.classList).slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('');
    return `${tag}${classes}`;
  }

  /**
   * Returns the human-readable element kind label (e.g. "button", "label")
   * for use in element-presence validation prompts.
   * @param {Element} el
   * @returns {string}
   */
  function getElementKind(el) {
    if (!el) return 'element';
    const type = VR.ElementInspector.classify(el);
    return VR.Constants.ELEMENT_TYPE_DISPLAY_NAMES[type] || el.tagName?.toLowerCase() || 'element';
  }

  VR.DomHelpers = { buildBestSelector, getElementKind };
})();