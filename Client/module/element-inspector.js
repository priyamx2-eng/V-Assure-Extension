/**
 * Veeva Vault Action Recorder — Element Inspector
 * ─────────────────────────────────────────────
 * Resolves *what* an element is (classification), *what it should be called*
 * (label resolution), and *where it sits* in Veeva's UI (navbar / tab
 * collection menu / dropdown / plain element). All methods are pure
 * functions of the DOM — no side effects, no internal state.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const {
    VEEVA_LABEL_SELECTORS,
    DROPDOWN_CONTAINER_SELECTOR,
    DROPDOWN_OR_TABCOLLECTION_SELECTOR,
    STANDARD_DROPDOWN_MEMBER_SELECTOR,
    TAB_COLLECTION_OR_PROFILE_HINT_SELECTOR,
    CLICKABLE_SELECTOR,
    MAX_ANCESTOR_SEARCH_DEPTH,
    MAX_LABEL_LENGTH,
    ELLIPSIS_ICON_DATA_ATTR,
    BINOCULARS_ICON_CLASS_PATTERN,
  } = VR.Constants;

  const ElementInspector = {
    /**
     * Classifies an element into a recorder-level "type" (button, input,
     * checkbox, link, etc.), or `null` if it isn't something we record.
     */
    classify(el) {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      const role = (el.getAttribute('role') || '').toLowerCase();
      const className = typeof el.className === 'string' ? el.className : '';
      const title = (el.getAttribute('title') || '').toLowerCase();
      const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();

      if (this._isTabCollectionOrProfileTrigger(el, { title, ariaLabel, className })) return 'button';

      if (tag === 'button' || role === 'button' || (tag === 'input' && ['submit', 'button', 'reset'].includes(type))) {
        return 'button';
      }

      if (tag === 'input') {
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'file') return 'file-upload';
        return 'input';
      }

      if (['select', 'textarea', 'a', 'label', 'img'].includes(tag)) {
        if (tag === 'a') return 'link';
        if (tag === 'img') return 'image';
        return tag;
      }

      if (['tab', 'menuitem', 'menu-item', 'option', 'checkbox', 'switch'].includes(role)) {
        if (role === 'switch') return 'toggle';
        if (role === 'menuitem') return 'menu-item';
        if (role === 'option') return 'dropdown-option';
        return role;
      }

      if (role === 'listbox' || role === 'combobox') return 'select';

      if (['span', 'div', 'li'].includes(tag)) {
        const looksClickable =
          el.onclick ||
          el.getAttribute('onclick') ||
          el.getAttribute('ng-click') ||
          el.getAttribute('(click)') ||
          el.getAttribute('tabindex') ||
          className.match(/\b(btn|button|action|clickable|tab|option|item|link|trigger|toggle|menu)\b/i);
        if (looksClickable) return 'button';

        const parentClassName = typeof el.parentElement?.className === 'string' ? el.parentElement.className : '';
        if (parentClassName.match(/\b(nav|menu|toolbar|tabs|actions|controls)\b/i)) return 'button';
      }

      // Elements with data-icon are interactive icon triggers (three-dot, binoculars, etc.)
      // and must be classifiable so they aren't silently dropped.
      if (el.getAttribute('data-icon') || el.querySelector?.('[data-icon]')) return 'button';
      if (className.includes(BINOCULARS_ICON_CLASS_PATTERN)) return 'button';

      return null;
    },

    /** True if this element is (or contains) a Tab Collection / User Profile trigger. */
    _isTabCollectionOrProfileTrigger(el, { title, ariaLabel, className }) {
      if (
        ariaLabel.includes('tab collection') || title.includes('tab collection') ||
        ariaLabel.includes('user profile') || title.includes('user profile')
      ) return true;
      if (className.includes('tabcollection-menu-button') || className.includes('tabcollection-menu')) return true;
      // The "waffle" icon is always the Tab Collections trigger in Veeva's UI.
      if (el.getAttribute('data-icon') === 'waffle' || el.querySelector('[data-icon="waffle"]')) return true;
      if (el.querySelector(TAB_COLLECTION_OR_PROFILE_HINT_SELECTOR)) return true;
      return false;
    },

    /**
     * Attempts to resolve the best human-readable label for an element,
     * trying (in order): special Tab Collection/User Profile detection,
     * aria-label, `<label for>`, aria-labelledby, title, placeholder,
     * wrapping `<label>`, data-* attributes, own text content, nearby
     * Veeva field labels, preceding siblings, and table headers.
     * Returns `null` if nothing usable is found.
     */
    resolveLabel(el) {
      const specialLabel = this._resolveTabCollectionOrProfileLabel(el);
      if (specialLabel) return specialLabel;

      const ariaLabel = el.getAttribute('aria-label') || '';
      if (ariaLabel && !TextUtils.isNoisy(ariaLabel)) return ariaLabel;

      const labelForId = this._resolveLabelForId(el);
      if (labelForId) return labelForId;

      const labelledBy = this._resolveAriaLabelledBy(el);
      if (labelledBy) return labelledBy;

      const title = el.getAttribute('title') || '';
      if (title && !TextUtils.isNoisy(title)) return title;

      const placeholderLabel = this._resolvePlaceholder(el);
      if (placeholderLabel) return placeholderLabel;

      const wrappingLabel = this._resolveWrappingLabel(el);
      if (wrappingLabel) return wrappingLabel;

      const dataAttrLabel = el.getAttribute('data-label') || el.getAttribute('data-name') || el.getAttribute('data-title');
      if (dataAttrLabel && !TextUtils.isNoisy(dataAttrLabel)) return dataAttrLabel;

      const ownTextLabel = this._resolveOwnText(el);
      if (ownTextLabel) return ownTextLabel;

      const ancestorLabel = this._resolveFromAncestors(el);
      if (ancestorLabel) return ancestorLabel;

      const tableHeaderLabel = this._resolveTableHeader(el);
      if (tableHeaderLabel) return tableHeaderLabel;

      return null;
    },

    /** Checks title/aria-label (own and one level of children) for Tab Collection / User Profile hints. */
    _resolveTabCollectionOrProfileLabel(el) {
      const title = (el.getAttribute('title') || '').toLowerCase();
      const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();
      if (title.includes('tab collection') || ariaLabel.includes('tab collection')) return 'Tab Collection';
      if (title.includes('user profile') || ariaLabel.includes('user profile')) return 'User Profile';

      const child = el.querySelector(TAB_COLLECTION_OR_PROFILE_HINT_SELECTOR);
      if (!child) return null;

      const childTitle = (child.getAttribute('title') || '').toLowerCase();
      const childAriaLabel = (child.getAttribute('aria-label') || '').toLowerCase();
      if (childTitle.includes('tab collection') || childAriaLabel.includes('tab collection')) return 'Tab Collections';
      if (childTitle.includes('user profile') || childAriaLabel.includes('user profile')) return 'User Profile';
      return null;
    },

    /** Resolves via `<label for="el.id">`. */
    _resolveLabelForId(el) {
      if (!el.id) return null;
      try {
        const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        return label ? TextUtils.clean(label.innerText) : null;
      } catch {
        return null;
      }
    },

    /** Resolves via `aria-labelledby` (may reference multiple space-separated ids). */
    _resolveAriaLabelledBy(el) {
      const ref = el.getAttribute('aria-labelledby');
      if (!ref) return null;
      const parts = ref
        .split(/\s+/)
        .map((id) => {
          const target = document.getElementById(id);
          return target ? TextUtils.clean(target.innerText) : '';
        })
        .filter(Boolean);
      return parts.length ? parts.join(' ') : null;
    },

    /** Resolves via `placeholder` / `data-placeholder` on inputs and textareas. */
    _resolvePlaceholder(el) {
      if (!['input', 'textarea'].includes(el.tagName.toLowerCase())) return null;
      const placeholder = el.getAttribute('placeholder') || el.getAttribute('data-placeholder');
      return placeholder && !TextUtils.isNoisy(placeholder) ? placeholder : null;
    },

    /** Resolves via a wrapping `<label>` ancestor (text minus the element's own value). */
    _resolveWrappingLabel(el) {
      const wrappingLabel = el.closest('label');
      if (!wrappingLabel) return null;
      const text = TextUtils.clean(wrappingLabel.innerText.replace(el.value || '', ''));
      return text && !TextUtils.isNoisy(text) ? text : null;
    },

    /** Resolves via the element's own visible text, for tags where that's meaningful. */
    _resolveOwnText(el) {
      const tag = el.tagName.toLowerCase();

      if (['button', 'a', 'li'].includes(tag)) {
        const text = TextUtils.clean(el.innerText);
        if (text && !TextUtils.isNoisy(text) && text.length <= MAX_LABEL_LENGTH) return text;
      }

      if (['span', 'div'].includes(tag)) {
        const text = TextUtils.clean(el.innerText);
        if (text && text.length <= 30 && !TextUtils.isNoisy(text) && !text.includes('\n')) return text;
      }

      return null;
    },

    /**
     * Walks up to MAX_ANCESTOR_SEARCH_DEPTH ancestors looking for a Veeva
     * field-label element nearby, or a usable preceding sibling's text.
     */
    _resolveFromAncestors(el) {
      let node = el.parentElement;
      for (let depth = 0; depth < MAX_ANCESTOR_SEARCH_DEPTH && node; depth += 1) {
        const nearbyVeevaLabel = this._findVeevaLabelWithin(node, el);
        if (nearbyVeevaLabel) return nearbyVeevaLabel;

        const siblingText = this._findUsablePrecedingSiblingText(el, 50);
        if (siblingText) return siblingText;

        node = node.parentElement;
      }
      return null;
    },

    /** Searches `container` for a Veeva label selector match that isn't `el` itself or its ancestor/descendant. */
    _findVeevaLabelWithin(container, el) {
      for (const selector of VEEVA_LABEL_SELECTORS) {
        try {
          const found = container.querySelector(selector);
          if (found && found !== el && !found.contains(el) && !el.contains(found)) {
            const text = TextUtils.clean(found.innerText);
            if (text && !TextUtils.isNoisy(text)) return text;
          }
        } catch {
          // Invalid selector match for this DOM — skip.
        }
      }
      return null;
    },

    /** Finds the closest preceding sibling (of `el`) with usable, non-form text. */
    _findUsablePrecedingSiblingText(el, maxLength) {
      let sibling = el.previousElementSibling;
      while (sibling) {
        if (!sibling.querySelector('input,select,textarea,button')) {
          const text = TextUtils.clean(sibling.innerText);
          if (text && !TextUtils.isNoisy(text) && text.length <= maxLength) return text;
        }
        sibling = sibling.previousElementSibling;
      }
      return null;
    },

    /** Resolves via the matching `<th>` when the element sits inside a `<td>`. */
    _resolveTableHeader(el) {
      const cell = el.closest('td');
      if (!cell) return null;
      const columnIndex = Array.from(cell.parentElement?.children || []).indexOf(cell);
      const header = cell.closest('table')?.querySelector(`th:nth-child(${columnIndex + 1})`);
      return header ? TextUtils.clean(header.innerText) : null;
    },

    /**
     * Finds a usable label by walking up from `el` and checking preceding
     * siblings at each level (used as a final fallback when resolveLabel
     * fails, e.g. for generic input fields with no other identifying info).
     */
    findNearbyLabel(el) {
      if (!el) return null;
      let node = el;
      for (let depth = 0; depth < MAX_ANCESTOR_SEARCH_DEPTH && node; depth += 1) {
        const siblingText = this._findUsablePrecedingSiblingText(node, Infinity);
        if (siblingText) return siblingText;

        const parent = node.parentElement;
        const parentSibling = parent?.previousElementSibling;
        if (parentSibling && !parentSibling.querySelector('input,select,textarea,button')) {
          const text = TextUtils.clean(parentSibling.innerText || parentSibling.textContent || '');
          if (text && !TextUtils.isNoisy(text)) return text;
        }
        node = node.parentElement;
      }
      return null;
    },

    /** Collects stable identifying attributes (id, name, aria-label, Veeva data-* attrs). */
    getIdentifiers(el) {
      const identifiers = {};
      if (el.id) identifiers.id = el.id;
      if (el.name) identifiers.name = el.name;

      if (typeof el.className === 'string' && el.className.trim()) {
        identifiers.className = el.className.trim();
      }

      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) identifiers.ariaLabel = ariaLabel;

      const veevaAttributes = {};
      for (const attr of el.attributes) {
        if (/^(data-vv|data-vault|data-action|data-object|data-type|data-id|data-test|data-icon|data-corgix)/.test(attr.name)) {
          veevaAttributes[attr.name] = attr.value;
        }
      }
      if (Object.keys(veevaAttributes).length) identifiers.veevaData = veevaAttributes;

      return identifiers;
    },

    /**
     * Resolves the label of the dropdown/menu *containing* `el`, e.g. "Tab
     * Collections" or a picklist's own label — used to describe where a
     * selected option came from. Returns `null` if `el` isn't inside a
     * recognized dropdown-like container.
     */
    getDropdownContext(el) {
      const tabCollectionLabel = this._getTabCollectionContextLabel(el);
      if (tabCollectionLabel) return tabCollectionLabel;

      const container = el.closest(DROPDOWN_CONTAINER_SELECTOR);
      if (!container) return null;

      const ariaLabel = (container.getAttribute('aria-label') || '').toLowerCase();
      const title = (container.getAttribute('title') || '').toLowerCase();
      if (ariaLabel.includes('tab collection') || title.includes('tab collection')) return 'Tab Collections';
      if (ariaLabel.includes('user profile') || title.includes('user profile')) return 'User Profile';

      const triggerLabel = this._getControllingTriggerLabel(container);
      if (triggerLabel) return triggerLabel;

      return this.resolveLabel(container);
    },

    /** If `el` sits inside a Tab Collection container, resolves its display label. */
    _getTabCollectionContextLabel(el) {
      const container = el.closest('[class*="tabcollection"]');
      if (!container) return null;

      const triggerButton =
        container.querySelector('[aria-label*="Tab Collection" i]') ||
        container.querySelector('[class*="tabcollection-menu-button"]') ||
        document.querySelector('[class*="tabcollection-menu-button"]');

      const triggerAriaLabel = triggerButton?.getAttribute('aria-label');
      if (triggerAriaLabel && triggerAriaLabel.toLowerCase().includes('tab collection')) return triggerAriaLabel;

      return 'Tab Collections';
    },

    /** Finds the element that controls `container` via aria-controls and returns its label, if usable. */
    _getControllingTriggerLabel(container) {
      if (!container.id) return null;
      const trigger = document.querySelector(`[aria-controls="${CSS.escape(container.id)}"]`);
      if (!trigger) return null;
      const text = TextUtils.clean(trigger.innerText) || trigger.getAttribute('aria-label');
      return text && !TextUtils.isNoisy(text) ? text : null;
    },

    /**
     * True if the dropdown/menu/tab-collection container around `el` has an
     * associated free-text input (i.e. it's a searchable/combo control
     * rather than a plain click-to-select list).
     */
    hasDropdownInput(el) {
      const container = el.closest(DROPDOWN_OR_TABCOLLECTION_SELECTOR);
      if (!container) return false;

      const isUsableInput = (node) =>
        node?.tagName?.toLowerCase() === 'input' && !['hidden', 'radio', 'checkbox'].includes(node.type);
      const containsUsableInput = (node) =>
        !!node?.querySelector?.('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"])');

      if (containsUsableInput(container)) return true;

      if (container.id) {
        if (document.querySelector(`input[aria-controls="${CSS.escape(container.id)}"]`)) return true;
        if (document.querySelector(`input[aria-owns="${CSS.escape(container.id)}"]`)) return true;
      }

      const parentWrapper = container.closest('[class*="combo"], [class*="select"], [class*="lookup"], [class*="picker"]');
      if (parentWrapper && containsUsableInput(parentWrapper)) return true;

      let sibling = container.previousElementSibling;
      while (sibling) {
        if (isUsableInput(sibling) || containsUsableInput(sibling)) return true;
        sibling = sibling.previousElementSibling;
      }

      return false;
    },

    /**
     * True if `el` is one of Veeva's top-navbar links
     * (`<a class="vv-navbar-link">` inside `<ul class="vv-navbar-nav">`).
     * Navbar items must never be classified as dropdown selections.
     */
    isNavbarItem(el) {
      return !!(
        el.closest('ul.vv-navbar-nav') ||
        el.closest('[class*="vv-navbar-nav"]') ||
        el.closest('[class*="vv-navbar-item"]') ||
        (el.tagName?.toLowerCase() === 'a' && el.classList.contains('vv-navbar-link'))
      );
    },

    /**
     * True if `el` (or an ancestor) carries `data-corgix-internal="MENU-ITEM"`,
     * marking it as part of the Tab Collection Menu. These must never be
     * classified as dropdown selections.
     */
    isTabCollectionMenuItem(el) {
      return !!(
        el.getAttribute('data-corgix-internal') === 'MENU-ITEM' ||
        el.closest('[data-corgix-internal="MENU-ITEM"]')
      );
    },

    /**
     * True if `el` is (or contains) the three-dot / ellipsis icon
     * (`data-icon="ellipsis-h"`).
     */
    isEllipsisIcon(el) {
      if (!el) return false;
      if (el.getAttribute?.('data-icon') === ELLIPSIS_ICON_DATA_ATTR) return true;
      if (el.querySelector?.(`[data-icon="${ELLIPSIS_ICON_DATA_ATTR}"]`)) return true;
      // Walk up a few levels — the click target may be a child of the icon container
      let node = el.parentElement;
      for (let depth = 0; depth < 3 && node && node !== document.body; depth++) {
        if (node.getAttribute?.('data-icon') === ELLIPSIS_ICON_DATA_ATTR) return true;
        if (node.querySelector?.(`[data-icon="${ELLIPSIS_ICON_DATA_ATTR}"]`)) return true;
        node = node.parentElement;
      }
      return false;
    },

    /**
     * True if `el` is (or contains) the binoculars icon
     * (identified by a class name containing the binoculars pattern).
     */
    isBinocularsIcon(el) {
      if (!el) return false;
      const className = typeof el.className === 'string' ? el.className : '';
      if (className.includes(BINOCULARS_ICON_CLASS_PATTERN)) return true;
      if (el.querySelector?.(`[class*="${BINOCULARS_ICON_CLASS_PATTERN}"]`)) return true;
      // Walk up a few levels
      let node = el.parentElement;
      for (let depth = 0; depth < 3 && node && node !== document.body; depth++) {
        const nodeClass = typeof node.className === 'string' ? node.className : '';
        if (nodeClass.includes(BINOCULARS_ICON_CLASS_PATTERN)) return true;
        if (node.querySelector?.(`[class*="${BINOCULARS_ICON_CLASS_PATTERN}"]`)) return true;
        node = node.parentElement;
      }
      return false;
    },

    /**
     * True if `el` sits inside a standard dropdown/listbox/menu, or inside a
     * Tab Collection container without itself being the trigger button.
     * Tab Collection Menu items and navbar items are excluded first, since
     * those are handled as their own special-cased interaction types.
     */
    isInsideVeevaDropdown(el) {
      if (this.isTabCollectionMenuItem(el)) return false;
      if (this.isNavbarItem(el)) return false;

      if (el.closest(STANDARD_DROPDOWN_MEMBER_SELECTOR)) return true;

      const tabCollectionContainer = el.closest('[class*="tabcollection"]');
      if (tabCollectionContainer) {
        const isTriggerButton = !!(
          el.closest('[class*="tabcollection-menu-button"]') ||
          (el.tagName.toLowerCase() === 'button' && (el.getAttribute('aria-label') || '').toLowerCase().includes('tab collection'))
        );
        if (!isTriggerButton) return true;
      }

      return false;
    },

    /**
     * Classifies the dropdown type that `el` is inside and resolves the
     * appropriate label for differentiated KB output generation.
     *
     * Priority order (per spec):
     *  1. aria-label match on the nearest dropdown container / ancestor
     *     → 'vault' | 'tabcollection' | 'userprofile'
     *  2. Class-name match
     *     → 'navbar' | 'userprofile'
     *  3. role="listbox" ancestor → 'listbox' + owning field label
     *  4. input/textarea-linked (hasDropdownInput) → 'input-linked' + field label
     *
     * @param {Element} el - The option/item that was clicked.
     * @returns {{ kind: string, label: string|null, fieldLabel: string|null }|null}
     *   Returns null when `el` is not inside any recognised dropdown container,
     *   so callers can fall back to the existing getDropdownContext() path.
     */
    classifyDropdown(el) {
      if (!el) return null;

      const container = el.closest(DROPDOWN_CONTAINER_SELECTOR);

      // ── Priority 1: aria-label match ─────────────────────────────────────
      // Walk from the nearest container upward to cover deeply-nested layouts.
      let node = container || el;
      for (let depth = 0; depth < MAX_ANCESTOR_SEARCH_DEPTH && node && node !== document.body; depth++) {
        const ariaLabel = (node.getAttribute?.('aria-label') || '').toLowerCase();
        if (ariaLabel.includes('select a vault') || ariaLabel === 'vault selection') {
          return { kind: 'vault', label: 'Vault Selection Dropdown', fieldLabel: null };
        }
        if (ariaLabel.includes('tab collection')) {
          return { kind: 'tabcollection', label: 'Tab Collection Dropdown', fieldLabel: null };
        }
        if (ariaLabel.includes('user profile')) {
          return { kind: 'userprofile', label: 'User Profile Dropdown', fieldLabel: null };
        }
        node = node.parentElement;
      }

      // ── Priority 2: class-name match ─────────────────────────────────────
      if (el.closest('.vv-navbar-link') || el.closest('.vv-navbar-item')) {
        return { kind: 'navbar_link', label: 'navbar dropdown', fieldLabel: null };
      }
      if (el.closest('[class*="navbar-dropdown-menu"], [class*="navbar-tab-menu"], [class*="vv-navbar-dropdown"]')) {
        return { kind: 'navbar', label: 'Navbar Dropdown', fieldLabel: null };
      }
      if (el.closest('[class*="vv-navbar-userprofile-item"]')) {
        return { kind: 'userprofile', label: 'User Profile Dropdown', fieldLabel: null };
      }

      // ── Priority 3: role="listbox" or native <select> ──────────────────────
      const listbox = el.closest('[role="listbox"]') || el.closest('select') || (el.tagName?.toLowerCase() === 'select' ? el : null);
      if (listbox) {
        const fieldLabel = listbox.tagName?.toLowerCase() === 'select'
          ? this.resolveLabel(listbox)
          : this._resolveListboxOwnerLabel(listbox);
        return { kind: 'listbox', label: null, fieldLabel: fieldLabel || null };
      }

      // ── Priority 4: input/textarea-linked dropdown ────────────────────────
      if (container && this.hasDropdownInput(el)) {
        const fieldLabel = this._resolveLinkedInputFieldLabel(el, container);
        return { kind: 'input-linked', label: null, fieldLabel: fieldLabel || null };
      }

      // ── Priority 5: Expanded/hidden state elements ────────────────────────
      let stateNode = el;
      for (let depth = 0; depth < MAX_ANCESTOR_SEARCH_DEPTH && stateNode && stateNode !== document.body; depth++) {
        if (stateNode.hasAttribute('aria-expanded') || stateNode.hasAttribute('aria-hidden')) {
           const ownLabel = 
             stateNode.getAttribute('aria-label') || 
             this._resolveLabelForId(stateNode) || 
             this._resolveAriaLabelledBy(stateNode) || 
             stateNode.getAttribute('title');
             
           if (ownLabel && !TextUtils.isNoisy(ownLabel)) {
             return { kind: 'listbox', label: null, fieldLabel: TextUtils.clean(ownLabel) };
           }
        }
        stateNode = stateNode.parentElement;
      }

      return null;
    },

    /**
     * Resolves the human-readable label of the field that owns `listbox`
     * (checked in order: aria-labelledby → aria-label → aria-controls trigger → nearby DOM label).
     * @param {Element} listbox
     * @returns {string|null}
     */
    _resolveListboxOwnerLabel(listbox) {
      // aria-labelledby on the listbox itself
      const labelledById = listbox.getAttribute('aria-labelledby');
      if (labelledById) {
        const labelEl = document.getElementById(labelledById);
        if (labelEl) {
          const text = TextUtils.clean(labelEl.innerText || labelEl.textContent || '');
          if (text && !TextUtils.isNoisy(text)) return text;
        }
      }

      // aria-label directly on the listbox
      const ownAriaLabel = (listbox.getAttribute('aria-label') || '').trim();
      if (ownAriaLabel && !TextUtils.isNoisy(ownAriaLabel)) return ownAriaLabel;

      // The trigger element that controls this listbox via aria-controls
      if (listbox.id) {
        try {
          const trigger = document.querySelector(`[aria-controls="${CSS.escape(listbox.id)}"]`);
          if (trigger) {
            const text = TextUtils.clean(
              trigger.getAttribute('aria-label') || trigger.getAttribute('title') || trigger.innerText || ''
            );
            if (text && !TextUtils.isNoisy(text)) return text;
          }
        } catch { /* CSS.escape safety net */ }
      }

      // Walk up to find a nearby field label (existing helper)
      return this.findNearbyLabel(listbox);
    },

    /**
     * Resolves the field name for a dropdown that is linked to an input or textarea.
     * Looks inside `container` for the associated input, then falls back to nearby DOM labels.
     * @param {Element} el - The clicked item.
     * @param {Element} container - The dropdown container element.
     * @returns {string|null}
     */
    _resolveLinkedInputFieldLabel(el, container) {
      // Prefer the label of the input/textarea found inside the container
      const input = container.querySelector(
        'input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), textarea'
      );
      if (input) {
        const label = this.resolveLabel(input);
        if (label && !TextUtils.isNoisy(label)) return label;
      }
      // Fallback: nearby label relative to the clicked item or the container
      return this.findNearbyLabel(el) || this.findNearbyLabel(container);
    },

    /**
     * Walks up from `node` to find the nearest interactive ancestor: a Tab
     * Collection trigger, a generically clickable element, or (as a last
     * resort) any ancestor whose title/aria-label/text mentions "Tab
     * Collection" or "User Profile". Returns `null` if none is found within
     * MAX_ANCESTOR_SEARCH_DEPTH levels.
     */
    findInteractiveParent(node) {
      if (!node) return null;

      const tabCollectionButton = node.closest('[class*="tabcollection-menu-button"], [aria-label*="Tab Collection" i]');
      if (tabCollectionButton) return tabCollectionButton;

      const clickableAncestor = node.closest(CLICKABLE_SELECTOR);
      if (clickableAncestor) return clickableAncestor;

      let current = node;
      for (let depth = 0; depth < MAX_ANCESTOR_SEARCH_DEPTH && current && current !== document.body; depth += 1) {
        const title = (current.getAttribute('title') || '').toLowerCase();
        const ariaLabel = (current.getAttribute('aria-label') || '').toLowerCase();
        const className = typeof current.className === 'string' ? current.className : '';

        const mentionsTabCollectionOrProfile =
          title.includes('tab collection') || ariaLabel.includes('tab collection') ||
          title.includes('user profile') || ariaLabel.includes('user profile') ||
          className.includes('tabcollection-menu-button');
        if (mentionsTabCollectionOrProfile) return current;

        const ownText = (current.innerText || current.textContent || '').toLowerCase();
        if (ownText.length < 50 && (ownText.includes('tab collection') || ownText.includes('user profile'))) {
          return current;
        }

        current = current.parentElement;
      }
      return null;
    },
  };

  VR.ElementInspector = ElementInspector;
})();
