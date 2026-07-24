import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('ncoder CLI is available for local Agent Runtime', async () => {
  const output = await runCommand('ncoder', ['--version']);
  assert.match(output, /north-coder/);
});

test('server can be started and health endpoint responds', async () => {
  const storeDir = await mkdtemp(join(tmpdir(), 'todo-store-'));
  const storePath = join(storeDir, 'todos.json');
  await writeFile(storePath, JSON.stringify({ todos: [] }));

  const child = spawn(process.execPath, ['dist/src/server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TODO_STORE_PATH: storePath,
      PORT: '3100',
      NCODER_BIN: process.env.NCODER_BIN ?? 'ncoder'
    }
  });

  try {
    await waitForHealth('http://127.0.0.1:3100/api/health');
  } finally {
    await stopChild(child);
    await rm(storeDir, { recursive: true, force: true });
  }
});

async function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr || stdout || `exit code ${code}`));
    });
  });
}

async function waitForHealth(url) {
  const { fetch } = globalThis;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // retry until server is ready
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`health endpoint did not become ready: ${url}`);
}

async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  child.kill('SIGTERM');
  await Promise.race([
    onceExit(child),
    new Promise((resolve) => setTimeout(resolve, 3000))
  ]);

  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await onceExit(child);
  }
}

async function onceExit(child) {
  await new Promise((resolve) => {
    child.once('exit', resolve);
  });
}
