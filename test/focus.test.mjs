// dsh-waiting-ping — "点击通知切回 DSH" 的协议注册回归测试。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFocusRegistry, LAUNCH, PROTOCOL } from '../lib/focus.js';

const quietLog = { debug() {}, info() {}, warn() {}, error() {} };

function tempMarker() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-focus-'));
  return path.join(dir, 'protocol.marker');
}

test('协议标识与 payload 约定', () => {
  assert.equal(PROTOCOL, 'dsh-waiting-ping');
  assert.equal(LAUNCH, 'dsh-waiting-ping:focus');
});

test('注册成功写标记，之后走缓存不再起 PowerShell', async () => {
  const marker = tempMarker();
  const calls = [];
  const focus = createFocusRegistry({
    scriptsDir: 'scripts',
    log: quietLog,
    markerPath: marker,
    run: async (args) => {
      calls.push(args);
      return { ok: true, code: 0, stdout: 'registered HKCU:\\Software\\Classes\\dsh-waiting-ping' };
    },
  });
  await focus.ensure();
  assert.equal(calls.length, 1, '首次注册真的跑了脚本');
  assert.ok(calls[0].includes('-Protocol'), '带协议参数');
  assert.equal(fs.readFileSync(marker, 'utf8').trim(), path.join('scripts', 'win32-focus.ps1'));
  assert.equal(focus.available(), true);
  await focus.ensure();
  assert.equal(calls.length, 1, '有标记时不再重复注册');
});

test('注册失败不影响 toast 本身，只是没有点击跳转', async () => {
  const marker = tempMarker();
  const focus = createFocusRegistry({
    scriptsDir: 'scripts',
    log: quietLog,
    markerPath: marker,
    run: async () => ({ ok: false, code: 1, stderr: 'access denied' }),
  });
  const detail = await focus.ensure();
  assert.equal(detail.ok, false);
  assert.equal(focus.state, 'failed');
  assert.equal(focus.available(), false);
  assert.equal(fs.existsSync(marker), false, '失败不写标记，下次启动重试');
});

test('脚本位置变了会重新注册（标记与当前路径不符）', async () => {
  const marker = tempMarker();
  fs.writeFileSync(marker, 'C:\\old\\place\\win32-focus.ps1\n', 'utf8');
  let calls = 0;
  const focus = createFocusRegistry({
    scriptsDir: 'scripts',
    log: quietLog,
    markerPath: marker,
    run: async () => {
      calls += 1;
      return { ok: true, code: 0 };
    },
  });
  await focus.ensure();
  assert.equal(calls, 1);
});

test('卸载时删协议与标记', async () => {
  const marker = tempMarker();
  fs.writeFileSync(marker, path.join('scripts', 'win32-focus.ps1'), 'utf8');
  const calls = [];
  const focus = createFocusRegistry({
    scriptsDir: 'scripts',
    log: quietLog,
    markerPath: marker,
    run: async (args) => {
      calls.push(args);
      return { ok: true, code: 0 };
    },
  });
  await focus.remove();
  assert.ok(calls[0].includes('-Remove'));
  assert.equal(fs.existsSync(marker), false);
  assert.equal(focus.available(), false);
});
