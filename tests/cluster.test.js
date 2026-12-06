import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClusterNameMessages,
  centerAndNormalize,
  cleanClusterName,
  clusterTabEmbeddings,
  extractTabSignals,
  fallbackClusterName,
} from '../src/cluster.js';

test('extractTabSignals finds recurring multilingual project terms and skips stopwords', () => {
  const tabs = [
    { id: 0, title: 'EBAZ4205 FPGA board купить на OZON', site: 'ozon.by/product/ebaz4205' },
    { id: 1, title: 'FPGA Zero to Hero EBAZ4205', site: 'codeembedded.com/blog/fpga' },
    { id: 2, title: 'Module 1 My University', site: 'local file: Module 1.pdf' },
    { id: 3, title: 'Module 2 Society', site: 'local file: Module 2.pdf' },
  ];
  const signals = extractTabSignals(tabs);
  assert.ok(signals.some(entry => entry.startsWith('ebaz4205 (2)')));
  assert.ok(signals.some(entry => entry.startsWith('fpga (2)')));
  assert.ok(signals.some(entry => entry.startsWith('module (2)')));
  assert.ok(!signals.some(entry => entry.startsWith('ozon')));
});

test('centerAndNormalize removes shared offset and produces unit vectors', () => {
  const centered = centerAndNormalize([
    [0.9, 0.4, 0.1],
    [0.9, -0.4, 0.1],
  ]);
  assert.equal(centered.length, 2);
  const dot = centered[0][0] * centered[1][0] + centered[0][1] * centered[1][1] + centered[0][2] * centered[1][2];
  assert.ok(dot < -0.99, `Expected opposite centered vectors, got dot=${dot}`);
  const norm = Math.hypot(...centered[0]);
  assert.ok(Math.abs(norm - 1) < 1e-6);
});

test('clusterTabEmbeddings groups related tabs and leaves unrelated outliers as singletons', () => {
  const tabs = [
    { id: 0, title: 'FPGA EBAZ4205 guide', site: 'example.com/fpga' },
    { id: 1, title: 'EBAZ4205 Xilinx board', site: 'shop.example/ebaz4205' },
    { id: 2, title: 'Sourdough bread recipe', site: 'baking.example/bread' },
    { id: 3, title: 'Dutch oven bread baking', site: 'baking.example/oven' },
    { id: 4, title: 'Weather forecast', site: 'weather.example' },
  ];
  // Shared anisotropic baseline + distinct cluster directions
  const rawVectors = [
    [0.8, 0.5, 0.0, 0.0],
    [0.8, 0.48, 0.02, 0.0],
    [0.8, 0.0, 0.5, 0.0],
    [0.8, 0.02, 0.48, 0.0],
    [0.8, 0.0, 0.0, 0.5],
  ];
  const { clusters, singletons } = clusterTabEmbeddings(tabs, rawVectors);
  assert.equal(clusters.length, 2);
  assert.ok(clusters.some(group => group.includes(0) && group.includes(1)));
  assert.ok(clusters.some(group => group.includes(2) && group.includes(3)));
  assert.deepEqual(singletons, [4]);
});

test('clusterTabEmbeddings handles empty or single tab safely', () => {
  assert.deepEqual(clusterTabEmbeddings([], []), { clusters: [], singletons: [] });
  assert.deepEqual(clusterTabEmbeddings([{ id: 7, title: 'Solo', site: 'solo.example' }], [[1, 0]]), { clusters: [], singletons: [7] });
});

test('cleanClusterName strips think tags, quotes, and folder prefixes with fallback', () => {
  assert.equal(cleanClusterName('<think>hmm</think>\nFolder: "FPGA & EBAZ4205".', 'Fallback'), 'FPGA & EBAZ4205');
  assert.equal(cleanClusterName('Software Concepts</think>Studying', 'Fallback'), 'Studying');
  assert.equal(cleanClusterName('Папка: «Учёба и PDF»!', 'Fallback'), 'Учёба и PDF');
  assert.equal(cleanClusterName('   ', 'Fallback'), 'Fallback');
  assert.equal(fallbackClusterName([{ title: 'Helium Browser', site: 'helium.computer' }, { title: 'Helium Bangs', site: 'helium.computer/bangs' }], 'en'), 'Helium');
});

test('buildClusterNameMessages respects language and optional user guidance', () => {
  const clusterTabs = [{ title: 'Module_1.pdf', site: 'local file: Module_1.pdf' }];
  const ru = buildClusterNameMessages(clusterTabs, { language: 'ru', guidance: 'BSUIR university' });
  assert.match(ru[0].content, /на русском/);
  assert.match(ru[1].content, /User context: BSUIR university/);
  assert.match(ru[1].content, /Module 1\.pdf/);
});
