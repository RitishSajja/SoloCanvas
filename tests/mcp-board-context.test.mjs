import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildBoardContext } from '../src/spatial-context.mjs';
import { connectedPlacementContext } from '../src/connected-context.mjs';
import { MAX_NOTE_PROPOSAL_BYTES, reviewNoteProposal } from '../src/note-proposal.mjs';

const server = fileURLToPath(new URL('../mcp/board-context-server.mjs', import.meta.url));
const resourceUri = 'solocanvas://board/context';

function exportText(title) {
  const workspace = {
    cards: [{ id: 'api', data: { label: 'Orders API', kind: 'file', path: 'orders.ts', sourceText: 'local implementation' } }],
    boards: [{
      id: 'services', title, parentPlacement: null,
      nodes: [{ id: 'api-here', cardId: 'api', position: { x: -30, y: 20 }, shape: 'rounded' }],
      notes: [{ id: 'review', position: { x: 0, y: 20 }, text: 'Reviewed café ☕' }],
      edges: [],
    }],
  };
  const context = buildBoardContext(workspace, 'services', {
    region: { x: -100, y: -100, width: 350, height: 350 }, includeNoteText: true,
  });
  // The resource must preserve the chosen file's exact whitespace and Unicode.
  return JSON.stringify(context, null, '\t').replaceAll('\n', '\r\n') + '\r\n';
}

async function tempDirectory(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'solocanvas-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function withClient(file, verify) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [server, file], stderr: 'pipe' });
  const client = new Client({ name: 'solocanvas-interop-test', version: '1.0.0' });
  try {
    await client.connect(transport);
    await verify(client);
  } finally {
    await client.close();
  }
}

async function readSnapshot(client) {
  const { contents } = await client.readResource({ uri: resourceUri });
  assert.equal(contents.length, 1);
  assert.equal(contents[0].uri, resourceUri);
  assert.equal(contents[0].mimeType, 'application/json');
  return contents[0].text;
}

test('a stdio client discovers one read-only snapshot and can only read the file chosen at startup', async t => {
  const dir = await tempDirectory(t);
  const file = path.join(dir, 'reviewed context.json');
  const other = path.join(dir, 'other.json');
  const before = exportText('Services 日');
  const after = exportText('Changes made after startup');
  const otherText = exportText('Unselected board marker');
  await writeFile(file, before);
  await writeFile(other, otherText);

  await withClient(file, async client => {
    const capabilities = client.getServerCapabilities();
    assert.ok(capabilities.resources);
    assert.equal(capabilities.tools, undefined);
    const { resources, nextCursor } = await client.listResources();
    assert.deepEqual(resources.map(resource => resource.uri), [resourceUri]);
    assert.equal(resources[0].mimeType, 'application/json');
    assert.equal(nextCursor, undefined);
    assert.deepEqual((await client.listResourceTemplates()).resourceTemplates, []);
    assert.equal(await readSnapshot(client), before);

    for (const uri of [pathToFileURL(other).href, 'solocanvas://board/another-context', resourceUri + '?other']) {
      await assert.rejects(client.readResource({ uri }), error => {
        assert.equal(error.code, -32002);
        assert.doesNotMatch(error.message, /Unselected board marker/);
        return true;
      });
    }
    await assert.rejects(client.listTools());
    assert.equal(await readFile(file, 'utf8'), before);
    assert.equal(await readFile(other, 'utf8'), otherText);
    await writeFile(file, after);
    assert.equal(await readSnapshot(client), before);
  });

  await withClient(file, async client => assert.equal(await readSnapshot(client), after));
});

test('a stdio client discovers the architecture question prompt and receives the same reviewed resource', async t => {
  const dir = await tempDirectory(t);
  const file = path.join(dir, 'selected.json');
  const snapshot = exportText('Prompt snapshot');
  await writeFile(file, snapshot);

  await withClient(file, async client => {
    assert.ok(client.getServerCapabilities().prompts);
    const { prompts } = await client.listPrompts();
    assert.deepEqual(prompts.map(prompt => prompt.name), ['ask-architecture', 'draft-note']);
    assert.deepEqual(prompts[1].arguments.map(({ name, required }) => ({ name, required })), [
      { name: 'instruction', required: true },
    ]);
    assert.deepEqual(prompts[0].arguments.map(({ name, required }) => ({ name, required })), [
      { name: 'question', required: true },
    ]);
    const question = '  What changes in the café API?\nInclude incoming links.  ';
    await writeFile(file, exportText('Changed after review'));
    const { contents } = await client.readResource({ uri: resourceUri });
    assert.equal(contents[0].text, snapshot);
    const { messages } = await client.getPrompt({ name: 'ask-architecture', arguments: { question } });
    assert.deepEqual(messages, [
      { role: 'user', content: { type: 'text', text: question } },
      { role: 'user', content: { type: 'resource', resource: contents[0] } },
    ]);

    for (const params of [
      { name: 'unknown-prompt', arguments: { question } },
      { name: 'draft-note' },
      { name: 'draft-note', arguments: {} },
      { name: 'draft-note', arguments: { instruction: 2 } },
      { name: 'draft-note', arguments: { instruction: ' \t\n' } },
      { name: 'draft-note', arguments: { question } },
      { name: 'draft-note', arguments: { instruction: 'Review', boardId: 'override' } },
      { name: 'ask-architecture' },
      { name: 'ask-architecture', arguments: {} },
      { name: 'ask-architecture', arguments: { question: 42 } },
      { name: 'ask-architecture', arguments: { question: ' \t\n' } },
      { name: 'ask-architecture', arguments: { question, uri: 'solocanvas://board/another' } },
    ]) {
      await assert.rejects(client.getPrompt(params), { code: -32602 });
    }
  });
});

