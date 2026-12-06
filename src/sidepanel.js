import { CLASSIFIERS, DEFAULT_SETTINGS, MODELS, sanitizeSettings } from './config.js';
import { tabForModel } from './grouping.js';
import { applyGroups, getWorkspace, undoGrouping } from './browser.js';
import { createPreview } from './preview.js';

const $ = id => document.getElementById(id);
const api = globalThis.chrome;
const isLocalDev = location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);

let workspace;
let worker;
let undo;
let busy = false;
let hasGpu = false;
let refreshTimer;

const preview = createPreview({
  elements: {
    preview: $('preview'),
    heading: $('preview-heading'),
    groups: $('groups'),
    ungrouped: $('ungrouped'),
    ungroupedTabs: $('ungrouped-tabs'),
    apply: $('apply'),
  },
  isBusy: () => busy,
});

function readSettings() {
  return sanitizeSettings({
    model: $('model').value,
    classifier: $('classifier').value,
    language: $('language').value,
    guidance: $('guidance').value,
    includeGrouped: $('include-grouped').checked,
  });
}

function applySettingsToForm(prefs) {
  $('model').value = prefs.model;
  $('classifier').value = prefs.classifier;
  $('language').value = prefs.language;
  $('guidance').value = prefs.guidance;
  $('include-grouped').checked = prefs.includeGrouped;
  $('model-note').textContent = MODELS[prefs.model].note;
  $('classifier-note').textContent = CLASSIFIERS[prefs.classifier].note;
}

function notify(message, kind = 'info') {
  $('notice').textContent = message;
  $('notice').className = `notice ${kind}`;
  $('notice').hidden = !message;
}

function showSettings(open) {
  $('settings').hidden = !open;
  $('settings-toggle').setAttribute('aria-expanded', String(open));
}

function setBusy(value, canCancel = false) {
  busy = value;
  for (const id of ['model', 'classifier', 'language', 'guidance', 'include-grouped', 'clear-cache', 'discard', 'add-group']) {
    $(id).disabled = value;
  }
  $('organize').disabled = value || !hasGpu || !workspace?.tabs.length;
  $('cancel').hidden = !value || !canCancel;
  $('organize').hidden = value && canCancel;
  $('undo').disabled = value || !undo?.touched?.length;
  preview.updateApply();
  $('groups').inert = value;
  $('ungrouped-tabs').inert = value;
}

function progress({ title, detail, percent }) {
  $('status').hidden = false;
  $('status-title').textContent = title;
  $('status-detail').textContent = detail;
  if (Number.isFinite(percent)) {
    $('progress').value = Math.max(0, Math.min(100, percent));
    $('status-percent').textContent = `${Math.round(percent)}%`;
  } else {
    $('progress').removeAttribute('value');
    $('status-percent').textContent = '';
  }
}

async function refresh() {
  workspace = await getWorkspace(api, $('include-grouped').checked);
  $('tab-count').textContent = `${workspace.tabs.length} ${workspace.tabs.length === 1 ? 'tab' : 'tabs'}`;
  setBusy(busy);
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
}

function friendlyError(message) {
  if (/out of memory|allocation|buffer.*size|device.*lost|memory access/i.test(message)) {
    return 'The GPU ran out of memory or disconnected. Close GPU-heavy apps or choose smaller models in Settings, then retry. No grouping was applied.';
  }
  if (/fetch|network|download|unauthorized|not found|ENOTFOUND/i.test(message)) {
    return `Could not download a model file. Check your connection and access to Hugging Face, then retry. Completed files stay cached. ${message}`;
  }
  return message;
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./model.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') progress(data);
    else if (data.type === 'topics') {
      $('topic-list').textContent = `Categories: ${data.topics.map(topic => topic.name).join(' · ')}`;
      $('topic-list').hidden = false;
    } else if (data.type === 'diagnostic' && isLocalDev) {
      console.debug('Autotab model output:', data.output);
    } else if (data.type === 'ready') {
      $('gpu-status').textContent = `WebGPU · ${data.label} · ${data.dtype.toUpperCase()}`;
    } else if (data.type === 'result') {
      const keptCount = preview.setResult(data.groups, data.unassigned);
      $('status').hidden = true;
      setBusy(false);
      if (keptCount) {
        notify(`${keptCount} ${keptCount === 1 ? 'tab was' : 'tabs were'} not confidently assigned. They will stay as they are; you can move them into a group below.`);
      }
    } else if (data.type === 'error') {
      $('status').hidden = true;
      setBusy(false);
      notify(friendlyError(data.message), 'error');
      stopWorker();
    }
  };
  worker.onerror = event => {
    $('status').hidden = true;
    setBusy(false);
    notify(friendlyError(event.message || 'The model worker stopped unexpectedly.'), 'error');
    stopWorker();
  };
  return worker;
}

$('settings-toggle').addEventListener('click', () => showSettings($('settings').hidden));
$('settings-close').addEventListener('click', () => { showSettings(false); $('settings-toggle').focus(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('settings').hidden) { showSettings(false); $('settings-toggle').focus(); }
});

