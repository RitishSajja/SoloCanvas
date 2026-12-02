import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, Handle, Position, type Node as FlowNode, type NodeChange, type NodeProps, type EdgeChange, type Connection, type ReactFlowInstance } from '@xyflow/react';
import { addBoard, addMiniBoard, addNote, createMermaidBoard, placeCard, projectBoard, updateCard, updateNote, removeNote, updatePlacementShape, renameBoard, setBoardGroup, removeBoardTree, removePlacementTree, getMiniBoard, getBoardBreadcrumbs, findCards, findCardPlacements, type ComponentShape, type Workspace } from './workspace.mjs';
import { openWorkspace, parseWorkspace, writeWorkspaceLocked, type WorkspaceSnapshot } from './workspace-storage.mjs';
import { createFileMap, validateFilePaths, readSelectedSources, partitionSelectedFiles, selectedFileDetails } from './file-map.mjs';
import { exportBoardMermaid } from './mermaid-export.mjs';
import { MAX_MERMAID_IMPORT_BYTES, parseMermaidFlowchart, type MermaidImportDiagram } from './mermaid-import.mjs';
import type { Suggestion, Diagnostic } from './dependency-map.mjs';
import { startDependencyAnalysis } from './analysis-client.mjs';
import { addSuggestedDependencies } from './dependency-apply.mjs';
import WorkspaceRecovery from './WorkspaceRecovery';
import LegacyBoardRecovery from './LegacyBoardRecovery';

import EditCard from './EditCard';
import BoardNameEditor from './BoardNameEditor';
import ProjectAreaEditor, { boardsByArea } from './ProjectArea';
import NoteProposalReview from './NoteProposalReview';
import { buildComponentSummaries, ComponentDetails, FileSource, type ComponentSummary } from './component-summary';
import FileAttachments from './FileAttachments';
import RefreshCodeMap from './RefreshCodeMap';
import BoardContextPreview from './BoardContextPreview';
import { STICKY_NOTE_SIZE } from './spatial-context.mjs';
import DependencyExplorer from './DependencyExplorer';
import { isInferredDependency } from './refresh-dependencies.mjs';
import DeleteControl, { deletionWarning } from './DeleteControl';
import { getBoardTree } from './workspace.mjs';
import { changeAttachment, type FileScope, type WorkspaceAttachment, type WorkspaceBoard } from './workspace.mjs';

const suggestionKey = (item: Suggestion) => JSON.stringify([item.sourceNodeId, item.targetNodeId]);
const stickyNodeType = 'stickyNote';
type StickyNodeData = { label: string; edit: (text: string) => void; select: () => void; remove: () => void };
const componentNodeType = 'workspaceComponent';
type ComponentNodeData = {
  label: string;
  editOnMount: boolean;
  shape: ComponentShape;
  summary?: ComponentSummary;
  files?: ReactNode;
  remove: () => void;
  select: () => void;
  rename: (label: string) => void;
  open: (label: string) => void;
};
function WorkspaceComponentNode({ data, selected, width, height }: NodeProps<FlowNode<ComponentNodeData, typeof componentNodeType>>) {
  return <EditCard className={`workspace-component-card shape-${data.shape}${selected ? ' is-selected' : ''}`}
    accessibleName={`Component ${data.label || 'Untitled component'}`} label={data.label}
    fieldLabel="Shared component name" editOnMount={data.editOnMount} readyForFocus={!!width && !!height}
    onFocus={data.select} onCommit={data.rename} onOpen={data.open}>
    {title => <>
    <Handle type="target" position={Position.Left} />
    <span className="item-delete-wrap" data-card-control><DeleteControl label={`Delete component ${data.label || 'Untitled component'}`} onDelete={data.remove} /></span>
    <span className="workspace-component-mark" aria-hidden="true" />
    <div className="workspace-component-copy">
      <small>{data.summary?.filePath ? 'FILE' : 'COMPONENT'}{data.summary?.board && ' · CONTAINS BOARD'}</small><strong>{title || 'Untitled component'}</strong>
      <ComponentDetails summary={data.summary} />
      {data.summary?.filePath && data.summary.sourceText !== undefined &&
        <FileSource path={data.summary.filePath} text={data.summary.sourceText} />}
      {data.files && <div className="nodrag nopan" data-card-control>{data.files}</div>}
    </div>
    <Handle type="source" position={Position.Right} />
    </>}
  </EditCard>;
}
function StickyNoteNode({ data }: NodeProps<FlowNode<StickyNodeData, typeof stickyNodeType>>) {
  return <article className="workspace-sticky-note" aria-label="Sticky note">
    <DeleteControl label="Delete sticky note" onDelete={data.remove} />
    <textarea aria-label="Sticky note text" className="nodrag nopan nowheel" placeholder="Write a note…"
      value={data.label} onFocus={data.select} onChange={event => data.edit(event.target.value)}
      onKeyDown={event => event.stopPropagation()} />
  </article>;
}
const nodeTypes = { [componentNodeType]: WorkspaceComponentNode, [stickyNodeType]: StickyNoteNode };

