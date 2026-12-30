/**
 * dsh-waiting-ping — Client half.
 *
 * 1. 设置卡片：注册到「设置 → 通用 → 通知」的列表槽位（开关 / 勿扰时段 / 测试按钮）。
 *    配置与所有可见文案都来自 Host（/health 里带 text），本文件不含任何写死的界面文案。
 * 2. 等你回答：Host 侧没有稳定的"等待提问"事件，本半身观察 pendingInteraction，
 *    首次出现时 POST /waiting-ping/notify（只报类型，正文由 Host 生成）。
 * 3. 在场信号：页面可见且聚焦、或你正在敲键盘/点鼠标时上报 /presence，Host 据此跳过提醒。
 *
 * 没有轮询：状态表变化走 uiSession.sessionStatus.subscribe，其余全部事件驱动。
 */
window.__ModuleLoader__.load({
  id: 'dsh-waiting-ping',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;

    const PATH = {
      config: '/waiting-ping/config',
      test: '/waiting-ping/test',
      presence: '/waiting-ping/presence',
      health: '/waiting-ping/health',
      notify: '/waiting-ping/notify',
      reset: '/waiting-ping/reset',
    };
    const PRESENCE_THROTTLE_MS = 10_000;

    async function requestJson(path, init) {
      const response = await fetch(path, {
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        ...init,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body && body.error ? body.error : `HTTP ${response.status}`);
      return body;
    }

    /** 设置卡片「复制诊断信息」和 window.__dshWaitingPing.diag() 共用。 */
    async function buildDiagnostics() {
      const health = await requestJson(PATH.health);
      return {
        version: health.version,
        platform: health.platform,
        aumid: health.aumid && health.aumid.state,
        focus: health.focus ? { registered: Boolean(health.focus.available), state: health.focus.state } : null,
        configPath: health.configPath,
        stats: health.stats,
        present: health.present,
      };
    }

    const ROW = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '6px 0',
      fontSize: '13px',
    };
    const LABEL = { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', flex: '1 1 auto' };
    const INPUT = { accentColor: 'currentColor', width: '16px', height: '16px', cursor: 'pointer' };
    const TIME = {
      width: '76px',
      padding: '2px 6px',
      fontSize: '12px',
      borderRadius: '6px',
      border: '1px solid rgba(127,127,127,.35)',
      background: 'transparent',
      color: 'inherit',
    };
    const BUTTON = {
      padding: '5px 12px',
      fontSize: '12px',
      borderRadius: '8px',
      border: '1px solid rgba(127,127,127,.35)',
      background: 'rgba(127,127,127,.12)',
      color: 'inherit',
      cursor: 'pointer',
    };

    function Toggle(props) {
      return h(
        'label',
        { style: LABEL },
        h('input', {
          type: 'checkbox',
          checked: Boolean(props.checked),
          disabled: Boolean(props.disabled),
          onChange: (event) => props.onChange(event.target.checked),
          style: INPUT,
        }),
        h('span', null, props.label),
      );
    }

    function SettingsCard() {
      const [config, setConfig] = React.useState(null);
      const [text, setText] = React.useState(null);
      const [aumidState, setAumidState] = React.useState('pending');
      const [error, setError] = React.useState('');
      const [busyAction, setBusyAction] = React.useState('');
      const [version, setVersion] = React.useState('');
      const [notice, setNotice] = React.useState('');

      React.useEffect(() => {
        let alive = true;
        Promise.all([
          requestJson(PATH.config),
          requestJson(PATH.health),
        ])
          .then(([configBody, health]) => {
            if (!alive) return;
            if (configBody && configBody.config) setConfig(configBody.config);
            if (health && health.text) setText(health.text);
            setAumidState((health && health.aumid && health.aumid.state) || 'pending');
            if (health && typeof health.version === 'string') setVersion(health.version);
          })
          .catch((e) => alive && setError(String(e.message || e)));
        return () => {
          alive = false;
        };
      }, []);

      const update = React.useCallback((patch) => {
        setConfig((current) => (current ? { ...current, ...patch } : current));
        requestJson(PATH.config, { method: 'POST', body: JSON.stringify(patch) })
          .then((body) => {
            if (body && body.config) setConfig(body.config);
            setError('');
          })
          .catch((e) => setError(String(e.message || e)));
      }, []);

      const runTest = (action) => {
        setBusyAction(action);
        const payload = action === 'all' ? { all: true } : { kind: action };
        // 多种类型由 Host 串行发送（连发会被 Windows 合并成一条）；单类只发一条。
        requestJson(PATH.test, { method: 'POST', body: JSON.stringify(payload) })
          .then(() => {
            setError('');
            setNotice('');
          })
          .catch((e) => setError(String(e.message || e)))
          .finally(() => setBusyAction(''));
      };

      const resetAll = () => {
        setBusyAction('reset');
        requestJson(PATH.reset, { method: 'POST', body: '{}' })
          .then((body) => {
            if (body && body.config) setConfig(body.config);
            setError('');
          })
          .catch((e) => setError(String(e.message || e)))
          .finally(() => setBusyAction(''));
      };

      const copyDiag = () => {
        buildDiagnostics()
          .then((diag) => {
            const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
            if (!clipboard || typeof clipboard.writeText !== 'function') throw new Error(text.copyFailed);
            return clipboard.writeText(JSON.stringify(diag, null, 2)).then(() => {
              setError('');
              setNotice(text.copied);
            });
          })
          .catch((e) => setError(String(e.message || e)));
      };

      if (!config || !text) {
        return h('div', { style: { fontSize: '13px', padding: '4px 0', opacity: 0.7 } }, error || '…');
      }

      const busy = busyAction !== '';
      const aumidHint =
        aumidState === 'ok' ? text.aumidOk : aumidState === 'failed' ? text.aumidFailed : text.aumidPending;
      const off = !config.enabled;

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
        h(
          'div',
          { style: { fontWeight: 600, fontSize: '13px', display: 'flex', alignItems: 'baseline', gap: '6px' } },
          text.title,
          version ? h('span', { style: { fontSize: '11px', fontWeight: 400, opacity: 0.55 } }, `v${version}`) : null,
        ),
        h('div', { style: { fontSize: '12px', opacity: 0.7, lineHeight: 1.5 } }, text.desc),
        h('div', { style: ROW }, h(Toggle, { label: text.enabled, checked: config.enabled, onChange: (v) => update({ enabled: v }) })),
        h('div', { style: ROW }, h(Toggle, { label: text.waiting, checked: config.waiting, disabled: off, onChange: (v) => update({ waiting: v }) })),
        h('div', { style: ROW }, h(Toggle, { label: text.done, checked: config.done, disabled: off, onChange: (v) => update({ done: v }) })),
        h('div', { style: ROW }, h(Toggle, { label: text.error, checked: config.error, disabled: off, onChange: (v) => update({ error: v }) })),
        h('div', { style: ROW }, h(Toggle, { label: text.sound, checked: config.sound, disabled: off, onChange: (v) => update({ sound: v }) })),
        h('div', { style: ROW }, h(Toggle, { label: text.clickToFocus, checked: config.clickToFocus, disabled: off, onChange: (v) => update({ clickToFocus: v }) })),
        h(
          'div',
          { style: ROW },
          h(Toggle, { label: text.quiet, checked: config.quietHoursEnabled, disabled: off, onChange: (v) => update({ quietHoursEnabled: v }) }),
          h(
            'span',
            { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', opacity: config.quietHoursEnabled ? 1 : 0.5 } },
            text.quietFrom,
            h('input', {
              type: 'time',
              value: config.quietStart,
              style: TIME,
              disabled: off || !config.quietHoursEnabled,
              onChange: (event) => update({ quietStart: event.target.value }),
            }),
            text.quietTo,
            h('input', {
              type: 'time',
              value: config.quietEnd,
              style: TIME,
              disabled: off || !config.quietHoursEnabled,
              onChange: (event) => update({ quietEnd: event.target.value }),
            }),
          ),
        ),
        h(
          'div',
          { style: ROW },
          h(Toggle, {
            label: text.quietExcept,
            checked: config.quietExceptWaiting,
            disabled: off || !config.quietHoursEnabled,
            onChange: (v) => update({ quietExceptWaiting: v }),
          }),
        ),
        h(
          'div',
          { style: { ...ROW, justifyContent: 'flex-start', gap: '8px', flexWrap: 'wrap' } },
          h('button', { type: 'button', style: BUTTON, disabled: busy, onClick: () => runTest('waiting') }, busyAction === 'waiting' ? text.testing : text.testWaiting),
          h('button', { type: 'button', style: BUTTON, disabled: busy, onClick: () => runTest('done') }, busyAction === 'done' ? text.testing : text.testDone),
          h('button', { type: 'button', style: BUTTON, disabled: busy, onClick: () => runTest('error') }, busyAction === 'error' ? text.testing : text.testError),
          h('button', { type: 'button', style: BUTTON, disabled: busy, onClick: () => runTest('all') }, busyAction === 'all' ? text.testing : text.testAll),
          h('span', { style: { fontSize: '11px', opacity: 0.65 } }, aumidHint),
        ),
        h(
          'div',
          { style: { ...ROW, justifyContent: 'flex-start', gap: '8px', flexWrap: 'wrap' } },
          h('button', { type: 'button', style: BUTTON, disabled: busy, onClick: resetAll }, busyAction === 'reset' ? text.resetting : text.reset),
          h('button', { type: 'button', style: BUTTON, onClick: copyDiag }, text.copyDiag),
          notice ? h('span', { style: { fontSize: '11px', opacity: 0.75 } }, notice) : null,
        ),
        error ? h('div', { style: { fontSize: '12px', color: '#e5534b' } }, `${text.saveFailed}: ${error}`) : null,
      );
    }

    // 审批由 Host 侧负责（approval 事件），这里只认「提问/其它等待」，否则同一件事会弹两条。
    const isApproval = (pending) => {
      if (!pending || typeof pending !== 'object') return true;
      if (pending.kind === 'approval') return true;
      if (pending.request !== undefined || pending.toolName !== undefined) return true;
      const name = pending.constructor && pending.constructor.name;
      return typeof name === 'string' && /Approval/.test(name);
    };

    // 状态表是 Map 形状；不同版本可能以 forEach / entries 暴露，逐个兜底。
    const eachEntry = (snapshot, visit) => {
      if (!snapshot || typeof snapshot !== 'object') return;
      if (typeof snapshot.forEach === 'function') {
        snapshot.forEach((entry, id) => visit(entry, id));
        return;
      }
      for (const id of Object.keys(snapshot)) visit(snapshot[id], id);
    };

    function apply(ctx) {
      const disposers = [];

      // 1) 设置卡片（槽位不存在时静默跳过，不影响转发功能）。
      try {
        if (ctx.slots && typeof ctx.slots.inject === 'function') {
          ctx.slots.inject('settings.general.group.notifications.item', () =>
            ctx.slots.register(
              {
                name: 'settings.general.group.notifications.item',
                id: 'dsh-waiting-ping',
                order: 20,
                label: 'Desktop reminders',
              },
              SettingsCard,
            ),
          );
        }
      } catch (e) {
        console.warn('[waiting-ping] 设置卡片注册失败:', e);
      }

      // 2) "等你回答问题" 转发：每个 pendingInteraction 只转发一次。
      const relayed = new Map(); // key -> timestamp
      const unreadSeen = new Map(); // sessionId -> 上次看到的 completionUnread（只用于找上升沿）

      const tick = () => {
        const status = ctx.uiSession && ctx.uiSession.sessionStatus;
        if (!status || typeof status.getSnapshot !== 'function') return;
        let snapshot;
        try {
          snapshot = status.getSnapshot();
        } catch {
          return;
        }

        const seen = new Set();
        eachEntry(snapshot, (entry, id) => {
          const pending = entry && entry.pendingInteraction;
          if (!pending || isApproval(pending)) return;
          const key = String(pending.key || `${id}:question`);
          seen.add(key);
          if (relayed.has(key)) return;
          relayed.set(key, Date.now());
          requestJson(PATH.notify, {
            method: 'POST',
            body: JSON.stringify({ kind: 'question', key: `question:${key}`, session: String(id) }),
          }).catch((e) => console.warn('[waiting-ping] 转发失败:', e));
        });

        for (const key of Array.from(relayed.keys())) {
          if (!seen.has(key)) relayed.delete(key);
        }

        // 3) 漏报补报：只看 completionUnread 的上升沿（初始快照只记基线，不补弹）。
        //    Host 用账本裁决：正常弹过的、你在看的、Goal 中间轮、子代理完成、被取消的轮次都会被拒。
        eachEntry(snapshot, (entry, id) => {
          const sessionId = String(id);
          const unread = Boolean(entry && entry.completionUnread);
          const before = unreadSeen.get(sessionId);
          unreadSeen.set(sessionId, unread);
          if (before !== false || unread !== true) return;
          requestJson(PATH.notify, {
            method: 'POST',
            body: JSON.stringify({
              kind: entry && entry.completionFailed ? 'error' : 'done',
              compensate: true,
              session: sessionId,
              key: `unread:${sessionId}:${Date.now()}`,
            }),
          }).catch((e) => console.warn('[waiting-ping] 补报失败:', e));
        });
      };

      // 状态表变化才推一次（订阅是唯一驱动，没有定时器）。
      try {
        const status = ctx.uiSession && ctx.uiSession.sessionStatus;
        if (status && typeof status.subscribe === 'function') {
          const unsubscribe = status.subscribe(() => tick());
          if (typeof unsubscribe === 'function') disposers.push(unsubscribe);
        }
      } catch {
        /* 订阅不可用时静默 */
      }
      tick();

      // 3) 在场信号：只在"可见 + 聚焦 + 有输入"时上报，Host 用 2 分钟窗口判断你在不在。
      let lastReportAt = 0;
      const reportPresence = () => {
        try {
          if (typeof document === 'undefined' || document.visibilityState === 'hidden') return;
          if (typeof document.hasFocus === 'function' && !document.hasFocus()) return;
          const now = Date.now();
          if (now - lastReportAt < PRESENCE_THROTTLE_MS) return;
          lastReportAt = now;
          requestJson(PATH.presence, { method: 'POST', body: JSON.stringify({ visible: true }) }).catch(() => {});
        } catch {
          /* 上报失败不影响任何本地功能 */
        }
      };
      const listen = (target, type, handler, options) => {
        try {
          target.addEventListener(type, handler, options);
          disposers.push(() => target.removeEventListener(type, handler, options));
        } catch {
          /* 环境不支持则跳过 */
        }
      };
      if (typeof window !== 'undefined') {
        listen(window, 'focus', reportPresence);
        listen(window, 'visibilitychange', reportPresence);
        listen(window, 'pointerdown', reportPresence, { passive: true });
        listen(window, 'keydown', reportPresence);
        listen(window, 'wheel', reportPresence, { passive: true });
      }
      reportPresence();

      window.__dshWaitingPing = {
        tick: () => tick(),
        test: (kind) =>
          requestJson(PATH.test, { method: 'POST', body: JSON.stringify(kind ? { kind } : { all: true }) }),
        config: () => requestJson(PATH.config),
        health: () => requestJson(PATH.health),
        diag: () => buildDiagnostics(),
      };

      return () => {
        for (const dispose of disposers) {
          try {
            dispose();
          } catch {
            /* 已卸载 */
          }
        }
      };
    }

    return {
      // uiSession.sessionStatus 是 rc.5 起的独立注入名：只写 'uiSession' 会被
      // Cordis 拒绝（cannot get property "uiSession.sessionStatus" without inject）。
      inject: ['slots', 'uiSession', 'uiSession.sessionStatus'],
      apply,
    };
  },
});
