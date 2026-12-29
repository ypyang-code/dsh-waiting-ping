# 发布流程

> 给未来的自己看：npm 的规则在 2026–2027 年变过两次，这里是当前有效的做法。
> **2026-12-29 实测：0.2.3 由 GitHub Actions 通过 Trusted Publishing（OIDC）发布成功，仓库里没有 NPM_TOKEN，包带 provenance（SLSA v1）。**

## 为什么不能像以前那样 `npm publish`

```
403 Two-factor authentication or granular access token with bypass 2fa enabled
    is required to publish packages.
```

从 2025 年底起，npm 要求发布必须满足二选一（或者使用 Trusted Publishing）：

| 方式 | 需要什么 | 有效期 |
| --- | --- | --- |
| 账号开 2FA | 每次发布输 6 位动态码（`--otp=123456`） | 长期 |
| granular token + **勾选 bypass 2FA** | 命令行直接发，不用验证码 | **到 2027-02-28 截止** |
| Trusted Publisher（OIDC） | GitHub Actions 上的这个仓库 + workflow | 长期，推荐 |

2027-02-28 之后，bypass-2FA 的 token 只能读包和在暂存区（stage）里操作，**不能直接让版本公开**。

## 现在的发版方式：Trusted Publishing（OIDC，已跑通）

前提（已经配好，一般不用再动）：

1. npm 包页面 → **Settings → Trusted Publisher → GitHub Actions**：`ypyang-code` / `dsh-waiting-ping` / workflow 文件名 `publish.yml`；
2. GitHub 仓库里**没有** `NPM_TOKEN` secret（没有它 `publish.yml` 才会走 OIDC 分支）。

发一个新版本：

```bash
# 1. 改 package.json 的 version，并在 CHANGELOG.md 加一条
# 2. 提交并打标签
git commit -am "release: 0.2.4"
git tag v0.2.4
git push origin main
git push origin v0.2.4     # 推送 tag 会自动触发 publish 工作流
```

工作流会：`npm test` → 探测没有 `NPM_TOKEN` → 走 `Publish with trusted publishing`（`npm publish --provenance`）→ `Verify on registry` 回查。

看到 npm 上出现新版本、发布者是 GitHub Actions、且带 provenance 就成功了。

## 回查为什么要等 5 分钟

`npm publish` 返回成功不代表 registry 已经对外可见。0.2.3 实测：job 在 04:55:17Z 结束，registry 的版本记录 04:55:38Z 才出现，差了约 20 秒。旧版回查只等 1 分钟、又打同一个 CDN 缓存地址，于是「发成功了却显示红灯」。

现在 `scripts/verify-registry.mjs` 最多轮询 5 分钟（每 10 秒一次，带时间戳参数绕过 CDN 缓存，查 `/包名/版本` 元数据）。真失败时它仍然会红，并提示先到 npm 页面确认 `npm publish` 那一步是否成功。

## 历史：为什么最早用过 NPM_TOKEN（只在「包还不存在」时需要）

关键事实：**Trusted Publishing 发不了从未存在过的包首版**（[npm/cli#8544](https://github.com/npm/cli/issues/8544)，npm 文档也写明 "Package must exist"）。所以 0.2.0/0.2.1/0.2.2 的首发阶段用过 token；包已经存在、Trusted Publisher 也配好之后（0.2.3 起），不再需要任何 token。

`publish.yml` 会先探测 `NPM_TOKEN` 是否存在：存在走 token 分支，不存在走 OIDC 分支，两边不用改代码。如果将来要发一个全新的包，才需要重新配 token：

1. npm → **Access Tokens → Generate New Token → Granular**；
2. Read and write；Packages 选 All packages（新包还没法单独选）；
3. **勾上 Bypass two-factor authentication**；
4. 复制 token（只显示一次）；
5. GitHub 仓库 → **Settings → Secrets and variables → Actions → New repository secret**，名字 `NPM_TOKEN`；
6. Actions → **publish** → Run workflow。

## 本地手动发（有 2FA 时）

```bash
npm publish --registry=https://registry.npmjs.org --otp=123456
```

注意：本机默认源是 `registry.npmmirror.com`（只读镜像），**必须显式带 `--registry`**。
