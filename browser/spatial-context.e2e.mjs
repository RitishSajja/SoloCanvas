import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { test, expect } from './returning-user-fixture.mjs';

const key = 'solocanvas.workspace.v2';
const attachment = { id: 'doc', name: 'design.bin', size: 6, base64: 'AP8TDXIh' };
const source = 'const privateSourceMarker = 42;';
const note = 'Private review – à vérifier.';
const position = (id, cardId, x, y) => ({ id, cardId, position: { x, y } });
const evidence = { sourcePath: 'src/api.ts', targetPath: 'src/store.ts', specifier: './store', line: 4, importKind: 'static' };
const original = JSON.stringify({
  version: 2,
  cards: [
    { id: 'overview', data: { label: 'Services' } },
    { id: 'gateway', data: { label: 'Gateway Δ', kind: 'file', path: 'src/api.ts', sourceText: source }, attachments: [attachment] },
    { id: 'store', data: { label: 'Store', kind: 'file', path: 'src/store.ts' } },
    { id: 'queue', data: { label: 'Queue' } },
    { id: 'outside', data: { label: 'Off-board content marker' } },
  ],
  boards: [
    { id: 'project', title: 'Project', extra: {}, nodes: [
      position('services', 'overview', 0, 0), position('other', 'outside', 400, 0),
    ], edges: [] },
    { id: 'services', title: 'Service map', parentPlacement: { boardId: 'project', nodeId: 'services' },
      extra: { privateData: 'private-extra-marker' }, attachments: [attachment],
      nodes: [
        position('duplicate', 'gateway', 540, 60), position('store-node', 'store', 150, -200),
        position('api', 'gateway', -300, -20), position('queue-node', 'queue', -200, 320),
      ],
      edges: [
        { id: 'from-queue', source: 'queue-node', target: 'api', label: 'dispatches' },
        { id: 'to-store', source: 'api', target: 'store-node', label: 'imports', data: { ...evidence, extra: 'private-evidence-marker' } },
      ],
    },
  ],
});

async function openServices(page) {
  await page.addInitScript(([storageKey, saved]) => {
    if (localStorage.getItem(storageKey) === null) localStorage.setItem(storageKey, saved);
  }, [key, original]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open board Project' }).click();
  await page.getByRole('article', { name: 'Component Services', exact: true }).press('Control+Enter');
  await expect(page.getByLabel('Current board')).toHaveValue('services');
}

async function openContext(page) {
  await page.getByRole('button', { name: 'Board tools', exact: true }).click();
  await page.getByText('Board context', { exact: true }).click();
  return page.getByRole('textbox', { name: 'Board context JSON' });
}

async function expectDownloadedPreview(page, preview) {
  const displayed = await preview.inputValue();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download context JSON' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.json$/);
  expect(await readFile(await file.path())).toEqual(Buffer.from(displayed, 'utf8'));
}

async function withDownloadedContextClient(page, inspect) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download context JSON' }).click();
  const file = await download;
  const server = fileURLToPath(new URL('../mcp/board-context-server.mjs', import.meta.url));
  const transport = new StdioClientTransport({ command: process.execPath, args: [server, await file.path()] });
  const client = new Client({ name: 'solocanvas-browser-check', version: '1.0.0' });
  try {
    await client.connect(transport);
    return await inspect(client);
  } finally {
    await client.close();
  }
}

test('a local MCP client reads exactly the connected board export downloaded in Chromium', async ({ page }) => {
  await openServices(page);
  const preview = await openContext(page);
  const api = page.locator('.react-flow__node[data-id="component:api"]');
  await api.press('Enter');
  await api.getByRole('textbox', { name: 'Shared component name' }).press('Escape');
  await page.getByRole('checkbox', { name: 'Only connected placements' }).check();
  const displayed = await preview.inputValue();
  expect(JSON.parse(displayed).scope).toEqual({ kind: 'connected-placements', placementId: 'api' });
  expect(displayed).not.toContain(source);
  expect(displayed).not.toContain(attachment.name);
  const question = 'Which service imports the store?';
  await page.getByRole('button', { name: 'Draft architecture question' }).click();
  await page.getByRole('textbox', { name: 'Architecture question', exact: true }).fill(question);
  const reviewed = await page.getByRole('textbox', { name: 'Question and context' }).inputValue();

  await withDownloadedContextClient(page, async client => {
    const { resources } = await client.listResources();
    expect(resources.map(item => item.uri)).toEqual(['solocanvas://board/context']);
    const { contents } = await client.readResource({ uri: resources[0].uri });
    expect(contents).toEqual([{ uri: resources[0].uri, mimeType: 'application/json', text: displayed }]);
    const { messages } = await client.getPrompt({ name: 'ask-architecture', arguments: { question } });
    expect(messages.map(item => item.content.type)).toEqual(['text', 'resource']);
    expect(`Question\n${messages[0].content.text}\n\nBoard context\n${messages[1].content.resource.text}`).toBe(reviewed);
  });
});

