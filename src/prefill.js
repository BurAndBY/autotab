// LFM3's published WebGPU graph requires prompt chunks of at most 256 tokens.
// Keep this separate from sampling: no tokens are generated during prefill.
export async function prefillInChunks(model, inputs, cache, chunkSize) {
  const length = inputs.input_ids.dims.at(-1);
  for (let start = 0; start < length - 1; start += chunkSize) {
    const end = Math.min(start + chunkSize, length - 1);
    const outputs = await model.forward({
      input_ids: inputs.input_ids.slice(null, [start, end]),
      attention_mask: inputs.attention_mask.slice(null, [0, end]),
      past_key_values: cache,
    });
    const entries = {};
    for (const [name, tensor] of Object.entries(outputs)) {
      if (name.startsWith('present')) {
        const key = name.replace('present_conv', 'past_conv').replace('present_ssm', 'past_ssm').replace('present_recurrent', 'past_recurrent').replace('present', 'past_key_values');
        entries[key] = tensor;
      } else if (tensor.location === 'gpu-buffer') await tensor.dispose();
    }
    cache.update(entries);
  }
}
