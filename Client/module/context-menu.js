/**
 * Veeva Vault Action Recorder — Context Menu UI
 * ─────────────────────────────────────────────
 * Renders and manages the on-page right-click context menu during an active
 * recording session.
 *
 * The menu is built from a declarative configuration array (`_menuConfig`).
 * To add a new menu item, append an entry to `_menuConfig` — no other code
 * needs to change (Open/Closed Principle).
 *
 * Each item declares: id, label, icon, group, action.
 * Items sharing the same `group` number are rendered together; a visual
 * divider is automatically inserted between groups.
 *
 * Action handlers are private methods of this class, keeping all business
 * logic out of the configuration layer and the render path.
 */
(() => {
  'use strict';
  const VR = window.VeevaRecorder;
  const TextUtils = VR.TextUtils;
  const ElementInspector = VR.ElementInspector;
  const StepFactory = VR.StepFactory;
  const { buildBestSelector, getElementKind } = VR.DomHelpers;
  const { OWN_UI_IDS, CONTEXT_MENU_ACTION_IDS } = VR.Constants;

  class ContextMenuUI {
    /**
     * @param {import('./07-recording-state.js').RecordingState} state
     * @param {import('./08-toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      this.state = state;
      this.toast = toast;
      this.menuEl = null;
      this._lastTargetEl = null;
      this._onDocClick = this._destroy.bind(this);
      this._onScroll  = this._destroy.bind(this);

      // Modal instances — created once, reused across invocations.
      this._validationModal   = new VR.ValidationModal(state, toast);
      this._dynamicValueModal = new VR.DynamicValueModal(toast);

      /**
       * Declarative context-menu configuration.
       *
       * To add a new item: append a new object below. Nothing else changes.
       *
       * Shape: { id: string, label: string, icon: string, group: number, action: Function }
       *   id     — unique identifier (from CONTEXT_MENU_ACTION_IDS)
       *   label  — text shown in the menu
       *   icon   — single character / emoji displayed before the label
       *   group  — integer; items with the same group share a section
       *   action — called with the last right-clicked element
       */
      this._menuConfig = [
        {
          id:     CONTEXT_MENU_ACTION_IDS.VALIDATE,
          label:  'Validate',
          icon:   '\u2726',
          group:  1,
          action: (el) => this._actionValidate(el),
        },
        {
          id:     CONTEXT_MENU_ACTION_IDS.VALIDATE_ELEMENT,
          label:  'Validate Element',
          icon:   '\u2714',
          group:  1,
          action: (el) => this._actionValidateElement(el),
        },
        {
          id:     CONTEXT_MENU_ACTION_IDS.DYNAMIC_PREFIX,
          label:  'Dynamic Value with Prefix',
          icon:   '\u2295',
          group:  2,
          action: () => this._actionDynamicValue('prefix'),
        },
        {
          id:     CONTEXT_MENU_ACTION_IDS.DYNAMIC_SUFFIX,
          label:  'Dynamic Value with Suffix',
          icon:   '\u2295',
          group:  2,
          action: () => this._actionDynamicValue('suffix'),
        },
        {
          id:     CONTEXT_MENU_ACTION_IDS.COPY_SELECTOR,
          label:  'Copy Selector',
          icon:   '\u29C9',
          group:  3,
          action: (el) => this._actionCopySelector(el),
        },
      ];
    }

    /**
     * Records the element that was right-clicked so it can be retrieved
     * when a menu item is activated.
     * @param {Element} el
     */
    setLastTarget(el) {
      this._lastTargetEl = el;
    }

    /**
     * Shows the context menu at (x, y) in viewport coordinates.
     * Any previously open menu is destroyed first.
     * @param {number} x - clientX of the contextmenu event.
     * @param {number} y - clientY of the contextmenu event.
     */
    show(x, y) {
      this._destroy();

      const menu = document.createElement('div');
      menu.id = OWN_UI_IDS.contextMenu;
      menu.style.cssText = [
        `position:fixed;left:${x}px;top:${y}px;z-index:2147483647;`,
        'background:#0d1522;border:1px solid #1e2d3e;border-radius:7px;',
        "padding:4px 0;font-family:'Outfit',sans-serif;color:#e2e8f0;",
        'box-shadow:0 8px 24px rgba(0,0,0,0.55);min-width:230px;',
        'user-select:none;',
      ].join('');

      // Build items from config, inserting dividers between groups.
      let lastGroup = null;
      for (const item of this._menuConfig) {
        if (lastGroup !== null && item.group !== lastGroup) {
          const divider = document.createElement('hr');
          divider.style.cssText = 'border:none;border-top:1px solid #1e2d3e;margin:3px 0;';
          menu.appendChild(divider);
        }
        lastGroup = item.group;
        menu.appendChild(this._buildMenuItem(item));
      }

      document.body.appendChild(menu);
      this.menuEl = menu;

      // Destroy on the next click anywhere or on scroll.
      setTimeout(() => {
        document.addEventListener('click',  this._onDocClick, { once: true, capture: true });
        document.addEventListener('scroll', this._onScroll,   { once: true, capture: true });
      }, 0);
    }

    // ── Private: menu item builder ───────────────────────────────────────

    _buildMenuItem({ label, icon, action }) {
      const item = document.createElement('div');
      item.style.cssText = [
        'padding:8px 14px;font-size:12px;font-weight:600;cursor:pointer;',
        'display:flex;align-items:center;gap:8px;',
        'transition:background 0.1s;',
      ].join('');
      item.innerHTML =
        `<span style="font-size:13px;min-width:14px;text-align:center;">${icon}</span>` +
        `<span>${label}</span>`;
      item.addEventListener('mouseenter', () => { item.style.background = '#111e2e'; });
      item.addEventListener('mouseleave', () => { item.style.background = 'transparent'; });
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._destroy();
        action(this._lastTargetEl);
      });
      return item;
    }

    /** Removes the context menu from the DOM. */
    _destroy() {
      if (this.menuEl) {
        this.menuEl.remove();
        this.menuEl = null;
      }
      document.removeEventListener('click',  this._onDocClick, true);
      document.removeEventListener('scroll', this._onScroll,   true);
    }

    // ── Private: action handlers ─────────────────────────────────────────

    /** Opens the custom-text validation modal for the right-clicked element. */
    _actionValidate(el) {
      if (!el) return;
      this._validationModal.show(el);
    }

    /**
     * Immediately records an element-presence step — no modal required.
     * Resolves the element's visible text and kind from the DOM.
     */
    async _actionValidateElement(el) {
      if (!el) return;

      const label =
        ElementInspector.resolveLabel(el) ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        ElementInspector.findNearbyLabel(el) ||
        el.innerText?.trim()?.substring(0, 60) ||
        'element';

      const elementText =
        TextUtils.clean(el.innerText || el.textContent || label).substring(0, 80) || label;
      const elementKind = getElementKind(el);
      const selector    = buildBestSelector(el);

      const step  = StepFactory.buildElementPresenceStep(label, selector, elementText, elementKind);
      const added = await this.state.addStep(step);
      if (added) this.toast.show(added);
    }

    /** Opens the dynamic value generation modal in prefix or suffix mode. */
    _actionDynamicValue(mode) {
      this._dynamicValueModal.show(mode);
    }

    /** Copies the best CSS selector for the right-clicked element to the clipboard. */
    _actionCopySelector(el) {
      if (!el) return;
      const selector = buildBestSelector(el);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(selector).then(() => {
          this.toast.show({
            step: '—',
            action: 'validation',
            element: { label: `Selector copied: ${selector}`, type: 'validation' },
          });
        });
      }
    }
  }

  VR.ContextMenuUI = ContextMenuUI;
})();
