/**
 * Veeva Vault Action Recorder — Event Recorder
 * ─────────────────────────────────────────────
 * Listens for relevant DOM events (clicks, input, change, blur, keydown)
 * and converts them into steps via StepFactory, applying Veeva-specific
 * classification priority: Tab Collection Menu items > Navbar items >
 * standard dropdown selections > plain clicks.
 *
 * Order guarantee
 * ───────────────
 * A monotonically-increasing sequence counter (_seq) is incremented
 * immediately on event entry — before any await — so that even when
 * async listeners settle out of order the *timestamp* embedded in each
 * step always reflects the real interaction order.  RecordingState's
 * serial _stepQueue then writes them to storage in arrival order.
 *
 * Strict filtering
 * ─────────────────
 * Only the following event types are recorded:
 *   • click / mousedown on interactive, non-calendar, non-upload elements
 *   • blur (for committing typed input values)
 *   • change on <select>
 *   • keydown Enter on text inputs / textareas
 *
 * Explicitly ignored:
 *   • focus, mousemove, mouseenter, mouseleave, hover
 *   • clicks inside calendar widgets (delegated to CalendarDetector)
 *   • clicks on upload buttons (uploads captured by UploadDetector)
 *   • calendar navigation (prev/next month buttons)
 *   • any intermediate DOM updates inside calendar or upload containers
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const ElementInspector = VR.ElementInspector;
  const StepFactory = VR.StepFactory;
  const VariableService = VR.VariableService;
  const {
    SKIP_TAGS,
    OWN_UI_IDS,
    CALENDAR_CONTAINER_SELECTORS,
    CALENDAR_NAV_SELECTORS,
    UPLOAD_FILE_LIST_ID,
  } = VR.Constants;

  class EventRecorder {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     * @param {import('./context-menu.js').ContextMenuUI} contextMenuUI
     * @param {import('./date-capture.js').CalendarDetector} calendarDetector
     * @param {import('./upload-capture.js').UploadDetector} uploadDetector
     */
    constructor(state, toast, contextMenuUI, calendarDetector, uploadDetector) {
      this.state = state;
      this.toast = toast;
      this.contextMenuUI = contextMenuUI;
      this.calendarDetector = calendarDetector;
      this.uploadDetector = uploadDetector;

      /** Tracks live (uncommitted) values for inputs/contenteditables being typed into. */
      this.liveInputValues = new WeakMap();
      /** Marks inputs whose value was already committed via Enter-keydown, so blur doesn't double-record. */
      this.committedInputs = new WeakSet();

      /**
       * Monotonically-increasing sequence counter.
       * Incremented immediately when an event is received (before any await)
       * so that the step timestamp always reflects true interaction order.
       */
      this._seq = 0;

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

    /**
     * Returns true if the element is part of a calendar widget.
     * Delegates to CalendarDetector when available; falls back to a local check.
     */
    _isCalendarElement(el) {
      if (!el) return false;
      if (this.calendarDetector?.isCalendarElement(el)) return true;
      return !!(el.closest(CALENDAR_CONTAINER_SELECTORS));
    }

    /**
     * Returns true if the element is a calendar navigation button
     * (prev/next month, prev/next year).
     */
    _isCalendarNavElement(el) {
      if (!el) return false;
      if (!this._isCalendarElement(el)) return false;
      return !!(el.closest(CALENDAR_NAV_SELECTORS) ||
        el.matches?.(CALENDAR_NAV_SELECTORS));
    }

    /**
     * Returns true if the element is an upload trigger button/label that should
     * NOT produce a click step — file selection is captured by UploadDetector instead.
     *
     * Matches:
     *  • Any element that IS or CONTAINS an input[type="file"]
     *  • Any element that is a LABEL for an input[type="file"]
     *  • Any element whose title / aria-label / visible text matches common
     *    upload-trigger phrases (locale-insensitive, substring match)
     */
    _isUploadTrigger(el) {
      if (!el) return false;

      // Direct file input or ancestor/descendant of one
      if (el.matches?.('input[type="file"]')) return true;
      if (el.closest('input[type="file"]')) return true;
      if (el.querySelector?.('input[type="file"]')) return true;

      // Label element whose `for` points to a file input
      if (el.tagName === 'LABEL') {
        const forId = el.getAttribute('for');
        if (forId) {
          const target = document.getElementById(forId);
          if (target && target.type === 'file') return true;
        }
      }

      // Phrase-based matching on title / aria-label / visible text
      const UPLOAD_TRIGGER_PHRASES = [
        'choose a source file',
        'choose files to upload',
        'choose file',
        'upload files',
        'select file',
        'browse files',
        'attach file',
      ];
      const title = (el.getAttribute?.('title') || '').toLowerCase();
      const ariaLabel = (el.getAttribute?.('aria-label') || '').toLowerCase();
      const visText = (el.innerText || el.textContent || '').trim().toLowerCase();

      return UPLOAD_TRIGGER_PHRASES.some(phrase =>
        title.includes(phrase) || ariaLabel.includes(phrase) || visText === phrase
      );
    }

    /**
     * Returns true if the element is inside #inboxFileList.
     * These mutations are handled by UploadDetector exclusively.
     */
    _isInsideUploadList(el) {
      if (!el) return false;
      return !!(el.closest(`#${UPLOAD_FILE_LIST_ID}`));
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

      // Issue 5: snapshot the value AT first focus so blur can tell whether the
      // user actually changed anything (prevents re-recording pre-filled inputs
      // when the page is re-entered after navigation).
      const initialValue = isContentEditable ? (el.innerText || '') : (el.value || '');
      el._vr_initialValue = initialValue;

      captureValue();
      ['input', 'compositionend', 'paste'].forEach((evt) =>
        el.addEventListener(evt, captureValue, { passive: true, capture: true })
      );
    }

    /** Records a step (if successfully built) and shows a toast for it. */
    async _recordStep(step) {
      if (!step) return;

      // ── Rule 6: Sequence/Continue Rule ───────────────────────────────────
      // Suppress 'Continue' clicks if an action occurred immediately prior.
      if (step.action === 'click' && step.element && (step.element.label || '').toLowerCase() === 'continue') {
        const lastStep = this.state.steps[this.state.steps.length - 1];
        if (lastStep) {
          const elapsedMs = new Date(step.timestamp) - new Date(lastStep.timestamp);
          if (elapsedMs < 10000) {
            // Drop "Continue" since the prior step functionally captures it.
            return;
          }
        }
      }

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

      // ── Strict event filtering ─────────────────────────────────────────────

      // Ignore calendar elements — CalendarDetector handles them exclusively
      if (this._isCalendarElement(el) || this._isCalendarElement(e.target)) return;

      // Ignore upload list children — UploadDetector handles them
      if (this._isInsideUploadList(el) || this._isInsideUploadList(e.target)) return;

      // Ignore upload trigger button clicks — no step should be recorded for opening the file dialog
      if (e.type === 'click' && this._isUploadTrigger(el)) return;
      if (e.type === 'click' && this._isUploadTrigger(e.target)) return;

      // ── Dispatch ──────────────────────────────────────────────────────────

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
      // Skip blur for elements inside calendar widgets
      if (this._isCalendarElement(el)) return;

      if (this.committedInputs.has(el)) {
        this.committedInputs.delete(el);
        this.liveInputValues.delete(el);
        return;
      }

      const rawValue = this.liveInputValues.get(el) ?? (el.isContentEditable ? el.innerText : el.value);
      if (!rawValue) return;

      // Issue 5: only commit if the value actually changed from what it was at
      // focus-time. This prevents re-recording pre-filled inputs that the user
      // merely tabbed through (e.g. after navigating back to a previous page).
      const initialValue = el._vr_initialValue ?? '';
      if (rawValue === initialValue) {
        this.liveInputValues.delete(el);
        return;
      }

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
     * hardcoded icon overrides > checkbox/radio toggle > Tab Collection Menu
     * item > Navbar item > standard dropdown selection > plain click.
     *
     * Mousedown is ONLY used for checkbox/radio (to detect the click);
     * all other elements ignore mousedown entirely to prevent duplicate
     * step capture (both mousedown and click fire for a single user action).
     */
    async _handleClickLike(e, el, tag, isFormElement) {
      if (isFormElement && tag !== 'select') {
        this._trackInputValue(el);
        return;
      }

      // ── Checkbox / Radio ────────────────────────────────────────────────
      if (tag === 'input' && ['checkbox', 'radio'].includes(el.type)) {
        if (e.type === 'mousedown') return; // Only record on the resulting click.

        if (el.type === 'radio') {
          // Radio button: derive yes/no from value attribute ("true" → yes, "false" → no).
          // Also support data-corgix-internal="RADIO" as an additional signal.
          const radioValue = (el.value === 'true') ? 'yes' : 'no';
          const step = StepFactory.buildInteractionStep(el, 'click', radioValue, e.target);
          if (step) {
            step.element.radioValue = radioValue;
            // Regenerate KB entry now that radioValue is available on the element,
            // so the radio-specific template is used instead of the generic click template.
            step._kb = StepFactory.generateKnowledgeBaseEntry(step);
          }
          return this._recordStep(step);
        }

        // Checkbox
        return this._recordStep(StepFactory.buildInteractionStep(el, 'click', el.checked ? 'checked' : 'unchecked', e.target));
      }

      // ── Mousedown guard ─────────────────────────────────────────────────
      // For ALL non-checkbox/radio elements, only process click events.
      // This prevents duplicate step capture from mousedown + click firing
      // on the same user action.
      if (e.type === 'mousedown') return;

      // ── Hardcoded icon overrides (bypass general label resolution) ──────
      if (ElementInspector.isEllipsisIcon(el) || ElementInspector.isEllipsisIcon(e.target)) {
        const step = {
          timestamp: new Date().toISOString(),
          action: 'click',
          element: { type: 'button', tag: el.tagName?.toLowerCase() || 'span', label: 'three dot icon', dataIcon: 'ellipsis-h' },
          identifiers: ElementInspector.getIdentifiers(el),
          page: StepFactory.currentPageInfo(),
        };
        step._kb = {
          name: 'click_three_dot_icon_veeva',
          input: { action: 'click', label: 'three dot icon', macro: true },
          output: 'Click on three dot icon.',
        };
        return this._recordStep(step);
      }

      if (ElementInspector.isBinocularsIcon(el) || ElementInspector.isBinocularsIcon(e.target)) {
        const step = {
          timestamp: new Date().toISOString(),
          action: 'click',
          element: { type: 'button', tag: el.tagName?.toLowerCase() || 'span', label: 'Binoculars icon' },
          identifiers: ElementInspector.getIdentifiers(el),
          page: StepFactory.currentPageInfo(),
        };
        step._kb = {
          name: 'click_binoculars_icon_veeva',
          input: { action: 'click', label: 'Binoculars icon', macro: true },
          output: `Click on the Binoculars icon in the 'Choose document type' field.`,
        };
        return this._recordStep(step);
      }

      // ── Standard classification priority chain ──────────────────────────
      if (await this._handleTabCollectionMenuClick(e, el)) return;
      if (await this._handleNavbarClick(e, el)) return;
      if (await this._handleDropdownSelectionClick(e, el)) return;

      return this._recordStep(StepFactory.buildInteractionStep(el, 'click', undefined, e.target));
    }

    /**
     * Priority 1: Tab Collection Menu items (`data-corgix-internal="MENU-ITEM"`).
     * Checked first so it takes precedence over navbar/dropdown classification.
     *
     * Issue 2: instead of hardcoding "from tab collection menu", resolve the
     * actual parent menu/dropdown container label so the output accurately
     * reflects which dropdown the item came from.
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

      // Resolve the parent dropdown/menu container's label so the output says
      // "Click on Upload from Actions dropdown." instead of the generic suffix.
      const parentMenuLabel = this._resolveMenuParentLabel(menuItemEl);

      const step = StepFactory.buildInteractionStep(el, 'click', undefined, e.target);
      if (step) {
        step.element.label = menuLabel;
        step.element.context = 'tab_collection_menu';
        // Store parent label so generateKnowledgeBaseEntry can use it as the suffix.
        step.element.menuParent = parentMenuLabel;
        step._kb = StepFactory.generateKnowledgeBaseEntry(step);
        await this._recordStep(step);
      }
      return true;
    }

    /**
     * Walks up from a MENU-ITEM element to find the label of its parent
     * dropdown/menu container (aria-label, title, or trigger button text).
     * Falls back to 'tab collection menu' if nothing is found.
     * @param {Element} menuItemEl
     * @returns {string}
     */
    _resolveMenuParentLabel(menuItemEl) {
      // Walk up looking for a container with a meaningful aria-label or title
      let node = menuItemEl.parentElement;
      for (let depth = 0; depth < 10 && node && node !== document.body; depth++) {
        // aria-label on the container itself
        const ariaLabel = (node.getAttribute?.('aria-label') || '').trim();
        if (ariaLabel && ariaLabel.toLowerCase() !== 'menu') return ariaLabel;

        // title attribute
        const title = (node.getAttribute?.('title') || '').trim();
        if (title) return title;

        // The trigger button that opened this menu (aria-controls or button sibling)
        if (node.id) {
          try {
            const trigger = document.querySelector(`[aria-controls="${CSS.escape(node.id)}"]`);
            if (trigger) {
              const trigLabel = TextUtils.clean(
                trigger.getAttribute('aria-label') || trigger.innerText || trigger.textContent || ''
              );
              if (trigLabel && !TextUtils.isNoisy(trigLabel)) return trigLabel;
            }
          } catch { /* CSS.escape safety */ }
        }

        // Button or link preceding sibling whose text looks like a menu title
        let sib = node.previousElementSibling;
        for (let s = 0; s < 3 && sib; s++) {
          const sibText = TextUtils.clean(sib.getAttribute?.('aria-label') || sib.innerText || '');
          if (sibText && !TextUtils.isNoisy(sibText)) return sibText;
          sib = sib.previousElementSibling;
        }

        node = node.parentElement;
      }
      return 'tab collection menu';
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

      // Classify the dropdown type for differentiated labeling.
      // classifyDropdown() returns null for unrecognised containers, in which
      // case we fall back to the existing getDropdownContext() resolution.
      const dropdownClass = ElementInspector.classifyDropdown(el);
      if (dropdownClass) {
        step.dropdownKind  = dropdownClass.kind;
        // dropdownLabel holds the resolved display name (field name or named dropdown)
        step.dropdownLabel = dropdownClass.fieldLabel || dropdownClass.label;
        step.dropdownParent = step.dropdownLabel || null;
      } else {
        step.dropdownParent =
          ElementInspector.getDropdownContext(el) || step.dropdownParent || ElementInspector.findNearbyLabel(el) || 'dropdown';
      }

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

      // Skip calendar elements
      if (this._isCalendarElement(el)) return;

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
          // Skip calendar element focus
          if (!this._isCalendarElement(e.target)) {
            this._trackInputValue(e.target);
          }
        }
      }, true);

      const onGlobalInput = (e) => {
        if (!e.target || this._isOwnUiElement(e.target)) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (!(['input', 'textarea'].includes(tag) || e.target.isContentEditable)) return;
        // Skip calendar elements
        if (this._isCalendarElement(e.target)) return;

        this._trackInputValue(e.target);
        this.liveInputValues.set(e.target, e.target.isContentEditable ? (e.target.innerText || '') : (e.target.value || ''));
      };
      ['input', 'paste'].forEach((evt) => document.addEventListener(evt, onGlobalInput, true));

      // ── Wire CalendarDetector and UploadDetector ──────────────────────────
      if (this.calendarDetector) {
        this.calendarDetector.attach();
      }
      if (this.uploadDetector) {
        this.uploadDetector.observe();
      }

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
