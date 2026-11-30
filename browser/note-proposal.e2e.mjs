import { test, expect } from './returning-user-fixture.mjs';

const storageKey = 'solocanvas.workspace.v2';
const backupKey = 'solocanvas.workspace.backup.v2';
const original = {
  version: 3,
  cards: [{ id: 'worker', data: { label: 'Worker' } }],
  boards: [
    { id: 'services', title: 'Services', parentPlacement: null, extra: {},
      nodes: [{ id: 'worker-node', cardId: 'worker', shape: 'rectangle', position: { x: 0, y: 0 } }],
      edges: [], notes: [{ id: 'existing', text: 'Existing note', position: { x: 200, y: 20 } }] },
    { id: 'nested', title: 'Worker detail', parentPlacement: { boardId: 'services', nodeId: 'worker-node' },
      nodes: [], edges: [], notes: [], extra: {} },
  ],
};
const before = JSON.stringify(original);
const proposal = {
  format: 'solocanvas.note-proposal', version: 1, boardId: 'nested',
  position: { x: -42.5, y: 72 }, text: '  Look at <em>worker</em> & café.\nKeep the indent.  ',
};

async function openBoard(page) {
  await page.addInitScript(([key, value]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, [storageKey, before]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open board Services', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Board tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
}

async function unsaved(page) {
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(before);
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBeNull();
}

test('pasted note proposals can be corrected, reviewed and canceled without changing a board', async ({ page }) => {
  await openBoard(page);
  const trigger = page.getByRole('button', { name: 'Review note proposal', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Review note proposal' });
  const raw = dialog.getByRole('textbox', { name: 'Proposal JSON', exact: true });
  const preview = dialog.getByRole('button', { name: 'Preview proposal' });
  const add = dialog.getByRole('button', { name: 'Add sticky note' });
  await expect(raw).toBeFocused();

  for (const [value, message] of [
    ['{', /JSON/i], [JSON.stringify({ ...proposal, boardId: 'does-not-exist' }), /destination board/i],
  ]) {
    await raw.fill(value);
    await preview.click();
    await expect(dialog.getByRole('alert')).toContainText(message);
    await expect(add).toHaveCount(0);
  }
  await raw.fill(JSON.stringify(proposal));
  await preview.click();
  const reviewed = dialog.getByRole('region', { name: 'Proposed sticky note' });
  expect(await reviewed.locator('pre').textContent()).toBe(proposal.text);
  await expect(reviewed.locator('em')).toHaveCount(0);
  await expect(add).toBeVisible();
  await raw.fill(JSON.stringify({ ...proposal, text: 'A changed draft' }));
  await expect(add).toHaveCount(0);
  await preview.click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(raw).toHaveValue('');
  await raw.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.getByLabel('Current board').selectOption('nested');
  await expect(page.getByRole('textbox', { name: 'Sticky note text' })).toHaveCount(0);
  await unsaved(page);
});

test('adding a distant proposed note to the open board preserves the viewport', async ({ page }) => {
  await openBoard(page);
  const viewport = page.locator('.react-flow__viewport');
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await page.getByRole('button', { name: 'Review note proposal', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Review note proposal' });
  await dialog.getByRole('textbox', { name: 'Proposal JSON', exact: true }).fill(JSON.stringify({
    ...proposal, boardId: 'services', position: { x: 10000, y: 12000 },
  }));
  await dialog.getByRole('button', { name: 'Preview proposal' }).click();
  const before = await viewport.evaluate(async element => {
    let last = '', stable = 0;
    while (stable < 3) {
      await new Promise(requestAnimationFrame);
      const current = element.style.transform;
      stable = current === last ? stable + 1 : 0;
      last = current;
    }
    return last;
  });
  await dialog.getByRole('button', { name: 'Add sticky note' }).click();
  await expect(page.getByRole('textbox', { name: 'Sticky note text' })).toHaveCount(2);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await viewport.evaluate(element => element.style.transform)).toBe(before);
  await unsaved(page);
});

test('an uploaded proposal adds exactly one note to its destination and persists only after Save', async ({ page }) => {
  await openBoard(page);
  const sticky = page.getByRole('textbox', { name: 'Sticky note text' });
  await sticky.fill('Unsaved local edit');
  const trigger = page.getByRole('button', { name: 'Review note proposal', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Review note proposal' });
  const upload = dialog.getByLabel('Upload proposal JSON', { exact: true });
  const file = (buffer) => ({ name: 'proposal.json', mimeType: 'application/json', buffer });
  await upload.setInputFiles(file(Buffer.alloc(64 * 1024 + 1)));
  await expect(dialog.getByRole('alert')).toContainText('64 KiB');
  await upload.setInputFiles(file(Buffer.from([0xff])));
  await expect(dialog.getByRole('alert')).toContainText('UTF-8');
  await upload.setInputFiles(file(Buffer.from(JSON.stringify(proposal), 'utf8')));
  await dialog.getByRole('button', { name: 'Preview proposal' }).click();
  const reviewed = dialog.getByRole('region', { name: 'Proposed sticky note' });
  expect(await reviewed.locator('dd').allTextContents()).toEqual(['Worker detail', 'nested', '-42.5', '72', proposal.text]);
  await unsaved(page);
  await dialog.getByRole('button', { name: 'Add sticky note' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.getByLabel('Current board')).toHaveValue('services');
  await expect(sticky).toHaveValue('Unsaved local edit');
  await expect(page.locator('.component-details')).toContainText('1 note');
  await page.getByLabel('Current board').selectOption('nested');
  await expect(sticky).toHaveCount(1);
  await expect(sticky).toHaveValue(proposal.text);
  await unsaved(page);

  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  const expected = structuredClone(original);
  // The parent card resizes as its preview changes from zero notes to one.
  expected.boards[0].nodes[0].measured = { width: expect.any(Number), height: expect.any(Number) };
  expected.boards[0].notes[0].text = 'Unsaved local edit';
  expected.boards[1].notes.push({ id: expect.any(String), position: proposal.position, text: proposal.text });
  expect(saved).toEqual(expected);
  expect(await page.evaluate(key => localStorage.getItem(key), backupKey)).toBe(before);
  await page.reload();
  await page.getByRole('button', { name: 'Open board Services', exact: true }).click();
  await expect(sticky).toHaveValue('Unsaved local edit');
  await page.getByLabel('Current board').selectOption('nested');
  await expect(sticky).toHaveCount(1);
  await expect(sticky).toHaveValue(proposal.text);
});
