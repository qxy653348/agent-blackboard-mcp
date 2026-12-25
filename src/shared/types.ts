export type BoardScope = 'project' | 'sub';
export type StorageMode = 'hybrid' | 'global-only';
export type WriteMode = 'proposal' | 'direct';
export type SubBoardStatus = 'active' | 'archived';
export type ProposalStatus = 'pending' | 'accepted' | 'dismissed';

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

export interface NoteItem {
  id: string;
  text: string;
}

export interface ExtraMarkdownSection {
  heading: string;
  rawContent: string;
}

export interface ParsedBoardMarkdown {
  title: string;
  hasExplicitTitle: boolean;
  goal: string;
  todos: TodoItem[];
  notes: NoteItem[];
  extraSections: ExtraMarkdownSection[];
}

export interface BoardDocument {
  scope: BoardScope;
  projectId: string;
  subBoardSlug?: string;
  title: string;
  goal: string;
  todos: TodoItem[];
  notes: NoteItem[];
  extraSections: ExtraMarkdownSection[];
  filePath: string;
  revision: string;
  updatedAt: string;
}

export interface SubBoardSummary {
  slug: string;
  title: string;
  status: SubBoardStatus;
  pinned: boolean;
  order: number;
  todoTotal: number;
  todoDone: number;
  pendingProposalCount: number;
  writeMode: WriteMode;
  linkedConversationIds: string[];
  updatedAt: string;
}

export interface ProjectSummary {
  projectId: string;
  name: string;
  rootPath: string | null;
  storageMode: StorageMode;
  gitExcluded: boolean;
  subBoardCount: number;
  openTodoCount: number;
  pendingProposalCount: number;
  lastOpenedAt: string;
}

export type ProposalOperation =
  | { op: 'set_goal'; goal: string }
  | { op: 'add_todo'; text: string; done?: boolean }
  | { op: 'toggle_todo'; todoId?: string; matchText?: string; done: boolean }
  | { op: 'update_todo'; todoId?: string; matchText?: string; text: string }
  | { op: 'remove_todo'; todoId?: string; matchText?: string }
  | { op: 'add_note'; text: string }
  | { op: 'update_note'; noteId?: string; matchText?: string; text: string }
  | { op: 'remove_note'; noteId?: string; matchText?: string }
  | {
      op: 'create_sub_board';
      title: string;
      slug?: string;
      goal?: string;
      todos?: string[];
      notes?: string[];
    };

export interface ProposalRecord {
  id: string;
  projectId: string;
  scope: BoardScope;
  subBoardSlug?: string;
  summary: string;
  operations: ProposalOperation[];
  status: ProposalStatus;
  createdAt: string;
  resolvedAt?: string;
  appliedOperationIndexes?: number[];
}

export interface SnapshotRecord {
  id: string;
  projectId: string;
  scope: BoardScope;
  subBoardSlug?: string;
  filePath: string;
  existedBefore: boolean;
  previousContent: string;
  previousRevision: string;
  summary: string;
  createdAt: string;
  revertedAt?: string;
}

export interface ProjectRegistryEntry {
  projectId: string;
  name: string;
  rootPath: string | null;
  storageMode: StorageMode;
  gitExcluded: boolean;
  createdAt: string;
  lastOpenedAt: string;
}

export interface GlobalIndex {
  version: 1;
  lastActiveProjectId: string;
  projects: Record<string, ProjectRegistryEntry>;
}

export interface UiPreferences {
  notesExpanded: boolean;
  completedExpanded: boolean;
  masterGoalExpanded: boolean;
}

export interface SubBoardMeta {
  slug: string;
  title: string;
  status: SubBoardStatus;
  pinned: boolean;
  order: number;
  writeMode: WriteMode;
  linkedConversationIds: string[];
  todoOrder: string[];
  noteOrder: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMeta {
  version: 1;
  projectId: string;
  activeSubBoardSlug: string | null;
  masterWriteMode: WriteMode;
  masterTodoOrder: string[];
  masterNoteOrder: string[];
  uiPrefs: UiPreferences;
  subBoards: Record<string, SubBoardMeta>;
}

export type SaveBoardResult =
  | {
      ok: true;
      board: BoardDocument;
    }
  | {
      ok: false;
      code: 'CONFLICT';
      expectedRevision: string;
      diskRevision: string;
      diskBoard: BoardDocument;
    };

export type ContextResolutionSource =
  | 'explicit'
  | 'roots'
  | 'last-active'
  | 'default-project'
  | 'global';

export interface ResolvedContext {
  project: ProjectRegistryEntry;
  source: ContextResolutionSource;
  subBoardSlug: string | null;
}

export interface SelectedProposalOp {
  index: number;
  override?: ProposalOperation;
}

export interface AppliedOperationResult {
  index: number;
  op: ProposalOperation['op'];
  applied: boolean;
  detail?: string;
}

export interface AntigravityConversationSummary {
  conversationId: string;
  title: string;
  updatedAt?: string;
}

export type DocCategory = 'todo' | 'prd' | 'plan' | 'spec' | 'readme' | 'doc';

export interface DiscoveredDocFile {
  relativePath: string;
  absolutePath: string;
  name: string;
  sizeBytes: number;
  category: DocCategory;
}

export interface ImportDocumentStats {
  hasGoal: boolean;
  todosExtracted: number;
  notesExtracted: number;
  duplicatesSkipped: number;
}

export interface BlackboardStatePayload {
  activeProject: ProjectRegistryEntry;
  resolutionSource: ContextResolutionSource;
  viewMode: 'auto' | 'project' | 'sub' | 'dashboard';
  masterBoard: BoardDocument;
  activeSubBoard: BoardDocument | null;
  subBoards: SubBoardSummary[];
  projects: ProjectSummary[];
  pendingProposals: ProposalRecord[];
  writeModes: {
    master: WriteMode;
    activeSub: WriteMode | null;
  };
  undoAvailable: {
    master: SnapshotRecord | null;
    activeSub: SnapshotRecord | null;
  };
  uiPrefs: UiPreferences;
  gitRepo: boolean;
  antigravityConversationsAvailable: boolean;
  formattedContextCapsule: string;
}
