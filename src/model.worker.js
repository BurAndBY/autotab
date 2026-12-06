import { AutoModelForCausalLM, AutoTokenizer, DynamicCache, env, pipeline, PreTrainedModel, Tensor, TextStreamer } from '@huggingface/transformers';
import { CLASSIFIERS, MODELS } from './config.js';
import { normalizeGroups } from './grouping.js';
import { prefillInChunks } from './prefill.js';
import { attachCriteria, buildCriteriaMessages, buildTopicMessages, parseTopics, topicLimit } from './topics.js';
import { buildClusterNameMessages, cleanClusterName, clusterTabEmbeddings, fallbackClusterName } from './cluster.js';
import { decisionProbabilities, encodeKevChoice, encodeLayaChoice } from './laya.js';
import { hasNoTopicEvidence, relatedTitles } from './tab-context.js';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = false;
// Chrome MV3 must load all executable code and WASM from the extension package.
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL('./ort/ort-wasm-simd-threaded.asyncify.mjs', import.meta.url).href,
  wasm: new URL('./ort/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href,
};
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

let loaded;
let classifier;
let embedder;
let busy = false;
const send = (type, data = {}) => self.postMessage({ type, ...data });
const development = self.location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(self.location.hostname);
const i64 = (values, dims) => new Tensor('int64', BigInt64Array.from(values, BigInt), dims);

async function requireGpuAdapter() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU is unavailable. Enable hardware acceleration and use an up-to-date Chrome with a supported GPU.');
  return adapter;
}

async function disposeModel(runtime, ignoreErrors = false) {
  if (!runtime) return;
  try { await (runtime.model ? runtime.model.dispose() : runtime.dispose?.()); }
  catch (error) { if (!ignoreErrors) throw error; }
}

async function disposeAll(ignoreErrors = false) {
  await disposeModel(loaded, ignoreErrors);
  loaded = null;
  await disposeModel(classifier, ignoreErrors);
  classifier = null;
  await disposeModel(embedder, ignoreErrors);
  embedder = null;
}

async function loadModel(key) {
  await disposeModel(classifier);
  classifier = null;
  await disposeModel(embedder);
  embedder = null;
  if (loaded?.key === key) return loaded;
  await disposeModel(loaded);
  loaded = null;

  const spec = MODELS[key];
  if (!spec) throw new Error('Unknown model. Choose a model in settings.');
  const adapter = await requireGpuAdapter();
  const dtype = spec.dtype;
  if (dtype === 'q4f16' && !adapter.features.has('shader-f16')) {
    throw new Error(`${spec.label} requires WebGPU shader-f16 support. Try a Qwen compatibility model on this GPU.`);
  }

  send('progress', { title: `Loading ${spec.label}`, detail: `Preparing ${dtype.toUpperCase()} weights on your GPU…`, percent: null });
  const options = {
    revision: spec.revision,
    progress_callback: progress => {
      if (progress.status === 'progress_total') {
        send('progress', { title: `Loading ${spec.label}`, detail: 'Downloading and caching model files. This is needed once.', percent: progress.progress ?? null });
      } else if (progress.status === 'initiate') {
        send('progress', { title: `Loading ${spec.label}`, detail: `Opening ${progress.file ?? 'model files'}…`, percent: null });
      }
    },
  };
  const tokenizer = await AutoTokenizer.from_pretrained(spec.id, options);
  // AutoModelForCausalLM deliberately loads only embeddings + decoder, no vision encoder.
  const model = await AutoModelForCausalLM.from_pretrained(spec.id, { ...options, device: 'webgpu', dtype });
  if (spec.prefillChunkSize) {
    // Liquid's graph uses logits_to_keep, while Transformers.js handles the
    // alternative name num_logits_to_keep. Supply the graph's scalar explicitly.
    const forward = model.forward.bind(model);
    const metadata = model.sessions.model.inputMetadata.find(input => input.name === 'logits_to_keep');
    const keep = new Tensor('int64', [1n], metadata?.shape?.length ? [1] : []);
    model.forward = inputs => forward({ ...inputs, logits_to_keep: keep });
  }
  loaded = { key, tokenizer, model, spec };
  send('ready', { label: spec.label, dtype });
  return loaded;
}

