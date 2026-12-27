import crypto from 'node:crypto';
import { z } from 'zod';
import { SLUG_PATTERN, WINDOWS_RESERVED_NAMES } from './constants.js';

export function isValidSubBoardSlug(slug: string): boolean {
  if (!SLUG_PATTERN.test(slug)) return false;
  if (slug.includes('..') || slug.includes('/') || slug.includes('\\')) return false;
  const baseUpper = slug.split('.')[0]?.toUpperCase() ?? '';
  if (WINDOWS_RESERVED_NAMES.has(baseUpper)) return false;
  return true;
}

/**
 * Converts an arbitrary human title (including CJK) into a safe sub-board slug.
 * Never returns path separators, "..", or Windows reserved filenames.
 */
export function slugifySubBoardTitle(title: string): string {
  const cleaned = title
    .trim()
    .toLowerCase()
    .replace(/[\s/\\]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 56);

  if (cleaned.length > 0 && isValidSubBoardSlug(cleaned)) {
    return cleaned;
  }

  const hash = crypto.createHash('sha256').update(title || String(Date.now())).digest('hex').slice(0, 8);
  const candidate = cleaned.length > 0 ? `board-${cleaned.slice(0, 48)}` : `board-${hash}`;
  if (isValidSubBoardSlug(candidate)) {
    return candidate;
  }
  return `board-${hash}`;
}

export const BoardScopeSchema = z.enum(['project', 'sub']);
export const StorageModeSchema = z.enum(['hybrid', 'global-only']);
export const WriteModeSchema = z.enum(['proposal', 'direct']);
export const SubBoardStatusSchema = z.enum(['active', 'archived']);

export const SafeSlugSchema = z
  .string()
  .min(1, 'Sub-board slug cannot be empty')
  .refine(isValidSubBoardSlug, {
    message:
      'Invalid sub-board slug: use 1-64 letters, digits, CJK characters, hyphens, or underscores, and avoid path traversal or reserved device names.',
  });

export const SafeProjectPathSchema = z
  .string()
  .min(1, 'Project path cannot be empty')
  .refine((val) => !val.includes('\0'), {
    message: 'Project path cannot contain null bytes',
  });

// Intentionally NO .max() character caps on text/goal/title/summary fields.
export const TodoItemSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  done: z.boolean(),
});

export const NoteItemSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
});

export const ExtraMarkdownSectionSchema = z.object({
  heading: z.string().min(1),
  rawContent: z.string(),
});

export const ProposalOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('set_goal'),
    goal: z.string(),
  }),
  z.object({
    op: z.literal('add_todo'),
    text: z.string().min(1, 'TODO text cannot be empty'),
    done: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('toggle_todo'),
    todoId: z.string().min(1).optional(),
    matchText: z.string().min(1).optional(),
    done: z.boolean(),
  }),
  z.object({
    op: z.literal('update_todo'),
    todoId: z.string().min(1).optional(),
    matchText: z.string().min(1).optional(),
    text: z.string().min(1, 'Updated TODO text cannot be empty'),
  }),
  z.object({
    op: z.literal('remove_todo'),
    todoId: z.string().min(1).optional(),
    matchText: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal('add_note'),
    text: z.string().min(1, 'Note text cannot be empty'),
  }),
  z.object({
    op: z.literal('update_note'),
    noteId: z.string().min(1).optional(),
    matchText: z.string().min(1).optional(),
    text: z.string().min(1, 'Updated note text cannot be empty'),
  }),
  z.object({
    op: z.literal('remove_note'),
    noteId: z.string().min(1).optional(),
    matchText: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal('create_sub_board'),
    title: z.string().min(1, 'Sub-board title cannot be empty'),
    slug: SafeSlugSchema.optional(),
    goal: z.string().optional(),
    todos: z.array(z.string().min(1)).optional(),
    notes: z.array(z.string().min(1)).optional(),
  }),
]);

// --- Model-visible tool input schemas ---

export const OpenBlackboardInputSchema = z.object({
  projectPath: SafeProjectPathSchema.optional(),
  projectId: z.string().min(1).optional(),
  subBoard: z.string().min(1).optional(),
  conversationId: z.string().min(1).optional(),
  view: z.enum(['auto', 'project', 'sub', 'dashboard']).optional(),
});

export const ReadBlackboardInputSchema = z.object({
  projectPath: SafeProjectPathSchema.optional(),
  projectId: z.string().min(1).optional(),
  scope: z.enum(['project', 'sub', 'both']).optional(),
  subBoard: z.string().min(1).optional(),
  conversationId: z.string().min(1).optional(),
  includeCompleted: z.boolean().optional(),
});

