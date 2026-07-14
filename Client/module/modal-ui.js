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
      input.addEventListener('blur', () => { input.style.borderColor = '#253545'; });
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
      textarea.addEventListener('blur', () => { textarea.style.borderColor = '#253545'; });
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
   * Modal dialog for "Generate Random String" and "Generate Random Number"
   * context menu actions.
   *
   * - 'string' mode: shows a type selector (alphanumeric / alphabetic / numeric)
   * - 'number' mode: type is locked to 'numeric', selector is hidden
   *
   * Ordering guarantee: the clipboard is populated ONLY after state.addStep()
   * resolves, so the memory_store step is always recorded before any
   * subsequent paste/enter step.
   */
  class RandomGeneratorModal extends ModalUI {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      super();
      this.state = state;
      this.toast = toast;
    }

    /**
     * Opens the random value generation dialog.
     * @param {'string'|'number'} mode - Determines which string types are available.
     */
    show(mode) {
      const isNumberMode = mode === 'number';
      const title = isNumberMode ? 'Generate Random Number' : 'Generate Random String';
      const iconColor = isNumberMode ? '#f59e0b' : '#6366f1';

      const container = document.createElement('div');
      container.style.cssText = 'display:flex;flex-direction:column;gap:14px;';

      // ── Title bar ───────────────────────────────────────────────────────
      const titleBar = document.createElement('div');
      titleBar.style.cssText = [
        'font-size:14px;font-weight:700;color:#e2e8f0;',
        'border-bottom:1px solid #1e2d3e;padding-bottom:10px;',
        'display:flex;align-items:center;gap:8px;',
      ].join('');
      titleBar.innerHTML =
        `<span style="color:${iconColor};font-size:16px;">⊕</span> ${title}`;

      // ── Length input ─────────────────────────────────────────────────────
      const lengthField = this._makeInputField('Length (1 – 50000)', 'e.g. 8');
      const lengthInput = lengthField.querySelector('input');
      lengthInput.type = 'number';
      lengthInput.min = '1';
      lengthInput.max = '50000';
      lengthInput.value = isNumberMode ? '8' : '12';

      // ── String type selector (hidden in number mode) ─────────────────────
      let typeSelect = null;
      let typeWrapper = null;
      if (!isNumberMode) {
        typeWrapper = document.createElement('div');
        typeWrapper.style.cssText = 'display:flex;flex-direction:column;gap:5px;';

        const typeLbl = document.createElement('label');
        typeLbl.textContent = 'String Type';
        typeLbl.style.cssText =
          'font-size:11px;color:#6b8094;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;';

        typeSelect = document.createElement('select');
        typeSelect.style.cssText = [
          'background:#111e2e;border:1px solid #253545;color:#e2e8f0;',
          'padding:8px 10px;border-radius:6px;font-size:12px;outline:none;',
          'transition:border-color 0.15s;cursor:pointer;',
        ].join('');
        [
          ['alphanumeric', 'Alphanumeric (A–Z, a–z, 0–9)'],
          ['alphabetic', 'Alphabetic (A–Z, a–z)'],
          ['numeric', 'Numeric (0–9)'],
        ].forEach(([val, text]) => {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = text;
          typeSelect.appendChild(opt);
        });
        typeSelect.addEventListener('focus', () => { typeSelect.style.borderColor = '#0ea5e9'; });
        typeSelect.addEventListener('blur', () => { typeSelect.style.borderColor = '#253545'; });
        ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) =>
          typeSelect.addEventListener(evt, (e) => e.stopPropagation())
        );

        typeWrapper.appendChild(typeLbl);
        typeWrapper.appendChild(typeSelect);
      }

      // ── Affix mode selector ──────────────────────────────────────────────
      const affixModeWrapper = document.createElement('div');
      affixModeWrapper.style.cssText = 'display:flex;flex-direction:column;gap:5px;';

      const affixModeLbl = document.createElement('label');
      affixModeLbl.textContent = 'Affix (optional)';
      affixModeLbl.style.cssText =
        'font-size:11px;color:#6b8094;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;';

      const affixModeSelect = document.createElement('select');
      affixModeSelect.style.cssText = typeSelect
        ? typeSelect.style.cssText
        : [
          'background:#111e2e;border:1px solid #253545;color:#e2e8f0;',
          'padding:8px 10px;border-radius:6px;font-size:12px;outline:none;',
          'transition:border-color 0.15s;cursor:pointer;',
        ].join('');
      [
        ['none', 'None'],
        ['prefix', 'Prefix'],
        ['suffix', 'Suffix'],
      ].forEach(([val, text]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = text;
        affixModeSelect.appendChild(opt);
      });
      affixModeSelect.addEventListener('focus', () => { affixModeSelect.style.borderColor = '#0ea5e9'; });
      affixModeSelect.addEventListener('blur', () => { affixModeSelect.style.borderColor = '#253545'; });
      ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) =>
        affixModeSelect.addEventListener(evt, (e) => e.stopPropagation())
      );
      affixModeWrapper.appendChild(affixModeLbl);
      affixModeWrapper.appendChild(affixModeSelect);

      // ── Affix value field (shown only when prefix/suffix is selected) ────
      const affixField = this._makeInputField('Affix Value', 'e.g. QA_ or _test');
      const affixInput = affixField.querySelector('input');
      affixField.style.display = 'none';

      affixModeSelect.addEventListener('change', () => {
        affixField.style.display = affixModeSelect.value === 'none' ? 'none' : '';
        if (affixModeSelect.value !== 'none') affixInput.focus();
      });

      // ── Variable name input ──────────────────────────────────────────────
      const varField = this._makeInputField('Variable Name (key to store under)', 'e.g. randomUser');
      const varInput = varField.querySelector('input');

      // ── Inline error ─────────────────────────────────────────────────────
      const errorMsg = document.createElement('div');
      errorMsg.style.cssText = 'font-size:11px;color:#ef4444;display:none;min-height:16px;';

      // ── Generate button ───────────────────────────────────────────────────
      const generateBtn = this._makeButton('⚡ Generate', '#0ea5e9', '#0284c7', '#fff');

      // ── Result area ───────────────────────────────────────────────────────
      const resultArea = document.createElement('div');
      resultArea.style.cssText = [
        'display:none;background:#111e2e;border:1px solid #1e2d3e;',
        'border-radius:7px;padding:12px;flex-direction:column;gap:8px;',
      ].join('');

      const resultCaption = document.createElement('div');
      resultCaption.style.cssText =
        'font-size:10px;color:#6b8094;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;';
      resultCaption.textContent = 'Generated Value';

      const resultValue = document.createElement('div');
      resultValue.style.cssText =
        'font-size:13px;font-weight:700;color:#22d3ee;word-break:break-all;letter-spacing:0.02em;max-height:80px;overflow:auto;';

      const copyBtn = this._makeButton('⊙ Copy to Clipboard', '#253545', '#1e2d3e');
      copyBtn.style.cssText += 'align-self:flex-start;font-size:11px;padding:6px 12px;opacity:0.4;pointer-events:none;';

      const varHint = document.createElement('div');
      varHint.style.cssText =
        'font-size:10px;color:#6b8094;border-top:1px solid #1a2535;padding-top:8px;';

      resultArea.appendChild(resultCaption);
      resultArea.appendChild(resultValue);
      resultArea.appendChild(copyBtn);
      resultArea.appendChild(varHint);

      // ── Generate handler ──────────────────────────────────────────────────
      generateBtn.addEventListener('mousedown', (e) => e.preventDefault());
      generateBtn.addEventListener('click', async () => {
        const lengthVal = parseInt(lengthInput.value, 10);
        const varName = varInput.value.trim();
        const affixMode = affixModeSelect.value;
        const affixValue = affixMode !== 'none' ? affixInput.value.trim() : '';
        const stringType = isNumberMode ? 'numeric' : (typeSelect?.value || 'alphanumeric');

        errorMsg.style.display = 'none';
        errorMsg.textContent = '';

        // ── Validation ──────────────────────────────────────────────────────
        if (!lengthVal || lengthVal < 1 || lengthVal > 50000) {
          errorMsg.textContent = 'Length must be between 1 and 50,000.';
          errorMsg.style.display = 'block';
          lengthInput.focus();
          return;
        }
        if (affixMode !== 'none' && !affixValue) {
          errorMsg.textContent = `${affixMode === 'prefix' ? 'Prefix' : 'Suffix'} value is required when affix mode is selected.`;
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

        // ── Disable button immediately to prevent double-generate ──────────
        generateBtn.disabled = true;
        generateBtn.style.opacity = '0.5';
        generateBtn.textContent = '⏳ Generating…';

        // ── Generate value ─────────────────────────────────────────────────
        const { finalValue } = VR.DynamicValueGenerator.generate(
          affixMode, affixValue, lengthVal, stringType
        );

        // ── Register in session memory ────────────────────────────────────
        try {
          await VR.VariableService.register(varName, finalValue);
        } catch (err) {
          errorMsg.textContent = err.message;
          errorMsg.style.display = 'block';
          generateBtn.disabled = false;
          generateBtn.style.opacity = '1';
          generateBtn.textContent = '⚡ Generate';
          return;
        }

        // ── Record step FIRST — clipboard is written only after this resolves
        //    so the memory_store step is always committed before the user can
        //    paste, preventing out-of-order step recording. ─────────────────
        const step = StepFactory.buildDynamicValueStep(
          varName, affixMode, affixValue, finalValue, lengthVal, stringType
        );
        const added = await this.state.addStep(step);
        if (added) this.toast.show(added);

        // ── Now safe to expose the value and enable Copy ───────────────────
        const displayValue = finalValue.length > 120
          ? finalValue.substring(0, 120) + `… (${finalValue.length} chars total)`
          : finalValue;
        resultValue.textContent = displayValue;
        varHint.textContent =
          `Typing "${finalValue.length > 30 ? finalValue.substring(0, 30) + '…' : finalValue}" in any field will be stored as \${${varName}}`;
        resultArea.style.display = 'flex';

        // Enable Copy button (step is already recorded)
        copyBtn.style.opacity = '1';
        copyBtn.style.pointerEvents = 'auto';
        copyBtn.onclick = () => {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(finalValue).then(() => {
              copyBtn.innerHTML = '✓ Copied!';
              setTimeout(() => { copyBtn.innerHTML = '⊙ Copy to Clipboard'; }, 2000);
            });
          }
        };

        generateBtn.textContent = '✓ Generated';
        generateBtn.title = 'Value already generated. Close and reopen to create another.';
      });

      // ── Assemble ──────────────────────────────────────────────────────────
      container.appendChild(titleBar);
      container.appendChild(lengthField);
      if (typeWrapper) container.appendChild(typeWrapper);
      container.appendChild(affixModeWrapper);
      container.appendChild(affixField);
      container.appendChild(varField);
      container.appendChild(errorMsg);
      container.appendChild(generateBtn);
      container.appendChild(resultArea);

      this.open(container);
      setTimeout(() => lengthInput.focus(), 50);
    }
  }

  /**
   * Modal dialog for "Store Value from UI" context menu action.
   *
   * Captures the current visible text/value of the right-clicked element,
   * prompts for a variable name, then records the step:
   *   `Fetch the <<sourceDescription>> value from the page by storing it with the key '<<varName>>'`
   *
   * The "use" step follows naturally: the user fetches the stored variable
   * later using the Memory Fetch flow.
   */
  class StoreFromUIModal extends ModalUI {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      super();
      this.state = state;
      this.toast = toast;
    }

    /**
     * Opens the Store-from-UI dialog for the given right-clicked element.
     * @param {Element} el - The right-clicked target element.
     */
    show(el) {
      // ── Resolve element value and source description ──────────────────────
      const tag = (el.tagName || '').toLowerCase();
      const isFormField = ['input', 'textarea', 'select'].includes(tag);

      // Issue 6: prefer the user's current text selection (if any) over the
      // full element innerText — avoids capturing whole section content when
      // the user right-clicks on a specific selected value.
      const selObj = window.getSelection?.();
      const selectedText = (selObj?.toString() || '').trim();

      let capturedValue;
      let sourceEl = el; // element to resolve the field label from

      if (selectedText) {
        // User selected specific text — use only that
        capturedValue = selectedText;
        // Source label should come from the closest labeled ancestor of where
        // the selection lives, not from `el` which may be a large container.
        const anchorNode = selObj.anchorNode;
        const anchorEl = anchorNode?.nodeType === Node.ELEMENT_NODE
          ? anchorNode
          : anchorNode?.parentElement;
        if (anchorEl) sourceEl = anchorEl;
      } else {
        // No selection — fall back to the element's own value/text
        capturedValue = isFormField
          ? (el.value || el.innerText || el.textContent || '').trim()
          : (el.innerText || el.textContent || '').trim().substring(0, 500);
      }

      // Source description: the field/label name from the resolved element,
      // NOT the captured value itself.
      let sourceDescription =
        ElementInspector.resolveLabel(sourceEl) ||
        sourceEl.getAttribute?.('aria-label') ||
        sourceEl.getAttribute?.('title') ||
        ElementInspector.findNearbyLabel(sourceEl) ||
        sourceEl.getAttribute?.('placeholder') ||
        (isFormField ? 'Field' : 'Element');

      if (sourceDescription === capturedValue || sourceDescription === (el.innerText || el.textContent || '').trim().substring(0, 60)) {
         sourceDescription = ElementInspector.findNearbyLabel(sourceEl) || 'label';
      }

      const container = document.createElement('div');
      container.style.cssText = 'display:flex;flex-direction:column;gap:14px;';

      // ── Title bar ─────────────────────────────────────────────────────────
      const titleBar = document.createElement('div');
      titleBar.style.cssText = [
        'font-size:14px;font-weight:700;color:#e2e8f0;',
        'border-bottom:1px solid #1e2d3e;padding-bottom:10px;',
        'display:flex;align-items:center;gap:8px;',
      ].join('');
      titleBar.innerHTML = '<span style="color:#a78bfa;font-size:16px;">📥</span> Store Value from UI';

      // ── Detected source and value hint ────────────────────────────────────
      const sourceHint = document.createElement('div');
      sourceHint.style.cssText = [
        'font-size:11px;color:#6b8094;background:#111e2e;',
        'border-radius:5px;padding:8px 10px;border-left:2px solid #a78bfa;',
        'display:flex;flex-direction:column;gap:4px;',
      ].join('');
      const displayVal = capturedValue.length > 80
        ? capturedValue.substring(0, 80) + '…'
        : (capturedValue || '(empty)');
      sourceHint.innerHTML =
        `<span><strong style="color:#c4b5fd;">Source:</strong> ${TextUtils.clean(sourceDescription)}</span>` +
        `<span><strong style="color:#c4b5fd;">Value captured:</strong> "${TextUtils.clean(displayVal)}"</span>`;

      // ── Variable name input ───────────────────────────────────────────────
      const varField = this._makeInputField('Variable Name (key to store under)', 'e.g. studyNumber');
      const varInput = varField.querySelector('input');

      // ── Inline error ──────────────────────────────────────────────────────
      const errorMsg = document.createElement('div');
      errorMsg.style.cssText = 'font-size:11px;color:#ef4444;display:none;min-height:16px;';

      // ── Buttons ───────────────────────────────────────────────────────────
      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

      const cancelBtn = this._makeButton('Cancel', '#253545', '#1e2d3e');
      cancelBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      });

      const saveBtn = this._makeButton('Store', '#a78bfa', '#9061f9', '#fff');
      saveBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      saveBtn.addEventListener('click', async () => {
        const varName = varInput.value.trim();
        errorMsg.style.display = 'none';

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
        if (!capturedValue) {
          errorMsg.textContent = 'No value could be captured from the selected element.';
          errorMsg.style.display = 'block';
          return;
        }

        saveBtn.disabled = true;
        saveBtn.style.opacity = '0.5';

        try {
          await VR.VariableService.register(varName, capturedValue);
        } catch (err) {
          errorMsg.textContent = err.message;
          errorMsg.style.display = 'block';
          saveBtn.disabled = false;
          saveBtn.style.opacity = '1';
          return;
        }

        this.close();

        // Record the step — ordering is guaranteed because we close the modal
        // and nothing else can paste/type until the user manually interacts.
        const step = StepFactory.buildStoreFromUIStep(varName, capturedValue, sourceDescription);
        const added = await this.state.addStep(step);
        if (added) this.toast.show(added);
      });

      btnRow.appendChild(cancelBtn);
      btnRow.appendChild(saveBtn);

      container.appendChild(titleBar);
      container.appendChild(sourceHint);
      container.appendChild(varField);
      container.appendChild(errorMsg);
      container.appendChild(btnRow);

      this.open(container);
      setTimeout(() => varInput.focus(), 50);
    }
  }

  /**
   * Modal dialog for the "Verify" context menu action (fully manual).
   *
   * Prompts the user to type a complete verification statement.
   * No DOM element is targeted, no selector is captured.
   * The entered text is stored verbatim as a `validation` step.
   */
  class ManualVerifyModal extends ModalUI {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      super();
      this.state = state;
      this.toast = toast;
    }

    /** Opens the manual verification dialog — no element context required. */
    show() {
      const container = document.createElement('div');
      container.style.cssText = 'display:flex;flex-direction:column;gap:14px;';

      // Title bar
      const titleBar = document.createElement('div');
      titleBar.style.cssText = [
        'font-size:14px;font-weight:700;color:#e2e8f0;',
        'border-bottom:1px solid #1e2d3e;padding-bottom:10px;',
        'display:flex;align-items:center;gap:8px;',
      ].join('');
      titleBar.innerHTML = '<span style="color:#34d399;font-size:16px;">\u2726</span> Verify Step';

      // Instruction hint
      const hint = document.createElement('div');
      hint.style.cssText = [
        'font-size:11px;color:#6b8094;background:#111e2e;',
        'border-radius:5px;padding:6px 10px;border-left:2px solid #34d399;',
      ].join('');
      hint.textContent = 'Type the full verification statement according to the below template.';

      // Textarea for the verification statement
      const textarea = document.createElement('textarea');
      textarea.placeholder = 'e.g. Verify that the <<appropriate source (UI field, page header, etc.)>> is displayed.';
      textarea.style.cssText = [
        'background:#111e2e;border:1px solid #253545;color:#e2e8f0;',
        'padding:8px 10px;border-radius:6px;font-size:12px;outline:none;',
        "resize:vertical;min-height:80px;font-family:'Outfit',sans-serif;line-height:1.5;",
        'transition:border-color 0.15s;',
      ].join('');
      textarea.addEventListener('focus', () => { textarea.style.borderColor = '#0ea5e9'; });
      textarea.addEventListener('blur', () => { textarea.style.borderColor = '#253545'; });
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
        const text = textarea.value.trim();
        if (!text) {
          textarea.style.borderColor = '#ef4444';
          setTimeout(() => { textarea.style.borderColor = '#253545'; }, 1500);
          return;
        }
        this.close();
        this._record(text);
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

    async _record(text) {
      const step = StepFactory.buildManualVerifyStep(text);
      const added = await this.state.addStep(step);
      if (added) this.toast.show(added);
    }
  }

  VR.ModalUI = ModalUI;
  VR.ValidationModal = ValidationModal;
  VR.ManualVerifyModal = ManualVerifyModal;
  VR.RandomGeneratorModal = RandomGeneratorModal;
  VR.StoreFromUIModal = StoreFromUIModal;
})();
