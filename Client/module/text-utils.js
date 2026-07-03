/**
 * Veeva Vault Action Recorder — Text Utilities
 * ─────────────────────────────────────────────
 * Pure, stateless string helpers used throughout DOM analysis. Kept
 * separate from DOM-walking logic so they're trivially testable/reusable.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const { MIN_LABEL_LENGTH, MAX_LABEL_LENGTH, NOISE_PATTERNS } = VR.Constants;

  const TextUtils = {
    /** Collapses whitespace, strips footnote/asterisk marks, and trims. */
    clean(text) {
      if (!text) return '';
      return text
        .replace(/\s+/g, ' ')
        .replace(/[*✱†‡]/g, '')
        .replace(/\u00a0/g, ' ')
        .trim();
    },

    /** True if `text` is empty, too short/long, or matches a known noise pattern. */
    isNoisy(text) {
      if (!text || text.length < MIN_LABEL_LENGTH || text.length > MAX_LABEL_LENGTH) return true;
      return NOISE_PATTERNS.some((pattern) => pattern.test(text));
    },

    /** Converts arbitrary text into a short, lowercase, underscore-joined slug. */
    toSlug(text, maxLength = 40) {
      return (text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, '')
        .trim()
        .replace(/\s+/g, '_')
        .substring(0, maxLength);
    },
  };

  VR.TextUtils = TextUtils;
})();