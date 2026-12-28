# 发布流程

> 给未来的自己看：npm 的规则在 2026–2027 年变过两次，这里是当前有效的做法。

## 为什么不能像以前那样 `npm publish`

```
403 Two-factor authentication or granular access token with bypass 2fa enabled
    is required to publish packages.
```

从 2025 年底起，npm 要求发布必须满足二选一：

| 方式 | 需要什么 | 有效期 |
| --- | --- | --- |
| 账号开 2FA | 每次发布输 6 位动态码（`--otp=123456`） | 长期 |
| granular token + **勾选 bypass 2FA** | 命令行直接发，不用验证码 | **到 2027-02-28 截止** |

2027-02-28 之后，bypass-2FA 的 token 只能读包和在暂存区（stage）里操作，**不能直接让版本公开**，必须换成 Trusted Publishing（OIDC）。

## 两条路线

### A. 现在：GitHub Actions + NPM_TOKEN（能发首版）

关键事实：**Trusted Publishing 发不了从未存在过的包首版**（[npm/cli#8544](https://github.com/npm/cli/issues/8544)，npm 文档也写明 "Package must exist"）。所以首版只能用 token 或人工 2FA。

步骤：

1. npm → **Access Tokens → Generate New Token → Granular**；
2. Read and write；Packages 选 All packages（新包还没法单独选）；
3. **勾上 Bypass two-factor authentication**；
4. 复制 token（只显示一次）；
5. GitHub 仓库 → **Settings → Secrets and variables → Actions → New repository secret**，名字 `NPM_TOKEN`；
6. Actions → **publish** → Run workflow。

### B. 以后：Trusted Publishing（免 token）

1. 首版发出去后，npm 包页面 → **Settings → Trusted Publisher → GitHub Actions**；
2. 填 `ypyang-code` / `dsh-waiting-ping` / workflow 文件名 `publish.yml`；
3. 删掉仓库里的 `NPM_TOKEN` secret；
4. 再跑一次 workflow，它会自动走 OIDC 分支并附 provenance。

`publish.yml` 会先探 `NPM_TOKEN` 是否存在，存在用 A、不存在用 B，两边不用改代码。

## 版本发布动作

```bash
# 改 package.json 的 version，补 CHANGELOG
git commit -am "chore: release v0.2.2"
git tag v0.2.2
git push origin main --tags     # 打 tag 会自动触发 workflow
```

## 本地手动发（有 2FA 时）

```bash
npm publish --registry=https://registry.npmjs.org --otp=123456
```

注意：本机默认源是 `registry.npmmirror.com`（只读镜像），**必须显式带 `--registry`**。
