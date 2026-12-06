// Isolated, real Chrome API integration test. Model replies are stubbed by default;
// AUTOTAB_INFERENCE=1 tests actual WebGPU inference and downloads model weights.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, '.test-artifacts');
await mkdir(artifacts, { recursive: true });
const profile = await mkdtemp(path.join(artifacts, 'smoke-'));
const extension = path.join(root, 'dist');
const inference = process.env.AUTOTAB_INFERENCE === '1';
const cdp = process.env.AUTOTAB_CDP_URL;
const bundledChrome = path.join(root, '.tools/chrome/chrome-win64/chrome.exe');
const executablePath = process.env.CHROME_PATH || (existsSync(bundledChrome) ? bundledChrome : undefined);
let browser;
let context;

const fixtures = [
  ['Клавиатура Ajazz AK820 — купить', 'keyboard'],
  ['Жесткий диск 2 ТБ — OZON', 'hdd'],
  ['Keyboard Ajazz — Google Search', 'search'],
  ['MIT CAD course — lecture notes', 'cad'],
  ['Личный кабинет студента — LMS', 'lms'],
  ['CAD tutorial for university — YouTube', 'tutorial'],
];

try {
  if (cdp) {
    // Only point this at an isolated test profile, never a personal browser.
    browser = await chromium.connectOverCDP(cdp, { timeout: 15000 });
    context = browser.contexts()[0];
  } else {
    context = await chromium.launchPersistentContext(profile, {
      executablePath,
      channel: executablePath ? undefined : 'chromium',
      headless: true,
      viewport: { width: 390, height: 900 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
  }
  const isOurs = async worker => {
    try { return (await worker.evaluate(() => chrome.runtime.getManifest().name)) === 'Autotab · Local AI tab groups'; }
    catch { return false; }
  };
  let worker;
  for (const candidate of context.serviceWorkers()) if (await isOurs(candidate)) worker = candidate;
  if (!worker) {
    const deadline = Date.now() + 20000;
    while (!worker && Date.now() < deadline) {
      const candidate = await context.waitForEvent('serviceworker', { timeout: Math.max(1, deadline - Date.now()) });
      if (await isOurs(candidate)) worker = candidate;
    }
  }
  assert.ok(worker, 'The packaged extension service worker must load.');
  const workerUrl = new URL(worker.url());
  const origin = `${workerUrl.protocol}//${workerUrl.host}`;
  await context.route('https://autotab-test.invalid/**', route => {
    const slug = new URL(route.request().url()).pathname.slice(1);
    const title = fixtures.find(([, s]) => s === slug)?.[0] ?? 'Fixture';
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><title>${title}</title><p>Autotab test fixture.</p>` });
  });
  const pages = [];
  for (const [, slug] of fixtures) {
    const page = await context.newPage();
    await page.goto(`https://autotab-test.invalid/${slug}`);
    pages.push(page);
  }
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 390, height: 900 });
  const errors = [];
  panel.on('pageerror', error => errors.push(error.message));
  if (!inference) {
    await panel.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) } });
      globalThis.Worker = class {
        postMessage() {
          this.timer = setTimeout(() => this.onmessage?.({ data: { type: 'result', groups: [
            { name: 'Покупки', tabIds: [0, 1, 2] }, { name: 'Учёба', tabIds: [3, 4, 5] },
          ], unassigned: [] } }), 50);
        }
        terminate() { clearTimeout(this.timer); }
      };
    });
  }
  await panel.goto(`${origin}/sidepanel.html`);
  await panel.locator('#organize:not([disabled])').waitFor({ timeout: 20000 });
  await panel.getByRole('button', { name: 'Settings', exact: true }).click();
  await panel.locator('#language').selectOption('ru');
  await panel.getByRole('button', { name: 'Done', exact: true }).click();
  await panel.locator('#tab-count').filter({ hasText: '6 tabs' }).waitFor();
  await panel.screenshot({ path: path.join(artifacts, 'ready.png'), fullPage: true });
  assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await panel.getByRole('button', { name: 'Find my groups' }).click();
  await panel.locator('#preview:not([hidden])').waitFor({ timeout: inference ? 600000 : 10000 });
  assert.equal(await panel.locator('.tab-row').count(), 6, 'No fixture tab should disappear.');
  if (inference) {
    // Check membership rather than requiring the model to use one exact label.
    const members = await panel.locator('.group-card').evaluateAll(cards => cards.map(card =>
      [...card.querySelectorAll('.tab-title')].map(n => n.textContent)));
    assert.ok(members.some(titles => fixtures.slice(0, 3).every(([title]) => titles.includes(title))), 'Shopping intents must be together.');
    assert.ok(members.some(titles => fixtures.slice(3).every(([title]) => titles.includes(title))), 'Study intents must be together.');
    assert.ok(!members.some(titles => titles.length === 6), 'Distinct intents must stay separate.');
  }
  const firstName = panel.getByRole('textbox', { name: 'Group name', exact: true }).first();
  await firstName.fill('Покупки · техника');
  await firstName.press('Tab');
  await panel.screenshot({ path: path.join(artifacts, 'preview.png'), fullPage: true });
  const before = await panel.evaluate(() => chrome.tabs.query({ currentWindow: true }));
  await panel.locator('#apply').click();
  await panel.locator('#notice.success').filter({ hasText: 'organized' }).waitFor();
  const created = await panel.evaluate(() => chrome.tabGroups.query({}));
  assert.ok(created.some(group => group.title === 'Покупки · техника'));
  await panel.reload();
  await panel.locator('#undo:not([disabled])').waitFor();
  await panel.locator('#undo').click();
  await panel.locator('#notice.success').filter({ hasText: 'Restored 6 tabs.' }).waitFor();
  const after = await panel.evaluate(() => chrome.tabs.query({ currentWindow: true }));
  assert.deepEqual(after.map(t => [t.id, t.index, t.groupId]), before.map(t => [t.id, t.index, t.groupId]));
  if (!inference) {
    await panel.locator('#organize').click();
    await panel.locator('#preview:not([hidden])').waitFor();
    await pages[0].close();
    await panel.locator('#apply').click();
    await panel.locator('#notice.error').filter({ hasText: 'Some tabs changed' }).waitFor();
  }
  await panel.setViewportSize({ width: 320, height: 800 });
  assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await panel.emulateMedia({ colorScheme: 'dark' });
  await panel.screenshot({ path: path.join(artifacts, 'dark.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log(`PASS: packaged extension; ${inference ? 'real WebGPU model + ' : 'stubbed model, real '}Chrome tab grouping; rename; stale-preview check; undo after reload; 320 px layout; dark mode.`);
} finally {
  if (browser) await browser.close();
  else await context?.close();
  if (path.resolve(profile).startsWith(path.resolve(artifacts) + path.sep)) await rm(profile, { recursive: true, force: true });
}
