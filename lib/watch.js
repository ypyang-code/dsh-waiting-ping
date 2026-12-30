// dsh-waiting-ping — 事件订阅：审批、任务结束；审批未处理时按间隔重复提醒。
//
// 只订阅 Host 侧能可靠观察的事件：
//   approval/asked     需要你确认   → 立即 toast，并按配置重复
//   approval/decided   已处理       → 停止重复
//   turn/start         新一轮开始   → 清掉上一轮遗留的重复计时器
//   user/message       你发了消息   → 你已经回来了，停止重复
//   turn/end           一轮结束     → 完成 / 失败 toast（其它结束原因不打扰）
//   session/disposed   会话关闭     → 清掉该会话的重复计时器
//
// 在场门控：你正看着 DSH（页面可见且聚焦，见 lib/presence.js）时，等待/完成类提醒直接跳过，
// 失败提醒仍然弹 —— 错误不该因为"你恰好在看"而被吞掉。
import { inQuietHours } from './config.js';
import { isPresent } from './presence.js';
import { strings } from './i18n.js';
import { createCompletionLedger } from './completions.js';

/** 只认 Host 会话头里的 origin；parentSession 之类的字段不算数。 */
export function isSubagentSession(session) {
  try {
    if (!session || typeof session !== 'object') return false;
    return (session.header && session.header.origin === 'subagent') || session.origin === 'subagent';
  } catch {
    return false;
  }
}

/**
 * Goal 模式：还有下一轮会自动跑吗？
 * 条件与 rc.5 的 GoalView / goal-round-driver 对齐：active + armed + 还有轮次预算。
 * 任何异常都返回 false（宁可多弹一条，不能把通知吞了）。
 */
