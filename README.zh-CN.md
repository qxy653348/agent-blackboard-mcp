# Agent Blackboard MCP（Agent 桌宠小黑板）

> 一块由人类主导、像桌宠一样自由悬浮的 **「项目主黑板 + 对话子黑板」** MCP 插件，与项目内纯净 Markdown 双向无损同步，告别冗长 AI 说明与反复上翻聊天记录。

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/qxy653348/agent-blackboard-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/qxy653348/agent-blackboard-mcp/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/qxy653348/agent-blackboard-mcp?include_prereleases&label=Release)](https://github.com/qxy653348/agent-blackboard-mcp/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![MCP Apps](https://img.shields.io/badge/MCP%20Apps-SEP--1865-green.svg)](https://github.com/modelcontextprotocol/ext-apps)
[![M8ven Score](https://m8ven.ai/badge/mcp/qxy653348-agent-blackboard-mcp-qwcp78?v=67b698cee46b2c3a60144723a2973f05)](https://m8ven.ai/mcp/qxy653348-agent-blackboard-mcp-qwcp78?s=readme)

---

## 为什么做这款小黑板？

和 AI Agent 协作写代码时，经常遇到三个痛点：
1. AI 生成的计划和总结太长太杂，不够直观；
2. 聊了十几轮之后，最初定下的目标、硬性约束和待办清单全被埋在上面，需要反复上翻；
3. 传统侧边栏插件会挤占本就宝贵的对话或编辑器视野。

**Agent Blackboard MCP** 把一块极简、完全由你主导的悬浮小黑板挂在工作区左上角：

- **跨平台原生桌宠悬浮窗（Windows / macOS / Linux 三端原生）**：
  - **零任务栏 / Dock 打扰**：不在 Windows 任务栏与 `Alt+Tab`（`WS_EX_TOOLWINDOW`）、macOS Dock 与 `Cmd+Tab`（`NSPanel` `.accessory`）或 Linux 任务栏（`GTK3` Utility）出现独立图标。
  - **图标展开 / 点叉收起 + 可自由录制全局快捷键 `Ctrl+Alt+Shift+B`**：启动后默认收起为 Antigravity 对话区左上角一颗 `44×44` 悬浮黑板图标；点击或任意软件下按 **`Ctrl+Alt+Shift+B`**（不与 Antigravity 自带 `Ctrl+Alt+B` 侧栏冲突，亦可在 `⚙` 设置点击 **`录制`** 直接按下键盘自定义任意组合键）即可秒开聚焦、再按自动收起并还原原窗口焦点，可自由拖拽与八方向调大小。
  - **智能跟随窗口**：自动跟随 Antigravity 前后台显隐（切到别的软件时自动隐藏），也可点 `📌` 切换全局置顶并微调透明度。
- **项目主黑板 + 对话子黑板（支持「任务模式 / 学习模式」双模式混用）**：每个项目拥有唯一**项目主黑板**（`.blackboard/project.md`）和多个按任务/专题切分的**子黑板**（`.blackboard/boards/<slug>.md`）；支持一键切换 **任务模式**（`Goal / TODO / Notes`）与 **AI 陪学模式**（`💡 我的理解 + 🎓 费曼检验`、`❓ 疑问与卡点 + 一键转概念卡`、`🧩 三态掌握清单 ○/◐/● + 👁 遮盖抽认自测`、`⚠️ 易错与出处`、`🎲 随机抽查 1 题` 与 `📎 带学情给 AI`），同一项目内不同子黑板也可自由混用。
- **智能文档自动导入（必须人工确认）**：点击顶部 `📥` 可自动扫描项目文档（`docs/`、`README*.md`、`TODO*.md` 等）或直接粘贴原始需求文本，自动分拣出 **Goal / TODO / Notes** 并与现有条目去重，**强制进入提案审批队列**（即使开启直写模式也会先经你勾选/修改确认后再落盘）。
- **人类主导、抓起跟随拖拽、快捷搜索与周报导出**：Goal 自适应高度；TODO 与 Notes 统一为文字纯可选中复制（右侧 `✎` 编辑）+ 文字右侧空白处/手柄抓起浮起卡片实时让位拖拽 + 多行粘贴批量落盘；顶部 `🔍`（`Ctrl/Cmd+F`）秒搜待办/约束及已归档子黑板；设置内一键复制项目周报 Markdown；**不设任何硬性字数上限**。
- **人机权责清晰（提案审批 + 可选直写撤销）**：AI 默认可随时调用 `read_blackboard` 读取黑板，但写入会进入黑板顶部 **「AI 提案队列」**，由你一键 *全部采纳 / 逐条勾选 / 行内编辑后采纳 / 忽略*；高频结对时也可按黑板一键开启 **「允许 AI 直写」**（附带字节级一键 Undo 撤销）。
- **纯净混合存储 + 外部修改自动热同步**：项目内只生成人类可读、Git 友好的极简 Markdown（外部手写的自定义 `##` 章节无损保留），内置轻量文件监听，在外部编辑器修改 `.blackboard/*.md` 自动通过 SSE 实时同步到小黑板。提案队列、撤销快照、窗口位置与折叠偏好统一存放在全局数据目录。
- **可选第三方桌宠开放集成（默认零打扰）**：默认开箱独立使用；如果你有自己的 AI 桌宠，也可以按需通过**伴生唤起模式**（`--companion` + `toggle --anchor-x --anchor-y`）或**直嵌模式**（`?embed=1&transparent=1` + `postMessage` 联动徽标与 `▶` 待办派发）5 分钟接入，详见 [docs/EMBEDDING.md](./docs/EMBEDDING.md)。
- **零依赖单文件分发 + 跨客户端兼容**：后端 `tsup` 单文件 `dist/server/index.js` + 前端单文件 `dist/ui/app.html`（合计 `< 1 MB`，运行时零 `node_modules`）+ 三端轻量原生悬浮窗（Windows `AgentBlackboardOverlay.exe`、macOS `agent-blackboard-overlay-darwin`、Linux `agent-blackboard-overlay-linux-x64`，整包合计 `< 2 MB`）。同时支持 Claude Desktop / Cursor / VS Code 等标准 MCP 客户端（无 UI 自动降级为整洁文本工具）。

---

## 界面预览

<table>
  <tr>
    <td align="center" width="33%">
      <img src="./assets/screenshot-dark-proposal.png" alt="暗色主题子黑板与 AI 提案逐条审批" width="260" /><br />
      <sub><b>暗色主题 · 子黑板与 AI 提案审批</b><br />顶部常驻主目标 + 逐条勾选 / 行内编辑采纳</sub>
    </td>
    <td align="center" width="33%">
      <img src="./assets/screenshot-doc-import.png" alt="智能文档自动导入抽屉" width="260" /><br />
      <sub><b>智能文档自动导入（📥）</b><br />自动扫描项目文档或粘贴文本 → 强制提案人工确认</sub>
    </td>
    <td align="center" width="33%">
      <img src="./assets/screenshot-light-board.png" alt="亮色主题项目主黑板" width="260" /><br />
      <sub><b>亮色主题 · 项目主黑板</b><br />自适应高度 Goal、秒勾 TODO 与纯净 Markdown 同步</sub>
    </td>
  </tr>
</table>

---

## 纯净 Markdown 双模式示例（任务模式 & 学习模式）

```markdown
# Agent Blackboard MCP

## Goal
打造一款人类主导的桌面悬浮「桌宠小黑板」MCP 插件，与项目内纯净 Markdown 双向无损同步。

## TODO
- [x] 完成混合存储与无损双向 Markdown 解析引擎
- [x] 实现三端原生桌宠悬浮窗与智能文档自动导入
- [ ] 发布 v0.5.0 双模式版本

## Notes
- 项目内只放纯净 Markdown，提案、快照与元数据统一存放在全局目录
```

切换为**学习模式**（或创建学习子黑板）时，自动映射为四段式纯净 Markdown（完美兼容 `- [~]` 模糊态与 `问题 :: 折叠答案` 抽认语法）：

```markdown
# Pin 与 Unpin

## Understanding
Pin 向编译器承诺值在 Drop 前不会在内存中移动，解决自引用结构体指针悬垂。

## Questions
- [ ] Future 首次 poll 前为何还能移动？

## Concepts
- [~] Unpin 为什么不是“取消固定”？ :: 它是可安全移动的自动 trait，多数类型默认实现
- [x] 自引用结构体为何怕 std::mem::swap :: swap 会导致内部指针仍指向旧栈地址

## Pitfalls
- 容易把 Unpin 误解为解锁操作，实际表示“豁免 Pin 约束”
```

---

## 安装与使用

### 方式一：`npx` 一键安装 Antigravity 插件（推荐）

```bash
npx -y @qxy653348/agent-blackboard-mcp install-antigravity
```

一条命令即可将零依赖 MCP Server、单文件 UI、Skill 与三端原生桌宠悬浮窗（Windows / macOS / Linux）直接安装/升级到 `~/.gemini/config/plugins/agent-blackboard/`，刷新或重启 Antigravity 即生效。

- 如不希望启动时自动拉起左上角小图标，可加参数 `--no-auto-overlay`。
- 随时可用 `npx -y @qxy653348/agent-blackboard-mcp uninstall-antigravity` 干净卸载插件（绝不删除你的 `.blackboard/*.md` 与元数据）。

### 方式二：下载 GitHub Releases 预构建压缩包

1. 前往 [GitHub Releases](https://github.com/qxy653348/agent-blackboard-mcp/releases) 下载 `agent-blackboard-plugin-v*.zip`。
2. 直接解压到插件目录：
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\agent-blackboard\`
   - **macOS / Linux**：`~/.gemini/config/plugins/agent-blackboard/`
3. 刷新或重启 Antigravity 即可生效（无需 `node_modules`，无需本地构建）。

> 原生悬浮窗运行环境说明：
> - **Windows**：依赖系统自带的 WebView2 与 [.NET 8 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/8.0)；
> - **macOS**：直接调用系统内置 `NSPanel` + `WKWebView`（macOS 12+，Apple Silicon 与 Intel 通用二进制，无需额外安装运行时）；
> - **Linux**：使用系统 `libgtk-3` + `libwebkit2gtk-4.1` + X11/XWayland。
> 启动 Antigravity 后会在会话界面左上角自动出现 `44×44` 小黑板悬浮图标，任意软件下按 **`Ctrl+Alt+Shift+B`** 即可一键展开/收起（可在 `⚙` 设置点击 **`录制`** 自由按下键盘录制快捷键）。

### 方式三：从源码构建安装

```bash
git clone https://github.com/qxy653348/agent-blackboard-mcp.git
cd agent-blackboard-mcp
npm install
# 自动构建 MCP Server + 单文件 UI + 当前系统（Windows / macOS / Linux）原生桌宠悬浮窗并安装：
npm run build:all && npm run install:antigravity
```

### 方式四：通用 MCP 客户端（Claude Desktop / Cursor / VS Code）

```json
{
  "mcpServers": {
    "agent-blackboard": {
      "command": "npx",
      "args": [
        "-y",
        "@qxy653348/agent-blackboard-mcp",
        "--no-auto-overlay"
      ]
    }
  }
}
```

### 独立命令行启动桌宠悬浮窗

```bash
# 不依赖 MCP 宿主，直接独立唤起悬浮小黑板
npx -y @qxy653348/agent-blackboard-mcp --open-overlay --default-project /path/to/your/project

# 查看版本与命令行参数
npx -y @qxy653348/agent-blackboard-mcp --help
```

常用子命令与参数：
- `install-antigravity [--dir <path>] [--no-auto-overlay]`：一键安装或升级 Antigravity 插件。
- `uninstall-antigravity [--dir <path>]`：卸载 Antigravity 插件（保留所有黑板文件与元数据）。
- `status [--json]` / `badge [--json]`：查询运行中的桥接状态、嵌入地址以及待办/提案徽标数。
- `open` / `toggle` / `hide`（支持 `--companion`、`--anchor-x`、`--anchor-y`、`--project`）：供第三方桌宠伴生唤起/收起小黑板。
- `serve-bridge [--port <n>]`：以无头模式启动本地 HTTP+SSE 桥接，供 Electron/Tauri 等桌宠直接内嵌 `?embed=1`。
- `--data-dir <path>`：全局数据目录（存放元数据、提案队列、撤销快照与悬浮窗几何配置，默认 `~/.agent-blackboard/` 或 `${PLUGIN_DATA}`）。
- `--default-project <path>`：当客户端未提供 `roots/list` 时的默认项目目录。
- `--open-overlay`：启动本地桥接服务并直接展开桌宠悬浮窗。
- `--no-auto-overlay`：stdio 启动时不自动拉起左上角悬浮图标（也可设环境变量 `AGENT_BLACKBOARD_NO_AUTO_OVERLAY=1`）。

---

## MCP 工具一览

| 工具名 | 可见范围 | 用途 |
| :--- | :--- | :--- |
| `open_blackboard` | Model + App | 唤起或聚焦桌宠悬浮小黑板，并切换到指定项目或子黑板 |
| `read_blackboard` | Model + App | 只读获取项目主黑板和/或当前子黑板的精简 Markdown 内容 |
| `propose_blackboard_update` | Model + App | 提交结构化 Goal / TODO / Notes / 子黑板更新提案（默认进入人工审批队列，开启直写时自动留存 Undo 快照） |
| `list_blackboards` | Model + App | 列出已注册项目及下属子黑板（含未完成待办数与待审提案数） |
| `review_proposal` | Model + App | 纯文本宿主兜底审批工具（严格要求仅在用户明确指示时调用） |

另有 11 个 App 专属工具（`visibility: ["app"]`）通过本机回环 HTTP + SSE 桥接服务（24 字节随机 hex Token 鉴权）与标准 SEP-1865 `ui://blackboard/app.html` 驱动前端实时保存、项目管理、提案审批、一键撤销、智能文档导入、周报 Markdown 导出与可选本地对话绑定。

---

## 本地开发与校验

```bash
npm run typecheck      # TypeScript 严格类型检查
npm test               # Vitest 单元测试与集成测试（74 用例）
npm run build:all      # 打包单文件 Server + 单文件 UI + 当前系统原生悬浮窗
npm run verify:dist    # 校验零 console.log、CSP 自包含、版本号一致性、体积上限与无 node_modules 独立运行
```

贡献规范与版本记录请参阅 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [CHANGELOG.md](./CHANGELOG.md)。

---

## 技术文档导航

- **[产品需求文档（`docs/PRD.md`）](./docs/PRD.md)**：痛点分析、用户旅程、功能优先级与非目标。
- **[系统架构与存储设计（`docs/ARCHITECTURE.md`）](./docs/ARCHITECTURE.md)**：总体架构、桌宠悬浮窗桥接、混合存储布局、双向无损 Markdown 解析协议与安全设计。
- **[MCP 与 UI 接口规范（`docs/MCP_SPEC.md`）](./docs/MCP_SPEC.md)**：Tool 契约、`ui://` 资源规范与 Antigravity 插件打包清单。
- **[开发与发布路线图（`docs/DEVELOPMENT_PLAN.md`）](./docs/DEVELOPMENT_PLAN.md)**：Phase 0~8 里程碑完成情况、测试验收与风险缓解。
- **[第三方桌宠开放集成指南（`docs/EMBEDDING.md`）](./docs/EMBEDDING.md)**：可选的伴生唤起模式（Companion）与 `?embed=1` 直嵌模式接入说明与示例。

---

## 开源协议

基于 [MIT License](./LICENSE) 开源。
