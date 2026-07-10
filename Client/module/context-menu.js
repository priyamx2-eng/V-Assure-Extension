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
  const { OWN_UI_IDS, CONTEXT_MENU_ACTION_IDS } = VR.Constants;

  class ContextMenuUI {
    /**
     * @param {import('./recording-state.js').RecordingState} state
     * @param {import('./toast-notifier.js').ToastNotifier} toast
     */
    constructor(state, toast) {
      this.state = state;
      this.toast = toast;
      this.menuEl = null;
      this._lastTargetEl = null;
      this._onDocClick = this._destroy.bind(this);
      this._onScroll = this._destroy.bind(this);

      // Modal instances — created once, reused across invocations.
      this._manualVerifyModal    = new VR.ManualVerifyModal(state, toast);
      this._randomGeneratorModal = new VR.RandomGeneratorModal(state, toast);
      this._storeFromUIModal     = new VR.StoreFromUIModal(state, toast);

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
          id: CONTEXT_MENU_ACTION_IDS.VALIDATE,
          label: 'Verify',
          icon: '\u2726',
          group: 1,
          action: () => this._actionVerify(),
        },
        {
          id: CONTEXT_MENU_ACTION_IDS.RANDOM_STRING,
          label: 'Generate Random String',
          icon: '🔤',
          group: 2,
          action: () => this._actionRandomGenerate('string'),
        },
        {
          id: CONTEXT_MENU_ACTION_IDS.RANDOM_NUMBER,
          label: 'Generate Random Number',
          icon: '🔢',
          group: 2,
          action: () => this._actionRandomGenerate('number'),
        },
        {
          id: CONTEXT_MENU_ACTION_IDS.STORE_FROM_UI,
          label: 'Store Value from UI',
          icon: '📥',
          group: 3,
          action: () => this._actionStoreFromUI(),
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
        document.addEventListener('click', this._onDocClick, { once: true, capture: true });
        document.addEventListener('scroll', this._onScroll, { once: true, capture: true });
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
      document.removeEventListener('click', this._onDocClick, true);
      document.removeEventListener('scroll', this._onScroll, true);
    }

    // ── Private: action handlers ─────────────────────────────────────────

    /**
     * Opens the manual verification modal.
     * No element target is required — the user types the full statement.
     */
    _actionVerify() {
      this._manualVerifyModal.show();
    }

    /**
     * Opens the random value generator modal.
     * @param {'string'|'number'} mode
     */
    _actionRandomGenerate(mode) {
      this._randomGeneratorModal.show(mode);
    }

    /**
     * Opens the Store-from-UI modal for the last right-clicked element.
     * Captures the element's visible text/value and prompts for a variable name.
     */
    _actionStoreFromUI() {
      if (this._lastTargetEl) {
        this._storeFromUIModal.show(this._lastTargetEl);
      }
    }
  }

  VR.ContextMenuUI = ContextMenuUI;
})();
