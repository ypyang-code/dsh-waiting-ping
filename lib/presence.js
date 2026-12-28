// dsh-waiting-ping — "你在不在看"的在场信号。
//
// Client 只在页面可见且聚焦时上报（focus / visibilitychange / 键鼠输入，事件驱动，不用定时器），
// Host 记下最后一次上报时间；窗口内视为你在场，跳过本可以打扰到你的提醒。
export const PRESENCE_TTL_MS = 120_000;

let lastSeenAt = 0;

/** 记录一次"我在看"（返回时间戳，便于测试与日志）。 */
export function markPresent(now = Date.now()) {
  lastSeenAt = now;
  return lastSeenAt;
}

/** now 时刻是否算在场。 */
export function isPresent(now = Date.now(), ttlMs = PRESENCE_TTL_MS) {
  return lastSeenAt > 0 && now - lastSeenAt < ttlMs;
}

/** 测试/重载用：清空在场状态。 */
export function resetPresence() {
  lastSeenAt = 0;
}
