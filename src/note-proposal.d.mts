import type { StickyNote, Workspace } from './workspace.mjs';

export const MAX_NOTE_PROPOSAL_BYTES: number;

export type NoteProposal = {
  format: 'solocanvas.note-proposal';
  version: 1;
  boardId: string;
  position: StickyNote['position'];
  text: string;
};

export type NoteProposalReview = {
  boardTitle: string;
  proposal: NoteProposal;
};

export function reviewNoteProposal(workspace: Workspace, rawJson: string): NoteProposalReview;
export function applyNoteProposal(workspace: Workspace, proposal: NoteProposal, noteId: string): Workspace;