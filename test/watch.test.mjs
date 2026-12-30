// dsh-waiting-ping — 0.3.0 回归测试：子代理 / Goal 静默、取消轮记账、漏报账本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeConfig } from '../lib/config.js';
import { strings } from '../lib/i18n.js';
import { markPresent, resetPresence } from '../lib/presence.js';
import { createCompletionLedger, COMPENSATION_WINDOW_MS } from '../lib/completions.js';
import { installWatchers, isSubagentSession, goalContinues } from '../lib/watch.js';

const quietLog = { debug() {}, info() {}, warn() {}, error() {}, setDebug() {} };

function makeWatcher({ config = {}, now, services } = {}) {
  const cfg = normalizeConfig(config);
  const notices = [];
  let handler = null;
  const ctx = {
    on(type, fn) {
      if (type === 'session/event') handler = fn;
      return () => {
        if (handler === fn) handler = null;
      };
    },
    get(name) {
      return services ? services[name] : undefined;
    },
  };
  const ledger = createCompletionLedger(now !== undefined ? { now } : {});
  const dispose = installWatchers({
    ctx,
    getConfig: () => cfg,
    notify: (notice) => notices.push(notice),
    log: quietLog,
    text: strings('zh'),
    ledger,
  });
  return { emit: (session, event) => handler(session, event), notices, ledger, dispose };
}

const subagent = { id: 'sub-1', title: '后台小助手', header: { origin: 'subagent' } };
const main = { id: 's-1', title: '主会话', header: {} };
const turnEnd = (kind, time = 1000) => ({ type: 'turn/end', time, data: { turn: 1, reason: { kind } } });

function goalServices(goal) {
  const agent = { id: 's-1', goal };
  return {
    agents: { get: (id) => (id === 's-1' ? agent : undefined) },
    goals: { get: (candidate) => (candidate === agent ? candidate.goal : undefined) },
  };
}

test('子代理完成不弹；它的审批与失败照旧提醒', () => {
  resetPresence();
  const w = makeWatcher({ config: { repeatWaitingTimes: 0 } });
  w.emit(subagent, turnEnd('completed', 1001));
  assert.equal(w.notices.length, 0, '子代理完成不打扰');
  assert.equal(w.ledger.claimCompensation('sub-1', 'done').reason, 'already-handled');

  w.emit(subagent, { type: 'approval/asked', data: { id: 'a1', toolName: 'bash' } });
  assert.equal(w.notices.length, 1);
  assert.equal(w.notices[0].kind, 'waiting');

  w.emit(subagent, turnEnd('error', 1002));
  assert.equal(w.notices.length, 2);
  assert.equal(w.notices[1].kind, 'error');
  w.dispose();
});

test('只认 header.origin=subagent，parentSession 之类的字段不算数', () => {
  assert.equal(isSubagentSession(subagent), true);
  assert.equal(isSubagentSession({ id: 'x', parentSession: 'main', header: {} }), false);
  assert.equal(isSubagentSession(null), false);
});

test('Goal 中间轮不弹；完成 / 到上限 / 暂停 / 解除武装时照常弹', () => {
  resetPresence();
  const cases = [
    [{ phase: 'active', activation: 'armed', roundsStarted: 1, maxGoalRounds: 5 }, 0, 'Goal 还有下一轮'],
    [{ phase: 'active', activation: 'armed', roundsStarted: 5, maxGoalRounds: 5 }, 1, '轮次用尽'],
    [{ phase: 'complete', activation: 'disarmed', roundsStarted: 3, maxGoalRounds: 5 }, 1, 'Goal 已完成'],
    [{ phase: 'active', activation: 'disarmed', roundsStarted: 1, maxGoalRounds: 5 }, 1, '解除武装'],
    [{ phase: 'paused', activation: 'disarmed', roundsStarted: 1, maxGoalRounds: 5 }, 1, '暂停'],
  ];
  for (const [goal, expected, name] of cases) {
    const w = makeWatcher({ services: goalServices(goal) });
    w.emit(main, turnEnd('completed', 2000));
    assert.equal(w.notices.length, expected, name);
    if (expected === 0) assert.equal(w.ledger.claimCompensation('s-1', 'done').reason, 'already-handled');
    w.dispose();
  }
});