async function generateText(runtime, messages, maxTokens, overrides = {}) {
  const inputs = runtime.tokenizer.apply_chat_template(messages, {
    tokenize: true, return_dict: true, add_generation_prompt: true, enable_thinking: false,
  });
  const promptLength = inputs.input_ids.dims.at(-1);
  let tokens = 0;
  let partial = '';
  let cache;
  try {
    if (runtime.spec.prefillChunkSize) {
      cache = new DynamicCache();
      await prefillInChunks(runtime.model, inputs, cache, runtime.spec.prefillChunkSize);
    }
    const outputs = await runtime.model.generate({
      ...inputs,
      ...(cache ? { past_key_values: cache } : {}),
      max_new_tokens: maxTokens,
      do_sample: true,
      temperature: 0.3,
      top_p: 0.95,
      top_k: 20,
      no_repeat_ngram_size: 20,
      ...overrides,
      streamer: new TextStreamer(runtime.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: text => {
          partial += text;
          if (++tokens % 12 === 0) {
            send('heartbeat');
            if (development) send('diagnostic', { output: partial });
          }
        },
      }),
    });
    const output = runtime.tokenizer.batch_decode(outputs.slice(null, [promptLength, null]), { skip_special_tokens: true })[0];
    // Diagnostics are restricted to the local development fixture, never extension pages.
    if (development) send('diagnostic', { output });
    return output;
  } finally {
    await cache?.dispose();
  }
}

async function loadEmbedder() {
  if (embedder) return embedder;
  await disposeAll();
  const spec = CLASSIFIERS.e5;
  send('progress', { title: `Loading ${spec.label}`, detail: 'Downloading and caching the lightweight embedding model (~120 MB once)…', percent: null });
  embedder = await pipeline('feature-extraction', spec.id, {
    revision: spec.revision,
    device: 'wasm',
    dtype: 'q8',
    progress_callback: progress => {
      if (progress.status === 'progress_total') {
        send('progress', { title: `Loading ${spec.label}`, detail: 'Downloading and caching the embedding model…', percent: progress.progress ?? null });
      }
    },
  });
  send('ready', { label: spec.label, dtype: 'q8' });
  return embedder;
}

async function clusterAndNameTabs(tabs, settings) {
  const cleanTabs = tabs.filter(tab => !hasNoTopicEvidence(tab));
  const byId = new Map(tabs.map(tab => [tab.id, tab]));
  if (cleanTabs.length < 2) {
    throw new Error('Not enough readable tabs to form groups. Open a few more web pages and retry.');
  }

  const extractor = await loadEmbedder();
  send('progress', { title: 'Clustering tabs', detail: `Embedding ${cleanTabs.length} tabs in one pass…`, percent: null });
  const output = await extractor(cleanTabs.map(tab => `passage: ${tab.title} (${tab.site})`), { pooling: 'mean', normalize: true });
  const dim = output.dims[1];
  const rawVectors = Array.from({ length: cleanTabs.length }, (_, index) =>
    Array.from(output.data.slice(index * dim, (index + 1) * dim))
  );
  const { clusters } = clusterTabEmbeddings(cleanTabs, rawVectors);
  if (!clusters.length) {
    throw new Error('These tabs look unrelated. Add optional project context in Settings or try OpenJev / Kev 4B.');
  }

  const runtime = await loadModel(settings.model);
  const namedGroups = [];
  const topics = [];
  for (let index = 0; index < clusters.length; index++) {
    const ids = clusters[index];
    const clusterTabs = ids.map(id => byId.get(id));
    send('progress', {
      title: `Naming folders · ${index + 1}/${clusters.length}`,
      detail: 'Creating concise folder names for each tab cluster…',
      percent: 100 * index / clusters.length,
    });
    const rawName = await generateText(runtime, buildClusterNameMessages(clusterTabs, settings), 18, { do_sample: false });
    const name = cleanClusterName(rawName, fallbackClusterName(clusterTabs, settings.language));
    namedGroups.push({ name, tabIds: ids });
    topics.push({ id: index, name, description: '' });
  }

  send('topics', { topics });
  const normalized = normalizeGroups(namedGroups, tabs.map(tab => tab.id));
  if (!normalized.groups.length) {
    throw new Error('The model could not produce a usable plan. Add optional project context and retry.');
  }
  return { groups: normalized.groups, unassigned: normalized.missing, decisions: [] };
}

