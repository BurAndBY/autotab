export const MODELS = Object.freeze({
  'lfm3-balanced': {
    id: 'LiquidAI/LFM3-1.7B-ONNX',
    revision: '57c125dfa29f2d39157e280b1d1f7480b8736d8d',
    label: 'LFM3 1.7B',
    note: 'About 1.4 GB once. Russian supported. Requires GPU FP16 support.',
    dtype: 'q4f16',
    prefillChunkSize: 256,
  },
  'qwen35-small': {
    id: 'onnx-community/Qwen3.5-0.8B-ONNX-OPT',
    revision: '9a4c21d8f724176b0a7edaaed36303044451886e',
    label: 'Qwen3.5 0.8B',
    dtype: 'q4',
    note: 'About 650 MB once. Cached on this device.',
  },
  'qwen35-quality': {
    id: 'onnx-community/Qwen3.5-2B-ONNX-OPT',
    revision: 'ed446636739bf426e73c5a00714fd8e010d36c21',
    label: 'Qwen3.5 2B',
    dtype: 'q4',
    note: 'About 1.6 GB once. Needs more GPU memory.',
  },
});

export const COLORS = ['blue', 'green', 'purple', 'orange', 'cyan', 'pink', 'yellow', 'red', 'grey'];
export const CLASSIFIERS = Object.freeze({
  e5: {
    id: 'Xenova/multilingual-e5-small',
    revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
    family: 'e5',
    label: 'Multilingual E5 · Fast cluster',
    note: 'About 120 MB on CPU/WASM. Clusters tabs in one pass, then names each folder with the category model.',
  },
  kev4: {
    id: 'onnx-community/kev-4b-ONNX',
    revision: '195bdf73096df2bca7150223c9279af7893163c4',
    family: 'kev',
    modelFileName: 'model',
    dtypes: { fp16: 'q4f16', fallback: 'q4' },
    label: 'OpenJev / Kev 4B',
    note: 'About 2.3 GB. Assigns every tab to discovered categories; needs more GPU memory. English-trained, so review the preview.',
  },
  kev: {
    id: 'onnx-community/kev-0.6b-ONNX',
    revision: '5a827091b3d58fe4fdfc02a5a5b2ce364047d678',
    family: 'kev',
    modelFileName: 'model',
    dtypes: { fp16: 'q4f16', fallback: 'q4' },
    label: 'OpenJev / Kev 0.6B',
    note: 'Experimental lightweight option, about 340 MB. Lower grouping accuracy in mixed Russian/English tests.',
  },
  laya: {
    id: 'killkli/open-jev-laya-multilingual-onnx',
    revision: '643219b2b3a112ff1c40fb1143f050aa871f76f7',
    family: 'laya',
    modelFileName: 'laya',
    dtypes: { fp16: 'fp16', fallback: 'fp32' },
    label: 'OpenJev / Laya multilingual',
    note: 'Experimental. About 650 MB with FP16; Russian input is used directly.',
  },
});
export const DEFAULT_SETTINGS = Object.freeze({
  model: 'lfm3-balanced', classifier: 'e5', language: 'en', guidance: '', includeGrouped: false,
});

export function sanitizeSettings(value = {}) {
  return {
    model: Object.hasOwn(MODELS, value.model) ? value.model : DEFAULT_SETTINGS.model,
    classifier: Object.hasOwn(CLASSIFIERS, value.classifier) ? value.classifier : DEFAULT_SETTINGS.classifier,
    language: value.language === 'ru' ? 'ru' : 'en',
    guidance: typeof value.guidance === 'string' ? value.guidance.trim().slice(0, 600) : '',
    includeGrouped: value.includeGrouped === true,
  };
}
