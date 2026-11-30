import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMiniBoard, addNote, migrateLegacyBoard, placeCard, removeBoardTree } from '../src/workspace.mjs';
import { applyNoteProposal, MAX_NOTE_PROPOSAL_BYTES, reviewNoteProposal } from '../src/note-proposal.mjs';

function exampleWorkspace() {
  let workspace = migrateLegacyBoard(JSON.stringify({
    nodes: [{ id: 'api', data: { label: 'API' }, position: { x: 0, y: 10 } }],
    edges: [],
  }));
  workspace = addMiniBoard(workspace, 'board-1', 'api', 'details', 'API details');
  workspace = placeCard(workspace, 'details', 'card:api', { id: 'reference', position: { x: 2, y: 6 } });
  return addNote(workspace, 'details', { id: 'before', text: 'Already here', position: { x: 1, y: 2 } });
}

const proposal = {
  format: 'solocanvas.note-proposal',
  version: 1,
  boardId: 'details',
  position: { x: -12.5, y: 0 },
  text: '  Review <b>API</b>\nsecond line 🧭  ',
};

test('review resolves the exact nested board and preserves plain text without changing the workspace', () => {
  const workspace = exampleWorkspace();
  const before = structuredClone(workspace);
  assert.deepEqual(reviewNoteProposal(workspace, JSON.stringify(proposal)), {
    boardTitle: 'API details', proposal,
  });
  assert.deepEqual(workspace, before);
});

test('apply adds just one note to the reviewed board and keeps intervening edits', () => {
  const workspace = exampleWorkspace();
  const review = reviewNoteProposal(workspace, JSON.stringify(proposal));
  const latest = addNote(workspace, 'board-1', { id: 'later', text: 'Added during review', position: { x: 3, y: 4 } });
  const expected = structuredClone(latest);
  expected.boards[1].notes.push({ id: 'approved', text: proposal.text, position: { ...proposal.position } });
  const applied = applyNoteProposal(latest, review.proposal, 'approved');
  review.proposal.position.x = 100;
  assert.deepEqual(applied, expected);
  assert.equal(latest.boards[1].notes.length, 1);
});

test('review rejects invalid JSON, unknown fields, wrong types and unsupported proposal versions', () => {
  const workspace = exampleWorkspace();
  for (const value of [
    null, [], 'note', {}, { ...proposal, version: '1' }, { ...proposal, version: 2 },
    { ...proposal, format: 'solocanvas.workspace' }, { ...proposal, id: 'suggested-id' },
    { ...proposal, text: undefined }, { ...proposal, text: ['notes'] },
    { ...proposal, text: '' }, { ...proposal, text: ' \n\t ' },
    { ...proposal, boardId: 12 }, { ...proposal, boardId: '' },
    { ...proposal, position: null }, { ...proposal, position: { x: 1 } },
    { ...proposal, position: { x: 1, y: '2' } }, { ...proposal, position: { x: 1, y: 2, z: 3 } },
  ]) {
    assert.throws(() => reviewNoteProposal(workspace, JSON.stringify(value)));
  }
  assert.throws(() => reviewNoteProposal(workspace, '{'), /invalid JSON/);
  const overflow = JSON.stringify(proposal).replace('"x":-12.5', '"x":1e999');
  assert.throws(() => reviewNoteProposal(workspace, overflow), /finite/);
  assert.throws(() => applyNoteProposal(workspace, { ...proposal, position: { x: NaN, y: 0 } }, 'new'), /finite/);
});

test('review rejects duplicate JSON members, including escaped keys, without treating quoted text as fields', () => {
  const workspace = exampleWorkspace();
  const json = JSON.stringify(proposal);
  const duplicates = [
    json.replace('"version":1', '"version":2,"version":1'),
    json.replace('"x":-12.5', '"\\u0078":100,"x":-12.5'),
  ];
  for (const input of duplicates) assert.throws(() => reviewNoteProposal(workspace, input), /duplicate JSON/);
  const text = 'One: "nested": two\\three';
  assert.equal(reviewNoteProposal(workspace, JSON.stringify({ ...proposal, text })).proposal.text, text);
});

test('review enforces its size limit in UTF-8 bytes and accepts the exact boundary', () => {
  const workspace = exampleWorkspace();
  const json = JSON.stringify(proposal);
  const atLimit = json + ' '.repeat(MAX_NOTE_PROPOSAL_BYTES - Buffer.byteLength(json));
  assert.equal(reviewNoteProposal(workspace, atLimit).proposal.text, proposal.text);
  assert.throws(() => reviewNoteProposal(workspace, atLimit + ' '), /64 KiB/);
  const unicode = JSON.stringify({ ...proposal, text: '中'.repeat(25000) });
  assert.ok(unicode.length < MAX_NOTE_PROPOSAL_BYTES);
  assert.throws(() => reviewNoteProposal(workspace, unicode), /64 KiB/);
});

test('review and apply reject missing destinations, and apply rejects colliding note or placement IDs', () => {
  const workspace = exampleWorkspace();
  const review = reviewNoteProposal(workspace, JSON.stringify(proposal));
  const removed = removeBoardTree(workspace, 'details');
  const before = structuredClone(removed);
  assert.throws(() => reviewNoteProposal(removed, JSON.stringify(proposal)), /destination board/);
  assert.throws(() => applyNoteProposal(removed, review.proposal, 'approved'), /destination board/);
  assert.deepEqual(removed, before);
  assert.throws(() => applyNoteProposal(workspace, review.proposal, 'before'), /duplicate/);
  assert.throws(() => applyNoteProposal(workspace, review.proposal, 'reference'), /duplicate/);
  assert.equal(workspace.boards[1].notes.length, 1);
});
