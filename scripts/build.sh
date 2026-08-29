#!/bin/bash
# Build: compile src/ → lib/ with tsc.
# DSH peer dependencies come from the installed runtime. TypeScript is resolved
# from this repository first, then from an existing local plugin or PATH.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Runtime 版本目录探测：env → 当前已安装的最高版本（数字感知排序）。
RT="${DSH_RUNTIME:-}"
if [ -z "$RT" ]; then
  RT="$(node -e '
    const fs = require("fs");
    const path = require("path");
    const root = path.join(process.env.HOME || "", "Library/Application Support/DeepSeek Harness/runtime/versions");
    if (!fs.existsSync(root)) process.exit(0);
    const versions = fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => fs.existsSync(path.join(root, name, "node_modules/@deepseek-ai/cordis")))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    if (versions.length) process.stdout.write(path.join(root, versions.at(-1)));
  ')"
fi
if [ -z "$RT" ] || [ ! -d "$RT/node_modules/@deepseek-ai/cordis" ]; then
  echo "build: cannot locate the DSH runtime (set DSH_RUNTIME)" >&2
  exit 1
fi

# tsc 探测：env → 当前仓库 devDependency → 其他本地插件 → PATH
TSC_BIN="${TSC:-}"
if [ -z "$TSC_BIN" ] && [ -x "$ROOT/node_modules/.bin/tsc" ]; then
  TSC_BIN="$ROOT/node_modules/.bin/tsc"
fi
if [ -z "$TSC_BIN" ]; then
  for candidate in "$HOME"/.dsh/plugins/*/node_modules/.bin/tsc; do
    if [ -x "$candidate" ]; then TSC_BIN="$candidate"; break; fi
  done
fi
if [ -z "$TSC_BIN" ]; then TSC_BIN="$(command -v tsc || true)"; fi
if [ -z "$TSC_BIN" ] || [ ! -x "$TSC_BIN" ]; then
  echo "build: tsc not found (set TSC=/path/to/tsc)" >&2
  exit 1
fi

# 从 runtime node_modules 软链编译依赖（symlink 的 realpath 解析保证传递依赖可用）
link_dep() {
  node -e "
    const fs = require('fs');
    const path = require('path');
    const link = path.resolve('node_modules/' + process.argv[1]);
    const target = path.resolve(process.argv[2], 'node_modules', process.argv[1]);
    if (!fs.existsSync(target)) { console.error('build: dependency missing: ' + target); process.exit(1); }
    fs.rmSync(link, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(target, link, 'dir');
  " "$1" "$RT"
}

echo "=== Linking build dependencies (runtime: $RT) ==="
link_dep @deepseek-ai/cordis
link_dep @deepseek-ai/schemastery
link_dep @deepseek-ai/dsh-settings
link_dep @deepseek-ai/dsh-tools
link_dep @deepseek-ai/dsh-session
link_dep @deepseek-ai/dsh-user-approval
link_dep @types/node

echo "=== Compiling src → lib (tsc: $TSC_BIN) ==="
"$TSC_BIN" -p tsconfig.json
echo "=== Build complete ==="
