import { randomUUID } from 'node:crypto';
import logger from '../../utils/logger.js';

/**
 * Tiny in-process async-task store for admin long-ops (cookie tests,
 * YouTube dry-runs). Vercel Hobby caps functions at 10s while an
 * extraction can take 30-45s, which surfaced as Cloudflare 504s. So slow
 * endpoints return 202 { test_id } immediately and the frontend polls
 * GET …/test/:id for the outcome. Ephemeral by design (cleared on
 * restart); entries expire after 10 minutes.
 */
const tasks = new Map();
const TTL_MS = 10 * 60 * 1000;
const MAX_TASKS = 100;

function sweep() {
  const now = Date.now();
  for (const [id, t] of tasks) {
    if (now - t.createdAt > TTL_MS) tasks.delete(id);
  }
  while (tasks.size > MAX_TASKS) {
    const oldest = tasks.keys().next().value;
    tasks.delete(oldest);
  }
}

export function startTask(runner) {
  sweep();
  const id = randomUUID();
  const task = { id, status: 'running', createdAt: Date.now(), result: null, error: null };
  tasks.set(id, task);
  Promise.resolve()
    .then(runner)
    .then((result) => {
      task.status = 'done';
      task.result = result ?? null;
    })
    .catch((err) => {
      task.status = 'error';
      task.error = err?.message || String(err);
      logger.warn({ err: task.error }, 'admin background task failed');
    });
  return id;
}

export function getTask(id) {
  sweep();
  return tasks.get(id) || null;
}

export function publicTask(t) {
  return { id: t.id, status: t.status, result: t.result, error: t.error };
}
