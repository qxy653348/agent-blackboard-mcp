import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  extractOperationsFromDocument,
  readProjectDocumentFile,
  scanProjectDocuments,
} from '../src/server/domain/doc-importer.js';
import { PathSecurityError } from '../src/server/storage/atomic-fs.js';

describe('doc-importer scanner and smart extractor', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-doc-imp-'));
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('scans project docs by priority while ignoring node_modules and .blackboard', async () => {
    await fs.mkdir(path.join(tmpRoot, 'docs'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, 'node_modules', 'pkg'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, '.blackboard'), { recursive: true });

    await fs.writeFile(path.join(tmpRoot, 'README.md'), '# Demo\n', 'utf8');
    await fs.writeFile(path.join(tmpRoot, 'TODO.md'), '- [ ] Ship it\n', 'utf8');
    await fs.writeFile(path.join(tmpRoot, 'docs', 'PRD.md'), '# PRD\n', 'utf8');
    await fs.writeFile(path.join(tmpRoot, 'docs', 'DEVELOPMENT_PLAN.md'), '# Plan\n', 'utf8');
    await fs.writeFile(path.join(tmpRoot, 'node_modules', 'pkg', 'README.md'), '# Ignored\n', 'utf8');
    await fs.writeFile(path.join(tmpRoot, '.blackboard', 'project.md'), '# Ignored\n', 'utf8');

    const docs = await scanProjectDocuments(tmpRoot);
    const rels = docs.map((d) => d.relativePath);
    expect(rels).toEqual(['TODO.md', 'docs/DEVELOPMENT_PLAN.md', 'docs/PRD.md', 'README.md']);

    await expect(readProjectDocumentFile(tmpRoot, '../outside.md')).rejects.toThrow(
      PathSecurityError,
    );
  });

  it('classifies Goal, TODO checkboxes/tables, and Notes/Non-Goals while ignoring code fences and deduplicating', () => {
    const samplePrd = [
      '# Sample PRD',
      '',
      '## 产品愿景',
      '打造极简高效的本地任务小黑板。',
      '',
      '## 核心原则',
      '- 不限制字数，保持高自由度',
      '- 纯净 Markdown，不污染仓库',
      '',
      '## Phase 1 开发计划',
      '- [x] 已完成旧任务',
      '- [ ] 实现文档自动识别导入',
      '- [ ] 已经存在的待办项',
      '',
      '```markdown',
      '- [ ] 代码块里的假待办不应被提取',
      '```',
      '',
      '## 功能需求清单',
      '| 编号 | 模块 | 需求描述 |',
      '| :--- | :--- | :--- |',
      '| F-01 | 智能导入 | 自动解析 PRD 与 TODO 生成待确认提案 |',
      '',
      '## 明确的非目标',
      '- ❌ 不做重型甘特图和复杂工时系统',
      '',
    ].join('\n');

    const result = extractOperationsFromDocument(samplePrd, {
      sourceLabel: 'docs/PRD.md',
      includeCompletedTodos: false,
      existingBoard: {
        goal: '',
        todos: [{ id: 't_1', text: 'Phase 1: 已经存在的待办项', done: false }],
        notes: [{ id: 'n_1', text: '不限制字数，保持高自由度' }],
      },
    });

    expect(result.stats.hasGoal).toBe(true);
    expect(result.stats.duplicatesSkipped).toBe(2);

    const goals = result.operations.filter((o) => o.op === 'set_goal');
    const todos = result.operations.filter((o) => o.op === 'add_todo');
    const notes = result.operations.filter((o) => o.op === 'add_note');

    expect(goals).toEqual([{ op: 'set_goal', goal: '打造极简高效的本地任务小黑板。' }]);
    expect(todos.map((t) => t.text)).toEqual([
      'Phase 1: 实现文档自动识别导入',
      '[F-01] 智能导入：自动解析 PRD 与 TODO 生成待确认提案',
    ]);
    expect(notes.map((n) => n.text)).toEqual([
      '纯净 Markdown，不污染仓库',
      '不做重型甘特图和复杂工时系统',
    ]);
  });

  it('extracts plain pasted checklists without Markdown headings', () => {
    const pasted = ['1. 确认接口字段', '2. 补齐异常重试', '3. 跑完回归测试'].join('\n');
    const result = extractOperationsFromDocument(pasted, { sourceLabel: '粘贴内容' });
    expect(result.operations.filter((o) => o.op === 'add_todo').map((o) => o.text)).toEqual([
      '确认接口字段',
      '补齐异常重试',
      '跑完回归测试',
    ]);
  });
});
