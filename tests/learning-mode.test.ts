import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BlackboardStatePayload } from '../src/shared/types.js';
import {
  buildConceptQuizPrompt,
  buildFeynmanCheckPrompt,
  buildQuestionDispatchPrompt,
  formatBoardText,
  formatContextCapsule,
} from '../src/server/domain/context-formatter.js';
import { extractOperationsFromDocument } from '../src/server/domain/doc-importer.js';
import { createBlackboardMcpServer } from '../src/server/mcp-server.js';
import { pathToFileUri } from '../src/server/storage/atomic-fs.js';
import { HybridStore } from '../src/server/storage/hybrid-store.js';
import {
  parseBoardMarkdown,
  serializeBoardMarkdown,
  splitConceptDetail,
} from '../src/server/storage/markdown-codec.js';
import { describeProposalOp } from '../src/ui/utils/client-helpers.js';
import {
  cycleConceptMastery,
  extractBulkQuestionPaste,
  extractBulkTodoPaste,
  pickQuizCandidate,
} from '../src/ui/utils/todo-helpers.js';

describe('v0.5.0 Learning Mode Markdown codec & lossless dual-mode switching', () => {
  it('parses and round-trips canonical 4-section Learning Mode Markdown idempotently', () => {
    const sample = [
      '# Pin 与 Unpin',
      '',
      '## Understanding',
      'Pin 向编译器承诺值在 Drop 前不会在内存中移动，解决自引用结构体悬垂指针。',
      '',
      '## Questions',
      '- [ ] Future 首次 poll 前为何还能移动？',
      '- [x] Pin<&mut T> 何时能安全拿 &mut T？',
      '',
      '## Concepts',
      '- [~] Unpin 为什么不是“取消固定”？ :: 它是可安全移动的自动 trait，多数类型默认实现',
      '- [x] 自引用结构体为何怕 std::mem::swap :: swap 会导致内部指针仍指向旧栈地址',
      '- [ ] Box::pin 与 pin! 宏的堆/栈区别',
      '',
      '## Pitfalls',
      '- 容易把 Unpin 误解为解锁操作，实际表示“豁免 Pin 约束”',
      '- 出处：Rust Async Book Ch.4',
      '',
    ].join('\n');

    const parsed = parseBoardMarkdown(sample, { fallbackTitle: 'Fallback' });
    expect(parsed.detectedMode).toBe('learning');
    expect(parsed.title).toBe('Pin 与 Unpin');
    expect(parsed.goal).toContain('自引用结构体悬垂指针');
    expect(parsed.questions).toHaveLength(2);
    expect(parsed.questions[0]?.resolved).toBe(false);
    expect(parsed.questions[0]?.id).toMatch(/^q_[a-f0-9]{8}$/);
    expect(parsed.questions[1]?.resolved).toBe(true);

    expect(parsed.todos).toHaveLength(3);
    expect(parsed.todos[0]).toMatchObject({
      text: 'Unpin 为什么不是“取消固定”？',
      detail: '它是可安全移动的自动 trait，多数类型默认实现',
      mastery: 'fuzzy',
      done: false,
    });
    // Rust `std::mem::swap` and `Box::pin` without spaces around `::` must NEVER split!
    expect(parsed.todos[1]).toMatchObject({
      text: '自引用结构体为何怕 std::mem::swap',
      detail: 'swap 会导致内部指针仍指向旧栈地址',
      mastery: 'mastered',
      done: true,
    });
    expect(parsed.todos[2]).toMatchObject({
      text: 'Box::pin 与 pin! 宏的堆/栈区别',
      mastery: 'new',
      done: false,
    });
    expect(parsed.todos[2]?.detail).toBeUndefined();

    const serialized = serializeBoardMarkdown(parsed);
    expect(serialized).toBe(sample);
    expect(parseBoardMarkdown(serialized, { fallbackTitle: 'Fallback' })).toEqual(parsed);
  });

  it('recognizes Chinese learning headings and preserves multi-line code answers & IDs across detail edits', () => {
    const cnMd = [
      '# Attention 机制',
      '',
      '## 我的理解',
      '用 Query 和 Key 的相似度做软寻址，对 Value 加权求和。',
      '',
      '## 疑问与卡点',
      '- 为什么要除以 sqrt(d_k)？',
      '',
      '## 掌握清单',
      '- [~] Scaled Dot-Product 公式 :: 先算内积再缩放',
      '  ```python',
      '  scores = (Q @ K.T) / math.sqrt(d_k)',
      '  ```',
      '',
      '## 易错 / 对比与出处',
      '- Cross-Attention 的 Q 来自解码器，K/V 来自编码器',
      '',
    ].join('\n');

    const parsed = parseBoardMarkdown(cnMd, { fallbackTitle: 'attention' });
    expect(parsed.detectedMode).toBe('learning');
    expect(parsed.questions[0]?.text).toBe('为什么要除以 sqrt(d_k)？');
    expect(parsed.todos[0]?.text).toBe('Scaled Dot-Product 公式');
    expect(parsed.todos[0]?.detail).toContain('scores = (Q @ K.T) / math.sqrt(d_k)');

    // Updating `detail` or `mastery` keeps the concept's deterministic ID stable
    const roundTripped = parseBoardMarkdown(
      serializeBoardMarkdown({
        mode: 'learning',
        title: parsed.title,
        goal: parsed.goal,
        questions: parsed.questions,
        todos: [
          {
            text: parsed.todos[0]!.text,
            detail: '缩放防止 softmax 进入梯度饱和区',
            mastery: 'mastered',
            done: true,
          },
        ],
        notes: parsed.notes,
      }),
      { fallbackTitle: 'attention' },
    );
    expect(roundTripped.todos[0]?.id).toBe(parsed.todos[0]?.id);
    expect(roundTripped.todos[0]?.mastery).toBe('mastered');
    expect(splitConceptDetail('https://example.com :: link note')).toEqual({
      text: 'https://example.com',
      detail: 'link note',
    });
  });

  it('switches a populated board from learning -> task -> learning losslessly (zero dropped questions or fuzzy details)', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-dual-mode-'));
    try {
      const store = new HybridStore(path.join(tmpRoot, 'data'));
      const projDir = path.join(tmpRoot, 'course-repo');
      await fs.mkdir(projDir, { recursive: true });

      const proj = await store.ensureProject(projDir, { masterMode: 'learning' });
      const created = await store.createSubBoard(proj.projectId, {
        title: '生命周期与借用',
        questions: ['NLL 是怎么缩短借用作用域的？'],
        todos: ['协变与逆变 :: fn(T) 对参数逆变'],
        notes: ['注意 &mut T 对 T 是不变 (invariant) 的'],
      });
      expect(created.board.mode).toBe('learning');
      expect(created.board.todos[0]?.detail).toBe('fn(T) 对参数逆变');

      // Mark concept as fuzzy
      await store.saveBoard({
        projectId: proj.projectId,
        scope: 'sub',
        mode: 'learning',
        subBoardSlug: created.meta.slug,
        title: created.board.title,
        goal: '生命周期标注不改变值的实际存活时间，只描述引用间的约束关系',
        questions: created.board.questions,
        todos: [
          {
            ...created.board.todos[0]!,
            mastery: 'fuzzy',
            done: false,
          },
        ],
        notes: created.board.notes,
      });

      // Switch sub-board to task mode -> headings become Goal/TODO/Notes, questions/fuzzy/detail preserved!
      const asTask = await store.setBoardMode(
        proj.projectId,
        'sub',
        'task',
        created.meta.slug,
      );
      expect(asTask.mode).toBe('task');
      expect(asTask.questions).toHaveLength(1);

      // Switch back to learning mode -> everything restored intact!
      const backToLearning = await store.setBoardMode(
        proj.projectId,
        'sub',
        'learning',
        created.meta.slug,
      );
      expect(backToLearning.mode).toBe('learning');
      expect(backToLearning.questions[0]?.text).toBe('NLL 是怎么缩短借用作用域的？');
      expect(backToLearning.todos[0]).toMatchObject({
        text: '协变与逆变',
        detail: 'fn(T) 对参数逆变',
        mastery: 'fuzzy',
        done: false,
      });

      // Simulate fresh git clone into a new GlobalStore with empty meta.json -> auto-detects learning mode!
      const freshStore = new HybridStore(path.join(tmpRoot, 'fresh-data'));
      const clonedProj = await freshStore.ensureProject(projDir);
      const discoveredSubs = await freshStore.listSubBoards(clonedProj.projectId);
      expect(discoveredSubs[0]?.mode).toBe('learning');
      expect(discoveredSubs[0]?.fuzzyCount).toBe(1);
      expect(discoveredSubs[0]?.openQuestionCount).toBe(1);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('v0.5.0 MCP AI Co-Learning closed loop (proposals, doc import, prompts & quiz picker)', () => {
  let tmpRoot: string;
  let workspaceDir: string;
  let client: Client;
  let closeAll: () => Promise<void>;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-learn-mcp-'));
    workspaceDir = path.join(tmpRoot, 'study-workspace');
    await fs.mkdir(workspaceDir, { recursive: true });

    const bundle = createBlackboardMcpServer({
      version: '0.5.0-test',
      dataDir: path.join(tmpRoot, 'data'),
      disableOverlaySpawn: true,
      loadUiHtml: async () => '<!doctype html><html><body>UI</body></html>',
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'learn-host', version: '1.0.0' }, { capabilities: { roots: {} } });
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: [{ uri: pathToFileUri(workspaceDir), name: 'study-workspace' }],
    }));

    await bundle.server.connect(serverTransport);
    await client.connect(clientTransport);
    closeAll = async () => {
      await client.close();
      await bundle.close();
    };
  });

  afterEach(async () => {
    await closeAll();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('supports mixed Task master board + Learning sub-board, resolve_question -> convertToConcept proposals, and learning imports', async () => {
    const openRes = await client.callTool({ name: 'open_blackboard', arguments: {} });
    const initState = openRes.structuredContent as unknown as BlackboardStatePayload;
    const projectId = initState.activeProject.projectId;
    expect(initState.masterBoard.mode).toBe('task');

    // Create a Learning sub-board inside the Task project
    const createSubRes = await client.callTool({
      name: 'app_manage_sub_board',
      arguments: {
        action: 'create',
        projectId,
        title: 'WebView2 IPC 源码精读',
        mode: 'learning',
        goal: '通过 CoreWebView2 WebMessage 实现宿主与前端双向异步通信',
        questions: ['为什么 PostWebMessageAsJson 比 ExecuteScript 更安全？'],
        todos: ['消息序列化开销 :: JSON 字符串跨进程拷贝'],
      },
    });
    const subState = (
      createSubRes.structuredContent as unknown as { state: BlackboardStatePayload }
    ).state;
    expect(subState.activeSubBoard?.mode).toBe('learning');
    expect(subState.formattedContextCapsule).toContain('[Agent Blackboard · Learning Profile]');
    expect(subState.formattedContextCapsule).toContain('Open Questions / Blockers:');

    const qId = subState.activeSubBoard!.questions[0]!.id;
    const cId = subState.activeSubBoard!.todos[0]!.id;

    // AI tutor submits post-study review proposal: resolve question & convert to fuzzy concept + upgrade mastery
    const propRes = await client.callTool({
      name: 'propose_blackboard_update',
      arguments: {
        projectId,
        scope: 'sub',
        subBoard: 'WebView2 IPC 源码精读',
        summary: '课后复盘：沉淀 IPC 安全机制概念卡并更新掌握度',
        operations: [
          {
            op: 'resolve_question',
            questionId: qId,
            convertToConcept: {
              text: 'PostWebMessageAsJson 为何比拼接 ExecuteScript 更安全',
              detail: '天然避免 JS 代码注入，走结构化事件监听',
              mastery: 'fuzzy',
            },
          },
          {
            op: 'set_concept_mastery',
            todoId: cId,
            mastery: 'mastered',
          },
          {
            op: 'add_note',
            text: '注意：WebMessageReceived 在 UI 线程触发，避免阻塞',
          },
        ],
      },
    });
    const propPayload = propRes.structuredContent as unknown as {
      status: string;
      proposalId: string;
    };
    expect(propPayload.status).toBe('queued_for_approval');

    // Accept proposal
    const resolvedRes = await client.callTool({
      name: 'app_resolve_proposal',
      arguments: {
        projectId,
        proposalId: propPayload.proposalId,
        decision: 'accept',
      },
    });
    const afterAccept = (
      resolvedRes.structuredContent as unknown as { state: BlackboardStatePayload }
    ).state;
    const updatedSub = afterAccept.activeSubBoard!;
    expect(updatedSub.questions[0]?.resolved).toBe(true);
    expect(updatedSub.todos).toHaveLength(2);
    expect(updatedSub.todos.find((t) => t.mastery === 'fuzzy')?.detail).toContain(
      '避免 JS 代码注入',
    );
    expect(updatedSub.todos.find((t) => t.id === cId)?.mastery).toBe('mastered');

    // Import raw study syllabus/notes into the learning sub-board -> extracts questions & concepts into proposal queue
    const importRes = await client.callTool({
      name: 'app_import_document',
      arguments: {
        projectId,
        scope: 'sub',
        subBoardSlug: updatedSub.subBoardSlug,
        rawContent: [
          '# 补充笔记',
          '## 疑问',
          '- HostObject 同步代理在跨进程死锁时怎么排查？',
          '## 知识点',
          '- [~] AddScriptToExecuteOnDocumentCreated :: 在页面任何脚本执行前注入桥接对象',
        ].join('\n'),
      },
    });
    const importPayload = importRes.structuredContent as unknown as {
      ok: boolean;
      stats: { questionsExtracted: number; todosExtracted: number };
      proposal: { operations: Array<{ op: string }> } | null;
    };
    expect(importPayload.ok).toBe(true);
    expect(importPayload.stats.questionsExtracted).toBe(1);
    expect(importPayload.stats.todosExtracted).toBe(1);
    expect(importPayload.proposal?.operations.map((o) => o.op)).toEqual([
      'add_question',
      'add_todo',
    ]);

    // Export project report covering mixed Task + Learning boards
    const reportRes = await client.callTool({
      name: 'app_export_report',
      arguments: { projectId },
    });
    const reportMd = (reportRes.content as Array<{ text: string }>)[0]!.text;
    expect(reportMd).toContain('模糊待强化');
    expect(reportMd).toContain('已解疑问');
  });

  it('formats learning prompts, proposals, bulk paste, and prioritized fuzzy quiz selection cleanly', () => {
    const extracted = extractOperationsFromDocument(
      '## 核心理解\n事件循环把宏任务与微任务分层调度\n\n## 知识点\n- 为什么 Promise.then 比 setTimeout 先执行？\n- 微任务队列清空时机 :: 每个宏任务结束后立即清空全部微任务\n\n## 易错\n- requestAnimationFrame 不属于微任务\n',
      { boardMode: 'learning', sourceLabel: 'EventLoop笔记' },
    );
    expect(extracted.stats.hasGoal).toBe(true);
    expect(extracted.stats.questionsExtracted).toBe(1);
    expect(extracted.stats.todosExtracted).toBe(1);
    expect(extracted.stats.notesExtracted).toBe(1);

    const mockBoard = {
      scope: 'sub' as const,
      mode: 'learning' as const,
      projectId: 'p1',
      subBoardSlug: 'event-loop',
      title: '浏览器事件循环',
      goal: '每轮宏任务执行完后清空微任务队列，按帧率决定是否渲染',
      questions: [{ id: 'q_1', text: 'MutationObserver 属于哪一类队列？', resolved: false }],
      todos: [
        { id: 't_mastered', text: '调用栈基础', mastery: 'mastered' as const, done: true },
        {
          id: 't_fuzzy',
          text: '微任务递归投递后果',
          detail: '会阻塞下一轮宏任务与页面渲染',
          mastery: 'fuzzy' as const,
          done: false,
        },
      ],
      notes: [{ id: 'n_1', text: 'Node.js process.nextTick 优先级高于普通 Promise 微任务' }],
      extraSections: [],
      filePath: '/tmp/event-loop.md',
      revision: 'rev1',
      updatedAt: '2027-01-02T00:00:00.000Z',
    };

    expect(formatBoardText(mockBoard, { includeIds: true })).toContain('◐1 fuzzy');
    expect(
      formatContextCapsule({
        projectName: 'JS 进阶',
        masterBoard: { ...mockBoard, scope: 'project', subBoardSlug: undefined },
        activeSubBoard: mockBoard,
      }),
    ).toContain('Fuzzy Concepts');

    expect(buildFeynmanCheckPrompt('深入前端运行时', mockBoard)).toContain('Feynman');
    expect(
      buildQuestionDispatchPrompt('深入前端运行时', mockBoard, mockBoard.questions[0]!),
    ).toContain('MutationObserver');
    expect(
      buildConceptQuizPrompt('深入前端运行时', mockBoard, mockBoard.todos[1]!),
    ).toContain('do NOT reveal directly');

    // Quiz picker MUST prioritize `fuzzy` tier over new/questions and mastered
    const picked = pickQuizCandidate(mockBoard);
    expect(picked).toEqual({ kind: 'concept', item: mockBoard.todos[1] });

    // Mastery cycle: new -> fuzzy -> mastered -> new
    expect(cycleConceptMastery('new')).toBe('fuzzy');
    expect(cycleConceptMastery('fuzzy')).toBe('mastered');
    expect(cycleConceptMastery('mastered')).toBe('new');

    // Bulk paste with 3-state & `::` flashcard details
    const pastedConcepts = extractBulkTodoPaste(
      '- [~] 概念 A :: 答案 A\n● 概念 B :: 答案 B\n○ 概念 C',
      { learningMode: true },
    );
    expect(pastedConcepts).toEqual([
      { text: '概念 A', detail: '答案 A', mastery: 'fuzzy', done: false },
      { text: '概念 B', detail: '答案 B', mastery: 'mastered', done: true },
      { text: '概念 C', mastery: 'new', done: false },
    ]);

    expect(extractBulkQuestionPaste('- [ ] 疑问 1\n- [x] 疑问 2')).toEqual([
      { text: '疑问 1', resolved: false },
      { text: '疑问 2', resolved: true },
    ]);

    expect(
      describeProposalOp(
        {
          op: 'resolve_question',
          matchText: '疑问 1',
          convertToConcept: { text: '概念 1', detail: '解析 1', mastery: 'fuzzy' },
        },
        'learning',
      ).badge,
    ).toBe('解疑→概念');
  });
});
