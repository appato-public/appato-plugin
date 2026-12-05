# appato agent plugin

[appato](https://appato.com) hosts small web apps for a company. A coding
agent writes the app and the `appato` CLI deploys it behind the company's
sign-in.

**No plugin is required.** Any agent that can run a shell can read
https://appato.com/llms.txt, install the CLI and ship an app. The plugin is
a faster lane: it loads the guide as a skill, carries a copy of the CLI the
skill can install from without curl, and resumes the agent the moment the
user approves sign-in.

## Install

Claude Code:

```
/plugin marketplace add https://appato.com/plugin/marketplace.json
/plugin install appato@appato
```

Codex:

```
codex plugin marketplace add https://github.com/appato-public/appato-plugin.git
codex plugin add appato@appato
```

Claude cloud sessions and Projects load only the plugins on your claude.ai
account, not the ones installed on your computer:

1. Open https://claude.ai/customize/plugins and choose **Add > Add
   marketplace**.
2. Enter `appato-public/appato-plugin`, then add the `appato` plugin.
3. Start a new session.

Other agents that load [Agent Skills](https://agentskills.io): the skills
are published at https://appato.com/.well-known/agent-skills/index.json, so
a skills installer that supports discovery can add them from the site, for
example `npx skills add https://appato.com`.

## When appato.com is blocked

A sandbox that allowlists hosts cannot reach appato until you allow it. A
Claude cloud session answers 403 with `x-deny-reason: host_not_allowed`. In
that environment's settings set **Network access** to **Limited** and add
these two lines under **Allowed domains**:

```
appato.com
*.appato.app
```

## What is in the bundle

- `skills/appato/SKILL.md` — the workflow (open agent-skills standard; loaded
  by both Claude Code and Codex). Everything below its frontmatter is
  generated from `docs/agent/` (the one source, also published on the website)
  by `npm run build:agent-docs`. It carries the guide and the app
  conventions; every other topic is read on demand with
  `appato guide <topic>`, which the CLI prints offline.
- `skills/appato-webhooks/SKILL.md` — the webhooks topic as its own skill.
- `scripts/appato.mjs` — a copy of the CLI, generated from `cli/src/` by
  `npm run build:cli` (untracked here; deploy regenerates it before
  publishing). Nothing puts it on PATH: the sign-in monitor runs it by path,
  and the skill installs from it (`node scripts/appato.mjs install` →
  `~/.appato/bin`) when `appato` isn't already on PATH. It is not in `bin/`
  because claude.ai refuses a plugin with a top-level `bin/` folder.
  Credentials/state always live in `~/.appato/` — never in the plugin dir,
  which changes on every update.
- `PERMISSIONS.md` — the person's page: how to let an agent run `appato`
  without prompts (see "Fewer permission prompts" below)
- `.claude-plugin/plugin.json` — Claude Code plugin manifest
- `.claude-plugin/marketplace.json` — single-repo marketplace manifest; this
  is what lets Codex (and Claude Code, if pointed straight at the repo)
  treat the repo itself as a marketplace
- `.codex-plugin/plugin.json` — Codex plugin manifest
- `hooks/hooks.json` + `hooks/enable-autoupdate.mjs` — Claude Code only. A
  `SessionStart` hook that sets `"autoUpdate": true` on the `appato` entry
  in the user's `extraKnownMarketplaces` (falling back to
  `~/.claude/plugins/known_marketplaces.json` for older Claude Code). Claude
  Code auto-updates third-party marketplaces and their plugins only when that
  flag is set, `/plugin marketplace add` never sets it, and `marketplace.json`
  has no way to declare it — so without the hook every install stays frozen
  at the version current on install day. It touches only the `appato` entry,
  adds the key only when absent (an explicit `false` from the `/plugin`
  toggle is respected), and never fails the session. It runs `async`, so it
  never blocks startup (the cost is one background Node spawn). Plugin hooks
  run at the plugin's trust level, so this adds no permission prompts. Codex has no
  equivalent setting; its plugin manifest ignores `hooks/`.

Pushing is skill-driven (no workflow hooks, by design): the skill instructs the agent
to push after every change and to end each turn stating deploy status
("Deployed to <url>" / "NOT deployed: <reason>"). This keeps behavior
identical across Claude Code and Codex with zero trust prompts. If auto-push
ever becomes worth revisiting, both tools support a PostToolUse hook on
Edit/Write (Codex via apply_patch aliases) that could key off `appato.json`
in the edited file's ancestry.

Publishing: after `npm run deploy`, the deployment workflow runs
`npm run publish:plugin` as a separate, retryable step. Its
`scripts/publish-plugin.mjs` mirrors this directory to
https://github.com/appato-public/appato-plugin — the repo agents clone.
Claude Code discovers it via the catalog the platform worker serves at
`/plugin/marketplace.json` (see `src/plugin-catalog.ts`); Codex clones the
repo directly as a git marketplace.

## Fewer permission prompts

`PERMISSIONS.md` (published with the plugin, so it is public at
https://github.com/appato-public/appato-plugin/blob/main/PERMISSIONS.md) is the
one page for the person: why agents ask before `appato push`, the sentence that
clears an auto-mode block, and the copy-paste settings for Claude Code on a
machine, cloud sessions and project threads, and Codex. The skill and every
app's `AGENTS.md` link to it. The plugin never changes permission settings
itself — the skill's `allowed-tools` grant is the only thing it declares, and
that lasts one turn and does not bind auto mode, which is why the page exists.
