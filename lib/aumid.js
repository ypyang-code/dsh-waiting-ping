// dsh-waiting-ping — AppUserModelID（AUMID）自注册。
//
// Windows 只给"已注册身份"的应用弹横幅：没有 AUMID（或 AUMID 没有对应的开始菜单快捷方式）时，
// toast 会被静默投进通知中心而不弹出。所以首次启用时在开始菜单写一个快捷方式，并把
// PKEY_AppUserModel_ID 写成插件自己的 AUMID。
//
// 每次启动都起一个 PowerShell 去注册（约 230ms）是浪费：快捷方式和标记文件都在，
// 就直接认定已注册；只有缺失、内容不符或被显式要求 force 时才真去跑脚本。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPowerShell } from './powershell.js';
import { configPath } from './config.js';

export const AUMID = 'DSH.WaitingPing';
export const SHORTCUT_NAME = 'DSH Waiting Ping.lnk';
/** 已知身份但非本插件注册：用它发 toast 只会进通知中心，作为注册失败时的兜底。 */
export const FALLBACK_AUMID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

export function startMenuShortcutPath(name = SHORTCUT_NAME) {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', name);
}

/** 注册成功后的标记文件：和配置放在同一个 DSH_HOME 下。 */
export function aumidMarkerPath() {
  return path.join(path.dirname(configPath()), 'dsh-waiting-ping.aumid');
}

export function createAumidRegistry({
  scriptsDir,
  log,
  run = runPowerShell,
  shortcutPath,
  markerPath,
} = {}) {
  const shortcutFor = () => shortcutPath || startMenuShortcutPath();
  const markerFor = () => markerPath || aumidMarkerPath();

  let task = null;
  let state = 'unknown'; // unknown | pending | ok | failed | skipped
  let detail = null;

  function shortcutLooksRegistered() {
    try {
      if (!fs.existsSync(shortcutFor())) return false;
      return fs.readFileSync(markerFor(), 'utf8').trim() === AUMID;
    } catch {
      return false;
    }
  }

  function writeMarker() {
    try {
      fs.mkdirSync(path.dirname(markerFor()), { recursive: true });
      fs.writeFileSync(markerFor(), `${AUMID}\n`, 'utf8');
    } catch (e) {
      log?.debug?.(`写 AUMID 标记失败（下次启动会重试）: ${e?.message ?? e}`);
    }
  }

  function ensure({ force = false } = {}) {
    if (!force && task) return task;

    const shortcut = shortcutFor();
    // 缓存先于平台判断：快捷方式和标记都在，说明本机已经注册过，
    // 不该因为"当前平台不是 Windows"就把结论翻成 skipped。
    if (!force && shortcutLooksRegistered()) {
      state = 'ok';
      detail = { ok: true, skipped: 'cached', shortcutPath: shortcut, aumid: AUMID };
      task = Promise.resolve(detail);
      return task;
    }

    if (process.platform !== 'win32') {
      state = 'skipped';
      detail = { ok: false, skipped: 'platform' };
      task = Promise.resolve(detail);
      return task;
    }

    state = 'pending';
    task = (async () => {
      const result = await run(
        [
          '-STA',
          '-WindowStyle',
          'Hidden',
          '-File',
          path.join(scriptsDir, 'win32-register-aumid.ps1'),
          '-Aumid',
          AUMID,
          '-ShortcutPath',
          shortcut,
        ],
        { timeoutMs: 20000 },
      );
      state = result.ok ? 'ok' : 'failed';
      detail = { ...result, shortcutPath: shortcut, aumid: AUMID };
      if (result.ok) {
        writeMarker();
        log?.debug?.(`AUMID 已注册: ${result.stdout || 'ok'}`);
      } else {
        log?.warn?.(`AUMID 注册失败（toast 可能只进通知中心）: ${result.stderr || result.error || result.code}`);
      }
      return detail;
    })();
    return task;
  }

  /** 卸载清理：删快捷方式与标记（配置由调用方决定是否一并删除）。 */
  async function remove() {
    if (process.platform !== 'win32') return { ok: true, skipped: 'platform' };
    const shortcut = shortcutFor();
    const result = await run(
      [
        '-STA',
        '-WindowStyle',
        'Hidden',
        '-File',
        path.join(scriptsDir, 'win32-register-aumid.ps1'),
        '-ShortcutPath',
        shortcut,
        '-Remove',
      ],
      { timeoutMs: 20000 },
    );
    try {
      fs.rmSync(markerFor(), { force: true });
    } catch {
      /* 删不掉也不影响卸载 */
    }
    state = result.ok ? 'skipped' : state;
    detail = { ...result, shortcutPath: shortcut, aumid: AUMID, removed: result.ok };
    return detail;
  }

  return {
    ensure,
    remove,
    get state() {
      return state;
    },
    get detail() {
      return detail;
    },
    /** 注册成功用自有身份，否则退到 PowerShell 身份（仍会进通知中心）。 */
    get notifierAumid() {
      return state === 'ok' ? AUMID : FALLBACK_AUMID;
    },
  };
}
