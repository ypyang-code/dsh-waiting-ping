# 桌面提醒 · dsh-waiting-ping

DSH 在后台干活时，人通常在别的窗口里。这个插件把「它在等你」和「它干完了」这两种时刻，送到 Windows 的系统通知里：

- **需要你确认**（工具要执行、命令要跑）→ 横幅 + 声音，若一直没理，隔 60 秒再提醒一次；
- **在等你回答问题** → 换应用后才出现的问题，也能把你叫回来；
- **一轮任务结束** → 完成 / 失败各一条，不再需要盯着窗口看进度。

你正看着 DSH（页面可见且聚焦，或刚有键鼠活动）时，前两类直接跳过；失败提醒不受此影响。

通知走系统原生 Toast：右下角横幅、进通知中心、带 DSH 语音助手同款图标身份，和「计算服务」那类软件的通知同一个位置、同一个样式。

## 触发时机

| 时机 | 触发条件 | 文案 |
| --- | --- | --- |
| 等你确认 | `approval/asked` 事件 | 「DSH 等你确认 · <工具名>」 |
| 重复催办 | 同一审批 60 秒未处理，默认再催 1 次 | 「还在等你确认（第 1 次提醒）」 |
| 任务完成 | 主会话的 `turn/end` 原因为完成（`completed` / `max-tokens`） | 「任务已完成 · <会话名>」 |
| 任务失败 | `turn/end` 原因为错误 | 「任务失败 · <错误摘要>」 |
| 等你回答 | 客户端发现 `pendingInteraction`（非审批类） | 「DSH 在等你回答」 |
| 漏报补报 | 页面发现某会话 `completionUnread` 从 false 变 true，且 Host 账本确认这轮从没处理过 | 补发一条「完成 / 失败」，每轮只补一次（30 秒窗口内多窗口并发也只放行一个） |
| 测试 | 设置卡片「等待 / 完成 / 失败 / 全部试一遍」四个按钮，或 `POST /waiting-ping/test`（`{ all: true }` 或 `{ kind }`） | 单类只发一条；「全部试一遍」依次发送「等你确认 / 完成 / 失败」，间隔 1.4 秒（同时发会被系统合并成一条） |

你不会被这些情况打扰：

- 你正在看 DSH（页面可见且聚焦 + 近两分钟内有键鼠活动）→ 等待/完成类提醒跳过；
- 你刚发过消息或新一轮已经开始（`user/message`、`turn/start`）→ 上一轮的催办停止；
- 子代理会话（`session.header.origin === 'subagent'`）的一轮「完成」→ 不弹；它的审批、提问、失败照旧提醒；
- 仍在进行（`phase` 为 active + `activation` 为 armed，轮次未用尽）的 Goal 的中间轮完成 → 不弹；Goal 完成 / 暂停 / 解除武装 / 轮次用尽照常弹；Goal 服务缺失或异常时宁可多弹；
- 被取消等其它结束原因（aborted / interrupted / blocked / error 等）不弹「完成」，但账本会记下这轮已处理，不会被补报成「完成了」；
- 同一条提醒 1 秒内重复出现（会话级窗口）→ 只发一次；
- PowerShell 连续失败 3 次 → 静默 60 秒再试，不会每个事件都去起重进程。

## 更不吵、也不漏（0.3.0）

- 漏报的判据只有一个：会话状态里的 `completionUnread` 从 false 变 true（初始快照只记基线，不补）。页面每 5 秒读一次 `sessionStatus.getSnapshot()`，平时没有任何轮询；看不到的只是那一刻被压掉的提醒。
- Host 侧有一本只存在内存里的 30 秒账本（最多 512 条，`lib/completions.js`）：正常弹过、你在场跳过、Goal 中间轮、子代理完成、其它结束原因都会记账；页面来补报时先问账本，记过的直接拒绝，只有 Host 完全没见过的完成才补发。
- 补报的正文只由 Host 用已保存的会话标题生成（缩短到 40 字），页面送来的 title/body 一律忽略，所以页面刷不出自定义文案。

## 设置项

设置 → 通用 → 通知 → **桌面提醒**：

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| 启用桌面提醒 | 开 | 总开关，关掉后不再有任何弹窗 |
| 需要我确认时提醒 | 开 | 审批类提醒 |
| 任务完成时提醒 | 开 | `turn/end` 正常结束 |
| 任务失败时提醒 | 开 | `turn/end` 报错 |
| 带提示音 | 开 | 用系统默认提醒音，关掉后静默弹出 |
| 点通知时切回 DSH 窗口 | 开 | 点横幅即把 DSH 窗口切到前台（HKCU 协议，无需管理员） |
| 勿扰时段 | 关 / 22:00–08:30 | 区间内只压「完成/失败」，等待输入默认不受影响 |
| 等待输入不受勿扰限制 | 开 | 22 点收到审批请求仍会响 |

