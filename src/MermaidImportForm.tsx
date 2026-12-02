import type { ChangeEvent } from 'react';
import './mermaid-import.css';
import { MAX_MERMAID_IMPORT_BYTES, type MermaidImportDiagram } from './mermaid-import.mjs';

type Props = {
  text: string;
  fileName: string;
  title: string;
  error: string;
  busy: boolean;
  preview: { diagram: MermaidImportDiagram; version: number } | null;
  revision: number;
  onFile: (event: ChangeEvent<HTMLInputElement>) => void;
  onText: (text: string) => void;
  onTitle: (title: string) => void;
  onPreview: () => void;
  onCreate: () => void;
  onCancelPreview: () => void;
  inDialog?: boolean;
};

export default function MermaidImportForm({
  text, fileName, title, error, busy, preview, revision, onFile, onText, onTitle, onPreview,
  onCreate, onCancelPreview, inDialog = false,
}: Props) {
  const diagram = preview?.diagram;
  const labels = diagram && new Map(diagram.nodes.map(node => [node.id, node.label]));
  return <section aria-label={inDialog ? undefined : 'Import Mermaid diagram'}>
    <h2>Import Mermaid diagram</h2>
    <p>Paste a SoloCanvas <code>flowchart LR</code> export or choose a local file up to 5 MiB.
      Review the components and relationships before creating a separate board. Save the workspace to keep it.</p>
    <label>Choose Mermaid text file<input type="file" accept=".mmd,.mermaid,.txt,text/plain"
      aria-label="Choose Mermaid file" onChange={onFile} disabled={busy} /></label>
    {fileName && <p>Loaded {fileName}. Edit the text below or preview it.</p>}
    <label>Mermaid flowchart<textarea aria-label="Mermaid flowchart" rows={8} maxLength={MAX_MERMAID_IMPORT_BYTES}
      value={text} disabled={busy} onChange={event => onText(event.target.value)} autoFocus={inDialog} /></label>
    <button type="button" onClick={onPreview} disabled={busy || !text}>Preview Mermaid import</button>
    {error && <p role="alert">{error}</p>}
    {preview && (preview.version !== revision
      ? <p role="alert">Workspace changed after preview. Preview the diagram again before creating a board.</p>
      : <>
        <p>{preview.diagram.nodes.length} component(s) and {preview.diagram.edges.length} relationship(s) will be imported. Layout and shared-card identity are not preserved.</p>
        <details><summary>Review components</summary><ol>
          {preview.diagram.nodes.map(node => <li key={node.id}>{node.label || 'Untitled'}</li>)}
        </ol></details>
        <details><summary>Review relationships</summary><ol>
          {preview.diagram.edges.map((edge, index) => <li key={index}>
            {labels?.get(edge.source)} → {labels?.get(edge.target)}{edge.label ? ` — ${edge.label}` : ''}
          </li>)}
        </ol></details>
        <label>New board name<input aria-label="New Mermaid board name" value={title}
          onChange={event => onTitle(event.target.value)} /></label>
        <button type="button" onClick={onCreate} disabled={busy || !title.trim()}>Create new board from preview</button>
        <button type="button" onClick={onCancelPreview} disabled={busy}>Cancel preview</button>
      </>)}
  </section>;
}
