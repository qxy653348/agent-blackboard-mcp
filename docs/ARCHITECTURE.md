# Agent Blackboard MCP — 系统架构与存储设计（ARCHITECTURE）

> 本文档定义 `agent-blackboard-mcp` 的整体系统架构、混合存储引擎、双向无损 Markdown 解析协议、人机提案状态机以及 Antigravity 桌宠悬浮窗 / 通用 MCP Apps 兼容策略。
>
> **v0.1.0 架构演进补充**：为避免占据 Antigravity 侧边栏与编辑视野，v0.1.0 在原有单文件 Server (`dist/server/index.js`) 与单文件 UI (`dist/ui/app.html`) 基础上，新增了本机回环 HTTP+SSE 桥接层（`src/server/bridge/`，24 字节随机 Token 鉴权）、Windows 原生 `.NET 8 WPF + WebView2` 零任务栏桌宠悬浮宿主（`desktop/win-overlay/` → `dist/desktop/AgentBlackboardOverlay.exe`）与智能文档分拣导入引擎（`src/server/domain/doc-importer.ts`，强制走提案队列人工确认）。

---

## 1. 总体系统架构

`agent-blackboard-mcp` 采用 **TypeScript 单仓前后端一体化 + 零运行时依赖双单文件打包架构**：
- **后端（MCP Server）**：基于 `@modelcontextprotocol/sdk` + `zod` 运行在 `stdio` 传输层，通过 `tsup` 内联全部依赖打成单一 `dist/server/index.js`（无原生 C++ 依赖、运行时零 `node_modules`），负责 MCP Tools、MCP `ui://` Resource、混合持久化存储、文件监听与可选 Antigravity 本地服务适配。
- **前端（MCP App UI）**：基于 React + `@modelcontextprotocol/ext-apps`，通过 Vite + `vite-plugin-singlefile` 打包为单个自包含 HTML 文件（`dist/ui/app.html`），由 MCP Server 通过 `ui://blackboard/app.html` 提供给宿主 iframe 渲染。
- **跨平台与分发**：仓库根目录通过 `.gitattributes` 强制 `LF` 换行（保证 `#!/usr/bin/env node` 在 macOS/Linux 下可运行）；源码分支不提交 `dist/`，通过 GitHub Actions Release 自动打包 `agent-blackboard-plugin-v*.zip`（零构建解压即用）并支持同步发布 npm。

```mermaid
flowchart TD
    subgraph Host["MCP Host (Antigravity / Claude / Cursor / VS Code)"]
        Agent["LLM / Agent Loop"]
        Pane["MCP App Iframe\n(aux_pane / global / inline)"]
        LS["Antigravity Local LS\n(Optional ConversationService)"]
    end

    subgraph Server["agent-blackboard-mcp (Node.js stdio MCP Server)"]
        Router["MCP Tool & Resource Router"]
        Resolver["Project & Board Context Resolver"]
        Proposal["Proposal Queue & Direct-Write Engine"]
        Parser["Loss-Minimizing Markdown Codec"]
        Store["Hybrid Storage Manager"]
        Watcher["External File Change Detector"]
        ConvAdapter["Optional Antigravity Adapter"]
    end

    subgraph Disk["Local Filesystem"]
        ProjMD["Workspace: .blackboard/\nproject.md + boards/*.md"]
        GlobalData["Global Data Dir (PLUGIN_DATA / ~/.agent-blackboard/)\nindex.json + meta.json + proposals.json + snapshots/"]
    end

    Agent <-->|"MCP tools/call (model visible)"| Router
    Pane <-->|"JSON-RPC postMessage\napp.callServerTool (app visible)"| Router
    Pane -.->|"updateModelContext / sendMessage\ntoggle-aux-pane"| Host
    Router --> Resolver
    Router --> Proposal
    Proposal --> Store
    Resolver --> Store
    Store --> Parser
    Parser <--> ProjMD
    Store <--> GlobalData
    Watcher -.->|"mtime / hash check"| ProjMD
    ConvAdapter -.->|"Optional HTTP+JSON"| LS
```

---

## 2. 客户端分层兼容架构

为了做到「**Antigravity 体验拉满，同时任何 MCP 客户端都能用**」，系统严格划分为三层能力梯度：