test('a local MCP host drafts a note for a nested board that can be reviewed, canceled and explicitly saved', async ({ page }) => {
  await openServices(page);
  await page.getByRole('button', { name: 'Add sticky note' }).click();
  const stickies = page.getByRole('textbox', { name: 'Sticky note text' });
  await stickies.fill(note);
  const preview = await openContext(page);
  const displayed = await preview.inputValue();
  const instruction = 'Draft an ownership question beside the API gateway.';
  const proposal = await withDownloadedContextClient(page, async client => {
    const { messages } = await client.getPrompt({ name: 'draft-note', arguments: { instruction } });
    const content = messages.map(message => message.content);
    expect(content).toContainEqual({ type: 'text', text: instruction });
    const resource = content.find(item => item.type === 'resource').resource;
    expect(resource.text).toBe(displayed);
    expect(resource.text).not.toContain(note);
    const context = JSON.parse(resource.text);
    const example = JSON.parse(content.find(item => item.type === 'text' && item.text.trimStart().startsWith('{')).text);
    expect(example.boardId).toBe(context.board.id);

    // A deterministic host response uses the actual prompt template and its reviewed gateway placement.
    const api = context.placements.find(item => item.id === 'api');
    const gateway = context.components.find(item => item.id === api.componentId);
    return { ...example, text: `Who owns ${gateway.label} (${gateway.path})?`,
      position: { x: api.position.x, y: api.position.y - 160 } };
  });

  await page.getByRole('button', { name: 'Close board tools' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review note proposal' });
  async function review() {
    await page.getByRole('button', { name: 'Review note proposal', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Proposal JSON', exact: true }).fill(JSON.stringify(proposal));
    await dialog.getByRole('button', { name: 'Preview proposal' }).click();
    await expect(dialog.getByRole('region', { name: 'Proposed sticky note' }).locator('dd')).toHaveText([
      'Service map', 'services', '-300', '-180', 'Who owns Gateway Δ (src/api.ts)?',
    ]);
  }
  await review();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(stickies).toHaveCount(1);
  await expect(stickies).toHaveValue(note);

  const board = page.getByLabel('Current board');
  await board.selectOption('project');
  await review();
  await dialog.getByRole('button', { name: 'Add sticky note' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(board).toHaveValue('project');
  await expect(stickies).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original);
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  await page.reload();
  await page.getByRole('button', { name: 'Open board Project' }).click();
  await page.getByRole('article', { name: 'Component Services', exact: true }).press('Control+Enter');
  await expect(stickies).toHaveCount(2);
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  const services = saved.boards.find(item => item.id === 'services');
  expect(services.notes).toEqual([
    expect.objectContaining({ text: note }),
    { id: expect.any(String), position: proposal.position, text: proposal.text },
  ]);
  expect(saved.cards).toEqual(JSON.parse(original).cards);
  expect(services.edges).toEqual(JSON.parse(original).boards[1].edges);
});

test('preview and download one nested board from a legacy workspace before explicit save', async ({ page }) => {
  await openServices(page);
  await page.getByRole('button', { name: 'Add sticky note' }).click();
  await page.getByRole('textbox', { name: 'Sticky note text' }).fill(note);
  const preview = await openContext(page);
  await expect(preview).toHaveJSProperty('readOnly', true);
  const includeText = page.getByRole('checkbox', { name: 'Include sticky note text' });
  await expect(includeText).not.toBeChecked();
  const raw = await preview.inputValue();
  const data = JSON.parse(raw);
  expect(data.scope).toEqual({ kind: 'board' });
  expect(data.board).toMatchObject({ id: 'services', title: 'Service map' });
  expect(data.placements.filter(item => item.componentId === 'gateway').map(item => item.id)).toEqual(['api', 'duplicate']);
  expect(data.placements.find(item => item.id === 'api').position).toEqual({ x: -300, y: -20 });
  expect(data.components.filter(item => item.id === 'gateway')).toHaveLength(1);
  expect(data.relationships).toMatchObject([
    { id: 'from-queue', sourcePlacementId: 'queue-node', targetPlacementId: 'api', kind: 'manual', label: 'dispatches' },
    { id: 'to-store', sourcePlacementId: 'api', targetPlacementId: 'store-node', kind: 'inferred', evidence },
  ]);
  expect(data.notes).toHaveLength(1);
  for (const omitted of [source, attachment.base64, note, 'Off-board content marker', 'private-extra-marker', 'private-evidence-marker']) {
    expect(raw).not.toContain(omitted);
  }
  await expectDownloadedPreview(page, preview);
  await includeText.check();
  await expect(preview).toHaveValue(new RegExp(note));
  await expectDownloadedPreview(page, preview);
  await includeText.uncheck();
  await expect(preview).toHaveValue(raw);

  const api = page.locator('.react-flow__node[data-id="component:api"]');
  await api.press('Enter');
  const editor = api.getByRole('textbox', { name: 'Shared component name' });
  await editor.fill('Billing gateway');
  await editor.press('Enter');
  await expect(preview).toHaveValue(/Billing gateway/);
  await includeText.check();
  await page.getByLabel('Current board').selectOption('project');
  await expect(includeText).not.toBeChecked();
  await expect(preview).toHaveValue(/Off-board content marker/);
  await expect(preview).not.toHaveValue(/Billing gateway/);
  const saved = () => page.evaluate(storageKey => localStorage.getItem(storageKey), key);
  expect(await saved()).toBe(original);
  expect(await page.evaluate(() => localStorage.getItem('solocanvas.workspace.backup.v2'))).toBeNull();
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace saved');
  const workspace = JSON.parse(await saved());
  expect(workspace.cards.find(card => card.id === 'gateway').data.label).toBe('Billing gateway');
  expect(workspace.boards.find(board => board.id === 'services').notes[0].text).toBe(note);
  expect(await page.evaluate(() => localStorage.getItem('solocanvas.workspace.backup.v2'))).toBe(original);
});

test('limit the preview and download to the selected placement and its connected neighbors', async ({ page }) => {
  await openServices(page);
  await page.getByRole('button', { name: 'Add sticky note' }).click();
  await page.getByRole('textbox', { name: 'Sticky note text' }).fill(note);
  const preview = await openContext(page);
  const connected = page.getByRole('checkbox', { name: 'Only connected placements' });
  await expect(connected).not.toBeChecked();
  await expect(connected).toBeDisabled();
  const api = page.locator('.react-flow__node[data-id="component:api"]');
  await api.press('Enter');
  await api.getByRole('textbox', { name: 'Shared component name' }).press('Escape');
  await connected.check();
  const subgraph = JSON.parse(await preview.inputValue());
  expect(subgraph.scope).toEqual({ kind: 'connected-placements', placementId: 'api' });
  expect(subgraph.placements.map(item => item.id)).toEqual(['api', 'queue-node', 'store-node']);
  expect(subgraph.relationships.map(item => item.id)).toEqual(['from-queue', 'to-store']);
  expect(subgraph.notes).toEqual([]);
  expect(await preview.inputValue()).not.toContain('duplicate');
  await expectDownloadedPreview(page, preview);
  await page.getByRole('textbox', { name: 'Sticky note text' }).focus();
  await expect(page.getByRole('button', { name: 'Download context JSON' })).toBeDisabled();
  await expect(preview).toHaveCount(0);
  await connected.uncheck();
  expect(JSON.parse(await preview.inputValue()).placements).toHaveLength(4);
  expect(await page.evaluate(storageKey => localStorage.getItem(storageKey), key)).toBe(original);
});
