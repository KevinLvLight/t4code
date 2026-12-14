# T4 Code

<p align="left">
  <img src="assets/prod/logo.svg" alt="T4 Code Logo" width="64" height="64" />
</p>

**T4 Code** 是一个本地优先（Local-first）、可完全离线使用的桌面端与 Web AI 编码工作台，基于 T3 Code 深度定制。它将 **Claude Code**、**Codex** 与 **Pi** 等本地编码 Agent 整合到统一的多项目工作区界面中，去除了云端账号登录、远程中继、遥测埋点与用量配额追踪等依赖，专注本地研发效率。

---

## 核心特性

- **本地优先与完全离线**
  - 移除云端认证（Clerk）、中继转发、遥测统计（PostHog）、远端模型清单拉取与自动更新联网检查，内网及离线环境开箱即用。
- **聚焦主流本地 Agent**
  - 原生支持 **Claude Code**、**Codex** 与 **Pi**，支持多线程并行对话、流式输出、工具调用可视化、代码审阅与命令执行。
- **三层本地工作区树（Project → Worktree → Session）**
  - 自动发现本地 CLI 会话并按「项目 → Git Worktree → 会话」三层结构组织。
  - 支持点击时按需懒加载导入原生 CLI 会话，并与内置已归档/活跃会话自动去重。
  - 支持侧边栏项目快速移除、会话软隐藏（`dismissed_native_sessions`）以及项目/Worktree 级别的批量会话与原生文件清理。
- **多级会话脉络（Session Lineage）**
  - 右侧面板内置「脉络 / Lineage」视图，自动解析跨级 Fork 的祖先与子分支关系，支持一键在侧边栏定位、打开或恢复历史分叉会话。
- **完整研发辅助能力**
  - 内置 Git Worktree 切换与管理、文件 Diff 审阅、`@file` 快速引用、内嵌终端（`node-pty` / `libghostty`）、命令面板、SSH 远程工作区连接及多语言界面（i18n）。
- **自定义应用品牌**
  - 支持在「设置 → 通用 → 品牌」中自定义应用名称等展示信息。

---

## 下载安装

前往 [GitHub Releases](https://github.com/KevinLvLight/t4code/releases) 下载对应平台的安装包（当前最新版本 `v0.1.15`）：

| 平台    | 架构                    | 安装包                                                  |
| ------- | ----------------------- | ------------------------------------------------------- |
| macOS   | Apple Silicon (`arm64`) | `T4-Code-0.1.15-arm64.dmg` / `T4-Code-0.1.15-arm64.zip` |
| Windows | `x64`                   | `T4-Code-0.1.15-x64.exe`                                |

---

## 仓库结构

```text
.
├── apps/
│   ├── desktop/     # Electron 桌面端主进程、窗口与系统集成
│   ├── web/         # React + TanStack Router 前端界面
│   └── server/      # 本地服务端、Agent 调度、SQLite 持久化与会话扫描
├── packages/        # 共享契约、客户端运行时、Provider 驱动、Git/SSH 适配等
├── native/          # 原生组件（资源监控、终端/桌面能力支持）
├── scripts/         # 开发启动、代码检查、测试与桌面端打包脚本
└── assets/          # 应用图标与 DMG 安装包视觉资源
```

---

## 本地开发

### 环境要求

- **Node.js**: `26.14.0`
- **pnpm**: `12.26.0`

### 常用命令

```bash
# 安装依赖
pnpm install

# 同时启动服务端与 Web 前端（开发模式）
pnpm dev

# 启动 Electron 桌面端（开发模式）
pnpm dev:desktop

# 单独启动服务端或前端
pnpm dev:server
pnpm dev:web

# 构建全部应用
pnpm build
```

### 检查与测试

```bash
# 类型检查
pnpm typecheck

# 代码规范检查
pnpm lint

# 代码格式检查
pnpm fmt:check

# 运行测试
pnpm test
```

---

## 桌面端打包

```bash
# 打包 macOS ARM64 DMG
pnpm dist:desktop:dmg:arm64

# 打包 Windows x64 NSIS 安装包
pnpm dist:desktop:win:x64

# 打包 Linux x64 AppImage
pnpm dist:desktop:linux
```

打包产物默认输出到 `release/` 目录。

---

## 开源协议

基于 [MIT License](LICENSE) 开源。
