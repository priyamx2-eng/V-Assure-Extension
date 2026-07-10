/**
 * Veeva Vault Action Recorder — Event Recorder
 * ─────────────────────────────────────────────
 * Listens for relevant DOM events (clicks, input, change, blur, keydown)
 * and converts them into steps via StepFactory, applying Veeva-specific
 * classification priority: Tab Collection Menu items > Navbar items >
 * standard dropdown selections > plain clicks.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const ElementInspector = VR.ElementInspector;
  const StepFactory = VR.StepFactory;
  const VariableService = VR.VariableService;
  const { SKIP_TAGS, OWN_UI_IDS } = VR.Constants;

  class EventRecorder {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     * @param {import('./context-menu.js').ContextMenuUI} contextMenuUI
     */
    constructor(state, toast, contextMenuUI) {
      this.state = state;
      this.toast = toast;
      this.contextMenuUI = contextMenuUI;

      /** Tracks live (uncommitted) values for inputs/contenteditables being typed into. */
      this.liveInputValues = new WeakMap();
      /** Marks inputs whose value was already committed via Enter-keydown, so blur doesn't double-record. */
      this.committedInputs = new WeakSet();

      this._bindEvents();
    }

    /** True if `el` belongs to this extension's own UI (and should never be recorded). */
    _isOwnUiElement(el) {
      return (
        !el ||
        el.id === OWN_UI_IDS.panel ||
        el.closest(`#${OWN_UI_IDS.panel}`) ||
        el.id === OWN_UI_IDS.toast ||
        el.id === OWN_UI_IDS.stepInput ||
        el.id === OWN_UI_IDS.contextMenu ||
        el.closest(`#${OWN_UI_IDS.contextMenu}`) ||
        el.id === OWN_UI_IDS.modal ||
        el.closest(`#${OWN_UI_IDS.modal}`)
      );
    }

    /** Starts tracking live value changes on an input/contenteditable element. */
    _trackInputValue(el) {
      if (!el || this.liveInputValues.has(el)) return;

      const isContentEditable = !!el.isContentEditable;
      const captureValue = () => {
        try {
          this.liveInputValues.set(el, isContentEditable ? (el.innerText || '') : (el.value || ''));
        } catch {
          // Element may have been detached — safe to ignore.
        }
      };

      captureValue();
      ['input', 'compositionend', 'paste'].forEach((evt) =>
        el.addEventListener(evt, captureValue, { passive: true, capture: true })
      );
    }

    /** Records a step (if successfully built) and shows a toast for it. */
    async _recordStep(step) {
      if (!step) return;
      const added = await this.state.addStep(step);
      if (added) this.toast.show(added);
    }

    /**
     * Main delegated handler for mousedown/click/change/blur. Resolves the
     * effective target (bubbling up to an interactive ancestor for
     * non-form elements), then dispatches to the matching handling branch.
     */
    async _onInteract(e) {
      if (!this.state.isRecording || !e.target || this._isOwnUiElement(e.target)) return;

      let el = e.target;
      const tag = el.tagName.toLowerCase();
      const isFormElement = ['input', 'textarea', 'select'].includes(tag) || el.isContentEditable || el.closest('[contenteditable="true"]');

      if (!isFormElement) {
        const interactiveAncestor = ElementInspector.findInteractiveParent(el);
        if (interactiveAncestor) {
          el = interactiveAncestor;
        } else if (SKIP_TAGS.has(el.tagName.toLowerCase())) {
          return;
        }
      }

      if (e.type === 'blur' && isFormElement) {
        return this._handleBlur(el, e.target);
      }
      if (e.type === 'change' && tag === 'select') {
        return this._recordStep(StepFactory.buildInteractionStep(el, 'change', undefined, e.target));
      }
      // Only process primary (left) button for click/mousedown — ignore right-click and middle-click.
      if (e.type === 'click' || e.type === 'mousedown') {
        if (e.button !== 0) return;
        return this._handleClickLike(e, el, tag, isFormElement);
      }
    }

    /** Handles a blur event on a tracked form element, committing its final value. */
    async _handleBlur(el, originalTarget) {
      if (this.committedInputs.has(el)) {
        this.committedInputs.delete(el);
        this.liveInputValues.delete(el);
        return;
      }

      const rawValue = this.liveInputValues.get(el) ?? (el.isContentEditable ? el.innerText : el.value);
      if (!rawValue) return;

      // If the raw value already IS a variable reference (e.g. pasted "${username}"),
      // keep it verbatim — do not look it up in SessionMemory.
      const VARIABLE_REF_PATTERN = /^\$\{.+\}$/;
      const value = VARIABLE_REF_PATTERN.test(rawValue)
        ? rawValue
        : VariableService.resolveInputValue(rawValue);

      await this._recordStep(StepFactory.buildInteractionStep(el, 'input', value, originalTarget));
      this.liveInputValues.delete(el);
    }

    /**
     * Handles click/mousedown events, applying classification priority:
     * checkbox/radio toggle > Tab Collection Menu item > Navbar item >
     * standard dropdown selection > plain click.
     */
    async _handleClickLike(e, el, tag, isFormElement) {
      if (isFormElement && tag !== 'select') {
        this._trackInputValue(el);
        return;
      }

      if (tag === 'input' && ['checkbox', 'radio'].includes(el.type)) {
        if (e.type === 'mousedown') return; // Only record on the resulting click.
        return this._recordStep(StepFactory.buildInteractionStep(el, 'click', el.checked ? 'checked' : 'unchecked', e.target));
      }

      if (await this._handleTabCollectionMenuClick(e, el)) return;
      if (await this._handleNavbarClick(e, el)) return;
      if (await this._handleDropdownSelectionClick(e, el)) return;

      return this._recordStep(StepFactory.buildInteractionStep(el, 'click', undefined, e.target));
    }

    /**
     * Priority 1: Tab Collection Menu items (`data-corgix-internal="MENU-ITEM"`).
     * Checked first so it takes precedence over navbar/dropdown classification.
     * @returns {Promise<boolean>} true if this event was handled here.
     */
    async _handleTabCollectionMenuClick(e, el) {
      const menuItemEl =
        e.target.closest('[data-corgix-internal="MENU-ITEM"]') ||
        (el.getAttribute?.('data-corgix-internal') === 'MENU-ITEM' ? el : null);
      if (!menuItemEl) return false;

      const rawText = TextUtils.clean(menuItemEl.innerText || menuItemEl.textContent || '');
      const menuLabel = (rawText && !TextUtils.isNoisy(rawText)) ? rawText : ElementInspector.resolveLabel(el);
      if (!menuLabel) return false;

      const step = StepFactory.buildInteractionStep(el, 'click', undefined, e.target);
      if (step) {
        step.element.label = menuLabel;
        step.element.context = 'tab_collection_menu';
        step._kb = StepFactory.generateKnowledgeBaseEntry(step);
        await this._recordStep(step);
      }
      return true;
    }

    /**
     * Priority 2: Navbar links — always a plain navigation click.
     * @returns {Promise<boolean>} true if this event was handled here.
     */
    async _handleNavbarClick(e, el) {
      if (!ElementInspector.isNavbarItem(el)) return false;

      const step = StepFactory.buildInteractionStep(el, 'click', undefined, e.target);
      if (step) {
        step.element.context = 'navbar';
        step._kb = StepFactory.generateKnowledgeBaseEntry(step);
        await this._recordStep(step);
      }
      return true;
    }

    /**
     * Priority 3: Clicking an option inside a standard Veeva dropdown/picklist.
     * @returns {Promise<boolean>} true if this event was handled here.
     */
    async _handleDropdownSelectionClick(e, el) {
      if (!ElementInspector.isInsideVeevaDropdown(el)) return false;

      const text = TextUtils.clean(el.innerText || el.textContent || '');
      if (!text || TextUtils.isNoisy(text)) return false;

      const step = StepFactory.buildInteractionStep(el, 'select-click', undefined, e.target);
      if (!step) return false;

      step.action = 'select';
      step.element.selectedValue = text;
      step.dropdownParent =
        ElementInspector.getDropdownContext(el) || step.dropdownParent || ElementInspector.findNearbyLabel(el) || 'dropdown';
      step._kb = StepFactory.generateKnowledgeBaseEntry(step);
      await this._recordStep(step);
      return true;
    }

    /** Handles Enter-keydown inside text inputs/textareas as an immediate "enter" commit. */
    async _onKeyDown(e) {
      if (!this.state.isRecording || !e.target || this._isOwnUiElement(e.target)) return;

      const el = e.target;
      const tag = el.tagName.toLowerCase();
      if (!(['input', 'textarea'].includes(tag) && e.key === 'Enter')) return;
      if (tag === 'input' && ['checkbox', 'radio'].includes(el.type)) return;

      const rawValue = this.liveInputValues.get(el) ?? el.value;
      if (!rawValue) return;

      // If the raw value already IS a variable reference (e.g. pasted "${username}"),
      // keep it verbatim — do not look it up in SessionMemory.
      const VARIABLE_REF_PATTERN = /^\$\{.+\}$/;
      const value = VARIABLE_REF_PATTERN.test(rawValue)
        ? rawValue
        : VariableService.resolveInputValue(rawValue);

      const step = StepFactory.buildInteractionStep(el, 'input', value, e.target);
      if (!step) return;

      await this._recordStep(step);
      this.committedInputs.add(el);
      this.liveInputValues.delete(el);
    }

    /** True if `target` is a trackable form element (input/textarea/contenteditable), excluding checkbox/radio. */
    _isTrackableFormTarget(target) {
      const tag = (target.tagName || '').toLowerCase();
      const isFormTag = ['input', 'textarea'].includes(tag) || target.isContentEditable;
      return isFormTag && target.type !== 'checkbox' && target.type !== 'radio';
    }

    _bindEvents() {
      const interactHandler = this._onInteract.bind(this);
      ['mousedown', 'click', 'change', 'blur'].forEach((evt) =>
        document.addEventListener(evt, interactHandler, true)
      );
      document.addEventListener('keydown', this._onKeyDown.bind(this), true);

      document.addEventListener('focusin', (e) => {
        if (this.state.isRecording && !this._isOwnUiElement(e.target) && this._isTrackableFormTarget(e.target)) {
          this._trackInputValue(e.target);
        }
      }, true);

      const onGlobalInput = (e) => {
        if (!e.target || this._isOwnUiElement(e.target)) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (!(['input', 'textarea'].includes(tag) || e.target.isContentEditable)) return;

        this._trackInputValue(e.target);
        this.liveInputValues.set(e.target, e.target.isContentEditable ? (e.target.innerText || '') : (e.target.value || ''));
      };
      ['input', 'paste'].forEach((evt) => document.addEventListener(evt, onGlobalInput, true));

      // ── Context menu (right-click) for Validation Step insertion ──
      // Capture the right-clicked element and (if recording) show our
      // custom menu, preventing the native browser context menu.
      document.addEventListener('contextmenu', (e) => {
        if (!this.state.isRecording) return;
        if (this._isOwnUiElement(e.target)) return;

        // Resolve to nearest interactive ancestor (same logic as click handler)
        let el = e.target;
        const isFormElement = ['input', 'textarea', 'select'].includes(
          el.tagName.toLowerCase()
        ) || el.isContentEditable;
        if (!isFormElement) {
          const interactiveAncestor = ElementInspector.findInteractiveParent(el);
          if (interactiveAncestor) el = interactiveAncestor;
        }

        this.contextMenuUI.setLastTarget(el);
        e.preventDefault();
        this.contextMenuUI.show(e.clientX, e.clientY);
      }, true);
    }
  }

  VR.EventRecorder = EventRecorder;
})();
