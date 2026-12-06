import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJsonValues, isEligibleTab, normalizeGroups, tabForModel } from '../src/grouping.js';
import { sanitizeSettings } from '../src/config.js';

test('Russian and English titles are preserved; URL credentials and tracking are not model inputs', () => {
  const tab = tabForModel({ title: 'Клавиатура Ajazz — купить', url: 'https://user:secret@google.com/search?q=Ajazz+купить&utm_source=private#token' }, 4);
  assert.equal(tab.id, 4);
  assert.match(tab.title, /Клавиатура/);
  assert.match(tab.site, /Ajazz купить/);
  assert.doesNotMatch(JSON.stringify(tab), /secret|user:|utm_source|token/);
});

test('eligibility leaves pinned, browser, and already grouped tabs alone by default', () => {
  const tab = { id: 1, url: 'https://ozon.ru', pinned: false, groupId: -1 };
  assert.equal(isEligibleTab(tab), true);
  assert.equal(isEligibleTab({ ...tab, pinned: true }, true), false);
  assert.equal(isEligibleTab({ ...tab, url: 'chrome://settings' }, true), false);
  assert.equal(isEligibleTab({ ...tab, groupId: 3 }), false);
  assert.equal(isEligibleTab({ ...tab, groupId: 3 }, true), true);
  assert.equal(isEligibleTab({ ...tab, url: 'file:///notes.pdf' }, true), true);
});

test('file tabs use their title and filename without a full local directory path', () => {
  assert.deepEqual(tabForModel({ title: 'Geometry practice.pdf', url: 'file:///C:/Users/private/Documents/Geometry%20practice.pdf' }, 2), {
    id: 2, title: 'Geometry practice.pdf', site: 'local file: Geometry practice.pdf',
  });
});

test('extracts complete JSON from fences, preserving Cyrillic and brackets inside strings', () => {
  const raw = '<think>draft [bad]</think>\n```json\n["Покупки [техника]","Учёба"]\n```';
  assert.deepEqual([...extractJsonValues(raw)][0], ['Покупки [техника]', 'Учёба']);
  assert.deepEqual([...extractJsonValues('["incomplete"')], []);
});

test('model IDs are strictly numeric, known, unique, and missing IDs remain visible', () => {
  const result = normalizeGroups([
    { name: ' Покупки ', tabIds: [0, 0, '1', 999, -1] },
    { name: 'покупки', tabIds: [0, 1] },
    { name: 'Учёба', tabIds: [1, 2] },
    { name: '', tabIds: [3] },
  ], [0, 1, 2, 3]);
  assert.deepEqual(result, { groups: [{ name: 'Покупки', tabIds: [0, 1] }, { name: 'Учёба', tabIds: [2] }], missing: [3] });
});

test('stored settings cannot select arbitrary remote models', () => {
  assert.deepEqual(sanitizeSettings({ model: '__proto__', language: 'xx', guidance: 'x'.repeat(900), includeGrouped: 'yes' }), {
    model: 'lfm3-balanced', classifier: 'e5', language: 'en', guidance: 'x'.repeat(600), includeGrouped: false,
  });
});
