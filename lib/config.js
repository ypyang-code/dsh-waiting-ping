// dsh-waiting-ping — 配置：默认值 + 入口 config + 用户文件（%DSH_HOME%/dsh-waiting-ping.json）三层合并。
// 不用 schemastery：本插件不注册 settings 服务，设置面板由 client 半身直接读写这里（见 lib/routes.js）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULTS = Object.freeze({
  /** 总开关 */
  enabled: true,
  /** 需要你确认（审批）时提醒 */
  waiting: true,
  /** 一轮任务完成时提醒 */
  done: true,
  /** 一轮任务失败时提醒 */
  error: true,
  /** toast 带提示音（关闭后仅静默横幅） */
  sound: true,
  /** 点通知时把 DSH 窗口切到前台（HKCU 协议 + 窗口激活脚本） */
  clickToFocus: true,
  /** 勿扰时段 */
  quietHoursEnabled: false,
  quietStart: '22:00',
  quietEnd: '08:30',
  /** 等待输入的提醒不受勿扰时段限制 */
  quietExceptWaiting: true,
  /** 审批未处理时的重复提醒间隔（秒，最小 15） */
  repeatWaitingSeconds: 60,
  /** 重复提醒次数（0 = 只提醒一次；默认 1 更符合"不打扰"） */
  repeatWaitingTimes: 1,
  /** 同一条提醒的最小间隔（秒），用于压掉事件抖动 */
  minIntervalSeconds: 3,
  /** 标题/正文最大长度（系统 toast 会截断长文本） */
  titleMax: 40,
  bodyMax: 140,
  debug: false,
});

const NUMERIC = {
  repeatWaitingSeconds: [15, 3600],
  repeatWaitingTimes: [0, 10],
  minIntervalSeconds: [0, 120],
  titleMax: [10, 64],
  bodyMax: [20, 300],
};

const BOOLEAN = [
  'enabled',
  'waiting',
  'done',
  'error',
  'sound',
  'clickToFocus',
  'quietHoursEnabled',
  'quietExceptWaiting',
  'debug',
];

const TIME = ['quietStart', 'quietEnd'];

export function configPath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'dsh-waiting-ping.json');
}

function clampInt(value, [min, max], fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeTime(value, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return fallback;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** 只保留已知字段并夹取范围：用户手改坏了也不会让提醒彻底失效。 */
export function normalizeConfig(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = { ...DEFAULTS };
  for (const key of BOOLEAN) {
    if (src[key] !== undefined) out[key] = Boolean(src[key]);
  }
  for (const [key, range] of Object.entries(NUMERIC)) {
    if (src[key] !== undefined) out[key] = clampInt(src[key], range, DEFAULTS[key]);
  }
  for (const key of TIME) {
    if (src[key] !== undefined) out[key] = normalizeTime(src[key], DEFAULTS[key]);
  }
  return out;
}

function readUserConfig(log) {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    if (e && e.code !== 'ENOENT') log?.warn(`读取配置文件失败: ${e.message}`);
    return {};
  }
}

export function loadConfig(entryConfig, log) {
  const entry = entryConfig && typeof entryConfig === 'object' ? entryConfig : {};
  return normalizeConfig({ ...entry, ...readUserConfig(log) });
}

export function saveConfig(patch, current, log) {
  const next = normalizeConfig({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
  try {
    const file = configPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch (e) {
    log?.warn(`写入配置文件失败: ${e.message}`);
  }
  return next;
}

/** 卸载清理：删掉用户配置文件（失败静默，删不掉也不影响卸载）。 */
export function removeConfigFile(log) {
  try {
    fs.rmSync(configPath(), { force: true });
    return true;
  } catch (e) {
    log?.warn(`删除配置文件失败: ${e.message}`);
    return false;
  }
}

function toMinutes(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ''));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** 当前是否处于勿扰时段（支持跨午夜）。等待输入的提醒默认豁免。 */
export function inQuietHours(config, kind, now = new Date()) {
  if (!config.quietHoursEnabled) return false;
  if (kind === 'waiting' && config.quietExceptWaiting) return false;
  const start = toMinutes(config.quietStart);
  const end = toMinutes(config.quietEnd);
  if (start === null || end === null || start === end) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  return start < end ? current >= start && current < end : current >= start || current < end;
}