| 梯度 | 代表客户端 | 承载形态 | 可用能力 | 降级行为 |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1：Antigravity 原生插件** | Antigravity Desktop / IDE | `aux_pane` 侧边栏（`hideFloatingComposer: true`）+ `global` 左栏全屏 + `inline` + `skills/blackboard/SKILL.md` | 全部 UI 编辑、上下文胶囊（`updateModelContext`）、单条派发（`sendMessage`）、侧边栏打开 `.md`（`toggle-aux-pane`）、可选绑定本地对话列表 | 完整体验，无降级 |
| **Tier 2：标准 MCP Apps 宿主** | 支持 SEP-1865 的 MCP 客户端 | `inline` 交互式 iframe（遵守标准 `ui://` 资源与 `ext-apps` 协议） | 全部 UI 编辑、提案审批、主题变量跟随、本地混合存储 | 按 `app.getHostCapabilities()` 动态检测：无 `updateModelContext` 时切换为「一键复制上下文」；无 `message` 时隐藏或改为复制单条指令；无 `toggle-aux-pane` 时复制文件路径 |
| **Tier 3：纯文本 MCP 宿主** | Cursor / Claude Code / 通用 CLI | 纯 MCP Tools 文本交互 + 用户直接在 IDE 打开 `.blackboard/*.md` | `read_blackboard`、`propose_blackboard_update`、`open_blackboard`（返回整洁 Markdown）、`list_projects_and_boards` | Model 仍能正常读取/提交提案；用户可设 `directWrite` 或使用 `review_proposal` 文本工具审批，且可直接手改 `.blackboard/*.md` |

---

## 3. 仓库目录结构规划

```text
agent-blackboard-mcp/
├── package.json                  # npm 发布入口（bin: agent-blackboard-mcp）
├── tsconfig.json
├── vite.config.ts                # UI 单文件打包（vite-plugin-singlefile）
├── plugin.json                   # Antigravity 插件清单（仓库根目录即合规插件包）
├── mcp_config.json               # Antigravity 插件 MCP 配置（使用 ${PLUGIN_ROOT} / ${PLUGIN_DATA}）
├── assets/
│   └── logo.svg                  # 高对比度透明背景正方形图标（>=128x128，留 10% 边距）
├── skills/
│   └── blackboard/
│       └── SKILL.md              # 轻量按需 Skill（引导 AI 按需读黑板与简洁提案）
├── docs/
│   ├── PRD.md                    # 产品需求文档
│   ├── ARCHITECTURE.md           # 系统架构与存储设计（本文档）
│   ├── MCP_SPEC.md               # MCP Tools / Resources / UI 协议规范
│   └── DEVELOPMENT_PLAN.md       # 分阶段开发与发布路线图
├── src/
│   ├── shared/                   # 前后端共享类型、Zod Schema、常量
│   │   ├── types.ts
│   │   ├── schemas.ts
│   │   └── constants.ts
│   ├── server/                   # MCP Server 后端
│   │   ├── index.ts              # CLI 与 stdio 启动入口（解析 --data-dir 等参数）
│   │   ├── mcp-server.ts         # Tools & ui:// Resource 注册
│   │   ├── storage/
│   │   │   ├── hybrid-store.ts   # 混合存储协调器与并发控制
│   │   │   ├── markdown-codec.ts # 双向无损 Markdown 解析与序列化
│   │   │   ├── global-store.ts   # 全局 index/meta/proposals/snapshots 读写
│   │   │   ├── atomic-fs.ts      # 原子文件写入与路径安全校验
│   │   │   └── git-exclude.ts    # .git/info/exclude 可选助手
│   │   ├── domain/
│   │   │   ├── context-resolver.ts # 4 级项目与子黑板解析器
│   │   │   ├── proposal-engine.ts  # 提案队列、Diff 应用、直写撤销快照
│   │   │   └── context-formatter.ts# 生成给 AI 的极简上下文文本
│   │   └── adapters/
│   │       └── antigravity-conv.ts # 可选 Antigravity ConversationService 适配器
│   └── ui/                       # MCP App React 前端
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx
│       ├── hooks/
│       │   ├── useMcpApp.ts      # ext-apps 握手、主题变量、能力探测封装
│       │   └── useDebouncedSave.ts # 急切防抖持久化（替代 localStorage）
│       ├── components/
│       │   ├── HeaderBar.tsx     # 项目/子黑板切换器
│       │   ├── MasterGoalBanner.tsx # 子黑板顶部主目标折叠条
│       │   ├── ProposalBanner.tsx   # AI 待审提案区（逐条/编辑/采纳/忽略）
│       │   ├── GoalSection.tsx
│       │   ├── TodoSection.tsx
│       │   ├── NotesSection.tsx
│       │   ├── FooterBar.tsx     # 附带胶囊 / 打开源文件 / 模式切换
│       │   └── GlobalDashboard.tsx  # 宽屏双栏总览视图
│       └── styles/
│           └── theme.css         # 宿主流式 CSS Variables + 暗/亮兜底值
├── tests/                        # Vitest 单元测试与集成测试
│   ├── markdown-codec.test.ts
│   ├── hybrid-store.test.ts
│   ├── proposal-engine.test.ts
│   └── mcp-server.test.ts
└── dist/                         # 构建产物（.gitignore 忽略；由 GitHub Release 与 npm 发布时自动构建）
    ├── server/index.js           # tsup 单文件零依赖 MCP Server（含 #!/usr/bin/env node）
    └── ui/app.html               # vite-plugin-singlefile 单文件自包含 MCP App HTML
```

