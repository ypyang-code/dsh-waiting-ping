// dsh-waiting-ping — 在 Windows 上模拟 Linux 跑一遍测试。
// CI 跑在 ubuntu 上，而开发机是 Windows：这个脚本把 process.platform 改成 'linux'，
// 提前暴露"平台判断写死"这类只在 CI 才炸的问题。
//
//   npm run test:linux
Object.defineProperty(process, 'platform', { value: 'linux' });

await import('../test/config.test.mjs');
await import('../test/notify.test.mjs');
await import('../test/plugin.test.mjs');
await import('../test/focus.test.mjs');
await import('../test/watch.test.mjs');
