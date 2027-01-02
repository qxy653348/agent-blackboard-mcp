# Agent Blackboard MCP — 协议与接口规范（MCP_SPEC）

> 本文档定义 `agent-blackboard-mcp` 对外暴露的全部 MCP Resource、MCP Tools（区分 Model 可见与 App 专属）、前端与宿主（Windows 桌宠悬浮桥接 / SEP-1865）的交互契约，以及 Antigravity Plugin 打包规范。
>
> **v0.1.0 实装变更说明**：
> - `open_blackboard` 移除了固定的 `aux_pane`/`global` 侧边栏入口，改为直接通过本机回环 HTTP+SSE 桥接唤起并聚焦 Windows 原生桌宠悬浮窗（同时保留 `ui://blackboard/app.html` 供标准 SEP-1865 宿主渲染）。
> - App 专属工具扩充至 10 个，新增 `app_scan_project_docs`（扫描项目文档）与 `app_import_document`（自动分拣 Goal/TODO/Notes 并强制写入待审批提案队列）。
> - 打包体积基线调整为 `dist/ui/app.html < 700 KB`（React 19 + ext-apps + zod/v4 基线）且 `dist/server/index.js + dist/ui/app.html < 1 MB`。

---

## 1. MCP Server 基础声明

- **Server Name**：`agent-blackboard`
- **Transport**：`stdio`（CLI 入口：`agent-blackboard-mcp [--data-dir <path>] [--default-project <path>]`）
- **Capabilities**：`tools` + `resources`（支持 `roots/list` 客户端请求探测当前工作区）
- **热重载开发变量**：若环境变量 `AGENT_BLACKBOARD_APP_HTML` 已设置，每次读取 `ui://` 资源时直接从该本地路径读取 HTML，实现前端改完即刷、无需重启 MCP Server。

---

## 2. MCP App UI Resource 规范

| 字段 | 值 |
| :--- | :--- |
| **URI** | `ui://blackboard/app.html` |
| **Name** | `Agent Blackboard UI` |
| **MIME Type** | `text/html;profile=mcp-app` |
| **大小限制** | 协议上限 10 MiB；本项目打包目标 `< 400 KB` |
| **CSP 策略** | 使用默认严格 CSP（`default-src 'none'`），不声明任何外部 `connectDomains` / `resourceDomains`，全部 JS/CSS/SVG 内联于单一 HTML |

**Resource `_meta` 配置**：

```json
{
  "ui": {
    "prefersBorder": false
  },
  "com.google.antigravity/ui": {
    "scrollable": true
  }
}
```

---

## 3. 核心共享数据结构（TypeScript 契约）

```ts
export type BoardScope = 'project' | 'sub';
export type BoardMode = 'task' | 'learning';
export type ConceptMastery = 'new' | 'fuzzy' | 'mastered';
export type StorageMode = 'hybrid' | 'global-only';
export type WriteMode = 'proposal' | 'direct';

export interface TodoItem {
  id: string;           // 确定性稳定短 ID，如 "t_a1b2c3d4"
  text: string;         // 待办文本或概念提问，无字数硬上限
  done: boolean;
  mastery?: ConceptMastery; // 学习模式三态掌握度（new / fuzzy / mastered）
  detail?: string;          // 学习模式折叠答案（Markdown 序列化为 "Prompt :: Answer"）
}

export interface QuestionItem {
  id: string;           // 如 "q_c3d4e5f6"
  text: string;         // 学习模式疑问与卡点
  resolved: boolean;
}

export interface NoteItem {
  id: string;           // 如 "n_e5f6a7b8"
  text: string;         // 自由文本，无字数硬上限
}

export interface ExtraMarkdownSection {
  heading: string;      // 保留用户外部手写的未知二级标题，如 "## Links"
  rawContent: string;   // 原样正文，写回时无损追加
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
  filePath: string;     // 实际落盘的 .md 绝对路径
  revision: string;     // SHA-256 内容哈希前 16 位（用于乐观锁冲突检测）
  updatedAt: string;    // ISO 8601
}

export interface SubBoardSummary {
  slug: string;
  title: string;
  status: 'active' | 'archived';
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
  projectId: string;    // "__global__" 或 normalizedPath 的 16 位哈希
  name: string;
  rootPath: string | null;
  storageMode: StorageMode;
  gitExcluded: boolean;
  subBoardCount: number;
  openTodoCount: number;
  pendingProposalCount: number;
  lastOpenedAt: string;
}
```

