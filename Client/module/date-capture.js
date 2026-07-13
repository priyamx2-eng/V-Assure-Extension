/**
 * Veeva Vault Action Recorder — Date Capture
 * ─────────────────────────────────────────────
 * Detects when the user selects a date from a calendar widget and converts it
 * into exactly two ordered steps:
 *
 *   1. "Generate <<offset>> <<timezone>> date in <<format>> format by storing
 *       it with the Key \"<<varName>>\""
 *   2. "Enter the generated date in the <<fieldName>> <<fieldType>> Field."
 *
 * Architecture
 * ─────────────
 * • CalendarDetector  — attaches a single capture-phase click listener; intercepts
 *   clicks on selected gridcell elements and prevents the general EventRecorder
 *   from also recording them.
 * • DateCaptureModal  — ModalUI subclass that collects timezone + variable name
 *   from the user, then calls StepFactory to build both steps.
 *
 * What is intentionally NOT captured
 * ────────────────────────────────────
 * • Calendar popup opening / closing
 * • Month / year navigation (prev, next)
 * • Hovering over dates
 * • Clicking unselected dates (only the element with a *selected* class matters)
 * • Any other internal calendar widget interaction
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const ElementInspector = VR.ElementInspector;
  const StepFactory = VR.StepFactory;
  const { OWN_UI_IDS, DATE_CAPTURE_TZ_KEY, DATE_CAPTURE_VAR_KEY, CALENDAR_CONTAINER_SELECTORS } = VR.Constants;

  // ── Date format detection ──────────────────────────────────────────────────

  /**
   * Parses a date from the gridcell `title` attribute.
   * Supports: "M/D/YYYY", "D/M/YYYY", "YYYY-MM-DD" and "MM-DD-YYYY".
   * Returns a Date object (midnight local time) or null.
   */
  function parseDateFromTitle(title) {
    if (!title) return null;

    // Try "M/D/YYYY" (US format used by the example in the spec)
    const slashMatch = title.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashMatch) {
      // title = "12/7/2026" → month=12, day=7, year=2026
      const [, part1, part2, year] = slashMatch.map(Number);
      // Heuristic: if part1 > 12 it must be DD/MM, otherwise treat as MM/DD
      const month = part1 > 12 ? part2 - 1 : part1 - 1;
      const day   = part1 > 12 ? part1     : part2;
      const d = new Date(year, month, day);
      return isNaN(d) ? null : d;
    }

    // Try ISO "YYYY-MM-DD"
    const isoMatch = title.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
      const [, year, month, day] = isoMatch.map(Number);
      return new Date(year, month - 1, day);
    }

    // Try "D Month YYYY" (e.g. "12 July 2026")
    const textMatch = title.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
    if (textMatch) {
      const [, day, monthName, year] = textMatch;
      const d = new Date(`${monthName} ${day}, ${year}`);
      return isNaN(d) ? null : d;
    }

    return null;
  }

  /**
   * Calculates the day offset from today.
   * Returns a string like "+1", "-1", or "0".
   */
  function calculateOffset(selectedDate) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const sel = new Date(selectedDate);
    sel.setHours(0, 0, 0, 0);
    const diffMs = sel - today;
    const days = Math.round(diffMs / 86400000);
    if (days > 0) return `+${days}`;
    if (days < 0) return `${days}`;
    return '0';
  }

  /**
   * Detects the date format template from the cell's visible display text.
   * Falls back to "DD Mmm YYYY" when the text cannot be parsed.
   *
   * @param {string} displayText - The trimmed innerText of the selected gridcell.
   * @param {string} titleText   - The title attribute (used as context).
   * @returns {string} Format token, e.g. "DD Mmm YYYY", "DD/MM/YYYY".
   */
  function detectDateFormat(displayText, titleText) {
    const text = (displayText || '').trim();

    // "12 Jul 2026" or "12 July 2026" (day space monthName space year)
    if (/^\d{1,2}\s+[A-Za-z]{3,}\s+\d{4}$/.test(text)) return 'DD Mmm YYYY';

    // "12/07/2026" — DD/MM/YYYY
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(text)) {
      // Distinguish DD/MM vs MM/DD by checking against the title
      const sel = parseDateFromTitle(titleText);
      if (sel) {
        // If the first token matches the day, it's DD/MM/YYYY
        const firstToken = parseInt(text.split('/')[0], 10);
        return firstToken === sel.getDate() ? 'DD/MM/YYYY' : 'MM/DD/YYYY';
      }
      return 'DD/MM/YYYY';
    }

    // "07-12-2026" — MM-DD-YYYY
    if (/^\d{2}-\d{2}-\d{4}$/.test(text)) return 'MM-DD-YYYY';

    // "2026-07-12" — YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'YYYY-MM-DD';

    // Single day number (e.g. "12") — calendar only shows day; derive from title
    if (/^\d{1,2}$/.test(text)) return 'DD Mmm YYYY';

    return 'DD Mmm YYYY';
  }

  // ── Field resolution for the Enter step ────────────────────────────────────

  /**
   * Tries to find the date input field that triggered the calendar widget.
   * Walks up from the calendar container and checks for associated inputs.
   * Returns { label, kbType } or a sensible fallback.
   */
  function resolveAssociatedInputField(calendarContainer) {
    if (!calendarContainer) return { label: 'Date', fieldType: 'Input' };

    // Labels that belong to vault/scope selectors or generic controls — never a date field.
    const NON_DATE_LABELS = [
      'select a vault', 'vault', 'search', 'filter', 'scope',
      'all vaults', 'choose vault',
    ];
    const isNonDateLabel = (s) =>
      NON_DATE_LABELS.some((bad) => (s || '').toLowerCase().includes(bad));

    // Walk up from the calendar container looking for an associated date input.
    let node = calendarContainer.parentElement;
    for (let depth = 0; depth < 8 && node; depth++) {
      // Priority 1: a visible date-type or date-classed input inside this ancestor
      const input = node.querySelector(
        'input[type="date"], input[type="text"][class*="date"], input[class*="date"]'
      );
      if (input) {
        const label = ElementInspector.resolveLabel(input) ||
          input.getAttribute('placeholder') ||
          input.getAttribute('aria-label') ||
          'Date';
        // Only return this if it isn't a known non-date label
        if (!isNonDateLabel(label)) return { label, fieldType: 'Input' };
      }

      // Priority 2: the trigger button whose aria-label describes the date field
      // (e.g. "Expiry Date" but NOT "Select a Vault").
      const trigger = node.querySelector('[aria-haspopup="true"], [aria-expanded]');
      if (trigger) {
        const label = ElementInspector.resolveLabel(trigger) ||
          trigger.getAttribute('aria-label') ||
          trigger.getAttribute('title') ||
          '';
        // Accept only if it's a meaningful date-field label (not a vault/scope control).
        if (label && label.toLowerCase() !== 'date' && !isNonDateLabel(label)) {
          return { label, fieldType: 'Input' };
        }
      }

      // Priority 3: preceding sibling elements for date inputs
      let sibling = node.previousElementSibling;
      for (let s = 0; s < 3 && sibling; s++) {
        const sibInput = sibling.querySelector(
          'input[type="date"], input[type="text"][class*="date"], input[class*="date"]'
        ) || (sibling.tagName?.toLowerCase() === 'input' ? sibling : null);
        if (sibInput) {
          const label = ElementInspector.resolveLabel(sibInput) ||
            sibInput.getAttribute('placeholder') ||
            'Date';
          if (!isNonDateLabel(label)) return { label, fieldType: 'Input' };
        }
        sibling = sibling.previousElementSibling;
      }

      node = node.parentElement;
    }

    return { label: 'Date', fieldType: 'Input' };
  }

  // ── DateCaptureModal ───────────────────────────────────────────────────────

  /**
   * Modal shown after a calendar date is selected.
   * Collects timezone (dropdown) and variable name (text input), then emits
   * exactly two ordered steps.
   */
  class DateCaptureModal extends VR.ModalUI {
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
     * Opens the modal.
     * @param {Object} params
     * @param {string}  params.offset          - Calculated offset, e.g. "+1".
     * @param {string}  params.dateFormat       - Detected format, e.g. "DD Mmm YYYY".
     * @param {string}  params.fieldLabel       - Label of the associated date field.
     * @param {string}  params.fieldType        - KB type (usually "Input").
     */
    show({ offset, dateFormat, fieldLabel, fieldType }) {
      const container = document.createElement('div');
      container.style.cssText = 'display:flex;flex-direction:column;gap:14px;';

      // ── Title bar ──────────────────────────────────────────────────────────
      const titleBar = document.createElement('div');
      titleBar.style.cssText = [
        'font-size:14px;font-weight:700;color:#e2e8f0;',
        'border-bottom:1px solid #1e2d3e;padding-bottom:10px;',
        'display:flex;align-items:center;gap:8px;',
      ].join('');
      titleBar.innerHTML = '<span style="color:#38bdf8;font-size:16px;">📅</span> Date Selection Detected';

      // ── Info card (detected offset + format) ──────────────────────────────
      const infoCard = document.createElement('div');
      infoCard.style.cssText = [
        'font-size:11px;color:#6b8094;background:#111e2e;',
        'border-radius:5px;padding:8px 10px;border-left:2px solid #38bdf8;',
        'display:flex;flex-direction:column;gap:3px;',
      ].join('');
      infoCard.innerHTML =
        `<span><strong style="color:#7dd3fc;">Offset:</strong> ${TextUtils.clean(offset)} day${Math.abs(parseInt(offset, 10)) !== 1 ? 's' : ''}</span>` +
        `<span><strong style="color:#7dd3fc;">Format detected:</strong> ${TextUtils.clean(dateFormat)}</span>` +
        `<span><strong style="color:#7dd3fc;">Field:</strong> ${TextUtils.clean(fieldLabel)} ${TextUtils.clean(fieldType)}</span>`;

      // ── Timezone dropdown ──────────────────────────────────────────────────
      const tzWrapper = document.createElement('div');
      tzWrapper.style.cssText = 'display:flex;flex-direction:column;gap:5px;';

      const tzLbl = document.createElement('label');
      tzLbl.textContent = 'Timezone';
      tzLbl.style.cssText =
        'font-size:11px;color:#6b8094;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;';

      const tzSelect = document.createElement('select');
      tzSelect.style.cssText = [
        'background:#111e2e;border:1px solid #253545;color:#e2e8f0;',
        'padding:8px 10px;border-radius:6px;font-size:12px;outline:none;',
        'transition:border-color 0.15s;cursor:pointer;',
      ].join('');
      ['UTC', 'PST', 'EST', 'IST', 'CST', 'GMT'].forEach((tz) => {
        const opt = document.createElement('option');
        opt.value = tz;
        opt.textContent = tz;
        tzSelect.appendChild(opt);
      });
      tzSelect.addEventListener('focus', () => { tzSelect.style.borderColor = '#0ea5e9'; });
      tzSelect.addEventListener('blur',  () => { tzSelect.style.borderColor = '#253545'; });
      ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) =>
        tzSelect.addEventListener(evt, (e) => e.stopPropagation())
      );

      tzWrapper.appendChild(tzLbl);
      tzWrapper.appendChild(tzSelect);

      // ── Variable name input ────────────────────────────────────────────────
      const varField = this._makeInputField('Variable Name', 'e.g. tomorrows_date');
      const varInput = varField.querySelector('input');

      // ── Inline error ───────────────────────────────────────────────────────
      const errorMsg = document.createElement('div');
      errorMsg.style.cssText = 'font-size:11px;color:#ef4444;display:none;min-height:16px;';

      // ── Buttons ────────────────────────────────────────────────────────────
      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

      const cancelBtn = this._makeButton('Cancel', '#253545', '#1e2d3e');
      cancelBtn.addEventListener('mousedown', (e) => {
        e.preventDefault(); e.stopPropagation();
        this.close();
      });

      const captureBtn = this._makeButton('Capture Date', '#0ea5e9', '#0284c7', '#fff');
      captureBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      captureBtn.addEventListener('click', async () => {
        const timezone = tzSelect.value;
        const varName  = varInput.value.trim();
        errorMsg.style.display = 'none';

        if (!varName) {
          errorMsg.textContent = 'Variable name is required.';
          errorMsg.style.display = 'block';
          varInput.focus();
          return;
        }
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(varName)) {
          errorMsg.textContent = 'Variable name may only contain letters, digits, and underscores, and must not start with a digit.';
          errorMsg.style.display = 'block';
          varInput.focus();
          return;
        }

        captureBtn.disabled = true;
        captureBtn.style.opacity = '0.5';

        // Persist preferences for next use
        chrome.storage.local.set({
          [DATE_CAPTURE_TZ_KEY]: timezone,
          [DATE_CAPTURE_VAR_KEY]: varName,
        });

        this.close();

        // Emit step 1: date_generate
        const step1 = StepFactory.buildDateGenerateStep(varName, offset, timezone, dateFormat);
        const added1 = await this.state.addStep(step1);
        if (added1) this.toast.show(added1);

        // Emit step 2: enter (always after step 1 because addStep uses the serial queue)
        const step2 = StepFactory.buildDateEnterStep(fieldLabel, fieldType);
        const added2 = await this.state.addStep(step2);
        if (added2) this.toast.show(added2);
      });

      btnRow.appendChild(cancelBtn);
      btnRow.appendChild(captureBtn);

      container.appendChild(titleBar);
      container.appendChild(infoCard);
      container.appendChild(tzWrapper);
      container.appendChild(varField);
      container.appendChild(errorMsg);
      container.appendChild(btnRow);

      this.open(container);

      // Pre-fill timezone from storage
      chrome.storage.local.get([DATE_CAPTURE_TZ_KEY, DATE_CAPTURE_VAR_KEY], (result) => {
        if (result[DATE_CAPTURE_TZ_KEY]) {
          tzSelect.value = result[DATE_CAPTURE_TZ_KEY];
        }
        if (result[DATE_CAPTURE_VAR_KEY]) {
          varInput.value = result[DATE_CAPTURE_VAR_KEY];
        }
        setTimeout(() => varInput.focus(), 50);
      });
    }
  }

  // ── CalendarDetector ───────────────────────────────────────────────────────

  /**
   * Listens for date selections on calendar widgets.
   *
   * A date selection is detected when:
   *   • The click target (or a close ancestor) has role="gridcell"
   *   • AND that element has a class containing "selected" (case-insensitive)
   *   • AND it has a `title` attribute containing a parseable date
   *
   * All other calendar interactions (navigation, hover, focus) are suppressed.
   */
  class CalendarDetector {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      this.state = state;
      this.toast = toast;
      this._modal = new DateCaptureModal(state, toast);
      this._handler = this._onCapture.bind(this);
    }

    /** Attaches the capture-phase click listener. */
    attach() {
      document.addEventListener('click', this._handler, true);
    }

    /** Removes the listener (e.g. on extension unload). */
    detach() {
      document.removeEventListener('click', this._handler, true);
    }

    /**
     * Returns true if the given element is inside a calendar container.
     * Used by EventRecorder to suppress general click recording on calendar elements.
     */
    isCalendarElement(el) {
      if (!el) return false;
      return !!(el.closest(CALENDAR_CONTAINER_SELECTORS));
    }

    // ── Private ──────────────────────────────────────────────────────────────

    _onCapture(e) {
      if (!this.state.isRecording) return;

      // Ignore own UI
      const el = e.target;
      if (!el || el.closest(`#${OWN_UI_IDS.modal}`) || el.closest(`#${OWN_UI_IDS.panel}`)) return;

      // Find the gridcell that was clicked (may be the element or an ancestor)
      const cell = this._findSelectedGridcell(el);
      if (!cell) return; // Not a date selection click

      // It IS a calendar date click — stop the general recorder from also handling it
      e.stopPropagation();

      const title = cell.getAttribute('title') || '';
      const selectedDate = parseDateFromTitle(title);
      if (!selectedDate) return; // Can't parse; skip silently

      const displayText = (cell.innerText || cell.textContent || '').trim();
      const offset     = calculateOffset(selectedDate);
      const dateFormat = detectDateFormat(displayText, title);

      // Find the calendar container to resolve the associated input field
      const calContainer = el.closest(CALENDAR_CONTAINER_SELECTORS);
      const { label: fieldLabel, fieldType } = resolveAssociatedInputField(calContainer);

      // Show the modal — user supplies timezone + variable name
      this._modal.show({ offset, dateFormat, fieldLabel, fieldType });
    }

    /**
     * Walks up from `el` (up to 5 levels) looking for a gridcell element
     * that has a class containing "selected" and a parseable title attribute.
     * Returns the element or null.
     */
    _findSelectedGridcell(el) {
      let node = el;
      for (let depth = 0; depth < 5 && node; depth++) {
        if (
          node.getAttribute?.('role') === 'gridcell' &&
          node.getAttribute('title') &&
          Array.from(node.classList).some((c) => /selected/i.test(c))
        ) {
          return node;
        }
        node = node.parentElement;
      }
      return null;
    }
  }

  VR.CalendarDetector = CalendarDetector;
})();
