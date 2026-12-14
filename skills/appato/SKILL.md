---
name: appato
description: >-
  Build, change, deploy, and troubleshoot small internal web apps
  ("utilities") on appato, including the scripts, data prep, analysis and
  research done for an app, and report bugs in the appato platform or CLI
  through its CLI-independent intake. Use whenever the user asks for an appato
  app or internal team utility, or for data prep, scripts or research for one,
  wants an appato app to receive inbound webhooks or third-party callbacks,
  reports appato or CLI failures,
  unexpected platform behavior, failed or wedged deploys, appato.com 5xx
  responses, or wants to send appato feedback.
compatibility: Requires Node.js 20+ and network access to appato.com and *.appato.app.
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
`pto-tracker/`), holding the app's files plus `appato.json` (identity, plus
the schedules and public paths every version carries). Apps never nest. Users typically keep app directories as siblings
in one place (suggest `~/appato/` when starting fresh, but any directory
works — including a subdir of an existing project). Work that isn't the app —
scripts, notes, data prep, tests — lives in the app's `_dev/` folder
(`appato guide scratch`).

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
| a scripts or notes folder in the repo | `_dev/` in the app: saved with every version, never built or served |

- Don't run `git init`, commit app files, create a GitHub repository, or
  open a pull request for an appato app unless the user asks for one.
- If your environment handed you a Git repository or branch (cloud coding
  sessions usually do), the app does not live there. Unless the user asked
  for the app to live in that repository, keep it in its own directory
  outside it (e.g. `~/appato/<slug>/`) and commit nothing about it.
- A sandbox's disk is temporary and the platform is not: push is the save.
  Unpushed work disappears with the sandbox. That includes the scripts that
  produce the app's data: keep them in `_dev/` and push them, because a
  generated file whose generator was lost can never be rebuilt.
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
stored data the user didn't ask you to change, and — when they didn't ask
for a public app — listing paths under `public` in `appato.json` or running
`appato access` to change who may open the app.

## Workflow

For a request specifically about an appato platform or CLI failure, or to
report appato feedback, skip bootstrap and orientation and go directly to
"Reporting platform bugs." Do not probe guessed CLI subcommands.

1. **Bootstrap** — find a working `appato`, in this order:
   1. `command -v appato` — verify with `appato --version` and use bare
      `appato` for every command below.
   2. `~/.appato/bin/appato` (self-installed copy; PATH not refreshed)
   3. Install it — needs Node.js 20+:
      - No plugin: download the CLI and install it as two separate
        commands —
        `curl -fsSL https://appato.com/cli/appato.mjs -o /tmp/appato.mjs`,
        then `node /tmp/appato.mjs install`, which checks the download
        against `https://appato.com/cli/appato.mjs.sha256` before
        installing it. Never pipe a download into a shell (`curl … | sh`);
        agent permission systems block that pattern, and rightly.
      - With the appato plugin (Claude Code or Codex — it carries a copy
        of the CLI):
        `node "${CLAUDE_PLUGIN_ROOT}/scripts/appato.mjs" install`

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
   `appato.com` and `*.appato.app` in that environment's network settings
   (for a Claude cloud environment: Network access **Limited**, then both
   lines under **Allowed domains**). Never look for a mirror or another
   route.

   **Logging in** — one recipe, every harness. Sign-in never blocks
   building, and approval order never matters: any appato command completes
   a pending login itself.
   1. **Start it**: `appato login --no-wait`. `APPATO_LOGIN_COMPLETE` means
      the machine is already signed in — carry on. `APPATO_LOGIN_PENDING`
      means it's waiting: give the user the `url` and the `code`, and say the
      approval page shows the same code. No browser opens on a headless box,
      so nobody sees that link unless you relay it.
   2. **Keep building without the platform.** Pick the slug, write
      `./<slug>/appato.json` (`{}` is enough; add `crons`/`public` if the
      app needs them) and the app's code;
      `appato sdk` and `appato types` work offline. Do NOT end the turn just
      to wait — doing the work first is the win.
   3. **When you need the platform** (`status`, `create`, `push`): run
      `appato login --wait`. It returns the moment the user approves. Exit
      code 2 with `APPATO_LOGIN_PENDING` means still waiting — run it again.
      After two rounds, end the turn: say the app is built and ready to ship,
      and repeat the link and code.
   4. Then, in order: `appato status` to orient, `appato create` with
      `--title`/`--description` (it adopts the folder you built), `appato
      push -m "..."`.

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
   - A sign-in can also come from the environment itself — an
     `APPATO_TOKEN` variable, or one a cloud environment attaches to requests
     outside the session (cloud environments hold one sign-in for every
     session). Step 1 then answers `APPATO_LOGIN_COMPLETE` at once and there
     is nothing to approve; `appato whoami` says which
     (`APPATO_WHOAMI … source=<login|APPATO_TOKEN|environment>`). Never print
     that variable. If a command says such a sign-in was rejected, tell the
     user — a device login cannot replace it.
   - **Making it permanent in a cloud environment** — relay this to the user
     when they are running you in one, so future sessions start signed in:
     create a saved sign-in at `https://appato.com/settings`
     (Account → Agent sessions → Save a sign-in). In **Claude Code cloud**,
     edit the environment, open Network secrets, Add secret, allow
     `appato.com` and `*.appato.app`, keep the `Authorization` header with
     its `Bearer` prefix, and paste the value there — it never enters a
     session. **Anywhere else** (Codex, CI, a dev container), set it as the
     `APPATO_TOKEN` environment variable, in the host's secret store if it
     has one. It acts as that person in every session of that environment,
     so only their own. Never ask the user to paste that value into the
     conversation, and never write it to a file or to project memory.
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
   (discard theirs) if the user asks for exactly that. If the app has a
   `_dev/` folder, read `_dev/README.md` before you recompute, re-scrape or
   re-research anything: earlier sessions keep their scripts and findings
   there.
