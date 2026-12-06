import { build } from 'esbuild';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const args = new Set(process.argv.slice(2));
const assetsOnly = args.has('--assets-only');
const prepareOnly = args.has('--prepare-only');
const sourcemap = args.has('--sourcemap');

if (!assetsOnly) {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await cp(path.join(root, 'public'), dist, { recursive: true });
}
if (prepareOnly) process.exit(0);
if (!assetsOnly) await build({
  absWorkingDir: root,
  entryPoints: ['src/sidepanel.js', 'src/model.worker.js'],
  outdir: dist,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome132',
  sourcemap,
  minify: false,
  legalComments: 'linked',
  logLevel: 'info',
});
await mkdir(path.join(dist, 'ort'), { recursive: true });
const ort = path.join(root, 'node_modules/onnxruntime-web/dist');
for (const name of await readdir(ort)) {
  if (/^ort-wasm-simd-threaded\.asyncify\.(wasm|mjs)$/.test(name)) await cp(path.join(ort, name), path.join(dist, 'ort', name));
}
// Keep the third-party licenses with the unpacked extension.
await mkdir(path.join(dist, 'licenses'), { recursive: true });
for (const [directory, target] of [['@huggingface/transformers', 'transformers'], ['onnxruntime-web', 'onnxruntime']]) {
  const files = await readdir(path.join(root, 'node_modules', directory));
  const license = files.find(name => /^LICENSE(?:\.txt|\.md)?$/i.test(name));
  if (license) await cp(path.join(root, 'node_modules', directory, license), path.join(dist, 'licenses', `${target}.txt`));
}
const manifest = JSON.parse(await readFile(path.join(dist, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) throw new Error('Expected Manifest V3');
await writeFile(path.join(dist, 'BUILD.txt'), `Autotab ${manifest.version}\nLocal WebGPU inference with bundled Transformers.js + ONNX Runtime.\n`);
console.log(`\nLoad unpacked extension: ${dist}`);
