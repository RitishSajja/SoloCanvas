import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './returning-user-fixture.mjs';

const storageKey = 'solocanvas.workspace.v2';
const backupKey = 'solocanvas.workspace.backup.v2';
const oldSource = 'export const version = 1;';
const newSource = 'export const version = 200;';
const emptyBoard = { parentPlacement: null, extra: {}, nodes: [], edges: [], notes: [] };
const original = JSON.stringify({
  version: 3,
  cards: [{ id: 'entry', data: { label: 'Entry point', kind: 'file', path: 'project/main.ts', sourceText: oldSource } }],
  boards: [
    { ...emptyBoard, id: 'legacy', title: 'Legacy map',
      nodes: [{ id: 'entry-node', cardId: 'entry', shape: 'pill', position: { x: 21, y: 35 } }],
      notes: [{ id: 'local', text: 'Original observation', position: { x: 210, y: 50 } }] },
    { ...emptyBoard, id: 'plain', title: 'Planning' },
    { ...emptyBoard, id: 'identified', title: 'Retained folder', fileMapFolder: { name: 'project', rootRelative: false } },
  ],
});

async function openHome(page) {
  await page.addInitScript(([key, value]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, [storageKey, original]);
  await page.goto('/');
}

async function refreshAction(page) {
  const menu = page.locator('.workspace-header-tools');
  if (await menu.getAttribute('open') === null) await menu.getByText('Import / export', { exact: true }).click();
  return menu.getByRole('button', { name: 'Refresh code map', exact: true });
}

async function openReview(page) {
  await (await refreshAction(page)).click();
  const dialog = page.getByRole('dialog', { name: 'Refresh code map', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function expectCancelled(page) {
  await expect(page.getByRole('dialog', { name: 'Refresh code map', exact: true })).toHaveCount(0);
  const focus = page.locator('.workspace-header :focus');
  await expect(focus).toBeVisible();
  await expect(focus).toHaveText(/^(Import \/ export|Refresh code map)$/);
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);
}

test('only an open map offers refresh, including legacy file placements and a retained folder', async ({ page }) => {
  await openHome(page);
  await expect(await refreshAction(page)).toHaveCount(0);
  await page.getByText('Import / export', { exact: true }).click();
  await page.getByRole('button', { name: 'Open board Planning', exact: true }).click();
  await expect(await refreshAction(page)).toHaveCount(0);
  await page.getByText('Import / export', { exact: true }).click();
  const current = page.getByLabel('Current board');
  await current.selectOption('identified');
  const dialog = await openReview(page);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expectCancelled(page);
  await expect(current).toHaveValue('identified');
  await current.selectOption('legacy');
  await expect(await refreshAction(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Board tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
});

test('folder refresh applies only the reviewed change and preserves an unsaved note', async ({ page }, testInfo) => {
  const folder = testInfo.outputPath('project');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'main.ts'), newSource);
  await writeFile(join(folder, 'extra.ts'), 'export const extra = true;');
  await openHome(page);
  await page.getByRole('button', { name: 'Open board Legacy map', exact: true }).click();
  const note = page.getByRole('textbox', { name: 'Sticky note text' });
  await note.fill('Review the deployment');
  const entry = page.getByRole('article', { name: 'Component Entry point', exact: true });
  await entry.getByText('View source', { exact: true }).click();
  const source = entry.getByLabel('Source for project/main.ts');
  await expect(source).toHaveText(oldSource);

  async function selectChange() {
    const dialog = await openReview(page);
    const read = dialog.getByLabel('Read source text for refresh');
    await expect(read).not.toBeChecked();
    await dialog.getByLabel('Refresh folder').setInputFiles(folder);
    await read.check();
    await dialog.getByRole('button', { name: 'Preview file changes' }).click();
    const changed = dialog.getByRole('checkbox', { name: 'Changed project/main.ts', exact: true });
    const added = dialog.getByRole('checkbox', { name: 'Added project/extra.ts', exact: true });
    await expect(changed).not.toBeChecked();
    await expect(added).not.toBeChecked();
    await changed.check();
    return dialog;
  }

  const cancelled = await selectChange();
  await cancelled.press('Escape');
  await expectCancelled(page);
  await expect(source).toHaveText(oldSource);
  await expect(note).toHaveValue('Review the deployment');

  const accepted = await selectChange();
  await accepted.getByRole('button', { name: 'Apply selected changes' }).click();
  await expect(accepted).toHaveCount(0);
  await expect(page.getByLabel('Current board')).toHaveValue('legacy');
  await expect(page.getByRole('button', { name: 'Board tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(source).toHaveText(newSource);
  await expect(note).toHaveValue('Review the deployment');
  await expect(page.locator('.workspace-component-node')).toHaveCount(1);
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBeNull();

  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await page.getByRole('button', { name: 'Open board Legacy map', exact: true }).click();
  await entry.getByText('View source', { exact: true }).click();
  await expect(source).toHaveText(newSource);
  await expect(note).toHaveValue('Review the deployment');
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  expect(saved.cards.map(card => card.id)).toEqual(['entry']);
  expect(saved.boards[0].nodes[0]).toMatchObject({ id: 'entry-node', cardId: 'entry', position: { x: 21, y: 35 } });
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBe(original);
});

test('a cancelled folder read cannot populate a different map’s review', async ({ page }, testInfo) => {
  const firstFolder = testInfo.outputPath('before', 'project');
  const nextFolder = testInfo.outputPath('after', 'project');
  await mkdir(firstFolder, { recursive: true });
  await mkdir(nextFolder, { recursive: true });
  await writeFile(join(firstFolder, 'old-a.ts'), oldSource);
  await writeFile(join(firstFolder, 'old-b.ts'), oldSource);
  await writeFile(join(nextFolder, 'current.ts'), newSource);

  await openHome(page);
  await page.getByRole('button', { name: 'Open board Legacy map', exact: true }).click();
  const first = await openReview(page);
  await first.getByLabel('Refresh folder').setInputFiles(firstFolder);
  await first.getByLabel('Read source text for refresh').check();
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    window.refreshReads = [];
    File.prototype.arrayBuffer = async function () {
      window.refreshReads.push(this.name);
      const bytes = await read.call(this);
      if (window.refreshReads.length === 1) {
        await new Promise(resolve => { window.finishRefreshRead = resolve; });
      }
      return bytes;
    };
  });
  await first.getByRole('button', { name: 'Preview file changes' }).click();
  await page.waitForFunction(() => typeof window.finishRefreshRead === 'function');
  await first.press('Escape');
  await expectCancelled(page);

  await page.getByLabel('Current board').selectOption('identified');
  const next = await openReview(page);
  await next.getByLabel('Refresh folder').setInputFiles(nextFolder);
  await next.getByRole('button', { name: 'Preview file changes' }).click();
  const added = next.getByRole('checkbox', { name: 'Added project/current.ts', exact: true });
  await added.check();
  await page.evaluate(async () => {
    window.finishRefreshRead();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(added).toBeChecked();
  await expect(next.getByRole('checkbox', { name: /old-[ab]|main\.ts/ })).toHaveCount(0);
  await expect(next.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => window.refreshReads)).toHaveLength(1);
  await next.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expectCancelled(page);
  await expect(page.getByLabel('Current board')).toHaveValue('identified');
  await expect(page.locator('.workspace-component-node')).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBeNull();
});