4. **New app**: derive a short kebab-case slug from the app's purpose (e.g.
   "PTO tracker" → `pto-tracker`); lowercase letters/digits/single hyphens
   only. Check the `status` list first so the name is
   distinct from existing apps. Then run:
   `appato create <slug> --title "PTO Tracker" --description "..."
   --emoji "🌴" --label "PTO"`.
   This creates the `./<slug>/` directory itself — cd in afterward. A new,
   empty directory also gets a small starter to build on: a route in
   `index.ts` that reads the signed-in user, its wire type in
   `shared/api.ts`, a page in `client/` that calls it, and an
   `appato.checks.json` listing both (step 9). Change or delete any of it.
   If you wrote the app before sign-in finished, run the same `create` from
   that directory (or its parent): it must be named after the slug, and the
   CLI adopts it in place and adds no starter. If the slug is taken, the
   error lists similar existing apps — pick a more specific slug informed by
   that list (e.g. `eng-pto-tracker`), never a numbered suffix. If it's unclear whether a similar app already covers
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
   adopts its `appato.json` in place, including when the checkout was copied
   from another app: the successful create rewrites `org` and `app` and keeps
   its `crons` and `public`. The initial push then registers its declared
   `crons`; no prior server-side cron state is implied.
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
   - No title, description or email: the CLI refuses any key besides
     `org`, `app`, `crons` and `public`. The title and description are
     platform settings — `appato describe` shows them and `appato describe
     --title "..." --description "..."` changes them (no push needed; the
     console edits the same values). Email is `appato email`.
   - `crons` (optional) declares the app's schedules — see the schedules
     topic (`appato guide schedules`). Every push syncs the whole array, so
     removing an entry removes the schedule.
   - `public` (optional) lists the paths anyone on the internet may open:
     `"public": ["/", "/pricing", "/assets/**", "/api/contact"]`. `*`
     matches ONE segment, `**` a whole subtree, `["/**"]` = the whole app —
     grammar and how to verify are in the public topic
     (`appato guide public`). Absent = nothing is public. The app's access
     must ALSO be Public (`appato access public`, which takes a workspace
     admin's sign-in; `--signin anyone` on the same command is what lets
     people outside the workspace sign in at all); push prints whether the
     list is actually served.
