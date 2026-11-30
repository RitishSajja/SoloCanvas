import { test, expect } from './returning-user-fixture.mjs';
import { openWorkspaceBoard, renameSelectedComponent } from './workspace-helpers.mjs';

test('a saved v2 mini-board with a deleted parent reopens with its descendants intact', async ({ page }) => {
  const key = 'solocanvas.workspace.v2';
  const childLink = { boardId: 'survivor', nodeId: 'service' };
  const original = JSON.stringify({
    version: 2,
    cards: [{ id: 'api', data: { label: 'Gateway' } }],
    boards: [
      { id: 'survivor', title: 'Service map', parentPlacement: { boardId: 'deleted', nodeId: 'old-parent' },
        extra: {}, nodes: [{ id: 'service', cardId: 'api', position: { x: 15, y: 25 } }], edges: [] },
      { id: 'child', title: 'Gateway details', parentPlacement: childLink, extra: {}, nodes: [], edges: [] },
    ],
  });
  await page.addInitScript(([storageKey, snapshot]) => {
    if (localStorage.getItem(storageKey) === null) localStorage.setItem(storageKey, snapshot);
  }, [key, original]);

  async function openSurvivingBoards() {
    await page.getByRole('button', { name: 'Open board Service map', exact: true }).click();
    await page.getByRole('article', { name: 'Component Gateway', exact: true }).press('Control+Enter');
    await expect(page.getByLabel('Current board')).toHaveValue('child');
    await expect(page.getByRole('navigation', { name: 'Workspace breadcrumbs' })).toContainText('Service map');
  }
  await page.goto('/');
  await openSurvivingBoards();
  expect(await page.evaluate(storageKey => localStorage.getItem(storageKey), key)).toBe(original);
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  const saved = await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key);
  expect(saved.version).toBe(3);
  expect(saved.boards.map(board => board.parentPlacement)).toEqual([null, childLink]);
  expect(await page.evaluate(() => localStorage.getItem('solocanvas.workspace.backup.v2'))).toBe(original);
  await page.reload();
  await openSurvivingBoards();
});

test('returning by breadcrumb restores the parent placement, pan and zoom', async ({ page }) => {
  await page.goto('/');
  await openWorkspaceBoard(page, { expandTools: false });
  await page.getByRole('button', { name: 'Add component', exact: true }).click();
  const component = page.locator('.workspace-component-node').first();
  await component.click();
  await renameSelectedComponent(page, 'Gateway');
  const pane = page.locator('.react-flow__pane');
  const bounds = await pane.boundingBox();
  await page.mouse.move(bounds.x + 60, bounds.y + 60);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 130, bounds.y + 105, { steps: 6 });
  await page.mouse.up();
  const viewport = page.locator('.react-flow__viewport');
  const transform = () => viewport.evaluate(element => element.style.transform);
  const beforeZoom = await transform();
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await expect.poll(transform).not.toBe(beforeZoom);
  await component.press('Enter');
  await page.getByRole('textbox', { name: 'Shared component name' }).press('Escape');
  const parentView = await transform();
  await component.press('Control+Enter');
  await expect(page.getByLabel('Current board').locator('option:checked')).toHaveText('Gateway board');
  await page.getByRole('navigation', { name: 'Workspace breadcrumbs' }).getByRole('button', { name: 'My board' }).click();
  await expect(page.locator('.workspace-component-node.selected')).toContainText('Gateway');
  await expect.poll(transform).toBe(parentView);
});