$('organize').addEventListener('click', async () => {
  notify('');
  showSettings(false);
  preview.clear();
  $('topic-list').hidden = true;
  try {
    await refresh();
    if (!workspace.tabs.length) { notify('No eligible tabs in this window. Open a few web pages, or include existing groups.'); return; }
    const snapshot = preview.setSnapshot(workspace);
    const currentSettings = readSettings();
    await api.storage.local.set({ settings: currentSettings });
    setBusy(true, true);
    progress({ title: 'Preparing local AI', detail: 'Keep this panel open. The first download takes longer.', percent: null });
    getWorker().postMessage({ type: 'group', tabs: snapshot.map(tabForModel), settings: currentSettings });
  } catch (error) {
    $('status').hidden = true;
    setBusy(false);
    notify(error.message, 'error');
  }
});

$('cancel').addEventListener('click', () => {
  stopWorker();
  $('status').hidden = true;
  setBusy(false);
  notify('Stopped. No tabs were changed. Completed model files stay cached.');
});

$('apply').addEventListener('click', async () => {
  notify('');
  setBusy(true);
  const previousUndo = undo;
  try {
    const { plan, workspace: targetWorkspace } = preview.getPlan();
    const { transaction, count } = await applyGroups(api, plan, targetWorkspace, async checkpoint => {
      await api.storage.session.set({ undo: checkpoint });
    });
    undo = transaction;
    preview.clear();
    notify(`${count} tabs organized into ${plan.length} groups. Room to focus.`, 'success');
    await refresh();
  } catch (error) {
    undo = error.transaction && !error.rolledBack ? error.transaction : previousUndo;
    await api.storage.session.set({ undo: undo ?? null }).catch(() => {});
    notify(error.message, 'error');
  } finally {
    setBusy(false);
  }
});

$('undo').addEventListener('click', async () => {
  if (!undo) return;
  setBusy(true);
  notify('');
  try {
    const result = await undoGrouping(api, undo);
    undo = undefined;
    await api.storage.session.remove('undo');
    preview.clear();
    await refresh();
    notify(`Restored ${result.restored} tabs.${result.skipped ? ` Left ${result.skipped} changed, closed, or moved tabs untouched.` : ''}`, 'success');
  } catch (error) {
    notify(`Could not finish undo: ${error.message}`, 'error');
  } finally {
    setBusy(false);
  }
});

$('discard').addEventListener('click', () => { preview.clear(); notify(''); });
$('add-group').addEventListener('click', () => preview.addGroup($('language').value));

for (const id of ['model', 'classifier', 'language', 'guidance', 'include-grouped']) {
  $(id).addEventListener('change', async () => {
    preview.clear();
    const currentSettings = readSettings();
    $('model-note').textContent = MODELS[currentSettings.model].note;
    $('classifier-note').textContent = CLASSIFIERS[currentSettings.classifier].note;
    if (id === 'model' || id === 'classifier') {
      stopWorker();
      $('gpu-status').textContent = hasGpu ? 'WebGPU available' : 'WebGPU unavailable';
    }
    try {
      await api.storage.local.set({ settings: currentSettings });
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  });
}

$('clear-cache').addEventListener('click', async () => {
  setBusy(true);
  try {
    stopWorker();
    await caches.delete('transformers-cache');
    $('gpu-status').textContent = hasGpu ? 'WebGPU available' : 'WebGPU unavailable';
    notify('Downloaded model cache removed. The next grouping will download it again.');
  } catch (error) {
    notify(error.message, 'error');
  } finally {
    setBusy(false);
  }
});

// Refresh only the count while a preview is visible; its source snapshot must stay fixed.
function tabsChanged() {
  clearTimeout(refreshTimer);
  if (busy || preview.isVisible()) return;
  refreshTimer = setTimeout(() => refresh().catch(error => notify(error.message, 'error')), 250);
}

async function init() {
  setBusy(true);
  try {
    if (!api?.tabs || !api?.tabGroups || !api?.storage?.session) {
      throw new Error('Load the dist folder as an unpacked Chrome extension to organize your tabs.');
    }
    const [saved, session] = await Promise.all([api.storage.local.get('settings'), api.storage.session.get('undo')]);
    const fallback = { ...DEFAULT_SETTINGS, language: navigator.languages.some(l => l.startsWith('ru')) ? 'ru' : 'en' };
    applySettingsToForm(sanitizeSettings(saved.settings ?? fallback));
    undo = session.undo;
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    hasGpu = !!adapter;
    $('gpu-status').textContent = hasGpu ? 'WebGPU available' : 'WebGPU unavailable';
    if (!hasGpu) notify('WebGPU is unavailable. Enable Chrome hardware acceleration and use a supported GPU.', 'error');
    await refresh();
    for (const event of [api.tabs.onCreated, api.tabs.onRemoved, api.tabs.onUpdated, api.tabs.onAttached, api.tabs.onDetached]) {
      event.addListener(tabsChanged);
    }
  } catch (error) {
    notify(error.message, 'error');
  } finally {
    setBusy(false);
  }
}

init();
