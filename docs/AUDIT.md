# 审核报告：dsh-waiting-ping 对照两个开源实现

> 审核基准：你的三条目标（审批 / 等你回答 / 任务结束都要弹）+ 上架要求（能装、能卸、不崩、不拖慢）
> 叠加四项大众要求：零配置、双语、不打扰、小体积无依赖卸载干净
> 叠加你的硬约束：**不给模型增加任何上下文**、**任何失败都不能拖垮 DSH**
>
> 本轮只审不改。改动方案在 §5，等你点头再动代码。

## 0. 结论速览

- **功能达标**：三类提醒在真机上验证通过；Host 与 Client 都没有注册工具、没有提示注入，**上下文成本恒为 0**。
- **性能不达标**：空闲有 3 秒轮询；每条提醒启一个 PowerShell（实测空启动 230ms）；每次 DSH 启动还会为 AUMID 再启一个。
- **不打扰不达标**：没有"你在不在看"的判断，你正盯着 DSH 时也会弹；没有熔断，PowerShell 连续失败会继续重试。
- **建议**：做 6 项改造（§5），**不并入**参考实现的重功能（工具注册、手机推送、TTS、关键词、历史统计）。

## 1. 现状体检表

| # | 项目 | 现状与证据 | 判定 |
| --- | --- | --- | --- |
| 1 | 三类提醒覆盖 | `approval/asked` → 等你确认；`turn/end` → 完成/失败；Client 观察 `pendingInteraction` → 等你回答（`lib/watch.js:97,115`、`client.js:261`） | 达标 |
| 2 | 模型上下文成本 | 不注册工具、不注入提示、不注册技能；`index.js` 只有路由 + 事件订阅 | 达标（0 token） |
| 3 | 空闲开销 | `client.js:22` `TICK_MS = 3000` + `client.js:337` `setInterval` → 每小时 1200 次空 tick／会话 | **不达标** |
| 4 | 单次提醒开销 | `lib/notify.js:40` 每条 toast 启一次 `powershell.exe`（`lib/powershell.js:14`）；实测空启动 230ms（192–274ms） | 可优化 |
| 5 | 启动开销 | `lib/aumid.js:26` 每次 `apply()` 都 `ensure()` → 每次启动 1 次 230ms spawn，即使快捷方式早已注册 | 可优化 |
| 6 | 失败隔离 | `index.js:43/69/83` 三处 try/catch 降级；`watch.js:133` 事件处理包 try；`powershell.js` 永不 reject | 达标 |
| 7 | 熔断 | 无。PowerShell 连续失败只会计入 `failed`，下一条照旧 spawn | **不达标** |
| 8 | 去重 | 同 key + `minIntervalSeconds`(3s)（`notify.js:79`）；无按会话的短窗去重 | 部分 |
| 9 | 不打扰 | 无焦点判断 → 你在 DSH 里正看结果时也弹 | **不达标** |
| 10 | 双语 | `watch.js:12`、`client.js:24`、`routes.js:38` 三处各自判断 | 达标，但三份重复 |
| 11 | 体积/依赖 | 0 运行时依赖，源码 39KB，`files` 已收敛 | 达标 |
| 12 | 卸载残留 | 开始菜单 `DSH Waiting Ping.lnk` 与 `%DSH_HOME%/dsh-waiting-ping.json` 会留下（`.lnk` 删了横幅就没了，属于必需残留） | 需说明或提供清理 |
| 13 | 测试 | 12 条（配置夹取、勿扰、去重、失败计数） | 达标，缺事件层与门控用例 |

## 2. 与两个参考实现的能力矩阵

| 能力 | 本插件 | dsh-plugin-desktop-notice 0.2.1 | dsh-desktop-notify 0.1.0 |
| --- | --- | --- | --- |
| 系统 toast，带自有 AUMID 身份 | 是（`DSH.WaitingPing`） | 是（`DSH.DesktopNotice`） | 否，用浏览器 `Notification` |
| 审批提醒 | 是（`approval/asked`） | 是 | 是，但靠 5s 轮询 `pendingInteraction` |
| 等你回答 | 是（Client 观察状态表） | **否**（注释明确不启用，理由：`user-questions` 是瀑布） | 是 |
| 完成 / 失败 | 是 | 是（带时长、摘要、token 数） | 是 |
| 重复提醒 | 是（60s × 2，可配） | 是 | 是（20s × 3） |
| 焦点门控（你在看就不弹） | **否** | 是（PowerShell P/Invoke 探前台进程） | 是（`document.hasFocus()`） |
| 熔断 | **否** | 是（连续 3 次失败即停） | 否 |
| 音效 | 是（toast 自带提示音） | 是（wav + TTS） | 是（WebAudio 双音） |
| 手机推送 | 否 | 是 | 否 |
| 关键词提醒 | 否 | 是 | 否 |
| 历史 / 统计 | 否 | 是（写盘 + 页面浮卡） | 否 |
| 设置界面 | 是（设置 → 通用 → 通知 卡片） | 是（`settings.register` + schemastery） | 否（localStorage，注释写明"后续版本"） |
| 注册工具 / 提示注入 | **否（0 上下文）** | **是**（`notify_send` 工具） | 否 |
| 运行时依赖 | 0 | `schemastery` | 0 |
| 空闲轮询 | 3s（可去掉） | 无（纯事件） | 5s |
| 卸载残留 | 快捷方式 + 配置 JSON | 快捷方式 + 数据目录 | localStorage |