---

## 4. Model 可见工具（LLM Tool Surface）

为防止工具过多污染 LLM 上下文，向 Model 暴露的工具严格精简为 **5 个核心工具**（其中审批兜底工具仅面向无 UI 客户端）。所有工具均**不设任何字数硬性拒绝规则**。

### 4.1 `open_blackboard`（入口工具 / UI Entrypoint）

- **Visibility**：`["model", "app"]`（默认双向可见）
- **`_meta` 配置**：

```json
{
  "ui": {
    "resourceUri": "ui://blackboard/app.html"
  },
  "com.google.antigravity/ui": {
    "entrypoints": [
      {
        "type": "aux_pane",
        "title": "Blackboard",
        "hideFloatingComposer": true
      },
      {
        "type": "global",
        "title": "Blackboard"
      }
    ]
  }
}
```

- **Input Schema**（**所有字段均可选**，满足宿主以 `{}` 启动入口的要求）：
  ```ts
  {
    projectPath?: string;      // 工作区绝对路径
    projectId?: string;        // 已注册项目 ID 或 "__global__"
    subBoard?: string;         // 目标子黑板 slug 或标题（自动模糊匹配）
    conversationId?: string;   // 若存在绑定的子黑板则自动定位
    view?: 'auto' | 'project' | 'sub' | 'dashboard';
  }
  ```
- **Output**：
  - `content`（text）：当前打开黑板的极简 Markdown 预览（兼容纯文本宿主）。
  - `structuredContent`：当前激活项目摘要、主黑板内容（或摘要）、当前激活子黑板内容、待处理提案列表与所有项目精简索引（严格控制在 `< 200 KB`，远低于 1 MiB 轨迹限制）。

### 4.2 `read_blackboard`

- **Visibility**：`["model", "app"]`
- **用途**：只读获取当前项目主黑板和/或指定子黑板内容，零副作用。
- **Input Schema**：
  ```ts
  {
    projectPath?: string;
    projectId?: string;
    scope?: 'project' | 'sub' | 'both'; // 默认 "both"
    subBoard?: string;                  // 省略时返回当前激活子黑板
    conversationId?: string;
    includeCompleted?: boolean;         // 默认 true
  }
  ```
- **Output**：整洁的 Markdown 文本 + `structuredContent`。

### 4.3 `propose_blackboard_update`

- **Visibility**：`["model", "app"]`
- **用途**：AI 提交对主黑板或子黑板的结构化更新请求。
  - 若目标黑板 `writeMode === "proposal"`（默认）：写入全局 `proposals.json` 队列，等待用户在黑板 UI 审批，**绝不直接改写项目 `.md`**。
  - 若目标黑板 `writeMode === "direct"`（用户主动开启）：先保存撤销快照到 `snapshots/`，立即原子写回 `.md`。
- **Input Schema**：
  ```ts
  {
    projectPath?: string;
    projectId?: string;
    scope: 'project' | 'sub';
    subBoard?: string;                  // scope="sub" 时必填（或自动匹配激活子黑板）
    summary: string;                    // 一句话概括本次更新意图（展示在提案栏标题）
    operations: Array<
      | { op: 'set_goal'; goal: string }
      | { op: 'add_todo'; text: string; done?: boolean }
      | { op: 'toggle_todo'; todoId?: string; matchText?: string; done: boolean }
      | { op: 'update_todo'; todoId?: string; matchText?: string; text: string }
      | { op: 'remove_todo'; todoId?: string; matchText?: string }
      | { op: 'add_note'; text: string }
      | { op: 'update_note'; noteId?: string; matchText?: string; text: string }
      | { op: 'remove_note'; noteId?: string; matchText?: string }
      | { op: 'create_sub_board'; title: string; slug?: string; goal?: string; todos?: string[]; notes?: string[] }
    >;
  }
  ```
- **Output**：明确告知模型当前结果是 `queued_for_approval`（附 `proposalId`）还是 `applied_directly`（附 `snapshotId`）。

### 4.4 `list_blackboards`

- **Visibility**：`["model", "app"]`
- **用途**：列出所有已注册项目，或列出指定项目下的主黑板与全部子黑板（含未完成 TODO 数与待审批提案数）。
- **Input Schema**：
  ```ts
  {
    projectPath?: string;
    projectId?: string;
    includeArchived?: boolean;          // 默认 false
  }
  ```

### 4.5 `review_proposal`（纯文本宿主兜底工具）

