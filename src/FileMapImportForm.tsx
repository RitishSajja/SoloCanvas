import type { ChangeEvent } from 'react';
import { partitionSelectedFiles, validateFilePaths } from './file-map.mjs';

export type SkippedFile = { path: string; reason: string };

export type FileMapDraft = {
  pickedFiles: File[];
  selectedFiles: File[];
  ignoredFiles: File[];
  paths: string[];
  excludeGenerated: boolean;
  includeSource: boolean;
  error: string;
  skipped: SkippedFile[];
};

export function emptyFileMapDraft(excludeGenerated = true): FileMapDraft {
  return { pickedFiles: [], selectedFiles: [], ignoredFiles: [], paths: [],
    excludeGenerated, includeSource: false, error: '', skipped: [] };
}

function selectFiles(files: File[], excludeGenerated: boolean): FileMapDraft {
  const next = emptyFileMapDraft(excludeGenerated);
  if (!files.length) return next;
  const { retained, ignored } = partitionSelectedFiles(files, excludeGenerated);
  next.pickedFiles = files;
  next.ignoredFiles = ignored;
  try {
    next.paths = validateFilePaths(retained.map(file => file.webkitRelativePath || file.name));
    next.selectedFiles = retained;
  } catch (error) {
    next.error = error instanceof Error ? error.message : 'Could not use these files.';
  }
  return next;
}

export function SkippedSources({ files }: { files: SkippedFile[] }) {
  return <section aria-label="Files without source text">
    <p>These files were added by path only:</p>
    <ul>{files.map(file => <li key={file.path}>{file.path}: {file.reason}</li>)}</ul>
  </section>;
}

export default function FileMapImportForm({ draft, onChange, onCreate, busy, inDialog }: {
  draft: FileMapDraft;
  onChange: (draft: FileMapDraft) => void;
  onCreate: () => void;
  busy: boolean;
  inDialog: boolean;
}) {
  function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (files.length) onChange(selectFiles(files, draft.excludeGenerated));
  }

  return <section aria-label={inDialog ? undefined : 'Create file map'}>
    <h2>{inDialog ? 'Create code map from files' : 'Create a board from files'}</h2>
    <p>Choose up to 100 files. By default, only file paths and metadata are included.</p>
    <label>Choose files<input type="file" multiple aria-label="Choose files for map" onChange={pick} disabled={busy} /></label>
    <label>Choose folder<input type="file" multiple {...{ webkitdirectory: '' }}
      aria-label="Choose folder for map" onChange={pick} disabled={busy} /></label>
    <label><input type="checkbox" checked={draft.excludeGenerated} disabled={busy}
      onChange={event => onChange(selectFiles(draft.pickedFiles, event.target.checked))} />
      Exclude common generated folders from folder selection</label>
    {draft.ignoredFiles.length > 0 && <details><summary>{draft.ignoredFiles.length} file(s) excluded from generated folders</summary>
      <ul>{draft.ignoredFiles.slice(0, 25).map((file, index) => <li key={index}>{file.webkitRelativePath || file.name}</li>)}</ul>
      {draft.ignoredFiles.length > 25 && <p>And {draft.ignoredFiles.length - 25} more.</p>}
    </details>}
    <label><input type="checkbox" checked={draft.includeSource} disabled={busy}
      onChange={event => onChange({ ...draft, includeSource: event.target.checked })} />
      Include source text for JS, TS and Python files (up to 64 KiB each, 512 KiB total)</label>
    {draft.error && <p role="alert">{draft.error}</p>}
    {draft.skipped.length > 0 && <SkippedSources files={draft.skipped} />}
    {draft.paths.length > 0 && <>
      <p>{draft.paths.length} file(s) selected:</p>
      <ul>{draft.paths.map(path => <li key={path}>{path}</li>)}</ul>
      <button type="button" onClick={onCreate} disabled={busy}>Create file map board</button>
    </>}
  </section>;
}
