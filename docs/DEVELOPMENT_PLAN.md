# Agent Blackboard MCP — 分阶段开发与开源发布计划（DEVELOPMENT_PLAN）

> 本文档规划 `agent-blackboard-mcp` 从仓库脚手架、核心存储引擎、MCP 协议实现、侧边栏 UI 到 GitHub 正式发布 v0.1.0 / v0.2.0 的里程碑、验证策略与风险预案。

---

## 1. 研发环境基线

- **Node.js**：`>= 20.0.0`（当前本地验证环境 `v24.15.0` / `npm 11.12.1`）
- **核心依赖选型**：
  - Server：`@modelcontextprotocol/sdk`、`zod`
  - UI：`react`、`react-dom`、`@modelcontextprotocol/ext-apps`、`lucide-react`（轻量图标按需 Tree-shaking）
  - Build & Test：`typescript`、`vite`、`vite-plugin-singlefile`、`tsup`（或 `tsc`）、`vitest`

---

## 2. 里程碑拆解

### Phase 0：工程脚手架与构建流水线（已完成）
- [x] 已就绪 `.gitignore`、`.gitattributes`（强制 `LF` 换行防 Windows `CRLF` 破坏 shebang）、`LICENSE`（MIT, `qxy653348`）及全套设计文档。
- [x] 初始化 `package.json`（ESM、bin 入口 `agent-blackboard-mcp`、`files` 与完整 build/test/verify 脚本）。
- [x] 配置 `tsconfig.json`、`tsup.config.ts`（单文件零依赖 `dist/server/index.js` + `#!/usr/bin/env node`）、`vite.config.ts`（单文件 `dist/ui/app.html`）与 `vitest.config.ts`。
- [x] 创建 GitHub Actions 工作流（`.github/workflows/ci.yml` 含 Node 20/22 + Windows `.NET 8` 悬浮窗校验；`.github/workflows/release.yml` 双 Job 自动构建并打包 `agent-blackboard-plugin-<tag>.zip`）。
- [x] 创建 `plugin.json`、`mcp_config.json`、`assets/logo.svg`、`skills/blackboard/SKILL.md`。
- **实际验收**：`dist/server/index.js` + `dist/ui/app.html` 合计 `< 1 MB`，零 `console.log`，无 `node_modules` 独立目录执行 `--version` 通过。

### Phase 1：混合存储与无损 Markdown 引擎（已完成）
- [x] 实现 `src/shared/types.ts`、`src/shared/constants.ts` 与 `src/shared/schemas.ts`（无字数硬限制，严格校验安全 slug 与路径）。
- [x] 实现 `atomic-fs.ts`（原子写 + Windows 重试退避 + 路径穿越防护 + `KeyedAsyncLock`）与 `git-exclude.ts`（含 worktree 兼容）。
- [x] 实现 `markdown-codec.ts`（中英文标准标题识别、代码块感知、多行缩进 TODO/Notes 解析、未知章节无损保留、稳定 ID 锚定）。
- [x] 实现 `global-store.ts` 与 `hybrid-store.ts`（项目注册表、`__global__` 兜底、`hybrid` / `global-only` 无损切换、乐观锁 `revision` 冲突检测）。
- [x] 实现 `context-resolver.ts`（4 级项目定位链）与 `proposal-engine.ts`（提案队列、结构化操作应用、`forceQueue` 强制人工审批、直写快照与字节级 Undo）。
- **实际验收**：核心存储与领域层单测覆盖率 `> 93%`。

### Phase 2：MCP Server、文档导入与本地桥接层（已完成）
- [x] 实现 `src/server/mcp-server.ts`：注册 `ui://blackboard/app.html` Resource、5 个 Model 工具与 10 个 App 专属工具（含 `app_scan_project_docs` / `app_import_document`）。
- [x] 实现 `context-formatter.ts`、`doc-importer.ts`（智能扫描项目文档/粘贴文本分拣 Goal/TODO/Notes 并去重）与可选 `antigravity-conv.ts` 适配器。
- [x] 实现 `action-router.ts`、`http-bridge.ts`（零依赖 `127.0.0.1` HTTP+SSE 桥接与 24 字节随机 Token 鉴权）与 `overlay-launcher.ts`。
- [x] 实现 CLI 入口 `src/server/index.ts`（支持 `--data-dir`、`--default-project`、`--open-overlay`、`--no-auto-overlay`、`--version`、`--help`）。
- [x] 编写 `InMemoryTransport` 集成测试与文档导入器单测（共 7 个测试文件 / 40 个用例全部通过）。

