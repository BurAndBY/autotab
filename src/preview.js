import { COLORS } from './config.js';
import { decorateGroups } from './grouping.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createGripIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 10 14');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  for (const cy of [2.5, 7, 11.5]) {
    for (const cx of [2.5, 7.5]) {
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('cx', String(cx));
      dot.setAttribute('cy', String(cy));
      dot.setAttribute('r', '1.15');
      dot.setAttribute('fill', 'currentColor');
      svg.append(dot);
    }
  }
  return svg;
}

function formatTabHost(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return {
      hostname: url.hostname,
      site: url.protocol === 'file:' ? 'Local file' : url.hostname.replace(/^www\./, ''),
    };
  } catch {
    return { hostname: rawUrl, site: '' };
  }
}

export function createPreview({ elements, isBusy }) {
  let groups = [];
  let kept = [];
  let previewTabs = [];
  let previewWorkspace;
  let draggingTabId;
  let sourceGroupKey;

  function clearDragState() {
    draggingTabId = undefined;
    sourceGroupKey = undefined;
    for (const node of elements.preview.querySelectorAll('.dragging, .drag-over')) {
      node.classList.remove('dragging', 'drag-over');
    }
  }

  function attachDropTarget(container, targetKey) {
    container.addEventListener('dragover', event => {
      if (isBusy() || draggingTabId === undefined || sourceGroupKey === targetKey) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      container.classList.add('drag-over');
    });
    container.addEventListener('dragleave', event => {
      if (!container.contains(event.relatedTarget)) container.classList.remove('drag-over');
    });
    container.addEventListener('drop', event => {
      event.preventDefault();
      container.classList.remove('drag-over');
      const tabId = draggingTabId;
      const fromKey = sourceGroupKey;
      clearDragState();
      if (!isBusy() && tabId !== undefined && fromKey !== targetKey) moveTab(tabId, targetKey);
    });
  }

  attachDropTarget(elements.ungrouped, 'kept');

  function updateApply() {
    const nonempty = groups.filter(group => group.tabIds.length);
    elements.apply.disabled = isBusy() || !nonempty.length || nonempty.some(group => !group.name.trim());
    elements.apply.textContent = `Apply ${nonempty.length} ${nonempty.length === 1 ? 'group' : 'groups'}`;
  }

  function moveTab(id, target) {
    groups.forEach(group => { group.tabIds = group.tabIds.filter(tabId => tabId !== id); });
    kept = kept.filter(tabId => tabId !== id);
    if (target === 'kept') kept.push(id);
    else groups.find(group => group.key === target)?.tabIds.push(id);
    render();
  }

  function createTabRow(id, groupKey) {
    const tab = previewTabs[id];
    const { hostname, site } = formatTabHost(tab.url);
    const row = el('div', 'tab-row');
    const info = el('div', 'tab-info');
    const title = el('span', 'tab-title', tab.title || hostname);
    title.title = tab.title || tab.url;
    info.append(title, el('span', 'tab-site', site));

    const move = el('select', 'move-tab');
    move.setAttribute('aria-label', `Move ${tab.title || 'tab'} to group`);
    for (const group of groups) {
      const option = el('option', '', group.name || 'Untitled group');
      option.value = group.key;
      move.append(option);
    }
    const keep = el('option', '', 'Leave as is');
    keep.value = 'kept';
    move.append(keep);
    move.value = groupKey;
    move.addEventListener('change', () => moveTab(id, move.value));

    const handle = el('span', 'tab-handle');
    handle.title = 'Drag to move tab';
    handle.append(createGripIcon());

    row.draggable = true;
    row.addEventListener('dragstart', event => {
      if (isBusy()) { event.preventDefault(); return; }
      draggingTabId = id;
      sourceGroupKey = groupKey;
      row.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(id));
    });
    row.addEventListener('dragend', clearDragState);

    row.append(handle, info, move);
    return row;
  }

  function render() {
    elements.groups.replaceChildren();
    elements.ungroupedTabs.replaceChildren();
    const nonempty = groups.filter(group => group.tabIds.length);
    elements.heading.textContent = `${nonempty.length} suggested ${nonempty.length === 1 ? 'group' : 'groups'}`;

    groups.forEach(group => {
      const card = el('article', `group-card color-${group.color}`);
      const header = el('div', 'group-header');

      const color = el('select', 'group-color');
      color.setAttribute('aria-label', `Color for ${group.name}`);
      for (const value of COLORS) {
        const option = el('option', '', value);
        option.value = value;
        color.append(option);
      }
      color.value = group.color;
      color.addEventListener('change', () => { group.color = color.value; render(); });

      const name = el('input', 'group-name');
      name.value = group.name;
      name.maxLength = 60;
      name.setAttribute('aria-label', 'Group name');
      name.addEventListener('input', () => { group.name = name.value; updateApply(); });
      name.addEventListener('change', render);

      header.append(color, name, el('span', 'group-count', String(group.tabIds.length)));
      card.append(header);
      attachDropTarget(card, group.key);
      group.tabIds.forEach(id => card.append(createTabRow(id, group.key)));
      if (!group.tabIds.length) card.append(el('p', 'empty-group', 'Move a tab here to use this group.'));
      elements.groups.append(card);
    });

    kept.forEach(id => elements.ungroupedTabs.append(createTabRow(id, 'kept')));
    elements.ungrouped.hidden = !kept.length;
    elements.preview.hidden = false;
    updateApply();
  }

  return {
    setSnapshot(workspace) {
      previewTabs = workspace.tabs.slice();
      previewWorkspace = { ...workspace, tabs: previewTabs };
      return previewTabs;
    },
    setResult(rawGroups, unassigned) {
      groups = decorateGroups(rawGroups);
      kept = unassigned;
      render();
      return kept.length;
    },
    addGroup(language) {
      groups.push({
        key: crypto.randomUUID(),
        name: language === 'ru' ? 'Новая группа' : 'New group',
        color: COLORS[groups.length % COLORS.length],
        tabIds: [],
      });
      render();
    },
    clear() {
      groups = [];
      kept = [];
      previewTabs = [];
      previewWorkspace = undefined;
      elements.groups.replaceChildren();
      elements.ungroupedTabs.replaceChildren();
      elements.ungrouped.hidden = true;
      elements.preview.hidden = true;
    },
    getPlan() {
      return {
        plan: groups.filter(group => group.tabIds.length).map(group => ({ ...group, tabIds: group.tabIds.map(id => previewTabs[id].id) })),
        workspace: previewWorkspace,
      };
    },
    isVisible: () => !elements.preview.hidden,
    updateApply,
  };
}
