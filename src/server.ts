import express from 'express';
import { spawn } from 'node:child_process';
import { accessSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// RFC-0001: Personal TODO Web Agent backend.
// This module delegates natural-language TODO updates to the local ncoder CLI Agent Runtime.

interface TodoItem {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TodoStoreShape {
  todos: TodoItem[];
}

interface AgentRequest {
  prompt: string;
}

interface AgentResponse {
  reply: string;
  todos: TodoItem[];
}

interface NcoderRunResult {
  status?: string;
  conversation_id?: string;
  invocation_id?: string;
}

interface NcoderConversationItem {
  role?: string;
  content?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = resolveProjectRoot(__dirname);
const todoStoreSchemaVersion = 1;
const emptyStore: TodoStoreShape = { todos: [] };
const ncoderRuntimeLabel = 'ncoder-cli';

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(projectRoot, 'public'), {
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store');
  }
}));

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (error) {
    if ('code' in (error as NodeJS.ErrnoException) && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      return fallback;
    }
    throw error;
  }
}

async function ensureDataFile(): Promise<void> {
  const dataFile = getDataFile();
  await fs.mkdir(path.dirname(dataFile), { recursive: true });
  try {
    await fs.access(dataFile);
  } catch {
    await saveStore(emptyStore);
  }
}

async function loadStore(): Promise<TodoStoreShape> {
  const dataFile = getDataFile();
  const store = await readJsonFile<TodoStoreShape>(dataFile, emptyStore);
  if (!store || !Array.isArray(store.todos)) {
    return emptyStore;
  }
  return {
    todos: store.todos.map((todo) => ({
      id: String(todo.id),
      title: String(todo.title),
      done: Boolean(todo.done),
      createdAt: String(todo.createdAt),
      updatedAt: String(todo.updatedAt)
    }))
  };
}

async function saveStore(store: TodoStoreShape): Promise<void> {
  const dataFile = getDataFile();
  await fs.mkdir(path.dirname(dataFile), { recursive: true });
  await fs.writeFile(dataFile, JSON.stringify({ schemaVersion: todoStoreSchemaVersion, todos: store.todos }, null, 2), 'utf8');
}

function getDataFile(): string {
  return process.env.TODO_STORE_PATH ?? path.join(projectRoot, 'data', 'todos.json');
}

function resolveProjectRoot(startDir: string): string {
  let current = startDir;
  while (true) {
    try {
      const candidate = path.join(current, 'package.json');
      if (fileExists(candidate)) {
        return current;
      }
    } catch {
      // continue searching upward
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir, '..');
    }
    current = parent;
  }
}

