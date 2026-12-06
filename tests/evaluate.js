// Generic in-memory model harness. Never save input and never navigate to its URLs.
const $ = id => document.getElementById(id);
let worker;
function handlePrompt(data) {
  if (data.type === 'progress') $('evaluation-status').textContent = `${data.title}: ${data.detail}`;
  else if (data.type === 'diagnostic') $('evaluation-diagnostics').textContent = data.output;
  else if (data.type === 'prompt-result') { $('evaluation-status').textContent = 'Prompt completed.'; $('evaluation-output').textContent = data.output; }
  else if (data.type === 'error') $('evaluation-status').textContent = data.message;
}
$('raw-run').onclick = () => {
  worker?.terminate();
  worker = new Worker('/model.worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => handlePrompt(data);
  worker.postMessage({ type: 'prompt', settings: { model: $('model').value }, prompt: $('raw-prompt').value });
};
function startTask(type = 'group') {
  let tabs;
  try {
    tabs = JSON.parse($('samples').value);
    if (!Array.isArray(tabs) || tabs.some(t => !Number.isInteger(t.id) || typeof t.title !== 'string' || typeof t.site !== 'string')) throw new Error('Expected an array of {id, title, site}.');
  } catch (error) { $('evaluation-status').textContent = error.message; return; }
  worker?.terminate();
  $('evaluation-output').textContent = '';
  $('evaluation-topics').textContent = '';
  $('evaluation-diagnostics').textContent = '';
  $('run').disabled = true;
  $('stop').hidden = false;
  worker = new Worker('/model.worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') $('evaluation-status').textContent = `${data.title}: ${data.detail} ${Number.isFinite(data.percent) ? Math.round(data.percent) + '%' : ''}`;
    else if (data.type === 'diagnostic') $('evaluation-diagnostics').textContent = data.output;
    else if (data.type === 'topics') { $('evaluation-topics').textContent = JSON.stringify(data.topics, null, 2); $('categories').value = JSON.stringify(data.topics, null, 2); }
    else if (data.type === 'categories-ready') { $('evaluation-status').textContent = 'Categories ready. Review the fixed list, then classify.'; $('run').disabled = false; $('stop').hidden = true; }
    else if (data.type === 'result') {
      const byId = new Map(tabs.map(tab => [tab.id, tab.title]));
      $('evaluation-output').textContent = JSON.stringify({ groups: data.groups.map(g => ({ name: g.name, tabs: g.tabIds.map(id => ({ id, title: byId.get(id) })) })), unassigned: data.unassigned.map(id => ({ id, title: byId.get(id) })), decisions: data.decisions }, null, 2);
      $('evaluation-status').textContent = `Finished: ${tabs.length - data.unassigned.length}/${tabs.length} assigned to ${data.groups.length} groups.`;
      $('run').disabled = false;
      $('stop').hidden = true;
    } else if (data.type === 'error') {
      $('evaluation-status').textContent = data.message;
      $('run').disabled = false;
      $('stop').hidden = true;
    }
  };
  worker.onerror = error => { $('evaluation-status').textContent = error.message; $('run').disabled = false; $('stop').hidden = true; };
  let topics;
  if (type === 'classify') {
    try { topics = JSON.parse($('categories').value); }
    catch (error) { $('evaluation-status').textContent = error.message; $('run').disabled = false; $('stop').hidden = true; return; }
  }
  worker.postMessage({ type, tabs, topics, settings: { model: $('model').value, classifier: $('classifier').value, language: $('language').value, guidance: $('context').value } });
}
$('run').onclick = () => startTask('group');
$('discover').onclick = () => startTask('discover');
$('classify').onclick = () => startTask('classify');
$('stop').onclick = () => { worker?.terminate(); $('evaluation-status').textContent = 'Stopped.'; $('run').disabled = false; $('stop').hidden = true; };