---

## 4. 混合存储架构与数据布局

### 4.1 设计哲学：内容与元数据彻底分离

| 层级 | 物理位置 | 存放内容 | 面向受众 |
| :--- | :--- | :--- | :--- |
| **纯净内容层** | 项目根目录 `.blackboard/`（或 `global-only` 模式的全局目录） | `project.md`、`boards/<slug>.md` | 人类直接阅读/编辑、Git 版本管理、AI 快速阅读 |
| **元数据与交互层** | 全局数据目录（`${PLUGIN_DATA}` / `--data-dir` / `~/.agent-blackboard/`） | 项目注册表、子黑板顺序/归档/对话绑定、UI 折叠偏好、AI 提案队列、直写撤销快照、内置全局草稿黑板 | MCP Server & UI 内部状态（绝不污染代码仓库） |

### 4.2 项目目录文件格式（纯净 Markdown）

```text
<project-root>/
└── .blackboard/
    ├── project.md                # 项目主黑板
    └── boards/
        ├── auth-refactor.md      # 子黑板 1
        └── dark-mode-fix.md      # 子黑板 2
```

**标准 `.md` 模板示例**：

```markdown
# Agent Blackboard MCP

## Goal
打造一款常驻 Agent 侧边栏的极简开源小黑板 MCP，支持项目主黑板与对话子黑板。

## TODO
- [ ] 完成混合存储双向 Markdown 解析器
- [x] 对齐技术需求与系统架构文档
- [ ] 实现 SEP-1865 单文件 UI 并在 Antigravity 联调

## Notes
- 项目目录里只放纯净 Markdown，不混入 JSON 元数据
- 不设硬性字数限制，保持自由度
```

### 4.3 全局数据目录结构

```text
<DATA_DIR>/                       # 默认 ~/.agent-blackboard/ 或 Antigravity ${PLUGIN_DATA}
├── index.json                    # 全局项目注册表 + 上次激活项目指针
├── global-boards/                # 无工作区时的内置 "Global Scratchpad" 及 global-only 项目 .md
│   └── __global__/
│       ├── project.md
│       └── boards/*.md
└── projects/
    └── <projectId>/              # SHA-256(normalizedRootPath).slice(0, 16) 或 "__global__"
        ├── meta.json             # 子黑板排序、归档、置顶、对话绑定、directWrite 开关、UI 折叠偏好
        ├── proposals.json        # AI 待审批提案队列（支持历史最近 50 条）
        └── snapshots/            # 直写模式自动备份的最近 10 份撤销快照（用于一键 Undo）
```

---

## 5. 双向无损 Markdown 解析协议（Markdown Codec）

因为用户可能会直接用 VS Code / 记事本打开 `.blackboard/project.md` 手动修改，解析器必须做到**宽容输入、规范输出、绝不吞掉手写内容**。