function fileExists(filePath: string): boolean {
  try {
    accessSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function findTodo(store: TodoStoreShape, id: string): TodoItem | undefined {
  return store.todos.find((todo) => todo.id === id);
}

async function runNcoderAgent(prompt: string, store: TodoStoreShape): Promise<string> {
  // RFC-0001: Keep ncoder CLI as the Agent Runtime; do not replace it with local keyword rules.
  const command = process.env.NCODER_BIN ?? 'ncoder';
  const profile = process.env.NCODER_PROFILE;
  const workdir = process.env.NCODER_WORKDIR ?? projectRoot;
  const timeout = process.env.NCODER_TIMEOUT ?? '240';
  const permissionMode = process.env.NCODER_PERMISSION_MODE ?? 'bypassPermissions';
  const systemPrompt = `你是一个个人 TODO Web Agent 的执行器。你的唯一职责是根据用户自然语言指令，维护一个 JSON TODO 列表。

当前待办列表 JSON：
${JSON.stringify(store, null, 2)}

可用操作：
1. 新增待办：返回 JSON，格式为 {"todos":[...]}，给新待办生成唯一 id、title、done=false、createdAt、updatedAt。
2. 查询待办：不要改变列表，只返回当前 JSON。
3. 完成待办：把指定 id 的 done 改为 true，并更新 updatedAt，返回 JSON。

约束：
- 只输出一个合法 JSON 对象，不要输出 Markdown、解释或额外文本。
- 不要删除任何待办。
- 如果用户指令不明确，保持列表不变并在 reply 字段中说明需要澄清。`;

  const agentPrompt = `${systemPrompt}\n\n用户指令：${prompt}\n\n请只返回 JSON。`;
  const args = [
    'run',
    '--json',
    '--wait',
    '--workdir',
    workdir,
    '--permission-mode',
    permissionMode,
    '--timeout',
    timeout
  ];

  if (profile) {
    args.push('--profile', profile);
  }
  args.push(agentPrompt);

  try {
    const output = await runCommand(command, args);
    const runResult = parseNcoderJson<NcoderRunResult>(output);
    if (runResult.status !== 'completed' || !runResult.conversation_id) {
      throw new Error(`ncoder run 未成功完成：${JSON.stringify(runResult)}`);
    }

    const answer = await readLatestAssistantAnswer(command, runResult.conversation_id);
    const parsed = parseAgentJson(answer);
    if (!parsed || !Array.isArray(parsed.todos)) {
      throw new Error('ncoder Agent 未返回包含 todos 数组的 JSON');
    }
    return JSON.stringify({ todos: parsed.todos }, null, 2);
  } catch (error) {
    throw new Error(`ncoder CLI 执行失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function readLatestAssistantAnswer(command: string, conversationId: string): Promise<string> {
  const output = await runCommand(command, ['conversation', 'tail', '--json', conversationId]);
  const messages = parseNcoderJson<NcoderConversationItem[]>(output);
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error(`ncoder conversation tail 未返回消息：${output.slice(0, 200)}`);
  }

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === 'assistant' && typeof message.content === 'string' && message.content.trim()) {
      return message.content;
    }
  }

  throw new Error(`ncoder conversation tail 未找到 assistant 回答：${output.slice(0, 200)}`);
}

function parseNcoderJson<T>(output: string): T {
  const trimmed = output.trim();
  if (!trimmed) {
    throw new Error('ncoder 输出为空');
  }
  return JSON.parse(trimmed) as T;
}

function parseAgentJson(output: string): TodoStoreShape {
  const trimmed = output.trim();
  if (!trimmed) {
    throw new Error('ncoder Agent 输出为空');
  }

  const jsonStart = trimmed.indexOf('{');
  const jsonEnd = trimmed.lastIndexOf('}');
  if (jsonStart === -1 || jsonEnd === -1 || jsonEnd < jsonStart) {
    throw new Error(`输出不是 JSON：${trimmed.slice(0, 200)}`);
  }

  return JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as TodoStoreShape;
}

function runCommand(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
        reject(new Error(detail));
      }
    });
  });
}

function summarizeReply(before: TodoStoreShape, after: TodoStoreShape): string {
  const beforeCount = before.todos.length;
  const afterCount = after.todos.length;
  if (afterCount > beforeCount) {
    const added = after.todos.filter((todo) => !findTodo(before, todo.id));
    return `已新增 ${added.length} 条待办。`;
  }

  const completed = after.todos.filter((todo) => todo.done && !findTodo(before, todo.id)?.done);
  if (completed.length) {
    return `已完成 ${completed.length} 条待办。`;
  }

  return '已查询当前待办列表。';
}

app.get('/api/health', (_request, response) => {
  response.json({
    ok: true,
    runtime: ncoderRuntimeLabel,
    ncoderBin: process.env.NCODER_BIN ?? 'ncoder',
    workdir: process.env.NCODER_WORKDIR ?? projectRoot,
    permissionMode: process.env.NCODER_PERMISSION_MODE ?? 'bypassPermissions'
  });
});

app.get('/api/todos', async (_request, response, next) => {
  try {
    const store = await loadStore();
    response.json({ todos: store.todos });
  } catch (error) {
    next(error);
  }
});

app.post('/api/agent', async (request, response, next) => {
  try {
    const { prompt } = request.body as AgentRequest;
    if (typeof prompt !== 'string' || !prompt.trim()) {
      response.status(400).json({ error: 'prompt 必须是非空字符串' });
      return;
    }

    const before = await loadStore();
    const agentOutput = await runNcoderAgent(prompt.trim(), before);
    const agentStore = parseAgentJson(agentOutput);
    if (!agentStore || !Array.isArray(agentStore.todos)) {
      response.status(502).json({ error: 'ncoder Agent 返回格式无效' });
      return;
    }

    const normalizedTodos = agentStore.todos.map((todo) => ({
      id: String(todo.id),
      title: String(todo.title),
      done: Boolean(todo.done),
      createdAt: String(todo.createdAt),
      updatedAt: String(todo.updatedAt)
    }));
    const after: TodoStoreShape = { todos: normalizedTodos };
    await saveStore(after);

    const result: AgentResponse = {
      reply: summarizeReply(before, after),
      todos: after.todos
    };
    response.json(result);
  } catch (error) {
    next(error);
  }
});

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  const message = error instanceof Error ? error.message : String(error);
  response.status(500).json({ error: message });
});

app.use((_request, response) => {
  response.sendFile(path.join(projectRoot, 'public', 'index.html'));
});

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT ?? 3000);
  await ensureDataFile();
  app.listen(port, '127.0.0.1', () => {
    console.log(`Personal TODO Web Agent listening on http://127.0.0.1:${port}`);
  });
}

export { app, loadStore, runNcoderAgent, summarizeReply };