- **Visibility**：`["model", "app"]`
- **用途**：仅当用户在**无 UI 的纯文本 MCP 客户端**中明确指令“采纳/忽略某条提案”时由模型调用；工具描述严格约束 **“严禁在未经用户明确指示的情况下自行批准 AI 提案”**。
- **Input Schema**：
  ```ts
  {
    projectPath?: string;
    projectId?: string;
    proposalId: string;
    action: 'accept' | 'dismiss';
  }
  ```

---

## 5. App 专属工具（Hidden from Model）

以下工具统一声明 `_meta: { "ui": { "visibility": ["app"] } }`，**模型完全不可见**，仅供侧边栏/全局 UI 通过 `app.callServerTool()` 毫秒级调用：

| 工具名 | 职责 | 关键入参 |
| :--- | :--- | :--- |
| `app_get_state` | 拉取最新项目索引、当前主黑板/子黑板、提案队列、Undo 状态及 Antigravity 适配器可用性 | `{ projectId?, subBoardSlug?, includeArchived? }` |
| `app_save_board` | 保存用户在 UI 中对 Title / Goal / TODOs / Notes 的完整或增量编辑 | `{ projectId, scope, subBoardSlug?, title, goal, todos, notes, expectedRevision?, forceOverwrite? }` |
| `app_manage_project` | 新增/切换/移除项目登记、切换 `hybrid` / `global-only`、切换 `.git/info/exclude` | `{ action, projectId?, rootPath?, name?, storageMode?, gitExcluded? }` |
| `app_manage_sub_board` | 新建、重命名、归档/恢复、置顶、排序、删除子黑板；提升 TODO 到主黑板；绑定/解绑对话 ID | `{ action, projectId, slug?, title?, todoId?, conversationId? }` |
| `app_resolve_proposal` | 对待审提案执行「全部采纳 / 勾选逐条采纳（支持前端编辑后的文本）/ 忽略」 | `{ projectId, proposalId, decision: 'accept' \| 'dismiss', selectedOps? }` |
| `app_set_write_mode` | 切换主黑板或指定子黑板的 `proposal` / `direct` 模式 | `{ projectId, scope, subBoardSlug?, writeMode }` |
| `app_undo_last_direct_write` | 一键回滚最近一次 AI 直写操作（从 `snapshots/` 恢复 `.md`） | `{ projectId, scope, subBoardSlug?, snapshotId? }` |
| `app_list_antigravity_conversations` | 可选调用本地 Antigravity `ConversationService/ListConversations` 返回近期对话列表供绑定 | `{ pageSize?: number }` |
| `app_scan_project_docs` | 扫描当前项目目录中的 Markdown/文本需求与待办文档 | `{ projectId }` |
| `app_import_document` | 从项目文档或粘贴内容中自动分拣 Goal/TODO/Notes 并强制写入待审批提案队列 | `{ projectId, scope, subBoardSlug?, filePath?, rawContent? }` |
| `app_export_report` | 汇总项目主黑板与子黑板生成极简 Markdown 进度/周报 | `{ projectId, includeArchived? }` |

### 5.1 Tool Annotations 强制规范（全量工具 & 后续新增约束）

所有已注册及**未来新增**的 MCP 工具（包括 Model 可见工具与 App 专属工具），都必须在 `src/server/mcp-server.ts` 的 `server.registerTool(...)` 中以内联布尔字面量显式补齐全部 4 项标准 MCP `annotations` 标记，并与 handler 实际行为严格一致（满足 OpenAI / Claude 等 MCP 目录审核与宿主安全提示规范）：

- `readOnlyHint`：无状态修改副作用时为 `true`，否则为 `false`。
- `destructiveHint`：可能覆盖或删除既有数据时为 `true`，只读或纯追加/仅入提案队列时为 `false`（`readOnlyHint: true` 时必须为 `false`）。
- `idempotentHint`：以相同参数重复调用不会产生额外副作用时为 `true`，否则为 `false`。
- `openWorldHint`：仅作用于本地工作区、本地数据目录或本机回环服务时为 `false`，访问外部互联网实体时为 `true`。

该约束由 `tests/mcp-server.test.ts` 遍历 `client.listTools()` 自动门禁校验，新增工具漏填或非布尔值将直接阻断测试与 CI。

---

## 6. UI ↔ Host 交互契约（SEP-1865 + Antigravity 扩展）