### 5.1 解析规则
1. **标题（Title）**：首个 `# <text>` 作为黑板标题；若缺失，主黑板回退为目录名，子黑板回退为 `slug`。
2. **双模式标准章节匹配（大小写不敏感，兼容中英文别名与 `task` ↔ `learning` 无损互转）**：
   - **Goal / Understanding**：`## Goal` / `## 目标` / `## 核心目标`（任务模式）；`## Understanding` / `## 我的理解` / `## 核心理解` / `## 费曼总结`（学习模式）
   - **Questions（学习模式专属，切回任务模式时若非空亦原样保留）**：`## Questions` / `## 疑问` / `## 疑问与卡点`
   - **TODO / Concepts**：`## TODO` / `## 待办` / `## 待办清单`（任务模式）；`## Concepts` / `## 掌握清单` / `## 知识点`（学习模式，支持 `- [ ]` 未学、`- [~]` 模糊、`- [x]` 已掌握，以及首行 `Prompt :: Answer` 折叠抽认语法，安全跳过无空格的 `std::mem::swap`）
   - **Notes / Pitfalls**：`## Notes` / `## 约束` / `## 备忘`（任务模式）；`## Pitfalls` / `## 易错` / `## 易错 / 对比与出处`（学习模式）
3. **TODO 行解析**：
   - 匹配 `^- \[( |x|X)\]\s+(.*)$`（同时兼容 `* [ ]`），支持多行缩进续行或纯单行任务文本（**不截断字数**）。
   - 为每条 TODO 生成确定性 ID（`t_<shortHash(normalizedText + occurrenceIndex)>`），并在 `meta.json` 中记录最近一次已知顺序，保证用户外部增删某行时其余勾选状态与引用不漂移。
4. **Notes 解析**：
   - 优先解析 `- <item>` / `* <item>` 列表项；若存在非列表自由段落，也作为独立 Note 条目完整保留，绝不丢弃。
5. **未知章节原样保留（Extra Sections Preservation）**：
   - 任何不匹配三段式名称的 `## <Other Heading>` 及其全部正文、代码块、表格，原封不动存储在 `extraSections: Array<{ heading: string; rawContent: string }>` 中；序列化回写文件时原样追加在 `## Notes` 之后。

### 5.2 并发控制与原子落盘
- **Revision 令牌**：每次读取 `.md` 计算 `revision = sha256(utf8Bytes).slice(0, 16)`。
- **原子写入**：所有文件写入先写 `<target>.<pid>.<rand>.tmp`，再执行 `fs.rename` 覆盖（Windows 下若遇偶发文件锁如杀毒软件/编辑器占用，执行 3 次短退避重试 20ms/50ms/100ms）。
- **乐观并发冲突检测**：
  - UI 提交编辑时携带 `expectedRevision`。
  - 若磁盘上的文件被外部编辑器改过（`diskRevision !== expectedRevision`），Server 返回结构化 `CONFLICT` 响应并附带最新磁盘内容，UI 提示「外部文件已更新」并提供「重新加载磁盘版本 / 覆盖写入」选项，绝不静默覆盖用户手写内容。

---

## 6. 项目与子黑板解析策略（Context Resolver）

由于 MCP App 从侧边栏 `+` 启动时宿主以空参数 `{}` 调用入口工具，Server 采用 **4 级确定性回退链** 保证任何场景都能零错误秒开：

```text
Priority 1: 工具调用显式传入的 projectPath / projectId（来自 UI 切换器或 Agent 调用）
    ↓ (未提供)
Priority 2: MCP 协议 roots/list 返回的首个有效本地目录 URI（file://... 转规范化本地路径）
    ↓ (客户端不支持 roots 或桌面端 Hub 返回空列表)
Priority 3: 全局 index.json 记录的 lastActiveProjectId（记住用户上次在看的项目）
    ↓ (首次使用或上次目录已不存在)
Priority 4: 内置虚拟项目 "__global__"（全局便签黑板，无需打开任何项目即可使用）
```