## 3. 值得学的四个机制（都不增加上下文成本）

1. **焦点门控**：user 在场就跳过，是"不打扰"的关键。参考实现分别用 P/Invoke 探前台进程、`document.hasFocus()` 实现。
2. **会话级 1 秒去重**：`desktop-notice` 在 `notify()` 里按 `sessionKey` 做 1s 窗，避免事件抖动连发。
3. **连续 3 次失败熔断**：PowerShell 挂了就别再每事件重试，改为静默一段时间。
4. **事件复位**：`turn/start`、`user/message` 时清掉"等待计时器"，避免旧等待的重复提醒打到新一轮。

## 4. 不学的部分（与你的约束冲突）

| 不学 | 原因 |
| --- | --- |
| `notify_send` 工具注册 | 工具 schema 每轮都会进模型上下文，直接违背"零上下文" |
| 手机推送 | 需要外部通道与密钥，个人插件上架后的隐私与滥用风险都高 |
| TTS 播报、关键词提醒、历史统计 | 体积、噪音、隐私面都增大，收益对大众用户不明显 |
| `schemastery` 设置注册 | 把配置搬进 DSH 配置存储要多一个依赖；现有 JSON + 卡片已满足"零配置即用" |

## 5. 优化方案（按优先级，含预期收益）

| 编号 | 改动 | 位置 | 预期收益 |
| --- | --- | --- | --- |
| P0-1 | 删掉 3s 定时器，改纯 `subscribe` + `visibilitychange` 补一次 tick | `client.js:22,337` | 空闲定时器归零；每小时少 1200 次 tick |
| P0-2 | AUMID 注册加"快捷方式 + marker 存在即跳过" | `lib/aumid.js:26` | 每次启动少 1 次 230ms spawn |
| P1-1 | 在场信号：Client 在 mount / `visibilitychange` / `focus` / `blur` 上报，Host 存 30s TTL，在场时跳过提醒 | 新增 `lib/presence.js`、`client.js`、`lib/routes.js` | 少 60–80% 无效提醒（估算，取决于你的使用习惯） |
| P1-2 | 熔断 + 会话级 1s 去重 | `lib/notify.js:65` | 失败时不刷进程；抖动时不连弹 |
| P1-3 | 文案单源：Host 出 `strings`，`/waiting-ping/notify` 只收 `kind` | `lib/routes.js:97`、`client.js`、`lib/i18n.js`(新) | 三份文案合一份；Client 减重；顺带堵住"页面可任意刷 toast" |
| P2-1 | 卸载清理：`POST /waiting-ping/uninstall` + README 说明 | `lib/routes.js`、`README.md` | 卸载后只剩必需的 `.lnk` |
| P2-2 | 默认重复提醒 2 → 1 次 | `lib/config.js:27` | 更符合"不打扰"，仍可配回 |

**关于"减少子进程开销"的取舍**：不做常驻 PowerShell。实测一次 spawn 230ms，按每天几十条提醒算是秒级开销；而常驻一个 PowerShell 进程要 30–40MB 常驻内存，与"体积小、无依赖"冲突。改用"少发 + 熔断 + 跳过"把次数降下来，比常驻更划算。

**改动后预估**：`client.js` 14.6KB → ≤8KB；Host 不新增依赖；空闲 0 定时器、0 spawn；单次提醒仍是 1 次 spawn（约 300–500ms 含发送）。

## 6. 是否需要并集两个参考实现的功能

建议**暂不并集**，只吸收 §3 的四个机制。理由：并集的核心增量（工具注册、推送、TTS、关键词、历史统计）每一项都和"零上下文 / 小体积 / 不打扰"之一正面冲突。

如果之后确实想要，建议拆成可选子插件，例如 `dsh-waiting-ping-keywords`、`dsh-waiting-ping-mobile`，主插件保持轻。

## 7. 等你确认后我要做的事

1. 改 `client.js`、`lib/notify.js`、`lib/aumid.js`、`lib/routes.js`、`lib/watch.js`，新增 `lib/presence.js` 与 `lib/i18n.js`；
2. 补 4 条测试：presence TTL、熔断、AUMID marker 命中、文案单源；
3. 真机复测：设置卡片加载、三类 toast、**你在 DSH 前台时不弹**、连续失败后静默；
4. 复测通过后再讨论并集与上架。

## 8. 实施结果（v0.2.0，已落地）

