<p align="center">
  <img src="docs/assets/social-preview.png" alt="AutoForge — Human-gated autonomous software factory" width="100%" />
</p>

<h1 align="center">AutoForge</h1>

<p align="center">
  <strong>一条你敢签字放行的自主软件产线。</strong><br />
  让一个人管理一支 AI 工厂，把人的判断力留给真正重要的决策。
</p>

<p align="center">
  <a href="https://github.com/vima-tech/AutoForge/actions/workflows/ci.yml"><img src="https://github.com/vima-tech/AutoForge/actions/workflows/ci.yml/badge.svg?branch=dev" alt="CI" /></a>
  <a href="https://github.com/vima-tech/AutoForge/releases/latest"><img src="https://img.shields.io/github/v/release/vima-tech/AutoForge" alt="GitHub Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/vima-tech/AutoForge" alt="Apache-2.0 License" /></a>
</p>

<p align="center">
  <a href="#产品理念">产品理念</a> ·
  <a href="#工作方式">工作方式</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#下载">下载</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#技术架构">技术架构</a> ·
  <a href="#参与贡献">参与贡献</a>
</p>

> [!NOTE]
> AutoForge 目前处于 **Alpha** 阶段，适合本地试用、产品验证与内部工作流探索，尚不建议未经评估直接接入关键生产仓库。

## 产品理念

### 软件交付，应该按需求计产，而不是按工时计价

从想法到上线，不该永远被「工程师工时 × 单价」所约束。AI 已经可以承担分析、实现、测试与交付中的大量机械工作；人类稀缺的判断力，应集中在两个问题上：

1. **要不要做？**——需求是否真实、可行、值得投入。
2. **做得对不对？**——代码、测试与风险是否达到合并标准。

AutoForge 不试图再做一个更聪明的聊天助手，而是把 Agent、工具、规则与审计串成一条可运行的软件产线。

| 自主运行 | 人类把关 | 本地优先 |
|:---|:---|:---|
| Agent 承担分析、编码、测试与交付编排 | 需求审核与代码审核是两道明确闸口 | 桌面端、SQLite、进程内调度，无需部署业务服务端 |
| 用流水线消化长尾 backlog | 最终合并权始终留在人手中 | 业务状态保存在本机，模型数据边界由所选 CLI/API 决定 |

## 工作方式

```mermaid
flowchart LR
    A[需求进入] --> B[分析与分流]
    B --> G1{{闸口 1<br/>需求审核}}
    G1 --> C[隔离实现]
    C --> D[测试与安全审计]
    D --> G2{{闸口 2<br/>代码审核}}
    G2 --> E[合并与交付]

    classDef gate fill:#e8772e,color:#16110d,stroke:#f4a93c,stroke-width:2px;
    class G1,G2 gate;
```

- **闸口 1 · 需求审核**：确认问题真实、范围清楚、方案值得执行。
- **闸口 2 · 代码审核**：对照变更摘要、Diff、测试与安全结果决定是否合并。
- **闸口之间 · 自主产线**：Agent 在隔离 worktree 中实现、验证、记录产物，并将结果送回审核队列。

## 核心能力

| 能力域 | AutoForge 提供什么 |
|:---|:---|
| 需求入口 | 快速录入、会议材料、GitHub / Webhook 接入、重复与优先级分析、AI 自动供料（系统自扫代码提需求） |
| 孵化台 | 将大型想法迭代为 PRD、规格与可执行任务，再统一送入需求池 |
| 多 Agent 协作 | IM 风格会议室、角色化 Agent、`@mention`、附件与项目上下文 |
| 自主实现 | 可插拔编码 Agent（claude / codex / opencode）在隔离 Git worktree 中执行，按风险分级选快/强模型 |
| 并发治理 | 会话槽位 + 按核 CPU 预算 + 依赖共享缓存，批量执行不拖垮本机 |
| 质量闸口 | 测试、代码 Diff、功能审计、安全审计与人工批准 |
| 可观测性 | 任务状态、Agent 输出、模型与工具调用链路、失败原因下钻 |
| 知识与扩展 | 项目规格、经验记忆、Skills 与 MCP Server 接入（会议归档自动蒸馏为长期知识） |

### 它和其他 AI 编码工具的差别

