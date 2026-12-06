import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTopicMessages, parseTopics, topicLimit } from '../src/topics.js';

test('topic discovery deduplicates broad names and always includes a bounded unclear category', () => {
  assert.deepEqual(parseTopics('{"topics":[{"name":"Work","description":"Project work"},{"name":"work"},{"name":"Other"},{"name":"Study"},{"name":"Extra"}]}', 'en', 2), [
    { id: 0, name: 'Work', description: 'Project work' },
    { id: 1, name: 'Study', description: '' },
    { id: 2, name: 'Other', description: 'Unknown or unrelated purpose; insufficient information.' },
  ]);
  assert.ok(topicLimit(10000) <= 9);
  assert.throws(() => parseTopics('not JSON', 'en', 4), /identify useful topics/);
});

test('discovery spans the window and carries language and user context', () => {
  const tabs = Array.from({ length: 200 }, (_, id) => ({ id, title: `Tab ${id}`, site: 'example.test' }));
  const settings = { language: 'ru', guidance: 'Keep my projects separate' };
  const messages = buildTopicMessages(tabs, settings);
  const sample = JSON.parse(messages[1].content.split('\n').at(-1));
  assert.equal(sample.length, 120);
  assert.equal(sample[0].title, 'Tab 0');
  assert.ok(Number(sample.at(-1).title.split(' ')[1]) > 195);
  assert.match(messages[0].content, /русские названия/);
  assert.match(messages[1].content, /Keep my projects separate/);
});
