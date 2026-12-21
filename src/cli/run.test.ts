import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { compareReportFiles, summarizeRun } from './run.js';
import type { LabRun } from '../core/lab-types.js';

test('compare reads CLI summaries, native reports and nested capture output', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-compare-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const a = join(dir, 'a.json');
  const b = join(dir, 'b.json');
  const run = {
    id: 'test', name: 'Add', state: 'passed',
    entries: [{ step: { id: 'first', actor: 'Alice', kind: 'read', fn: 'add', args: [] },
      result: { type: 'i32', value: '3' } }],
  } as unknown as LabRun;
  const summary = summarizeRun(run);
  await writeFile(a, JSON.stringify(summary));
  await writeFile(b, JSON.stringify(run));
  assert.equal((await compareReportFiles(a, a)).summary.matched, true);
  assert.equal((await compareReportFiles(a, b)).summary.matched, true);
  await writeFile(b, JSON.stringify({ run: summarizeRun(run) }).replace('"3"', '"4"'));
  assert.equal((await compareReportFiles(a, b)).summary.changedSteps, 1);
  await writeFile(b, JSON.stringify({ ...summary, steps: [...summary.steps, ...summary.steps] }));
  await assert.rejects(compareReportFiles(a, b), /duplicate/);
});
