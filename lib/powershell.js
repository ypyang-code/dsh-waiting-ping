// dsh-waiting-ping — PowerShell 子进程封装（Windows 专用；其他平台返回 skipped）。
import { spawn } from 'node:child_process';
import path from 'node:path';

export function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * 运行一段 PowerShell 脚本文件，收集输出。永不 reject：调用方只需要 ok/失败原因。
 * 超时会结束子进程（系统 toast 卡住不能堵住提醒队列）。
 */
export function runPowerShell(args, { timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, skipped: 'platform' });
      return;
    }
    let child;
    try {
      child = spawn(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      resolve({ ok: false, error: String(e?.message ?? e) });
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* 已退出 */
      }
      finish({ ok: false, timeout: timeoutMs, stdout: stdout.trim(), stderr: stderr.trim() });
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (e) => finish({ ok: false, error: String(e?.message ?? e) }));
    child.on('close', (code) =>
      finish({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() }),
    );
  });
}