test('max-tokens 会让 Goal 驱动停下，属终态：仍提醒完成', () => {
  resetPresence();
  const w = makeWatcher({ services: goalServices({ phase: 'active', activation: 'armed', roundsStarted: 1, maxGoalRounds: 5 }) });
  w.emit(main, turnEnd('max-tokens', 3000));
  assert.equal(w.notices.length, 1);
  assert.equal(w.notices[0].kind, 'done');
  w.dispose();
});

test('Goal 服务缺失 / 抛异常时宁可多弹，不吞通知', () => {
  const ok = goalContinues({ get: () => undefined }, 's-1');
  assert.equal(ok, false);
  const boom = {
    get() {
      throw new Error('service unavailable');
    },
  };
  assert.equal(goalContinues(boom, 's-1'), false);
  resetPresence();
  const w = makeWatcher();
  w.emit(main, turnEnd('completed', 4000));
  assert.equal(w.notices.length, 1);
  w.dispose();
});

test('在场时完成照旧跳过（记账为已处理，不算漏报）；失败照旧提醒', () => {
  resetPresence();
  markPresent();
  const w = makeWatcher();
  w.emit(main, turnEnd('completed', 5000));
  assert.equal(w.notices.length, 0);
  assert.equal(w.ledger.claimCompensation('s-1', 'done').reason, 'already-handled');
  w.emit(main, turnEnd('error', 5001));
  assert.equal(w.notices.length, 1);
  assert.equal(w.notices[0].kind, 'error');
  w.dispose();
  resetPresence();
});

test('被取消等其它结束原因不弹，但也记账（不会被补报成"完成了"）', () => {
  resetPresence();
  const w = makeWatcher();
  w.emit(main, turnEnd('aborted', 6000));
  assert.equal(w.notices.length, 0);
  assert.equal(w.ledger.claimCompensation('s-1', 'done').reason, 'already-handled');
  w.dispose();
});

test('账本：窗口内拒绝补报、过期后只放行一次、子代理完成永不补、未知会话可补', () => {
  let t = 50_000;
  const ledger = createCompletionLedger({ now: () => t });
  ledger.noteTurnEnd('s1', { reasonKind: 'completed', decision: 'notified-done', title: '修 bug' });
  assert.equal(ledger.claimCompensation('s1', 'done').reason, 'already-notified');
  t += COMPENSATION_WINDOW_MS + 1;
  const claim = ledger.claimCompensation('s1', 'done');
  assert.equal(claim.allowed, true);
  assert.equal(claim.title, '修 bug');
  assert.equal(ledger.claimCompensation('s1', 'done').allowed, false, '第二个客户端并发补报被拒');
  assert.equal(ledger.titleOf('s1'), '修 bug');

  const fresh = createCompletionLedger({ now: () => 1 });
  fresh.noteTurnEnd('s2', { reasonKind: 'aborted', decision: 'ignored' });
  assert.equal(fresh.claimCompensation('s2', 'done').reason, 'already-handled');
  assert.equal(fresh.claimCompensation('missing', 'done').allowed, true, 'Host 完全没见过的完成才补');
  assert.equal(fresh.claimCompensation('missing', 'error').allowed, false);
  fresh.noteSubagent('sub');
  assert.equal(fresh.claimCompensation('sub', 'done').reason, 'subagent');
  assert.equal(fresh.claimCompensation('sub', 'error').allowed, true, '子代理失败仍可补报');
  assert.equal(fresh.claimCompensation('', 'done').allowed, false);
  assert.equal(fresh.claimCompensation('s3', 'waiting').allowed, false);
});
