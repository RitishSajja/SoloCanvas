import type { Node, Edge } from '@xyflow/react';
import type { Board } from './storage.mjs';
import type { MermaidImportDiagram } from './mermaid-import.mjs';
export type WorkspaceAttachment = { id: string; name: string; size: number; base64: string };
export type FileScope = 'workspace' | 'board' | 'component';
export type Card = { attachments?: WorkspaceAttachment[]; id: string; data: Record<string, unknown> };
export type ComponentShape = 'rectangle' | 'rounded' | 'pill' | 'diamond';
export type FileDetails = { size: number; lastModified: number };
export type Placement = Omit<Node, 'data'> & { cardId: string; shape: ComponentShape; fileMissing?: boolean; fileDetails?: FileDetails };
export type StickyNote = { id: string; text: string; position: { x: number; y: number } };
export type WorkspaceBoard = {
  fileMapFolder?: { name: string; rootRelative: boolean };
  attachments?: WorkspaceAttachment[];
  id: string;
  title: string;
  group?: string;
  extra: Record<string, unknown>;
  parentPlacement: { boardId: string; nodeId: string } | null;
  nodes: Placement[];
  edges: Edge[];
  notes: StickyNote[];
};
export type Workspace = { attachments?: WorkspaceAttachment[]; version: 3; cards: Card[]; boards: WorkspaceBoard[] };
export const COMPONENT_SHAPES: ComponentShape[];
export function migrateLegacyBoard(raw: string, options?: { boardId?: string; title?: string }): Workspace;
export function migrateWorkspaceV2(workspace: unknown): Workspace;
export function validateWorkspace(workspace: unknown): workspace is Workspace;
export function projectBoard(workspace: Workspace, boardId: string): Board;
export function addBoard(workspace: Workspace, id: string, title: string): Workspace;
export function addMiniBoard(workspace: Workspace, boardId: string, nodeId: string, id: string, title: string): Workspace;
export function getMiniBoard(workspace: Workspace, boardId: string, nodeId: string): WorkspaceBoard | null;
export function getBoardBreadcrumbs(workspace: Workspace, boardId: string): { boardId: string; title: string; parentBoardId?: string; parentNodeId?: string }[];
export function updatePlacementShape(workspace: Workspace, boardId: string, nodeId: string, shape: ComponentShape): Workspace;
export function placeCard(workspace: Workspace, boardId: string, cardId: string, node: Omit<Placement, 'cardId' | 'shape'> & { shape?: ComponentShape }): Workspace;
export function createMermaidBoard(
  workspace: Workspace,
  title: string,
  diagram: MermaidImportDiagram,
  idFactory?: () => string,
): { workspace: Workspace; boardId: string };
export function updateCard(workspace: Workspace, cardId: string, data: Record<string, unknown>): Workspace;
export function renameBoard(workspace: Workspace, boardId: string, title: string): Workspace;
export function setBoardGroup(workspace: Workspace, boardId: string, group: string): Workspace;
export function removeBoard(workspace: Workspace, boardId: string): Workspace;
export function getBoardTree(workspace: Workspace, boardId: string): WorkspaceBoard[];
export function removeBoardTree(workspace: Workspace, boardId: string): Workspace;
export function addNote(workspace: Workspace, boardId: string, note: StickyNote): Workspace;
export function updateNote(workspace: Workspace, boardId: string, noteId: string, text: string): Workspace;
export function removeNote(workspace: Workspace, boardId: string, noteId: string): Workspace;
export function removePlacementTree(workspace: Workspace, boardId: string, nodeId: string): Workspace;
export type CardSearchResult = { cardId: string; label: string; placements: { boardId: string; boardTitle: string; nodeId: string }[] };
export function findCards(workspace: Workspace, query: string, options?: { includeSource?: boolean }): CardSearchResult[];
export function findCardPlacements(workspace: Workspace, cardId: string): CardSearchResult['placements'];
export const MAX_FILE_BYTES: number;
export function changeAttachment(workspace: Workspace, scope: FileScope, ownerId: string, change: string | WorkspaceAttachment): Workspace;