for (const kind of ['board', 'region', 'connected-placements']) {
  test(`draft-note binds an importable example and unchanged instruction to the reviewed ${kind} snapshot`, async t => {
    const dir = await tempDirectory(t);
    const file = path.join(dir, 'draft context.json');
    const context = JSON.parse(exportText('Board used for drafting'));
    context.board.id = 'nested/"detail"\\📋\nboard';
    context.board.parentPlacement = { boardId: 'parent', placementId: 'open-detail' };
    if (kind === 'board') context.scope = { kind: 'board' };
    const scope = kind === 'connected-placements' ? connectedPlacementContext(context, 'api-here') : context;
    const raw = JSON.stringify(scope, null, '\t') + '\r\n';
    await writeFile(file, raw);

    await withClient(file, async client => {
      await writeFile(file, exportText('Changed on disk'));
      const instruction = '  Draft a follow-up about Orders API.\nPreserve café.  ';
      const { messages } = await client.getPrompt({ name: 'draft-note', arguments: { instruction } });
      assert.deepEqual(messages.map(item => item.role), ['user', 'user', 'user', 'user']);
      assert.deepEqual(messages.map(item => item.content.type), ['text', 'text', 'text', 'resource']);
      assert.match(messages[0].content.text, /JSON object/);
      assert.equal(messages[2].content.text, instruction);
      assert.deepEqual(messages[3].content.resource, { uri: resourceUri, mimeType: 'application/json', text: raw });
      const workspace = { boards: [{ id: context.board.id, title: 'Current board name' }] };
      const { proposal } = reviewNoteProposal(workspace, messages[1].content.text);
      assert.equal(proposal.boardId, context.board.id);
      assert.equal(await readSnapshot(client), raw);
    });
  });
}

test('draft-note respects the browser byte limit even for unusually long board IDs', async t => {
  const dir = await tempDirectory(t);
  const file = path.join(dir, 'large-id.json');
  const context = JSON.parse(exportText('Boundary board'));
  const example = { format: 'solocanvas.note-proposal', version: 1, boardId: '', position: { x: 0, y: 0 }, text: '?' };
  const bytesLeft = MAX_NOTE_PROPOSAL_BYTES - Buffer.byteLength(JSON.stringify(example));
  const boardId = '界'.repeat(Math.floor(bytesLeft / 3)) + 'a'.repeat(bytesLeft % 3);
  const params = { name: 'draft-note', arguments: { instruction: 'Draft a note.' } };
  context.board.id = boardId;
  await writeFile(file, JSON.stringify(context));
  await withClient(file, async client => {
    const { messages } = await client.getPrompt(params);
    assert.equal(Buffer.byteLength(messages[1].content.text), MAX_NOTE_PROPOSAL_BYTES);
    assert.equal(reviewNoteProposal({ boards: [context.board] }, messages[1].content.text).proposal.boardId, boardId);
  });

  context.board.id += 'a';
  const raw = JSON.stringify(context);
  await writeFile(file, raw);
  await withClient(file, async client => {
    await assert.rejects(client.getPrompt(params), { code: -32000, message: /cannot fit in a 64 KiB/ });
    assert.equal(await readSnapshot(client), raw);
    const { messages } = await client.getPrompt({ name: 'ask-architecture', arguments: { question: 'Inspect this board.' } });
    assert.equal(messages[1].content.resource.text, raw);
  });
});

test('invalid startup selections exit without exposing the contents or starting an MCP session', async t => {
  const dir = await tempDirectory(t);
  const file = path.join(dir, 'chosen.json');
  const valid = exportText('Private fixture marker');
  const wrongEncoding = Buffer.from(valid);
  wrongEncoding[wrongEncoding.indexOf('Private fixture marker')] = 0xff;

  function expectFailure(args) {
    const result = spawnSync(process.execPath, [server, ...args], { input: '', encoding: 'utf8', timeout: 10_000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.ok(Number.isInteger(result.status) && result.status !== 0, 'Expected a nonzero process exit');
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.trim(), 'Expected an explanation on stderr');
    assert.doesNotMatch(result.stderr, /Private fixture marker/);
  }

  expectFailure([]);
  expectFailure([file]);
  await writeFile(file, valid);
  expectFailure([file, file]);
  for (const invalid of [
    '{"scope": "Private fixture marker"',
    JSON.stringify({ version: 3, cards: [], boards: [], title: 'Private fixture marker' }),
    valid.replace('"version": 1', '"version": 1, "version": 1'),
    wrongEncoding,
    valid + ' '.repeat(5 * 1024 * 1024),
  ]) {
    await writeFile(file, invalid);
    expectFailure([file]);
  }
});
