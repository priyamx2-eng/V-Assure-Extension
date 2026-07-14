/**
 * Veeva Vault Action Recorder — Step Factory
 * ─────────────────────────────────────────────
 * Builds structured "step" records and their corresponding natural-language
 * "KB entries" from raw DOM interactions. Pure with respect to extension
 * state — it only reads the DOM and returns data; callers decide whether
 * to persist the result.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const ElementInspector = VR.ElementInspector;
  const { ELEMENT_TYPE_DISPLAY_NAMES, ELEMENT_TYPE_KB_LABELS, GENERIC_LABEL_BLOCKLIST, ELLIPSIS_ICON_DATA_ATTR } = VR.Constants;

  const StepFactory = {
    /** Builds a `{ url, title }` snapshot of the current page. */
    currentPageInfo() {
      return { url: window.location.href, title: document.title };
    },

    /**
     * Builds a step record for a manual "step marker" entry (text typed
     * into the control panel's "Current Step" field).
     */
    buildStepMarker(label) {
      return {
        timestamp: new Date().toISOString(),
        action: 'step_marker',
        element: { type: 'marker', label },
        page: this.currentPageInfo(),
      };
    },

    /** Builds a step record for a manual screenshot action. */
    buildScreenshotStep() {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'screenshot',
        element: { type: 'screenshot', label: 'Capture Page Screenshot' },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: 'screenshot_veeva',
        input: { action: 'screenshot', label: 'screenshot' },
        output: 'Capture Page Screenshot.',
      };
      return step;
    },

    /** Builds a step + KB entry for storing a value in the agent's memory. */
    buildMemoryStoreStep(varName, value) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'memory_store',
        element: { type: 'memory', label: varName, inputValue: value },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `memory_store_${TextUtils.toSlug(varName, Infinity).replace(/[^a-z0-9]/g, '_')}_veeva`,
        input: { action: 'memory_store', label: varName, value },
        output: `Store the <<${value}>> in the memory with the key <<${varName}>>.`,
      };
      return step;
    },

    /** Builds a step + KB entry for fetching a value from the agent's memory. */
    buildMemoryFetchStep(varName) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'memory_fetch',
        element: { type: 'memory', label: varName },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `memory_fetch_${TextUtils.toSlug(varName, Infinity).replace(/[^a-z0-9]/g, '_')}_veeva`,
        input: { action: 'memory_fetch', label: varName },
        output: `Fetch the '${varName}' value from the memory.`,
      };
      return step;
    },

    /**
     * Builds a step + KB entry for capturing a value directly from a page element
     * and storing it in session memory (right-click → "Store Value from UI").
     *
     * KB output: `Fetch the <<sourceDescription>> value from the page by storing it with the key '<<varName>>'`
     *
     * @param {string} varName           - The variable key to store the value under.
     * @param {string} value             - The captured value from the UI element.
     * @param {string} sourceDescription - Human-readable description of the source element.
     */
    buildStoreFromUIStep(varName, value, sourceDescription) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'memory_store',
        element: { type: 'memory', label: varName, inputValue: value, sourceDescription },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `store_ui_${TextUtils.toSlug(varName, Infinity).replace(/[^a-z0-9]/g, '_')}_veeva`,
        input: { action: 'memory_store', label: varName, value, sourceDescription },
        output: `Fetch the ${sourceDescription} value from the page by storing it with the key '${varName}'`,
      };
      return step;
    },

    /**
     * Builds a step + KB entry for generating a dynamic random value
     * (triggered via the right-click context menu — "Generate Random String"
     * or "Generate Random Number").
     *
     * Output format:
     *   no affix   → "Generate a <<length>> character <<stringType>> by storing it with the key \"<<varName>>\"."
     *   prefix mode → "Generate a <<length>> character <<stringType>> with prefix '<<affixValue>>' by storing it with the key \"<<varName>>\"."
     *   suffix mode → "Generate a <<length>> character <<stringType>> with suffix '<<affixValue>>' by storing it with the key \"<<varName>>\"."
     *
     * @param {string} varName     - Variable name chosen by the user.
     * @param {'prefix'|'suffix'|'none'} mode - Which side the affix is on, or 'none'.
     * @param {string} affixValue  - The prefix or suffix string entered by the user.
     * @param {string} finalValue  - The assembled generated value (stored in memory).
     * @param {number} length      - Character length of the random portion.
     * @param {'alphanumeric'|'numeric'|'alphabetic'} stringType - Character set used.
     */
    buildDynamicValueStep(varName, mode, affixValue, finalValue, length, stringType) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'memory_store',
        element: { type: 'memory', label: varName, inputValue: finalValue },
        page: this.currentPageInfo(),
      };

      // Template 12 (with affix): "Generate a N digit type username with suffix 'X' by storing it with the key \"Y\"."
      // Template 13 (no affix):   "Create a random N characters string by storing it with the key \"Y\"."
      let outputSentence;
      if (affixValue && mode !== 'none') {
        outputSentence =
          `Generate a ${length} digit ${stringType} username with ${mode} '${affixValue}' by storing it with the key "${varName}".`;
      } else {
        outputSentence =
          `Create a random ${length} characters string by storing it with the key "${varName}".`;
      }

      step._kb = {
        name: `dynamic_${mode}_${TextUtils.toSlug(varName, Infinity).replace(/[^a-z0-9]/g, '_')}_veeva`,
        input: { action: 'memory_store', label: varName, value: finalValue, mode, affixValue, length, stringType },
        output: outputSentence,
      };
      return step;
    },

    /**
     * Builds a step + KB entry for marking a selected element as a
     * Validation Step (added via the right-click context menu).
     *
     * The generated KB output uses a consistent "Verify that '...'" phrasing
     * that the server-side fast-path in generator.py recognises and returns
     * directly without LLM processing.
     *
     * @param {string} label - The resolved label of the selected element.
     * @param {Object} identifiers - Stable identifiers (id, ariaLabel, etc.).
     */
    buildValidationStep(label, identifiers) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'validation',
        element: { type: 'validation', label },
        identifiers: identifiers || {},
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `validate_${TextUtils.toSlug(label)}_veeva`,
        input: { action: 'validation', label },
        output: `Verify that the '${label}' is displayed.`,
      };
      return step;
    },

    /**
     * Builds a step for a fully manual verify checkpoint.
     * The user types the complete verification statement; no DOM element
     * is captured, no selector is generated.
     *
     * KB output: exactly the text the user entered (already phrased as a sentence).
     *
     * @param {string} text - The verification statement entered by the user.
     */
    buildManualVerifyStep(text) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'validation',
        element: { type: 'validation', label: text },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `verify_${TextUtils.toSlug(text)}_veeva`,
        input: { action: 'validation', label: text },
        output: text,
      };
      return step;
    },


    /**
     * Builds the first of two date-capture steps:
     * "Generate <<offset>> <<timezone>> date in <<format>> format by storing it with the Key \"<<varName>>\""
     *
     * @param {string} varName   - Variable key to store the generated date under.
     * @param {string} offset    - Day offset string, e.g. "+1", "-1", "0".
     * @param {string} timezone  - Timezone label chosen by the user, e.g. "PST".
     * @param {string} dateFormat - Auto-detected format token, e.g. "DD Mmm YYYY".
     */
    buildDateGenerateStep(varName, offset, timezone, dateFormat) {
      const output = `Generate ${offset} ${timezone} date in ${dateFormat} format by storing it with the Key "${varName}"`;
      const step = {
        timestamp: new Date().toISOString(),
        action: 'date_generate',
        element: { type: 'memory', label: varName, inputValue: dateFormat },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `date_generate_${TextUtils.toSlug(varName, Infinity).replace(/[^a-z0-9]/g, '_')}_veeva`,
        input: { action: 'date_generate', label: varName, offset, timezone, dateFormat },
        output,
      };
      return step;
    },

    /**
     * Builds the second of two date-capture steps:
     * "Enter the generated date in the <<fieldName>> <<fieldType>> Field."
     *
     * @param {string} fieldName - Label of the date input field.
     * @param {string} fieldType - KB type of the field (e.g. "Input").
     */
    buildDateEnterStep(fieldName, fieldType) {
      const output = `Enter the generated date in the ${fieldName} ${fieldType} Field.`;
      const step = {
        timestamp: new Date().toISOString(),
        action: 'enter',
        element: { type: 'input', label: fieldName, inputValue: '<<generated_date>>' },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `date_enter_${TextUtils.toSlug(fieldName, Infinity).replace(/[^a-z0-9]/g, '_')}_veeva`,
        input: { action: 'enter', label: fieldName, value: '<<generated_date>>' },
        output,
      };
      return step;
    },

    /**
     * Builds a step for a completed file upload.
     * KB output: "Upload 'upload-testdata-docs/<<filename>>' to the <<section>> section."
     *
     * @param {string} filename - The uploaded file's name (no path).
     * @param {string} section  - Human-readable label of the upload section.
     */
    buildFileUploadStep(filename, section) {
      const { UPLOAD_BASE_PATH } = VR.Constants;

      // Auto-derive a variable name from the filename stem (no extension, slugified).
      // e.g. "veeva-kb-1783947166937.json" → "veeva_kb_1783947166937"
      const stem = filename.replace(/\.[^.]+$/, '');  // strip extension
      const varName = stem
        .replace(/[^a-zA-Z0-9]+/g, '_')              // non-alphanumeric → underscore
        .replace(/^_+|_+$/g, '')                      // trim leading/trailing underscores
        .substring(0, 40)                             // cap length
        .toLowerCase() || 'uploaded_file';

      const output = `Upload <<${varName}>> to the ${section} section.`;
      const step = {
        timestamp: new Date().toISOString(),
        action: 'upload',
        element: { type: 'file-upload', label: varName, inputValue: section },
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `upload_${TextUtils.toSlug(filename, Infinity).replace(/[^a-z0-9]/g, '_')}_veeva`,
        input: { action: 'upload', label: varName, filename: `${UPLOAD_BASE_PATH}${filename}`, section },
        output,
      };
      return step;
    },

    /**
     * Builds a step for a custom-text validation checkpoint (Feature 1 — Option 1).
     * The user provides the full validation description; the recorder combines
     * it with the element's own visible text to produce the KB output.
     *
     * KB output: `Verify "<elementText>" <validationText>.`
     *
     * @param {string} label          - Resolved label of the right-clicked element.
     * @param {string} selector       - Best CSS selector for the element.
     * @param {string} elementText    - Visible text / label of the element.
     * @param {string} validationText - User-entered validation description.
     */
    buildCustomValidationStep(label, selector, elementText, validationText) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'customValidation',
        element: { type: 'customValidation', label, elementText, validationText },
        selector,
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `custom_validate_${TextUtils.toSlug(elementText || label)}_veeva`,
        input: { action: 'customValidation', label, elementText, validationText },
        output: `Verify that "${elementText}" ${validationText}.`,
      };
      return step;
    },

    /**
     * Builds a step for an automatic element-presence validation checkpoint
     * (Feature 1 — Option 2). No user input required.
     *
     * KB output: `Validate <elementText> <elementKind> is present.`
     *
     * @param {string} label       - Resolved label of the right-clicked element.
     * @param {string} selector    - Best CSS selector for the element.
     * @param {string} elementText - Visible text of the element.
     * @param {string} elementKind - Human-readable element kind (e.g. "button").
     */
    buildElementPresenceStep(label, selector, elementText, elementKind) {
      const step = {
        timestamp: new Date().toISOString(),
        action: 'elementPresence',
        element: { type: 'elementPresence', label, elementText, elementKind },
        selector,
        page: this.currentPageInfo(),
      };
      step._kb = {
        name: `validate_presence_${TextUtils.toSlug(elementText || label)}_veeva`,
        input: { action: 'elementPresence', label, elementText, elementKind },
        output: `Verify that the ${elementText} ${elementKind} is displayed.`,
      };
      return step;
    },

    /**
     * Builds a step record for a DOM interaction (click / typed input /
     * select change), or `null` if the element/value doesn't resolve to
     * anything worth recording (unclassifiable element, decorative icon,
     * or a noisy/generic label such as a session-timeout banner).
     *
     * @param {Element} el - The (possibly bubbled-up) interactive element.
     * @param {'input'|'change'|'click'|'select-click'} eventType
     * @param {string|undefined} typedValue - Typed/checked value, if any.
     * @param {Element} originalTarget - The raw event target before bubbling.
     *   Reserved for callers/future label-resolution heuristics; not currently
     *   read here. (The original implementation computed an "is this an
     *   SVG/icon" check from it, but that check was unreachable dead code —
     *   the unconditional `if (!type) return null` immediately below already
     *   covered every case it handled, so it was removed during refactoring.)
     */
    buildInteractionStep(el, eventType, typedValue, originalTarget) { // eslint-disable-line no-unused-vars
      const type = ElementInspector.classify(el);
      if (!type) {
        return null; // Includes decorative icon/SVG clicks — never classify, never record.
      }

      const identifiers = ElementInspector.getIdentifiers(el);
      const label = this._resolveBestLabel(el, identifiers);
      if (!label) return null;

      const tag = el.tagName.toLowerCase();
      const action = this._resolveAction(el, tag, eventType, typedValue);
      const placeholder = el.getAttribute('placeholder') || el.getAttribute('data-placeholder');

      const step = {
        timestamp: new Date().toISOString(),
        action,
        element: this._buildElementPayload({ type, tag, label, placeholder, typedValue, eventType, el }),
        identifiers,
        page: this.currentPageInfo(),
      };

      this._attachDropdownContext(step, el, label, tag);

      step._kb = this.generateKnowledgeBaseEntry(step);
      return step;
    },

    /**
     * Resolves the best available label for an interaction, applying the
     * Tab Collection / User Profile container fallback and rejecting
     * generic/noisy results entirely (returns `null` to drop the step).
     */
    _resolveBestLabel(el, identifiers) {
      const resolvedLabel = ElementInspector.resolveLabel(el);
      const placeholder = el.getAttribute('placeholder') || el.getAttribute('data-placeholder');
      const visibleText = TextUtils.clean((el.value !== undefined ? el.value : (el.innerText || el.textContent)) || '');

      let label = resolvedLabel || placeholder || identifiers.ariaLabel || identifiers.name || identifiers.id
        || ElementInspector.findNearbyLabel(el);
      if (!label && TextUtils.isNoisy(visibleText)) {
        label = identifiers.name || identifiers.id || 'input field';
      }

      const isMeaningful = label && !GENERIC_LABEL_BLOCKLIST.includes(label.toLowerCase().trim());
      if (!isMeaningful) {
        if (el.closest('[class*="tabcollection"]')) {
          label = 'Tab Collections';
        } else if (el.closest('[class*="userprofile"], [class*="user-profile"]')) {
          label = 'User Profile';
        }
      }

      if (!label || GENERIC_LABEL_BLOCKLIST.includes(label.toLowerCase().trim()) || TextUtils.isNoisy(label)) {
        return null;
      }
      return label;
    },

    /** Determines whether this interaction is an 'enter' (typed), 'select', or 'click' action. */
    _resolveAction(el, tag, eventType, typedValue) {
      const isTypedInput =
        eventType === 'input' ||
        (['input', 'textarea'].includes(tag) && typedValue !== undefined) ||
        (el.isContentEditable && typedValue !== undefined);
      if (isTypedInput) return 'enter';

      const isSelectLike = tag === 'select' || eventType === 'change' || eventType === 'select-click';
      if (isSelectLike) return 'select';

      return 'click';
    },

    /** Builds the `element` sub-object for a step, omitting null/empty fields. */
    _buildElementPayload({ type, tag, label, placeholder, typedValue, eventType, el }) {
      const selectedValue = (eventType === 'change' && tag === 'select')
        ? (el.options[el.selectedIndex]?.text || el.value)
        : null;

      return Object.fromEntries(
        Object.entries({
          type,
          tag,
          label,
          placeholder,
          inputValue: typedValue !== undefined ? typedValue : null,
          selectedValue,
        }).filter(([, value]) => value !== null && value !== '')
      );
    },

    /** Attaches `dropdownParent` / `hasInput` metadata to a step when relevant. */
    _attachDropdownContext(step, el, label, tag) {
      const dropdownContext = ElementInspector.getDropdownContext(el);
      if (dropdownContext && dropdownContext !== label) {
        step.dropdownParent = dropdownContext;
        step.element.hasInput = ElementInspector.hasDropdownInput(el);
      } else if (tag === 'select') {
        step.element.hasInput = false;
      }
    },

    /**
     * Generates the natural-language KB entry (`{ name, input, output }`)
     * for a step. Tab Collection Menu and Navbar interactions take a fast
     * deterministic path (skipping any downstream LLM); everything else
     * follows the general click/enter/select phrasing rules.
     */
    generateKnowledgeBaseEntry(step) {
      const el = step.element;

      // Issue 2: use the actual parent dropdown/menu label resolved by the recorder
      // instead of the generic hardcoded suffix.
      if (el.context === 'tab_collection_menu') {
        const parentName = el.menuParent || 'tab collection menu';
        const parentSuffix = parentName === 'tab collection menu'
          ? `from ${parentName}`
          : `from ${parentName}${parentName.toLowerCase().includes('dropdown') ? '' : ' dropdown'}`;
        return this._buildFastPathEntry(step, 'tabmenu', 'menu', parentSuffix);
      }
      if (el.context === 'navbar') return this._buildFastPathEntry(step, 'navbar', 'navbar', 'from navbar');

      const label = el.label || el.placeholder || el.type;
      const humanType = ELEMENT_TYPE_DISPLAY_NAMES[el.type] || 'element';
      const action = (step.action === 'click' && step.dropdownParent && el.selectedValue) ? 'select' : step.action;

      const input = this._buildKbInput(step, action, label);
      const output = this._buildKbOutput(step, action, label, humanType, input);
      const name = this._buildKbName(step, action, label, el);

      return { name, input, output };
    },

    /**
     * Builds the deterministic KB entry shared by the Tab Collection Menu
     * and Navbar fast paths — both produce "Click on <label> from <where>."
     */
    _buildFastPathEntry(step, namePrefix, slugFallback, outputSuffix) {
      const el = step.element;
      const label = el.label || el.placeholder || el.type;
      const slug = TextUtils.toSlug(label || slugFallback);

      const input = { action: 'click', label, context: el.context };
      if (step.userStep) input.userStep = step.userStep;
      if (step.identifiers?.id) input.elementId = step.identifiers.id;
      if (step.identifiers?.ariaLabel) input.ariaLabel = step.identifiers.ariaLabel;

      // Template 5: "Click on <label> <where>."
      return {
        name: `${namePrefix}_${slug}_veeva`,
        input,
        output: `Click on ${label} ${outputSuffix}.`,
      };
    },

    /** Builds the `input` object of a non-fast-path KB entry. */
    _buildKbInput(step, action, label) {
      const el = step.element;
      const input = { action, label };
      if (step.userStep) input.userStep = step.userStep;

      if (action === 'enter') {
        input.value = el.inputValue || '<<value>>';
        if (el.placeholder) input.placeholder = el.placeholder;
      }
      if (action === 'select') {
        input.selectedText = el.selectedValue || el.inputValue || '<<value>>';
        // Persist classification metadata for downstream consumers (popup fallback, backend)
        if (step.dropdownKind) input.dropdownKind = step.dropdownKind;
        if (step.dropdownLabel) input.dropdownLabel = step.dropdownLabel;
        else if (step.dropdownParent) input.dropdownLabel = step.dropdownParent;
        if (el.hasInput) input.hasInput = true;
      }
      if (action === 'click' && step.dropdownParent) {
        input.dropdownLabel = step.dropdownParent;
      }
      if (step.identifiers?.id) input.elementId = step.identifiers.id;
      if (step.identifiers?.ariaLabel) input.ariaLabel = step.identifiers.ariaLabel;
      if (step.identifiers?.className && step.identifiers.className.includes('binoculars')) {
        input.macro = true;
      }
      if (step.identifiers?.veevaData?.['data-icon'] === ELLIPSIS_ICON_DATA_ATTR || step.element?.dataIcon === ELLIPSIS_ICON_DATA_ATTR) {
        input.macro = true;
      }

      return input;
    },

    /** Builds the natural-language `output` sentence of a KB entry (may mutate `input.label` for select-from-named-menu cases). */
    _buildKbOutput(step, action, label, humanType, input) {
      const el = step.element;
      // Properly-cased type label for KB templates (e.g. "Button", "Input", "TextArea").
      const kbType = ELEMENT_TYPE_KB_LABELS[el.type] || humanType || 'Element';

      if (action === 'click') {
        // ── Hardcoded icon overrides ─────────────────────────────────────────
        // Binoculars icon → fixed output regardless of label resolution
        if (step.identifiers?.className && step.identifiers.className.includes('binoculars')) {
          return `Click on the Binoculars icon in the 'Choose document type' field.`;
        }
        // Three-dot / ellipsis icon → fixed output
        if (ElementInspector.isEllipsisIcon && (
          (step.identifiers?.veevaData?.['data-icon'] === ELLIPSIS_ICON_DATA_ATTR) ||
          (step.element?.dataIcon === ELLIPSIS_ICON_DATA_ATTR)
        )) {
          return `Click on three dot icon.`;
        }

        // ── Radio button ────────────────────────────────────────────────────
        // Format: "Click on <label> <yes/no> radio button."
        if (el.type === 'radio' || el.radioValue !== undefined) {
          const radioLabel = el.label || 'option';
          const yesNo = el.radioValue === 'yes' ? 'yes' : 'no';
          return `Click on ${radioLabel} ${yesNo} radio button.`;
        }

        // Avoid adding ' Button' to elements that aren't actually buttons or links,
        // especially for long generic items like filenames or version tags.
        let suffix = kbType === 'Element' ? '' : ` ${kbType}`;
        if (kbType === 'Button' && el.tag !== 'button' && el.tag !== 'a') {
          suffix = '';
        }

        // Template 5:
        //   No section context  → "Click Save Button"
        //   With section context → "Click on Save Button under Study Countries Section."
        return step.dropdownParent
          ? `Click on ${label}${suffix} under ${step.dropdownParent} Section.`.replace(" Section Section.", " Section.")
          : `Click ${label}${suffix}`.trim();
      }

      if (action === 'enter') {
        // Template 4: "Enter '<value>' in the <field_name> <field_type> field."
        const fieldKbType = el.tag === 'textarea' ? 'textarea' : 'Input';
        let value = el.inputValue || '<<value>>';

        // Strip ${} for the output sentence so it says 'Document' instead of '${Document}'
        const varMatch = value.match(/^\$\{([^}]+)\}$/);
        if (varMatch) {
          value = varMatch[1];
        }

        const fieldLabel = el.label || el.placeholder || 'input';
        return `Enter '${value}' in the ${fieldLabel} ${fieldKbType} field.`;
      }

      if (action === 'select') {
        const selectedValue = el.selectedValue || el.inputValue || 'value';
        const kind = step.dropdownKind;

        // ── Types 1-4: named dropdowns (navbar, vault, tabcollection, userprofile) ──
        if (kind === 'vault') {
          return `Select '${selectedValue}' from select a vault dropdown`;
        }
        if (kind === 'tabcollection') {
          return `Select '${selectedValue}' from Tab Collection Dropdown`;
        }
        if (kind === 'userprofile') {
          return `Select '${selectedValue}' from User Profile Dropdown`;
        }
        if (kind === 'navbar_link') {
          return `Select '${selectedValue}' from navbar dropdown`;
        }
        if (kind === 'navbar') {
          const dropdownName = step.dropdownLabel || step.dropdownParent || el.label || 'dropdown';
          input.label = dropdownName;
          return `Select '${selectedValue}' from the '${dropdownName}' dropdown`;
        }

        // ── Type 5: generic listbox under a field ─────────────────────────────────
        // Template: Select '<value>' from the <field_name> Dropdown field.
        if (kind === 'listbox') {
          const fieldLabel = step.dropdownLabel || step.dropdownParent || el.label || 'field';
          input.label = fieldLabel;
          return `Select '${selectedValue}' from the ${fieldLabel} Dropdown field.`;
        }

        // ── Type 6: input/textarea-linked selection ───────────────────────────────
        // Template: Select '<value>' from the <field_name> field
        if (kind === 'input-linked') {
          const fieldLabel = step.dropdownLabel || step.dropdownParent || el.label || 'field';
          input.label = fieldLabel;
          return `Select '${selectedValue}' from the ${fieldLabel} field`;
        }

        // ── Legacy fallback (Template 9 standard fallback) ────────────────
        // Template 9: "Select '<value>' from the <field_name> Dropdown field."
        const parentContext = step.dropdownParent || el.label || 'dropdown';
        if (parentContext === 'Tab Collections' || parentContext === 'User Profile') {
          input.label = parentContext;
        }
        if (el.hasInput) {
          return `Enter '${selectedValue}' and select '${selectedValue}' from the ${parentContext} Dropdown field.`;
        }
        return `Select '${selectedValue}' from the ${parentContext} Dropdown field.`;
      }

      return '';
    },

    /** Builds the KB entry's unique `name` slug. */
    _buildKbName(step, action, label, el) {
      const finalLabel = (action === 'select' && step.dropdownParent) ? step.dropdownParent : label;
      let slug = TextUtils.toSlug(finalLabel || el.type || 'element');

      if (slug === 'tab_collections') slug = 'tab_collection';
      if (slug === 'user_profiles') slug = 'user_profile';

      if (action === 'select') {
        const selectedValue = el.selectedValue || el.inputValue;
        if (selectedValue) {
          slug = `select_${TextUtils.toSlug(selectedValue, 30)}_${slug}`;
        }
      }

      return `${slug}_veeva`;
    },
  };

  VR.StepFactory = StepFactory;
})();
