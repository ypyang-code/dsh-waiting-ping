// dsh-waiting-ping — 完成提醒账本：Host 见过并处理过的每一轮都记账，client 的"漏报补报"必须先来查账。
//
// 为什么要账本：
//   · Host 亲眼看过的 turn/end（无论后来弹没弹：通知了、你在看、Goal 中间轮、子代理、被取消…）
//     都算"已处理"。client 在 sessionStatus 里看到 completionUnread=true 时不能直接补弹，
//     否则会和 Host 的提醒双弹，或者把"你在看 / 子代理 / Goal 中间轮"重新弹一遍。
//   · 只有账本里最近没有这条会话的处理记录，才允许补报；补报本身也记账，多个客户端并发只放行一个。
//
// 纯内存、无定时器、不落盘。

/** 补报的"同一次完成"时间窗：Host 处理 turn/end 与 client 看到未读位的时间差远小于这个值。 */
export const COMPENSATION_WINDOW_MS = 30_000;
const MAX_ENTRIES = 512;
const TITLE_MAX = 40;

function clipTitle(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) return '';
  return s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX)}…` : s;
}

function trimMap(map, max) {
  while (map.size > max) {
    const first = map.keys().next().value;
    map.delete(first);
  }
}

/**
 * 创建账本。now 可注入（测试用）。
 * decision 取值：'notified-done' | 'notified-error' | 'present' | 'goal' | 'subagent' | 'ignored' | 'compensated'
 */
export function createCompletionLedger({ now = () => Date.now(), windowMs = COMPENSATION_WINDOW_MS } = {}) {
  const turns = new Map(); // sessionId -> { at, reasonKind, decision, title }
  const titles = new Map(); // sessionId -> 最近一次见过的会话标题
  const subagents = new Set();

  function noteSubagent(sessionId) {
    const id = String(sessionId || '');
    if (!id) return;
    subagents.delete(id);
    subagents.add(id);
    if (subagents.size > MAX_ENTRIES) subagents.delete(subagents.values().next().value);
  }

  function noteTurnEnd(sessionId, { reasonKind = null, decision = 'ignored', title = '', at = now() } = {}) {
    const id = String(sessionId || '');
    if (!id) return;
    const cleanTitle = clipTitle(title);
    if (cleanTitle) {
      titles.delete(id);
      titles.set(id, cleanTitle);
      trimMap(titles, MAX_ENTRIES);
    }
    turns.delete(id);
    turns.set(id, { at, reasonKind, decision, title: cleanTitle });
    trimMap(turns, MAX_ENTRIES);
  }

  /**
   * client 请求补报：只有"Host 最近没有处理过这条会话"才放行，并把这次补报记进账本。
   * @returns {{allowed:boolean, reason?:string, title?:string}}
   */
  function claimCompensation(sessionId, kind) {
    const id = String(sessionId || '').trim();
    if (!id) return { allowed: false, reason: 'no-session' };
    if (kind !== 'done' && kind !== 'error') return { allowed: false, reason: 'unsupported-kind' };
    const t = now();
    const last = turns.get(id);
    if (last && t - last.at < windowMs) {
      const notified = last.decision === 'notified-done' || last.decision === 'notified-error';
      return { allowed: false, reason: notified ? 'already-notified' : 'already-handled' };
    }
    // 子代理的"完成"永远不打扰；子代理的失败照旧可以提醒。
    if (kind === 'done' && subagents.has(id)) return { allowed: false, reason: 'subagent' };
    const title = titles.get(id) || '';
    turns.set(id, { at: t, reasonKind: null, decision: 'compensated', title });
    trimMap(turns, MAX_ENTRIES);
    return { allowed: true, title };
  }

  function titleOf(sessionId) {
    return titles.get(String(sessionId || '')) || '';
  }

  function reset() {
    turns.clear();
    titles.clear();
    subagents.clear();
  }

  return { noteSubagent, noteTurnEnd, claimCompensation, titleOf, reset };
}
