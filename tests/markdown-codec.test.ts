import { describe, expect, it } from 'vitest';
import {
  parseBoardMarkdown,
  serializeBoardMarkdown,
} from '../src/server/storage/markdown-codec.js';

describe('lossless Markdown codec', () => {
  it('parses and round-trips standard 3-section blackboard idempotently', () => {
    const sample = [
      '# Agent Blackboard MCP',
      '',
      '## Goal',
      '打造一款常驻 Agent 侧边栏的极简开源小黑板 MCP。',
      '',
      '## TODO',
      '- [ ] 完成混合存储双向 Markdown 解析器',
      '- [x] 对齐技术需求与系统架构文档',
      '- [ ] 实现 SEP-1865 单文件 UI',
      '',
      '## Notes',
      '- 项目目录里只放纯净 Markdown，不混入 JSON 元数据',
      '- 不设硬性字数限制，保持自由度',
      '',
    ].join('\n');

    const parsed1 = parseBoardMarkdown(sample, { fallbackTitle: 'Fallback' });
    expect(parsed1.hasExplicitTitle).toBe(true);
    expect(parsed1.title).toBe('Agent Blackboard MCP');
    expect(parsed1.goal).toBe('打造一款常驻 Agent 侧边栏的极简开源小黑板 MCP。');
    expect(parsed1.todos).toHaveLength(3);
    expect(parsed1.todos[0]?.done).toBe(false);
    expect(parsed1.todos[1]?.done).toBe(true);
    expect(parsed1.notes).toHaveLength(2);
    expect(parsed1.extraSections).toEqual([]);

    const serialized = serializeBoardMarkdown(parsed1);
    expect(serialized).toBe(sample);

    const parsed2 = parseBoardMarkdown(serialized, { fallbackTitle: 'Fallback' });
    expect(parsed2).toEqual(parsed1);
  });

  it('recognizes English & Chinese heading aliases and merges duplicate sections', () => {
    const input = [
      '## 核心目标',
      '第一段目标',
      '',
      '## 待办清单',
      '* [X] 已完成项 A',
      '+ [ ] 未完成项 B',
      '- 忘记写方括号的手写条目',
      '',
      '## 约束 / 决策便签',
      '* 不改数据库表结构',
      '',
      '## Notes',
      '自由段落说明，不带列表前缀也必须保留。',
      '',
    ].join('\r\n');

    const parsed = parseBoardMarkdown(input, { fallbackTitle: 'auth-refactor' });
    expect(parsed.hasExplicitTitle).toBe(false);
    expect(parsed.title).toBe('auth-refactor');
    expect(parsed.goal).toBe('第一段目标');
    expect(parsed.todos.map((t) => [t.done, t.text])).toEqual([
      [true, '已完成项 A'],
      [false, '未完成项 B'],
      [false, '忘记写方括号的手写条目'],
    ]);
    expect(parsed.notes.map((n) => n.text)).toEqual([
      '不改数据库表结构',
      '自由段落说明，不带列表前缀也必须保留。',
    ]);
  });

  it('preserves unknown custom sections, tables, subheadings, and fenced code blocks losslessly', () => {
    const input = [
      '# Release Checklist',
      '',
      '## Goal',
      'Ship v0.1.0 cleanly.',
      '',
      '## TODO',
      '- [ ] Tag release',
      '',
      '## Notes',
      '- Verify zero node_modules',
      '',
      '## Links',
      '- [Repo](https://github.com/qxy653348/agent-blackboard-mcp)',
      '',
      '### Design Snippets',
      '```markdown',
      '# Not A Title',
      '## Goal',
      '## Fake Heading Inside Fence',
      '- [ ] Not a real TODO',
      '```',
      '',
      '## Metrics',
      '| Metric | Target |',
      '| --- | --- |',
      '| Bundle | < 1 MB |',
      '',
    ].join('\n');

    const parsed = parseBoardMarkdown(input, { fallbackTitle: 'Fallback' });
    expect(parsed.title).toBe('Release Checklist');
    expect(parsed.goal).toBe('Ship v0.1.0 cleanly.');
    expect(parsed.todos).toHaveLength(1);
    expect(parsed.extraSections).toHaveLength(2);
    expect(parsed.extraSections[0]?.heading).toBe('## Links');
    expect(parsed.extraSections[0]?.rawContent).toContain('## Fake Heading Inside Fence');
    expect(parsed.extraSections[1]?.heading).toBe('## Metrics');
    expect(parsed.extraSections[1]?.rawContent).toContain('| Bundle | < 1 MB |');

    const roundTrip = serializeBoardMarkdown(parsed);
    expect(roundTrip).toBe(input);
    expect(parseBoardMarkdown(roundTrip, { fallbackTitle: 'Fallback' })).toEqual(parsed);
  });

  it('round-trips multi-line indented TODOs and Notes with nested bullets and blank lines', () => {
    const input = [
      '# Deep Task',
      '',
      '## Goal',
      'Line 1 of goal',
      '',
      'Line 2 of goal',
      '',
      '## TODO',
      '- [ ] Refactor storage engine',
      '  - keep atomic writes',
      '',
      '  verify Windows retries',
      '- [x] Write docs',
      '',
      '## Notes',
      '- Constraint block',
      '  second line',
      '',
      '  fourth line after blank',
      '',
    ].join('\n');

    const parsed = parseBoardMarkdown(input, { fallbackTitle: 'Deep Task' });
    expect(parsed.goal).toBe('Line 1 of goal\n\nLine 2 of goal');
    expect(parsed.todos[0]?.text).toBe(
      'Refactor storage engine\n- keep atomic writes\n\nverify Windows retries',
    );
    expect(parsed.notes[0]?.text).toBe('Constraint block\nsecond line\n\nfourth line after blank');

    const serialized = serializeBoardMarkdown(parsed);
    expect(serialized).toBe(input);
    expect(parseBoardMarkdown(serialized, { fallbackTitle: 'Deep Task' })).toEqual(parsed);
  });

  it('generates deterministic unique IDs that stay stable across external insertions/deletions', () => {
    const before = parseBoardMarkdown(
      '# Board\n\n## TODO\n- [ ] Task A\n- [ ] Duplicate\n- [ ] Duplicate\n- [ ] Task B\n',
      { fallbackTitle: 'Board' },
    );
    const afterExternalInsert = parseBoardMarkdown(
      '# Board\n\n## TODO\n- [ ] Newly inserted externally\n- [ ] Task A\n- [ ] Duplicate\n- [ ] Duplicate\n- [ ] Task B\n',
      { fallbackTitle: 'Board' },
    );

    // Identical duplicate texts still receive distinct deterministic IDs
    expect(before.todos[1]?.id).not.toBe(before.todos[2]?.id);
    // Existing items preserve exact IDs even though array indices shifted
    expect(afterExternalInsert.todos[1]?.id).toBe(before.todos[0]?.id);
    expect(afterExternalInsert.todos[2]?.id).toBe(before.todos[1]?.id);
    expect(afterExternalInsert.todos[3]?.id).toBe(before.todos[2]?.id);
    expect(afterExternalInsert.todos[4]?.id).toBe(before.todos[3]?.id);
  });

  it('preserves preamble text and handles long unrestricted content without truncation', () => {
    const longGoal = 'Long goal paragraph '.repeat(600).trim();
    const md = `# Title\n\n${longGoal}\n\n## TODO\n  - [x] Indented first checkbox\n`;
    const parsed = parseBoardMarkdown(md, { fallbackTitle: 'Fallback' });

    expect(parsed.goal).toBe(longGoal);
    expect(parsed.todos).toHaveLength(1);
    expect(parsed.todos[0]?.done).toBe(true);
    expect(parsed.todos[0]?.text).toBe('Indented first checkbox');
  });

  it('handles empty boards, tilde code fences inside TODO/Notes, stray text, and empty extra sections', () => {
    const emptyMd = serializeBoardMarkdown({
      title: '   ',
      goal: '',
      todos: [],
      notes: [],
      extraSections: [{ heading: '## EmptyCustom', rawContent: '' }],
    });
    expect(emptyMd).toBe('# Blackboard\n\n## Goal\n\n## TODO\n\n## Notes\n\n## EmptyCustom\n');

    const complexMd = [
      '# Complex',
      '',
      'Preamble note',
      '',
      '## Goal',
      'Explicit goal',
      '',
      '## TODO',
      '- [ ] Check snippet',
      '  ~~~ts',
      '  // ## Not a heading',
      '  const x = 1;',
      '  ~~~',
      'Stray unindented task line',
      '',
      '## Notes',
      'First paragraph line 1',
      'First paragraph line 2',
      '',
      '```bash',
      'echo "standalone fenced note"',
      '```',
      '',
      '## EmptySection',
      '',
    ].join('\n');

    const parsed = parseBoardMarkdown(complexMd, { fallbackTitle: 'Fallback' });
    expect(parsed.goal).toBe('Preamble note\n\nExplicit goal');
    expect(parsed.todos).toHaveLength(2);
    expect(parsed.todos[0]?.text).toContain('~~~ts');
    expect(parsed.todos[1]?.text).toBe('Stray unindented task line');
    expect(parsed.notes).toHaveLength(2);
    expect(parsed.notes[0]?.text).toBe('First paragraph line 1\nFirst paragraph line 2');
    expect(parsed.notes[1]?.text).toContain('standalone fenced note');
    expect(parsed.extraSections).toEqual([{ heading: '## EmptySection', rawContent: '' }]);
  });
});