test('openable placements create independent nested boards with persistent notes and shapes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Pick up where your ideas live.' })).toBeVisible();
  await openWorkspaceBoard(page, { expandTools: false });

  await page.getByRole('button', { name: 'Add component' }).click();
  await page.locator('.react-flow__node').first().click();
  await renameSelectedComponent(page, 'API');
  await page.getByLabel('Component shape').selectOption('diamond');
  await page.getByRole('button', { name: 'Board tools', exact: true }).click();
  await page.getByRole('button', { name: 'Reuse component', exact: true }).click();
  await page.getByLabel('Existing component').selectOption({ label: 'API' });
  await page.getByRole('button', { name: 'Place component' }).click();
  await page.getByRole('button', { name: 'Close board tools' }).click();

  await page.locator('.react-flow__node').filter({ hasText: 'API' }).first().click();
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  const firstMiniBoard = await page.getByLabel('Current board').inputValue();
  await expect(page.getByRole('navigation', { name: 'Workspace breadcrumbs' })).toContainText('My board');
  await page.getByRole('button', { name: 'Add component' }).click();
  await page.locator('.react-flow__node').first().click();
  await renameSelectedComponent(page, 'Nested task');
  await page.getByLabel('Component shape').selectOption('rounded');
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  await page.getByRole('button', { name: 'Add sticky note' }).click();
  const firstNote = page.locator('.workspace-sticky-node').getByRole('textbox', { name: 'Sticky note text' });
  await firstNote.fill('Only in the first placement chain');
  await firstNote.press('End');
  await firstNote.press('Enter');
  await firstNote.pressSequentially('Second line');
  const deepBoard = await page.getByLabel('Current board').inputValue();

  await page.getByRole('button', { name: 'Workspace overview' }).click();
  await page.getByRole('article', { name: 'Board My board', exact: true }).press('Control+Enter');
  await page.locator('.react-flow__node').filter({ hasText: 'API' }).nth(1).click();
  await page.getByLabel('Component shape').selectOption('rectangle');
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  const secondMiniBoard = await page.getByLabel('Current board').inputValue();
  expect(secondMiniBoard).not.toBe(firstMiniBoard);
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add sticky note' }).click();
  await page.getByLabel('Sticky note text').fill('Only in the second placement');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');

  await page.reload();
  await openWorkspaceBoard(page, { expandTools: false });
  await page.locator('.react-flow__node').filter({ hasText: 'API' }).first().click();
  await expect(page.getByLabel('Component shape')).toHaveValue('diamond');
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  await expect(page.getByLabel('Current board')).toHaveValue(firstMiniBoard);
  await page.locator('.react-flow__node').filter({ hasText: 'Nested task' }).click();
  await expect(page.getByLabel('Component shape')).toHaveValue('rounded');
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  await expect(page.getByLabel('Current board')).toHaveValue(deepBoard);
  await expect(firstNote).toHaveValue('Only in the first placement chain\nSecond line');
  await page.getByRole('button', { name: 'Workspace overview' }).click();
  await page.getByRole('article', { name: 'Board My board', exact: true }).press('Control+Enter');
  await page.locator('.react-flow__node').filter({ hasText: 'API' }).nth(1).click();
  await expect(page.getByLabel('Component shape')).toHaveValue('rectangle');
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  await expect(page.getByLabel('Current board')).toHaveValue(secondMiniBoard);
  await expect(page.locator('.workspace-sticky-node').getByRole('textbox')).toHaveValue('Only in the second placement');
});

test('removing a placement confirms and removes all nested boards and notes', async ({ page }) => {
  await page.goto('/');
  await openWorkspaceBoard(page, { expandTools: false });
  await page.getByRole('button', { name: 'Add component' }).click();
  await page.locator('.react-flow__node').first().click();
  await renameSelectedComponent(page, 'Parent');
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  await page.getByRole('button', { name: 'Add component' }).click();
  await page.locator('.react-flow__node').first().click();
  await renameSelectedComponent(page, 'Child');
  await page.locator('.workspace-component-node.selected').press('Control+Enter');
  await page.getByRole('button', { name: 'Add sticky note' }).click();
  await page.getByLabel('Sticky note text').fill('Nested content');
  await page.getByRole('button', { name: 'Workspace overview' }).click();
  await page.getByRole('article', { name: 'Board My board', exact: true }).press('Control+Enter');
  await page.locator('.react-flow__node').filter({ hasText: 'Parent' }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Delete component Parent', exact: true }).click();
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Parent' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Delete component Parent', exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('solocanvas.workspace.v2')));
  expect(saved.boards).toHaveLength(1);
  expect(saved.boards[0].nodes).toHaveLength(0);
  expect(saved.boards[0].notes).toHaveLength(0);
});
