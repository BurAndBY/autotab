// The panel, not this short-lived service worker, owns the inference worker.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