export default function WorkspacePilot({ onClose, initialWorkspace, initialMessage }: {
  onClose?: (saved: boolean) => void;
  initialWorkspace?: Workspace | null;
  initialMessage?: string;
}) {
  const [initial] = useState(() => openWorkspace());
  const [workspace, setWorkspace] = useState<Workspace | null>(initialWorkspace ?? (initial.ok ? initial.workspace : null));
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(initial.ok ? initial.snapshot : null);
  const [boardId, setBoardId] = useState(() => (initialWorkspace ?? (initial.ok ? initial.workspace : null))?.boards.find(item => !item.parentPlacement)?.id ?? '');
  const [workspaceView, setWorkspaceView] = useState<'overview' | 'board'>('overview');
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsToggle = useRef<HTMLButtonElement>(null);
  const toolsClose = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (toolsOpen) toolsClose.current?.focus();
  }, [toolsOpen]);
  function closeTools() {
    setToolsOpen(false);
    toolsToggle.current?.focus();
  }
  const [cardId, setCardId] = useState('');
  const reuseDialog = useRef<HTMLDialogElement>(null);
  const reuseTrigger = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState('');
  const [searchSource, setSearchSource] = useState(false);
  const [filePaths, setFilePaths] = useState<string[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [pickedFiles, setPickedFiles] = useState<File[]>([]);
  const [ignoredFiles, setIgnoredFiles] = useState<File[]>([]);
  const [excludeGenerated, setExcludeGenerated] = useState(true);
  const [includeSource, setIncludeSource] = useState(false);
  const [mapReport, setMapReport] = useState<{ path: string; reason: string }[]>([]);
  const [mapError, setMapError] = useState('');
  const [analysis, setAnalysis] = useState<{ boardId: string; version: number; suggestions: Suggestion[]; diagnostics: Diagnostic[] } | null>(null);
  const [analysisError, setAnalysisError] = useState('');
  const [mermaidText, setMermaidText] = useState('');
  const [mermaidFileName, setMermaidFileName] = useState('');
  const [mermaidPreview, setMermaidPreview] = useState<{ diagram: MermaidImportDiagram; version: number } | null>(null);
  const [mermaidBoardTitle, setMermaidBoardTitle] = useState('Imported Mermaid diagram');
  const [mermaidError, setMermaidError] = useState('');
  const analysisTask = useRef<ReturnType<typeof startDependencyAnalysis> | null>(null);
  const [selectedSuggestions, setSelectedSuggestions] = useState<Set<string>>(() => new Set());
  const [candidateChoices, setCandidateChoices] = useState<Record<number, string>>({});
  const currentBoardId = useRef(boardId); currentBoardId.current = boardId;
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null);
  const parentViews = useRef(new Map<string, ReturnType<ReactFlowInstance['getViewport']>>());
  const viewportToRestore = useRef<string | null>(null);
  const canvas = useRef<HTMLElement>(null);
  const keepViewForNotes = useRef<{ boardId: string; count: number } | null>(null);
  const [navigation, setNavigation] = useState<{ boardId: string; nodeId: string; focusCard: boolean } | null>(null);
  const [selectedNode, setSelectedNode] = useState('');
  const newPlacementToName = useRef<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState('');
  const [message, setMessage] = useState(initial.ok ? initialWorkspace ? initialMessage ?? 'Example board loaded. Select Save workspace to keep it on this device.' : 'Workspace opened. Changes are not saved automatically.' : initial.error);
  const [dirty, setDirty] = useState(Boolean(initialWorkspace));
  const [busy, setBusy] = useState(false);
  const editVersion = useRef(0);
  const inFlight = useRef(false);
  const savedSinceOpen = useRef(false);

  const changed = (next: Workspace) => { editVersion.current += 1; savedSinceOpen.current = false; setWorkspace(next); setDirty(true); };
  const board = workspace?.boards.find(item => item.id === boardId);
  const selectedPlacementId = selectedNode.startsWith('component:') ? selectedNode.slice('component:'.length) : '';
  const selectedNoteId = selectedNode.startsWith('sticky:') ? selectedNode.slice('sticky:'.length) : '';
  const selected = board?.nodes.find(item => item.id === selectedPlacementId);
  const selectedNote = board?.notes.find(item => item.id === selectedNoteId);
  const selectedCard = workspace?.cards.find(item => item.id === selected?.cardId);
  const edge = board?.edges.find(item => item.id === selectedEdge);
  const view = workspace && board ? projectBoard(workspace, board.id) : null;
  const breadcrumbs = workspace && board ? getBoardBreadcrumbs(workspace, board.id) : [];
  const topLevelBoards = workspace?.boards.filter(item => !item.parentPlacement) ?? [];
  const homeAreas = boardsByArea(topLevelBoards);
  const boardAreas = boardsByArea(workspace?.boards ?? []);
  const unassignedLabel = 'Unassigned boards';
  const areaLabelConflict = boardAreas.some(([area]) => !area) &&
    boardAreas.some(([area]) => area.toLowerCase() === unassignedLabel.toLowerCase());
  function areaLabel(area: string) {
    if (!area) return unassignedLabel;
    return areaLabelConflict ? `Project area · ${area}` : area;
  }
  const summaries = useMemo(() => buildComponentSummaries(workspace, boardId), [workspace, boardId]);
  const results = workspace ? findCards(workspace, search, { includeSource: searchSource }) : [];
  const appearances = workspace && selectedCard ? findCardPlacements(workspace, selectedCard.id) : [];
  const manualSuggestions: Suggestion[] = analysis ? Object.entries(candidateChoices).flatMap(([index, targetNodeId]) => {
    const item = analysis.diagnostics[Number(index)];
    const candidate = item?.candidates?.find(option => option.targetNodeId === targetNodeId && !option.alreadyConnected);
    if (!item || !candidate || !item.sourceNodeId || !item.specifier || !item.line || !item.importKind) return [];
    return [{ sourceNodeId: item.sourceNodeId, targetNodeId: candidate.targetNodeId, sourcePath: item.path,
      targetPath: candidate.targetPath, specifier: item.specifier, line: item.line, importKind: item.importKind }];
  }) : [];
  const mermaidLabels = mermaidPreview
    ? new Map(mermaidPreview.diagram.nodes.map(item => [item.id, item.label]))
    : null;
  useEffect(() => {
    if (!navigation || !flow || navigation.boardId !== boardId) return;
    const id = `component:${navigation.nodeId}`;
    let current = true;
    void flow.fitView({ nodes: [{ id }], minZoom: 1, maxZoom: 1 }).then(() => {
      if (!current) return;
      requestAnimationFrame(() => {
        if (!current) return;
        const active = document.activeElement;
        if (navigation.focusCard && (active === document.body || active?.closest('[hidden]'))) {
          canvas.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] .workspace-component-card`)
            ?.focus({ preventScroll: true });
        }
        setNavigation(null);
      });
    });
    return () => { current = false; };
  }, [navigation, flow, boardId]);
  useEffect(() => {
    if (workspaceView !== 'board' || !flow || !board || navigation?.boardId === boardId) return;
    const keep = keepViewForNotes.current;
    keepViewForNotes.current = null;
    if (keep?.boardId === board.id && keep.count === board.notes.length) return;
    const frame = window.requestAnimationFrame(() => {
      const saved = viewportToRestore.current === boardId ? parentViews.current.get(boardId) : undefined;
      viewportToRestore.current = null;
      if (saved) void flow.setViewport(saved);
      else void flow.fitView({ padding: 0.18 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [boardId, flow, workspaceView, view?.nodes.length, board?.notes.length]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const openPlacement = (targetBoardId: string, targetNodeId: string) => {
    setWorkspaceView('board'); setBoardId(targetBoardId); setSelectedNode(`component:${targetNodeId}`); setSelectedEdge('');
    const focusCard = window.matchMedia('(max-width: 760px)').matches;
    if (focusCard) setToolsOpen(false);
    setNavigation({ boardId: targetBoardId, nodeId: targetNodeId, focusCard });
  };
  const openBoard = (targetBoardId: string) => {
    const child = workspaceView === 'board' ? breadcrumbs.find(crumb => crumb.parentBoardId === targetBoardId) : undefined;
    viewportToRestore.current = child ? targetBoardId : null;
    setWorkspaceView('board'); setBoardId(targetBoardId);
    setSelectedNode(child?.parentNodeId ? `component:${child.parentNodeId}` : ''); setSelectedEdge('');
  };
  const openOverview = () => {
    setToolsOpen(false);
    setWorkspaceView('overview'); setSelectedNode(''); setSelectedEdge('');
  };
  useEffect(() => () => { analysisTask.current?.cancel(); }, []);

  const createBoard = () => {
    if (!workspace) return;
    const title = window.prompt('Name the new board', 'New board');
    if (title === null || !title.trim()) return;
    const id = crypto.randomUUID();
    changed(addBoard(workspace, id, title.trim())); openBoard(id);
  };
  const boardNameEditor = (item: WorkspaceBoard, onOpen?: () => void) =>
    <BoardNameEditor key={item.id} title={item.title} onOpen={onOpen}
      onRename={name => { if (workspace) changed(renameBoard(workspace, item.id, name)); }} />;
  const deleteBoard = (id: string) => {
    if (!workspace || topLevelBoards[0]?.id === id) return;
    const tree = getBoardTree(workspace, id);
    const target = tree[0];
    if (!target) return;
    const warning = deletionWarning(workspace, tree, tree.length - 1);
    if (!window.confirm([`Delete board “${target.title}”?`, warning, 'Save workspace to make this permanent.'].filter(Boolean).join('\n\n'))) return;
    const parent = target.parentPlacement;
    const next = removeBoardTree(workspace, id);
    changed(next);
    if (next.boards.some(item => item.id === boardId)) return;
    if (parent) {
      setBoardId(parent.boardId); setSelectedNode(`component:${parent.nodeId}`);
    } else {
      setBoardId(next.boards.find(item => !item.parentPlacement)?.id ?? '');
      setSelectedNode('');
    }
    setSelectedEdge('');
  };
  const boardDeleteControl = (id: string) => {
    const target = workspace?.boards.find(item => item.id === id);
    if (!target || id === topLevelBoards[0]?.id) return null;
    return <DeleteControl label={`Delete board ${target.title}`} onDelete={() => deleteBoard(id)} />;
  };
  const updateFileSelection = (files: File[], exclude: boolean) => {
    const { retained, ignored } = partitionSelectedFiles(files, exclude);
    setIgnoredFiles(ignored); setIncludeSource(false); setMapReport([]);
    try {
      setFilePaths(validateFilePaths(retained.map(file => file.webkitRelativePath || file.name)));
      setSelectedFiles(retained); setMapError('');
    } catch (error) {
      setFilePaths([]); setSelectedFiles([]);
      setMapError(error instanceof Error ? error.message : 'Could not use these files.');
    }
  };
  const selectMapFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (files.length === 0) return;
    setPickedFiles(files); updateFileSelection(files, excludeGenerated);
  };
  const addFileMap = async () => {
    if (!workspace || filePaths.length === 0 || inFlight.current) return;
    const title = window.prompt('Name the file map board', 'File map');
    if (title === null || !title.trim()) return;
    const version = editVersion.current;
    inFlight.current = true; setBusy(true);
    try {
      const result = includeSource
        ? await readSelectedSources(selectedFiles.map(file => ({ path: file.webkitRelativePath || file.name, file })))
        : { contents: new Map<string, string>(), skipped: [] };
      if (version !== editVersion.current) {
        setMapError('The workspace changed while reading files. Your edits were kept; create the map again.');
        return;
      }
      const id = crypto.randomUUID();
      const next = createFileMap(workspace, id, title, filePaths, () => crypto.randomUUID(), result.contents, selectedFileDetails(selectedFiles));
      changed(next); setBoardId(id); setSelectedNode(''); setSelectedEdge('');
      setFilePaths([]); setSelectedFiles([]); setPickedFiles([]); setIgnoredFiles([]); setIncludeSource(false); setMapReport(result.skipped); setMapError('');
      setMessage('File map created. Select Save workspace to keep it on this device.');
    } catch (error) {
      setMapError(error instanceof Error ? error.message : 'Could not create the file map.');
    } finally { inFlight.current = false; setBusy(false); }
  };
  const analyzeImports = async () => {
    if (!workspace || !board || inFlight.current) return;
    const version = editVersion.current;
    const analyzedBoard = board.id;
    inFlight.current = true; setBusy(true); setAnalysis(null); setAnalysisError('');
    let task: ReturnType<typeof startDependencyAnalysis> | null = null;
    try {
      task = startDependencyAnalysis(workspace, analyzedBoard);
      analysisTask.current = task;
      const result = await task.promise;
      if (version !== editVersion.current || currentBoardId.current !== analyzedBoard) {
        setAnalysisError('The workspace or board changed. Analyze again.');
        return;
      }
      setSelectedSuggestions(new Set(result.suggestions.map(suggestionKey))); setCandidateChoices({});
      setAnalysis({ boardId: analyzedBoard, version, ...result });
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Could not analyze imports.');
    } finally { if (analysisTask.current === task) analysisTask.current = null; inFlight.current = false; setBusy(false); }
  };
  const applyImports = async () => {
    if (!workspace || !board || !analysis || inFlight.current ||
        analysis.boardId !== board.id || analysis.version !== editVersion.current || (selectedSuggestions.size === 0 && manualSuggestions.length === 0)) return;
    inFlight.current = true; setBusy(true); setAnalysisError('');
    try {
      if (analysis.version !== editVersion.current || currentBoardId.current !== board.id) {
        setAnalysisError('The workspace or board changed. Analyze again.'); return;
      }
      const selected = [...analysis.suggestions.filter(item => selectedSuggestions.has(suggestionKey(item))), ...manualSuggestions];
      if (selected.length === 0) return;
      changed(addSuggestedDependencies(workspace, board.id, selected, () => crypto.randomUUID()));
      setAnalysis(null); setMessage('Relationships added. Select Save workspace to keep them.');
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Could not add relationships.');
    } finally { inFlight.current = false; setBusy(false); }
  };
  const addComponent = () => {
    if (!workspace || !board) return;
    const next = structuredClone(workspace);
    const card = { id: crypto.randomUUID(), data: { label: 'New component' } };
    next.cards.push(card);
    const target = next.boards.find(item => item.id === board.id)!;
    const index = target.nodes.length;
    const placementId = crypto.randomUUID();
    target.nodes.push({ id: placementId, cardId: card.id, shape: 'pill', position: { x: 60 + (index % 4) * 260, y: 60 + Math.floor(index / 4) * 130 } });
    newPlacementToName.current = placementId;
    changed(next);
  };
  const reuse = () => {
    if (!workspace || !board || !cardId) return;
    const index = board.nodes.length;
    changed(placeCard(workspace, board.id, cardId, { id: crypto.randomUUID(), position: { x: 60 + (index % 4) * 260, y: 60 + Math.floor(index / 4) * 130 } }));
  };
  const editOrOpenComponent = (placementId: string, title: string, open: boolean) => {
    if (!workspace || !board) return;
    const placement = board.nodes.find(item => item.id === placementId);
    const card = workspace.cards.find(item => item.id === placement?.cardId);
    if (!placement || !card) return;
    title = title.trim() || String(card.data.label ?? '');
    let next = workspace;
    if (String(card.data.label ?? '') !== title) {
      next = updateCard(next, card.id, { ...card.data, label: title });
    }
    let destination = open ? getMiniBoard(next, board.id, placementId)?.id : undefined;
    if (open && !destination) {
      destination = crypto.randomUUID();
      next = addMiniBoard(next, board.id, placementId, destination, `${title.trim() || 'Component'} board`);
    }
    if (next !== workspace) changed(next);
    if (destination) {
      if (flow) parentViews.current.set(board.id, flow.getViewport());
      openBoard(destination);
    }
  };
  const addStickyNote = () => {
    if (!workspace || !board) return;
    const note = { id: crypto.randomUUID(), text: '', position: { x: 90 + board.notes.length * 28, y: 90 + board.notes.length * 28 } };
    changed(addNote(workspace, board.id, note)); setSelectedNode(`sticky:${note.id}`); setSelectedEdge('');
  };
  const removePlacement = (placementId: string) => {
    if (!workspace || !board) return;
    const placement = board.nodes.find(node => node.id === placementId);
    if (!placement) return;
    const nested = getMiniBoard(workspace, board.id, placementId);
    const tree = nested ? getBoardTree(workspace, nested.id) : [];
    const warning = deletionWarning(workspace, tree, tree.length, placement.cardId);
    if (warning && !window.confirm('Remove this component from the board?\n\n' + warning + '\n\nSave workspace to make this permanent.')) return;
    changed(removePlacementTree(workspace, board.id, placementId)); setSelectedNode(''); setSelectedEdge('');
  };
  const deleteNote = (id: string) => {
    if (!workspace || !board) return;
    changed(removeNote(workspace, board.id, id)); setSelectedNode('');
  };

  const moveNodes = (changes: NodeChange[]) => {
    const selections = changes.filter(change => change.type === 'select');
    const chosen = selections.filter(change => change.selected).slice(-1)[0];
    if (chosen) { setSelectedNode(chosen.id); setSelectedEdge(''); }
    else if (selections.some(change => !change.selected && change.id === selectedNode)) setSelectedNode('');
    const positions = changes.filter(change => change.type === 'position' && change.position);
    const dimensions = changes.filter(change => change.type === 'dimensions' && change.dimensions);
    if (!positions.length && !dimensions.length) return;
    if (positions.length) { editVersion.current += 1; savedSinceOpen.current = false; setDirty(true); }
    setWorkspace(previous => {
      if (!previous) return previous;
      const next = structuredClone(previous);
      const target = next.boards.find(item => item.id === boardId);
      if (!target) return previous;
      for (const change of positions) {
        if (change.type !== 'position' || !change.position) continue;
        if (change.id.startsWith('component:')) {
          const node = target.nodes.find(item => item.id === change.id.slice('component:'.length));
          if (node) node.position = change.position;
        } else if (change.id.startsWith('sticky:')) {
          const note = target.notes.find(item => item.id === change.id.slice('sticky:'.length));
          if (note) note.position = change.position;
        }
      }
      for (const change of dimensions) {
        if (change.type !== 'dimensions' || !change.dimensions) continue;
        const node = change.id.startsWith('component:')
          ? target.nodes.find(item => item.id === change.id.slice('component:'.length))
          : undefined;
        if (node) node.measured = { ...change.dimensions };
      }
      return next;
    });
  };
  const selectEdges = (changes: EdgeChange[]) => {
    const selections = changes.filter(change => change.type === 'select');
    const chosen = selections.filter(change => change.selected).slice(-1)[0];
    if (chosen) { setSelectedEdge(chosen.id); setSelectedNode(''); }
    else if (selections.some(change => !change.selected && change.id === selectedEdge)) setSelectedEdge('');
  };
  const connect = (connection: Connection) => {
    if (!workspace || !board || !connection.source || !connection.target) return;
    if (!connection.source.startsWith('component:') || !connection.target.startsWith('component:')) return;
    const next = structuredClone(workspace);
    const source = connection.source.slice('component:'.length);
    const target = connection.target.slice('component:'.length);
    next.boards.find(item => item.id === board.id)!.edges.push({ ...connection, id: crypto.randomUUID(), source, target, label: '' });
    changed(next);
  };
  const removeNode = () => {
    if (selected) removePlacement(selected.id);
    else if (workspace && board && selectedNote) {
      deleteNote(selectedNote.id);
    }
  };
  const removeEdge = () => {
    if (!workspace || !board || !selectedEdge) return;
    const next = structuredClone(workspace);
    const target = next.boards.find(item => item.id === board.id)!;
    target.edges = target.edges.filter(item => item.id !== selectedEdge);
    changed(next); setSelectedEdge('');
  };
  const renameEdge = (label: string) => {
    if (!workspace || !board || !edge) return;
    const next = structuredClone(workspace);
    const target = next.boards.find(item => item.id === board.id)!.edges.find(item => item.id === edge.id)!;
    target.label = label;
    changed(next);
  };
  const save = async () => {
    if (!workspace || !snapshot || inFlight.current) return;
    if (snapshot.workspaceRaw === null && !window.confirm('Save this workspace on this device? Your existing board is preserved, but older editors will not be able to save it. Export a backup first.')) return;
    inFlight.current = true; setBusy(true);
    const version = editVersion.current;
    try {
      const result = await writeWorkspaceLocked(workspace, snapshot);
      if (!result.ok) { setMessage(result.error); return; }
      setSnapshot(result.snapshot);
      if (version === editVersion.current) { savedSinceOpen.current = true; setDirty(false); setMessage('Workspace saved on this device.'); }
      else setMessage('Saved an earlier version. Newer changes remain unsaved.');
    } finally { inFlight.current = false; setBusy(false); }
  };
  const close = () => {
    if (!onClose || busy) return;
    if (dirty && !window.confirm('Leave the workspace? Unsaved changes will remain only in this workspace session.')) return;
    onClose(savedSinceOpen.current);
  };

  const importWorkspace = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !snapshot || inFlight.current) return;
    if (file.size > 5 * 1024 * 1024) { setMessage('Import failed: file exceeds 5 MB.'); return; }
    inFlight.current = true; setBusy(true);
    try {
      const imported = parseWorkspace(await file.text());
      if (!imported) { setMessage('Import failed: this is not a valid SoloCanvas workspace.'); return; }
      if (!window.confirm('Replace the workspace currently shown with this file? Export unsaved changes first. Saved data changes only when you select Save workspace.')) return;
      parentViews.current.clear();
      viewportToRestore.current = null;
      changed(imported); setBoardId(imported.boards.find(item => !item.parentPlacement)?.id ?? ''); setCardId(''); openOverview();
      setMessage('Workspace imported. Select Save workspace to keep it on this device.');
    } catch {
      setMessage('Import failed: the file could not be read.');
    } finally { inFlight.current = false; setBusy(false); }
  };
  const exportMermaid = () => {
    if (!workspace || !board) return;
    try {
      const diagram = exportBoardMermaid(workspace, board.id);
      const url = URL.createObjectURL(new Blob([diagram], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a'); link.href = url; link.download = 'solocanvas-board.mmd'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setMessage('Mermaid export started. Layout, source text and metadata are not included.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Mermaid export failed.');
    }
  };
  const selectMermaidFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setMermaidError('');
    setMermaidPreview(null);
    if (file.size > MAX_MERMAID_IMPORT_BYTES) {
      setMermaidError('Import failed: diagram exceeds 5 MiB.');
      return;
    }
    const version = editVersion.current;
    inFlight.current = true; setBusy(true);
    try {
      const text = await file.text();
      if (version !== editVersion.current) {
        setMermaidError('The workspace changed while reading the file. Your edits were kept; select the file again.');
        return;
      }
      setMermaidText(text); setMermaidFileName(file.name);
    } catch (error) {
      setMermaidError(error instanceof Error ? `Import failed: ${error.message}` : 'Import failed: the file could not be read.');
    } finally { inFlight.current = false; setBusy(false); }
  };
  const previewMermaid = () => {
    if (!workspace || !mermaidText) return;
    try {
      const diagram = parseMermaidFlowchart(mermaidText);
      setMermaidPreview({ diagram, version: editVersion.current });
      setMermaidError('');
    } catch (error) {
      setMermaidPreview(null);
      setMermaidError(error instanceof Error ? error.message : 'Import failed: could not parse the diagram.');
    }
  };
  const createBoardFromMermaid = () => {
    if (!workspace || !mermaidPreview) return;
    if (mermaidPreview.version !== editVersion.current) {
      setMermaidPreview(null);
      setMermaidError('The workspace changed after preview. Review the diagram again before creating a board.');
      return;
    }
    if (!mermaidBoardTitle.trim()) {
      setMermaidError('Enter a name for the imported board.');
      return;
    }
    if (!window.confirm('Create a separate board from this preview? Existing boards and unsaved edits will be kept. Nothing is saved until you select Save workspace.')) return;
    try {
      const result = createMermaidBoard(workspace, mermaidBoardTitle, mermaidPreview.diagram);
      changed(result.workspace); setBoardId(result.boardId); setSelectedNode(''); setSelectedEdge('');
      setMermaidPreview(null); setMermaidError('');
      setMessage('Mermaid board created. Select Save workspace to keep it on this device.');
    } catch (error) {
      setMermaidError(error instanceof Error ? error.message : 'Could not create the imported board.');
    }
  };
  const exportWorkspace = () => {
    if (!workspace) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(workspace, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'solocanvas-workspace.json'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const cardIds = new Map(board?.nodes.map(node => [node.id, node.cardId]));
  const cardsById = new Map(workspace?.cards.map(card => [card.id, card]));
  const attachmentControls = (scope: FileScope, ownerId: string, items?: WorkspaceAttachment[]) => {
    if (!workspace) return null;
    const version = editVersion.current;
    const change = (value: string | WorkspaceAttachment) => {
      if (version !== editVersion.current) throw new Error('Workspace changed. Choose the file again.');
      changed(changeAttachment(workspace, scope, ownerId, value));
    };
    return <FileAttachments scope={scope === 'workspace' ? 'Workspace' : scope === 'board' ? 'Board' : 'Component'}
      items={items} onAttach={change} onRemove={change} />;
  };
  const flowNodes = view && board && workspace ? [
    ...view.nodes.map(node => ({
      ...node,
      id: `component:${node.id}`,
      type: componentNodeType,
      width: undefined,
      height: undefined,
      initialWidth: undefined,
      initialHeight: undefined,
      style: { ...node.style, width: undefined, height: undefined },
      className: 'workspace-component-node',
      data: {
        label: String(node.data.label ?? ''),
        editOnMount: newPlacementToName.current === node.id,
        shape: board.nodes.find(item => item.id === node.id)?.shape ?? 'pill',
        summary: summaries.get(node.id),
        files: attachmentControls('component', cardIds.get(node.id)!, cardsById.get(cardIds.get(node.id)!)?.attachments),
        remove: () => removePlacement(node.id),
        select: () => {
          if (newPlacementToName.current === node.id) newPlacementToName.current = null;
          setSelectedNode(`component:${node.id}`); setSelectedEdge('');
        },
        rename: (label: string) => editOrOpenComponent(node.id, label, false),
        open: (label: string) => editOrOpenComponent(node.id, label, true),
      },
      selected: selectedNode === `component:${node.id}`,
    })),
    ...board.notes.map(note => ({
      id: `sticky:${note.id}`,
      type: stickyNodeType,
      position: note.position,
      ...STICKY_NOTE_SIZE,
      // These nodes are fixed-size. Keep React Flow from deferring an earlier fit until another note appears.
      measured: STICKY_NOTE_SIZE,
      data: { label: note.text,
        remove: () => deleteNote(note.id),
        edit: (text: string) => changed(updateNote(workspace, board.id, note.id, text)),
        select: () => { setSelectedNode(`sticky:${note.id}`); setSelectedEdge(''); },
      },
      className: 'workspace-sticky-node',
      selected: selectedNode === `sticky:${note.id}`,
    })),
  ] : [];
  const flowEdges = view?.edges.map(item => ({
    ...item,
    className: [item.className, isInferredDependency(item) ? 'inferred-dependency' : 'manual-relationship'].filter(Boolean).join(' '),
    source: `component:${item.source}`,
    target: `component:${item.target}`,
    selected: item.id === selectedEdge,
  })) ?? [];

  function boardGrid(boards: WorkspaceBoard[]) {
    return <div className="workspace-board-grid">{boards.map(item => <article key={item.id} className="workspace-board-card"
      aria-label={`Board ${item.title}`} tabIndex={-1}
      onKeyDown={event => {
        if (event.target === event.currentTarget && event.key === 'Enter') {
          event.preventDefault();
          openBoard(item.id);
        }
      }}>
      <div className="workspace-board-card-icon" aria-hidden="true">▱</div>
      <div className="workspace-board-card-copy">
        {boardNameEditor(item, () => openBoard(item.id))}
        <p>{item.nodes.length} components <span>·</span> {item.notes.length} notes</p>
      </div>
      {boardDeleteControl(item.id)}
    </article>)}</div>;
  }

  return <main className="workspace-app">
    <header className="workspace-header"><div className="workspace-brand"><span className="workspace-brand-mark" aria-hidden="true">S</span><div><strong>SoloCanvas</strong><small>Project workspace</small></div></div><div className="actions">
      {onClose && <button onClick={close}>Back to board</button>}
      {attachmentControls('workspace', '', workspace?.attachments)}
      {workspaceView === 'board' && board && attachmentControls('board', board.id, board.attachments)}
      <details className="workspace-header-tools"><summary>Import / export</summary><div>
        <button onClick={exportWorkspace} disabled={!workspace}>Export workspace</button><button onClick={exportMermaid} disabled={!board}>Export board as Mermaid</button><label className="import-button">Import workspace<input type="file" accept=".json,application/json" aria-label="Import workspace" onChange={importWorkspace} disabled={!snapshot || busy} /></label>
      </div></details>
      <button className="primary" onClick={save} disabled={!workspace || !snapshot || busy}>Save workspace</button>
    </div></header>
    {workspaceView === 'overview' ? <section className="workspace-overview" aria-label="Workspace overview">
      <div className="workspace-overview-hero"><div><p className="workspace-eyebrow">YOUR PROJECT, ORGANIZED</p><h1>Pick up where your ideas live.</h1><p>Boards hold components, notes, and the work nested inside each placement.</p></div><button className="primary" onClick={createBoard} disabled={!workspace}>Create a board</button></div>
      <div className="workspace-overview-heading"><h2>Top-level boards</h2><span>{topLevelBoards.length} board(s)</span></div>
      {topLevelBoards.length === 0 ? <p>No boards yet. Create a board to get started.</p> :
        homeAreas.some(([area]) => area) ? homeAreas.map(([area, boards]) =>
          <section className="workspace-project-area" aria-label={areaLabel(area)} key={area}>
            <h2>{areaLabel(area)}</h2>
            {boardGrid(boards)}
          </section>) : boardGrid(topLevelBoards)}
      {!workspace && <p role="alert">{message}</p>}
      <LegacyBoardRecovery />
      <WorkspaceRecovery />
      <p role="status">{message}</p>
    </section> : <ReactFlowProvider initialNodes={flowNodes} initialEdges={flowEdges} fitView>
    <div className={'workspace board-workspace' + (toolsOpen ? ' tools-open' : '')}>
      <div className="board-toolbar" role="group" aria-label="Board actions">
        <div className="board-location">
          <nav className="workspace-breadcrumbs" aria-label="Workspace breadcrumbs">
            <button onClick={openOverview}>Workspace overview</button>
            {breadcrumbs.map((item, index) => <span key={item.boardId}> / <button onClick={() => openBoard(item.boardId)} aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}>{item.title}</button></span>)}
          </nav>
          {board && workspace && <ProjectAreaEditor key={board.id} board={board}
            onApply={area => changed(setBoardGroup(workspace, board.id, area))} />}
        </div>
        {board && workspace && <div className="board-title-row">
          {boardNameEditor(board)}
          <label className="board-shape" style={{ visibility: selected ? 'visible' : 'hidden' }}>Shape
            <select aria-label="Component shape" disabled={!selected} value={selected?.shape ?? 'pill'} onChange={event => {
              if (selected) changed(updatePlacementShape(workspace, board.id, selected.id, event.target.value as ComponentShape));
            }}>
              <option value="rectangle">Rectangle</option><option value="rounded">Rounded</option><option value="pill">Pill</option><option value="diamond">Diamond</option>
            </select>
          </label>
          {boardDeleteControl(board.id)}
        </div>}
        {workspace && <div className="board-commands">
          <label className="board-choice">Switch board<select aria-label="Current board" value={boardId} onChange={event => openBoard(event.target.value)}>
            {boardAreas.map(([area, boards]) => {
              const options = boards.map(item => <option key={item.id} value={item.id}>{item.title}</option>);
              return area || boardAreas.length > 1
                ? <optgroup key={area} label={areaLabel(area)}>{options}</optgroup>
                : options;
            })}
          </select></label>
          <button onClick={createBoard}>New board</button>
          <button className="primary" onClick={addComponent} disabled={!board}>Add component</button>
          <button ref={reuseTrigger} type="button" aria-haspopup="dialog"
            onClick={() => reuseDialog.current?.showModal()} disabled={!board || workspace.cards.length === 0}>Reuse component</button>
          <dialog ref={reuseDialog} className="board-action-dialog reuse-component-dialog" aria-labelledby="reuse-heading"
            onClose={() => reuseTrigger.current?.focus({ preventScroll: true })}>
            <form onSubmit={event => { event.preventDefault(); reuse(); reuseDialog.current?.close(); }}>
              <h2 id="reuse-heading">Reuse a component</h2>
              <label>Existing component<select autoFocus value={cardId} onChange={event => setCardId(event.target.value)}>
                <option value="">Choose a component</option>
                {workspace.cards.map(card => <option key={card.id} value={card.id}>{String(card.data.label || card.data.path || 'Untitled component')}</option>)}
              </select></label>
              <div className="actions"><button type="button" onClick={() => reuseDialog.current?.close()}>Cancel</button>
                <button type="submit" className="primary" disabled={!board || !cardId}>Place component</button></div>
            </form>
          </dialog>
          <button onClick={addStickyNote} disabled={!board}>Add sticky note</button>
          {board && <NoteProposalReview workspace={workspace} onApply={(next, destination) => {
            const nextBoard = next.boards.find(item => item.id === board.id);
            // React Flow can remeasure cards and replace the board object before the effect runs.
            if (nextBoard && nextBoard.notes.length !== board.notes.length) {
              keepViewForNotes.current = { boardId: board.id, count: nextBoard.notes.length };
            }
            changed(next);
            setMessage(`Sticky note added to ${destination}. Save workspace to keep it.`);
          }} />}
          <button ref={toolsToggle} aria-controls="board-tools" aria-expanded={toolsOpen}
            onClick={() => toolsOpen ? closeTools() : setToolsOpen(true)}>Board tools</button>
          {edge && <div className="relationship-controls" role="group" aria-label="Selected relationship">
            <label>Relationship label<input value={String(edge.label ?? '')} onChange={event => renameEdge(event.target.value)} /></label>
            <DeleteControl label="Remove relationship" onDelete={removeEdge} />
          </div>}
        </div>}
      </div>
      <section ref={canvas} className="canvas workspace-canvas" aria-label="Workspace canvas">
        {view && <ReactFlow onInit={setFlow} nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} onNodesChange={moveNodes} onEdgesChange={selectEdges} onConnect={connect}
          onNodeClick={(_, node) => { setSelectedNode(node.id); setSelectedEdge(''); }}
          zoomOnDoubleClick={false}
          onEdgeClick={(_, item) => { setSelectedEdge(item.id); setSelectedNode(''); }}
          onPaneClick={() => { setSelectedNode(''); setSelectedEdge(''); }} fitView><Background /><Controls /></ReactFlow>}
      </section>
      <aside id="board-tools" hidden={!toolsOpen} aria-label="Board tools" onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); closeTools(); }
      }}>
        <div className="board-tools-heading"><h2>Board tools</h2><button ref={toolsClose} aria-label="Close board tools" onClick={closeTools}>Close</button></div>
        <p>Click a component to edit its name. Enter applies, Escape cancels, and Ctrl+Enter opens its mini-board. Drag a component to move it.</p>
        {workspace && <>
          {board && <BoardContextPreview workspace={workspace} boardId={board.id}
            selectedPlacementId={selected?.id ?? null} visible={toolsOpen} />}
          <details className="workspace-tool">
          <summary>File map</summary>
          <section aria-label="Create file map">
            <h2>Create a board from files</h2>
            <p>Choose up to 100 files. Paths are used by default; source text is optional.</p>
            <label>Choose files<input type="file" multiple aria-label="Choose files for map" onChange={selectMapFiles} disabled={busy} /></label>
            <label>Choose folder<input type="file" multiple {...{ webkitdirectory: '' }} aria-label="Choose folder for map" onChange={selectMapFiles} disabled={busy} /></label>
            <label><input type="checkbox" checked={excludeGenerated} disabled={busy} onChange={event => {
              const exclude = event.target.checked; setExcludeGenerated(exclude);
              if (pickedFiles.length) updateFileSelection(pickedFiles, exclude);
            }} /> Exclude common generated folders from folder selection</label>
            {ignoredFiles.length > 0 && <details><summary>{ignoredFiles.length} file(s) excluded from generated folders</summary>
              <ul>{ignoredFiles.slice(0, 25).map((file, index) => <li key={index}>{file.webkitRelativePath || file.name}</li>)}</ul>
              {ignoredFiles.length > 25 && <p>And {ignoredFiles.length - 25} more.</p>}
            </details>}
            <label><input type="checkbox" checked={includeSource} onChange={event => setIncludeSource(event.target.checked)} disabled={busy} /> Include source text for JS, TS and Python files (up to 64 KiB each, 512 KiB total)</label>
            {mapError && <p role="alert">{mapError}</p>}
            {mapReport.length > 0 && <section aria-label="Files without source text"><p>These files were added by path only:</p><ul>{mapReport.map(item => <li key={item.path}>{item.path}: {item.reason}</li>)}</ul></section>}
            {filePaths.length > 0 && <><p>{filePaths.length} file(s) selected:</p><ul>{filePaths.map(path => <li key={path}>{path}</li>)}</ul><button onClick={addFileMap} disabled={busy}>Create file map board</button></>}
          </section>
          </details>
          {board && board.nodes.some(node => cardsById.get(node.cardId)?.data.kind === 'file') && <RefreshCodeMap
            key={board.id} boardId={board.id} workspace={workspace} revision={editVersion.current}
            isCurrent={revision => editVersion.current === revision && currentBoardId.current === board.id}
            onApply={next => { changed(next); setMessage('Code map refreshed. Select Save workspace to keep these changes.'); }} />}
          <details className="workspace-tool">
          <summary>Mermaid import</summary>
          <section aria-label="Import Mermaid diagram">
            <h2>Import Mermaid diagram</h2>
            <p>Paste a SoloCanvas Mermaid export or choose a local text file (up to 5 MiB). Only the exact escaped <code>flowchart LR</code> format exported by SoloCanvas is accepted. Import creates a new board with separate components; it does not render Mermaid or run directives. Review the preview before creating the board. Nothing is saved until you select Save workspace.</p>
            <label>Choose Mermaid text file<input type="file" accept=".mmd,.mermaid,.txt,text/plain" aria-label="Choose Mermaid file" onChange={selectMermaidFile} disabled={busy} /></label>
            {mermaidFileName && <p>Loaded {mermaidFileName}. Edit the text below or preview it.</p>}
            <label>Mermaid flowchart<textarea aria-label="Mermaid flowchart" rows={8} maxLength={MAX_MERMAID_IMPORT_BYTES} value={mermaidText} disabled={busy} onChange={event => {
              setMermaidText(event.target.value); setMermaidFileName(''); setMermaidPreview(null); setMermaidError('');
            }} /></label>
            <button onClick={previewMermaid} disabled={busy || !mermaidText}>Preview Mermaid import</button>
            {mermaidError && <p role="alert">{mermaidError}</p>}
            {mermaidPreview && <>
              {mermaidPreview.version !== editVersion.current
                ? <p role="alert">Workspace changed after preview. Preview the diagram again before creating a board.</p>
                : <>
                  <p>{mermaidPreview.diagram.nodes.length} component(s) and {mermaidPreview.diagram.edges.length} relationship(s) will be imported. Layout and shared-card identity are not preserved.</p>
                  <details><summary>Review components</summary><ol>{mermaidPreview.diagram.nodes.map(item => <li key={item.id}>{item.label || 'Untitled'}</li>)}</ol></details>
                  <details><summary>Review relationships</summary><ol>{mermaidPreview.diagram.edges.map((item, index) => <li key={index}>{mermaidLabels?.get(item.source)} → {mermaidLabels?.get(item.target)}{item.label ? ` — ${item.label}` : ''}</li>)}</ol></details>
                  <label>New board name<input aria-label="New Mermaid board name" value={mermaidBoardTitle} onChange={event => setMermaidBoardTitle(event.target.value)} /></label>
                  <button onClick={createBoardFromMermaid} disabled={busy || !mermaidBoardTitle.trim()}>Create new board from preview</button>
                  <button onClick={() => setMermaidPreview(null)} disabled={busy}>Cancel preview</button>
                </>}
            </>}
          </section>
          </details>
          <details className="workspace-tool">
          <summary>Import relationships</summary>
          <section aria-label="Import relationship suggestions">
            <h2>Review local imports</h2>
            <p>Find relative JavaScript and TypeScript imports, then choose which links to add.</p>
            <button onClick={analyzeImports} disabled={!board || busy}>Analyze board imports</button>
            {busy && analysisTask.current && <><span role="status">Analyzing imports…</span><button onClick={() => analysisTask.current?.cancel()}>Cancel import analysis</button></>}
            {analysisError && <p role="alert">{analysisError}</p>}
            {analysis && (analysis.boardId !== boardId || analysis.version !== editVersion.current ? <p>Workspace changed. Analyze again before adding relationships.</p> : <>
              <p>{analysis.suggestions.length} relationship(s) suggested.</p>
              <ul>{analysis.suggestions.map(item => <li key={suggestionKey(item)}><label>
                <input type="checkbox" checked={selectedSuggestions.has(suggestionKey(item))} disabled={busy} onChange={event => {
                  const checked = event.target.checked;
                  setSelectedSuggestions(previous => { const next = new Set(previous); if (checked) next.add(suggestionKey(item)); else next.delete(suggestionKey(item)); return next; });
                }} /> {item.sourcePath}:{item.line} {item.importKind === 'dynamic' ? 'dynamically imports' : item.importKind === 'require' ? 'requires' : item.importKind === 'type' ? 'imports type from' : 'imports'} {item.specifier} → {item.targetPath}
              </label><button onClick={() => openPlacement(boardId, item.sourceNodeId)} aria-label={`Inspect source ${item.sourcePath} line ${item.line} for ${item.specifier}`}>Inspect source</button></li>)}</ul>
              {analysis.diagnostics.length > 0 && <><p>Some imports or files could not be resolved:</p><ul>{analysis.diagnostics.map((item, index) => <li key={index}>
                {item.path}{item.line ? ':' + item.line : ''}{item.specifier ? ' ' + item.specifier : ''}: {item.reason}
                {item.candidates && item.sourceNodeId && <><label>Choose target for {item.path}:{item.line} {item.specifier}
                  <select aria-label={`Choose target for ${item.path} line ${item.line} ${item.specifier}`} value={candidateChoices[index] ?? ''} disabled={busy}
                    onChange={event => setCandidateChoices(previous => ({ ...previous, [index]: event.target.value }))}>
                    <option value="">Do not add a relationship</option>
                    {item.candidates.map((candidate, candidateIndex) => <option key={candidate.targetNodeId} value={candidate.targetNodeId} disabled={candidate.alreadyConnected}>{candidate.targetPath} — placement {candidateIndex + 1}{candidate.alreadyConnected && ' (already connected)'}</option>)}
                  </select></label><button onClick={() => openPlacement(boardId, item.sourceNodeId!)}>Inspect source</button></>}
              </li>)}</ul></>}
              <button onClick={applyImports} disabled={busy || (selectedSuggestions.size === 0 && manualSuggestions.length === 0)}>Add suggested relationships</button>
            </>)}
          </section>
          </details>
          <details className="workspace-tool">
          <summary>Find components</summary>
          <section aria-label="Search components">
          <label>Search all boards<input aria-label="Find components across boards" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <label><input type="checkbox" aria-label="Search imported source text" checked={searchSource} onChange={event => setSearchSource(event.target.checked)} /> Include imported source text</label>
          {search.trim() && <section aria-label="Component search results">
            {results.length === 0 && <p>No matching components.</p>}
            {results.map(result => <div key={result.cardId}>
              <strong>{result.label}</strong>
              {result.placements.length === 0 ? <p>Not placed on a board.</p> : <ul>
                {result.placements.map((placement, index) => <li key={JSON.stringify([placement.boardId, placement.nodeId])}>
                  <button onClick={() => openPlacement(placement.boardId, placement.nodeId)}>Open on {placement.boardTitle} — placement {index + 1}</button>
                </li>)}
              </ul>}
            </div>)}
          </section>}
          </section>
          </details>
          {selectedCard && selected && <>
            <DependencyExplorer workspace={workspace} cardId={selectedCard.id} openPlacement={openPlacement} />
            <button onClick={removeNode}>Remove component from board</button>
            {typeof selectedCard.data.sourceText === 'string' && <section aria-label="Imported source text">
              <h2>Imported source text</h2><p>Removing source from this card does not erase older workspace backups or exports.</p><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selectedCard.data.sourceText}</pre>
              <button onClick={() => { const data = { ...selectedCard.data }; delete data.sourceText; changed(updateCard(workspace, selectedCard.id, data)); }}>Remove source text</button>
            </section>}
            <section aria-label="Component appearances"><h2>Appears on</h2><ul>{appearances.map((placement, index) => <li key={JSON.stringify([placement.boardId, placement.nodeId])}>
              <button aria-current={placement.boardId === boardId && placement.nodeId === selectedPlacementId ? 'location' : undefined} onClick={() => openPlacement(placement.boardId, placement.nodeId)}>Open on {placement.boardTitle} — placement {index + 1}</button>{placement.boardId === boardId && placement.nodeId === selectedPlacementId && ' (current)'}
            </li>)}</ul></section>
          </>}
          {selectedNote && <button onClick={removeNode}>Remove sticky note</button>}
          {edge && typeof edge.data?.specifier === 'string' && typeof edge.data?.sourcePath === 'string' && <section aria-label="Relationship evidence">
            <p>Suggested from {String(edge.data.sourcePath)}:{String(edge.data.line)} — {String(edge.data.specifier)} → {String(edge.data.targetPath)}</p>
            <p>Evidence reflects the source at analysis time.</p>
            <button onClick={() => openPlacement(boardId, edge.source)}>Open source component</button>
            <button onClick={() => openPlacement(boardId, edge.target)}>Open target component</button>
          </section>}
        </>}
      </aside>
      <div className="board-status">
        <p role="status">{message}</p>
        {selected && <small><kbd>Ctrl+Enter</kbd> {summaries.get(selected.id)?.board ? 'opens the mini-board' : 'creates a mini-board'}</small>}
      </div>
    </div></ReactFlowProvider>}
  </main>;
}

