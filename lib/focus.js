// dsh-waiting-ping — "点通知切回 DSH"：HKCU 协议注册 + 窗口激活脚本。
//
// Windows 的 toast 被点击时只会消失，不会切窗口；所以 payload 带上协议名，由系统
// 拉起 scripts/win32-focus.ps1，把标题以 "DeepSeek Harness" 结尾的窗口切到前台。
// 协议写在 HKCU\Software\Classes（无需管理员），注册失败只影响"点击跳转"。
import fs from 'node:fs';
import path from 'node:path';
import { runPowerShell } from './powershell.js';
import { configPath } from './config.js';

export const PROTOCOL = 'dsh-waiting-ping';
export const LAUNCH = `${PROTOCOL}:focus`;

/** 注册成功后的标记文件：与 AUMID 标记、配置文件同放在 DSH_HOME 下。 */
export function protocolMarkerPath() {
  return path.join(path.dirname(configPath()), 'dsh-waiting-ping.protocol');
}

export function createFocusRegistry({ scriptsDir, log, run = runPowerShell, markerPath } = {}) {
  const focusScript = () => path.join(scriptsDir, 'win32-focus.ps1');
  const markerFor = () => markerPath || protocolMarkerPath();
  let state = 'unknown'; // unknown | pending | ok | failed | skipped
  let detail = null;
  let task = null;

  // 标记里存脚本绝对路径：插件被移动后旧协议会失效，这里会重新注册。
  function markerMatches() {
    try {
      return fs.readFileSync(markerFor(), 'utf8').trim() === focusScript();
    } catch {
      return false;
    }
  }

  function writeMarker() {
    try {
      fs.mkdirSync(path.dirname(markerFor()), { recursive: true });
      fs.writeFileSync(markerFor(), `${focusScript()}\n`, 'utf8');
    } catch (e) {
      log?.debug?.(`写协议标记失败（下次启动会重试）: ${e?.message ?? e}`);
    }
  }

  function ensure({ force = false } = {}) {
    if (process.platform !== 'win32') {
      state = 'skipped';
      detail = { ok: false, skipped: 'platform' };
      task = Promise.resolve(detail);
      return task;
    }
    if (!force && task) return task;
    if (!force && markerMatches()) {
      state = 'ok';
      detail = { ok: true, skipped: 'cached', protocol: PROTOCOL };
      task = Promise.resolve(detail);
      return task;
    }

    state = 'pending';
    task = (async () => {
      const result = await run(
        [
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-File',
          path.join(scriptsDir, 'win32-protocol.ps1'),
          '-Protocol',
          PROTOCOL,
          '-ScriptPath',
          focusScript(),
        ],
        { timeoutMs: 15000 },
      );
      state = result.ok ? 'ok' : 'failed';
      detail = { ...result, protocol: PROTOCOL };
      if (result.ok) {
        writeMarker();
        log?.debug?.(`点击跳转已就绪: ${result.stdout || 'ok'}`);
      } else {
        log?.warn?.(
          `注册点击跳转失败（点通知不会切回窗口）: ${result.stderr || result.error || result.code}`,
        );
      }
      return detail;
    })();
    return task;
  }

  /** 卸载清理：删协议键与标记。 */
  async function remove() {
    if (process.platform !== 'win32') return { ok: true, skipped: 'platform' };
    const result = await run(
      [
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-File',
        path.join(scriptsDir, 'win32-protocol.ps1'),
        '-Protocol',
        PROTOCOL,
        '-Remove',
      ],
      { timeoutMs: 15000 },
    );
    try {
      fs.rmSync(markerFor(), { force: true });
    } catch {
      /* 删不掉也不影响卸载 */
    }
    state = 'unknown';
    detail = { ...result, protocol: PROTOCOL, removed: result.ok };
    return detail;
  }

  /** 已有标记（上次注册成功）也算可用，避免首次 notify 前还没跑完 ensure。 */
  function available() {
    if (process.platform !== 'win32') return false;
    if (state === 'ok') return true;
    if (state === 'failed' || state === 'skipped') return false;
    return markerMatches();
  }

  return {
    ensure,
    remove,
    available,
    get state() {
      return state;
    },
    get detail() {
      return detail;
    },
  };
}

