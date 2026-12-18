#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
case "$(uname -s)" in
  Darwin) bundles=dmg ;;
  Linux) bundles=deb,appimage ;;
  *) echo '请在 macOS 或 Linux 环境中构建。' >&2; exit 1 ;;
esac
for tool in cargo rustc node pnpm curl; do
  command -v "$tool" >/dev/null || { echo "需要安装 $tool，请参阅 README.md" >&2; exit 1; }
done
pnpm install --frozen-lockfile
pnpm check:design
pnpm release
pnpm exec tauri bundle --ci --bundles "$bundles"