配置持久化在 `%DSH_HOME%\dsh-waiting-ping.json`（通常是 `C:\Users\<你>\.dsh\dsh-waiting-ping.json`）；不想留文件可以调一次 `POST /waiting-ping/uninstall`，它会连快捷方式、AUMID 标记、点击协议和配置一起删掉。

设置卡片底部会显示通知身份的注册状态：**已注册**表示横幅能弹出来；**未注册成功**表示通知只会进通知中心（Windows 的限制，见下文）。

卡片标题旁显示当前插件版本号；底部依次是四个测试按钮（等待 / 完成 / 失败 / 全部试一遍）、「恢复默认」（`POST /waiting-ping/reset`，重置所有设置并把卡片同步成默认值）和「复制诊断信息」（版本、平台、AUMID / 点通知切回状态、配置路径、计数、在场情况；也暴露为 `window.__dshWaitingPing.diag()`）。

## 系统要求

- Windows 10 / 11（WinRT Toast，PowerShell 5.1 自带）；
- DSH `>= 0.3.0-rc.5 < 0.4.0`；
- 非 Windows 平台自动降级：功能保留、不弹窗，设置卡片会说明「仅 Windows 支持」。

## 为什么不弹横幅？

Windows 只给「有开始菜单快捷方式的应用身份」弹横幅，否则通知会静默进通知中心。插件首次运行时会用 PowerShell 幂等注册一个快捷方式（之后凭快捷方式 + 标记文件直接判定已注册，不再起进程）：

```
%APPDATA%\Microsoft\Windows\Start Menu\Programs\DSH Waiting Ping.lnk
```

其 `System.AppUserModel.ID` 为 `DSH.WaitingPing`。注册失败时（比如策略限制），插件仍能发通知，但只在通知中心可见。手工重试：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\win32-register-aumid.ps1
```

再检查系统设置：**设置 → 系统 → 通知 → DSH Waiting Ping** 需为「开」，「横幅」需勾选；若开了「专注助手 / 勿扰」，也会压掉横幅。

## 隐私

通知里只有会话标题、工具名、错误摘要这类元数据，**不包含**命令正文、文件内容、模型输出。所有文本都作为纯文本渲染，不会被当作 HTML 解析。插件不上传任何数据，不发网络请求（除了本机 DSH 自己的 `/waiting-ping/*` 路由）。

## 点通知为什么能切回 DSH

Windows 的 toast 被点击时默认只会消失，不会激活任何窗口。插件的做法：

1. 首次运行在 `HKCU\Software\Classes\dsh-waiting-ping` 注册一个**仅当前用户**的协议（不需要管理员），命令指向 `scripts/win32-focus.ps1`；
2. 每条 toast 带 `activationType="protocol" launch="dsh-waiting-ping:focus"`，并附一个「打开 DSH」按钮；
3. 点击后系统拉起脚本，脚本按窗口标题后缀 `DeepSeek Harness` 找到 DSH 窗口，最小化的先 `SW_RESTORE`，再 `SetForegroundWindow`（被前台锁拒绝时借用前台线程输入队列重试一次）。

找不到窗口就静默退出，不会弹错误框。协议注册失败（策略或权限限制）时 toast 照常弹，只是点击不跳转；设置卡片/日志会给出原因，关掉「点通知时切回 DSH 窗口」即可退回纯横幅。

## 卸载

在插件页卸载即可。残留物（可选清理）：

- 快捷方式：`%APPDATA%\Microsoft\Windows\Start Menu\Programs\DSH Waiting Ping.lnk`
- 配置与标记：`%DSH_HOME%\dsh-waiting-ping.json`、`%DSH_HOME%\dsh-waiting-ping.aumid`、`%DSH_HOME%\dsh-waiting-ping.protocol`
- 协议键：`HKCU\Software\Classes\dsh-waiting-ping`
- 临时文件：`%TEMP%\dsh-waiting-ping\`

一条命令清干净（插件仍在运行时）：

```powershell
Invoke-WebRequest -Method POST -Uri http://127.0.0.1:<DSH 端口>/waiting-ping/uninstall
```