### 子黑板与 Antigravity 对话的可选绑定
- **默认通用模型**：子黑板本质上是项目下独立的轻量切片（`boards/<slug>.md`），用户在顶部下拉 1 秒新建/切换，跨所有 MCP 客户端 100% 一致。
- **Agent 联动定位**：当 Agent 在对话中调用 `open_blackboard({ projectPath, subBoard, conversationId })` 时，Antigravity 会将参数刷新到已打开的侧边栏面板，自动切到对应子黑板。
- **可选 Antigravity 对话列表集成（`src/server/adapters/antigravity-conv.ts`）**：
  - 启动时检测环境变量 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_CSRF_TOKEN` 是否存在；不存在则完全关闭该适配器，零开销、零报错。
  - 存在时，UI 点击「关联对话」可调用 app-only 工具请求本地 `product.v1.ConversationService/ListConversations`，让用户一键把某个子黑板绑定到真实对话 ID/标题（绑定关系记录在 `meta.json` 的 `linkedConversationIds`，绝不写入项目 `.md`）。

---

## 7. 人机提案状态机（Proposal Engine）

核心目标：**高自由度（不限字数）+ 人类拥有最终合并权（防 AI 越俎代庖）**。

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> PendingProposal: AI 调用 propose_blackboard_update\n(默认模式: proposal)
    Idle --> AppliedWithUndo: AI 调用 propose_blackboard_update\n(用户已开启: directWrite=true)

    PendingProposal --> Applied: 用户点击「全部采纳 / 逐条采纳」
    PendingProposal --> Applied: 用户在 UI 内「编辑后采纳」
    PendingProposal --> Dismissed: 用户点击「忽略」

    AppliedWithUndo --> Reverted: 用户点击「一键撤销 Undo」
    Applied --> Idle
    Dismissed --> Idle
    Reverted --> Idle
```

### 支持的原子提案操作（`ProposalOperation`）
AI 提交提案时使用结构化原子操作数组（而非整篇覆盖 Markdown），让用户可以在 UI 上清晰看到 Diff 并**逐条勾选采纳**：
- `set_goal`：提议更新目标文本
- `add_todo`：提议新增一条 TODO
- `toggle_todo`：提议将某条 TODO 标记为完成/未完成
- `update_todo`：提议修改某条 TODO 文本
- `remove_todo`：提议删除某条 TODO
- `add_note` / `update_note` / `remove_note`：提议增改删一条约束/便签
- `create_sub_board`：提议新建一块子黑板并预填初始目标/TODO

---

## 8. MCP App 前端架构与宿主约束应对

严格遵循 SEP-1865 与 Antigravity MCP Apps 运行时约束：

1. **零浏览器本地存储依赖**：iframe 运行在独立隔离源上，`localStorage` / `IndexedDB` 刷新即失且跨视图不共享 → 所有状态与草稿均通过 `app.callServerTool()` 急切保存到 MCP Server（文本输入 250ms 防抖保存，勾选/排序/提案审批立即保存）。
2. **无 teardown 依赖**：Antigravity 关闭/重载面板时不发 `ui/resource-teardown`，且会中止在途请求 → 急切保存 + 轻量乐观 UI 更新 + 失败回滚提示。
3. **握手顺序严格保证**：先注册 `app.ontoolinput`、`app.ontoolresult`、`app.onhostcontextchanged`，再调用 `await app.connect()`，随后立即应用 `applyDocumentTheme` 与 `applyHostStyleVariables`。
4. **严格 CSP 与单文件打包**：使用 `vite-plugin-singlefile` 将 React、CSS、图标 SVG 全部内联进单一 HTML（目标 `< 400KB`），不请求任何外部 CDN，兼容默认 `default-src 'none'` CSP。
5. **底部防遮挡**：`aux_pane` entrypoint 声明 `"hideFloatingComposer": true`，确保底部「附带给 AI / 源文件 / 模式切换」操作条在侧边栏最大化时不被对话浮动输入框盖住。
6. **大结果与并发防护**：
   - `CallToolResult` 轨迹大小上限为 1 MiB → `open_blackboard` 只返回当前项目与当前激活黑板的精简视图；项目全量历史/归档列表按需通过 app-only 工具分批拉取。
   - 控制在途 `app.callServerTool` 请求队列，远低于 24 并发上限。

---

## 9. 安全性设计

- **路径穿越防护**：
  - `slug` 仅允许 `/^[a-zA-Z0-9\u4e00-\u9fa5_-]{1,64}$/`（或自动转安全 kebab-case slug），严禁 `..`、`/`、`\` 及 Windows 保留文件名（`CON`/`PRN`/`NUL` 等）。
  - 写入项目文件前使用 `path.resolve` 校验最终路径严格位于 `<projectRoot>/.blackboard/` 之内。
- **敏感信息提示**：文档明确提醒用户若在 `.blackboard/` 记录敏感凭据或内部信息，建议在 UI 开启「仅本机忽略（`.git/info/exclude`）」或切至 `global-only` 模式。
- **零外部联网**：Server 默认不发出任何公网请求（可选 Antigravity 本地适配仅访问本机 `ANTIGRAVITY_LS_ADDRESS` 回环地址）。
