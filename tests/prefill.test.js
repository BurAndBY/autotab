import test from 'node:test';
import assert from 'node:assert/strict';
import { prefillInChunks } from '../src/prefill.js';

function tensor(length, start = 0) {
  return { dims: [1, length], start, slice: (_, [from, to]) => tensor(to - from, start + from) };
}

test('LFM prefill never exceeds 256 tokens and reserves the final token for generation', async () => {
  for (const length of [1, 2, 255, 256, 257, 512, 513, 1200]) {
    const seen = [];
    const cache = { update: entries => { cache.entries = entries; } };
    let disposed = 0;
    const model = { forward: async inputs => {
      seen.push([inputs.input_ids.start, inputs.input_ids.dims[1], inputs.attention_mask.dims[1]]);
      assert.equal(inputs.past_key_values, cache);
      return { 'present.2.key': {}, 'present.2.value': {}, 'present_conv.0': {}, logits: { location: 'gpu-buffer', dispose: async () => { disposed++; } } };
    } };
    await prefillInChunks(model, { input_ids: tensor(length), attention_mask: tensor(length) }, cache, 256);
    assert.equal(seen.reduce((sum, [, size]) => sum + size, 0), length - 1);
    assert.ok(seen.every(([start, size, mask]) => size <= 256 && mask === start + size));
    assert.equal(disposed, seen.length);
    if (length > 1) assert.deepEqual(Object.keys(cache.entries), ['past_key_values.2.key', 'past_key_values.2.value', 'past_conv.0']);
  }
});
