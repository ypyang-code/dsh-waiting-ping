# dsh-waiting-ping

**DSH 的「它叫你」通知。** 需要你确认、在等你回答、任务跑完——Windows 右下角弹原生横幅，人在别的窗口也不会错过。

[中文](#中文) · [English](#english)

![设置卡片里的开关](https://img.shields.io/badge/platform-Windows-4C6FFF) ![dsh](https://img.shields.io/badge/dsh-%E2%89%A50.3.0--rc.5-4C6FFF)

![DSH 需要你确认时，Windows 右下角弹出的原生横幅](docs/screenshot.png)

## 中文

### 它解决什么

DSH 在后台跑长任务时，多个会话轮流停在同一处：**等你点确认**、**等你回答问题**、**跑完了但你没在看**。你没有弹窗、没有声音、没有托盘提示，只能隔一会儿切回去看。

这个插件把这三类时刻变成系统通知：

| 时刻 | 提醒 |
| --- | --- |
| 需要你确认（审批） | 横幅 + 声音，未处理 60 秒后再提醒一次 |
| 在等你回答 | 「DSH 在等你回答」 |
| 任务完成 / 失败 | 结束即通知，带会话名或错误摘要 |

原生 WinRT Toast：右下角横幅、进通知中心、**点一下横幅就把 DSH 窗口切到前台**。和「计算服务」这类软件的通知同一位置、同一观感。

### 安装

从 npm 安装（推荐，一条命令、可升级）：

```bash
dsh plugin install dsh-waiting-ping
```

或从 GitHub 克隆后本地安装：

```bash
git clone https://github.com/ypyang-code/dsh-waiting-ping
dsh plugin install ./dsh-waiting-ping
```

安装后在 **设置 → 通用 → 通知 → 桌面提醒** 里调整开关。版本记录见 [CHANGELOG.md](./CHANGELOG.md)，问题反馈见 [Issues](https://github.com/ypyang-code/dsh-waiting-ping/issues)。

### 特性

- **只在该叫醒你的时候叫醒**：审批、提问、结束；中间过程不打扰。
- **点通知直接回到 DSH**：toast 带 `activationType="protocol"`，点击时由 `HKCU\Software\Classes\dsh-waiting-ping` 拉起窗口激活脚本，把标题为「… — DeepSeek Harness」的窗口切到前台（最小化会先还原）；注册失败不影响横幅，只是点击不跳转。
- **你在看就不弹**：页面可见且聚焦（含键鼠活动）时，等待/完成类提醒直接跳过，失败照常提醒。
- **正确排队**：同一条审批不会刷屏（会话级 1 秒窗口 + 按 key 3 秒最小间隔 + 默认只催 1 次）。
- **失败不刷屏**：PowerShell 连续失败 3 次后静默 60 秒，不会每个事件都去起重进程。
- **空闲零轮询**：状态变化走订阅与事件，没有定时器；启动时也不再为已注册的身份重启 PowerShell。
- **勿扰时段**：22:00–08:30 默认只压「完成/失败」，等你输入照响。
- **自己注册通知身份**：启动时幂等创建带 AUMID 的开始菜单快捷方式，让 Windows 允许弹横幅；失败会降级为「只进通知中心」而不是静默失败。
- **跨平台降级**：非 Windows 不弹窗、不报错，设置卡片说明原因。
- **无网络、无遥测、零上下文**：不注册工具、不注入提示，模型看不到这个插件的存在；通知内容只有会话标题、工具名、错误摘要。
- **中英双语**：文案只在 Host 侧维护一份，页面按同一份渲染。

### 配置

`%DSH_HOME%\dsh-waiting-ping.json`：

| 键 | 默认 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `waiting` | `true` | 审批提醒 |
| `done` | `true` | 完成提醒 |
| `error` | `true` | 失败提醒 |
| `sound` | `true` | 提示音 |
| `clickToFocus` | `true` | 点通知时把 DSH 窗口切到前台 |
| `quietHoursEnabled` | `false` | 勿扰时段开关 |
| `quietStart` / `quietEnd` | `22:00` / `08:30` | 勿扰区间（可跨午夜） |
| `quietExceptWaiting` | `true` | 等待输入不受勿扰限制 |
| `repeatWaitingSeconds` | `60` | 催办间隔，`0` 关闭催办 |
| `repeatWaitingTimes` | `1` | 最多催办次数（`0` = 只弹一次） |
| `minIntervalSeconds` | `3` | 全局最小发送间隔 |
| `debug` | `false` | 打印诊断日志 |

### 开发

```bash
# 本机装一份，改完 refresh 页面即可看到客户端改动（Host 改动需重启 DSH）
dsh plugin install ./dsh-waiting-ping
```

结构：

```
index.js          Host 入口：装配 config / aumid / notify / watchers / routes
lib/config.js     配置读写与勿扰判定
lib/notify.js     Toast 发送队列（PS 子进程，串行 + 节流 + 熔断）
lib/watch.js      订阅 session/event：审批、任务结束、在场门控
lib/presence.js   「你在不在看」的时间戳与 TTL
lib/i18n.js       唯一一份中英文案
lib/routes.js     /waiting-ping/{health,config,test,notify,presence,uninstall}
lib/aumid.js      开始菜单快捷方式 → AppUserModelID 注册（带缓存短路）
lib/focus.js      点击跳转：HKCU 协议注册 + 窗口激活（带缓存短路）
scripts/*.ps1     WinRT toast、快捷方式注册、协议注册、窗口激活（ASCII only，兼容 5.1）
client.js         设置卡片 + 「等你回答」转发
```

### 卸载

插件页卸载即可。想连残留一起清掉，先调一次 `POST /waiting-ping/uninstall`（删开始菜单快捷方式、AUMID 标记、HKCU 点击协议与配置文件），再卸载；`%TEMP%\dsh-waiting-ping\` 里的临时文件由系统清理。

### 许可

MIT。

## English

**Desktop reminders for DSH.** When the agent needs your approval, is waiting for an answer, or finishes a long turn, you get a native Windows banner instead of an idle-looking app.

```bash
dsh plugin install dsh-waiting-ping
```

- Triggers: approval requests (one 60 s follow-up by default), waiting questions, turn finished / failed.
- Silent when you are actually looking at DSH (page visible and focused); failures are still announced.
- Event-driven only: no timers while idle, no PowerShell spawn when the notification identity is already registered.
- Failure circuit breaker: after three consecutive PowerShell failures it stays quiet for 60 s.
- Clicking a banner brings the DSH window back to the foreground (per-user `dsh-waiting-ping:` protocol; if registration fails the banner still shows, it just does not jump).
- Settings under **Settings → General → Notifications → Desktop reminders**: master switch, per-kind toggles, sound, click-to-focus, quiet hours.
- Registers its own notification identity (Start Menu shortcut with AUMID) so banners are allowed; falls back to Action Center-only notices if registration fails.
- Windows 10/11 only; other platforms degrade to a no-op without errors.
- No network access, no telemetry, zero model context: no tools, no prompt injection.

## License

MIT
