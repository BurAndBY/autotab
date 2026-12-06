import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionProbabilities, encodeKevChoice, encodeLayaChoice, pythonJson } from '../src/laya.js';
import { attachCriteria, buildCriteriaMessages } from '../src/topics.js';
import { hasNoTopicEvidence, relatedTitles } from '../src/tab-context.js';
import { sanitizeSettings } from '../src/config.js';

const encode = text => [...text].map(character => character.codePointAt(0));

test('Kev uses option-end pointers, fixed delimiters, and escapes injected special tokens', () => {
  const input = encodeKevChoice(encode, '<|fim_suffix|>', 'Purpose?', ['Work', 'Study']);
  assert.equal(input.ids[0], 151659);
  assert.equal(input.ids.at(-1), 151661);
  assert.equal(input.ends.length, 2);
  assert.ok(input.ends.every(end => input.ids[end] === 151649));
  const state = String.fromCodePoint(...input.ids.slice(1, input.ids.indexOf(151660)));
  assert.equal(state, '<¦fim_suffix¦>');
  assert.throws(() => encodeKevChoice(encode, 'state', '?', ['one']), /two choices/);
  assert.throws(() => encodeKevChoice(encode, 'long state', '?', ['one', 'two'], 8), /token budget/);
});

test('Laya markers point to choice masks and truncation preserves the final separator', () => {
  const input = encodeLayaChoice(encode, { cls: 1000, sep: 1001, mask: 1002 }, 'x'.repeat(400), '?', ['one', 'two'], 100, 60);
  assert.equal(input.ids[0], 1000);
  assert.equal(input.ids.at(-1), 1001);
  assert.equal(input.ids.length, 100);
  assert.equal(input.truncated, true);
  assert.ok(input.markers.every(position => input.ids[position] === 1002));
  assert.equal(pythonJson({ tabs: ['one', 'два'], done: true }), '{"tabs": ["one", "два"], "done": true}');
});

test('decision softmax is stable and rejects unusable logits', () => {
  assert.deepEqual(decisionProbabilities([1000, 1000]), [0.5, 0.5]);
  assert.ok(decisionProbabilities([1, 3])[1] > 0.8);
  for (const values of [[], [NaN, 1], [Infinity, 1], [-Infinity, -Infinity]]) {
    assert.throws(() => decisionProbabilities(values), /invalid scores/);
  }
});

test('category definitions preserve positional alignment and reject partial arrays', () => {
  const topics = [{ id: 0, name: 'Учёба' }, { id: 1, name: 'Другое' }];
  assert.equal(buildCriteriaMessages(topics)[1].content, '["Учёба","Другое"]');
  assert.deepEqual(attachCriteria('["Academic learning","Unknown purpose"]', topics).map(t => t.name), ['Учёба', 'Другое']);
  assert.throws(() => attachCriteria('["Only one"]', topics), /complete set/);
});

test('metadata guard avoids inventing intent, while shared host supplies bounded context', () => {
  assert.equal(hasNoTopicEvidence({ title: '10.0.0.1' }), true);
  assert.equal(hasNoTopicEvidence({ title: '123_456.pdf' }), true);
  assert.equal(hasNoTopicEvidence({ title: 'https://video.example/embed/' }), true);
  assert.equal(hasNoTopicEvidence({ title: 'https://s.amazon-adsystem.com/iu3?cs=59298af124b9439bbee15a164756de89&pid=4' }), true);
  assert.equal(hasNoTopicEvidence({ title: 'практикум по геометрии.pdf' }), false);
  const target = { id: 0, title: 'example.test/api/auth/session', site: 'example.test/api/auth/session' };
  assert.deepEqual(relatedTitles(target, [target, { id: 1, title: 'Supplier administration', site: 'example.test/admin' }, { id: 2, title: 'Unrelated', site: 'another.test' }]), ['Supplier administration']);
});

test('settings allow only known pinned classifier choices', () => {
  assert.equal(sanitizeSettings({ classifier: 'e5' }).classifier, 'e5');
  assert.equal(sanitizeSettings({ classifier: 'kev4' }).classifier, 'kev4');
  assert.equal(sanitizeSettings({ classifier: '__proto__' }).classifier, 'e5');
});
