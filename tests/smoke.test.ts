import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rootDir = path.resolve(import.meta.dirname, '..');

describe('Phase 0 project manifests', () => {
  it('has valid Antigravity plugin.json with whitelisted top-level fields only', () => {
    const allowedKeys = new Set([
      'name',
      'displayName',
      'version',
      'description',
      'logo',
      'author',
      'homepage',
      'repository',
      'suggestedPrompts',
      'disabled',
    ]);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'plugin.json'), 'utf8'),
    ) as Record<string, unknown>;

    for (const key of Object.keys(manifest)) {
      expect(allowedKeys.has(key)).toBe(true);
    }
    expect(manifest.name).toBe('agent-blackboard');
    expect(manifest.logo).toBe('assets/logo.svg');
    expect(fs.existsSync(path.join(rootDir, String(manifest.logo)))).toBe(true);
    expect(Array.isArray(manifest.suggestedPrompts)).toBe(true);
    expect((manifest.suggestedPrompts as unknown[]).length).toBeLessThanOrEqual(3);
  });

  it('has valid mcp_config.json referencing bundled dist/server/index.js', () => {
    const cfg = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'mcp_config.json'), 'utf8'),
    ) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    expect(cfg.mcpServers.blackboard).toBeDefined();
    expect(cfg.mcpServers.blackboard?.command).toBe('node');
    expect(cfg.mcpServers.blackboard?.args).toEqual([
      '${PLUGIN_ROOT}/dist/server/index.js',
      '--data-dir',
      '${PLUGIN_DATA}',
    ]);
  });

  it('includes skills/blackboard/SKILL.md with frontmatter', () => {
    const skillPath = path.join(rootDir, 'skills', 'blackboard', 'SKILL.md');
    const content = fs.readFileSync(skillPath, 'utf8');
    expect(content.startsWith('---')).toBe(true);
    expect(content).toContain('name: blackboard');
  });
});
