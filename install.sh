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
machine=""
remote_helper=""
remote_node=""
usage="usage: install.sh [--workspace <folder>] [--az-config-dir <folder>] [--layout]
       install.sh --machine <name> --helper <path> [--node <path>] [--layout]"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --layout) with_layout=1; shift ;;
    --workspace|--az-config-dir|--machine|--helper|--node)
      [[ $# -ge 2 ]] || { echo "$usage" >&2; exit 1; }
      case "$1" in
        --workspace) workspace="$(cd "$2" && pwd)" ;;
        --az-config-dir) az_dir="$2" ;;
        --machine) machine="$2" ;;
        --helper) remote_helper="$2" ;;
        --node) remote_node="$2" ;;
      esac
      shift 2 ;;
    *) echo "$usage" >&2; exit 1 ;;
  esac
done

json() {
  local text="${1//\\/\\\\}"
  printf '"%s"' "${text//\"/\\\"}"
}

if [[ -n "$machine" ]]; then
  if [[ -z "$remote_helper" || -n "$workspace" || -n "$az_dir" ]]; then
    echo "With --machine, give --helper (and --node if node isn't on that machine's PATH); set the workspace there." >&2
    echo "$usage" >&2
    exit 1
  fi
elif [[ -n "$remote_helper" || -n "$remote_node" ]]; then
  echo "--helper and --node are for --machine" >&2
  exit 1
fi
if [[ -z "$machine" || "$with_layout" == 1 ]] && [[ -z "$node_bin" ]]; then
  echo "node isn't on PATH; install Node 20 or newer first" >&2
  exit 1
fi
if [[ ! -d "$app_home" ]]; then
  echo "No Herdr app home at $app_home (set HERDR_APP_HOME)" >&2
  exit 1
fi

if [[ -z "$machine" ]] && [[ ! -f "$here/config.json" || -n "$workspace" || -n "$az_dir" ]]; then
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
cp "$here/mod/main.js" "$here/mod/review.js" "$here/mod/rows.js" "$here/mod/paths.js" "$here/mod/host.js" "$here/mod/mod.json" "$tab_mod/"
cp "$here/panel/main.js" "$here/panel/tabs.js" "$here/panel/worktree.js" "$here/panel/mod.json" "$here/panel/LICENSE-herdr" "$here/mod/review.js" "$here/mod/rows.js" "$here/mod/paths.js" "$here/mod/host.js" "$panel_mod/"
cp "$here/THIRD-PARTY-NOTICES" "$panel_mod/"
if [[ -n "$machine" ]]; then
  printf '{\n  "machine": %s,\n  "helper": %s,\n  "node": %s\n}\n' "$(json "$machine")" "$(json "$remote_helper")" "$(json "${remote_node:-node}")" > "$tab_mod/config.json"
else
  printf '{\n  "helper": %s,\n  "node": %s\n}\n' "$(json "$here/bin/pr-review.mjs")" "$(json "$node_bin")" > "$tab_mod/config.json"
fi

if command -v herdr-app > /dev/null; then
  herdr-app check "$tab_mod"
  herdr-app check "$panel_mod"
else
  echo "herdr-app isn't on PATH, so the mods weren't checked; Herdr loads them when it next opens them" >&2
fi
echo "Installed pr-review (command palette: PR reviews) and pr-changes in $app_home/mods"
if [[ -n "$machine" ]]; then
  echo "They run the helper on $machine: $remote_helper"
else
  echo "To show these reviews in Herdr on another computer that has this one as a machine, run there:"
  echo "  install.sh --machine <this machine's name in Herdr> --helper $here/bin/pr-review.mjs --node $node_bin"
fi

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
