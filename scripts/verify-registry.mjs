// 发布后的 registry 回查：npm publish 返回成功 ≠ registry 立刻看得到。
//
// 0.2.3 实测：publish 步骤成功、job 也结束了，registry 的版本记录约 20 秒后才出现，
// 旧版回查只等 1 分钟、又打的是同一个 CDN 缓存地址，于是给了一次假红。
// 现在最多等 5 分钟，每次换一个时间戳参数绕开缓存，查的是「版本元数据」而不是 tarball 直链。
import { readFileSync } from 'node:fs';
import process from 'node:process';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const name = pkg.name;
const version = pkg.version;
const registry = (process.env.VERIFY_REGISTRY || 'https://registry.npmjs.org').replace(/\/+$/, '');
const timeoutMs = Number(process.env.VERIFY_TIMEOUT_MS || 5 * 60 * 1000);
const intervalMs = Number(process.env.VERIFY_INTERVAL_MS || 10 * 1000);
const started = Date.now();

/** @returns {Promise<0 | 1>} */
async function main() {
  console.log(`回查 ${name}@${version}（最多等 ${Math.round(timeoutMs / 1000)} 秒）`);
  let attempt = 0;
  let last = '还没查';

  while (Date.now() - started < timeoutMs) {
    attempt++;
    const url = `${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}?t=${Date.now()}-${attempt}`;
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'cache-control': 'no-cache' },
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 200) {
        const body = await res.json();
        if (body && body.version === version) {
          console.log(`PUBLISHED ${name}@${version} -> https://www.npmjs.com/package/${name}`);
          console.log(`registry 已可见（第 ${attempt} 次查询，等了 ${Math.round((Date.now() - started) / 1000)} 秒）`);
          return 0;
        }
        last = `registry 返回的 version=${body?.version}`;
      } else {
        last = `HTTP ${res.status}`;
      }
    } catch (e) {
      last = e.message;
    }
    console.log(`第 ${attempt} 次：还看不到 ${version}（${last}），${Math.round(intervalMs / 100) / 10} 秒后重试`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  console.error(
    `::error::等了 ${Math.round(timeoutMs / 1000)} 秒仍查不到 ${name}@${version}（最后一次：${last}）。` +
      `注意：npm publish 这一步本身可能已经成功，请到 https://www.npmjs.com/package/${name} 确认。`,
  );
  return 1;
}

// 不用 process.exit()：Node 24 在 Windows 上会因 undici 还有活着的连接而断言崩溃，直接设退出码让它自然结束。
process.exitCode = await main();
