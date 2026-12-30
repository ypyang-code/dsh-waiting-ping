// dsh-waiting-ping — 文案单源。
//
// 所有可见文本只在这里出现一次：Host 用它们发 toast，Client 通过 /waiting-ping/health
// 取同一份卡片文案。这样避免"三处各写一份中英判断"的漂移，也保证切语言只有一处要改。
function detectLocale() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || '';
  } catch {
    return '';
  }
}

export function isChinese(locale = detectLocale()) {
  return /^zh/i.test(String(locale));
}

const PACKS = {
  zh: {
    card: {
      title: '桌面提醒',
      desc: '需要你确认、需要你回答，或一轮任务结束时，弹一条 Windows 系统通知（离开窗口也能看到）。',
      enabled: '启用桌面提醒',
      waiting: '需要我确认时提醒',
      done: '任务完成时提醒',
      error: '任务失败时提醒',
      sound: '带提示音',
      clickToFocus: '点通知时切回 DSH 窗口',
      quiet: '勿扰时段',
      quietFrom: '从',
      quietTo: '到',
      quietExcept: '等待输入不受勿扰限制',
      test: '发送测试通知',
      testing: '发送中…',
      testWaiting: '等待',
      testDone: '完成',
      testError: '失败',
      testAll: '全部试一遍',
      reset: '恢复默认',
      resetting: '恢复中…',
      copyDiag: '复制诊断信息',
      copied: '已复制',
      copyFailed: '复制失败',
      aumidOk: '系统通知身份已注册（能弹横幅）',
      aumidFailed: '系统通知身份未注册成功：通知可能只进通知中心',
      aumidPending: '正在注册系统通知身份…',
      saveFailed: '保存失败',
    },
    waiting: {
      title: 'DSH 在等你确认',
      body: '有一个操作需要你批准，点开 DSH 处理。',
      bodyTool: (tool) => `工具 ${tool} 需要你批准。`,
    },
    repeat: (n) => `还在等你确认（第 ${n} 次提醒）`,
    open: '打开 DSH',
    done: {
      title: 'DSH 任务完成',
      body: '这一轮已经跑完，可以回来查看了。',
      bodySession: (title) => `「${title}」跑完了。`,
    },
    error: {
      title: 'DSH 任务失败',
      body: '这一轮以错误结束，可以回来看看。',
      bodySession: (title) => `${title} · 这一轮以错误结束。`,
    },
    question: {
      title: 'DSH 在等你回答',
      body: '有一个问题需要你回答，点开 DSH 处理。',
    },
    // 测试按钮用的示例文案（真实事件里会带工具名/会话名）。
    sample: {
      waiting: { title: 'DSH 在等你确认', body: '工具 bash 请求执行：删除 3 个临时文件' },
      done: { title: 'DSH 任务完成', body: '「接入桌面提醒」跑完了。' },
      error: { title: 'DSH 任务失败', body: '这一轮以错误结束，可以回来看看。' },
    },
  },
  en: {
    card: {
      title: 'Desktop reminders',
      desc: 'Show a Windows notification when DSH needs your approval, asks a question, or a turn finishes — visible even when you are in another app.',
      enabled: 'Enable desktop reminders',
      waiting: 'Remind me when approval is needed',
      done: 'Remind me when a turn finishes',
      error: 'Remind me when a turn fails',
      sound: 'Play a sound',
      clickToFocus: 'Clicking a notification brings DSH back',
      quiet: 'Quiet hours',
      quietFrom: 'From',
      quietTo: 'to',
      quietExcept: 'Waiting input ignores quiet hours',
      test: 'Send test notification',
      testing: 'Sending…',
      testWaiting: 'Waiting',
      testDone: 'Done',
      testError: 'Failed',
      testAll: 'Try all',
      reset: 'Reset to defaults',
      resetting: 'Resetting…',
      copyDiag: 'Copy diagnostics',
      copied: 'Copied',
      copyFailed: 'Copy failed',
      aumidOk: 'Notification identity registered (banners can appear)',
      aumidFailed: 'Notification identity not registered: notices may go to Action Center only',
      aumidPending: 'Registering the notification identity…',
      saveFailed: 'Could not save',
    },
    waiting: {
      title: 'DSH needs your approval',
      body: 'An action is waiting for your approval. Open DSH to handle it.',
      bodyTool: (tool) => `Tool ${tool} needs your approval.`,
    },
    repeat: (n) => `Still waiting for your approval (reminder ${n})`,
    open: 'Open DSH',
    done: {
      title: 'DSH turn finished',
      body: 'The turn is done and can be reviewed.',
      bodySession: (title) => `"${title}" finished.`,
    },
    error: {
      title: 'DSH turn failed',
      body: 'The turn ended with an error.',
      bodySession: (title) => `${title} · the turn ended with an error.`,
    },
    question: {
      title: 'DSH has a question',
      body: 'A question is waiting for your answer in DSH.',
    },
    sample: {
      waiting: { title: 'DSH needs your approval', body: 'Tool bash wants to run: delete 3 temp files' },
      done: { title: 'DSH turn finished', body: '"Desktop reminders" finished.' },
      error: { title: 'DSH turn failed', body: 'The turn ended with an error.' },
    },
  },
};

/** 当前语言包；locale 可显式传入（测试用）。 */
export function strings(locale) {
  return isChinese(locale) ? PACKS.zh : PACKS.en;
}

/** 客户端只需要卡片那一份可序列化的字符串。 */
export function cardStrings(locale) {
  return strings(locale).card;
}