async function loadClassifier(key = 'kev4') {
  if (classifier?.key === key) return classifier;
  await disposeAll();

  const spec = CLASSIFIERS[key];
  if (!spec || spec.family === 'e5') throw new Error('Unknown classifier. Choose a classifier in settings.');
  const adapter = await requireGpuAdapter();
  const dtype = adapter.features.has('shader-f16') ? spec.dtypes.fp16 : spec.dtypes.fallback;

  send('progress', { title: `Loading ${spec.label}`, detail: 'Loading the separate decision classifier. Category generation is finished.', percent: null });
  const options = {
    revision: spec.revision,
    progress_callback: progress => {
      if (progress.status === 'progress_total') {
        send('progress', { title: `Loading ${spec.label}`, detail: 'Downloading and caching the decision model.', percent: progress.progress });
      }
    },
  };
  const tokenizer = await AutoTokenizer.from_pretrained(spec.id, options);
  const model = await PreTrainedModel.from_pretrained(spec.id, {
    ...options,
    device: 'webgpu',
    dtype,
    model_file_name: spec.modelFileName,
    session_options: { graphOptimizationLevel: 'basic' },
  });
  const encode = text => tokenizer.encode(text, { add_special_tokens: false });
  const tokenId = token => {
    const ids = encode(token);
    if (ids.length !== 1) throw new Error(`Invalid classifier special token ${token}`);
    return ids[0];
  };
  classifier = {
    key,
    family: spec.family,
    tokenizer,
    model,
    encode,
    special: spec.family === 'laya' ? { cls: tokenId('<bos>'), sep: tokenId('<eos>'), mask: tokenId('<mask>') } : null,
  };
  send('ready', { label: spec.label, dtype });
  return classifier;
}

async function classifyTab(runtime, tab, settings, topics, allTabs) {
  const companions = relatedTitles(tab, allTabs);
  const state = `${settings.guidance ? `User context: ${settings.guidance}\n` : ''}Title: ${tab.title}\nURL: ${tab.site}${companions.length ? `\nRelated open-tab titles (context, not the target): ${companions.join(' | ')}` : ''}`;
  const options = topics.map(topic => topic.description ? `${topic.name}: ${topic.description}` : topic.name);
  const question = 'Which category best describes the purpose of the target browser tab? Use related titles as context, not as targets. Classify by user activity, not by website or page type.';
  const input = runtime.family === 'laya'
    ? encodeLayaChoice(runtime.encode, runtime.special, state, question, options)
    : encodeKevChoice(runtime.encode, state, question, options);

  const output = await runtime.model({
    input_ids: i64(input.ids, [1, input.ids.length]),
    attention_mask: i64(input.ids.map(() => 1), [1, input.ids.length]),
    ...(runtime.family === 'laya' ? {
      marker_pos: i64(input.markers, [1, input.markers.length]),
      marker_mask: new Tensor('bool', new Uint8Array(input.markers.length).fill(1), [1, input.markers.length]),
      qtype: i64([0], [1]),
    } : {}),
  });
  const scores = Array.from(output.logits.to('float32').data);
  const probabilities = decisionProbabilities(runtime.family === 'laya' ? scores.slice(0, topics.length) : input.ends.map(end => scores[end]));
  const index = probabilities.indexOf(Math.max(...probabilities));
  for (const tensor of Object.values(output)) if (tensor.location === 'gpu-buffer') await tensor.dispose();
  return { topic: topics[index], probabilities, score: probabilities[index], truncated: input.truncated };
}

