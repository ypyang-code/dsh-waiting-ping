// dsh-waiting-ping — 优化期新增的回归测试：在场门控、熔断、AUMID 缓存、文案单源、路由白名单。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { normalizeConfig, DEFAULTS } from '../lib/config.js';
import { createNotifier } from '../lib/notify.js';
import { createAumidRegistry, AUMID } from '../lib/aumid.js';
import { strings } from '../lib/i18n.js';
import { isPresent, markPresent, resetPresence, PRESENCE_TTL_MS } from '../lib/presence.js';
import { registerRoutes } from '../lib/routes.js';
import { createCompletionLedger } from '../lib/completions.js';

const quietLog = { debug() {}, info() {}, warn() {}, error() {}, setDebug() {} };

function failingNotifier(patch = {}) {
  const config = normalizeConfig(patch);
  return createNotifier({
    scriptsDir: 'scripts',
    getConfig: () => config,
    getAumid: () => AUMID,
    log: quietLog,
    gapMs: 0,
    run: async () => ({ ok: false, code: 1, stderr: 'boom' }),
  });
}

test('在场信号按 TTL 过期', () => {
  resetPresence();
  assert.equal(isPresent(1000), false, '从未上报时不算在场');
  const start = 1_000_000;
  markPresent(start);
  assert.equal(isPresent(start + 1), true);
  assert.equal(isPresent(start + PRESENCE_TTL_MS - 1), true);
  assert.equal(isPresent(start + PRESENCE_TTL_MS), false, '超过窗口即失效');
  resetPresence();
});

test('连续 3 次失败后熔断，不再起 PowerShell 进程', async () => {
  const notifier = failingNotifier();
  for (let i = 0; i < 3; i += 1) {
    const result = await notifier.notify({ kind: 'error', title: `t${i}`, body: 'b', force: true });
    assert.equal(result.ok, false);
  }
  assert.equal(notifier.stats().circuitTrips, 1);
  const blocked = await notifier.notify({ kind: 'error', title: 't4', body: 'b', force: true });
  assert.equal(blocked.skipped, 'circuit-open');
});

test('同一瞬间涌入的提醒里，熔断后排队的那几条不再起进程', async () => {
  let spawns = 0;
  const notifier = createNotifier({
    scriptsDir: 'scripts',
    getConfig: () => normalizeConfig({}),
    getAumid: () => AUMID,
    log: quietLog,
    gapMs: 0,
    run: async () => {
      spawns += 1;
      return { ok: false, code: 1, stderr: 'boom' };
    },
  });
  // 四条一次性入队：前三条失败触发熔断，第四条在真正发送前被拦下。
  const results = await Promise.all(
    [0, 1, 2, 3].map((i) => notifier.notify({ kind: 'error', title: `burst${i}`, body: 'b', force: true, key: `k${i}` })),
  );
  assert.equal(spawns, 3, '只应起 3 次进程');
  assert.equal(results[3].skipped, 'circuit-open', '排队中的第 4 条被熔断拦下');
  assert.equal(notifier.stats().failed, 3);
  assert.equal(notifier.stats().suppressed, 1);
  assert.equal(notifier.stats().circuitTrips, 1);
});

test('同会话 1 秒内的重复提醒被压掉，force 可绕过', async () => {
  const config = normalizeConfig({});
  const calls = [];
  const notifier = createNotifier({
    scriptsDir: 'scripts',
    getConfig: () => config,
    getAumid: () => AUMID,
    log: quietLog,
    gapMs: 0,
    run: async () => {
      calls.push(1);
      return { ok: true, code: 0 };
    },
  });
  assert.equal((await notifier.notify({ kind: 'done', title: 'a', body: 'b', session: 's1' })).ok, true);
  assert.equal(
    (await notifier.notify({ kind: 'done', title: 'a', body: 'b', session: 's1', key: 'other' })).skipped,
    'duplicate-session',
  );
  assert.equal(
    (await notifier.notify({ kind: 'done', title: 'a', body: 'b', session: 's1', force: true })).ok,
    true,
  );
  assert.equal(calls.length, 2);
});

test('AUMID 已注册时不再启动 PowerShell，force 才会重跑', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-ping-aumid-'));
  const shortcut = path.join(dir, 'DSH Waiting Ping.lnk');
  const marker = path.join(dir, 'dsh-waiting-ping.aumid');
  fs.writeFileSync(shortcut, '');
  fs.writeFileSync(marker, `${AUMID}\n`);

  let runs = 0;
  const registry = createAumidRegistry({
    scriptsDir: 'scripts',
    log: quietLog,
    shortcutPath: shortcut,
    markerPath: marker,
    run: async () => {
      runs += 1;
      return { ok: true, code: 0 };
    },
  });

  const cached = await registry.ensure();
  assert.equal(cached.skipped, 'cached');
  assert.equal(registry.state, 'ok');
  assert.equal(runs, 0, '命中缓存时不应起进程');

  await registry.ensure({ force: true });
  assert.equal(runs, 1, 'force 时应真正注册一次');

  fs.writeFileSync(marker, 'other.aumid\n');
  const stale = createAumidRegistry({
    scriptsDir: 'scripts',
    log: quietLog,
    shortcutPath: shortcut,
    markerPath: marker,
    run: async () => {
      runs += 1;
      return { ok: true, code: 0 };
    },
  });
  await stale.ensure();
  assert.equal(runs, 2, '标记内容不符时要重新注册');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('中英文案键完全对齐（文案单源）', () => {
  const shape = (value) => {
    if (typeof value === 'function') return 'fn';
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])]));
    }
    return typeof value;
  };
  assert.deepEqual(shape(strings('zh')), shape(strings('en')));
});

