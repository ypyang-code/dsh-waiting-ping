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

export function installWatchers({ ctx, getConfig, notify, log, text = strings() }) {
  const timers = new Map(); // key -> Timeout
  const disposers = [];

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
    if (!ok && !failed) return;
    const sessionId = sessionIdOf(session);
    const title = sessionTitleOf(session);
    stopSession(sessionId);
    // 你在看着这一轮跑完，就不用再弹一次"跑完了"；失败仍然提醒。
    if (ok && isPresent()) return;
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