async function discoverTopics(tabs, settings) {
  const runtime = await loadModel(settings.model);
  send('progress', { title: 'Finding shared topics', detail: `Reading the whole window before assigning ${tabs.length} tabs…`, percent: null });
  const rawTopics = parseTopics(await generateText(runtime, buildTopicMessages(tabs, settings), 300), settings.language, topicLimit(tabs.length));
  send('progress', { title: 'Defining categories', detail: 'Preparing clear meanings for the fixed-choice classifier…', percent: null });
  return attachCriteria(await generateText(runtime, buildCriteriaMessages(rawTopics), 350), rawTopics);
}

async function classifyTabs(tabs, topics, settings) {
  const decisionModel = await loadClassifier(settings.classifier ?? 'kev4');
  const collected = [];
  const decisions = [];
  const unknown = topics.at(-1);
  const candidates = topics.slice(0, -1);

  for (let index = 0; index < tabs.length; index++) {
    const tab = tabs[index];
    send('progress', { title: `Assigning topics · ${index + 1}/${tabs.length}`, detail: 'Choosing between the same shared topics for each tab…', percent: 100 * index / tabs.length });
    if (hasNoTopicEvidence(tab)) {
      collected.push({ name: unknown.name, tabIds: [tab.id] });
      decisions.push({ id: tab.id, topicId: unknown.id, score: null, reason: 'insufficient-metadata' });
      continue;
    }
    if (topics.length === 2) {
      collected.push({ name: topics[0].name, tabIds: [tab.id] });
      decisions.push({ id: tab.id, topicId: topics[0].id, score: null, reason: 'single-category' });
      continue;
    }
    const decision = await classifyTab(decisionModel, tab, settings, candidates, tabs);
    collected.push({ name: decision.topic.name, tabIds: [tab.id] });
    decisions.push({ id: tab.id, topicId: decision.topic.id, score: decision.score, probabilities: decision.probabilities, truncated: decision.truncated });
  }

  const normalized = normalizeGroups(collected, tabs.map(t => t.id));
  if (!normalized.groups.length) throw new Error('The model could not produce a usable plan. Try the 2B model and add your project names. No tabs were changed.');
  return { groups: normalized.groups, unassigned: normalized.missing, decisions };
}

self.onmessage = async ({ data }) => {
  const promptTest = development && data.type === 'prompt';
  const stages = ['group', 'discover', 'classify'];
  if ((!stages.includes(data.type) && !promptTest) || busy) return;
  busy = true;
  try {
    const { tabs, settings } = data;
    if (!promptTest && (!Array.isArray(tabs) || !tabs.length)) throw new Error('No tabs to organize.');
    if (promptTest) {
      const runtime = await loadModel(settings.model);
      const output = await generateText(runtime, [{ role: 'system', content: 'You are a helpful assistant. Follow the user request.' }, { role: 'user', content: String(data.prompt).slice(0, 2000) }], 200);
      send('prompt-result', { output });
      return;
    }
    if (data.type === 'group' && (settings.classifier ?? 'e5') === 'e5') {
      send('result', await clusterAndNameTabs(tabs, settings));
      return;
    }
    const topics = data.type === 'classify'
      ? parseTopics(JSON.stringify(data.topics), settings.language, 12)
      : await discoverTopics(tabs, settings);
    send('topics', { topics });
    if (data.type === 'discover') {
      send('categories-ready', { topics });
      return;
    }
    send('result', await classifyTabs(tabs, topics, settings));
  } catch (error) {
    send('error', { message: error.message || String(error) });
    await disposeAll(true);
  } finally {
    busy = false;
  }
};
