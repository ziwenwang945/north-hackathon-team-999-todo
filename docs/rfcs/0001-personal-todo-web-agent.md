# RFC-0001: 个人 TODO Web Agent

## 摘要

个人 TODO Web Agent 面向需要快速管理待办的个人用户，提供一个中文对话输入和待办列表页面。用户可以用自然语言说出“新增待办”“查询待办”“完成待办”，页面展示 Agent 执行后的结果。当前方案使用本地 `ncoder` CLI 作为 Agent Runtime 来理解并执行用户指令，后端只负责调用 Agent、校验 JSON 契约和持久化 TODO 数据。最重要的限制是：应用默认在本地运行，生产级权限、多用户隔离和托管部署不在本 RFC 范围内。

## 动机

Hackathon 需要快速交付一个可运行的个人 TODO Web Agent，同时验证本地 Agent Runtime 与 Web UI 的结合方式。若使用 mock 或关键词规则，页面虽然可以展示 TODO 操作，但无法证明真实 Agent 能理解中文自然语言并维护待办状态。因此本 RFC 要求后端必须通过本地 `ncoder` CLI 执行用户指令，并把 Agent 返回的 TODO JSON 作为唯一状态来源。

## 设计

### 用户看到的完整流程

1. 用户打开 Web 页面，页面加载当前 TODO 列表。
2. 用户在中文对话输入框中输入自然语言指令，例如“新增待办：晚上 8 点复盘本周目标”。
3. 前端把指令发送到 `/api/agent`，后端读取当前 TODO 列表并把它作为上下文交给本地 `ncoder` CLI。
4. 本地 `ncoder` Agent Runtime 理解用户意图，返回新的 TODO JSON；如果指令不明确，Agent 应保持列表不变并说明需要澄清。
5. 后端校验 Agent 返回的 JSON 结构，保存新的 TODO 状态，并把更新后的列表返回给页面。
6. 页面展示 Agent 的中文回复和最新 TODO 列表；如果用户点击“完成”，前端会发送一个完成指定待办的自然语言指令给 Agent。

### 概述

系统由三个部分组成：

- 中文 Web UI：负责展示对话历史、TODO 列表和完成按钮。
- Express 后端：提供健康检查、TODO 读取、Agent 指令处理和错误响应。
- 本地 `ncoder` CLI Agent Runtime：负责理解中文自然语言并决定 TODO 状态变化。

后端不能把“新增/查询/完成”写成关键词规则来替代 Agent。后端可以做的是接口校验、JSON schema 校验、状态持久化和错误处理。

### 关键设计决策

1. **使用本地 `ncoder` CLI 作为唯一 Agent Runtime**: 用户明确要求运行时使用本地 `ncoder` CLI，且不得使用 mock 或关键词规则替代 Agent。因此 `/api/agent` 必须调用 `ncoder run --wait`，再读取 conversation 中的 assistant 回答。
2. **Agent 返回 TODO JSON 作为状态来源**: Agent 根据当前 TODO 列表和用户指令返回完整 TODO JSON。后端只规范化字段并保存，避免本地规则误判用户意图。
3. **本地 JSON 文件持久化**: 简单个人 TODO 应用不需要引入数据库。TODO 状态保存到 JSON 文件，默认路径为 `data/todos.json`，可通过 `TODO_STORE_PATH` 覆盖。
4. **页面支持完成按钮，但仍通过 Agent 执行**: 用户点击完成按钮时，前端仍发送自然语言指令给 `/api/agent`，而不是直接修改本地状态。
5. **健康检查暴露 Runtime 信息**: `/api/health` 返回 `ncoder-cli` runtime、CLI 路径、工作目录和权限模式，便于验证是否真实接入本地 Agent Runtime。

### 接口契约

#### Web 页面

- 页面提供中文标题、中文对话输入框、发送按钮、Agent 回复区域和待办列表。
- 待办列表展示 `title`、`done`、`createdAt`、`updatedAt`。
- 每个未完成待办提供“完成”按钮；完成后按钮不再触发重复完成操作。

#### 后端 API

| 方法 | 路径 | 说明 | 成功响应 |
|------|------|------|----------|
| `GET` | `/api/health` | 检查 Web 服务和本地 Agent Runtime 配置 | `{ ok: true, runtime: "ncoder-cli", ncoderBin, workdir, permissionMode }` |
| `GET` | `/api/todos` | 读取当前 TODO 列表 | `{ todos: TodoItem[] }` |
| `POST` | `/api/agent` | 将中文自然语言指令交给本地 `ncoder` Agent Runtime 执行 | `{ reply: string, todos: TodoItem[] }` |

`TodoItem` 字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | TODO 唯一标识 |
| `title` | string | 待办标题或内容 |
| `done` | boolean | 是否已完成 |
| `createdAt` | string | 创建时间 |
| `updatedAt` | string | 最近更新时间 |

`POST /api/agent` 请求体：

```json
{
  "prompt": "新增待办：明天提交 RFC"
}
```

`POST /api/agent` 错误响应：

- `400`：`prompt` 不是非空字符串。
- `500`：本地 `ncoder` CLI 执行失败或 Agent 返回格式无法解析。

### 架构图

```mermaid
sequenceDiagram
    participant U as 用户
    participant UI as Web 页面
    participant API as Express 后端
    participant FS as 本地 JSON 存储
    participant NC as 本地 ncoder CLI Agent Runtime

    U->>UI: 输入中文 TODO 指令
    UI->>API: POST /api/agent { prompt }
    API->>FS: 读取当前 TODO 列表
    API->>NC: ncoder run --wait --workdir ...
    NC-->>API: conversation assistant JSON
    API->>API: 校验并规范化 TODO JSON
    API->>FS: 保存 TODO 状态
    API-->>UI: reply + todos
    UI->>U: 展示 Agent 回复和待办列表
```

