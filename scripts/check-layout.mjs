// dsh-waiting-ping — 发布前自检：BOM、JSON 可解析、关键文件存在。
//
// 背景：Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 会写 BOM，
// DSH 校验已安装包时会 `JSON.parse` 失败（SyntaxError: Unexpected token '﻿'），
// 所以这里把它变成一条会在 CI 里跑红灯的检查。
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const skipDirs = new Set(['.git', 'node_modules', 'coverage']);
const textExt = new Set(['.json', '.js', '.mjs', '.cjs', '.yml', '.yaml', '.md', '.svg', '.txt']);
// .ps1 需要 BOM 才能让 Windows PowerShell 5.1 正确读中文，放行
const bomAllowed = new Set(['.ps1']);

const required = [
  'package.json',
  'cordis.patch.yml',
  'index.js',
  'client.js',
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
  'scripts/win32-toast.ps1',
  'scripts/win32-register-aumid.ps1',
];

const problems = [];
const files = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push(full);
  }
}
walk(root);

for (const file of files) {
  const rel = path.relative(root, file).replaceAll('\\', '/');
  const ext = path.extname(file).toLowerCase();
  const buf = fs.readFileSync(file);

  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    if (!bomAllowed.has(ext)) problems.push(`${rel}: 带 UTF-8 BOM（会导致 JSON.parse / DSH 校验失败）`);
  }

  if (ext === '.json') {
    // 去掉可能的 BOM 再解析，避免重复报同一个问题
    const text = buf.toString('utf8').replace(/^\uFEFF/, '');
    try {
      JSON.parse(text);
    } catch (e) {
      problems.push(`${rel}: JSON 解析失败 - ${e.message}`);
    }
  }
}

for (const rel of required) {
  if (!fs.existsSync(path.join(root, rel))) problems.push(`缺少必需文件: ${rel}`);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') {
  problems.push('package.json 的 dsh.bundle.patch 应为 ./cordis.patch.yml');
}
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
if (!changelog.includes(`## [${pkg.version}]`)) {
  problems.push(`CHANGELOG.md 没有 ${pkg.version} 的条目`);
}

if (problems.length > 0) {
  console.error(`发布自检失败（${problems.length} 项）：`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`发布自检通过：${files.length} 个文件，版本 ${pkg.version}`);
