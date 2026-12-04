import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './returning-user-fixture.mjs';

const storageKey = 'solocanvas.workspace.v2';
const backupKey = 'solocanvas.workspace.backup.v2';
const original = JSON.stringify({
  version: 3, cards: [], boards: [{
    id: 'overview', title: 'Overview', extra: {}, parentPlacement: null, nodes: [], edges: [],
    notes: [{ id: 'reminder', text: 'Original note', position: { x: 60, y: 40 } }],
  }],
});

async function loadHome(page) {
  await page.addInitScript(([key, value]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, [storageKey, original]);
  await page.goto('/');
}

async function openFileMap(page) {
  const header = page.locator('.workspace-header');
  const trigger = header.getByRole('button', { name: 'Create code map from files', exact: true });
  if (!await trigger.isVisible()) await header.getByText('Import / export', { exact: true }).click();
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Create code map from files', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function createMap(page, dialog, title) {
  page.once('dialog', prompt => prompt.accept(title));
  await dialog.getByRole('button', { name: 'Create file map board', exact: true }).click();
}

async function expectUnsaved(page) {
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBeNull();
}

test('Home maps a real folder by relative path without importing its source text', async ({ page }, testInfo) => {
  const folder = testInfo.outputPath('sample-project');
  for (const name of ['src', 'test']) {
    const directory = join(folder, name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'api.ts'), 'export const privateMarker = "' + name + '";');
  }
  const paths = ['sample-project/src/api.ts', 'sample-project/test/api.ts'];
  await loadHome(page);
  const dialog = await openFileMap(page);
  await dialog.getByLabel('Choose folder for map').setInputFiles(folder);
  await expect(dialog.getByRole('checkbox', { name: /Include source text/ })).not.toBeChecked();
  for (const path of paths) await expect(dialog.getByText(path, { exact: true })).toBeVisible();
  await expectUnsaved(page);

  await createMap(page, dialog, 'Project paths');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Project paths', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Board tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
  for (const path of paths) {
    const card = page.getByRole('article', { name: 'Component ' + path, exact: true });
    await expect(card).toBeVisible();
    await expect(card.getByText('View source', { exact: true })).toHaveCount(0);
  }
  await expectUnsaved(page);
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  expect(saved.cards.map(card => card.data.path).sort()).toEqual(paths);
  for (const card of saved.cards) expect(card.data).not.toHaveProperty('sourceText');
  expect(JSON.stringify(saved)).not.toContain('privateMarker');
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBe(original);
  await page.reload();
  await page.getByRole('button', { name: 'Open board Project paths', exact: true }).click();
  await expect(page.locator('.workspace-component-node')).toHaveCount(2);
});

test('cancelling a pending source read keeps a narrow board editable and the next map independent', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadHome(page);
  await page.getByRole('button', { name: 'Open board Overview', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Board tools', exact: true });
  const note = page.getByRole('textbox', { name: 'Sticky note text', exact: true });
  await note.fill('Keep this local observation');
  const dialog = await openFileMap(page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      File.prototype.arrayBuffer = read;
      const bytes = await read.call(this);
      await new Promise(resolve => { window.finishMapRead = resolve; });
      return bytes;
    };
  });
  await dialog.getByLabel('Choose files for map').setInputFiles({
    name: 'outdated.ts', mimeType: 'text/plain', buffer: Buffer.from('export const oldRead = true;'),
  });
  await dialog.getByRole('checkbox', { name: /Include source text/ }).check();
  await createMap(page, dialog, 'Outdated map');
  await page.waitForFunction(() => typeof window.finishMapRead === 'function');
  await dialog.press('Escape');
  await expect(dialog).toHaveCount(0);
  const focused = page.locator('.workspace-header :focus');
  await expect(focused).toBeVisible();
  await expect(focused).toHaveText(/^(Import \/ export|Create code map from files)$/);
  await expect(note).toHaveValue('Keep this local observation');
  await expect(tools).toHaveAttribute('aria-expanded', 'false');
  await expectUnsaved(page);

  const fresh = await openFileMap(page);
  const include = fresh.getByRole('checkbox', { name: /Include source text/ });
  const source = 'export const workerCount = 4;';
  await fresh.getByLabel('Choose files for map').setInputFiles([
    { name: 'worker.ts', mimeType: 'text/plain', buffer: Buffer.from(source) },
    { name: 'guide.md', mimeType: 'text/markdown', buffer: Buffer.from('Private documentation contents') },
  ]);
  await expect(include).not.toBeChecked();
  await include.check();
  await page.evaluate(async () => {
    window.finishMapRead();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(fresh.getByText('worker.ts', { exact: true })).toBeVisible();
  await expect(fresh.getByText('outdated.ts', { exact: true })).toHaveCount(0);
  await expect(fresh.getByRole('alert')).toHaveCount(0);
  await expect(include).toBeChecked();
  await createMap(page, fresh, 'Replacement map');
  await expect(fresh).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Replacement map', exact: true })).toBeVisible();
  await expect(tools).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText(/guide\.md: unsupported extension/).filter({ visible: true })).toBeVisible();
  const worker = page.getByRole('article', { name: 'Component worker.ts', exact: true });
  await worker.getByText('View source', { exact: true }).click();
  await expect(worker.getByLabel('Source for worker.ts')).toHaveText(source);
  const guide = page.getByRole('article', { name: 'Component guide.md', exact: true });
  await expect(guide.getByText('View source', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Current board').locator('option')).toHaveText(['Overview', 'Replacement map']);
  await page.getByLabel('Current board').selectOption('overview');
  await expect(note).toHaveValue('Keep this local observation');
  await expectUnsaved(page);

  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open board Replacement map', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open board Overview', exact: true }).click();
  await expect(note).toHaveValue('Keep this local observation');
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  expect(saved.cards.map(card => card.data.path).sort()).toEqual(['guide.md', 'worker.ts']);
  expect(saved.cards.find(card => card.data.path === 'worker.ts').data.sourceText).toBe(source);
  expect(saved.cards.find(card => card.data.path === 'guide.md').data).not.toHaveProperty('sourceText');
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBe(original);
});
