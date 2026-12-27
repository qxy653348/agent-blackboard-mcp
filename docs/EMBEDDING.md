# 第三方桌宠开放集成指南（Desktop Pet Companion & Embed Guide）

> **完全按需可选**：普通用户直接使用默认独立桌宠小黑板即可，无需任何额外配置。如果你正在开发或使用**自己的 AI 桌宠**（Electron / Tauri / WebView2 / Unity / Live2D / Python / C#），可以按需选择以下两种模式，5 分钟把 **Agent Blackboard** 接入你的桌宠。

---

## 模式一：伴生唤起模式（Companion Mode — 任意语言桌宠适用）

当你希望保留自己的桌宠形象作为唯一入口，点击桌宠时在桌宠身旁弹出 Agent Blackboard 的独立窗口（并且隐藏小黑板自带的 `44×44` 角落图标）：

### 1. 启动或触发（单行 CLI）

```bash
# 在桌宠屏幕坐标 (1280, 620) 旁展开或收起小黑板（--companion 会隐藏自带角落图标）
npx -y @qxy653348/agent-blackboard-mcp toggle --companion --anchor-x 1280 --anchor-y 620

# 指定项目与子黑板打开
npx -y @qxy653348/agent-blackboard-mcp open --companion --project /path/to/repo --sub-board auth-refactor

# 收起并隐藏小黑板
npx -y @qxy653348/agent-blackboard-mcp hide
```

> 若 Antigravity 或其他宿主已经启动了 Agent Blackboard MCP Server，`open` / `toggle` / `hide` 会自动发现运行中的本地桥接并毫秒级转发指令（无需启动第二个进程）。

### 2. 服务发现与实时红点（Badge / SSE）

```bash
# 机器可读 JSON：查询运行状态、URL、嵌入地址与当前待办/提案数
npx -y @qxy653348/agent-blackboard-mcp status --json

# 仅查询当前徽标统计
npx -y @qxy653348/agent-blackboard-mcp badge --json
```

本地 HTTP 接口（均需携带 `X-Blackboard-Token` 请求头或 `?token=` 查询参数，仅监听 `127.0.0.1`）：

| 端点 | 方法 | 说明 |
| :--- | :--- | :--- |
| `/health` | `GET` | 存活检测，返回 `{ ok, version, clients, port, pid }` |
| `/api/badge` | `GET` | 轻量红点摘要 `{ projectId, projectName, openTodoCount, doneTodoCount, pendingProposalCount, embedUrl }` |
| `/events?token=<token>` | `GET` (SSE) | 实时事件流，包含 `event: badge`、`event: state`、`event: focus`、`event: window` |
| `/api/window/open` | `POST` | 展开小黑板，支持 `{ anchorX?, anchorY?, projectPath?, subBoard?, companion? }` |
| `/api/window/toggle` | `POST` | 展开 / 收起切换，支持 `{ anchorX?, anchorY?, projectPath?, subBoard?, companion? }` |
| `/api/window/hide` | `POST` | 隐藏 / 收起小黑板 |

#### Python / C# / Unity 示例（调用本地 HTTP）

```python
import json, subprocess, urllib.request

info = json.loads(subprocess.check_output(["agent-blackboard-mcp", "status", "--json"]))
if info.get("running"):
    req = urllib.request.Request(
        f"{info['baseUrl']}/api/window/toggle",
        data=json.dumps({"anchorX": 1280, "anchorY": 620, "companion": True}).encode(),
        headers={"Content-Type": "application/json", "X-Blackboard-Token": info["token"]},
        method="POST",
    )
    urllib.request.urlopen(req)
```

---

## 模式二：直嵌模式（Embed Mode — Electron / Tauri / WebView2 桌宠适用）

当你的桌宠本身带气泡窗或内置 WebView，希望把小黑板**直接嵌进你原本的桌宠窗口里**（不弹出第二个窗口）：

### 1. 启动无头桥接（或复用已运行的 Antigravity 桥接）

```bash
# 方式 A：直接拉起无头桥接服务（支持可选 --port 固定端口），首行 stdout 输出 JSON 连接信息
npx -y @qxy653348/agent-blackboard-mcp serve-bridge --port 18420 --default-project /path/to/repo

# 方式 B：直接复用已在运行的小黑板桥接，读取 embedUrl
npx -y @qxy653348/agent-blackboard-mcp status --json
```

> 也可以直接在小黑板右上角 `⚙ → 复制桌宠嵌入链接` 一键获取当前的 `?embed=1` 地址。

### 2. URL 查询参数

```text
http://127.0.0.1:<port>/?token=<token>&embed=1&theme=dark&transparent=1
```

| 参数 | 说明 |
| :--- | :--- |
| `embed=1` | 开启嵌入式无壳模式：隐藏顶部拖拽栏、右下角缩放手柄与自带角落图标 |
| `theme=dark\|light` | 指定初始主题（不传则跟随系统主题） |
| `transparent=1` | 外壳背景透明，无缝融入毛玻璃 / 自定义气泡桌宠容器 |

### 3. `postMessage` 双向事件协议（Electron / Tauri iframe 示例）

> 仓库内置可直接双击打开体验的零依赖演示页：[examples/pet-embed-demo.html](../examples/pet-embed-demo.html)（粘贴 `⚙ → 复制桌宠嵌入链接` 即可实时查看桌宠徽标联动与 `▶` 待办回传）。

```html
<iframe
  id="blackboard"
  src="http://127.0.0.1:18420/?token=YOUR_TOKEN&embed=1&theme=dark&transparent=1"
  style="width: 360px; height: 520px; border: 0; border-radius: 12px;"
></iframe>

<script>
  const frame = document.getElementById('blackboard');

  // 监听来自小黑板的事件
  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || msg.source !== 'agent-blackboard') return;

    if (msg.type === 'blackboard:badge') {
      // 更新桌宠气泡/小红点：msg.openTodoCount / msg.pendingProposalCount
      console.log('Badge:', msg.projectName, msg.openTodoCount, msg.pendingProposalCount);
    } else if (msg.type === 'blackboard:dispatch-todo') {
      // 用户点击了某条 TODO 的 ▶ 按钮：把 msg.prompt 直接发给你的桌宠 AI！
      sendToMyPetAgent(msg.prompt);
    } else if (msg.type === 'blackboard:close') {
      // 用户在嵌入态按下 Esc：收起你的桌宠弹窗
      hidePetPopup();
    }
  });

  // 宿主桌宠也可主动控制小黑板主题或切换项目/子黑板
  frame.contentWindow.postMessage({ type: 'blackboard:set-theme', theme: 'light' }, '*');
  frame.contentWindow.postMessage({ type: 'blackboard:select-board', projectPath: 'F:/my-repo' }, '*');
</script>
```

---

## 安全说明

- 桥接服务**仅绑定 `127.0.0.1` 本机回环地址**，绝不暴露至局域网或公网。
- 所有 HTTP 与 SSE 接口均采用每次启动随机生成的 **24 字节十六进制 Token**（常量时间比对）鉴权。
- CORS 仅对本地宿主来源（`localhost`、`127.0.0.1`、`tauri://`、`app://`、`null`）放行，远程网页无法跨域访问。