export const ProposeBlackboardUpdateInputSchema = z.object({
  projectPath: SafeProjectPathSchema.optional(),
  projectId: z.string().min(1).optional(),
  scope: BoardScopeSchema,
  subBoard: z.string().min(1).optional(),
  summary: z.string().min(1, 'Proposal summary cannot be empty'),
  operations: z.array(ProposalOperationSchema).min(1, 'At least one operation is required'),
});

export const ListBlackboardsInputSchema = z.object({
  projectPath: SafeProjectPathSchema.optional(),
  projectId: z.string().min(1).optional(),
  includeArchived: z.boolean().optional(),
});

export const ReviewProposalInputSchema = z.object({
  projectPath: SafeProjectPathSchema.optional(),
  projectId: z.string().min(1).optional(),
  proposalId: z.string().min(1),
  action: z.enum(['accept', 'dismiss']),
});

// --- App-only tool input schemas ---

export const AppGetStateInputSchema = z.object({
  projectId: z.string().min(1).optional(),
  projectPath: SafeProjectPathSchema.optional(),
  subBoardSlug: z.string().min(1).optional(),
  includeArchived: z.boolean().optional(),
});

export const AppSaveBoardInputSchema = z.object({
  projectId: z.string().min(1),
  scope: BoardScopeSchema,
  subBoardSlug: SafeSlugSchema.optional(),
  title: z.string(),
  goal: z.string(),
  todos: z.array(TodoItemSchema),
  notes: z.array(NoteItemSchema),
  expectedRevision: z.string().optional(),
  forceOverwrite: z.boolean().optional(),
});

export const AppManageProjectInputSchema = z.object({
  action: z.enum([
    'add',
    'switch',
    'remove',
    'set_storage_mode',
    'set_git_excluded',
    'rename',
    'update_ui_prefs',
  ]),
  projectId: z.string().min(1).optional(),
  rootPath: SafeProjectPathSchema.optional(),
  name: z.string().min(1).optional(),
  storageMode: StorageModeSchema.optional(),
  gitExcluded: z.boolean().optional(),
  uiPrefs: z
    .object({
      notesExpanded: z.boolean().optional(),
      completedExpanded: z.boolean().optional(),
      masterGoalExpanded: z.boolean().optional(),
    })
    .optional(),
});

export const AppManageSubBoardInputSchema = z.object({
  action: z.enum([
    'create',
    'rename',
    'archive',
    'restore',
    'pin',
    'unpin',
    'reorder',
    'delete',
    'promote_todo',
    'link_conversation',
    'unlink_conversation',
    'select',
  ]),
  projectId: z.string().min(1),
  slug: SafeSlugSchema.nullable().optional(),
  title: z.string().min(1).optional(),
  goal: z.string().optional(),
  todos: z.array(z.string().min(1)).optional(),
  notes: z.array(z.string().min(1)).optional(),
  orderedSlugs: z.array(SafeSlugSchema).optional(),
  todoId: z.string().min(1).optional(),
  removeFromSub: z.boolean().optional(),
  conversationId: z.string().min(1).optional(),
});

export const AppResolveProposalInputSchema = z.object({
  projectId: z.string().min(1),
  proposalId: z.string().min(1),
  decision: z.enum(['accept', 'dismiss']),
  selectedOps: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        override: ProposalOperationSchema.optional(),
      }),
    )
    .optional(),
});

export const AppSetWriteModeInputSchema = z.object({
  projectId: z.string().min(1),
  scope: BoardScopeSchema,
  subBoardSlug: SafeSlugSchema.optional(),
  writeMode: WriteModeSchema,
});

export const AppUndoLastDirectWriteInputSchema = z.object({
  projectId: z.string().min(1),
  scope: BoardScopeSchema,
  subBoardSlug: SafeSlugSchema.optional(),
  snapshotId: z.string().min(1).optional(),
});

export const AppListAntigravityConversationsInputSchema = z.object({
  pageSize: z.number().int().positive().max(100).optional(),
});

export const AppScanProjectDocsInputSchema = z.object({
  projectId: z.string().min(1),
});

export const AppImportDocumentInputSchema = z.object({
  projectId: z.string().min(1),
  scope: BoardScopeSchema,
  subBoardSlug: SafeSlugSchema.optional(),
  filePath: z.string().min(1).optional(),
  rawContent: z.string().min(1).optional(),
  sourceLabel: z.string().optional(),
  includeGoal: z.boolean().optional(),
  includeTodos: z.boolean().optional(),
  includeNotes: z.boolean().optional(),
  includeCompletedTodos: z.boolean().optional(),
});

export const AppExportReportInputSchema = z.object({
  projectId: z.string().min(1),
  includeArchived: z.boolean().optional(),
});