| 维度 | IDE Copilot | 云端自主 Agent | **AutoForge** |
|:---|:---|:---|:---|
| 人的角色 | 逐次驾驶 | 几乎不管 | 只守两个审核闸口 |
| 处理单位 | 一次编辑会话 | 一个任务 | 一条持续流水线（队列化、并发、自供料） |
| 运行位置 | 编辑器内 | 厂商云端 | 本地桌面应用，代码不出本机 |

AutoForge 不做"更聪明的单次执行"，而是做执行之上的**编排、治理与闭环**——
把你已有的编码 CLI 组织成有审批流、有安全边界、有记忆的生产系统。底层模型越强，
瓶颈越在治理与吞吐，这一层的价值随之增值。

## 为什么可以放手

安全不是产线末端的一项检查，而是整条产线的约束条件。

- **隔离执行**：每个变更在独立 worktree 中完成，避免直接污染主工作区。
- **Git 护栏**：代理层拦截危险操作，合并通过单一受控入口完成。
- **强制验证**：测试与安全审计作为流水线阶段留痕，而不是口头承诺。
- **输入防护**：外部需求、网页与工具返回值按不可信数据处理，检测明显 Prompt Injection。
- **完整追踪**：Agent、模型与工具调用关联到同一条 trace，便于定位结果从何而来。

## 下载

