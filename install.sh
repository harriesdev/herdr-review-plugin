#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
tab_mod="$app_home/mods/pr-review"
panel_mod="$app_home/mods/pr-changes"
layout_name="main-review"
layout_file="$app_home/layouts/$layout_name.json"
node_bin="$(command -v node || true)"
with_layout=0
workspace=""
az_dir=""
usage="usage: install.sh [--workspace <folder>] [--az-config-dir <folder>] [--layout]"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --layout) with_layout=1; shift ;;
    --workspace) [[ $# -ge 2 ]] || { echo "$usage" >&2; exit 1; }; workspace="$(cd "$2" && pwd)"; shift 2 ;;
    --az-config-dir) [[ $# -ge 2 ]] || { echo "$usage" >&2; exit 1; }; az_dir="$2"; shift 2 ;;
    *) echo "$usage" >&2; exit 1 ;;
  esac
done

if [[ -z "$node_bin" ]]; then
  echo "node isn't on PATH; install Node 20 or newer first" >&2
  exit 1
fi
if [[ ! -d "$app_home" ]]; then
  echo "No Herdr app home at $app_home (set HERDR_APP_HOME)" >&2
  exit 1
fi

if [[ ! -f "$here/config.json" || -n "$workspace" || -n "$az_dir" ]]; then
  if [[ ! -f "$here/config.json" && -z "$workspace" ]]; then workspace="$PWD"; fi
  CONFIG="$here/config.json" WORKSPACE="$workspace" AZ_DIR="$az_dir" "$node_bin" -e '
    const fs = require("fs");
    const file = process.env.CONFIG;
    const defaults = { workDir: ".work", prFolder: "PR-{pr}", review: "*code-review.md" };
    const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : defaults;
    if (process.env.WORKSPACE) config.workspace = process.env.WORKSPACE;
    if (process.env.AZ_DIR) config.azureConfigDir = process.env.AZ_DIR;
    fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
  '
  echo "Wrote $here/config.json (see the README for its settings)"
fi

mkdir -p "$tab_mod" "$panel_mod"
cp "$here/mod/main.js" "$here/mod/review.js" "$here/mod/rows.js" "$here/mod/paths.js" "$here/mod/mod.json" "$tab_mod/"
cp "$here/panel/main.js" "$here/panel/tabs.js" "$here/panel/worktree.js" "$here/panel/mod.json" "$here/panel/LICENSE-herdr" "$here/mod/review.js" "$here/mod/rows.js" "$here/mod/paths.js" "$panel_mod/"
cp "$here/THIRD-PARTY-NOTICES" "$panel_mod/"
HELPER="$here/bin/pr-review.mjs" NODE="$node_bin" "$node_bin" -e '
  process.stdout.write(JSON.stringify({ helper: process.env.HELPER, node: process.env.NODE }, null, 2) + "\n");
' > "$tab_mod/config.json"

herdr-app check "$tab_mod"
herdr-app check "$panel_mod"
echo "Installed pr-review (command palette: PR reviews) and pr-changes in $app_home/mods"

if [[ "$with_layout" == 1 ]]; then
  if [[ ! -f "$layout_file" ]]; then
    herdr-app do layout.clone "{\"name\":\"main\",\"as\":\"$layout_name\"}" > /dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      [[ -f "$layout_file" ]] && break
      sleep 0.5
    done
    [[ -f "$layout_file" ]] || { echo "layout.clone didn't write $layout_file" >&2; exit 1; }
  fi
  "$node_bin" "$here/bin/use-panel.mjs" "$layout_file" "Herdr with PR review"
  herdr-app do layout.switch "{\"name\":\"$layout_name\"}" > /dev/null
  echo "Switched to the $layout_name layout: its Changes button opens pr-changes. Ctrl+Shift+L switches layouts."
fi
