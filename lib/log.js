// dsh-waiting-ping — 极简日志。默认只输出 warn/error，debug 打开后输出全部。
export function createLogger(enabled) {
  const flag = { on: Boolean(enabled) }
  const line = (level, args) => {
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
    try {
      fn('[waiting-ping]', ...args)
    } catch {
      /* 控制台不可用时静默 */
    }
  }
  return {
    setDebug(v) {
      flag.on = Boolean(v)
    },
    debug(...args) {
      if (flag.on) line('debug', args)
    },
    info(...args) {
      if (flag.on) line('info', args)
    },
    warn(...args) {
      line('warn', args)
    },
    error(...args) {
      line('error', args)
    },
  }
}