### Phase 3：桌面悬浮 UI 与 Windows 原生桌宠宿主（已完成）
- [x] 实现 `useMcpApp.ts`（双通道：本机 HTTP+SSE 桌面桥接 + 标准 SEP-1865 MCP Apps）与 `useDebouncedSave.ts`（急切防抖保存、零 `localStorage` 依赖）。
- [x] 构建完整 UI 组件：`PetOrb`（`44×44` 悬浮图标 + 提案小红点）、`DesktopDragBar`、`HeaderBar`（含 `📥` 文档导入抽屉与 `⚙` 重置位置/退出）、`MasterGoalBanner`、`ProposalBanner`（支持全选/逐条勾选/行内编辑后采纳）、`GoalSection`（动态自适应单行/多行高度）、`TodoSection`、`NotesSection`、`FooterBar`、`GlobalDashboard`（宽屏双栏）。
- [x] 构建 Windows 原生 `.NET 8 WPF + WebView2` 悬浮宿主 `desktop/win-overlay/`（零任务栏 `WS_EX_TOOLWINDOW`、Antigravity 左上角锚定与前后台跟随、点 `×` 收起为图标、8 方向调大小、单实例 NamedPipe IPC、窗口状态持久化），产出单文件 `dist/desktop/AgentBlackboardOverlay.exe`（~1.23 MB）。

### Phase 4：Antigravity 实机联调与 UX 迭代（已完成）
- [x] 安装到 `~/.gemini/config/plugins/agent-blackboard/` 并完成实机联调：
  - 基于实机体验反馈从固定侧边栏演进为「零任务栏桌宠悬浮图标 + 点击展开/点叉收起 + 自动跟随 Antigravity」形态；
  - 实机验证 `open_blackboard`、`read_blackboard`、`propose_blackboard_update` 提案审批流、Goal 动态自适应高度、自定义 6px 细滚动条与 `📥` 智能文档自动导入。

### Phase 5：v0.1.0 开源发布（已完成）
- [x] 完善中英文 `README.md` / `README.zh-CN.md`（含亮/暗主题、AI 提案审批与文档自动导入高清预览图）、`CONTRIBUTING.md` 与 `CHANGELOG.md`，更新 `release.yml` 自动打包 Windows 悬浮窗。
- [x] 推送仓库至 `https://github.com/qxy653348/agent-blackboard-mcp`，打 `v0.1.0` Tag 触发 CI 全绿与 GitHub Release 自动发布零依赖插件包 `agent-blackboard-plugin-v0.1.0.zip`（713 KB）。

### Phase 6：v0.2.0 体验升级与一键分发（已完成）
- [x] Windows 原生全局快捷键 `Ctrl+Alt+Shift+B`（`RegisterHotKey` + `WM_HOTKEY`，避开 Antigravity 自带 `Ctrl+Alt+B` 侧栏快捷键；支持在 `⚙` 设置面板切换 `Ctrl+Alt+K` / `Alt+Shift+B` / `Ctrl+Alt+O` 或关闭、任意应用下秒切展开/收起并恢复前窗口焦点、防冲突提示与 NamedPipe `QUIT` 升级通道）。
- [x] TODO 抓起跟随式拖拽排序（从文字右侧空白处或左侧手柄直接抓起浮起卡片跟随光标移动并实时让位，正文保持纯可选中复制 + 右侧 `✎` 按钮编辑）与快速输入框多行粘贴批量创建 TODO（支持 Markdown/Unicode 复选框、项目符号与中英文编号）。
- [x] 迁移至 scoped npm 包 `@qxy653348/agent-blackboard-mcp`（随包附带 Windows 原生悬浮窗），新增 `npx @qxy653348/agent-blackboard-mcp install-antigravity` / `uninstall-antigravity` 一键安装卸载 CLI（支持 Windows 悬浮窗运行态热替换与零 `node_modules` 隔离校验）。
- [x] 补齐 16 个新增单测（总计 9 个测试文件 / 56 个用例全绿）。

### Phase 7：v0.3.0 第三方桌宠开放集成与效率体验完全体（已完成）
- [x] **第三方桌宠可选集成（默认零打扰，按需开启）**：
  - 伴生唤起模式（`--companion` 隐藏自带角落图标、`status --json` / `badge --json` / `open` / `toggle` / `hide` / `serve-bridge [--port]` CLI、`/api/badge` 与 `/api/window/{open,toggle,hide}` 接口、`--anchor-x/y` 桌宠身旁防越界弹出）。
  - 直嵌 WebView 模式（`?embed=1&theme=&transparent=1` 无壳嵌入、`postMessage` 双向徽标与 `▶` 待办回传、本地来源受控 CORS、设置内一键复制嵌入链接）及 [docs/EMBEDDING.md](./EMBEDDING.md) 接入指南。
