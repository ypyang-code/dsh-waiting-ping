// dsh-waiting-ping — 系统 toast 投递：落地 payload 文件 → PowerShell WinRT 发送 → 清理。
//
// 三层节流，避免提醒本身变成负担：
//   1. 串行队列 + 600ms 间隔：不把 PowerShell 进程堆起来；
//   2. 会话级 1s 窗口 + 同 key 最小间隔：压掉事件抖动导致的连弹；
//   3. 熔断：连续 3 次失败后静默 60s，PowerShell 出问题时不再逐事件重试。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPowerShell } from './powershell.js';
import { inQuietHours } from './config.js';

const KINDS = ['waiting', 'done', 'error'];
const CIRCUIT_THRESHOLD = 3;
const CIRCUIT_OPEN_MS = 60_000;
const SESSION_WINDOW_MS = 1000;
const SESSION_MAP_MAX = 64;

function truncate(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(1, max - 1))}…`;
}

export function createNotifier({
  scriptsDir,
  getConfig,
  getAumid,
  getLaunch,
  log,
  run = runPowerShell,
  gapMs = 600,
}) {
  let queue = Promise.resolve();
  let lastAt = 0;
  let lastKey = '';
  let delivered = 0;
  let failed = 0;
  let suppressed = 0;
  let circuitTrips = 0;
  let lastError = null;
  let consecutiveFailures = 0;
  let openUntil = 0;
  const sessionAt = new Map(); // sessionId -> 上次提醒时间

  function record(result) {
    if (result.ok) {
      delivered += 1;
      consecutiveFailures = 0;
      openUntil = 0;
      return;
    }
    // 平台不支持不算故障，别让它触发熔断。
    if (result.skipped) return;
    failed += 1;
    lastError = result.stderr || result.error || `exit ${result.code ?? 'timeout'}`;
    consecutiveFailures += 1;
    if (consecutiveFailures >= CIRCUIT_THRESHOLD) {
      log.warn(`toast 连续失败 ${consecutiveFailures} 次，静默 ${CIRCUIT_OPEN_MS / 1000}s`);
      openUntil = Date.now() + CIRCUIT_OPEN_MS;
      circuitTrips += 1;
      // 归零：熔断窗口内的失败不再重复计数、也不再重复告警。
      consecutiveFailures = 0;
    }
  }

  function deliver(payload) {
    const dir = path.join(os.tmpdir(), 'dsh-waiting-ping');
    const file = path.join(
      dir,
      `toast-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`,
    );
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
    } catch (e) {
      log.warn(`写 payload 失败: ${e?.message ?? e}`);
      return Promise.resolve({ ok: false, error: `写 payload 失败: ${e?.message ?? e}` }).then((result) => {
        record(result);
        return result;
      });
    }
    return run(
      ['-STA', '-WindowStyle', 'Hidden', '-File', path.join(scriptsDir, 'win32-toast.ps1'), '-PayloadPath', file],
      { timeoutMs: 12000 },
    ).then((result) => {
      try {
        fs.rm(file, { force: true }, () => {});
      } catch {
        /* 临时文件清不掉不影响提醒 */
      }
      record(result);
      if (result.ok) log.debug(`toast 已发送: ${payload.title}`);
      else log.warn(`toast 发送失败: ${lastError}`);
      return result;
    });
  }

  function rememberSession(session, now) {
    sessionAt.set(session, now);
    if (sessionAt.size > SESSION_MAP_MAX) {
      for (const [key, at] of sessionAt) {
        if (now - at > 60_000) sessionAt.delete(key);
      }
    }
  }

  /**
   * 发一条提醒。
   * @param {{kind:'waiting'|'done'|'error', title:string, body:string, key?:string, session?:string, force?:boolean}} notice
   */
  function notify(notice) {
    const config = getConfig();
    const kind = KINDS.includes(notice?.kind) ? notice.kind : 'waiting';

    if (!config.enabled || !config[kind]) {
      suppressed += 1;
      return Promise.resolve({ ok: false, skipped: 'disabled' });
    }
    if (inQuietHours(config, kind)) {
      suppressed += 1;
      return Promise.resolve({ ok: false, skipped: 'quiet-hours' });
    }
    const now = Date.now();
    if (now < openUntil) {
      suppressed += 1;
      return Promise.resolve({ ok: false, skipped: 'circuit-open' });
    }
    const session = typeof notice.session === 'string' && notice.session ? notice.session : '';
    if (!notice.force && session) {
      const previous = sessionAt.get(session);
      if (previous !== undefined && now - previous < SESSION_WINDOW_MS) {
        suppressed += 1;
        return Promise.resolve({ ok: false, skipped: 'duplicate-session' });
      }
    }
    const key = notice.key || `${kind}:${notice.title}`;
    if (!notice.force && key === lastKey && now - lastAt < config.minIntervalSeconds * 1000) {
      suppressed += 1;
      return Promise.resolve({ ok: false, skipped: 'duplicate' });
    }
    lastKey = key;
    lastAt = now;
    if (session) rememberSession(session, now);

    // 点击跳转的目标与按钮文案由调用方决定（关闭 clickToFocus 时为空，toast 就退化成纯横幅）。
    let launch = null;
    try {
      launch = typeof getLaunch === 'function' ? getLaunch() : null;
    } catch {
      launch = null;
    }

    const payload = {
      title: truncate(notice.title, config.titleMax),
      body: truncate(notice.body, config.bodyMax),
      scenario: kind === 'waiting' ? 'reminder' : 'default',
      silent: !config.sound,
      aumid: getAumid(),
      ...(launch && launch.launch ? { launch: launch.launch, openLabel: truncate(launch.label, 32) } : {}),
    };

    queue = queue
      .then(async () => {
        // 入队到真正发送之间可能已经熔断：已在队列里的这一条也拦下，别再起进程。
        if (Date.now() < openUntil) {
          suppressed += 1;
          return { ok: false, skipped: 'circuit-open' };
        }
        const result = await deliver(payload);
        if (gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
        return result;
      })
      .catch((e) => {
        lastError = String(e?.message ?? e);
        return { ok: false, error: lastError };
      });
    return queue;
  }

  return {
    notify,
    stats: () => ({ delivered, failed, suppressed, circuitTrips, lastError }),
  };
}
