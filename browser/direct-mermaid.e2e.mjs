import { test, expect } from './returning-user-fixture.mjs';

const storageKey = 'solocanvas.workspace.v2';
const backupKey = 'solocanvas.workspace.backup.v2';
const original = JSON.stringify({
  version: 3,
  cards: [
    { id: 'router', data: { label: 'Router' } },
    { id: 'gateway', data: { label: 'Gateway' } },
  ],
  boards: [{
    id: 'services', title: 'Services', parentPlacement: null, extra: {},
    nodes: [
      { id: 'router-node', cardId: 'router', position: { x: -160, y: 0 }, shape: 'pill' },
      { id: 'front', cardId: 'gateway', position: { x: 80, y: 100 }, shape: 'rectangle' },
    ],
    edges: [], notes: [],
  }],
});
const diagram = [
  'flowchart LR',
  '  n0["Worker"]',
  '  n1["Store"]',
  '  n0 -->|writes| n1',
].join('\n');

async function loadHome(page) {
  await page.addInitScript(([key, json]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, json);
  }, [storageKey, original]);
  await page.goto('/');
}

async function openImport(page) {
  const header = page.locator('.workspace-header');
  const trigger = header.getByRole('button', { name: 'Import Mermaid diagram', exact: true });
  if (!await trigger.isVisible()) await header.getByText('Import / export', { exact: true }).click();
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Import Mermaid diagram', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function expectStorageUntouched(page) {
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBeNull();
}

async function settledViewport(page) {
  return page.locator('.react-flow__viewport').evaluate(async element => {
    let last = '', stable = 0;
    while (stable < 3) {
      await new Promise(requestAnimationFrame);
      const current = element.style.transform;
      stable = current === last ? stable + 1 : 0;
      last = current;
    }
    return last;
  });
}

