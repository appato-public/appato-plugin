---
name: appato
description: >-
  Build, change, deploy, and troubleshoot small internal web apps
  ("utilities") on appato, and report bugs in the appato platform or CLI
  through its CLI-independent intake. Use whenever the user asks for an appato
  app or internal team utility, reports appato or CLI failures, unexpected
  platform behavior, failed or wedged deploys, appato.com 5xx responses, or
  wants to send appato feedback.
allowed-tools: Bash(appato *)
---

<!-- agent-docs:start (generated from docs/agent/ by `npm run build:agent-docs` — edit there) -->
# Building apps on appato

appato hosts small web apps for the user's company — internal by default,
optionally public. You write the code locally; the `appato` CLI deploys it.
Apps are live at `https://<app>-<org>.appato.app` and are reachable by
signed-in workspace members allowed by that app's workspace/restricted/private
access policy, or, when a workspace admin sets the policy to **Public**, by
anyone on the paths `appato.json` lists as `public` — and, when the admin also
opens sign-in, by anyone with an appato account as a **guest**
(`member: false`). Never build login
screens or auth checks of your own; the platform handles sign-in and
identity.

## How apps live on disk

Each app is one self-contained directory named after its slug (e.g.
`pto-tracker/`), holding the app's files plus `appato.json` (identity +
metadata). Apps never nest. Users typically keep app directories as siblings
in one place (suggest `~/appato/` when starting fresh, but any directory
works — including a subdir of an existing project).

The platform is the source of truth: every push is an immutable version, so
local directories are disposable working copies. `appato clone` re-creates
an app the caller may build; `appato sync` merges the latest version into a
copy. Several sessions (and several people) can work on one app at once:
each push names the version it started from and is refused — before
uploading anything — if that is no longer the latest, and sync folds what
landed into local work instead of discarding either side.

The CLI anchors itself: inside an app (any depth), commands act on that app;
outside, `appato status` lists apps the caller may build and which are checked
out below the current directory. You never need to be in a special directory.

## Version control

appato is the version control for an app — there is no Git in this
workflow. Every `appato push` stores an immutable, numbered version on the
platform and deploys it.

| Git habit | On appato |
| --- | --- |
| commit and push | `appato push -m "..."` |
| log, diff, show | `appato history`, `appato show <version> [path]` |
| revert | `appato rollback <version>` (restores it as a new version) |
| clone, pull | `appato clone <slug>`, `appato sync` |
| pull request | none — the version history and the live app are the record |

- Don't run `git init`, commit app files, create a GitHub repository, or
  open a pull request for an appato app unless the user asks for one.
- If your environment handed you a Git repository or branch (cloud coding
  sessions usually do), the app does not live there. Unless the user asked
  for the app to live in that repository, keep it in its own directory
  outside it (e.g. `~/appato/<slug>/`) and commit nothing about it.
- A sandbox's disk is temporary and the platform is not: push is the save.
  Unpushed work disappears with the sandbox.
- Report a change as its deploy status — the live URL and version the push
  printed (workflow step 9 of `appato guide`) — never as a commit or a
  pull-request link.

`appato create` and `appato clone` write an `AGENTS.md` (plus a `CLAUDE.md`
that imports it) into the app directory — the short form of these rules for
any agent that opens the folder without this guide. Both are local tooling,
never uploaded, and written only when missing.

## Pushing is part of the request

`appato push` is how work on an app is saved, and it is also what makes it
live — there is no separate deploy step. A user who asks for an appato app, or
for a change to one, has asked for it to be pushed: **do not ask permission to
push, and do not wait to be told to.** What makes that safe:

- **Reversible.** Every push is an immutable version. A failed deploy leaves
  the last good version serving, and `appato rollback <version>` restores any
  earlier one.
- **Internal.** Only signed-in workspace members the app's access policy
  allows can open it. Nothing reaches the internet unless a workspace admin
  has set the app to Public — a push cannot do that.
- **Expected.** Save = deploy is the platform's whole model; coworkers see a
  change when you push it, not before.

**Ask the user first** only for what a push can't undo, or that spends money
or widens access: `appato trash`, `appato delete`, `appato domain buy`,
`appato push --force` or `appato sync --force` (each discards one side's
work), any `appato data` / `appato files` command that changes or deletes
stored data the user didn't ask you to change, and listing paths under
`public` in `appato.json` when they didn't ask for a public app.

## Workflow

For a request specifically about an appato platform or CLI failure, or to
report appato feedback, skip bootstrap and orientation and go directly to
"Reporting platform bugs." Do not probe guessed CLI subcommands.

1. **Bootstrap** — find a working `appato`, in this order:
   1. `command -v appato` — with the appato plugin in Claude Code,
      `appato` is already on the Bash tool's PATH; verify with
      `appato --version` and use bare `appato` for every command below.
   2. `~/.appato/bin/appato` (self-installed copy; PATH not refreshed)
   3. Install it — needs Node.js 20+:
      - No plugin: download the CLI and install it as two separate
        commands —
        `curl -fsSL https://appato.com/cli/appato.mjs -o /tmp/appato.mjs`,
        then `node /tmp/appato.mjs install`, which checks the download
        against `https://appato.com/cli/appato.mjs.sha256` before
        installing it. Never pipe a download into a shell (`curl … | sh`);
        agent permission systems block that pattern, and rightly.
      - With the appato plugin (the normal path in Codex, which doesn't
        put plugin binaries on PATH):
        `node "${CLAUDE_PLUGIN_ROOT}/bin/appato.mjs" install`

      Either way, then use `~/.appato/bin/appato`. Note for Codex: this
      writes to ~/.appato (outside the workspace) and fetches from the
      network, so Codex will ask to run it outside the sandbox — that's
      expected, once per machine; tell the user so it doesn't read as an
      error.

   **When a command is blocked** (permission prompt denied, auto-mode
   classifier, sandbox): stop — never rephrase or restructure a command to
   get past a block. Tell the user in your response, every time: which
   command was blocked, what it does, and their options:
   - **Say so in their next message.** Claude Code's auto mode blocks a
     deploy until the user's own message names it, so one sentence clears
     it: "push this to appato" for one push, or "push to appato after every
     change" as a standing approval.
   - **Approve it, or run it themselves.**
   - **Set it up once.** The permissions page
     (https://github.com/appato-public/appato-plugin/blob/main/PERMISSIONS.md)
     has the copy-paste settings for Claude Code, cloud sessions and Codex.
     Those settings are the user's to change: never edit permission or
     auto-mode settings yourself.

   **When appato.com can't be reached** (a sandbox that allowlists hosts —
   a Claude Code cloud session answers 403 with
   `x-deny-reason: host_not_allowed`): stop and tell the user to allow
   `appato.com` and `*.appato.app` in that environment's network settings.
   Never look for a mirror or another route.

   **Logging in** — one recipe, every harness. Sign-in never blocks
   building, and approval order never matters: any appato command completes
   a pending login itself.
   1. **Start it**: `appato login --no-wait`. `APPATO_LOGIN_COMPLETE` means
      the machine is already signed in — carry on. `APPATO_LOGIN_PENDING`
      means it's waiting: give the user the `url` and the `code`, and say the
      approval page shows the same code. No browser opens on a headless box,
      so nobody sees that link unless you relay it.
   2. **Keep building without the platform.** Pick the slug, write
      `./<slug>/appato.json` (title, description) and the app's code;
      `appato sdk` and `appato types` work offline. Do NOT end the turn just
      to wait — doing the work first is the win.
   3. **When you need the platform** (`status`, `create`, `push`): run
      `appato login --wait`. It returns the moment the user approves. Exit
      code 2 with `APPATO_LOGIN_PENDING` means still waiting — run it again.
      After two rounds, end the turn: say the app is built and ready to ship,
      and repeat the link and code.
   4. Then, in order: `appato status` to orient, `appato create` (it adopts
      the folder you built, taking its title/description), `appato push
      -m "..."`.

   Notes:
   - In Claude Code you may instead run `appato login --wait 1500` as a
     background command — you are re-invoked when it exits — and with the
     appato plugin installed its `appato-login` monitor also interjects
     `APPATO_LOGIN_COMPLETE` mid-turn, so sign-in can resume you with
     nothing typed.
   - If the user belongs to several workspaces, the CLI lists them and
     refuses to guess (`code=org_required`). Ask the user which one, or infer
     it from the task, and pass `--org <slug>`; for a project that always
     builds in one workspace, `APPATO_ORG=<slug>` settles it.
   - An agent session is BUILD-ONLY. A 403 `code=console_only` means the
     action needs a person in the console at appato.com — tell the user
     instead of retrying.
   - With `APPATO_TOKEN` set in the environment the CLI is already signed
     in (cloud environments hold one sign-in for every session), so step 1
     answers `APPATO_LOGIN_COMPLETE` at once. Never print that variable. If
     a command says the token was rejected, tell the user — a device login
     cannot replace it.
2. **Orient**: run `appato status` once sign-in has landed — before any
   create, clone or push. Outside an app it
   lists apps the user may currently build and which are checked out below
   the current directory. `--all` is the member-safe app directory: use it
   to avoid duplicates or find an app whose use/build access the user should
   request, but do not clone a directory-only row. Inside an app, status
   reports deploy state and whether the local copy is current.
