# herdr-review

A Herdr panel for going through a pull request review that an agent wrote. It shows the PR's diff
(unified or split), puts each of the agent's comments under the line it's about, and lets you
edit, approve or add comments. **Submit** posts the approved ones to the PR, and **Approve**
votes on it.

It reads the reviews that an agent (such as `/code-reviewer <pr>`) writes to a folder per PR, by
default `.work/PR-<n>/*code-review.md` in your workspace. See [Configuration](#configuration).

## Install

It needs Node 20 or newer, the Azure CLI with its `azure-devops` extension, and Herdr.

```sh
cd ~/Projects/my-project                    # the workspace: the folder the agent works in
path/to/herdr-review/install.sh             # the PR reviews tab and the pr-changes mod
path/to/herdr-review/install.sh --layout    # also a layout whose Changes button opens pr-changes
path/to/herdr-review/install.sh --workspace ~/Projects/other --az-config-dir ~/.config/other-az
```

This copies `mod/` to `~/.config/herdr-app/mods/pr-review` and `panel/` (with the shared view) to
`mods/pr-changes` (or under `$HERDR_APP_HOME`), writes `pr-review/config.json` with the helper's and
Node's paths, and runs `herdr-app check` on both. The first run also writes `herdr-review/config.json`
with the current folder as the workspace and the default folders. `--workspace` and
`--az-config-dir` change those two settings in it on any run.

`--layout` clones Herdr's `main` layout to `main-review` (once), points its `changes` block at
`pr-changes` with `bin/use-panel.mjs`, and switches to it. Ctrl+Shift+L switches back to `main`.

Run it again after you change anything in `mod/` or `panel/`. Installing reloads open panels.

### From another computer

When the reviews live on one machine and you use Herdr on another that has it as a machine (added
in Settings → Machines, over ssh), install on the first machine as above. Then install on the
other one with `--machine`:

```sh
path/to/herdr-review/install.sh --machine <name> --helper <helper path> --node <node path>
```

`<name>` is the machine's name in Herdr: the `machine` of its spaces in `herdr-app ls`. The install
on the first machine prints the `--helper` and `--node` paths to use. The mods then run the helper
on that machine through herdr-core: the reviews, git, az and the comments all stay there, and this
computer only draws the panel. It needs no Node, az or `herdr-review/config.json` of its own, except
that `--layout` needs Node.

When Node on the first machine comes from a version manager such as nvm, pass its full path as
`--node`: commands Herdr runs on another machine may not load your shell's PATH. After you upgrade
Node there, install again with the new path.

#### Windows, with the reviews on a Linux or macOS machine

1. In Herdr on Windows, add the machine that has the reviews (Settings → Machines) and open a space
   on it.
2. On that machine, install as above, from the workspace. The last lines it prints are the
   command to run on Windows, with its `--helper` and `--node` paths filled in:

   ```sh
   cd ~/Projects/my-project
   path/to/herdr-review/install.sh
   ```

3. On Windows, find the machine's name in Herdr: run `herdr-app ls` and look at the `machine` field
   of that space.
4. On Windows, in Git Bash (it comes with Git for Windows), clone this repo and install with the
   command from step 2 and the name from step 3:

   ```sh
   git clone https://github.com/harriesdev/herdr-review-plugin.git
   bash herdr-review-plugin/install.sh --machine <name> \
     --helper /home/you/Projects/my-project/herdr-review/bin/pr-review.mjs \
     --node /home/you/.nvm/versions/node/v22.14.0/bin/node
   ```

   If Herdr's home on Windows isn't `~/.config/herdr-app`, set it first:
   `export HERDR_APP_HOME=<Herdr's home>`. Add `--layout` for the layout whose Changes button opens
   `pr-changes`; that needs Node on Windows.
5. In Herdr on Windows, open **PR reviews** from the command palette. It lists the reviews on the
   other machine. A tab named `PR <n>` or `Review PR <n>` shows that PR's review in Changes, in
   any space.

To update, `git pull` and install again on both machines: on the reviews' machine as in step 2, on
Windows with the same command as in step 4.

## Use

### The Changes panel (`pr-changes`)

On a tab named `PR <n>` or `Review PR <n>` (case and `#`/`-` don't matter), Changes shows that PR's
review: its diff and the agent's comments, with Submit and Approve. When the review file isn't
written yet it says so and looks again every 5 seconds. On every other tab it's Herdr's own Changes
view of the tab's working tree. Narrow panels get a one-column layout: unified diff, files and
comments above it. **⧉**, next to ↻, opens the review in its own `Review PR <n>` tab (or shows that
tab when it's already open) without fetching the branches again.

The panel and the tab save to the same comments file. Each picks up the other's changes within a
few seconds, except while it has an editor open or a save under way.

### The PR reviews tab (`pr-review`)

- Command palette → **PR reviews** opens a tab listing the reviews, newest first. Click one to
  load it.
- `node herdr-review/bin/pr-review.mjs open <pr>` opens one review straight away in a new tab.
- **Sidebar:** the PR's files, then every comment. The box next to a comment approves it for
  posting. Click the comment to jump to it in the diff, outlined; it doesn't open the editor. A
  general comment, or one on a file that isn't in the diff, opens the editor instead.
- **Views:** a PR opens in the split view, which lists every file one after another: each
  change, and each commented line, with 3 lines around it, the rest folded into "⋯ n unchanged
  lines". Scroll through the whole PR; clicking a file in the sidebar jumps to its header. The
  unified view shows one file whole; click a file in the sidebar to switch. Narrow panels always
  use the unified view.
- **Diff:** click a comment card to edit it. Click a line to write your own comment on it (on a
  removed line, the comment goes on the old file). **+ General comment** adds one with no line.
  Marks beside the scrollbar show where the changes (green added, red removed, yellow changed in
  split view) and comments (accent colour) are, when the diff is longer than the pane.
- **Editor:** Approve (saves and approves), Save, Reset (puts back the agent's text), Delete (your
  own comments only). Ctrl+Enter saves and Esc closes.
- **Submit · n** asks first, then posts every approved comment that isn't posted yet, each as an
  active thread on its file and line. **Approve** asks first, then votes Approve.
- Both are noted under `## Posted` in the review file, like `/code-reviewer` does.

Optional keys in `keys.json`: `pr-review.submit`, `pr-review.approve`, `pr-review.view` (switch
between unified and split), `pr-review.reload`.

## Configuration

`herdr-review/config.json`, every key optional:

```json
{
  "workspace": "/home/you/Projects/my-project",
  "workDir": ".work",
  "prFolder": "PR-{pr}",
  "review": "*code-review.md",
  "org": "my-org",
  "project": "My Project",
  "azureConfigDir": "~/.config/my-az"
}
```

| Key | Env override | Default | What it is |
|---|---|---|---|
| `workspace` | `PR_REVIEW_WORKSPACE` | the current folder | where the agent works; a PR's repo is looked for here by name |
| `workDir` | `PR_REVIEW_WORK_DIR` | `.work` | the folder of PR folders, relative to the workspace |
| `prFolder` | `PR_REVIEW_PR_FOLDER` | `PR-{pr}` | a PR's folder name; `{pr}` is the PR number |
| `review` | `PR_REVIEW_FILE` | `*code-review.md` | the review file in a PR's folder: `*` and `?` wildcards, the last match by name wins |
| `org`, `project` | `ADO_ORG`, `ADO_PROJECT` | the workspace CLAUDE.md's `- Code:` line | the Azure DevOps organization and project |
| `azureConfigDir` | `PR_REVIEW_AZ_DIR` | `AZURE_CONFIG_DIR`, else az's own | the az CLI login to use |

`PR_REVIEW_CONFIG` points at another config file. The CLAUDE.md line looks like
`- Code: Azure DevOps, organization my-org, project "My Project"`.
`node herdr-review/bin/pr-review.mjs config` prints the settings it resolved.

## How it works

`mod/` is the Herdr view. It does no Azure DevOps, git or file work itself: it calls
`bin/pr-review.mjs`, which prints one JSON object per command, and reads the comments file. It does
both on the machine named in `mods/pr-review/config.json` (`machine`; none means this one).

| Command | What it does |
|---|---|
| `list` | the reviews in the work folder |
| `find <pr>` | the path of the PR's review file, or null while there is none (the panel polls it) |
| `load <pr> [--no-fetch]` | reads the PR with `az repos pr show`, fetches its branches in the local clone (`<workspace>/<repo>`, else `repo` in the PR's folder), and diffs the merge base with the PR's latest commit. Reads your earlier threads on the PR |
| `save <pr> <json>` | saves the comments' text, approval and your own comments |
| `post <pr>` | posts the approved comments with `az devops invoke` (pullRequestThreads, api 7.1) |
| `approve <pr>` | `az repos pr set-vote --vote approve` |
| `config` | prints the settings it resolved |
| `open <pr>` | `herdr-app do tab.new --mod pr-review --props {"pr": n}` |

The comments live in a sidecar next to the review, named after it: `30-code-review.md` gets
`30-code-review.comments.json`. It
starts from the review's findings (Critical, Major, Minor and Questions; each finding's
`**Comment:**`, or the finding itself when there's none) with nothing approved. When the agent
rewrites the review, findings whose comment didn't change keep your edits, and your own comments
and posted ones stay.

## Limits

- `panel/worktree.js` is a copy of Herdr's `changes` mod (Apache 2.0, see `THIRD-PARTY-NOTICES`). It
  won't get Herdr's fixes to that mod: copy the new `~/.config/herdr-app/mods/changes/main.js` over it
  and keep the `export class Worktree` line.
- Line numbers are the PR's latest commit. If the PR gets new commits after it's loaded, Submit is
  refused until you reload and check that the comments still sit on the right lines.
- Diff rows can't have buttons of their own: Herdr's virtual list allows one click handler for
  the whole list. That's why the one-click approve is in the sidebar and the card opens the editor.
- No syntax highlighting. The unified view opens at the file's first change or comment. Files over
  20,000 lines are cut short.
- A comment on a line that isn't in the file's diff shows at the top of that file, marked "outside
  the diff". It still posts to that line.
- Folds don't open: switch to the unified view to read the whole file.

## Tests

```sh
npm --prefix herdr-review test
```

The helper tests run every command against a throwaway git repo and a stand-in `az`, so nothing
reaches Azure DevOps.
