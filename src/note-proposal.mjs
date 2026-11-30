import { addNote } from './workspace.mjs';

export const MAX_NOTE_PROPOSAL_BYTES = 64 * 1024;

function hasExactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function proposalBoard(workspace, proposal) {
  if (!hasExactKeys(proposal, ['format', 'version', 'boardId', 'position', 'text'])) {
    throw new Error('A note proposal must contain exactly format, version, boardId, position, and text.');
  }
  if (proposal.format !== 'solocanvas.note-proposal' || proposal.version !== 1) {
    throw new Error('Use the solocanvas.note-proposal format, version 1.');
  }
  if (typeof proposal.boardId !== 'string' || proposal.boardId.length === 0) {
    throw new Error('The proposal needs a destination board ID.');
  }
  if (!hasExactKeys(proposal.position, ['x', 'y']) ||
      !Number.isFinite(proposal.position.x) || !Number.isFinite(proposal.position.y)) {
    throw new Error('The note position must contain only finite numbers for x and y.');
  }
  if (typeof proposal.text !== 'string' || !proposal.text.trim()) {
    throw new Error('The proposed note must contain nonblank plain text.');
  }
  const board = workspace.boards.find(item => item.id === proposal.boardId);
  if (!board) throw new Error('The destination board was not found in this workspace.');
  return board;
}

export function reviewNoteProposal(workspace, rawJson) {
  if (typeof rawJson !== 'string') throw new Error('Choose a JSON note proposal.');
  if (rawJson.length > MAX_NOTE_PROPOSAL_BYTES || new TextEncoder().encode(rawJson).byteLength > MAX_NOTE_PROPOSAL_BYTES) {
    throw new Error('Use a note proposal of 64 KiB or less.');
  }
  let proposal;
  try {
    proposal = JSON.parse(rawJson);
  } catch {
    throw new Error('The note proposal contains invalid JSON.');
  }
  const board = proposalBoard(workspace, proposal);
  // JSON.parse keeps the last duplicate. In this fixed schema every unquoted
  // colon must belong to one of the proposal or position object's own members.
  let members = 0;
  for (const token of rawJson.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) {
    if (token[0] === ':') members++;
  }
  if (members !== Object.keys(proposal).length + Object.keys(proposal.position).length) {
    throw new Error('The note proposal contains duplicate JSON fields.');
  }
  return { boardTitle: board.title, proposal };
}

export function applyNoteProposal(workspace, proposal, noteId) {
  const board = proposalBoard(workspace, proposal);
  return addNote(workspace, board.id, { id: noteId, position: proposal.position, text: proposal.text });
}
