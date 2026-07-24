import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.NODE_ENV = 'test';
const { loadStore, runNcoderAgent, summarizeReply } = await import('../dist/src/server.js');

test('loadStore returns an empty store before data exists', async () => {
  const original = process.env.TODO_STORE_PATH;
  const tempPath = await mkdtempFile();
  process.env.TODO_STORE_PATH = tempPath;
  try {
    assert.deepEqual(await loadStore(), { todos: [] });
  } finally {
    if (original) process.env.TODO_STORE_PATH = original;
  }
});

test('summarizeReply describes added todos', () => {
  const before = { todos: [{ id: '1', title: '旧待办', done: false, createdAt: 't0', updatedAt: 't0' }] };
  const after = {
    todos: [
      before.todos[0],
      { id: '2', title: '新待办', done: false, createdAt: 't1', updatedAt: 't1' }
    ]
  };

  assert.equal(summarizeReply(before, after), '已新增 1 条待办。');
});

test('summarizeReply describes completed todos', () => {
  const before = {
    todos: [{ id: '1', title: '提交 RFC', done: false, createdAt: 't0', updatedAt: 't0' }]
  };
  const after = {
    todos: [{ ...before.todos[0], done: true, updatedAt: 't1' }]
  };

  assert.equal(summarizeReply(before, after), '已完成 1 条待办。');
});

test('summarizeReply describes an unchanged list as a query', () => {
  const store = {
    todos: [{ id: '1', title: '提交 RFC', done: false, createdAt: 't0', updatedAt: 't0' }]
  };

  assert.equal(summarizeReply(store, structuredClone(store)), '已查询当前待办列表。');
});

test('runNcoderAgent delegates to ncoder and parses its JSON output', async () => {
  const originalBin = process.env.NCODER_BIN;
  const originalProfile = process.env.NCODER_PROFILE;
  process.env.NCODER_BIN = 'ncoder';
  process.env.NCODER_PROFILE = 'builtin:codex';
  process.env.NCODER_WORKDIR = process.cwd();
  try {
    const output = await runNcoderAgent('只新增一条待办，title 固定为：ncoder runtime 测试', { todos: [] });
    const parsed = JSON.parse(output);
    assert.equal(parsed.todos.length, 1);
    assert.equal(parsed.todos[0].title, 'ncoder runtime 测试');
  } finally {
    if (originalBin) process.env.NCODER_BIN = originalBin;
    if (originalProfile) process.env.NCODER_PROFILE = originalProfile;
    delete process.env.NCODER_WORKDIR;
  }
});

async function mkdtempFile() {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'todo-agent-'));
  const file = join(dir, 'todos.json');
  await writeFile(file, JSON.stringify({ todos: [] }));
  return file;
}
