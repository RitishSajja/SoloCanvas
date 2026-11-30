import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { applyNoteProposal, MAX_NOTE_PROPOSAL_BYTES, reviewNoteProposal, type NoteProposalReview as ReviewedNote } from './note-proposal.mjs';
import type { Workspace } from './workspace.mjs';
import './note-proposal.css';

type Props = {
  workspace: Workspace;
  onApply: (next: Workspace, destination: string) => void;
};

function ProposalDialog({ workspace, onApply, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const readAttempt = useRef(0);
  const [raw, setRaw] = useState('');
  const [review, setReview] = useState<ReviewedNote | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    input.current?.focus();
    return () => {
      readAttempt.current++;
      element.close();
    };
  }, []);

  useEffect(() => {
    if (review) previewHeading.current?.focus();
  }, [review]);

  function edit(value: string) {
    readAttempt.current++;
    setRaw(value);
    setReading(false);
    setReview(null);
    setError('');
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    edit('');
    if (file.size > MAX_NOTE_PROPOSAL_BYTES) {
      setError(`Choose a proposal file of ${MAX_NOTE_PROPOSAL_BYTES / 1024} KiB or less.`);
      return;
    }
    setReading(true);
    const attempt = readAttempt.current;
    try {
      const bytes = await file.arrayBuffer();
      if (attempt === readAttempt.current) {
        setRaw(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      }
    } catch {
      if (attempt === readAttempt.current) setError('Could not read this file as UTF-8 JSON.');
    } finally {
      if (attempt === readAttempt.current) setReading(false);
    }
  }

  function preview() {
    try {
      setReview(reviewNoteProposal(workspace, raw));
      setError('');
    } catch (cause) {
      setReview(null);
      setError(cause instanceof Error ? cause.message : 'Could not review the proposal.');
    }
  }

  function add() {
    if (!review) return;
    try {
      const current = reviewNoteProposal(workspace, raw);
      if (current.boardTitle !== review.boardTitle) {
        setReview(current);
        setError('The destination board was renamed. Review its new name before adding the note.');
        return;
      }
      const next = applyNoteProposal(workspace, current.proposal, crypto.randomUUID());
      onApply(next, current.boardTitle);
      onClose();
    } catch (cause) {
      setReview(null);
      setError(cause instanceof Error ? cause.message : 'Could not add the sticky note.');
    }
  }

  return <dialog ref={dialog} className="note-proposal-dialog" aria-labelledby={headingId}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2 id={headingId}>Review note proposal</h2>
    <label>Proposal JSON<textarea ref={input} rows={5} spellCheck={false} value={raw}
      onChange={event => edit(event.target.value)} /></label>
    <label>Upload proposal JSON<input type="file" accept=".json,application/json" onChange={upload} /></label>
    {reading && <p aria-live="polite">Reading file…</p>}
    {error && <p role="alert">{error}</p>}
    {review && <section className="note-proposal-preview" aria-label="Proposed sticky note">
      <h3 ref={previewHeading} tabIndex={-1}>Proposed sticky note</h3>
      <dl>
        <dt>Destination board</dt><dd>{review.boardTitle}</dd>
        <dt>Board ID</dt><dd>{review.proposal.boardId}</dd>
        <dt>X</dt><dd>{review.proposal.position.x}</dd>
        <dt>Y</dt><dd>{review.proposal.position.y}</dd>
        <dt>Note text</dt><dd><pre>{review.proposal.text}</pre></dd>
      </dl>
    </section>}
    <div className="note-proposal-actions">
      <button type="button" onClick={() => onClose()}>Cancel</button>
      {review
        ? <button type="button" className="primary" onClick={add}>Add sticky note</button>
        : <button type="button" className="primary" disabled={reading || !raw.trim()} onClick={preview}>Preview proposal</button>}
    </div>
  </dialog>;
}

export default function NoteProposalReview({ workspace, onApply }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(false);

  return <>
    <button ref={trigger} type="button" aria-haspopup="dialog" onClick={() => setOpened(true)}>
      Review note proposal
    </button>
    {opened && <ProposalDialog workspace={workspace} onApply={onApply} onClose={() => {
      setOpened(false);
      requestAnimationFrame(() => trigger.current?.focus());
    }} />}
  </>;
}
