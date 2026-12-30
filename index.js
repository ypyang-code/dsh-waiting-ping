// dsh-waiting-ping — Host 半身入口。
//
// 职责：
//   1. 首次启用时注册自己的 AUMID（开始菜单快捷方式 + PKEY_AppUserModel_ID），让 Windows 弹真横幅；
//   2. 订阅 approval/asked · turn/end，用 PowerShell WinRT 发系统 toast；
//   3. 提供本机路由给 client 半身（设置面板、测试按钮、"等你回答"转发）。
//
// 铁律：apply 内任何失败都降级，不 throw —— 提醒插件绝不能让 DSH 起不来。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from './lib/log.js';
import { configPath, loadConfig, saveConfig } from './lib/config.js';
import { createAumidRegistry } from './lib/aumid.js';
import { createFocusRegistry, LAUNCH } from './lib/focus.js';
import { createNotifier } from './lib/notify.js';
import { createCompletionLedger } from './lib/completions.js';
import { installWatchers } from './lib/watch.js';
import { registerRoutes } from './lib/routes.js';
import { strings } from './lib/i18n.js';

export const name = 'dsh-waiting-ping';
export const version = '0.3.0';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS_DIR = path.join(HERE, 'scripts');

export function apply(ctx, entryConfig) {
  const log = createLogger(Boolean(entryConfig && entryConfig.debug));
  const state = { config: loadConfig(entryConfig, log) };
  const text = strings();

  const aumid = createAumidRegistry({ scriptsDir: SCRIPTS_DIR, log });
  const focus = createFocusRegistry({ scriptsDir: SCRIPTS_DIR, log });
  const notifier = createNotifier({
    scriptsDir: SCRIPTS_DIR,
    getConfig: () => state.config,
    getAumid: () => aumid.notifierAumid,
    // 点击跳转只在 Windows + 开关打开时挂上；注册失败也不影响横幅本身。
    getLaunch: () => (state.config.clickToFocus ? { launch: LAUNCH, label: text.open } : null),
    log,
  });

  const patchConfig = (patch) => {
    state.config = saveConfig(patch, state.config, log);
    log.setDebug(state.config.debug);
    return state.config;
  };

  /** 设置卡片「恢复默认」：用空补丁 + 空当前值回到 DEFAULTS 并写盘。 */
  const resetConfig = () => {
    state.config = saveConfig({}, {}, log);
    log.setDebug(state.config.debug);
    return state.config;
  };

  const completions = createCompletionLedger();
  let disposeWatchers = () => {};
  try {
    disposeWatchers = installWatchers({
      ctx,
      getConfig: () => state.config,
      text,
      ledger: completions,
      notify: (notice) => {
        Promise.resolve(notifier.notify(notice)).catch((e) => log.warn(`发送提醒失败: ${e?.message ?? e}`));
      },
      log,
    });
  } catch (e) {
    log.warn(`订阅事件失败，提醒功能降级: ${e?.message ?? e}`);
  }

  const health = () => {
    const config = state.config;
    return {
      ok: aumid.state !== 'failed',
      version,
      platform: process.platform,
      configPath: configPath(),
      aumid: { value: aumid.notifierAumid, state: aumid.state, detail: aumid.detail },
      focus: { launch: LAUNCH, state: focus.state, available: focus.available() },
      config,
      stats: notifier.stats(),
    };
  };

  // 路由必须在 webServer 就绪后再注册：插件先于 web-app 装配时 ctx.get('webServer') 还是空的。
  let disposeRoutes = () => {};
  const bindRoutes = (scope, webServer) => {
    try {
      disposeRoutes = registerRoutes(
        scope ?? ctx,
        {
          getConfig: () => state.config,
          patchConfig,
          resetConfig,
          completions,
          notifier,
          aumid,
          focus,
          log,
          health,
          strings: text,
        },
        webServer,
      );
    } catch (e) {
      log.warn(`注册路由失败: ${e?.message ?? e}`);
    }
  };
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (scope) => {
        bindRoutes(scope, scope?.webServer);
        if (typeof scope?.effect === 'function') {
          scope.effect(() => () => {
            try {
              disposeRoutes();
            } catch {
              /* 已卸载 */
            }
          });
        }
      });
    } catch (e) {
      log.warn(`等待 webServer 失败，改为立即注册: ${e?.message ?? e}`);
      bindRoutes();
    }
  } else {
    bindRoutes();
  }

  // 注册 AUMID（一次，失败则退回 PowerShell 身份继续能发 toast）。
  aumid.ensure().catch((e) => log.warn(`AUMID 注册异常: ${e?.message ?? e}`));
  // 注册点击跳转协议（一次，失败则 toast 仍能弹、只是点不开窗口）。
  focus.ensure().catch((e) => log.warn(`点击跳转注册异常: ${e?.message ?? e}`));

  log.info(`已加载 v${version}（平台 ${process.platform}，等待确认 ${state.config.waiting ? '开' : '关'}）`);

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      try {
        disposeWatchers();
      } catch {
        /* 已卸载 */
      }
      try {
        disposeRoutes();
      } catch {
        /* 已卸载 */
      }
    });
  }
}
