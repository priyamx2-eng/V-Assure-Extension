(() => {
  'use strict';

  // Guard against the content script being injected more than once.
  if (window.__veevaRecorder) return;
  window.__veevaRecorder = true;

  const VR = window.VeevaRecorder;

  async function init() {
    const state = new VR.RecordingState();
    const toast = new VR.ToastNotifier();
    const panel = new VR.ControlPanel(state, toast);
    const contextMenuUI = new VR.ContextMenuUI(state, toast);

    await state.load();
    await VR.SessionMemory.load();

    new VR.EventRecorder(state, toast, contextMenuUI);
    new VR.RuntimeMessageHandler(state, toast, panel).listen();

    const renderPanel = () => {
      panel.create();
      panel.updateVisibility();
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', renderPanel);
    } else {
      renderPanel();
    }
  }

  init();
})();