前端在 `await app.connect()` 后调用 `app.getHostCapabilities()` 动态探测并按需启用交互：

### 6.1 附带当前黑板给 AI（`updateModelContext`）
- **前提**：`capabilities.updateModelContext` 为真。
- **行为**：用户点击底部「📎 附带给 AI」开关时调用：
  ```ts
  await app.updateModelContext({
    content: [
      {
        type: 'text',
        text: formattedConciseBlackboardText,
        _meta: {
          'com.google.antigravity/ui': {
            label: `Blackboard: ${projectName}${subTitle ? ` / ${subTitle}` : ''}`,
            description: `${openTodoCount} open TODOs attached from Agent Blackboard`,
          },
        },
      },
    ],
  });
  ```
- **取消挂载**：再次点击开关时传入 `{ content: [] }` 清除上下文胶囊。
- **降级方案**（`global` 视图或不支持 `updateModelContext` 的客户端）：按钮切换为「📋 复制黑板上下文」，将精简 Markdown 复制到剪贴板。

### 6.2 单条 TODO 一键派发（`sendMessage`）
- **前提**：`capabilities.message` 为真。
- **行为**：用户点击某条 TODO 的 `▶` 按钮时，发送精简指令到当前对话：
  ```ts
  await app.sendMessage({
    role: 'user',
    content: [
      {
        type: 'text',
        text: buildTodoDispatchPrompt(masterGoal, currentBoard, todoItem),
      },
    ],
  });
  ```
- **降级方案**：`global` 视图或不支持 `message` 的客户端中切换为复制该条任务指令。

### 6.3 打开项目 `.md` 源文件（`toggle-aux-pane`）
- **行为**：调用 Antigravity 扩展请求打开对应 `file:///` URI：
  ```ts
  const res = await app.request(
    {
      method: 'com.google.antigravity/toggle-aux-pane',
      params: { tabType: 'fileView', uri: pathToFileUri(board.filePath) },
    },
    ToggleAuxPaneResultSchema,
  );
  ```
- **降级方案**：若返回 `isError: true` 或 `-32601`（非 Antigravity 宿主 / 全局视图），自动复制文件绝对路径并弹出轻量 Toast 提示。

---

## 7. Antigravity Plugin 打包规范

项目仓库根目录本身即是一个合规的 Antigravity Plugin 布局，克隆或安装到 `~/.gemini/config/plugins/agent-blackboard/` 后无需额外配置即可自动发现：

### 7.1 `plugin.json`（严格仅使用白名单顶级字段）

```json
{
  "name": "agent-blackboard",
  "displayName": "Agent Blackboard",
  "version": "0.1.0",
  "description": "Lightweight human-first project master blackboard and per-conversation sub-boards in the side pane, synced with clean project Markdown.",
  "logo": "assets/logo.svg",
  "repository": "https://github.com/qxy653348/agent-blackboard-mcp",
  "suggestedPrompts": [
    "Open the blackboard for this project",
    "Read the current blackboard goals and TODOs before we start",
    "Propose adding our agreed next steps to the active sub-board"
  ]
}
```

### 7.2 `mcp_config.json`（跨平台 Windows / macOS / Linux）

直接使用 `node` 启动编译后的 ESM 入口，避免依赖 Windows 下可能缺失的 `bash`：

```json
{
  "mcpServers": {
    "blackboard": {
      "command": "node",
      "args": [
        "${PLUGIN_ROOT}/dist/server/index.js",
        "--data-dir",
        "${PLUGIN_DATA}"
      ]
    }
  }
}
```

> **命名空间与零依赖提示**：Antigravity 会将上述服务自动命名为 `agent-blackboard_blackboard`，避免与任何其他插件的通用工具名冲突；`dist/server/index.js` 由 `tsup` 内联全部运行时依赖，解压 GitHub Release 压缩包后无需安装 `node_modules` 即可直接由 `node` 运行。

### 7.3 `skills/blackboard/SKILL.md`（按需触发，绝不强行全轮注入）

- 触发时机：用户提到“小黑板 / blackboard / 记到目标板 / 看下待办清单 / 同步刚才的结论到子黑板”时激活。
- 核心行为指引：
  1. 先用 `read_blackboard` 读取现状，避免重复添加已有 TODO。
  2. 提交更新时使用 `propose_blackboard_update`，尽量凝练条目与要点（清晰可读，不写大段废话）。
  3. 严禁未经用户明确指令调用 `review_proposal` 自行通过提案。