export function goalContinues(ctx, sessionId) {
  try {
    if (!ctx || typeof ctx.get !== 'function' || !sessionId) return false;
    const agents = ctx.get('agents');
    const goals = ctx.get('goals');
    if (!agents || typeof agents.get !== 'function' || !goals || typeof goals.get !== 'function') return false;
    const agent = agents.get(String(sessionId));
    if (!agent) return false;
    const goal = goals.get(agent);
    if (!goal || typeof goal !== 'object') return false;
    if (goal.phase !== 'active' || goal.activation !== 'armed') return false;
    if (
      typeof goal.roundsStarted === 'number' &&
      typeof goal.maxGoalRounds === 'number' &&
      goal.roundsStarted >= goal.maxGoalRounds
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sessionTitleOf(session) {
  try {
    const title = session && typeof session.title === 'string' ? session.title.trim() : '';
    if (title) return title.length > 40 ? `${title.slice(0, 40)}…` : title;
  } catch {
    /* 忽略异常字段 */
  }
  return '';
}

function sessionIdOf(session) {
  try {
    return String((session && (session.id ?? session.sessionId)) || '');
  } catch {
    return '';
  }
}

export function installWatchers({ ctx, getConfig, notify, log, text = strings(), ledger }) {
  const timers = new Map(); // key -> Timeout
  const disposers = [];
  const book = ledger ?? createCompletionLedger();

  function stopRepeat(key) {
    const timer = timers.get(key);
    if (timer) {
      clearTimeout(timer);
      timers.delete(key);
    }
  }

  function stopAll() {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }

  function stopSession(sessionId) {
    if (!sessionId) return;
    for (const key of Array.from(timers.keys())) {
      if (key.startsWith(`approval:${sessionId}:`)) stopRepeat(key);
    }
  }

  function startRepeat(key, buildNotice) {
    const config = getConfig();
    if (!config.enabled || !config.waiting || config.repeatWaitingTimes <= 0) return;
    stopRepeat(key);
    let count = 0;
    const tick = () => {
      const now = getConfig();
      if (!now.enabled || !now.waiting || count >= now.repeatWaitingTimes) {
        stopRepeat(key);
        return;
      }
      count += 1;
      // 你在看就别追着提醒；你走开了下一轮会照常弹。
      if (!isPresent()) notify({ ...buildNotice(count), key: `${key}:repeat${count}`, force: true });
      timers.set(key, setTimeout(tick, Math.max(15, now.repeatWaitingSeconds) * 1000));
    };
    timers.set(key, setTimeout(tick, Math.max(15, config.repeatWaitingSeconds) * 1000));
  }

  function handleApprovalAsked(session, data) {
    const approvalId = String(data?.id ?? data?.approvalId ?? data?.callId ?? data?.toolName ?? '');
    const sessionId = sessionIdOf(session);
    const key = `approval:${sessionId}:${approvalId}`;
    const title = sessionTitleOf(session);
    const tool = String(data?.toolName ?? '').slice(0, 30);
    const body = tool ? text.waiting.bodyTool(tool) : title || text.waiting.body;

    if (!isPresent()) {
      notify({ kind: 'waiting', key, session: sessionId, title: text.waiting.title, body });
    }
    startRepeat(key, (n) => ({ kind: 'waiting', session: sessionId, title: text.repeat(n), body }));
  }

  function handleTurnEnd(session, event) {
    const reasonKind = event?.data?.reason?.kind;
    const ok = reasonKind === 'completed' || reasonKind === 'max-tokens';
    const failed = reasonKind === 'error';
    const sessionId = sessionIdOf(session);
    const title = sessionTitleOf(session);
    stopSession(sessionId);
    if (!ok && !failed) {
      // 其它结束原因（被你取消、被阻塞…）不打扰，但也要记账：它们同样会让 completionUnread 变成 true。
      book.noteTurnEnd(sessionId, { reasonKind, decision: 'ignored', title });
      return;
    }
    // 子代理（subagent）的"完成"不打扰你：后台小助手干完活不该抢注意力。它的审批/失败照旧提醒。
    if (ok && isSubagentSession(session)) {
      book.noteTurnEnd(sessionId, { reasonKind, decision: 'subagent', title });
      return;
    }
    // Goal 模式中途每一轮都会自动续下一轮：等整件事真的结束（完成 / 到轮次上限 / 暂停）再说。
    // max-tokens 会让 Goal 驱动 disarm，属于终态，仍按"完成"提醒。
    if (ok && reasonKind === 'completed' && goalContinues(ctx, sessionId)) {
      book.noteTurnEnd(sessionId, { reasonKind, decision: 'goal', title });
      return;
    }
    // 你在看着这一轮跑完，就不用再弹一次"跑完了"；失败仍然提醒。
    if (ok && isPresent()) {
      book.noteTurnEnd(sessionId, { reasonKind, decision: 'present', title });
      return;
    }
    book.noteTurnEnd(sessionId, { reasonKind, decision: failed ? 'notified-error' : 'notified-done', title });
    const pack = ok ? text.done : text.error;
    notify({
      kind: ok ? 'done' : 'error',
      key: `turn:${sessionId}:${event?.time ?? Date.now()}`,
      session: sessionId,
      title: pack.title,
      body: title ? pack.bodySession(title) : pack.body,
    });
  }

  function onSessionEvent(session, event) {
    try {
      const type = event?.type;
      if (!type) return;
      const eventSessionId = sessionIdOf(session);
      if (eventSessionId && isSubagentSession(session)) book.noteSubagent(eventSessionId);
      if (type === 'approval/asked') {
        handleApprovalAsked(session, event.data);
        return;
      }
      if (type === 'approval/decided') {
        const id = String(event?.data?.id ?? event?.data?.approvalId ?? event?.data?.callId ?? '');
        stopRepeat(`approval:${sessionIdOf(session)}:${id}`);
        return;
      }
      if (type === 'turn/start' || type === 'user/message') {
        stopSession(sessionIdOf(session));
        return;
      }
      if (type === 'turn/end') {
        handleTurnEnd(session, event);
        return;
      }
      if (type === 'session/disposed') {
        stopAll();
      }
    } catch (e) {
      log.warn(`处理事件 ${event?.type} 失败: ${e?.message ?? e}`);
    }
  }

  try {
    const off = ctx.on('session/event', onSessionEvent);
    if (typeof off === 'function') disposers.push(off);
  } catch (e) {
    log.warn(`订阅 session/event 失败: ${e?.message ?? e}`);
  }

  return () => {
    stopAll();
    for (const off of disposers) {
      try {
        off();
      } catch {
        /* 已卸载 */
      }
    }
  };
}

/** 供 health / 测试路由复用：判断此刻是否会因为勿扰而静默。 */
export function wouldSilence(config, kind, now = new Date()) {
  if (!config.enabled || !config[kind]) return 'disabled';
  if (inQuietHours(config, kind, now)) return 'quiet-hours';
  return null;
}