## 权衡取舍

### 考虑过的替代方案

1. **mock Agent 或关键词规则**: 实现简单、速度快，但不满足“使用本地 ncoder CLI 作为 Agent Runtime”的要求，也不能证明自然语言指令由 Agent 理解。
2. **直接调用远程 LLM API**: 可以绕过本地 CLI，但会引入密钥、网络和部署问题，也不符合用户指定的本地 `ncoder` CLI 路径。
3. **前端直接修改 TODO 状态**: 页面交互更直接，但会把“完成待办”等动作从 Agent Runtime 中移出，削弱 Web Agent 的语义。

### 缺点

- 依赖本地 `ncoder` CLI 和当前 ncoder workspace 配置。
- 每次用户指令都需要等待 Agent 执行，响应延迟高于本地规则。
- 当前持久化是单用户本地 JSON 文件，不具备多用户隔离、权限控制和托管部署能力。
- 后端对 Agent 返回的 TODO JSON 只做结构校验，无法保证所有业务语义都完全正确。

## 实现计划

### 阶段划分

- [x] Phase 1: 创建项目结构和中文 Web 页面。
- [x] Phase 2: 接入本地 `ncoder` CLI Agent Runtime。
- [x] Phase 3: 实现 TODO 持久化与后端 API 契约。
- [x] Phase 4: 补充测试、启动验证与提交发布流程。

### 子任务分解

#### 依赖关系图

```mermaid
graph LR
    T1[T1: 创建中文 TODO Web 页面与基础项目结构] --> T3[T3: 实现 TODO 持久化与后端 API 契约]
    T2[T2: 接入本地 ncoder CLI Agent Runtime] --> T3
    T3 --> T4[T4: 补充测试、启动验证与提交发布流程]
```

#### 子任务列表

| ID | 标题 | 依赖 | Ref |
|----|------|------|-----|
| T1 | 创建中文 TODO Web 页面与基础项目结构 | - | `e45db37b5ba77c3a36070dc969cf04c59288e2aa` |
| T2 | 接入本地 ncoder CLI Agent Runtime | - | `e45db37b5ba77c3a36070dc969cf04c59288e2aa` |
| T3 | 实现 TODO 持久化与后端 API 契约 | T1, T2 | `e45db37b5ba77c3a36070dc969cf04c59288e2aa` |
| T4 | 补充测试、启动验证与提交发布流程 | T1, T2, T3 | `e45db37b5ba77c3a36070dc969cf04c59288e2aa` |

> **并行提示**: T1 和 T2 无依赖关系，理论上可并行实现；T3 依赖 T1、T2；T4 依赖 T3。

#### 子任务定义

**T1: 创建中文 TODO Web 页面与基础项目结构**
- **范围**: 新增 Node/TypeScript 项目、Express 服务、中文 HTML 页面和基础脚本。
- **验收标准**: 页面可访问，包含中文对话输入和待办列表区域；项目可 build/test。

**T2: 接入本地 ncoder CLI Agent Runtime**
- **范围**: 后端通过本地 `ncoder` CLI 执行用户自然语言指令，并读取 Agent 返回内容。
- **验收标准**: `/api/health` 显示 `ncoder-cli` runtime；测试能证明调用真实 `ncoder` CLI。

**T3: 实现 TODO 持久化与后端 API 契约**
- **范围**: 提供 `/api/todos`、`/api/agent`，持久化 TODO JSON，并校验 Agent 返回结构。
- **验收标准**: 新增、查询、完成待办后列表状态正确；非空 prompt 校验和错误响应正常。

**T4: 补充测试、启动验证与提交发布流程**
- **范围**: 添加单元/集成测试，执行必要 smoke test，提交到 GitHub 并创建 `submission` tag。
- **验收标准**: `npm test` 通过；真实 HTTP smoke test 通过；commit 和 tag 已推送。

### 影响范围

- `public/index.html` - 中文 Web UI、对话输入、TODO 列表和完成按钮。
- `src/server.ts` - Express API、本地 `ncoder` CLI 调用、TODO 持久化和错误处理。
- `test/` - ncoder CLI 可用性、服务启动、TODO 加载、Agent 委托和回复摘要测试。
- `README.md` - 运行、环境变量、测试、提交与发布说明。
- `docs/rfcs/` - 设计决策、子任务 DAG 和 RFC 状态。

## 测试方案

### 单元测试

- 验证 `ncoder --version` 可用，确保本地 Agent Runtime 存在。
- 验证 TODO 存储不存在时返回空列表。
- 验证新增 TODO 后的中文回复摘要。
- 验证 `runNcoderAgent` 通过真实 `ncoder` CLI 返回 TODO JSON。

### 集成测试

- 启动 Express 服务并请求 `/api/health`，确认返回 `ncoder-cli` runtime。
- 通过真实 HTTP 请求调用 `/api/agent` 新增待办，再通过 `/api/todos` 查询列表。

### 手动验证

1. 运行 `npm install`。
2. 运行 `npm run dev`。
3. 打开 `http://localhost:3000`。
4. 输入“新增待办：晚上 8 点复盘本周目标”，确认页面出现 Agent 回复和 TODO。
5. 输入“查询待办”，确认列表不变且页面刷新。
6. 点击“完成”，确认对应待办标记为完成。

## 未解决的问题

无。本 RFC 的 hackathon 范围已明确：本地运行、个人 TODO、本地 `ncoder` CLI Agent Runtime、提交到 GitHub 并创建 `submission` tag。

## 参考资料

- `ncoder rfc` CLI 元数据管理流程。
- `ncoder run --wait --workdir ...` 本地 Agent Runtime 调用方式。
