/**
 * Veeva Vault Action Recorder — Shared Namespace
 * ─────────────────────────────────────────────
 * This extension's content scripts are loaded as a series of classic
 * (non-module) scripts — see manifest-snippet.json — so they can't use ES
 * `import` / `export`. Instead, every file wraps itself in an IIFE and
 * attaches its exports to this single shared `window.VeevaRecorder`
 * namespace object. Later-loaded files read their dependencies back off
 * that same object.
 *
 * This file MUST be the first entry in manifest.json's
 * `content_scripts[].js` array — every other file assumes
 * `window.VeevaRecorder` already exists.
 */
(() => {
  'use strict';
  if (!window.VeevaRecorder) {
    window.VeevaRecorder = {};
  }
})();