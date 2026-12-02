import { useId, useRef, useState } from 'react';
import type { WorkspaceBoard } from './workspace.mjs';

export function boardsByArea(boards: WorkspaceBoard[]) {
  const groups = new Map<string, WorkspaceBoard[]>();
  for (const board of boards) {
    const area = board.group?.trim() ?? '';
    const group = groups.get(area);
    if (group) group.push(board);
    else groups.set(area, [board]);
  }
  return [...groups];
}

export default function ProjectAreaEditor({ board, onApply }: {
  board: WorkspaceBoard;
  onApply: (area: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const hint = useId();
  const [draft, setDraft] = useState('');

  function open() {
    setDraft(board.group?.trim() ?? '');
    dialog.current?.showModal();
  }

  return <>
    <button className="project-area-trigger" ref={trigger} type="button" aria-haspopup="dialog" onClick={open}>
      Set project area
    </button>
    <dialog ref={dialog} className="board-action-dialog project-area-dialog" aria-labelledby={heading}
      onClose={() => trigger.current?.focus({ preventScroll: true })}>
      <form onSubmit={event => {
        event.preventDefault();
        const area = draft.trim();
        if (area !== (board.group?.trim() ?? '')) onApply(area);
        dialog.current?.close();
      }}>
        <h2 id={heading}>Set project area</h2>
        <p>{board.title}</p>
        <label>Project area<input autoFocus value={draft}
          aria-describedby={hint} onChange={event => setDraft(event.target.value)} /></label>
        <small id={hint}>Enter a task or team name. Leave blank to remove the assignment.</small>
        <div className="actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="primary">Apply</button>
        </div>
      </form>
    </dialog>
  </>;
}