test('Home imports a reviewed Mermaid diagram into a separate board and saves it explicitly', async ({ page }) => {
  await loadHome(page);
  await expect(page.getByRole('button', { name: 'Open board Services' })).toBeVisible();
  const dialog = await openImport(page);
  await dialog.getByRole('textbox', { name: 'Mermaid flowchart' }).fill(diagram);
  await dialog.getByRole('button', { name: 'Preview Mermaid import' }).click();
  await expect(dialog.getByText('2 component(s) and 1 relationship(s) will be imported.', { exact: false })).toBeVisible();
  await dialog.getByText('Review relationships', { exact: true }).click();
  await expect(dialog.getByText('Worker → Store — writes', { exact: true })).toBeVisible();
  await dialog.getByLabel('New Mermaid board name').fill('Storage map');
  const create = dialog.getByRole('button', { name: 'Create new board from preview' });
  page.once('dialog', prompt => prompt.dismiss());
  await create.click();
  await expect(dialog).toBeVisible();
  await expectStorageUntouched(page);
  page.once('dialog', prompt => prompt.accept());
  await create.click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Storage map', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Component Worker', exact: true })).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveText('writes');
  await expect(page.getByRole('button', { name: 'Board tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expectStorageUntouched(page);

  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBe(original);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open board Services', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open board Storage map', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Component Store', exact: true })).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveText('writes');
});

test('narrow canvas keeps selection, zoom and local edits after cancelling a Mermaid file import', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadHome(page);
  await page.getByRole('button', { name: 'Open board Services', exact: true }).click();
  await page.getByRole('article', { name: 'Component Gateway', exact: true }).getByText('Gateway', { exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Shared component name', exact: true });
  await name.fill('Gateway draft');
  await name.press('Enter');
  const selected = page.getByRole('article', { name: 'Component Gateway draft', exact: true });
  await expect(selected).toHaveClass(/is-selected/);
  const beforeZoom = await settledViewport(page);
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await expect.poll(() => settledViewport(page)).not.toBe(beforeZoom);
  const viewport = await settledViewport(page);
  const dialog = await openImport(page);
  await dialog.getByLabel('Choose Mermaid file').setInputFiles({
    name: 'storage.mmd', mimeType: 'text/plain', buffer: Buffer.from(diagram, 'utf8'),
  });
  await expect(dialog.getByRole('textbox', { name: 'Mermaid flowchart' })).toHaveValue(diagram);
  await dialog.getByRole('button', { name: 'Preview Mermaid import' }).click();
  await expect(dialog.getByLabel('New Mermaid board name')).toBeVisible();
  const dialogFits = await dialog.evaluate(element => {
    const { left, right } = element.getBoundingClientRect();
    return left >= 0 && right <= document.documentElement.clientWidth && element.scrollWidth <= element.clientWidth + 1;
  });
  expect(dialogFits).toBe(true);
  await dialog.press('Escape');
  const focused = page.locator('.workspace-header :focus');
  await expect(dialog).toHaveCount(0);
  await expect(focused).toBeVisible();
  await expect(focused).toHaveText(/^(Import \/ export|Import Mermaid diagram)$/);

  const reopened = await openImport(page);
  await reopened.getByRole('button', { name: /^(Close|Cancel)( import)?$/i }).click();
  await expect(reopened).toHaveCount(0);
  await expect(focused).toBeVisible();
  await expect(focused).toHaveText(/^(Import \/ export|Import Mermaid diagram)$/);
  await expect(page.getByRole('button', { name: 'Board tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Current board')).toHaveValue('services');
  await expect(page.getByLabel('Current board').getByRole('option')).toHaveCount(1);
  await expect(selected).toHaveClass(/is-selected/);
  expect(await settledViewport(page)).toBe(viewport);
  await expectStorageUntouched(page);
});

test('a dismissed file read cannot replace a fresh import or discard an unsaved board edit', async ({ page }) => {
  await loadHome(page);
  await page.getByRole('button', { name: 'Open board Services', exact: true }).click();
  await page.getByRole('button', { name: 'Add sticky note', exact: true }).click();
  const note = page.getByRole('textbox', { name: 'Sticky note text', exact: true });
  await note.fill('Verify persistence before release');

  // Hold the selected file after reading its bytes so its result arrives in the next dialog.
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      File.prototype.text = read;
      const content = await read.call(this);
      await new Promise(resolve => { window.finishMermaidRead = resolve; });
      return content;
    };
  });
  const first = await openImport(page);
  await first.getByLabel('Choose Mermaid file').setInputFiles({
    name: 'outdated.mmd', mimeType: 'text/plain', buffer: Buffer.from('flowchart LR\n  n0["Outdated"]'),
  });
  await page.waitForFunction(() => typeof window.finishMermaidRead === 'function');
  await first.press('Escape');
  await expect(first).toHaveCount(0);

  const fresh = await openImport(page);
  const field = fresh.getByRole('textbox', { name: 'Mermaid flowchart' });
  await field.fill(diagram);
  await fresh.getByRole('button', { name: 'Preview Mermaid import' }).click();
  await fresh.getByLabel('New Mermaid board name').fill('Replacement diagram');
  await page.evaluate(async () => {
    window.finishMermaidRead();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(field).toHaveValue(diagram);
  await expect(fresh.getByText(/Loaded outdated\.mmd/)).toHaveCount(0);
  await expect(fresh.getByRole('alert')).toHaveCount(0);
  await expectStorageUntouched(page);

  page.once('dialog', prompt => prompt.accept());
  await fresh.getByRole('button', { name: 'Create new board from preview' }).click();
  await expect(page.getByRole('heading', { name: 'Replacement diagram', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Component Store', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Component Outdated', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Board tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await page.getByLabel('Current board').selectOption('services');
  await expect(note).toHaveValue('Verify persistence before release');
  await expectStorageUntouched(page);

  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open board Replacement diagram', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open board Services', exact: true }).click();
  await expect(note).toHaveValue('Verify persistence before release');
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  expect(saved.boards.map(board => board.title)).toEqual(['Services', 'Replacement diagram']);
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBe(original);
});
