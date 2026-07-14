/**
 * Veeva Vault Action Recorder — Constants
 * ─────────────────────────────────────────────
 * Static config shared by every other module: selectors, noise patterns,
 * display-name maps, timing thresholds, and the extension's own UI element
 * ids. Nothing here is stateful or DOM-aware — pure data only.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;

  /** Tag names that should never be treated as interactive/recordable elements. */
  const SKIP_TAGS = new Set([
    'html', 'body', 'head', 'script', 'style', 'meta',
    'svg', 'path', 'circle', 'rect', 'g', 'defs', 'use', 'polygon', 'polyline', 'ellipse', 'line',
  ]);

  /**
   * Patterns that mark a candidate label as noise rather than a genuine
   * field/button label — e.g. raw booleans, IDs, or Veeva's session-timeout
   * banner text, which would otherwise get picked up as a "label".
   */
  const NOISE_PATTERNS = [
    /^delegate access/i,
    /^\d+$/,
    /^(true|false|null|undefined)$/i,
    /^[\s\W]+$/,
    /^.{55,}[.!?]$/, // long sentences ending in punctuation (banners/notifications)
    /logged off vault/i,
    /will be logged off/i,
    /click here if you wish to continue/i,
  ];

  const MIN_LABEL_LENGTH = 2;
  const MAX_LABEL_LENGTH = 80;

  /** Selectors checked, in order, when hunting for a nearby Veeva field label. */
  const VEEVA_LABEL_SELECTORS = [
    'label',
    '[class*="field-label"]',
    '[class*="form-label"]',
    '[class*="input-label"]',
    '[class*="vv-label"]',
    '[class*="label-text"]',
    'legend',
    '[data-label]',
  ];

  /** Selector matching any kind of dropdown/listbox/picker container used across Veeva UIs. */
  const DROPDOWN_CONTAINER_SELECTOR = [
    '[class*="dropdown"]', '[role="listbox"]', '[class*="picker"]', '[class*="menu-list"]',
    '[class*="options"]', '[class*="picklist"]', '[class*="vv-menu"]', '[class*="select2-"]',
    '[class*="chzn-drop"]', '[class*="k-list"]',
  ].join(', ');

  /** Same as above, plus the Tab Collection container — used for "does this have a text input" checks. */
  const DROPDOWN_OR_TABCOLLECTION_SELECTOR = `${DROPDOWN_CONTAINER_SELECTOR}, [class*="tabcollection"]`;

  /** Selector matching elements that are themselves inside a standard (non-Veeva-special) dropdown/menu. */
  const STANDARD_DROPDOWN_MEMBER_SELECTOR = [
    '[role="listbox"]', '[role="option"]', '[role="menu"]', '[role="menuitem"]',
    '[class*="dropdown-menu"]', '[class*="dropdown-list"]', '[class*="option-list"]',
    '[class*="picklist"]', '[class*="autocomplete"]', '[class*="vv-menu"]', '[class*="vv-list"]',
    '[class*="select2-"]', '[class*="chzn-"]', '[class*="k-list"]',
  ].join(', ');

  /** Selector for elements that mark a "Tab Collection" or "User Profile" trigger by aria-label/title. */
  const TAB_COLLECTION_OR_PROFILE_HINT_SELECTOR =
    '[aria-label*="Tab Collection" i], [title*="Tab Collection" i], [aria-label*="User Profile" i], [title*="User Profile" i]';

  /** Generic clickable-element selector used when walking up to find an interactive ancestor. */
  const CLICKABLE_SELECTOR = [
    'button', 'a', '[role="button"]', '[role="tab"]', '[role="link"]', '[role="menuitem"]', '[role="option"]',
    '[class*="btn"]', '[class*="tab"]', '[onclick]', '[data-action]', '[data-test]',
  ].join(', ');

  /** Maximum number of ancestor levels to walk when searching for labels/interactive parents. */
  const MAX_ANCESTOR_SEARCH_DEPTH = 6;

  /** Human-readable names for each classified element type, used in generated KB sentences. */
  const ELEMENT_TYPE_DISPLAY_NAMES = {
    button: 'button',
    link: 'link',
    tab: 'tab',
    'menu-item': 'menu item',
    'dropdown-option': 'dropdown option',
    checkbox: 'checkbox',
    radio: 'radio button',
    select: 'dropdown',
    input: 'input field',
    textarea: 'text area',
    toggle: 'toggle',
    'file-upload': 'file upload',
    image: 'image',
    label: 'label',
    customValidation: 'validation',
    elementPresence: 'element check',
  };

  /**
   * Properly-cased element type labels used specifically in KB output sentences
   * to match the standardised step templates.
   * (e.g. "Click Save Button", "Enter '...' in the Title Input Field.")
   */
  const ELEMENT_TYPE_KB_LABELS = {
    button:            'Button',
    link:              'Link',
    tab:               'Tab',
    'menu-item':       'Menu Item',
    'dropdown-option': 'Option',
    checkbox:          'Checkbox',
    radio:             'Radio Button',
    select:            'Dropdown',
    input:             'Input',
    textarea:          'TextArea',
    toggle:            'Toggle',
    'file-upload':     'File Upload',
    image:             'Image',
    label:             'Label',
  };

  /** Labels resolved to these strings are treated as "not meaningful" and trigger fallback logic. */
  const GENERIC_LABEL_BLOCKLIST = ['input field', 'icon', 'svg', 'element'];

  /** Max time (ms) between two otherwise-identical steps for the second to be treated as a duplicate. */
  const DUPLICATE_STEP_WINDOW_MS = 400;

  /** How long (ms) the toast stays visible before fading out. */
  const TOAST_DISPLAY_MS = 2800;

  const TOAST_COLORS_BY_ACTION = {
    click: '#22d3ee',
    enter: '#4ade80',
    select: '#f59e0b',
    screenshot: '#c084fc',
    step_marker: '#f472b6',
    validation: '#34d399',
    customValidation: '#34d399',
    elementPresence: '#a78bfa',
    date_generate: '#38bdf8',
    upload: '#fb923c',
  };
  const TOAST_DEFAULT_COLOR = '#94a3b8';

  /** DOM element ids owned by this extension's own UI — events on these are always ignored. */
  const OWN_UI_IDS = {
    panel: '__veeva-recorder-ui',
    toast: '__veeva-recorder-toast',
    stepInput: '__veeva-recorder-input',
    contextMenu: '__veeva-recorder-context-menu',
    modal: '__veeva-recorder-modal',
  };

  /** chrome.storage.local key for the session variable→value map. */
  const SESSION_MEMORY_STORAGE_KEY = 'veevaSessionMemory';

  /** Separator placed between a prefix/suffix and the 8-digit number. */
  const DYNAMIC_VALUE_SEPARATOR = '_';

  /** data-icon attribute value that identifies the three-dot / ellipsis icon. */
  const ELLIPSIS_ICON_DATA_ATTR = 'ellipsis-h';

  /** Substring matched against className to identify the binoculars icon. */
  const BINOCULARS_ICON_CLASS_PATTERN = 'binoculars';

  // ── File Upload Capture constants ─────────────────────────────────────────

  /** DOM id of the file-list container observed for completed uploads. */
  const UPLOAD_FILE_LIST_ID = 'inboxFileList';

  /** Base path prepended to every uploaded filename in generated prompts. */
  const UPLOAD_BASE_PATH = 'upload-testdata-docs/';

  // ── Date Capture constants ────────────────────────────────────────────────

  /** chrome.storage.local key persisting the user's chosen timezone for date generation. */
  const DATE_CAPTURE_TZ_KEY = 'dateCaptureTz';

  /** chrome.storage.local key persisting the last used variable name for date generation. */
  const DATE_CAPTURE_VAR_KEY = 'dateCaptureVarName';

  /**
   * Selectors that identify calendar / datepicker container elements.
   * Clicks inside these containers (other than final date selection) are ignored.
   */
  const CALENDAR_CONTAINER_SELECTORS = [
    '[role="grid"]',
    '[class*="DayGrid"]',
    '[class*="calendar"]',
    '[class*="datepicker"]',
    '[class*="date-picker"]',
    '[class*="CalendarDay"]',
    '[class*="rdp"]',
    '[class*="react-calendar"]',
    '[class*="flatpickr"]',
  ].join(', ');

  /** Selectors that identify calendar navigation buttons (prev/next month). */
  const CALENDAR_NAV_SELECTORS = [
    '[class*="prev"]',
    '[class*="next"]',
    '[class*="navButton"]',
    '[class*="nav-button"]',
    '[class*="month-nav"]',
    '[aria-label*="previous month" i]',
    '[aria-label*="next month" i]',
    '[aria-label*="previous year" i]',
    '[aria-label*="next year" i]',
  ].join(', ');

  /**
   * Produces the variable reference string that replaces a generated value
   * when the recorder intercepts it being typed into an input.
   * Example: VARIABLE_SYNTAX('employeeId') → '${employeeId}'
   */
  const VARIABLE_SYNTAX = (varName) => `\${${varName}}`;

  /** Enumerates all context-menu action IDs. Use these instead of raw strings. */
  const CONTEXT_MENU_ACTION_IDS = Object.freeze({
    VALIDATE:         'validate',
    VALIDATE_ELEMENT: 'validateElement',
    RANDOM_STRING:    'randomString',
    RANDOM_NUMBER:    'randomNumber',
    STORE_FROM_UI:    'storeFromUI',
    COPY_SELECTOR:    'copySelector',
  });

  VR.Constants = {
    SKIP_TAGS,
    NOISE_PATTERNS,
    MIN_LABEL_LENGTH,
    MAX_LABEL_LENGTH,
    VEEVA_LABEL_SELECTORS,
    DROPDOWN_CONTAINER_SELECTOR,
    DROPDOWN_OR_TABCOLLECTION_SELECTOR,
    STANDARD_DROPDOWN_MEMBER_SELECTOR,
    TAB_COLLECTION_OR_PROFILE_HINT_SELECTOR,
    CLICKABLE_SELECTOR,
    MAX_ANCESTOR_SEARCH_DEPTH,
    ELEMENT_TYPE_DISPLAY_NAMES,
    ELEMENT_TYPE_KB_LABELS,
    GENERIC_LABEL_BLOCKLIST,
    DUPLICATE_STEP_WINDOW_MS,
    TOAST_DISPLAY_MS,
    TOAST_COLORS_BY_ACTION,
    TOAST_DEFAULT_COLOR,
    OWN_UI_IDS,
    SESSION_MEMORY_STORAGE_KEY,
    DYNAMIC_VALUE_SEPARATOR,
    ELLIPSIS_ICON_DATA_ATTR,
    BINOCULARS_ICON_CLASS_PATTERN,
    VARIABLE_SYNTAX,
    CONTEXT_MENU_ACTION_IDS,
    UPLOAD_FILE_LIST_ID,
    UPLOAD_BASE_PATH,
    DATE_CAPTURE_TZ_KEY,
    DATE_CAPTURE_VAR_KEY,
    CALENDAR_CONTAINER_SELECTORS,
    CALENDAR_NAV_SELECTORS,
  };
})();