test('默认只重复提醒 1 次（更不打扰）', () => {
  assert.equal(DEFAULTS.repeatWaitingTimes, 1);
});

function makeRoutes(runtimePatch = {}) {
  const handlers = new Map();
  const webServer = {
    register({ path: route, handler }) {
      handlers.set(route, handler);
      return () => {};
    },
  };
  const sent = [];
  const runtime = {
    log: quietLog,
    getConfig: () => normalizeConfig({}),
    patchConfig: (patch) => normalizeConfig(patch),
    resetConfig: () => normalizeConfig({}),
    notifier: {
      notify: async (notice) => {
        sent.push(notice);
        return { ok: true };
      },
    },
    aumid: { remove: async () => ({ ok: true, removed: true }) },
    health: () => ({ ok: true }),
    strings: strings('zh'),
    ...runtimePatch,
  };
  const dispose = registerRoutes({ get: (name) => (name === 'webServer' ? webServer : null) }, runtime);
  return { handlers, sent, dispose };
}

function post(url, body) {
  return {
    method: 'POST',
    url,
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body));
    },
  };
}

function fakeResponse() {
  const state = { status: 0, body: null };
  return {
    writeHead(status) {
      state.status = status;
    },
    end(raw) {
      state.body = raw ? JSON.parse(raw) : null;
    },
    get state() {
      return state;
    },
  };
}

test('/notify 只收类型，正文由 Host 生成（页面刷不出自定义文案）', async () => {
  const { handlers, sent } = makeRoutes();
  const res = fakeResponse();
  await handlers.get('/waiting-ping/notify')(
    post('/waiting-ping/notify', { kind: 'question', key: 'q1', session: 's1', title: 'hacked', body: 'hacked' }),
    res,
  );
  assert.equal(res.state.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, strings('zh').question.title);
  assert.equal(sent[0].body, strings('zh').question.body);
  assert.ok(!JSON.stringify(sent[0]).includes('hacked'));
});

test('/presence 上报后 Host 视为在场', async () => {
  resetPresence();
  const { handlers } = makeRoutes();
  await handlers.get('/waiting-ping/presence')(post('/waiting-ping/presence', { visible: true }), fakeResponse());
  assert.equal(isPresent(), true);
  resetPresence();
});

test('/health 带卡片文案，供 client 直接渲染', async () => {
  const { handlers } = makeRoutes();
  const res = fakeResponse();
  await handlers.get('/waiting-ping/health')({ method: 'GET', url: '/waiting-ping/health' }, res);
  assert.equal(res.state.body.text.title, strings('zh').card.title);
  assert.equal(typeof res.state.body.text.test, 'string');
  assert.equal(typeof res.state.body.text.testWaiting, 'string');
  assert.equal(typeof res.state.body.text.reset, 'string');
});

test('/reset 一键恢复默认配置', async () => {
  let calls = 0;
  const { handlers } = makeRoutes({
    resetConfig: () => {
      calls += 1;
      return normalizeConfig({});
    },
  });
  const res = fakeResponse();
  await handlers.get('/waiting-ping/reset')(post('/waiting-ping/reset', {}), res);
  assert.equal(res.state.status, 200);
  assert.equal(res.state.body.ok, true);
  assert.equal(calls, 1);
  assert.deepEqual(res.state.body.config, { ...DEFAULTS });
  const plainGet = fakeResponse();
  await handlers.get('/waiting-ping/reset')({ method: 'GET', url: '/waiting-ping/reset' }, plainGet);
  assert.equal(plainGet.state.status, 405);
});

test('/notify 补报要过账本：真漏报只弹一次，正常路径与并发都被拒', async () => {
  const ledger = createCompletionLedger({ now: () => 1000 });
  const { handlers, sent } = makeRoutes({ completions: ledger });
  const first = fakeResponse();
  await handlers.get('/waiting-ping/notify')(
    post('/waiting-ping/notify', { kind: 'done', compensate: true, session: 'lost', key: 'unread:lost:1', title: 'hacked', body: 'hacked' }),
    first,
  );
  assert.equal(first.state.status, 200);
  assert.equal(first.state.body.ok, true);
  assert.equal(first.state.body.compensated, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, strings('zh').done.title);
  assert.equal(sent[0].body, strings('zh').done.body);
  assert.ok(!JSON.stringify(sent[0]).includes('hacked'));

  const again = fakeResponse();
  await handlers.get('/waiting-ping/notify')(post('/waiting-ping/notify', { kind: 'done', compensate: true, session: 'lost' }), again);
  assert.equal(again.state.body.skipped, 'already-handled', '同一窗口内第二个客户端被拒，绝不双弹');
  assert.equal(sent.length, 1);

  ledger.noteTurnEnd('normal', { reasonKind: 'completed', decision: 'present' });
  const third = fakeResponse();
  await handlers.get('/waiting-ping/notify')(post('/waiting-ping/notify', { kind: 'done', compensate: true, session: 'normal' }), third);
  assert.equal(third.state.body.skipped, 'already-handled', 'Host 处理过的（哪怕是你正在看而跳过）不补报');
  assert.equal(sent.length, 1);

  const err = fakeResponse();
  await handlers.get('/waiting-ping/notify')(post('/waiting-ping/notify', { kind: 'error', compensate: true, session: 'lost-err' }), err);
  assert.equal(err.state.body.compensated, true);
  assert.equal(sent[sent.length - 1].kind, 'error');
  assert.equal(sent[sent.length - 1].title, strings('zh').error.title);
});