前往 [GitHub Releases](https://github.com/vima-tech/AutoForge/releases/latest)
下载 Windows、macOS 或 Linux 安装包。每个版本都附带 `SHA256SUMS.txt`，可用于校验下载文件完整性。

> [!IMPORTANT]
> AutoForge 目前是 Alpha 软件，能够调用本地编码 Agent、访问已配置仓库并连接外部模型或 MCP 服务。首次试用请使用可丢弃或已备份的仓库，并只授予必要凭据。

## 快速开始

### 前提条件

- [Rust](https://rustup.rs/) 1.88+
- Node.js 18+
- 已登录的本地 `claude` CLI，或在应用中配置可用的模型服务
- [Tauri 2 系统依赖](https://v2.tauri.app/start/prerequisites/)

### 安装系统依赖

<details>
<summary><strong>Fedora / RHEL</strong></summary>

```bash
sudo dnf install -y dbus-devel gtk3-devel webkit2gtk4.1-devel \
  openssl-devel libappindicator-gtk3-devel librsvg2-devel patchelf
```

</details>

<details>
<summary><strong>Ubuntu / Debian</strong></summary>

```bash
sudo apt install -y libdbus-1-dev libgtk-3-dev libwebkit2gtk-4.1-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

</details>

<details>
<summary><strong>macOS</strong></summary>

```bash
xcode-select --install
```

</details>

### 本地运行

```bash
git clone https://github.com/vima-tech/AutoForge.git
cd AutoForge
npm ci
npm run tauri:dev
```

仅调试前端界面时，可以运行：

```bash
npm run dev
```

### 后台服务和桌面双模式

默认 `npm run tauri:dev` 只启动桌面端，不监听 Core HTTP 端口。需要本机 API 时，先在仓库根目录准备一个私有令牌文件。下面的命令适用于 Linux/macOS，已有令牌会保留。

```bash
export AUTOFORGE_TOKEN_FILE="$HOME/.config/autoforge/owner.token"
(umask 077 && mkdir -p "$(dirname "$AUTOFORGE_TOKEN_FILE")" &&
  { test -e "$AUTOFORGE_TOKEN_FILE" || openssl rand -hex 32 > "$AUTOFORGE_TOKEN_FILE"; })
```

| 模式 | 启动命令 | 数据与生命周期 |
|---|---|---|
| 独立后台服务 | `AUTOFORGE_DATA_DIR="$HOME/.local/share/autoforge-service" cargo run --locked --manifest-path "$PWD/src-tauri/Cargo.toml" -p autoforge-service` | 无窗口，独立进程，默认监听 `127.0.0.1:8787` |
| 桌面 + 本机 API | `AUTOFORGE_LISTEN=127.0.0.1:8787 npm run tauri:dev` | 共用桌面数据、队列和事件。退出桌面时服务停止 |

独立服务无需 Node、GTK 或 WebKit。Linux 构建仍需 Rust、C/C++ 构建工具、pkg-config、OpenSSL 和 D-Bus 开发库。可用 `cargo build --release --locked --manifest-path "$PWD/src-tauri/Cargo.toml" -p autoforge-service` 单独构建，交给进程管理器运行。用 Ctrl+C 或 Unix SIGTERM 停止。

- `AUTOFORGE_LISTEN` 仅接受回环 IP 和端口。令牌至少 32 个可见非空格 ASCII 字符，持有者拥有本机 owner 权限，包括审批和执行。请勿公开端口或共享令牌。此接口不提供 Web 页面或团队账号。
- `AUTOFORGE_DATA_DIR` 是独立服务必填的绝对目录。首次运行会初始化 SQLite。每个目录同时只允许一个 Core 进程。需要与桌面共享状态时用双模式。切换已有数据时先关闭旧进程，保持同一系统账号和密钥环环境，保留原有密钥文件。
- 两种服务模式都接受 `POST /rpc/{命令名}`。参数与原桌面 IPC 一致，顶层用 camelCase，内层保持各自的序列化格式。无参数时传 `{}`。原有 `ctx.*` 别名仍使用 snake_case。打开网址、在文件管理器中定位和保存到下载目录等操作仅在桌面端可用。
- `GET /events` 通过 SSE 推送相同的应用事件。收到 `lagged` 事件或连接中断后，客户端应重新查询当前状态。

在另一个终端中使用同一个令牌文件验证服务。以下示例从标准输入传递请求头，避免在命令行中展开令牌。

```bash
export AUTOFORGE_TOKEN_FILE="$HOME/.config/autoforge/owner.token"
printf 'Authorization: Bearer %s\n' "$(cat "$AUTOFORGE_TOKEN_FILE")" |
  curl -fsS -H @- -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8787/rpc/system_health
printf 'Authorization: Bearer %s\n' "$(cat "$AUTOFORGE_TOKEN_FILE")" |
  curl -NfsS -H @- http://127.0.0.1:8787/events
```

### 常用命令

| 命令 | 用途 |
|:---|:---|
| `npm run dev` | 启动 Vite 前端开发服务器 |
| `npm run build` | 执行 TypeScript 检查并构建前端 |
| `npm run tauri:dev` | 启动完整桌面应用开发环境 |
| `npm run tauri:build` | 构建桌面安装包 |

## 技术架构

| 层次 | 技术 |
|:---|:---|
| 桌面壳 | Tauri 2 |
| 前端 | React 18 · TypeScript · Vite 6 |
| 后端 | Rust · Tokio |
| 数据 | SQLite · 本地文件系统 |
| Agent | 本地 Claude CLI · 可配置 LLM · MCP · Skills |
| 工程隔离 | Git worktree · 受控合并入口 |

```text
src/                 React 页面、组件与设计系统（8 个页面，IPC 收口于 services/index.ts）
src-tauri/src/       Rust 运行时：agents/（AI 调用）· core/（基础设施）· tasks/（后台流水线）· commands/（共享业务命令）
src-tauri/service/   本机 HTTP RPC 与 SSE 服务、独立后台进程入口
src-tauri/migrations SQLite 数据模型演进（只增不改）
.autoforge/          项目工作区：docs / specs / deliverables 与 AI 指引
docs/                文档与品牌资产
```

后端业务核心（`agents/`、`core/`、`tasks/`、`models/`）是**纯 Rust、零 Tauri 类型依赖**——
Tauri 只是可替换的传输与壳层，为未来后端独立化（headless / 服务化）保留缝隙。

## 参与贡献

欢迎提交 Bug、文档改进和聚焦的功能变更。请先阅读
[贡献指南](CONTRIBUTING.md)；安全问题请按 [安全策略](SECURITY.md)
私下报告，不要创建公开 Issue。项目的集成分支是 `dev`，外部 Pull Request
也应以 `dev` 为目标分支。

## 开源协议

AutoForge 基于 [Apache License 2.0](LICENSE) 开源。该协议允许使用、修改与分发，
并包含明确的专利授权；项目名称和视觉标识不因代码许可而获得商标授权，详见 [NOTICE](NOTICE)。

---

<p align="center">
  <strong>AutoForge</strong> · Autonomous where it should be. Human-gated where it matters.
</p>

<p align="center"><sub>文档更新日期: 2026-08-12</sub></p>
