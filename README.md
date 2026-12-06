# Autotab

Chrome Manifest V3 extension for local tab grouping with **WebGPU**. A generative model names a shared category list first. A separate OpenJev-compatible decision model then assigns tabs to that fixed list. Review and edit the preview before applying native Chrome groups.

The interface is compact, with settings behind the top-right gear. Russian and English titles can be processed; category names can be generated in either language. No Qwen2.5, cloud inference, account, or API key is used.

## Load in Chrome

The built extension is in `dist`. To rebuild, install Node.js 22 or newer:

```sh
npm ci
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this project's **dist** directory.
3. Click the Autotab toolbar icon to open its side panel.
4. Open **Settings** to choose models, group-name language, and optional project context.
5. Click **Find my groups**. Keep the panel open during downloading and inference.
6. Review the result. Rename, recolor, move tabs, or choose **Leave as is**, then click **Apply groups**.

After source changes, rebuild and reload the extension on `chrome://extensions`.

## Inference pipeline

By default (**Multilingual E5 · Fast cluster**), grouping runs in two lightweight local stages:

1. **Embed and cluster:** `multilingual-e5-small` (~120 MB, WASM/CPU) embeds readable tabs in a single batched pass. Embeddings are mean-centered to remove anisotropy, boosted slightly for shared rare project keywords and local PDFs, and grouped with adaptive z-score agglomerative clustering. Opaque tabs (bare IPs, unnamed embeds, ad/tracking URLs, numeric-only PDFs) and unrelated one-offs stay in **Leave as they are** instead of being forced into a group.
2. **Name each folder:** the embedder is disposed, and the selected WebGPU language model (`LFM3 1.7B` or `Qwen3.5`) writes a concise 1–3 word folder name for each cluster in the chosen language (`en` or `ru`). Clusters that receive the same name merge automatically.

Alternatively, you can select an **OpenJev** decision classifier (**Kev 4B**, **Kev 0.6B**, or **Laya multilingual**) in Settings to run the category-discovery → per-tab decision pipeline.