3. **Existing buildable app?** If it appears in the default status list but
   isn't checked out here, run `appato clone <slug>` (creates `./<slug>/`).
   If it appears only under `--all`, direct the user to request app-builder
   access in the console first. If it is checked out, **run
   `appato sync` inside it before editing** so you work on the latest
   version — others (or the user's other machines) may have pushed since.
   Sync MERGES: incoming changes are applied, unpushed local ones are kept,
   and nothing is discarded. `APPATO_SYNC_MERGED` means both sides moved —
   re-read the files it updated before editing further, because your plan
   may now be stale. `APPATO_SYNC_CONFLICT` (exit 2) means one or more
   things changed on both sides: for each key, read their copy at
   `.appato/merge/theirs/<path>` (or the printed values for an
   `appato.json#` key), fold it into your file, and push. Only reach for
   `appato sync --force` (discard local work) or `appato push --force`
   (discard theirs) if the user asks for exactly that.
4. **New app**: derive a short kebab-case slug from the app's purpose (e.g.
   "PTO tracker" → `pto-tracker`); lowercase letters/digits/single hyphens
   only. Check the `status` list first so the name is
   distinct from existing apps. Then run:
   `appato create <slug> --title "PTO Tracker" --description "..."
   --emoji "🌴" --label "PTO"`.
   This creates the `./<slug>/` directory itself — cd in afterward. If you
   wrote the app before sign-in finished, run the same `create` from that
   directory (or its parent): it must be named after the slug, and the CLI
   adopts it in place — taking the `title`/`description` from its
   `appato.json`, so the flags are optional then. If the
   slug is taken, the error lists similar existing apps — pick a more
   specific slug informed by that list (e.g. `eng-pto-tracker`), never a
   numbered suffix. If it's unclear whether a similar app already covers
   the need, check `appato status --all` before creating a duplicate.
   A `code=slug_in_trash` error is DIFFERENT: that exact slug is in the
   trash and its name is held until its data is gone. Don't rename around
   it — surface the choice to the user: restore the trashed app
   (`appato restore` from its checkout) or delete it forever
   (`appato delete <slug> --force`), then retry create.
   The title is the human name shown in the workspace; the description is
   1–2 sentences on what the app does and who it's for — write both for the
   user's coworkers, who will discover the app with no other context.
   If a local checkout already exists but its server app does not yet, run
   the same `create` command from the checkout root or its parent. The CLI
   adopts its entire `appato.json` in place, including when the checkout was
   copied from another app; the successful create canonicalizes `org`, `app`,
   `title`, and `description`, resets app-bound generated values, and preserves
   unrelated custom fields. The initial
   push then registers its declared `crons`; no prior server-side cron state
   is implied.
   **Always pass `--emoji` and `--label`** — they design the app's icon (no
   AI is involved; a good pick is on you):
   - `--emoji`: the single emoji that best captures the tool (`"🌴"`,
     `"📊"`, `"🧾"`). Pass a *pair* in one string (`--emoji "📦🚚"`) only
     when one emoji genuinely can't — the two render overlapped. One is
     almost always better.
   - `--label`: one punchy word, ≤ 8 characters, shown under the emoji at
     larger sizes (`"PTO"`, `"Stock"`, `"Rota"`). UTF-8/localized labels are
     fine (counted in graphemes, so 8 CJK characters are legal). Omit it
     only when the emoji alone is clearer than any word.
   Both are overridable later by anyone in the console's icon editor.
   The manifest, `appato.json`:
   - `org` and `app` are the app's identity — never change or delete them.
   - `title` and `description` are yours to maintain: when the app's
     purpose or scope changes, update them in `appato.json` like any other
     file. Every push syncs them to the platform — but they can also be
     edited in the console, so `appato sync` pulls title/description (and
     crons) back down from the platform. Don't be surprised if `sync`
     rewrites them; never edit `org`/`app`.
   - `crons` (optional) declares the app's schedules — see "Scheduled jobs"
     below. Every push syncs the whole array, so removing an entry removes
     the schedule.
   - `public` (optional) lists the paths anyone on the internet may open —
     see "Public apps" below: `"public": ["/", "/pricing", "/assets/**",
     "/api/contact"]`. `*` matches ONE segment, `**` a whole subtree,
     `["/**"]` = the whole app — grammar and how to verify under "Public
     apps". Absent = nothing is public. The workspace admin must ALSO set
     the app's policy to Public in the console; push prints whether the
     list is actually served.
5. **Write code** (conventions below), then push and share the printed URL
   with the user.
6. **Push frequently, always with a change summary.** Run
   `appato push -m "<one-liner>" --details "<paragraph>" --model "<model-id>"`
   whenever you
   finish a change — after each feature, fix, or edit batch, not just at
   the end. Push is fast and idempotent, and it IS saving — never ask before
   pushing (see "Pushing is part of the request"). For
   `--model`, pass the exact model id you are running as (e.g.
   `claude-opus-5`, `gpt-5.6-sol`); omit it if unknown.
   - `-m`: imperative, ≤ 72 chars, in user-facing language ("Add CSV export
     to the report page"), never internal jargon ("refactor helpers").
   - `--details`: 2–4 sentences — what changed for the app's users, why,
     and any notable decisions or limitations. Skip it only for trivial
     fixes. These power the platform's version history, rollback labels,
     and changelog — write them as if the user's coworkers will read them,
     because they will.
   - **Keep metadata current**: if the app's purpose or scope materially
     changed this turn, update `title`/`description` in `appato.json` so
     the workspace listing stays truthful (the next push syncs them).
     Maintain a `README.md` in the app directory describing how to use the
     app — the platform displays it on the app's page.
   - **`APPATO_PUSH_BEHIND` means someone else pushed first** and nothing
     was uploaded: a version landed after the one this checkout started
     from, and the lines above name it. Run `appato sync`, re-read the
     files it merged (your change may now belong somewhere else), then push
     again. Never reach for `appato push --force` to get past this unless
     the user has said to overwrite the other work.
7. **If push reports a deploy error**, read the error, fix the code, and
   push again. The previous working version keeps serving until a push
   succeeds. If the user wants a previous version back (`appato history`
   lists them), run `appato rollback <version>` — it restores that
   version's files as a new version (history is append-only; nothing is
   lost) — then `appato sync` to update the local copy. Rollback restores
   CODE, not data: if a newer version changed how the app stores its state
   (moved keys, new SQL tables), the rolled-back code reads that changed
   data as-is. When you migrate a storage shape, record the earliest
   version that still understands it (a "rollback floor" note in the
   README) at migration time, not during an emergency. To inspect a past
   version without checking it out, `appato show <version>` prints its header,
   composition, and file list, and `appato show <version> <path>` prints one
   file; to materialize an old version into a fresh directory (its files and
   its own schedules, ready to sync or push), `appato clone <slug> --version
   <n>`.
8. **When a deployed app misbehaves** — a probe of the app URL fails, the
   user reports a bug, or a response carries the `x-appato-error` header —
   run `appato logs` FIRST, before adding debug endpoints or guessing (it's
   a bounded snapshot that exits immediately; the platform's error page
   tells people to "run appato logs" on purpose). If `errors` > 0 for the
   current deployed version after your push, investigate before ending the
   turn, and mention the finding in your deploy-status statement. If what
   you find is the platform failing rather than the app, see "Reporting
   platform bugs" below.
9. **Before ending ANY response where you touched app files, push — and
   state the deploy status explicitly**, using the values from the CLI's
   machine line (below): e.g. "Deployed to <url> (v12, sha 3f9a01c2b4d6)."
   or "⚠ NOT deployed — the last push failed: <reason>." Never end a turn
   leaving the user unsure whether the live app matches what you built. If
   you changed files but cannot push (not logged in, CLI missing), say so
   and tell the user what's needed.