5. **Write code** to the app conventions (`appato guide conventions`),
   then push and share the printed URL with the user. Each platform feature
   has its own topic — storage and realtime (`data`), uploads (`files`),
   `schedules`, `email`, `public` paths, custom `domains`, `webhooks`,
   reading what an app stored (`inspect`), and work that isn't the app
   (`scratch`). Read a topic with
   `appato guide <topic>` BEFORE writing code that uses that feature;
   `appato sdk` is the API reference for all of them. Work that isn't the app
   — a data-prep script, an analysis, research notes, a test — goes in
   `_dev/`, never in `public/` or beside the app's code.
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
   - `--rehash`: re-read every image or other binary file instead of
     trusting the recorded hashes in `.appato/hashes.json` — for the rare
     case where one changed without its size or timestamp moving (`status`
     and `sync` take it too).
   - **Keep metadata current**: if the app's purpose or scope materially
     changed this turn, run `appato describe --title "..." --description
     "..."` so the workspace listing stays truthful.
     Maintain a `README.md` in the app directory describing how to use the
     app — the platform displays it on the app's page. It is for the app's
     users; notes for the next agent go in `_dev/README.md`.
   - **`APPATO_PUSH_BEHIND` means someone else pushed first** and nothing
     was uploaded: a version landed after the one this checkout started
     from, and the lines above name it. Run `appato sync`, re-read the
     files it merged (your change may now belong somewhere else), then push
     again. Never reach for `appato push --force` to get past this unless
     the user has said to overwrite the other work.
7. **If push reports a deploy error**, read the error, fix the code, and
   push again. The previous working version keeps serving until a push
   succeeds. A successful push can still carry warnings: step 9 says what
   to do with them. If the user wants a previous version back
   (`appato history` lists them), run `appato rollback <version>` — it
   restores that version's files as a new version (history is append-only; nothing is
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
   tells people to "run appato logs" on purpose). If what you find is the
   platform failing rather than the app, see "Reporting platform bugs"
   below.

   When a single request is what failed, follow that one request:
   `appato request` prints `rid=` on its `APPATO_RESPONSE` line, a failing
   `appato.checks.json` check prints `run: appato logs --rid <rid>`, and
   every log row carries its own `rid=`. `appato logs --rid <rid>` returns
   that request's whole story, all-time — the envelope, the server
   exception and the browser's failed fetch, which are three rows about one
   failure. In the error groups, `NEW in v<n>` means the deployed version
   introduced that error (your push, if you just pushed) and `still on
   v<n>` means an older error is still happening on it; `new_groups=` on
   `APPATO_LOGS` counts the first kind.

   To see what a server route answers — after a push, or while chasing a
   bug — run `appato request <path>` (`--data '<json>'` sends a POST,
   `--method` picks another verb, `--anonymous` asks for a visitor's answer
   instead of yours, which is how you check a public path). It calls the
   deployed app as the
   signed-in user, waits until the deployed version is the one answering,
   and prints the status, the start of the body and an `APPATO_RESPONSE`
   line. Use it instead of fetching the app URL yourself: a bare fetch has
   no sign-in, and for a few seconds after a push the previous version can
   still answer. It is the live app with real data — a POST, PUT, PATCH or
   DELETE changes what the user's coworkers see, so send only what the task
   calls for.
