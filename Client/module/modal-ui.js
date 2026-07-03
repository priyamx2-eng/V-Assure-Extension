/**
 * Veeva Vault Action Recorder — Modal Dialogs
 * ─────────────────────────────────────────────
 * ModalUI (base overlay/card class) + ValidationModal (Feature 1 — Option 1,
 * custom-text validation) + DynamicValueModal (Feature 2, prefix/suffix
 * dynamic value generation).
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const ElementInspector = VR.ElementInspector;
  const StepFactory = VR.StepFactory;
  const { buildBestSelector } = VR.DomHelpers;
  const { OWN_UI_IDS } = VR.Constants;

  /**
   * Base class for in-page modal overlay dialogs.
   * Handles overlay creation, backdrop-click dismissal, and Escape-key handling.
   * Subclasses build their own card content and call `this.open(cardContent)`.
   *
   * Every overlay is registered under `OWN_UI_IDS.modal` so the recorder's
   * event handlers automatically ignore all interactions inside it.
   */
  class ModalUI {
    constructor() {
      this._overlay = null;
      this._onKeyDown = this._handleKeyDown.bind(this);
    }

    /**
     * Injects a full-screen semi-transparent overlay containing `cardContent`.
     * Closes any previously open modal first.
     * @param {HTMLElement} cardContent
     */
    open(cardContent) {
      this.close();

      const overlay = document.createElement('div');
      overlay.id = OWN_UI_IDS.modal;
      overlay.style.cssText = [
        'position:fixed;inset:0;z-index:2147483647;',
        'background:rgba(0,0,0,0.72);',
        'display:flex;align-items:center;justify-content:center;',
        "font-family:'Outfit',sans-serif;",
      ].join('');

      const card = document.createElement('div');
      card.style.cssText = [
        'background:#0d1522;border:1px solid #1e2d3e;border-radius:10px;',
        'padding:20px;min-width:300px;max-width:420px;width:90%;',
        'box-shadow:0 16px 40px rgba(0,0,0,0.65);color:#e2e8f0;',
      ].join('');
      card.appendChild(cardContent);

      // Clicking the backdrop closes the modal.
      overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.close(); });

      overlay.appendChild(card);
      document.body.appendChild(overlay);
      this._overlay = overlay;
      document.addEventListener('keydown', this._onKeyDown, true);
    }

    /** Removes the modal from the DOM. */
    close() {
      if (this._overlay) {
        this._overlay.remove();
        this._overlay = null;
      }
      document.removeEventListener('keydown', this._onKeyDown, true);
    }

    _handleKeyDown(e) {
      if (e.key === 'Escape') this.close();
    }

    // ── Shared DOM helpers ────────────────────────────────────────────────

    /**
     * Creates a labelled text input wrapped in a flex column.
     * All keystrokes inside the input are stopped from bubbling to the page
     * recorder, preventing accidental step recording while the user types.
     * @returns {HTMLElement} wrapper div containing label + input.
     */
    _makeInputField(labelText, placeholder) {
      const wrapper = document.createElement('div');
      wrapper.style.cssText = 'display:flex;flex-direction:column;gap:5px;';

      const lbl = document.createElement('label');
      lbl.textContent = labelText;
      lbl.style.cssText = 'font-size:11px;color:#6b8094;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;';

      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = placeholder;
      input.setAttribute('autocomplete', 'off');
      input.style.cssText = [
        'background:#111e2e;border:1px solid #253545;color:#e2e8f0;',
        'padding:8px 10px;border-radius:6px;font-size:12px;outline:none;',
        'transition:border-color 0.15s;',
      ].join('');
      input.addEventListener('focus', () => { input.style.borderColor = '#0ea5e9'; });
      input.addEventListener('blur',  () => { input.style.borderColor = '#253545'; });
      // Stop keystrokes from reaching the page-level recording listeners.
      ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) =>
        input.addEventListener(evt, (e) => e.stopPropagation())
      );

      wrapper.appendChild(lbl);
      wrapper.appendChild(input);
      return wrapper;
    }

    /** Creates a styled action button with hover colour transition. */
    _makeButton(text, bgColor, hoverColor, textColor = '#e2e8f0') {
      const btn = document.createElement('button');
      btn.textContent = text;
      btn.style.cssText = [
        `background:${bgColor};border:none;color:${textColor};`,
        'padding:8px 18px;border-radius:6px;font-size:12px;font-weight:600;',
        'cursor:pointer;transition:background 0.15s;',
      ].join('');
      btn.addEventListener('mouseenter', () => { btn.style.background = hoverColor; });
      btn.addEventListener('mouseleave', () => { btn.style.background = bgColor; });
      return btn;
    }
  }

  /**
   * Modal dialog for Feature 1 — Option 1 ("Validate" context menu action).
   *
   * Prompts the user to enter a free-text validation description, then
   * records a `customValidation` step combining the element's visible text
   * with the user's description.
   *
   * Generated KB output: `Verify "<elementText>" <validationText>.`
   */
  class ValidationModal extends ModalUI {
    /**
     * @param {import('./07-recording-state.js').RecordingState} state
     * @param {import('./08-toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      super();
      this.state = state;
      this.toast = toast;
    }

    /**
     * Opens the validation description dialog for the given element.
     * @param {Element} el - The right-clicked target element.
     */
    show(el) {
      const label =
        ElementInspector.resolveLabel(el) ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        ElementInspector.findNearbyLabel(el) ||
        el.innerText?.trim()?.substring(0, 60) ||
        'element';

      const elementText =
        TextUtils.clean(el.innerText || el.textContent || label).substring(0, 80) || label;

      const container = document.createElement('div');
      container.style.cssText = 'display:flex;flex-direction:column;gap:14px;';

      // Title bar
      const titleBar = document.createElement('div');
      titleBar.style.cssText = [
        'font-size:14px;font-weight:700;color:#e2e8f0;',
        'border-bottom:1px solid #1e2d3e;padding-bottom:10px;',
        'display:flex;align-items:center;gap:8px;',
      ].join('');
      titleBar.innerHTML = '<span style="color:#34d399;font-size:16px;">\u2726</span> Enter Validation Description';

      // Element context hint — shows the user which element they right-clicked.
      const hint = document.createElement('div');
      hint.style.cssText = [
        'font-size:11px;color:#6b8094;background:#111e2e;',
        'border-radius:5px;padding:6px 10px;border-left:2px solid #34d399;',
      ].join('');
      hint.textContent = `Element: "${elementText}"`;

      // Validation description textarea
      const textarea = document.createElement('textarea');
      textarea.placeholder = 'e.g. Complete button is displayed on the taskbar';
      textarea.style.cssText = [
        'background:#111e2e;border:1px solid #253545;color:#e2e8f0;',
        'padding:8px 10px;border-radius:6px;font-size:12px;outline:none;',
        "resize:vertical;min-height:72px;font-family:'Outfit',sans-serif;line-height:1.5;",
        'transition:border-color 0.15s;',
      ].join('');
      textarea.addEventListener('focus', () => { textarea.style.borderColor = '#0ea5e9'; });
      textarea.addEventListener('blur',  () => { textarea.style.borderColor = '#253545'; });
      // Prevent the recorder from picking up keystrokes typed inside the modal.
      ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) =>
        textarea.addEventListener(evt, (e) => e.stopPropagation())
      );

      // Buttons
      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

      const cancelBtn = this._makeButton('Cancel', '#253545', '#1e2d3e');
      cancelBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); this.close(); });

      const saveBtn = this._makeButton('Save', '#0ea5e9', '#0284c7', '#fff');
      saveBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const validationText = textarea.value.trim();
        if (!validationText) {
          textarea.style.borderColor = '#ef4444';
          setTimeout(() => { textarea.style.borderColor = '#253545'; }, 1500);
          return;
        }
        this.close();
        this._record(el, label, elementText, validationText);
      });

      btnRow.appendChild(cancelBtn);
      btnRow.appendChild(saveBtn);

      container.appendChild(titleBar);
      container.appendChild(hint);
      container.appendChild(textarea);
      container.appendChild(btnRow);

      this.open(container);
      setTimeout(() => textarea.focus(), 50);
    }

    async _record(el, label, elementText, validationText) {
      const selector = buildBestSelector(el);
      const step = StepFactory.buildCustomValidationStep(label, selector, elementText, validationText);
      const added = await this.state.addStep(step);
      if (added) this.toast.show(added);
    }
  }

  /**
   * Modal dialog for Feature 2 ("Dynamic Value with Prefix / Suffix").
   *
   * Generates a random 8-digit number combined with a user-supplied prefix
   * OR suffix (never both), registers the result in SessionMemory so the
   * recorder can later auto-replace typed occurrences with the variable
   * reference, and provides a one-click Copy button.
   */
  class DynamicValueModal extends ModalUI {
    /** @param {import('./08-toast-notifier.js').ToastNotifier} toast */
    constructor(toast) {
      super();
      this.toast = toast;
    }

    /**
     * Opens the dynamic value generation dialog.
     * @param {'prefix'|'suffix'} mode
     */
    show(mode) {
      const isPrefix = mode === 'prefix';
      const affixLabel = isPrefix ? 'Prefix' : 'Suffix';

      const container = document.createElement('div');
      container.style.cssText = 'display:flex;flex-direction:column;gap:14px;';

      // Title bar
      const titleBar = document.createElement('div');
      titleBar.style.cssText = [
        'font-size:14px;font-weight:700;color:#e2e8f0;',
        'border-bottom:1px solid #1e2d3e;padding-bottom:10px;',
        'display:flex;align-items:center;gap:8px;',
      ].join('');
      titleBar.innerHTML = `<span style="color:#6366f1;font-size:16px;">&#x2295;</span> Dynamic Value with ${affixLabel}`;

      // Affix input (Prefix or Suffix)
      const affixField = this._makeInputField(`Enter ${affixLabel}`, isPrefix ? 'e.g. EMP' : 'e.g. QA');
      const affixInput = affixField.querySelector('input');

      // Variable name input
      const varField = this._makeInputField('Variable Name', 'e.g. employeeId');
      const varInput = varField.querySelector('input');

      // Inline error message
      const errorMsg = document.createElement('div');
      errorMsg.style.cssText = 'font-size:11px;color:#ef4444;display:none;min-height:16px;';

      // Generate button
      const generateBtn = this._makeButton('Generate', '#0ea5e9', '#0284c7', '#fff');

      // Result area (rendered hidden; revealed after successful generation)
      const resultArea = document.createElement('div');
      resultArea.style.cssText = [
        'display:none;background:#111e2e;border:1px solid #1e2d3e;',
        'border-radius:7px;padding:12px;flex-direction:column;gap:8px;',
      ].join('');

      const resultCaption = document.createElement('div');
      resultCaption.style.cssText = 'font-size:10px;color:#6b8094;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;';
      resultCaption.textContent = 'Generated Value';

      const resultValue = document.createElement('div');
      resultValue.style.cssText = 'font-size:15px;font-weight:700;color:#22d3ee;word-break:break-all;letter-spacing:0.02em;';

      const copyBtn = this._makeButton('&#x29C9; Copy', '#253545', '#1e2d3e');
      copyBtn.style.cssText += 'align-self:flex-start;font-size:11px;padding:6px 12px;';

      const varHint = document.createElement('div');
      varHint.style.cssText = 'font-size:10px;color:#6b8094;border-top:1px solid #1a2535;padding-top:8px;';

      resultArea.appendChild(resultCaption);
      resultArea.appendChild(resultValue);
      resultArea.appendChild(copyBtn);
      resultArea.appendChild(varHint);

      // Generate button handler
      generateBtn.addEventListener('mousedown', (e) => e.preventDefault());
      generateBtn.addEventListener('click', async () => {
        const affixValue = affixInput.value.trim();
        const varName   = varInput.value.trim();

        errorMsg.style.display = 'none';
        errorMsg.textContent = '';

        if (!affixValue) {
          errorMsg.textContent = `${affixLabel} value is required.`;
          errorMsg.style.display = 'block';
          affixInput.focus();
          return;
        }
        if (!varName) {
          errorMsg.textContent = 'Variable name is required.';
          errorMsg.style.display = 'block';
          varInput.focus();
          return;
        }
        if (VR.VariableService.isDuplicate(varName)) {
          errorMsg.textContent = 'Variable already exists. Please choose another variable name.';
          errorMsg.style.display = 'block';
          varInput.focus();
          return;
        }

        const { finalValue } = VR.DynamicValueGenerator.generate(mode, affixValue);

        try {
          await VR.VariableService.register(varName, finalValue);
        } catch (err) {
          errorMsg.textContent = err.message;
          errorMsg.style.display = 'block';
          return;
        }

        resultValue.textContent = finalValue;
        varHint.textContent =
          `Typing "${finalValue}" in any field will be stored as \${${varName}}`;
        resultArea.style.display = 'flex';

        // Copy button wires to the just-generated value.
        copyBtn.onclick = () => {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(finalValue).then(() => {
              copyBtn.innerHTML = '&#x2713; Copied!';
              setTimeout(() => { copyBtn.innerHTML = '&#x29C9; Copy'; }, 2000);
            });
          }
        };

        // Lock Generate so the user can't accidentally create a duplicate run.
        generateBtn.disabled = true;
        generateBtn.style.opacity = '0.5';
        generateBtn.title = 'Value already generated. Close and reopen to create another.';
      });

      container.appendChild(titleBar);
      container.appendChild(affixField);
      container.appendChild(varField);
      container.appendChild(errorMsg);
      container.appendChild(generateBtn);
      container.appendChild(resultArea);

      this.open(container);
      setTimeout(() => affixInput.focus(), 50);
    }
  }

  VR.ModalUI = ModalUI;
  VR.ValidationModal = ValidationModal;
  VR.DynamicValueModal = DynamicValueModal;
})();
