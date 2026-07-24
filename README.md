# Personal TODO Web Agent

一个使用本地 `ncoder` CLI 作为 Agent Runtime 的中文个人 TODO Web Agent。

## 功能

- 中文对话输入：用户可以直接说“新增待办：明天提交 RFC”。
- 待办列表：页面展示当前 TODO，并支持点击“完成”把待办标记为完成。
- Agent Runtime：后端 `/api/agent` 调用本地 `ncoder run --wait --workdir ...`，再读取 ncoder conversation 的 assistant 回答；由 Agent 理解自然语言并返回新的 TODO JSON，没有使用 mock 或关键词规则替代 Agent。
- 本地持久化：待办保存到 `data/todos.json`，可通过 `TODO_STORE_PATH` 覆盖路径。

## 运行

```bash
npm install
npm run dev
```

默认访问地址：<http://localhost:3000>。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | Web 服务端口。 |
| `TODO_STORE_PATH` | `data/todos.json` | TODO 数据文件路径。 |
| `NCODER_BIN` | `ncoder` | ncoder CLI 可执行文件路径。 |
| `NCODER_PROFILE` | 默认跟随 ncoder 配置 | 用于执行 TODO 指令的 ncoder profile。 |
| `NCODER_WORKDIR` | 项目根目录 | ncoder run 的工作目录，必须位于已发现的 ncoder workspace 内。 |
| `NCODER_TIMEOUT` | `240` | 单次 Agent 指令最长等待时间（秒）。 |
| `NCODER_PERMISSION_MODE` | `bypassPermissions` | ncoder run 权限模式。 |

## 测试

```bash
npm test
```

## 提交与发布

```bash
npm run build
npm test
git add .
git commit -m "feat: add personal TODO Web Agent with ncoder runtime"
git tag submission/todo-web-agent
git push origin main
git push origin submission/todo-web-agent
```
