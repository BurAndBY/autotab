import test from 'node:test';
import assert from 'node:assert/strict';
import { applyGroups, undoGrouping, validatePlan } from '../src/browser.js';

function tab(id, overrides = {}) {
  return { id, title: `Tab ${id}`, url: `https://example.com/${id}`, index: id - 1, windowId: 1, pinned: false, groupId: -1, ...overrides };
}

function fakeChrome(initial, metadata = []) {
  let tabs = structuredClone(initial);
  let groups = new Map(metadata.map(g => [g.id, { ...g, windowId: 1 }]));
  let nextId = 100;
  const calls = [];
  const cleanup = () => {
    tabs.forEach((t, i) => { t.index = i; });
    for (const id of groups.keys()) if (!tabs.some(t => t.groupId === id)) groups.delete(id);
  };
  return {
    calls,
    state: () => ({ tabs: structuredClone(tabs), groups: [...groups.values()] }),
    change: (id, patch) => Object.assign(tabs.find(t => t.id === id), patch),
    tabs: {
      query: async ({ windowId }) => structuredClone(tabs.filter(t => t.windowId === windowId)),
      group: async ({ tabIds, groupId }) => {
        calls.push(['group', tabIds]);
        if (tabIds.some(id => !tabs.find(t => t.id === id))) throw new Error('Missing tab');
        const id = groupId ?? nextId++;
        if (!groups.has(id)) groups.set(id, { id, title: '', color: 'grey', collapsed: false, windowId: 1 });
        const inGroup = tabs.filter(t => t.groupId === id || tabIds.includes(t.id));
        const start = Math.min(...inGroup.map(t => t.index));
        inGroup.forEach(t => { t.groupId = id; });
        const rest = tabs.filter(t => !inGroup.includes(t));
        rest.splice(start, 0, ...inGroup);
        tabs = rest;
        cleanup();
        return id;
      },
      ungroup: async ids => { calls.push(['ungroup', ids]); tabs.filter(t => ids.includes(t.id)).forEach(t => { t.groupId = -1; }); cleanup(); },
      move: async (id, { index }) => {
        calls.push(['move', id, index]);
        const target = tabs.find(t => t.id === id);
        tabs = tabs.filter(t => t.id !== id);
        tabs.splice(index, 0, target);
        target.groupId = -1;
        cleanup();
      },
    },
    tabGroups: {
      query: async () => structuredClone([...groups.values()]),
      update: async (id, patch) => { calls.push(['update', id]); Object.assign(groups.get(id), patch); },
    },
  };
}

const plan = [
  { name: 'Shopping', color: 'blue', tabIds: [1, 3] },
  { name: 'Учёба', color: 'green', tabIds: [2, 4] },
];

test('apply and undo restore tab membership and order, with a checkpoint before mutations', async () => {
  const tabs = [tab(1), tab(2), tab(3), tab(4), tab(5, { pinned: true })];
  const api = fakeChrome(tabs);
  const checkpoints = [];
  const { transaction, count } = await applyGroups(api, plan, { windowId: 1, tabs }, async t => checkpoints.push(structuredClone(t)));
  assert.equal(count, 4);
  assert.equal(checkpoints[0].touched.length, 0);
  assert.equal(checkpoints.at(-1).touched.length, 4);
  assert.equal(api.state().groups.length, 2);
  const result = await undoGrouping(api, transaction);
  assert.deepEqual(result, { restored: 4, skipped: 0 });
  assert.deepEqual(api.state().tabs.map(t => [t.id, t.groupId]), tabs.map(t => [t.id, t.groupId]));
  assert.equal(api.state().groups.length, 0);
});

test('stale, closed, pinned, regrouped, moved-window, and navigated tabs prevent any mutation', async () => {
  const tabs = [tab(1), tab(2), tab(3), tab(4)];
  for (const patch of [{ pinned: true }, { groupId: 44 }, { windowId: 2 }, { url: 'https://other.test/' }]) {
    const api = fakeChrome(tabs);
    api.change(1, patch);
    await assert.rejects(applyGroups(api, plan, { windowId: 1, tabs }), /changed, closed, or moved/);
    assert.equal(api.calls.length, 0);
  }
  assert.throws(() => validatePlan(plan, tabs, tabs.slice(1), 1), /changed, closed, or moved/);
});

test('duplicate IDs or invalid colors never reach Chrome mutations', () => {
  const tabs = [tab(1), tab(2), tab(3), tab(4)];
  assert.throws(() => validatePlan([plan[0], { ...plan[1], tabIds: [1, 2] }], tabs, tabs, 1), /more than one/);
  assert.throws(() => validatePlan([{ ...plan[0], color: 'neon' }], tabs, tabs, 1), /Each group/);
});

test('a mid-apply failure rolls earlier groups back', async () => {
  const tabs = [tab(1), tab(2), tab(3), tab(4)];
  const api = fakeChrome(tabs);
  api.tabGroups.update = async () => { throw new Error('Simulated failure'); };
  await assert.rejects(applyGroups(api, plan, { windowId: 1, tabs }), /rolled back/);
  assert.deepEqual(api.state().tabs.map(t => [t.id, t.groupId]), tabs.map(t => [t.id, t.groupId]));
});

test('undo recreates removed original groups and preserves their name, color, and collapse state', async () => {
  const tabs = [tab(1, { groupId: 50 }), tab(2, { groupId: 50 }), tab(3), tab(4)];
  const metadata = [{ id: 50, title: 'Старый проект', color: 'purple', collapsed: true }];
  const api = fakeChrome(tabs, metadata);
  const { transaction } = await applyGroups(api, plan, { windowId: 1, tabs });
  await undoGrouping(api, transaction);
  const state = api.state();
  const original = state.groups.find(g => g.title === 'Старый проект');
  assert.ok(original);
  assert.equal(original.color, 'purple');
  assert.equal(original.collapsed, true);
  assert.deepEqual(state.tabs.filter(t => t.groupId === original.id).map(t => t.id), [1, 2]);
});

test('undo skips tabs that the user navigated, pinned, or manually regrouped', async () => {
  const tabs = [tab(1), tab(2), tab(3), tab(4)];
  const api = fakeChrome(tabs);
  const { transaction } = await applyGroups(api, plan, { windowId: 1, tabs });
  api.change(1, { url: 'https://new-site.test/' });
  api.change(2, { pinned: true });
  api.change(3, { groupId: 200 });
  const result = await undoGrouping(api, transaction);
  assert.deepEqual(result, { restored: 1, skipped: 3 });
  assert.equal(api.state().tabs.find(t => t.id === 3).groupId, 200);
});

test('undo restores interleaved plans and excluded tabs across varied group layouts', async () => {
  const tabs = Array.from({ length: 8 }, (_, i) => tab(i + 1));
  let seed = 735;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let iteration = 0; iteration < 60; iteration++) {
    const buckets = [[], [], []];
    tabs.forEach(t => { const bucket = Math.floor(random() * 4); if (bucket < 3) buckets[bucket].push(t.id); });
    const groups = buckets.filter(ids => ids.length).map((tabIds, i) => ({ name: `Topic ${i}`, color: ['blue', 'green', 'purple'][i], tabIds }));
    if (!groups.length) continue;
    const api = fakeChrome(tabs);
    const { transaction } = await applyGroups(api, groups, { windowId: 1, tabs });
    await undoGrouping(api, transaction);
    assert.deepEqual(api.state().tabs.map(t => [t.id, t.groupId]), tabs.map(t => [t.id, t.groupId]), `layout ${iteration}`);
  }
});
