// dsh-waiting-ping — 本机 HTTP 路由：设置面板读写配置、测试按钮、client 半身上报"等你回答"与"我在看"。
// 全部走宿主 webServer（同源相对路径），不监听新端口。
//
// /waiting-ping/notify 只接受"提醒类型"，标题正文一律由 Host 用自己的语言包生成：
// 页面既刷不出自定义文案，也无法借这个口子发任意 toast。
import { inQuietHours, removeConfigFile } from './config.js';
import { isPresent, markPresent } from './presence.js';

const MAX_BODY = 8 * 1024;
const TEST_GAP_MS = 1400;
const NOTICE_KINDS = new Set(['waiting', 'done', 'error', 'question']);

function sendJson(res, status, body) {
  try {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  } catch {
    /* 客户端已断开 */
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === 'object' ? parsed : {};
}

function query(req) {
  try {
    return new URL(req.url ?? '/', 'http://localhost').searchParams;
  } catch {
    return new URLSearchParams();
  }
}

function isPost(req) {
  return (req.method ?? 'GET').toUpperCase() === 'POST';
}

function clip(value, max = 120) {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 测试按钮用的示例文案 + 提醒类型：question 复用等待语义。 */
function sampleFor(kind, text) {
  if (kind === 'question') return { noticeKind: 'waiting', ...text.question };
  if (kind === 'waiting' || kind === 'done' || kind === 'error') return { noticeKind: kind, ...text.sample[kind] };
  return { noticeKind: 'waiting', ...text.sample.waiting };
}

export function registerRoutes(ctx, runtime, explicitWebServer) {
  const webServer =
    explicitWebServer ?? (typeof ctx?.get === 'function' ? ctx.get('webServer') : null);
  if (!webServer || typeof webServer.register !== 'function') {
    runtime.log.warn('webServer 不可用：设置面板、测试按钮与"等你回答"转发将跳过');
    return () => {};
  }

  const text = runtime.strings;
  const unregisters = [];
  const register = (path, handler) => {
    try {
      // auth: anonymous —— 设置卡片/页面的同源 fetch 不带宿主凭据，具名路由会被挡成 404。
      const off = webServer.register({ kind: 'exact', path, auth: 'anonymous', handler });
      if (typeof off === 'function') unregisters.push(off);
    } catch (e) {
      runtime.log.warn(`注册路由 ${path} 失败: ${e?.message ?? e}`);
    }
  };

  register('/waiting-ping/health', (req, res) => {
    sendJson(res, 200, { ...runtime.health(), text: text.card, present: isPresent() });
  });

  register('/waiting-ping/config', async (req, res) => {
    if (!isPost(req)) {
      sendJson(res, 200, { ok: true, config: runtime.getConfig() });
      return;
    }
    try {
      const patch = await readJsonBody(req);
      const next = runtime.patchConfig(patch);
      sendJson(res, 200, { ok: true, config: next });
    } catch (e) {
      sendJson(res, 400, { ok: false, error: String(e?.message ?? e) });
    }
  });

  // 设置卡片「恢复默认」：一键回到 DEFAULTS（包括勿扰时段等所有项）。
  register('/waiting-ping/reset', (req, res) => {
    if (!isPost(req)) {
      sendJson(res, 405, { ok: false, error: 'POST only' });
      return;
    }
    try {
      sendJson(res, 200, { ok: true, config: runtime.resetConfig() });
    } catch (e) {
      sendJson(res, 500, { ok: false, error: String(e?.message ?? e) });
    }
  });

  register('/waiting-ping/test', async (req, res) => {
    try {
      const body = isPost(req) ? await readJsonBody(req) : {};
      const requested = query(req).get('kind') ?? body.kind;
      const kinds = body.all === true ? ['waiting', 'done', 'error'] : NOTICE_KINDS.has(requested) ? [requested] : ['waiting'];
      const results = [];
      for (const kind of kinds) {
        const { noticeKind, title, body: message } = sampleFor(String(kind), text);
        // force：测试按钮要的就是"立刻响一下"，跳过去重与熔断。
        // eslint-disable-next-line no-await-in-loop
        results.push(await runtime.notifier.notify({ kind: noticeKind, title, body: message, key: `test:${kind}`, force: true }));
        if (kinds.length > 1) {
          // eslint-disable-next-line no-await-in-loop
          await sleep(TEST_GAP_MS);
        }
      }
      const quiet = kinds.some((kind) => inQuietHours(runtime.getConfig(), kind === 'question' ? 'waiting' : kind));
      sendJson(res, 200, { ok: results.some((r) => r?.ok), kinds, quietHours: quiet ? 'quiet-hours' : null, results });
    } catch (e) {
      sendJson(res, 500, { ok: false, error: String(e?.message ?? e) });
    }
  });

  // client 半身转发："等你回答问题"（Host 侧没有稳定事件）+ 其它需要提醒的观察结果。
  register('/waiting-ping/notify', async (req, res) => {
    try {
      const body = await readJsonBody(req);
      const kind = NOTICE_KINDS.has(body.kind) ? body.kind : 'waiting';
      // 漏报补报：client 在 sessionStatus 里看到 completionUnread 上升沿，来问 Host 账本
      // 这一轮是否已经处理过。Host 处理过（弹了 / 你在看 / Goal 中间轮 / 子代理 / 取消）→ 拒绝；
      // 只有 Host 完全没见过的完成才放行，且同一窗口内只放行一次（多客户端并发也绝不双弹）。
      if (body.compensate === true && (kind === 'done' || kind === 'error')) {
        const sessionId = clip(body.session) || '';
        const ledger = runtime.completions;
        const claim =
          sessionId && ledger && typeof ledger.claimCompensation === 'function'
            ? ledger.claimCompensation(sessionId, kind)
            : { allowed: false, reason: 'no-ledger' };
        if (!claim.allowed) {
          sendJson(res, 200, { ok: false, skipped: claim.reason });
          return;
        }
        const pack = kind === 'done' ? text.done : text.error;
        const result = await runtime.notifier.notify({
          kind,
          title: pack.title,
          body: claim.title ? pack.bodySession(claim.title) : pack.body,
          key: clip(body.key) || `unread:${sessionId}:${Date.now()}`,
          session: sessionId,
        });
        sendJson(res, 200, { ok: Boolean(result?.ok), compensated: true, result });
        return;
      }
      const notice = sampleFor(kind, text);
      const result = await runtime.notifier.notify({
        kind: notice.noticeKind,
        title: notice.title,
        body: notice.body,
        key: clip(body.key),
        session: clip(body.session),
      });
      sendJson(res, 200, { ok: Boolean(result?.ok), result });
    } catch (e) {
      sendJson(res, 400, { ok: false, error: String(e?.message ?? e) });
    }
  });

  // client 在"页面可见且聚焦"时上报（focus / visibilitychange / 键鼠输入），用于在场门控。
  register('/waiting-ping/presence', async (req, res) => {
    try {
      if (isPost(req)) {
        const body = await readJsonBody(req);
        if (body.visible !== false) markPresent();
      }
      sendJson(res, 200, { ok: true, present: isPresent() });
    } catch (e) {
      sendJson(res, 400, { ok: false, error: String(e?.message ?? e) });
    }
  });

  // 卸载清理：删开始菜单快捷方式、AUMID 标记、用户配置。幂等，删不掉也返回原因。
  register('/waiting-ping/uninstall', async (req, res) => {
    if (!isPost(req)) {
      sendJson(res, 405, { ok: false, error: 'POST only' });
      return;
    }
    try {
      const shortcut = await runtime.aumid.remove();
      const protocol = await runtime.focus.remove();
      const configRemoved = removeConfigFile(runtime.log);
      sendJson(res, 200, { ok: Boolean(shortcut?.ok) && Boolean(protocol?.ok), shortcut, protocol, configRemoved });
    } catch (e) {
      sendJson(res, 500, { ok: false, error: String(e?.message ?? e) });
    }
  });

  return () => {
    for (const off of unregisters) {
      try {
        off();
      } catch {
        /* 已卸载 */
      }
    }
  };
}