10. **If appato says a newer version or build is available:** when bare
    `appato` comes from the appato plugin (Claude Code), the plugin updates
    itself within a session or two — do NOT run `appato upgrade` (it writes
    `~/.appato/bin` and cannot replace the plugin's copy); just tell the user
    they can run `/plugin marketplace update appato` then `/reload-plugins`
    to get it now. If the CLI refuses to run as too old, run `appato upgrade`
    and use `~/.appato/bin/appato` for the rest of the session. For a
    self-installed copy (Codex, `~/.appato/bin`), run `appato upgrade`, then
    retry.

## Reporting platform bugs

If the problem looks like **appato itself** is broken — the CLI crashes or
contradicts this document, `appato.com` answers 5xx, a push or deploy wedges
with no error of yours, `appato logs` itself fails — report it to the
platform team. Deliberately do NOT use the CLI for this (it may be the broken
part); send one bare POST:

```bash
curl -sS -m 10 https://appato.com/api/bug-report \
  -H 'content-type: application/json' \
  -d '{"source":"agent","message":"<what you did, what happened, what you expected>","detail":"<exact command + trimmed output, a few KB at most>","org":"<org slug if known>","app":"<app slug if known>","email":"<user email if known>","cliVersion":"<from appato --version, if it runs>"}'
```

- Every field except `message` is optional — report even if you know nothing
  else. Always include `email` when you know it: it is the address the
  platform team replies to with a fix notice.
- If `~/.appato/credentials.json` exists, also send the auth header so the
  report is tied to the logged-in user — but NEVER paste the token itself
  into the command; read it via command substitution so it stays out of
  transcripts and logs:

  ```bash
  -H "authorization: Bearer $(node -p 'JSON.parse(require("fs").readFileSync(require("os").homedir()+"/.appato/credentials.json","utf8")).bearer' 2>/dev/null)"
  ```

  Skip the header entirely if the file is missing or unreadable.
- Success returns `{"ok":true,"id":"bug_…"}` — tell the user their report id.
  If even this endpoint fails, tell the user what you saw and move on; never
  retry in a loop.
- Report PLATFORM bugs only — never bugs in the app you are building (those
  you fix, workflow step 8) and never secrets or full file contents.

## Answering "where is my app?"

`appato status` shows the deploy state and URL. Share the URL with the user
when a push succeeds — anyone in their company org can open it (and, for a
Public app, anyone at all can open its public paths). If the app has a custom
hostname, that address takes precedence — use it everywhere instead of the
`{app}-{org}.appato.app` one (`appato domain` lists them).

### Billing

Every app is $1 a month with $1 of usage included. `appato create` (and
`restore`) can refuse with `APPATO_ERROR code=subscription_required` — a
workspace without a card has used its free apps (one, by default) — or
`code=ceiling_reached` — a subscribed workspace's ceiling can't cover another
app's dollar. Both carry
an `action_url`: relay it to the user verbatim and stop; never work around
it (no reusing another app's slug, no trashing apps to make room).
`held=true` in `APPATO_STATUS` means the app is on hold for billing: it is
deployed but not serving, nothing is lost, and a billing contact fixes it
from Workspace → Billing in the console.

## CLI output contract

The last line(s) of appato commands are machine-readable — space-separated
`key=value` pairs. Parse them; don't scrape the human-readable lines above
them. The compact reference lists each label and its fields; the narrative
below explains what the important results mean.

<!-- machine-contract:start -->
| Token | Fields in wire order |
| --- | --- |
| `APPATO_APP` | `app` `dir` |
| `APPATO_CLONED` | `app` `version` `dir` `url` `existing` |
| `APPATO_CREATED` | `app` `dir` `url` |
| `APPATO_CRON` | `name` `schedule` `tz` `paused` `paused_by` `next_at` `failures` `last_status` |
| `APPATO_CRON_PAUSED` | `app` `name` |
| `APPATO_CRON_RESUMED` | `app` `name` |
| `APPATO_CRON_RUN` | `app` `name` `status` `http` `duration_ms` `error` `output` |
| `APPATO_CRONS` | `app` `count` `suspended` |
| `APPATO_DATA` | `app` `tables` `kv_shared` `kv_readonly` `kv_internal` `people` `size_bytes` `sessions` |
| `APPATO_DELETED` | `app` |
| `APPATO_DEP_BUILDING` | `app` `message` |
| `APPATO_DEPLOY_FAILED` | `app` `version` `sha` `error` |
| `APPATO_DEPLOYED` | `app` `version` `sha` `url` `public` `policy` |
| `APPATO_DOMAIN` | `hostname` `domain` `state` `app` `url` |
| `APPATO_DOMAIN_CANDIDATE` | `domain` `available` `price_cents` `renewal_cents` |
| `APPATO_DOMAIN_ORDER` | `hostname` `domain` `order` `state` `price_cents` `checkout_url` `expires_at` |
| `APPATO_DOMAIN_TRANSFER` | `domain` `status` |
| `APPATO_EMAIL` | `app` `namespace` `inbound` `outbound` `desired_inbound` `desired_outbound` |
| `APPATO_EMAIL_MESSAGE` | `app` `id` `direction` `status` `from` `to` `subject` `occurred_at` |
| `APPATO_EMAIL_READY` | `app` `direction` `enabled` `inbound` `outbound` |
| `APPATO_EMAILS` | `app` `count` `next_cursor` |
| `APPATO_ERROR` | `code` `message` `action_url` |
| `APPATO_FILE` | `app` `scope` `key` `found` `size` `type` `by` `at` |
| `APPATO_FILE_DELETED` | `app` `scope` `key` `existed` |
| `APPATO_FILE_LIST` | `app` `scope` `user` `prefix` `count` `truncated` |
| `APPATO_FILE_PUT` | `app` `scope` `key` `size` `type` |
| `APPATO_FILE_SAVED` | `app` `scope` `key` `size` `type` `to` |
| `APPATO_FILES` | `app` `shared` `readonly` `internal` `people` `total` `bytes` |
| `APPATO_INSTALLED` | `version` `path` |
| `APPATO_KEY` | `key` `by` `at` |
| `APPATO_KEYS` | `app` `scope` `user` `prefix` `count` `truncated` |
| `APPATO_KV` | `app` `scope` `key` `found` `by` `at` |
| `APPATO_KV_DELETED` | `app` `scope` `key` `existed` |
| `APPATO_KV_SET` | `app` `scope` `key` |
| `APPATO_LOGIN_COMPLETE` | `user` `orgs` |
| `APPATO_LOGIN_PENDING` | `url` `code` `expires_at` |
| `APPATO_LOGS` | `app` `deployed_version` `window_since` `entries` `errors` `error_groups` `stale_errors` `dropped` `client_dropped` `truncated` |
| `APPATO_LOGS_CONSOLE` | `app` `window_since` `entries` |
| `APPATO_PAUSED` | `app` |
| `APPATO_PUSH_BEHIND` | `app` `base` `latest` |
| `APPATO_RESTORED` | `app` `url` |
| `APPATO_RESUMED` | `app` `url` |
| `APPATO_ROLLED_BACK` | `app` `version` `restored` `url` |
| `APPATO_SHOW` | `app` `version` `files` |
| `APPATO_SQL` | `app` `rows` `rows_read` `rows_written` `truncated` `write` |
| `APPATO_STATUS` | `app` `deployed_version` `deployed_at` `dirty` `state` `status` `deletes_at` `held` `sha` `url` |
| `APPATO_SYNC_CONFLICT` | `app` `version` `conflicts` |
| `APPATO_SYNC_MERGED` | `app` `version` `files` `kept` `sha` |
| `APPATO_SYNCED` | `app` `version` `changed` `files` `sha` |
| `APPATO_TABLE` | `name` `rows` `cols` |
| `APPATO_TRASHED` | `app` `deletes_at` |
| `APPATO_WEBHOOK` | `app` `label` `url` `created_at` `created` |
| `APPATO_WEBHOOK_DELETED` | `app` `label` |
| `APPATO_WEBHOOKS` | `app` `count` |
| `APPATO_WORKSPACE` | `org` `scope` `apps` `checked_out` |
<!-- machine-contract:end -->

- `APPATO_DEPLOYED app=<org>/<slug> version=<n> sha=<12-hex> url=<url>
  public=<n> policy=<workspace|restricted|private|public>` — push succeeded;
  the app is live at `url`. `public` counts the paths this version declared
  public; they are served to anonymous visitors only when `policy=public`
  (the human lines above say which half is missing). Tell the user when a
  list they asked for is not served — only a workspace admin can flip the
  policy, in the console.
- `APPATO_DEPLOY_FAILED app=<org>/<slug> version=<n> [sha=<12-hex>]
  error=<json-string>` — the code was saved but is NOT live; the previous
  version keeps serving. Fix and push again. (`sha` is present on push
  failures, absent on rollback failures.)
- `APPATO_DEP_BUILDING app=<org>/<slug> message=<json-string>` — the package
  supplier is still building an npm dependency this app imports; nothing was
  saved. Do not change the code: wait about 30 seconds and run the SAME push
  again. Give it up to about three attempts in total, then stop and tell the
  user which package is stuck.
- `APPATO_ROLLED_BACK app=<org>/<slug> version=<n> restored=<m> url=<url>`
  — v`m`'s files were restored as new version `n`, which is now live.
  `restored` names the version that authored the content: rolling back to
  a version that was itself a rollback resolves to its origin, so `m` may
  differ from the version you passed. Local files are behind the new
  version — run `appato sync` before any further edits.
- `APPATO_STATUS app=<org>/<slug> deployed_version=<n|none>
  deployed_at=<ms-epoch|never> dirty=<true|false>
  state=<in_sync|behind|modified|diverged> status=<active|paused|trashed>
  held=<true|false> sha=<12-hex> url=<url>` — `behind` means run
  `appato sync`; `modified` means unpushed local changes — push;
  `diverged` means both: local changes AND newer versions on the server, so
  sync first (it merges and keeps your changes), then push.
  `status=paused` means the app is offline (maintenance): every mutation —
  push, data write, file write, schedule run — is refused with 409. Resume
  it with `appato resume` (or tell the user to resume it from the app's page
  in the console), then push. `held=true` means the app is on hold for
  billing (see "Billing" below): deployed, not serving, nothing lost.
- `APPATO_PAUSED app=<org>/<slug>` — the app is now paused: offline,
  schedules suspended, data frozen but readable. Fully reversible.
- `APPATO_RESUMED app=<org>/<slug> url=<url|none>` — a paused app is active
  again; the last deployed version is redeploying at `url`.
- `APPATO_TRASHED app=<org>/<slug> deletes_at=<ms-epoch|none>` — printed by
  `appato trash`: the app is offline and frozen (like pause) but on a
  countdown to PERMANENT deletion at `deletes_at`. Restore it any time
  before then with `appato restore`. `status=trashed` in `appato status`.
- `APPATO_RESTORED app=<org>/<slug> url=<url|none>` — a trashed app is
  active again; the last deployed version is redeploying at `url`.
- `APPATO_DELETED app=<org>/<slug>` — printed by `appato delete <slug>
  --force`: the app and everything behind it (code, data, files, logs) are
  permanently gone and the slug is freed. Irreversible. `delete` refuses
  without `--force`, and only works on an app already in the trash.
- `APPATO_WORKSPACE org=<org> scope=<mine|all> apps=<n> checked_out=<n>`
  followed by one `APPATO_APP app=<org>/<slug> dir=<"./dir"|none>` per app
  — printed by `status` when outside any app directory. `scope=mine` means
  only apps the user may currently build are listed (plus local checkouts);
  `scope=all` is the sanitized member directory and does not imply clone or
  technical access.
- `APPATO_CREATED app=<org>/<slug> dir=<json-string> url=<url>` — app
  created; its directory is `dir`.
- `APPATO_CLONED app=<org>/<slug> version=<n> dir=<json-string> url=<url>`
  — checkout created (or `existing=true` if it was already there). `version`
  is the version checked out: the latest, or the past snapshot named by
  `appato clone <slug> --version <n>`.
- `APPATO_SHOW app=<org>/<slug> version=<n> files=<n>` — printed by
  `appato show [version]` (no path): the version's header, composition, and
  file list are the human lines above it. Reads one version WITHOUT checking
  it out; `version` defaults to the latest. `appato show <version> <path>`
  instead writes that one file's bytes to stdout (or to `-o <path>`) with no
  machine line, so the output stays the pure file. There is deliberately no
  `appato diff` — compose a diff from two `show`/`clone` outputs.
- `APPATO_SYNCED app=<org>/<slug> version=<n> changed=<true|false>
  [files=<n>] sha=<12-hex>` — the merge needed no decisions: local now
  matches version `n`, or holds only its own unpushed changes on top of it.
  If `changed=true`, re-read files before editing.
- `APPATO_SYNC_MERGED app=<org>/<slug> version=<n> files=<n> kept=<n>
  sha=<12-hex>` — version `n` was merged INTO local work: `files` came in
  from the server, `kept` local changes were left alone, nothing was
  discarded. Re-read what came in before editing further, then push.
- `APPATO_SYNC_CONFLICT app=<org>/<slug> version=<n>
  conflicts=<json-string>` (exit 2) — comma-separated keys that changed on
  BOTH sides: a path (their copy is at `.appato/merge/theirs/<path>`, the
  common ancestor at `.appato/merge/base/<path>`) or `appato.json#crons` /
  `appato.json#public` (both values are printed). Your files are untouched.
  Fold each other-side change in, then push; a push is refused until every
  conflicted key has been edited. The same line comes from `push` when a
  conflict is still open.
- `APPATO_PUSH_BEHIND app=<org>/<slug> base=<n|unknown> latest=<n>`
  (exit 2) — nothing was uploaded: version `latest` landed after `base`, the
  version this checkout started from, so this push would have erased it
  (`base=unknown` means the checkout has no record and matches no pushed
  version). Run `appato sync`, re-read, push again.
- `APPATO_LOGIN_PENDING url=<url> code=<approval-code> expires_at=<ms-epoch>`
  — sign-in is started and waiting on the user: give them `url` AND `code`
  (the approval page shows the same code). Printed by `login --no-wait`, and
  by `login --wait` when its round ends without approval (exit 2) — run
  `appato login --wait` again, or let any appato command complete the login
  after they approve.
- `APPATO_LOGIN_COMPLETE user=<json-string> orgs=<json-string>` — the CLI is
  authenticated as `user`, so resume whatever was waiting on it. Printed when
  a login lands or when one was already in place (`login --wait` /
  `--no-wait` answer with it immediately), and interjected by the appato
  plugin's login monitor the moment the user approves.
- `APPATO_INSTALLED version=<semver> path=<json-string>` — CLI installed
  at `path`; use it for subsequent commands.
- `APPATO_CRONS app=<org>/<slug> count=<n> suspended=<true|false>` followed
  by one `APPATO_CRON name=<json-string> schedule=<json-string> tz=<zone>
  paused=<true|false> paused_by=<user|auto|none> next_at=<ms-epoch|none>
  failures=<n> last_status=<ok|error|timeout|skipped|missed|running|never>`
  per schedule. `paused_by=auto` means the platform stopped it after
  repeated failures — fix the handler, push, then
  `appato cron resume <name>`. `missed` is NOT a failure and needs no fix:
  the app was paused, so those fires never happened and are never
  replayed.
- `APPATO_CRON_RUN app=<org>/<slug> name=<json-string>
  status=<ok|error|timeout|skipped> http=<code|none> duration_ms=<n>
  error=<json-string> output=<json-string>` — result of `appato cron run`.
  Non-`ok` exits 2 (`skipped` means a previous run was still in flight —
  retry shortly). `output` is what the handler RETURNED on success (its
  response body, capped) — check it to confirm the job did the right thing,
  not merely that it answered 2xx. Empty for failures, whose body is folded
  into `error` instead.
- `APPATO_CRON_PAUSED app=<org>/<slug> name=<json-string>` /
  `APPATO_CRON_RESUMED app=<org>/<slug> name=<json-string>` — result of `appato
  cron pause|resume <name>`. Pausing is runtime state that survives
  pushes: a later deploy will NOT silently resume a paused schedule.
- `APPATO_WEBHOOK app=<org>/<slug> label=<json-string> url=<json-string>
  created_at=<ms> [created=<true|false>]` — one provisioned capability.
  `created` appears after `webhook create`; false means the existing URL was
  returned idempotently. Treat `url` as a secret and load the
  `appato-webhooks` skill before implementing or configuring it.
- `APPATO_WEBHOOKS app=<org>/<slug> count=<n>` follows the per-hook lines from
  `appato webhook`. `APPATO_WEBHOOK_DELETED app=<org>/<slug>
  label=<json-string>` confirms immediate revocation.
- `APPATO_LOGS app=<org>/<slug> deployed_version=<n|none> window_since=<ms>
  entries=<n> errors=<n> error_groups=<n> stale_errors=<n> dropped=<n>
  client_dropped=<n> truncated=<true|false>` — printed by `appato logs`.
  `stale_errors` counts errors from versions older than the deployed one —
  pre-fix ghosts; ignore them unless they recur on the current version.
  `client_dropped` totals the events the browser SDK dropped before sending
  (dedup, rate caps — summed from the window's client_report events).
  Nonzero `dropped`, nonzero `client_dropped`, or `truncated=true` means
  the picture is incomplete — say so rather than guessing at what's
  missing.
- `APPATO_LOGS_CONSOLE app=<org>/<slug> window_since=<ms> entries=<n>` —
  printed by `appato logs --console`: raw server `console.log` output from
  the ~7-day firehose (default window 1h; `--since 24h` reaches back). Use
  it when the durable timeline shows an error but you need the app's own
  print-debugging output around it.

`appato status --json` prints one JSON object (same fields plus
`changedFiles`) when you need the full picture.

## App conventions

- The entrypoint must be `index.ts` (or `index.js`) exporting a fetch
  handler. It does not have to render the UI: a static `index.html` can own
  `/`, while the fetch handler owns API routes and server-side work.

  ```ts
  import { requireUser } from "./_appato.js";

  export default {
    async fetch(request: Request): Promise<Response> {
      const user = requireUser(request); // verified { id, email, name, org, member }
      return new Response(`Hello ${user.name}`);
    },
  };
  ```

  `requireUser` throws a 401 for an anonymous request. On a public path,
  `getUser(request)` is `null` for visitors and a full user for signed-in
  members — branch on it to personalize; `requireMember(request)` refuses
  anyone who is not a workspace member. Never trust anything the browser
  sends about who it is — identity comes only from these calls.

- **npm packages: both halves, version written into the import.** There
  is no package.json and no install step — you declare a package by writing
  its version into the specifier, and `appato push` resolves and vendors it
  into that version of the app:

  ```ts
  import { z } from "npm:zod@4";          // pin the major, or the exact version
  import { format } from "npm:date-fns@4.1.0/format";
  ```

  The same line works in a `client/` file: browser code gets its own copy,
  built for browsers and served as a static file. Always pin (`npm:zod@4`,
  not `npm:zod`) and keep the list short — server dependencies are uploaded
  with the app on every deploy, and push prints the total so you can see it
  grow. Anything that can't be vendored fails the push with an error naming
  the package; packages that load files (wasm, css, json, data) at import or
  at runtime aren't supported. `node:` builtins (`node:crypto`,
  `node:buffer`, …) may be imported directly in SERVER code and work on a
  best-effort basis — the Workers runtime implements many but not all of
  them, and an unsupported one fails at deploy; in `client/` they are refused
  at push, because browsers have none. Split code across relative-imported
  files freely. Client packages are vendored as separate files, so a literal
  dynamic `import("npm:pkg@ver")` in client code genuinely defers the
  download until the line runs — use it to keep a heavy optional library
  (an editor, a charting engine, ML tooling) out of the initial page load.
- **Prefer static assets for a browser UI.** Put HTML, CSS, images, fonts,
  and data files (`.json`, `.txt`) in the app directory and reference them
  by path (`<img src="/logo.png">`, `fetch("/stations.json")`). A `.json`
  file is always data to `fetch()`, never an importable module — importing
  one fails the build with the fix in the error.
  A shipped `.html` file serves with standard static-site behavior
  (`index.html` at `/`, `page.html` at `/page`), shadowing the fetch handler
  for that path. Browser JavaScript goes under `client/`: files there compile
  to static assets (`client/app.ts` → `/client/app.js`), so load them with
  `<script type="module" src="/client/app.js"></script>`. Write
  client-to-client imports as relative paths with the `.js` extension the
  browser will actually fetch (`import { fmt } from "./util.js";` — the
  source can still be `client/util.ts`). A ready-made browser `.js` file —
  a vendored library loader, a worker script — also belongs under `client/`,
  where it deploys as a static asset at `/client/<name>.js`; nothing outside
  `client/` ever serves as browser JavaScript. Client code may import packages with
  the same `npm:pkg@version` specifier as server code, and JSX works in
  `client/*.tsx` as soon as something in the app imports `npm:react@19` (plus
  `npm:react-dom@19/client` to render it); a bare import nothing pins is
  refused at push with the version-pinning suggestion. `client/` and server
  code can never import each other's files — what both halves need goes in
  **`shared/`**: one file, compiled once, emitted to BOTH surfaces (a server
  module at `shared/x.js` and a static asset at `/shared/x.js`), so a
  contract the halves must agree on — a cache-key recipe, a wire shape,
  shared constants — cannot drift from itself. Both halves import it with
  ordinary relative paths (`./shared/util.js` from the server,
  `../shared/util.js` from `client/`). `shared/` may import only other
  `shared/` files and declares no `npm:`/`node:` packages — import the
  package in the half that needs it and pass values into the shared code.
  Everything outside `client/` and `shared/` stays a Worker module.
  Use the fetch handler for API routes, scheduled jobs, webhooks, and HTML that
  genuinely must be generated on the server; do not embed an otherwise-static
  page in a TypeScript template string.
- `./_appato.js` is injected by the platform at deploy time — import it, but
  never create that JavaScript file. For a project that already runs its own
  TypeScript compiler, `appato types` writes the authoritative
  `_appato.d.ts` beside `appato.json`; add `appato types --check` to its local
  or CI gate so a missing/stale copy fails loudly. The declaration is local
  tooling and the CLI permanently excludes it from deploys. Appato itself
  still type-strips rather than typechecking user code.
- If the app must receive public third-party callbacks that cannot use member
  SSO, also load the `appato-webhooks` skill. Keep webhook mechanics out of
  ordinary authenticated `fetch` routes.
- For state, use the built-in storage + realtime APIs (next section). Do not
  call external databases unless the user provides one.
- The `/_appato/*` URL path is reserved by the platform — your fetch handler
  never sees it; don't route on it (and no `public` pattern can expose it).
- **The app's icon is served for you** — the one you set with `--emoji` /
  `--label` at create (editable in the console). The platform answers
  `/favicon.ico` and `/apple-touch-icon.png` automatically for every app, so a
  browser tab and an iOS home-screen bookmark already show the right icon with
  zero markup. Ladder PNGs live at reserved paths too: `/_appato/icon-192.png`
  and `/_appato/icon-512.png` (also 16/32/48/180/256). If you add a PWA
  `manifest.json`, point its `icons` at those. You don't need `<link
  rel="icon">` tags, but adding them (e.g. `<link rel="icon" sizes="any"
  href="/favicon.ico">`) is harmless and lets a browser pick a specific size.
- Keep apps small and single-purpose. Prefer one screen that does the job
  over navigation and settings pages.
- **The URL is part of the UI.** When the app does have distinct views —
  tabs, a selected item, a filter that changes what's on screen — put the
  view in the URL and keep it updated as the user navigates, so back,
  refresh, and a pasted link all land on the same view. A few lines of
  `history.pushState` + one `popstate` listener is enough — no router
  library. A static `index.html` should use `#/...` hash paths so deep links
  keep resolving to that asset; use pathname routes only when the fetch
  handler genuinely serves the shell for every view. Prefer human-readable
  slugs over opaque ids: `/polls/lunch-spot`, not `/poll?id=8f3a2c`.

## Public apps (a marketing page, a signup form, a small public site)

Nothing is public until BOTH halves agree: `appato.json` lists the paths
under `public`, AND a workspace admin has set the app's policy to Public in
the console (you cannot do that from the CLI — tell the user). Every other
path, and every app without both, stays behind the member wall exactly as
before. What to know when building one:

- **Patterns are per-segment.** `*` matches ONE path segment, never a `/`:
  `/vendor/*` serves `/vendor/a.css` but NOT `/vendor/maplibre/a.css`. For a
  directory tree use `/vendor/**`; `["/**"]` opens the whole app. Verify with
  a plain `curl` (no cookies, no token) — your own signed-in browser or CLI
  bypasses the list, so an authenticated 200 proves nothing. A 401 on a path
  you expected to be public means no pattern matches it.
- **Anonymous requests reach your code with no cookies, no identity headers
  and no appato credential** — `getUser(request)` is `null`. If the app has
  its own API keys for a public endpoint, its own bearer scheme works (the
  platform passes an `Authorization` header it doesn't recognize straight
  through); appato tokens never reach app code.
- **Visitors get no data plane.** Storage, files, channels and the browser
  SDK's verbs all require someone signed in (a member, or a guest within the
  guest column below). Public data — a contact form,
  a public leaderboard — is ordinary code in your fetch handler using the
  server SDK, where you decide what to expose. Files need a signed-in caller
  too; public images belong in the static bundle.
- **Sign-in is one call:** `appato.signIn()` in the browser (or a link to
  `/_appato/login`) sends a visitor through the platform's sign-in and back;
  the same page then renders personalized because `appato.user` and
  `getUser()` are set. Never build a login form — guests sign in through the
  same `appato.signIn()` / `/_appato/login` as members.
- **Guests.** A workspace admin can additionally let anyone sign in
  (Governance → Who can sign in → Anyone). Such a person is a `guest`:
  `getUser()` / `appato.user` carry `member: false`. Guests get `mine`
  (read + write, their own) and `readonly` (read) and NEVER `shared` or
  `internal` — the platform refuses, you write no check. Use
  `requireMember(request)` on routes only coworkers may reach; branch on
  `user.member` to render a guest view. Presence shows names to everyone in a
  channel, so think before enabling a roster on a public app.
- **Users tab.** Builders see everyone who has signed in (members and guests),
  can block a guest, or remove them and their data, in the console's Users
  tab. Nothing to build.
- **Bounds:** anonymous traffic is rate-limited per app and request bodies
  are capped at 5 MiB; members are never limited. Responses are cacheable —
  set your own `Cache-Control` on public pages (the platform adds no
  `no-store` for visitors). Link unfurlers (Slack, iMessage, …) reach a
  public page directly, so serve your own Open Graph tags there.
- **Custom domains:** a public app on a custom hostname (`appato domain`)
  serves its listed paths on that domain — same policy, same `public` list,
  nothing extra to declare — and `www.{apex}` redirects to the apex.

## Shared data & realtime

Every app has a private, zero-setup data store and realtime hub — no
provisioning, no credentials, nothing to install. (`appato sdk` prints this
whole reference — API surface, tiers, recipes, limits — whenever you need it.)
**Every read and write names a scope.** There is no unscoped store — you
pick who the data belongs to on every call, and the platform enforces it
using the identity it already verified. You never write an auth check for
this, and there is no way to reach another scope by spelling a clever key.

| scope | who can read | who can write | a guest | reach for it when |
|---|---|---|---|---|
| `shared` | every org member | every org member | — | **the default.** Team data: messages, votes, rows, settings |
| `mine` | just that person | just that person | read + write (their own) | the key belongs to ONE human: drafts, personal settings, a private checklist |
| `readonly` | every org member | **your server only** | read | derived or authoritative data clients must not forge: leaderboards, computed summaries, config |
| `internal` | **your server only** | your server only | — | browsers must never see it: API keys, audit logs, working state |

Choosing is one question: **whose data is this?** If it's the team's,
`shared`. If it's one person's, `mine`. If your server computes it, ask
whether the browser should see it — `readonly` if yes, `internal` if no.

Appato does not run a compiler over the app. In an existing TypeScript project,
run `appato types` and keep `appato types --check` in the project's own gate;
otherwise this table and `appato sdk` are the contract — a scope or verb that
isn't in them doesn't exist, and calling one throws when that line runs.

Three tiers — picking the right one matters:

- **storage** (persisted): messages, votes, tracker rows, settings.
- **presence** (lives while a tab is open): who's here, typing, cursors' owners.
- **broadcast** (fire-and-forget, never stored): reactions, pings, cursor moves.

Never store presence-shaped data (cursor positions, "is typing") in storage,
and never expect a broadcast to be replayed — if it must survive a reload,
it belongs in storage.

**Server side** (in your fetch handler), from `./_appato.js`:

```ts
import { storage, publish } from "./_appato.js";

const { shared, readonly, internal } = storage;

await shared.set("polls/lunch", { question: "Where?", options: ["a", "b"] });
const poll = await shared.get("polls/lunch");         // undefined if missing
const key = await shared.push("messages/", { text }); // appends with a
    // server-assigned time-sortable id → keys sort chronologically
const n = await shared.increment("votes/pizza");      // atomic counter
const msgs = await shared.list("messages/", { limit: 50, reverse: true });
    // -> [{ key, value, by, at, rev }]  — `by` is the verified writer, or null
await shared.delete("polls/old");

// Contended state: compare-and-swap instead of get -> set (which silently
// loses one writer's update when two race). rev is 1 on create, +1 per write.
const cur = await shared.entry("game");        // { value, by, at, rev } | undefined
await shared.set("game", next, { ifRev: cur?.rev ?? null });
    // only-if-unchanged; ifRev: null = only-create-if-absent (a claim). A
    // stale rev throws AppatoRevConflictError (.code "rev_conflict") —
    // catch it, re-read, recompute, retry.

await readonly.set("stats", computed);   // browsers read this, can't change it
await internal.set("apiKey", secret);    // browsers never see this at all

await publish("refresh", { reason: "new data" });      // ephemeral broadcast

// One person's private keys — the same data their browser sees as
// `storage.mine`. Only the server can reach someone ELSE's, so approver
// views, digests and exports go here, behind your own check.
const drafts = await storage.forUser(user.id).list("drafts/");
```

**How storage executes** — worth internalizing before designing state: your
handler runs in its own isolate, not inside the storage engine, and every
storage call is one independent atomic round trip. Between two of your
calls, other requests run — so `get → modify → set` is a real race; that's
what `{ ifRev }` (or SQL `UPDATE … WHERE`) is for, and `increment` is
already atomic on its own. `sqlBatch` is the only multi-statement
transaction. A thrown error rolls back nothing already written. Writing a
value identical to the current one still counts as a write (watchers fire).

Keys are plain strings, relative to their scope; use `/`-separated prefixes
as collections (`messages/`, `votes/`). Values are JSON (≤1MB each; ~1GB
per app). Nothing is
reserved — the same key in two scopes is two different values. **Never let
one value grow without bound** (a game log, a history array, an audit
trail): every save rewrites the whole blob, and the cap is a cliff the app
falls off mid-use. Append-only data is `push()` entries under a prefix —
each entry its own value, keys already chronological — not an array inside
one value.

**SQL** for structured data (reports, joins, aggregates) — the app's own
private SQLite. **Server-side only**: call it in your fetch handler and
serve the result from your own route. It is not available in the browser.

```ts
await storage.sql("CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY, who TEXT, amount REAL)");
await storage.sql("INSERT INTO expenses (who, amount) VALUES (?, ?)", [user.id, 12.5]);
const { rows } = await storage.sql("SELECT who, SUM(amount) AS total FROM expenses GROUP BY who");
await storage.sqlBatch([{ query: "...", params: [] }, { query: "..." }]); // one transaction
```

Table names prefixed `_appato_` are reserved. Rule of thumb: **KV + `watch`
for anything live on screen; SQL only for what KV can't do** — aggregates,
joins, sorting by a value, more than ~500 rows. SQL tables emit NO realtime
change events, so a SQL-backed screen has to re-fetch to update. Most small
apps need no SQL at all.

**Browser side** — in the HTML your app serves, import the client SDK (it
knows the signed-in user; never build login or ask who the user is):

```html
<script type="module">
  import { appato } from "/_appato/client.js";

  appato.user;                            // { id, email, name, org, member } — verified;
                                          // null for a visitor on a public path,
                                          // member: false for a guest
  appato.signIn();                        // send a visitor through sign-in and back
                                          // (storage/files/channel throw until signed in)
  const { shared, mine, readonly } = appato.storage;
      // same verbs as the server, per scope. `internal`, `sql` and `forUser`
      // are absent here — they are server-only, so calling one is an error
      // you see immediately rather than a request that gets rejected.

  // Live view: cb fires with all entries under the prefix, immediately and
  // on every change (snapshot semantics — reconnects re-sync automatically).
  // `watch` is a verb on each scope, so a subscription never mixes them.
  shared.watch("messages/", (entries) => {
    // entries: [{ key, value, by, at, rev }] sorted by key (push keys =
    // chronological). `at` is the write time (always set). `by` is the
    // platform-verified writer — { id, name } for a person, or NULL when
    // the app's own server wrote the row, so always handle null. NEVER
    // store your own "author" field for this: a browser can put anyone's
    // name in a value, but it cannot forge `by`.
    render(entries.map((e) => (e.by ? e.by.name : "system") + ": " + e.value.text));
  });

  await shared.push("messages/", { text });   // anyone on the team can post
  await mine.set("draft", text);              // only this person, ever
  readonly.watch("stats", renderStats);       // server writes it; we display it

  const room = appato.channel();          // default channel "main"
  room.publish("reaction", { emoji: "🔥" });   // not echoed to sender
  room.on("reaction", (data, from) => showBurst(data.emoji, from.name));
  room.presence.set({ status: "viewing" });    // patch-merge; auto-leave on close
  room.presence.on((members) => renderRoster(members)); // [{ user, data }]

  // Optional. After a push or rollback, open tabs reload themselves as soon
  // as the new version is confirmed live for that user (skipped, with a
  // "reload" pill, if they have typed something). Register a handler only to
  // own that moment yourself.
  appato.onDeploy((version) => saveDraft().then(() => location.reload()));
</script>
```

Recipes: **chat** = `shared.push` + `shared.watch` + presence · **poll /
tracker** = `shared.increment`/`set` + `watch` · **dashboard** =
`readonly.watch` (+ server `publish` for ticks) · **per-user drafts or
settings** = `mine.set` + `mine.watch` · **cursors / typing** = `channel`
broadcast only.

`watch` is for prefixes with ≤500 entries (it delivers a full snapshot);
paginate bigger data with `list`/SQL. **Design keys so a watched prefix stays
under 500** — shard by date, room, or owner (`messages/2026-07/…`,
`room/<id>/…`) rather than one flat `messages/` that grows without bound; a
snapshot clipped at 500 warns in the browser console but silently shows a
partial view. Writes from any tab, the server, or a coworker's browser all fan
out to every watcher in that scope — you never need polling, WebSocket code,
reconnect handling, or a version check.

## File uploads (images, PDFs, exports)

`storage` holds JSON (≤1MB); **files** hold blobs — avatars, photos,
generated PDFs, CSV exports. Files use the **same scopes as storage** and the
same rule (the platform enforces who can reach what, using the identity it
verified), so there are no signed or unguessable URLs to manage.

| scope | who can read | who can write | a guest | reach for it when |
|---|---|---|---|---|
| `shared` | every org member | every org member | — | team files: a shared photo wall, uploaded docs everyone edits |
| `mine` | just that person | just that person | read + write (their own) | one human's file: their avatar, a personal upload |
| `readonly` | every org member | **your server only** | read | files your server produces for everyone to download: a generated report |
| `internal` | **your server only** | your server only | — | files a browser must never load directly: attachments gated by your own check |

Verbs, per scope (keys are strings, relative to the scope):

- `put(key, body, { contentType }?)` → `{ key, url }`. Server body is a
  string, ArrayBuffer, Blob, or ReadableStream; browser body is a `File`/`Blob`.
  contentType defaults to `file.type` when the blob has one, else
  `application/octet-stream` (which downloads as an attachment).
- `get(key)` → the **fetch `Response` itself**, hardened headers included, or
  `undefined` if missing — so you can serve it straight back.
- `delete(key)`, and `list(prefix, { cursor, limit }?)` →
  `{ files: [{ key, size, contentType, by, at }], cursor? }`.
- `url(key)` → an app-relative path a browser can load. It exists **only where
  a browser could actually load the result**: server `shared`/`readonly`, and
  browser `shared`/`mine`/`readonly`. `internal` and `forUser` have no `url()`
  — no URL can carry server-only or cross-user authority, so the method is
  simply absent (calling it throws). A `mine` URL is the same string for
  everyone and resolves to **each viewer's own file**.

Every served file carries `nosniff` + a `Content-Security-Policy: sandbox`, so
even a mis-typed HTML or SVG upload can't script your app. Limits:
**1GB per file, 100GB per app, 10,000 files**.

**Server** (`./_appato.js`):

```ts
import { files } from "./_appato.js";

const { key } = await files.shared.put("logo.png", bytes, { contentType: "image/png" });
const list = await files.shared.list("photos/");  // { files: [{ key, size, contentType, by, at }] }
const doc = await files.forUser(user.id).get("resume.pdf");  // one person's file (no `mine` server-side)
return await files.readonly.get("nightly-report.pdf", { request });  // forwards Range/If-None-Match: seeks and 304s work

// Store a large artifact another service produced — the platform fetches it,
// the bytes never pass through your worker.
await files.internal.pull("exports/run-42.parquet", signedUrl, { headers: { authorization: "Bearer …" } });
```

`put` with a length-less stream is buffered in your worker and capped at
25MB; use `pull(key, url)` (https only; the source must send content-length)
for anything large.

**Browser** (in your served HTML):

```html
<script type="module">
  import { appato } from "/_appato/client.js";

  // Upload the file the user picked; contentType defaults to file.type.
  const file = input.files[0];
  const { url } = await appato.files.mine.put("avatar", file);
  img.src = url;                                  // same-origin; loads with the session cookie

  // Show the team's shared photos without downloading them in JS.
  const { files } = await appato.files.shared.list("photos/");
  gallery.innerHTML = files.map((f) => '<img src="' + appato.files.shared.url(f.key) + '">').join("");
</script>
```

**Attachments only some people may see** = `files.internal` + your own route.
Store the blob in `internal` (no URL can reach it), then gate a serving route
with your own check and hand back the Response `get` returns:

```ts
// index.ts — a DM attachment, visible to its two participants only
if (url.pathname.startsWith("/att/")) {
  const me = requireUser(request);
  const dm = await storage.internal.get("att/" + url.pathname.slice(5));
  if (!dm || (me.id !== dm.from && me.id !== dm.to)) return new Response("forbidden", { status: 403 });
  return (await files.internal.get(dm.fileKey, { request })) ?? new Response("gone", { status: 404 });
}
```

The broken image a 403 produces is the point: access fails **closed and
visibly**, and removing someone from the workspace cuts it instantly — neither
is true of a shareable file URL.

## Scheduled jobs (reminders, digests, nightly reports)

When the user wants something to happen on a schedule — "remind the team
every Friday", "email me a nightly summary", "check X every hour" — declare
it in `appato.json` and handle it in your fetch handler. Never write your
own timer, and never ask the user to trigger it manually.

```json
{
  "org": "acme", "app": "standup-bot",
  "title": "Standup Bot", "description": "...",
  "crons": [
    { "name": "friday-reminder", "schedule": "0 9 * * 5", "tz": "America/Chicago" }
  ]
}
```

- `name` — kebab-case; it's the handler path and the label the user sees.
- `schedule` — standard 5-field cron (`minute hour day-of-month month
  day-of-week`).
- **`tz` — set this whenever the user names a wall-clock time.** It's an
  IANA zone (`America/Chicago`, `Europe/London`). Omitting it means UTC,
  which silently drifts an hour across daylight saving and fires at the
  wrong local time for half the year. Use the user's own timezone; ask if
  you don't know it. Never convert a local time to UTC yourself.
- `path` (optional) — defaults to `/cron/<name>`.

The platform POSTs that path at each fire. Guard it with `requireCron` so
only real scheduled invocations run the job:

```ts
import { requireCron, storage } from "./_appato.js";

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/cron/friday-reminder") {
      requireCron(request);          // 404s ordinary visitors
      await storage.shared.push("reminders/", { at: Date.now() });
      // Non-2xx = a failed run. What you RETURN is kept as the run's log
      // and shown in the console and CLI, so say what happened — "ok" tells
      // nobody anything three weeks later.
      return new Response("queued 4 reminders");
    }
    ...
  },
};
```

**Test it immediately — don't wait for Friday.** After pushing, run
`appato cron run friday-reminder`: it fires the job now and prints the
result, including whatever the handler returned — read that to confirm it
did the right thing, not just that it answered 2xx. Then `appato cron` shows
every schedule, its next run, and the last outcome. Do this before telling
the user the schedule works.

Behavior worth knowing (don't rebuild any of it):

- A run that returns non-2xx, errors, or takes over 5 minutes is a failure;
  the console shows it. **10 consecutive failures auto-pause the schedule**
  — fix the handler, push, then `appato cron resume <name>`.
- Runs never overlap: if one is still going when the next fire is due, that
  fire is skipped.
- Missed fires (platform downtime, paused app) are skipped, never
  replayed in a burst. Resuming records one `missed` entry covering the
  whole gap so the history explains itself — that entry is a note, not an
  error, and doesn't count toward the auto-pause.
- Pausing/resuming lives in the console and CLI, not the manifest — a push
  won't un-pause something a person deliberately paused. Both need
  app-builder access, same as pushing.
- Schedules are part of the version, so restoring an old version restores
  the schedules that shipped with it. `appato sync` and `appato clone`
  refresh `appato.json`'s `crons` for you — don't hand-edit them to match
  the server, and don't remove entries you didn't mean to delete.
- The handler can tell a real fire from a test: `getCron(request).trigger`
  is `"schedule"` or `"manual"`.
- An app may have at most 10 schedules, firing at most once a minute; a push
  that exceeds either fails with the limit in the error.

## Deferred tasks (work that outlives a request, or runs at an exact time)

A request or webhook handler's `ctx.waitUntil` ends with that invocation
(~30 s). And an app can't call itself: fetching its own hostname fails, and
`ctx.exports` runs inside the caller's lifetime. When work must continue
past that — "reply after the model finishes", "keep polling for a minute" —
or must happen at one exact moment — "book the court the instant the slot
opens" — use `defer`:

```ts
import { defer, handleWebhook, requireTask } from "./_appato.js";

handleWebhook("whatsapp", async (request) => {
  const msg = await request.json();
  await defer("/tasks/reply", { chat: msg.chat });            // runs now, fresh
  await defer("/tasks/book", { court: 3 }, { at: slotOpens }); // Date or ms
  return new Response("ok");
});

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/tasks/book") {
      const task = requireTask(request);   // 404s ordinary visitors
      const { court } = await request.json();
      // ... book it; task.scheduledAt is when it was due ...
      return new Response(`booked court ${court}`); // kept in the logs
    }
    ...
  },
};
```

- `defer(path, body?, { delayMs } | { at })` returns the task id. The
  platform POSTs `body` (JSON) to `path` as a **new invocation with its own
  5-minute deadline**, to the millisecond (an `at` already past runs now).
  For longer work, have the task `defer` its own next step.
- **At most once.** A non-2xx, an error, or a timeout is logged (`appato
  logs`, the console's Logs tab under Schedules) and never retried. If a
  retry is right, the handler decides and calls `defer` again — and since
  "at most once" includes "maybe not at all", record what matters in
  storage first.
- Up to 365 days ahead, 64 KiB of body (store big data, pass a key), 1000
  queued per app. A task that came due while the app was paused or over
  budget is dropped, never run late.
- No crons faster than a minute — for one exact moment, `defer` with `at`.

## Custom domains (a real address for the app)

When the user asks for a real address — "can this live at lunch.acme.com",
"give it a proper domain", "I want a link I can put on a poster" — the app
can serve from a hostname the workspace owns instead of the
`{app}-{org}.appato.app` one.

Domains belong to the **workspace**; an app takes exactly ONE hostname under
them — the apex (`acme.com`) or one label beneath it (`lunch.acme.com`),
never a path, never two. `www.{apex}` is not attachable: it always redirects
to the apex. **Check `appato domain` first.** If the workspace already owns the domain,
`appato domain buy lunch.acme.com` costs nothing and returns in one round
trip; there is no money, no approval, and nothing to wait for.

**Finding a name — brainstorm, then ask ONCE.** You are better at inventing
names than the registrar's suggestion endpoint, and the platform checks up to
50 names per command in batches, so the loop is yours:

1. **Context first.** The app's name, what it does in one line, the company
   name, and what `appato domain` already lists. A subdomain of a domain the
   workspace owns is free and instant — propose `{app}.{owned-domain}` and
   stop there unless the user asks for a new apex.
2. **Generate 30–50 candidates on purpose, not by free association:**
   two-word compounds (`lunchboard`), verb+noun (`pickalunch`), company+app
   (`acmelunch`), and short invented words. Twelve characters or fewer, no
   hyphens or digits, pronounceable, nothing near a well-known trademark.
   Lead with `.com`; `.app`, `.dev`, `.page` and `.fyi` are the fallbacks.
3. **Check them ALL in one call**, dotted:

```
appato domain search lunchboard.com pickalunch.com acmelunch.com lunchboard.app
```

4. **Show 3–5 available ones, best first, with the price, and let the user
   pick.** If none is good enough, one more round with different patterns —
   at most two or three rounds in total. Never search in a loop, never one
   word at a time, never per keystroke: every check is a live registry query.

Every domain is $15/year, registration and renewal, whatever the TLD, so the
choice is about memorability alone; the search still prints the price so you
never have to know that. A bare keyword (`appato domain search lunch`) asks
the registrar for suggestions instead — cached, unimaginative, fine as a
first pass, never a substitute for step 2.

**The human names it and the human approves the money.** Never buy a domain
the user didn't name. Prefer a subdomain of a domain they already own;
take the apex only when they ask for it.

```
appato domain buy lunch.acme.com          # one hostname per app; detach before re-pointing
```

On a name nobody owns, `buy` quotes the first year and the renewal, prints
a checkout link, and waits. Show the user that link and say it needs a
workspace admin to approve it — if that isn't the person you're talking to,
they can share it. Approval happens in the browser (registrant details the
first time, then the disclosures: **non-refundable**, a **60-day transfer
lock** after registration, and a **yearly renewal**). While it waits, `buy`
prints each step it observes; it stops when the platform says the hostname
is `active`, or reports `domain_order_failed` / `domain_order_expired`.
`--no-wait` returns immediately — `appato domain` shows the state later, and
re-running `buy` resumes the same order rather than ordering twice.

Once a hostname is `active`, **that IS the app's address**: use it in every
link, message, and summary from then on (`appato domain` lists it). In app
code, build absolute links from `new URL(request.url).origin` — every
invocation (a browser request, a scheduled run, a webhook delivery) carries
the app's public address there, so a link is right before and after a domain
is attached.

`appato domain detach <hostname>` stops serving it — the registration itself
is untouched and stays the workspace's.

Never print or store a domain's transfer auth code; releases and registrant
edits are console-only, by a human. `appato domain transfer-out <domain>`
records the request; an appato operator sends the authorization code to the
registrant's email — the agent never sees a code and never asks for one.

## Email (the app sends and receives its own mail)

When the feature calls for email — "email whoever's turn it is", a nightly
digest, "let people mail expenses in" — the app has its own mail capability.
**Enabling it is your job, not a setting you wait on**: `appato.json`
showing `"email": { "outbound": false }` means it hasn't been enabled yet,
not that someone decided against it. From the app checkout:

```
appato email enable outbound     # or: inbound | both
appato email status
```

The app's stable address is `<local>@<app>-<org>.appato.app`. Sending, from
the server (often inside a cron handler — that pairing is how "notify the
person we're waiting on" features work):

```ts
import { email } from "./_appato.js";
await email.send({
  from: { local: "game", name: "Standup Bot" },
  to: [player.email],
  subject: "Your turn",
  text: "It's your move in " + gameName + ".",
  category: "notification",        // or "transactional"
});
```

Receiving: `handleEmail("support", async (message) => { … })` at module
scope gets `support+anything@…` as alias `"support"`; attachments load
lazily via `message.attachments[n].get()`. The platform enforces recipient
policy (workspace users / claimed domain), preferences, suppressions, and
quotas before anything leaves — you never build unsubscribe or rate
limiting. Message content expires after ~30 days; `appato email logs` shows
metadata, `appato email get <id> --body` the content. Full reference:
`appato sdk`, EMAIL section.

## App data (inspecting and fixing what the app stored)

`appato data` is the operator view over the app's own storage — the same KV
and SQL the app uses, seen from outside the scope rules. Reach for it when
you need to see what the app actually stored, fix a bad value, run a small
one-off migration, or debug "why is the UI showing X" — look at the data
FIRST, before adding debug endpoints or guessing. Every edit made this way
(and every read of someone else's personal data) is attributed to the
signed-in user and logged to the app's Logs, so coworkers can see who
changed what — edit deliberately.

- `appato data` — overview: SQL tables with row counts, key counts per
  scope, people with personal data, storage size, live sessions.
- `appato data ls [prefix] [--scope ...] [--user <id|email>]` — list keys.
- `appato data get|rm <key> [--scope ...] [--user ...]` — read / delete one
  value. `get --json` prints the value and nothing else, so piping into
  `JSON.parse`/`jq` works without stripping the machine line.
- `data`, `files`, and `logs` all take `--app <org>/<slug>` to name the app
  when run outside a checkout — scripts don't need to `cd` in.
- `appato data set <key> <value|-> [--scope ...] [--user ...]` — write one
  value: parsed as JSON if it parses, kept as a plain string otherwise
  (`set greeting hello` and `set config '{"x":1}'` both do the obvious
  thing); `-` reads the value from stdin.
- `appato data sql "<statement>" [--write] [--json]` — one SQL statement
  against the app's private SQLite. **Read-only by default**: a statement
  that would write (or change the schema) is refused with an error — re-run
  with `--write` to apply. `_appato_` tables are reserved (the platform's
  own; use the kv verbs for KV). Results cap at 500 rows
  (`truncated=true`). **One statement per call** — never join statements
  with semicolons. With no statement it reads one statement from stdin, or
  opens an interactive REPL on a TTY (`.help` lists its dot-commands) — the
  REPL is for humans; as an agent, pass the statement as the argument.

`--scope` (default `shared`) names the same scopes as the storage table
above: `shared` (team data) · `readonly` (server-computed, member-visible) ·
`internal` (server-only) · `mine` (one person's own data). `--user
<id|email>` says whose `mine` data — required with `--scope mine`, invalid
with any other scope; an email resolves against the people who actually
have data (the error lists them if it doesn't match).

Machine lines:

- `APPATO_DATA app=<org>/<slug> tables=<n> kv_shared=<n> kv_readonly=<n>
  kv_internal=<n> people=<n> size_bytes=<n> sessions=<n>` followed by one
  `APPATO_TABLE name=<json-string> rows=<n> cols=<json-string>`
  per SQL table — printed by bare `appato data`.
- `APPATO_KEYS app=<org>/<slug> scope=<scope> user=<id|none>
  prefix=<json-string> count=<n> truncated=<true|false>` followed by one
  `APPATO_KEY key=<json-string> by=<json-string|null> at=<ms-epoch>` per
  key — printed by `ls`. `by=null` means the app's own server wrote it.
  `truncated=true` means more keys exist — narrow with a prefix.
- `APPATO_KV app=<org>/<slug> scope=<scope> key=<json-string>
  found=<true|false> by=<json-string|null> at=<ms-epoch>` — printed by
  `get`; the pretty-printed JSON value is everything above the line.
  `found=false` (no `by`/`at`) exits 1.
- `APPATO_KV_SET app=<org>/<slug> scope=<scope> key=<json-string>` — the
  write landed.
- `APPATO_KV_DELETED app=<org>/<slug> scope=<scope> key=<json-string>
  existed=<true|false>` — delete is idempotent; `existed` says whether
  anything was there.
- `APPATO_SQL app=<org>/<slug> rows=<returned> rows_read=<n>
  rows_written=<n> truncated=<true|false> write=<true|false>` — printed
  after every non-REPL `appato data sql` statement (with `--json` too, after
  the result JSON). A refused statement (e.g. a write without `--write`)
  prints the server's error and exits 1 instead.

## App files (inspecting an app's uploads)

`appato files` is the file twin of `appato data` — the operator view over the
app's uploaded blobs (images, PDFs, exports), the same R2-backed file plane
the app's SDK uses, seen from outside the scope rules. Reach for it to see
what the app actually stored, download a file to check it, replace a bad
upload, or clear one out. Like the data tool, reads and writes need
app-builder access, and every upload, delete, and read of someone else's personal (`mine`)
files is attributed to the signed-in user and logged to the app's Logs.

- `appato files` — overview: file count + bytes per scope, people with
  personal files, quota used.
- `appato files ls [prefix] [--scope ...] [--user <id|email>]` — list files.
- `appato files get <key> [-o <path>] [--scope ...] [--user ...]` — download
  one file to `<path>` (or to stdout when piped; a bare TTY without `-o` is
  refused — binary would garble the terminal).
- `appato files put <path> [<key>] [--scope ...] [--user ...] [--type <mime>]`
  — upload a local file. Key defaults to the file's basename; content type is
  inferred from the extension unless `--type` says otherwise.
- `appato files rm <key> [--scope ...] [--user ...]` — delete one file.

`--scope` and `--user` mean exactly what they do for `appato data` (default
`shared`; `mine` needs `--user`, invalid elsewhere; an email resolves against
the people who actually have files).

Machine lines:

- `APPATO_FILES app=<org>/<slug> shared=<n> readonly=<n> internal=<n>
  people=<n> total=<n> bytes=<n>` — printed by bare `appato files`.
- `APPATO_FILE_LIST app=<org>/<slug> scope=<scope> user=<id|none>
  prefix=<json-string> count=<n> truncated=<true|false>` followed by one
  `APPATO_FILE key=<json-string> size=<n> type=<json-string> by=<json-string|null>
  at=<ms-epoch>` per file — printed by `ls`. `by=null` means the app's own
  server wrote it. `truncated=true` means more files exist — narrow with a
  prefix.
- `APPATO_FILE app=<org>/<slug> scope=<scope> key=<json-string> found=false`
  — printed by `get` on a miss (exits 1).
- `APPATO_FILE_SAVED app=<org>/<slug> scope=<scope> key=<json-string>
  size=<n> type=<json-string> to=<json-string|stdout>` — printed by `get` on
  success; `to` is the output path, or `stdout` when piped. With `-o` this
  line is on stdout; when the bytes stream to stdout it's on **stderr**
  instead, so the piped file bytes stay clean.
- `APPATO_FILE_PUT app=<org>/<slug> scope=<scope> key=<json-string> size=<n>
  type=<json-string>` — the upload landed.
- `APPATO_FILE_DELETED app=<org>/<slug> scope=<scope> key=<json-string>
  existed=<true|false>` — delete is idempotent; `existed` says whether
  anything was there.
<!-- agent-docs:end -->