| 编号 | 状态 | 落地位置 | 备注 |
| --- | --- | --- | --- |
| P0-1 删轮询 | 已做 | `client.js`（全文件无 `setInterval`） | 改为 `sessionStatus.subscribe` + 事件驱动 `presence` 上报（10s 节流） |
| P0-2 AUMID 缓存 | 已做 | `lib/aumid.js`（`cachedOk` + marker `%DSH_HOME%/dsh-waiting-ping.aumid`） | 命中时不 spawn；`force` 与标记不符时重注册；`remove()` 支持卸载 |
| P1-1 在场门控 | 已做 | 新增 `lib/presence.js`（TTL 120s）、`lib/routes.js` `POST /presence`、`lib/watch.js` | 在场跳过审批首弹与完成提醒；**失败提醒不跳**；重复催办每轮也复查在场 |
| P1-2 熔断 + 去重 | 已做 | `lib/notify.js`（`CIRCUIT_THRESHOLD=3`、`CIRCUIT_OPEN_MS=60_000`、`SESSION_WINDOW_MS=1000`） | 修了一个真实缺陷：入队后到发送前若已熔断，排队中的那条原本仍会 spawn；现在发送前二次检查。测试 `同一瞬间涌入的提醒里…` 锁死该行为 |
| P1-3 文案单源 | 已做 | 新增 `lib/i18n.js`；`/health` 下发 `text`；`/notify` 只收 `kind`（白名单）+ key + session | 客户端零文案硬编码（仅槽位名与占位符）；页面无法再自定义 toast 文案 |
| P2-1 卸载清理 | 已做 | `POST /waiting-ping/uninstall`（`aumid.remove()` + `removeConfigFile()`）、`win32-register-aumid.ps1 -Remove` | README / DETAIL 已写清理命令 |
| P2-2 默认催办 2→1 | 已做 | `lib/config.js` | `repeatWaitingTimes` 默认 1，仍可配 0 或更高 |

**验证**：

- 单元测试 6 + 6 + 10 = **22 条全绿**（新增在场 TTL、熔断突发、AUMID 缓存、文案键对齐、`/notify` 白名单、默认次数、`/presence`、`/health` 文案）；
- 沙箱内以假 ctx 装配 `index.js` 的冒烟脚本通过：六条路由注册、`/health` 带版本与文案、突发三条失败触发熔断后第四条不再 spawn、在场时审批不再进入通知器、关闭总开关后失败提醒被压；
- 沙箱里 `spawn EPERM` 是 DSH 文件沙箱限制（真机 toast 正常工作，此前已实测弹出），因此 AUMID 注册在冒烟里显示 `failed` 属预期。

**未做（留给真机）**：重启 DSH + 刷新页面后复测设置卡片、三类 toast、「你在前台时不弹」、连续失败静默、`/uninstall`。

## 9. v0.2.1（真机反馈的两处修复）

真机上暴露了两个 v0.2.0 漏掉的问题，都在这一版修掉：

| 编号 | 现象 | 根因 | 修法 |
| --- | --- | --- | --- |
| BUG-1 | 设置页「通知」卡片只显示 `HTTP 404`，测试按钮也 404 | 插件先于 `web-app` 装配，`apply()` 那一刻 `ctx.get('webServer')` 还是空，`registerRoutes` 直接 return —— 路由从未注册（CLI 启动日志里有 `[waiting-ping] webServer 不可用`） | `index.js` 改用 `ctx.inject(['webServer'], …)` 等待服务就绪再注册；`lib/routes.js` 接收显式 `webServer`，并统一用 `{ kind:'exact', path, auth:'anonymous', handler }`（同源 fetch 不带宿主凭据，具名路由会被挡成 404） |
| BUG-2 | 点通知不会跳回 DSH（toast 只是消失） | Windows toast 默认点击行为就是 dismiss，不会激活窗口 | `lib/focus.js` + `scripts/win32-protocol.ps1` 在 `HKCU\Software\Classes\dsh-waiting-ping` 注册仅当前用户协议（免管理员），`scripts/win32-focus.ps1` 按窗口标题后缀 `DeepSeek Harness` 还原并前置窗口；toast 带 `activationType="protocol"` 与「打开 DSH」按钮；新增开关 `clickToFocus`（默认开） |

**验证**：

- 临时实例（`dsh --profile web --no-open --port 58321`）复测路由：`/waiting-ping/health` 200、`POST /config` 200 且落盘、`POST /presence` 200；
- 协议脚本实跑：`win32-protocol.ps1` 写入的命令为 `"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "…\scripts\win32-focus.ps1"`，`URL Protocol` 为空串（协议键成立）；
- `win32-focus.ps1` 在沙箱里能找到 DSH 窗口但退出码 4（后台进程被前台锁拒绝，符合预期；点击 toast 时由 explorer 拉起带前台权限）；
- 测试 5 条新增（协议约定、注册写标记、失败不写标记、脚本移位重注册、卸载清理），合计 **27 条全绿**。

**仍未做**：真机点一次横幅确认窗口真的回到前台（沙箱内无法验证前台激活）。
