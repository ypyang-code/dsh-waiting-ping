import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { normalizeConfig } from '../lib/config.js';
import { createNotifier } from '../lib/notify.js';

const quietLog = { debug() {}, info() {}, warn() {}, error() {}, setDebug() {} };

function makeNotifier(patch = {}) {
  const config = normalizeConfig(patch);
  const calls = [];
  const run = async (args) => {
    const payloadPath = args[args.indexOf('-PayloadPath') + 1];
    calls.push({ args, payload: JSON.parse(fs.readFileSync(payloadPath, 'utf8')) });
    return { ok: true, code: 0, stdout: '', stderr: '' };
  };
  const notifier = createNotifier({
    scriptsDir: 'scripts',
    getConfig: () => config,
    getAumid: () => 'DSH.WaitingPing',
    log: quietLog,
    run,
  });
  return { notifier, calls, config };
}

test('禁用时不调用 PowerShell', async () => {
  const { notifier, calls } = makeNotifier({ enabled: false });
  const result = await notifier.notify({ kind: 'waiting', title: 't', body: 'b' });
  assert.equal(result.skipped, 'disabled');
  assert.equal(calls.length, 0);
});

test('单类开关关闭时只压该类', async () => {
  const { notifier, calls } = makeNotifier({ done: false });
  assert.equal((await notifier.notify({ kind: 'done', title: 't', body: 'b' })).skipped, 'disabled');
  assert.equal((await notifier.notify({ kind: 'error', title: 't', body: 'b' })).ok, true);
  assert.equal(calls.length, 1);
});

test('payload 走文件并带 AUMID、截断与静默标记', async () => {
  const { notifier, calls } = makeNotifier({ sound: false, titleMax: 10, bodyMax: 20 });
  await notifier.notify({
    kind: 'waiting',
    title: '一二三四五六七八九十十一',
    body: '这是一段一定会被截断的正文内容，长度超过二十个字',
  });
  assert.equal(calls.length, 1);
  const payload = calls[0].payload;
  assert.equal(payload.aumid, 'DSH.WaitingPing');
  assert.equal(payload.silent, true);
  assert.equal(payload.scenario, 'reminder');
  assert.ok(payload.title.length <= 10, payload.title);
  assert.ok(payload.body.length <= 20, `${payload.body.length}: ${payload.body}`);
  assert.ok(calls[0].args.includes('-STA'));
});

test('同一 key 在最小间隔内被去重，force 可绕过', async () => {
  const { notifier, calls } = makeNotifier({ minIntervalSeconds: 3 });
  assert.equal((await notifier.notify({ kind: 'waiting', title: 't', body: 'b', key: 'approval:1' })).ok, true);
  assert.equal(
    (await notifier.notify({ kind: 'waiting', title: 't', body: 'b', key: 'approval:1' })).skipped,
    'duplicate',
  );
  assert.equal((await notifier.notify({ kind: 'waiting', title: 't', body: 'b', key: 'approval:1', force: true })).ok, true);
  assert.equal(calls.length, 2);
});

test('勿扰时段内 skip，等待输入按开关决定', async () => {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const window = { quietHoursEnabled: true, quietStart: `${hh}:00`, quietEnd: `${hh}:59` };
  const suppressed = makeNotifier({ ...window, quietExceptWaiting: false });
  assert.equal((await suppressed.notifier.notify({ kind: 'done', title: 't', body: 'b' })).skipped, 'quiet-hours');

  const exempt = makeNotifier({ ...window, quietExceptWaiting: true });
  assert.equal((await exempt.notifier.notify({ kind: 'waiting', title: 't', body: 'b' })).ok, true);
});

test('PowerShell 失败计入 stats', async () => {
  const config = normalizeConfig({});
  const notifier = createNotifier({
    scriptsDir: 'scripts',
    getConfig: () => config,
    getAumid: () => 'DSH.WaitingPing',
    log: quietLog,
    run: async () => ({ ok: false, code: 3, stderr: 'boom' }),
  });
  await notifier.notify({ kind: 'error', title: 't', body: 'b' });
  const stats = notifier.stats();
  assert.equal(stats.delivered, 0);
  assert.equal(stats.failed, 1);
  assert.match(stats.lastError, /boom/);
});