9. **Before ending ANY response where you touched app files, push, check
   what you pushed, and state the deploy status explicitly.** A push that
   deployed is not yet a change that works. After the last push of the
   turn:
   - **Warnings.** A push prints what its build found (type errors, promises
     nobody awaited) and counts them in `warnings=` on `APPATO_DEPLOYED`;
     `appato show <version>` prints a version's again. The platform deploys
     anyway, so nothing else will stop them: treat each warning your change
     caused as a bug (one in a file you added or edited, or one the version
     before yours did not have), fix it, and push again. Warnings the app
     already had are not part of the task: leave them unless the user asks,
     and say how many remain. A warning you leave on purpose (a library's own
     types are wrong, say) goes in your report with the reason.
   - **Routes.** Call each server route you added or changed with
     `appato request <path>` (step 8) and read what it answered. Send a
     write only when the task calls for one: it changes real data. Then add
     the pages and GET routes that must keep working to `appato.checks.json`
     at the app's root, a JSON array of up to 20 paths
     (`["/", "/api/items"]`): every push calls each one once the new version
     is serving, prints `✓` or `✗` per path, and counts the failures in
     `checks_failed=`. Push fixes until it is 0. List only GET paths that
     change nothing, send nothing and call no expensive API, because every
     push, yours or a coworker's, calls them all at once.
   - **Errors.** Run `appato logs --errors`. `errors=0` means the deployed
     version has logged none (one failing request counts once, however many
     rows it wrote); otherwise investigate before you report, and say what
     you found. `new_groups=` is what this push introduced — fix those
     first, and use `appato logs --rid <rid>` to read one of them end to
     end. An `email` row there is mail that failed for good — the app's
     own, not the platform's; `appato email` has the per-message detail.

   Then report, using the values from the CLI's machine lines (`appato
   guide cli`): e.g. "Deployed to <url> (v12, sha 3f9a01c2b4d6), no
   warnings, 3 of 3 checks pass." or "⚠ NOT deployed — the last push
   failed: <reason>." Never end a turn leaving the user unsure whether the
   live app matches what you built. If you changed files but cannot push
   (not logged in, CLI missing), say so and tell the user what's needed.
10. **If appato says a newer version or build is available** — or refuses to
    run as too old — run `appato upgrade`, then retry the command. If bare
    `appato` isn't on PATH, use `~/.appato/bin/appato`.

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
- If the failing command printed `rid=<id>` — every API refusal does, on its
  `APPATO_ERROR` line and in the human error — put that `rid=<id>` in
  `detail`. It is the platform's own id for the request that failed, and it
  is what turns "a push failed" into one request the team can look up.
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

## App conventions

- **Where a file sits decides where it runs.**

  ```
  my-app/
    appato.json         identity, schedules, public paths
    appato.checks.json  paths every push calls to check them (optional)
    package.json        the packages the app imports (only once it imports one)
    index.ts            the server: export default { fetch }
    shared/             code both halves import
    client/             the browser half
      index.html        a page, served at /
      app.tsx           what the page loads
    python/             Python functions the server starts by name (optional)
    public/             files served exactly as they are
    _dev/               your scripts, notes, data prep and tests: saved
                        with every push, never built, never served
  ```

  `client/` is browser code, `shared/` is both, root `public/` is static
  files, `python/` is Python functions, `_dev/` is work that isn't the app,
  and everything else is server code. Server code cannot import a
  `client/` file and browser code cannot import a server file — a push that
  tries fails and names both files. What both halves need goes in `shared/`.
  `shared/` code is checked as server code too, so a `document` or `window`
  in it comes back as a warning.

- **The server is `index.ts`** (or `.tsx`, `.js`, `.jsx`) at the app root,
  exporting a fetch handler. It is optional: an app that is only pages has
  none. Use it for API routes, scheduled jobs, webhooks, and HTML that
  genuinely must be generated per request.

  ```ts
  import { requireUser } from "appato:server";

  export default {
    async fetch(request: Request): Promise<Response> {
      const user = requireUser(request); // verified { id, email, name, org, member }
      return Response.json({ hello: user.name });
    },
  };
  ```

  `requireUser` throws a 401 for an anonymous request. On a public path,
  `getUser(request)` is `null` for visitors and a full user for signed-in
  members — branch on it to personalize; `requireMember(request)` refuses
  anyone who is not a workspace member. Never trust anything the browser
  sends about who it is — identity comes only from these calls.

- **Pages live in `client/`.** Every `.html` file there is a page:
  `client/index.html` is served at `/`, `client/report.html` at `/report`,
  and a page takes its path before the fetch handler sees it. A page loads
  its own code and styles by relative path, and the push builds them:

  ```html
  <link rel="stylesheet" href="./app.css" />
  <div id="root"></div>
  <script type="module" src="./app.tsx"></script>
  ```

  TypeScript and JSX are compiled, imports are bundled, and the output is
  served under hashed names the platform caches for a year — so never write
  a URL to built code yourself, and never add a cache-busting query. Browser
  code gets the SDK from `appato:client`:

  ```ts
  import { appato } from "appato:client";
  ```

  Import the app's own files by relative path with their real extension
  (`import { fmt } from "./util.ts"`). Inside `client/`, `@/` is an alias for
  the `client/` folder. A literal dynamic `import("./editor.ts")` becomes a
  chunk of its own that downloads only when the line runs — use it to keep a
  heavy optional library out of the first page load.

- **HTML the server writes** still keeps its browser code in `client/`. A
  script there that no page loads is built on its own and served at its own
  address with a `.js` extension — `client/table.ts` at `/client/table.js` —
  so the server can write `<script type="module" src="/client/table.js">`.
  Link its stylesheet from `public/` yourself: a stylesheet such a script
  imports is not added to your HTML, and the push warns about it.
  In HTML the server writes, load the browser SDK as
  `import { appato } from "/_appato/client.js"` — only code the platform
  builds can use the `appato:` names. Prefer a page in `client/` whenever the
  HTML does not have to be generated on the server; do not put an
  otherwise-static page in a TypeScript template string.

- **Static files go in root `public/`** and are served untouched at their
  path without the prefix: `public/logo.png` at `/logo.png`,
  `public/data/stations.json` at `/data/stations.json`. Reference them by
  that path from anywhere (`<img src="/logo.png">`, `fetch("/data/stations.json")`).
  An image, font or stylesheet that browser code imports or references by
  relative path (`import logoUrl from "./logo.png"`, `url(./inter.woff2)` in
  CSS) is bundled with the page instead and needs no copy in `public/`.
  Nothing outside `client/` and `public/` is ever served. `public/` holds only
  what the app's pages load — never scripts, notes or data prep.

- **Work that isn't the app goes in `_dev/`.** A data-prep or scraping script
  in any language, a one-off calculation, research notes, review material,
  tests: `appato push` saves `_dev/` with every version, so the next session
  gets it back with `clone` or `sync`, and the platform never builds it, serves
  it or sends it to the build. Don't put this work in `public/` (everything
  there is served), anywhere else in the app (it is sent to the build and
  checked as server code), or only on this machine (a sandbox's disk
  disappears). App code can't import from `_dev/`. Details, Python and large
  outputs: `appato guide scratch`.

- **Python goes in `python/`, and the server calls it.** A file
  `python/report.py` with a `run(input)` function is a function named
  `report`: call it from your server with `python.start("report", input)`,
  which queues a job in its own container, with its pip packages from
  `python/requirements.txt` and the same storage and files the server has.
  Use it for a library JavaScript lacks or for work too long or too heavy for
  a request; it is charged for the time its container exists. Read
  `appato guide python` before writing one.

- **Packages are declared in `package.json`** and imported by name:

  ```json
  { "dependencies": { "zod": "^4", "date-fns": "^4" } }
  ```

  ```ts
  import { z } from "zod";
  ```

  `dependencies` are libraries either half imports; `devDependencies` are
  what only the build reads — type packages such as `@types/react`, and
  plugins your own `vite.config` uses. There is no install step: the push
  installs them, and the platform keeps the lockfile with each version, so a
  package never changes version by itself. `appato deps` shows what is
  locked and `appato deps update [name…]` moves packages within their
  ranges. A version published in the last three days is never picked,
  `scripts` never run, and a package that must run an install script will
  not work. `node_modules/` and lockfiles are never uploaded, so installing
  locally for your editor is harmless. Keep the list short.
  **Frameworks need no config:** put `react` and `react-dom` (or `preact`,
  `vue`, `svelte`, `solid-js`) in `dependencies` and JSX or components
  build. React alone ships no types: also put `@types/react` and
  `@types/react-dom` in `devDependencies`, or every JSX tag comes back as a
  type warning. The same goes for any package a warning says has no
  declaration file: add the `@types/…` package it names. Tailwind ships with the platform: `@import "tailwindcss";` works in
  any stylesheet with nothing to list. Add a `vite.config.ts` at the app
  root only for plugins or aliases of your own — the platform decides the
  root, the output and the file names. On the server, `node:` builtins
  (`node:crypto`, `node:buffer`, …) import directly and work on a
  best-effort basis — the Workers runtime implements many but not all of
  them.

- **Types and lint are checked on every push, as advice.** A push that
  cannot be bundled (an import that does not resolve, a syntax error) fails,
  and the last good version keeps serving. Type errors and lint findings
  never block: they come back as warnings, and `APPATO_DEPLOYED` counts them
  in `warnings=`. **Fix the warnings your change caused, and push again,
  before you end the turn** (workflow step 9 of `appato guide`) —
  `appato status` gives the count for the deployed version and
  `appato show <version>` the text. A lint warning
  "Promises must be awaited, add await operator." on server code means the
  call is not awaited and its work can be cut off when the response is sent:
  `await` it, or hand it to `ctx.waitUntil(...)`; `void` does not silence
  it. Only TypeScript is type-checked, so write `.ts` and `.tsx`, not `.js`. For editor types,
  `appato types` writes `appato-env.d.ts` — local only, never uploaded;
  the push checks with the platform's own tsconfig, so the app needs none.

- **One schema, both halves.** Keep the shape of anything that crosses the
  wire in `shared/` as one schema. Parse every request body and every
  storage read with it on the server, and reuse it for form validation in
  the browser. A type the server owns can be used in browser code with
  `import type` — that is the one import allowed across the wall, because it
  leaves nothing behind. When something that should be impossible happens,
  throw rather than carry on: a throw shows up in `appato logs` with its
  source line, while a bad value written to storage just sits there.
- **Make an error reachable.** On the SERVER: let an unexpected error
  propagate, or pass the Error OBJECT itself to `console.error(err)` — both
  reach `appato logs` as a grouped exception with a source-mapped stack and
  the request's id. A `console.error` of a plain string has no stack to
  group on and only reaches `appato logs --console`. In the BROWSER: every
  page the build produces loads the platform's browser SDK for you, so
  uncaught errors, unhandled rejections, `console.error` and failed fetches
  show up in `appato logs` with no setup — and those pages reload
  themselves after a push. HTML your app's SERVER writes is not a built
  page: give it `<script type="module" src="/_appato/client.js"></script>`
  in its head to get the same.
- If the app must receive public third-party callbacks that cannot use member
  SSO, read the webhooks topic first (`appato guide webhooks`). Keep webhook
  mechanics out of ordinary authenticated `fetch` routes.
- For state, use the built-in storage + realtime APIs
  (`appato guide data`). Do not call external databases unless the user
  provides one.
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
  library. A page in `client/` should use `#/...` hash paths so deep links
  keep resolving to that asset; use pathname routes only when the fetch
  handler genuinely serves the shell for every view. Prefer human-readable
  slugs over opaque ids: `/polls/lunch-spot`, not `/poll?id=8f3a2c`.

## More topics

Each platform feature has its own page. Read it BEFORE writing code that
uses the feature: `appato guide <topic>` prints it offline, and the same
text is at https://appato.com/docs/<topic>.md.

- `cli` — CLI output contract: the machine-readable APPATO_* line every command ends with
- `scratch` — Scratch work: scripts, data prep, notes and tests that aren't the app: saved with every push, never built or served
- `public` — Public apps: facing the internet: the appato.json allowlist and its path grammar
- `data` — Shared data & realtime: key/value storage, server-only SQL, and live updates between browsers
- `files` — File uploads: scoped blob storage for images, PDFs and exports
- `schedules` — Scheduled jobs & deferred tasks: cron schedules that travel with the version, and one-shot deferred work
- `python` — Python & GPUs: models, video, data work: Python functions the app's server starts as jobs (CPU today)
- `domains` — Custom domains: buying a domain and giving the app a real address
- `email` — Email: the app sends and receives its own mail
- `inspect` — Inspecting app data and files: reading and fixing what a deployed app stored
- `webhooks` — Webhooks: public inbound HTTP endpoints for third-party callbacks
- `sdk` — appato platform API reference: the server and browser SDK surface, verb by verb — the output of `appato sdk`
<!-- agent-docs:end -->
