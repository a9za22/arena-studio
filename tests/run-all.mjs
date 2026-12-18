// Arena Studio QA — run all functional suites sequentially (smoke + API + realtime + assets + robustness + UI).
// Usage: node tests/run-all.mjs [--with-bench] [name ...]
// Each child starts its own server on a free port with a temp DATA_DIR and cleans up after itself.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TESTS, '..');
const RESULTS = path.join(TESTS, 'results');
const args = process.argv.slice(2);
const withBench = args.includes('--with-bench');
const only = args.filter((a) => !a.startsWith('--'));
const suites = [
  { name: 'smoke', script: 'server/smoke.mjs', result: null },
  { name: 'api-core', script: 'tests/e2e-api-core.mjs', result: 'api-core.json' },
  { name: 'api-flow1', script: 'tests/e2e-api-flow1.mjs', result: 'api-flow1.json' },
  { name: 'api-flow2', script: 'tests/e2e-api-flow2.mjs', result: 'api-flow2.json' },
  { name: 'persistence', script: 'tests/test-persistence.mjs', result: 'persistence.json' },
  { name: 'realtime', script: 'tests/e2e-realtime.mjs', result: 'realtime.json' },
  { name: 'openapi', script: 'tests/e2e-openapi.mjs', result: 'openapi.json' },
  { name: 'assets', script: 'tests/test-assets.mjs', result: 'assets.json' },
  { name: 'robustness', script: 'tests/test-robustness.mjs', result: 'robustness.json' },
  { name: 'ui-e2e', script: 'tests/e2e-ui.mjs', result: 'ui-e2e.json' },
  { name: 'workbench', script: 'tests/e2e-workbench.mjs', result: 'workbench.json' },
  { name: 'room-pages', script: 'tests/e2e-room-pages.mjs', result: 'room-pages.json' },
  { name: 'openapi-ui', script: 'tests/e2e-openapi-ui.mjs', result: 'openapi-ui.json' },
  { name: 'ux-fixes', script: 'tests/e2e-ux-fixes.mjs', result: 'ux-fixes.json' },
];
if (withBench) suites.push({ name: 'bench', script: 'tests/bench.mjs', result: 'perf-baseline.json' });
const selected = only.length ? suites.filter((s) => only.includes(s.name)) : suites;
if (!selected.length) { console.error('unknown suite; known: ' + suites.map((s) => s.name).join(', ')); process.exit(2); }

function runOne(script) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [script], { cwd: ROOT, env: process.env, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    child.on('error', (e) => resolve({ code: -1, ms: Date.now() - t0, error: String(e) }));
    child.on('exit', (code, signal) => resolve({ code: code === null ? -1 : code, signal, ms: Date.now() - t0 }));
  });
}

const rows = [];
let anyFail = false;
for (const s of selected) {
  console.log('\n########## ' + s.name + ' (' + s.script + ') ##########');
  const r = await runOne(s.script);
  let result = null;
  if (s.result) { try { result = JSON.parse(fs.readFileSync(path.join(RESULTS, s.result), 'utf8')); } catch {} }
  const row = {
    name: s.name, script: s.script, exitCode: r.code,
    passed: result && typeof result.passed === 'number' ? result.passed : null,
    failed: result && typeof result.failed === 'number' ? result.failed : null,
    total: result && typeof result.total === 'number' ? result.total : null,
    ms: r.ms,
  };
  rows.push(row);
  if (r.code !== 0) anyFail = true;
  console.log('[suite] ' + s.name + ': exit=' + r.code + ' passed=' + row.passed + ' failed=' + row.failed + ' total=' + row.total + ' (' + r.ms + 'ms)');
}

console.log('\n================ SUMMARY ================');
let tp = 0, tf = 0, tt = 0;
for (const r of rows) {
  if (r.passed !== null) { tp += r.passed; tf += r.failed; tt += r.total; }
  console.log((r.exitCode === 0 ? 'PASS' : 'FAIL') + '  ' + r.name.padEnd(10) + ' passed=' + String(r.passed).padStart(3) + ' failed=' + String(r.failed).padStart(2) + ' total=' + String(r.total).padStart(3) + '  ' + r.ms + 'ms');
}
console.log('TOTAL passed=' + tp + ' failed=' + tf + ' total=' + tt);
console.log('Results are written under tests/results/ (generated artifacts, not versioned).');
fs.writeFileSync(path.join(RESULTS, 'run-all.json'), JSON.stringify({ generatedAt: new Date().toISOString(), rows, totals: { passed: tp, failed: tf, total: tt } }, null, 2));
process.exit(anyFail ? 1 : 0);