This uses **open local models** only (never TypeSafe's hosted proprietary Jev API or any cloud inference). Review and edit the preview (rename, recolor, drag-and-drop or move tabs) before applying.

## Models

The default preset uses **Multilingual E5 (~120 MB) + LFM3 1.7B (~1.4 GB)** — roughly **1.5 GB** total (down from ~3.7 GB with Kev 4B), or ~770 MB with Qwen3.5 0.8B.

| Stage | Model | Approximate weights | Notes |
| --- | --- | --- | --- |
| Clustering, default | Multilingual E5 small | 120 MB | Runs on CPU/WASM (`q8`) in one batched pass; no GPU VRAM needed. |
| Naming / Discovery, default | LFM3 1.7B | 1.4 GB | Russian is listed by the publisher. Q4/FP16; requires WebGPU shader-f16. |
| Naming / Discovery, alternative | Qwen3.5 0.8B | 650 MB | Lightweight compatibility option (no shader-f16 required). |
| Naming / Discovery, alternative | Qwen3.5 2B | 1.6 GB | Experimental, larger WebGPU model. |
| Classification, optional | OpenJev / Kev 4B | 2.3 GB | Per-tab decision classifier; English-trained. |
| Classification, experimental | OpenJev / Kev 0.6B | 340 MB | Low memory/latency decision classifier. |
| Classification, experimental | OpenJev / Laya multilingual | 650 MB FP16 | Multilingual decision classifier. FP32 fallback roughly doubles weight size. |

The default pair downloads roughly **3.7 GB** plus tokenizer/runtime files once. Download sizes are not GPU-memory estimates. Models run sequentially to reduce peak memory; inference also needs temporary tensors and model state. Closing the panel or clicking **Stop** terminates inference. Completed model files stay cached; an incomplete individual file may restart.

Exact IDs, quantization modes, and immutable revisions are pinned in `src/config.js` and `src/laya.js`. Dependencies are pinned in `package-lock.json`. LFM3 prefill is chunked to at most 256 tokens for its WebGPU graph. Kev option-end pointers and Laya masked-choice tensors use their actual decision protocols.

Sources: [LFM3 ONNX](https://huggingface.co/LiquidAI/LFM3-1.7B-ONNX), [Kev 4B ONNX](https://huggingface.co/onnx-community/kev-4b-ONNX), [Kev 0.6B ONNX](https://huggingface.co/onnx-community/kev-0.6b-ONNX), [Laya ONNX](https://huggingface.co/killkli/open-jev-laya-multilingual-onnx), [OpenJev](https://github.com/nico-martin/open-jev), [Transformers.js](https://huggingface.co/docs/transformers.js), [Chrome tab groups](https://developer.chrome.com/docs/extensions/reference/api/tabGroups).

## Tab behavior and undo

- Current window only. HTTP(S) and local file tabs are eligible. File contents are never read; file inputs include only title and filename, without local directory paths.
- Pinned tabs and browser-internal pages stay put. Existing groups remain unless **Also reorganize existing groups** is enabled.
- Grouping runs on demand, without background scanning.
- Preview edits do not change tabs. Before applying, the extension checks URLs, window, pin status, and original membership against the preview snapshot. Rerun if stale.
- Apply checkpoints an undo transaction before mutations. Partial failure triggers rollback.
- **Undo last grouping** restores membership, metadata, and positions, keeping unaffected tabs as order anchors. A deleted empty group may receive a new Chrome ID when recreated. Tabs subsequently navigated, pinned, closed, moved to another window, or manually regrouped are skipped.

## Privacy

Inference runs in an extension-owned worker on your GPU. Tab metadata is never sent to Hugging Face or an inference service. Network requests fetch only selected model configuration, tokenizer, and weights. After caching, grouping can work offline, subject to Chrome retaining its cache.

The model sees titles and trimmed URLs: credentials, fragments, and arbitrary query parameters are removed; search terms are retained. Page bodies are never read. Outputs are rendered with text APIs and validated before use.

`chrome.storage.local` stores settings. `chrome.storage.session` holds undo data, including affected tab URLs; Chrome clears it on browser restart or extension reload. Preview data stays in memory. Weight files use the extension's model cache. No analytics or telemetry.

Permissions: `tabs` for metadata/state/mutations, `tabGroups` for group metadata, `sidePanel`, `storage`, `unlimitedStorage` for model caches, and Hugging Face / hf.co host access for downloads only. All executable JavaScript, ONNX Runtime modules, and WASM are packaged locally. There are no content scripts or remote executable code. Clear cached weights with **First run & privacy → Remove downloaded models**.

## Development and verification

```sh
npm test
npm run build
npm run preview
```

Local routes:

- `/`: generic UI fixture with a fake Chrome API and stubbed model result.
- `/?real=1`: generic fixture with real WebGPU inference.
- `/evaluate`: ephemeral form for `{id,title,site}` input. Discovery, classification, and full-pipeline tests can run separately. It never opens input URLs, creates tabs from them, or saves input. It is not packaged into the extension.

Source fixtures are generic; the user's supplied browsing list is not saved in the project. Unit tests cover choice encoding, pointer positions, delimiter escaping, invalid scores, criteria alignment, metadata hygiene, Russian text, IDs/settings, chunked prefill, stale previews, rollback, and undo across varied layouts.

Native Chrome integration:

```sh
npx playwright install chromium
npm run test:browser
```

This uses an isolated browser profile, real Chrome tab/group APIs, and stubbed model outputs. Set `AUTOTAB_INFERENCE=1` to include real inference. `CHROME_PATH` can select Chrome for Testing; `AUTOTAB_CDP_URL` can attach to a prelaunched isolated test profile. Never use a personal browser profile.

Real inference and the compact UI have been exercised in a WebGPU browser. Native extension integration could not complete in the restricted authoring sandbox because it blocks Chrome child-process IPC; run the integration command in an ordinary local environment. Unit tests and UI fixtures do not substitute for native extension validation.

## Licenses

LFM3 uses Liquid's Open License v1.0; check its repository before redistributing weights or deploying commercially. Kev, Qwen, and the selected Laya weights declare Apache-2.0. OpenJev protocol and Laya renderer adaptations have MIT notices in `public/licenses`. Runtime licenses are copied into `dist/licenses`. Weights are downloaded from their publishers and are not included in this source tree.
