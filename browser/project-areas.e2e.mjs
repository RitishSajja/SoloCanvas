import { test, expect } from './returning-user-fixture.mjs';

const storageKey = 'solocanvas.workspace.v2';

async function loadSavedWorkspace(page, workspace) {
  const original = JSON.stringify(workspace);
  await page.addInitScript(([key, value]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }, [storageKey, original]);
  await page.goto('/');
  return original;
}

test('project areas from a v2 workspace organize Home and keep mini-boards in the switcher', async ({ page }) => {
  const parentPlacement = { boardId: 'system', nodeId: 'api-placement' };
  const board = { parentPlacement: null, extra: {}, nodes: [], edges: [] };
  const original = await loadSavedWorkspace(page, {
    version: 2,
    cards: [{ id: 'api', data: { label: 'API' } }],
    boards: [
      { ...board, id: 'system', title: 'System', group: 'Platform', nodes: [
        { id: 'api-placement', cardId: 'api', position: { x: 20, y: 40 } },
      ] },
      { ...board, id: 'inbox', title: 'Inbox' },
      { ...board, id: 'api-details', title: 'API internals', group: 'Runtime', parentPlacement },
      { ...board, id: 'releases', title: 'Releases', group: 'Platform' },
    ],
  });
  const heading = name => page.getByRole('heading', { name, exact: true });
  const openBoard = name => page.getByRole('button', { name: 'Open board ' + name, exact: true });
  await expect(heading('Platform')).toHaveCount(1);
  await expect(heading('Unassigned boards')).toBeVisible();
  await expect(heading('Runtime')).toHaveCount(0);
  await expect(openBoard('API internals')).toHaveCount(0);
  await expect(openBoard('Releases')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete board System', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete board Releases', exact: true })).toBeVisible();

  await openBoard('Inbox').click();
  const switcher = page.getByRole('combobox', { name: 'Current board' });
  await expect(switcher.locator('optgroup[label="Platform"] option')).toHaveText(['System', 'Releases']);
  await expect(switcher.locator('optgroup[label="Unassigned boards"] option')).toHaveText(['Inbox']);
  await expect(switcher.locator('optgroup[label="Runtime"] option')).toHaveText(['API internals']);
  await switcher.selectOption('api-details');
  await expect(page.getByRole('navigation', { name: 'Workspace breadcrumbs' })).toContainText('System');
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);

  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await expect(heading('Platform')).toBeVisible();
  await openBoard('System').click();
  await page.getByRole('article', { name: 'Component API', exact: true }).press('Control+Enter');
  await expect(switcher).toHaveValue('api-details');
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  expect(saved.version).toBe(3);
  expect(saved.boards.find(item => item.id === 'api-details')).toMatchObject({ group: 'Runtime', parentPlacement });
  expect(await page.evaluate(() => localStorage.getItem('solocanvas.workspace.backup.v2'))).toBe(original);
});

test('area edits support cancel, explicit save, and clearing the last area', async ({ page }) => {
  const original = await loadSavedWorkspace(page, {
    version: 3, cards: [], boards: [
      { id: 'home', title: 'Home', parentPlacement: null, extra: {}, nodes: [], edges: [], notes: [] },
    ],
  });
  const openBoard = page.getByRole('button', { name: 'Open board Home', exact: true });
  const openEditor = page.getByRole('button', { name: 'Set project area', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Set project area', exact: true });
  const field = dialog.getByLabel('Project area', { exact: true });
  const apply = dialog.getByRole('button', { name: 'Apply', exact: true });
  const overview = page.getByRole('button', { name: 'Workspace overview', exact: true });
  const areaHeading = page.getByRole('heading', { name: 'Operations', exact: true });
  const save = page.getByRole('button', { name: 'Save workspace', exact: true });
  await expect(page.getByRole('heading', { name: 'Unassigned boards' })).toHaveCount(0);
  await openBoard.click();

  await openEditor.click();
  await field.fill('  Operations  ');
  await apply.click();
  await expect(openEditor).toBeFocused();
  await openEditor.click();
  await expect(field).toHaveValue('Operations');
  await field.fill('Temporary');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await openEditor.click();
  await expect(field).toHaveValue('Operations');
  await field.fill('Discarded');
  await field.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(openEditor).toBeFocused();
  await overview.click();
  await expect(areaHeading).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(original);

  await save.click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await expect(areaHeading).toBeVisible();
  await openBoard.click();
  await openEditor.click();
  await expect(field).toHaveValue('Operations');
  await field.fill('   ');
  await apply.click();
  await overview.click();
  await expect(areaHeading).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unassigned boards' })).toHaveCount(0);
  await save.click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await expect(openBoard).toBeVisible();
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  expect(saved.boards[0]).not.toHaveProperty('group');
});

test('an area named Unassigned boards stays distinct from boards without an area', async ({ page }) => {
  const board = { parentPlacement: null, extra: {}, nodes: [], edges: [], notes: [] };
  const rawArea = 'Unassigned boards';
  const namedLabel = 'Project area · Unassigned boards';
  await loadSavedWorkspace(page, {
    version: 3, cards: [], boards: [
      { ...board, id: 'z-overview', title: 'Z overview' },
      { ...board, id: 'a-backlog', title: 'A backlog' },
    ],
  });

  await page.getByRole('button', { name: 'Open board A backlog', exact: true }).click();
  await page.getByRole('button', { name: 'Set project area', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Set project area', exact: true });
  await dialog.getByLabel('Project area', { exact: true }).fill(rawArea);
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();

  const switcher = page.getByRole('combobox', { name: 'Current board' });
  await expect(switcher.locator('optgroup[label="Unassigned boards"] option')).toHaveText(['Z overview']);
  await expect(switcher.locator('optgroup[label="Project area · Unassigned boards"] option')).toHaveText(['A backlog']);
  await page.getByRole('button', { name: 'Workspace overview', exact: true }).click();

  const unassigned = page.getByRole('region', { name: rawArea, exact: true });
  const named = page.getByRole('region', { name: namedLabel, exact: true });
  await expect(unassigned.getByRole('article')).toHaveCount(1);
  await expect(unassigned.getByRole('button', { name: 'Open board Z overview', exact: true })).toBeVisible();
  await expect(unassigned.getByRole('button', { name: 'Delete board Z overview', exact: true })).toHaveCount(0);
  await expect(named.getByRole('article')).toHaveCount(1);
  await expect(named.getByRole('button', { name: 'Delete board A backlog', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await expect(named.getByRole('button', { name: 'Open board A backlog', exact: true })).toBeVisible();
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
  expect(saved.boards[0]).not.toHaveProperty('group');
  expect(saved.boards[1].group).toBe(rawArea);
});
