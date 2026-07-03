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
  const { ELEMENT_TYPE_DISPLAY_NAMES, GENERIC_LABEL_BLOCKLIST } = VR.Constants;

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
      return {
        timestamp: new Date().toISOString(),
        action: 'screenshot',
        element: { type: 'screenshot', label: 'Take screenshot of the page' },
        page: this.currentPageInfo(),
      };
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
        output: `Fetch the <<${varName}>> value from the memory.`,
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
        output: `Verify that the '${label}' element is visible and correct.`,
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
        output: `Verify "${elementText}" ${validationText}.`,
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
        output: `Validate ${elementText} ${elementKind} is present.`,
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

      if (el.context === 'tab_collection_menu') return this._buildFastPathEntry(step, 'tabmenu', 'menu', 'from tab collection menu');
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
        if (step.dropdownParent) input.dropdownLabel = step.dropdownParent;
        if (el.hasInput) input.hasInput = true;
      }
      if (action === 'click' && step.dropdownParent) {
        input.dropdownLabel = step.dropdownParent;
      }
      if (step.identifiers?.id) input.elementId = step.identifiers.id;
      if (step.identifiers?.ariaLabel) input.ariaLabel = step.identifiers.ariaLabel;

      return input;
    },

    /** Builds the natural-language `output` sentence of a KB entry (may mutate `input.label` for select-from-named-menu cases). */
    _buildKbOutput(step, action, label, humanType, input) {
      const el = step.element;

      if (action === 'click') {
        return step.dropdownParent
          ? `Click the ${label} button in ${step.dropdownParent}.`
          : `Click the ${label} ${humanType}.`;
      }

      if (action === 'enter') {
        return `Enter <<${el.inputValue || 'value'}>> in the ${el.label || el.placeholder || 'input'} input field.`;
      }

      if (action === 'select') {
        const selectedValue = el.selectedValue || el.inputValue || 'value';
        const parentContext = step.dropdownParent || el.label || 'dropdown';

        if (parentContext === 'Tab Collections' || parentContext === 'User Profile') {
          input.label = parentContext;
          return `Select ${selectedValue} from ${parentContext}.`;
        }
        if (el.hasInput) {
          return `Enter ${selectedValue} and select ${selectedValue} from '${parentContext}' dropdown.`;
        }
        return `Select ${selectedValue} from '${parentContext}' dropdown.`;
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
