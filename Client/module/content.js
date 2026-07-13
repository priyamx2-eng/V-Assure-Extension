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

    // New detectors — constructed before EventRecorder so they're ready to be wired
    const calendarDetector = new VR.CalendarDetector(state, toast);
    const uploadDetector   = new VR.UploadDetector(state, toast);

    await state.load();
    await VR.SessionMemory.load();

    new VR.EventRecorder(state, toast, contextMenuUI, calendarDetector, uploadDetector);
    new VR.RuntimeMessageHandler(state, toast, panel, uploadDetector).listen();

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
