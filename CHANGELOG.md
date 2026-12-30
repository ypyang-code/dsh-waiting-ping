# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号用 [SemVer](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.3.0] - 2026-12-30

### Added

- 少打扰（子代理策略 A）：子代理会话跑完一轮不再弹「完成」通知；它的审批、问题和失败照旧提醒。只看 `session.header.origin === 'subagent'`，不误伤普通会话。
- 少打扰（Goal 中间轮）：一个还在进行中的 Goal 每轮结束不再弹「完成」通知，只在真正结束（完成 / 暂停 / 解除武装 / 轮次用尽）时弹；Goal 已完成或驱动服务不可用时宁可多弹，不吞通知。
- 漏报补报：页面监听会话状态里的 `completionUnread` 上升沿（初始快照只记基线），某轮完成如果在页面看不见的时刻被漏掉，会补一条「完成 / 失败」通知。Host 用 30 秒账本裁决：正常路径弹过的、你在场跳过的、Goal 中间轮、子代理完成、被取消等其它结束原因、多个窗口并发，都会被拒；只有 Host 完全没处理过的完成才补。
- 设置卡片测试区拆成四个按钮「等待 / 完成 / 失败 / 全部试一遍」，可单独试任一种；新增「恢复默认」按钮（`POST /waiting-ping/reset`）与「复制诊断信息」按钮（版本、平台、AUMID / 点通知切回状态、配置路径、计数、在场情况）。
- 卡片标题旁显示当前插件版本号（`/waiting-ping/health` 新增 `version`、`platform`、`configPath`）。

### Changed

- 发布工作流的 registry 回查改为 `scripts/verify-registry.mjs`：最多等 5 分钟、带时间戳绕开 CDN 缓存、查版本元数据（修掉 0.2.3 发布成功却显示红灯的假红）。
- `docs/PUBLISHING.md` 同步为现状：0.2.3 起用 Trusted Publishing（OIDC）免 token 发布，`NPM_TOKEN` 只在发全新包时需要。

## [0.2.3] - 2026-12-29

### Docs

- README 开头加入通知横幅真机截图（`docs/screenshot.png`）。
- 新增 512×512 位图图标 `icon.png`（插件市场要求 PNG/JPG 等位图，不接受 SVG），随包发布，供市场显示。

## [0.2.2] - 2026-12-28

### Fixed

- **0.2.1 装上就失败**：`package.json` 被 Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 写入了 UTF-8 BOM，DSH 安装校验 `JSON.parse` 直接报 `Unexpected token '﻿'`，整次安装被回滚。已重写为无 BOM。
- 新增 `scripts/check-layout.mjs` 并挂进 `npm test`：检查 BOM、JSON 可解析、必需文件齐全、CHANGELOG 里有当前版本条目。这类"发出去才发现"的问题以后在 CI 就红。

## [0.2.1] - 2026-12-28

### Fixed

- **设置卡片一直显示 `HTTP 404`**：插件先于 web 服务装配，`apply()` 里 `ctx.get('webServer')` 还是空，路由注册被跳过（启动日志有 `console: [waiting-ping] webServer 不可用`）。改为 `ctx.inject(['webServer'])` 等服务就绪后注册。
- 本机路由统一带 `auth: 'anonymous'`：设置卡片与页面是同源 `fetch`，不带宿主凭据，具名路由会被挡成 404。

### Added

- **点通知把 DSH 窗口切到前台**：在 `HKCU\Software\Classes\dsh-waiting-ping` 注册仅当前用户的协议（免管理员），点击横幅或「打开 DSH」按钮时由 `scripts/win32-focus.ps1` 还原并前置窗口；新增开关 `clickToFocus`（默认开），注册失败不影响横幅本身。
- 卸载流程一并删除协议键与 `%DSH_HOME%\dsh-waiting-ping.protocol` 标记。
- `docs/AUDIT.md` 第 9 节记录这两处真机缺陷的根因与验证。

### Tests

- 新增 5 条：协议标识约定、注册写标记、失败不写标记、脚本移位重注册、卸载清理；合计 27 条。

## [0.2.0] - 2026-12-28

### Changed

- 客户端去掉 5 秒轮询，改为 `sessionStatus` 订阅 + 事件驱动上报「我在看」。
- 在场门控（TTL 120s）：页面可见且聚焦时不弹审批/完成提醒，失败提醒照旧。
- 审批未处理默认只催 1 次（原 2 次）。
- AUMID 注册带标记缓存：已注册时不再每次启动都起 PowerShell。
- 文案收敛到 `lib/i18n.js` 单一来源，`/health` 下发卡片文案。

### Added

- 熔断：连续 3 次发送失败后静默 60 秒；排队中的提醒在发送前二次检查。
- `POST /waiting-ping/uninstall`：删开始菜单快捷方式、AUMID 标记与配置。
- `docs/DETAIL.md`（设计/排障）、`docs/AUDIT.md`（对照需求的审计）。

## [0.1.0] - 2026-12-27

### Added

- 首个可用版本：审批请求、等待回答、一轮结束（完成/失败）触发 Windows 原生 toast。
- 自注册 AUMID（开始菜单快捷方式），让 Windows 允许弹横幅。
- 设置卡片：总开关、三类开关、提示音、勿扰时段、测试按钮。
- 勿扰时段（默认 22:00–08:30，等待输入可豁免）。
- 中英双语、非 Windows 平台静默降级、零网络零遥测。
