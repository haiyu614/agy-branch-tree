# Agy Branch Tree (Antigravity 对话分支树插件)

An official-API **Antigravity Plugin** (Sidecar UI + MCP Tools + Lifecycle Hooks + Skill) that organizes Antigravity conversation forks into an interactive **parent-child visual branch tree**.

把 Antigravity 原本平铺的对话 Fork 组织成清晰的**父子关系可视化分支树**，支持任意轮次一键自动建分支、双击节点直接跳转对话、自动识别原生 Fork 与双分支分叉点对比。

---

## 核心特性 / Features

- **多源融合的父子分支谱系引擎（Auto Lineage Engine）**
  - 按分叉轮次（`@T#`）→ 创建时间自动构建无环父子树；
  - 4 层优先级识别：手动/插件创建边 → `ConversationService` 原生 `parentConversationId` → 分支交接标记 → **本地 `transcript.jsonl` 前缀自动匹配**（自动识别 Antigravity 原生 Fork 及精确分叉轮次）。
- **官方 Sidecar UI：真正的一键自动建分支与直接跳转**
  - 基于 Antigravity 官方 `sidecar_sdk`，直连本机 `ConversationService`；
  - 点击画布节点 `+` 或轮次时间线上的 **「一键从此轮分支」**，自动继承前 K 轮上下文创建真实子分支对话、自动挂入树形图，并调用 `window.sidecar.ui.toggleConversation` 直接打开新对话；
  - 也支持「自定义分支」弹窗（可选 **精简摘要 / 完整对话记录 / 空白闲置分支（0 Token）**）；
  - 双击任意节点或点击「打开对话」即可瞬间切换对应会话。
- **双视图交互画布（Graph & Outline）**
  - 水平（`L → R`）/ 垂直（`T → B`）树形 SVG 画布，支持滚轮缩放、拖拽平移、适配视图、定位当前对话、子树折叠、悬停高亮「根 → 当前节点」祖先路径；
  - 紧凑大纲视图适配窄侧栏；自动跟随 Antigravity 深色/浅色主题，支持中英双语切换；
  - 内置只读 **「示例树预览」** 模式，开箱即可体验多级分支树与对比功能。
- **分支管理、对比与导出**
  - 自定义分支名、状态标签（进行中 / 实验中 / 已采纳 / 已归档 / 已放弃）、轨道颜色、备注、星标/置顶/归档、手动调整父节点（含环检测）；
  - **双分支对比（Compare）**：自动计算最近公共祖先（LCA）、共享前置轮次与分叉后的并排差异；
  - 导出为 **Markdown（含可点击 `conversation://` 链接）**、**Mermaid 流程图** 或 **JSON**。

---

## 架构概览 / Architecture

```text
agy-branch-tree/
├── plugin.json                     # Antigravity 插件清单
├── mcp_config.json                 # MCP 服务端配置（Agent 工具集）
├── hooks.json                      # 轻量级会话生命周期钩子
├── assets/logo.svg                 # 插件图标
├── sidecars/branch-tree/
│   ├── sidecar.json                # 官方 Sidecar UI 配置（AUX_PANE）
│   └── main.mjs                    # Sidecar HTTP 后端（直连 ConversationService）
├── lib/
│   ├── store.mjs                   # 持久化分支状态与偏好设置（原子写入）
│   ├── conversation-api.mjs        # product.v1.ConversationService 客户端
│   ├── transcript-parser.mjs       # transcript.jsonl 轮次与 Token 解析器
│   ├── lineage-engine.mjs          # 4 层谱系推理、防环、LCA 对比与导出引擎
│   └── mcp-protocol.mjs            # 标准 JSON-RPC 2.0 MCP Stdio 传输层
├── ui/
│   ├── app.js                      # 前端交互应用（Sidecar + MCP App 双适配）
│   ├── tree-layout.js              # 水平/垂直树形布局与贝塞尔边计算
│   ├── styles.css                  # 宿主主题自适应样式
│   ├── i18n.js                     # 简中 / English 词典
│   └── demo-data.js                # 只读示例分支树数据
├── dist/
│   ├── sidecar.html                # 自包含 Sidecar 前端构建产物
│   └── app.html                    # 自包含 MCP App 前端构建产物
├── scripts/
│   ├── branch-hook.mjs             # SessionStart / PreInvocation / Stop 钩子
│   ├── build-ui.mjs                # esbuild 单文件 HTML 构建脚本
│   └── install.mjs                 # 一键安装到 ~/.gemini/config/plugins/
├── skills/branch-tree/SKILL.md     # 配套 Agent 技能
├── server.mjs                      # MCP Stdio 服务端入口
└── test/                           # 单元测试、MCP 协议与 Sidecar 集成测试
```

---

## 安装与使用 / Installation

### 方式一：克隆并一键安装（推荐，已内置构建产物，无需额外编译）

```bash
git clone https://github.com/haiyu614/agy-branch-tree.git
cd agy-branch-tree
node scripts/install.mjs
```

安装后 Antigravity 会自动发现并启动插件（无需重启）：
- 在 Antigravity 右侧辅助栏点击 **`+`** → 选择 **Branch Tree** 即可打开可视化面板；
- 在对话中可直接对 Agent 说“打开对话分支树”或“从第 2 轮创建一个新分支”。

### 方式二：本地开发与测试

需要 Node.js >= 20：

```bash
npm install
npm run build:ui
npm test
npm run install:local
```

---

## License

[MIT](./LICENSE)
