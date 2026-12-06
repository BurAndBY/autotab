![Autotab logo](public/icons/logo-wide.svg)

A local AI tab-grouping extension for Chrome and Chromium-based browsers (including Helium).

Autotab clusters your open tabs on-device, names each folder in English or Russian, and lets you drag tabs, rename, or recolor groups before applying native browser tab groups. No cloud inference, no account, and no API key.

## Pipeline

By default (**Multilingual E5 · Fast cluster**), grouping runs in two local stages:

| Stage | Model | Description |
| --- | --- | --- |
| **Cluster** (`e5`) | `Xenova/multilingual-e5-small` (~120 MB, WASM `q8`) | Embeds readable tabs in one batched pass, mean-centers vectors, and groups tabs with adaptive z-score clustering; opaque/unrelated tabs go to **Other** |
| **Name** (`lfm3-balanced`) | `LiquidAI/LFM3-1.7B-ONNX` (~1.4 GB, WebGPU `q4f16`) | Writes a broad 1–2 word folder name for each cluster in English or Russian; identical names merge automatically |

You can also switch to an **OpenJev** per-tab decision classifier (`kev4`, `kev`, or `laya`) in **Settings** (`src/config.js`).

## Models

| Role | Option | Approximate weights | Notes |
| --- | --- | --- | --- |
| Clustering (default) | `e5` · Multilingual E5 small | 120 MB | CPU/WASM (`q8`); no GPU VRAM needed |
| Naming (default) | `lfm3-balanced` · LFM3 1.7B | 1.4 GB | Russian supported; requires WebGPU `shader-f16` |
| Naming (fallback) | `qwen35-small` · Qwen3.5 0.8B | 650 MB | Lightweight compatibility option (no `shader-f16` required) |
| Naming (larger) | `qwen35-quality` · Qwen3.5 2B | 1.6 GB | Larger WebGPU option |
| Classifier (optional) | `kev4` · OpenJev / Kev 4B | 2.3 GB | Per-tab decision classifier; English-trained |
| Classifier (experimental) | `kev` · OpenJev / Kev 0.6B | 340 MB | Lightweight decision classifier |
| Classifier (experimental) | `laya` · OpenJev / Laya multilingual | 650 MB FP16 | Multilingual decision classifier |

## Building & Loading

Requires Node.js 22 or newer:

```sh
# Install dependencies and build into dist/
npm ci
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `dist/`.
3. Click the Autotab toolbar icon, open **Settings** if needed, and click **Find my groups**.
4. Drag tabs between groups using the 6-dot handle, edit names/colors, and click **Apply groups**.

## Development & Testing

```sh
# Unit tests (node --test tests/*.test.js)
npm test

# Release build (no sourcemaps) / dev build (with sourcemaps)
npm run build
npm run build:dev

# Local UI fixture server on http://127.0.0.1:8765
npm run preview

# Isolated Chromium integration test (real Chrome tab/group APIs, stubbed model)
npx playwright install chromium
npm run test:browser
```

Set `AUTOTAB_INFERENCE=1` for real WebGPU inference, `CHROME_PATH` to target a specific Chromium binary, or `AUTOTAB_CDP_URL` to attach to an isolated test profile.

## Privacy & Safety

- **Local only:** Inference runs in an extension-owned worker. Tab metadata is never sent to Hugging Face or any external service; network requests only download model weights.
- **Minimal metadata:** Only titles and trimmed URLs (credentials, fragments, and tracking parameters stripped; search terms retained) are processed. Page contents are never read.
- **Transactional undo:** Applying groups saves a session-scoped undo checkpoint and rolls back on partial failure.
- **Cache control:** Clear downloaded weights anytime via **First run & privacy → Remove downloaded models**.

## Licenses

LFM3 uses Liquid's Open License v1.0. Kev, Qwen, and Laya weights declare Apache-2.0. OpenJev protocol and Laya renderer adaptations have MIT notices in `public/licenses/`. Runtime licenses are copied into `dist/licenses/`.
