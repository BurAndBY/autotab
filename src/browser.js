import { COLORS } from './config.js';
import { isEligibleTab } from './grouping.js';

function compactTab(tab) {
  return { id: tab.id, windowId: tab.windowId, index: tab.index, groupId: tab.groupId, pinned: tab.pinned, url: tab.url, title: tab.title };
}

export async function getWorkspace(api, includeGrouped) {
  const window = await api.windows.getCurrent();
  const tabs = await api.tabs.query({ windowId: window.id });
  return { windowId: window.id, allTabs: tabs.map(compactTab), tabs: tabs.filter(tab => isEligibleTab(tab, includeGrouped)).map(compactTab) };
}

export function validatePlan(groups, snapshot, currentTabs, windowId) {
  const before = new Map(snapshot.map(tab => [tab.id, tab]));
  const current = new Map(currentTabs.map(tab => [tab.id, tab]));
  const seen = new Set();
  if (!groups.length) throw new Error('There are no groups to apply.');
  for (const group of groups) {
    if (!group.name?.trim() || group.name.trim().length > 60 || !group.tabIds.length || !COLORS.includes(group.color)) {
      throw new Error('Each group needs a name, a color, and at least one tab.');
    }
    for (const id of group.tabIds) {
      if (seen.has(id)) throw new Error('A tab cannot belong to more than one group.');
      seen.add(id);
      const original = before.get(id);
      const live = current.get(id);
      if (!original || !live || !isEligibleTab(live, true) || live.windowId !== windowId || live.url !== original.url || live.groupId !== original.groupId) {
        throw new Error('Some tabs changed, closed, or moved since the preview. Find groups again before applying.');
      }
    }
  }
  return [...seen];
}

// All mutations are awaited serially: Chrome grouping changes both group IDs and tab positions.
// A transaction records enough to recover a partial failure and to offer session-scoped undo.
export async function applyGroups(api, groups, workspace, onCheckpoint = async () => {}) {
  const liveTabs = await api.tabs.query({ windowId: workspace.windowId });
  const ids = validatePlan(groups, workspace.tabs, liveTabs, workspace.windowId);
  const originalGroups = await api.tabGroups.query({ windowId: workspace.windowId });
  const transaction = {
    windowId: workspace.windowId,
    before: liveTabs.map(compactTab),
    groupMetadata: originalGroups.map(g => ({ id: g.id, title: g.title, color: g.color, collapsed: g.collapsed })),
    assignments: [],
    createdGroups: [],
    touched: [],
  };
  try {
    // Save before the first mutation so the recovery snapshot survives panel closure.
    await onCheckpoint(transaction);
    for (const group of groups) {
      const groupId = await api.tabs.group({ tabIds: group.tabIds, createProperties: { windowId: workspace.windowId } });
      transaction.createdGroups.push(groupId);
      transaction.touched.push(...group.tabIds);
      transaction.assignments.push(...group.tabIds.map(tabId => ({ tabId, groupId })));
      await onCheckpoint(transaction);
      await api.tabGroups.update(groupId, { title: group.name.trim(), color: group.color, collapsed: false });
    }
    return { transaction, count: ids.length };
  } catch (error) {
    try {
      await undoGrouping(api, transaction, true);
      error.message += ' Applied changes were rolled back.';
      error.rolledBack = true;
    } catch (recoveryError) {
      error.message += ` Some changes may remain. Use Undo last grouping. Recovery: ${recoveryError.message}`;
    }
    error.transaction = transaction;
    throw error;
  }
}

export async function undoGrouping(api, transaction, rollback = false) {
  const live = await api.tabs.query({ windowId: transaction.windowId });
  const current = new Map(live.map(tab => [tab.id, tab]));
  const original = new Map(transaction.before.map(tab => [tab.id, tab]));
  const assigned = new Map(transaction.assignments.map(a => [a.tabId, a.groupId]));
  const safeIds = [...new Set(transaction.touched)].filter(id => {
    const tab = current.get(id);
    return tab && !tab.pinned && tab.url === original.get(id)?.url && (rollback || assigned.get(id) === tab.groupId);
  });
  if (!safeIds.length) return { restored: 0, skipped: transaction.touched.length };

  await api.tabs.ungroup(safeIds);
  // Restore order before reattaching groups: moving grouped tabs can ungroup them.
  // Use unchanged tabs as anchors. Moving to old numeric indexes in ascending
  // order fails when other moved tabs still sit before an excluded tab.
  const safe = new Set(safeIds);
  const order = live.map(tab => tab.id);
  const originalOrder = [...transaction.before].sort((a, b) => a.index - b.index);
  for (let i = 0; i < originalOrder.length; i++) {
    const tab = originalOrder[i];
    if (!safe.has(tab.id)) continue;
    const anchor = originalOrder.slice(i + 1).find(next => !safe.has(next.id) && current.has(next.id));
    const from = order.indexOf(tab.id);
    order.splice(from, 1);
    const index = anchor ? order.indexOf(anchor.id) : order.length;
    order.splice(index, 0, tab.id);
    if (index !== from) await api.tabs.move(tab.id, { windowId: transaction.windowId, index });
  }
  const groups = await api.tabGroups.query({ windowId: transaction.windowId });
  const existing = new Set(groups.map(g => g.id));
  const previous = new Map();
  for (const id of safeIds) {
    const groupId = original.get(id).groupId;
    if (groupId === -1) continue;
    if (!previous.has(groupId)) previous.set(groupId, []);
    previous.get(groupId).push(id);
  }
  const metadataById = new Map(transaction.groupMetadata.map(g => [g.id, g]));
  for (const [oldGroupId, tabIds] of previous) {
    const restoredId = existing.has(oldGroupId)
      ? await api.tabs.group({ tabIds, groupId: oldGroupId })
      : await api.tabs.group({ tabIds, createProperties: { windowId: transaction.windowId } });
    const metadata = metadataById.get(oldGroupId);
    if (metadata) await api.tabGroups.update(restoredId, { title: metadata.title, color: metadata.color, collapsed: metadata.collapsed });
  }
  return { restored: safeIds.length, skipped: new Set(transaction.touched).size - safeIds.length };
}