- [x] **外部 Markdown 修改自动热同步**：新增零依赖 `BoardFileWatcher`（250ms 防抖 + 内部写入回声抑制），外部编辑器改完 `.blackboard/*.md` 自动通过 SSE 实时刷新悬浮窗。
- [x] **周报导出 & 快捷搜索 & Notes 统一手感**：新增 `app_export_report` 一键复制项目周报 Markdown、`🔍` / `Ctrl+F` 快速筛选待办/约束与子黑板（含已归档）跳转，以及 Notes 纯文本复制 + `✎` 编辑 + 空白处抓起拖拽排序 + 多行粘贴。
- [x] 全套单测扩充至 11 个测试文件 / 61 个用例全绿。

### Phase 8：v0.4.0 跨平台原生悬浮窗专项（已完成）
- [x] macOS（Swift `NSPanel` + `WKWebView` + `Carbon` 全局热键，Universal `arm64`/`x86_64`）与 Linux（C `GTK3` + `WebKitGTK` + `X11` 全局热键）原生桌宠悬浮窗，以及 GitHub Actions 三端自动构建并统一打包至单包 `< 2 MB` 发版
- [x] 全局快捷键键盘自由录制自定义（支持物理键码归一化、防误锁日常打字校验、录制态自动挂起原生热键及扩展特殊键）与 npm 公开包发布闭环（同时支持 npm OIDC Trusted Publishing 免密 provenance 发布与 `NPM_TOKEN` 兼容发布、幂等检测与 `workflow_dispatch` 手动补发）
- [x] 全套单测扩充至 12 个测试文件 / 68 个用例全绿。

### Phase 9：v0.5.0「任务 / 学习」双模式黑板与 AI 陪学闭环（已完成）
- [x] **MCP Tool Annotations 全量补齐与未来工具强制门禁**：为 `src/server/mcp-server.ts` 全部 16 个工具补齐显式布尔 `annotations`（`readOnlyHint`、`destructiveHint`、`idempotentHint`、`openWorldHint`），并在 `tests/mcp-server.test.ts`、`docs/MCP_SPEC.md`、`CONTRIBUTING.md` 中固化硬性约束。
- [x] **双模式无损切换与四段式学习 Markdown 编解码**：支持按项目主黑板或子黑板独立切换 `task`（`Goal / TODO / Notes`）与 `learning`（`Understanding / Questions / Concepts / Pitfalls`）并支持混用；无损解析三态掌握度 `- [ ] / - [~] / - [x]` 与 `问题 :: 折叠答案`（安全避让 Rust/C++ `::` 与代码块）。
- [x] **完整 AI 陪学交互闭环**：新增费曼理解 `🎓 检验`、疑问区 `▶ 请教` 与 `✨ 一键转概念卡`、三态掌握清单 + 顶栏 `👁 遮盖` 抽认自测、底栏 `🎲 抽查 1 题`（优先抽取 `◐ 模糊` 项）与 `📎 带学情给 AI` 画像挂载、宽屏 `🎯 跨黑板待强化与卡点汇总`、学习态文档自动分拣导入及学习复盘周报。
- [x] 全套单测扩充至 13 个测试文件 / 74 个用例全绿。

---

## 3. 风险与缓解预案

| 风险 | 影响 | 缓解策略 |
| :--- | :--- | :--- |
| **Antigravity Desktop Hub `roots/list` 返回空** | 自动定位不到当前工作区 | 通过 4 级解析链自动回退到上次项目或内置 `__global__` 草稿板，并在 UI 顶部支持 1 键添加/切换本地路径，绝不报错阻塞。 |
| **Windows 文件占用导致 `fs.rename` 偶发 `EPERM`/`EBUSY`** | 外部编辑器同时打开 `.md` 时保存失败 | 原子写入内置 3 次短退避重试；若仍失败保留内存草稿并向用户展示清晰重试提示。 |
| **用户外部手改 Markdown 造成结构冲突** | 覆盖用户手写内容或解析失败 | 引入 `revision` 乐观锁冲突弹窗 + 未知章节 `extraSections` 原样保留 + 宽容中英文标题匹配。 |
| **iframe 刷新/关闭无 teardown 导致丢失未保存输入** | 刚敲完的 TODO 丢失 | 彻底不依赖 teardown 与 `localStorage`；输入框 250ms 急切防抖落盘，勾选/删除/审批操作实时落盘。 |
| **Antigravity 宿主未开放部分扩展能力（或未来变更）** | 按钮无响应或报错 | 全部扩展调用严格包裹 `getHostCapabilities()` 与 `try/catch`（含 `-32601` 兼容处理），平滑降级为剪贴板复制。 |
