---
name: appato
description: >-
  Build, change, deploy, and troubleshoot small internal web apps
  ("utilities") on appato, and report bugs in the appato platform or CLI
  through its CLI-independent intake. Use whenever the user asks for an appato
  app or internal team utility, wants an appato app to receive inbound
  webhooks or third-party callbacks, reports appato or CLI failures,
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
   adopts it in place. If the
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
     admin's sign-in); push prints whether the list is actually served.
5. **Write code** to the app conventions (`appato guide conventions`),
   then push and share the printed URL with the user. Each platform feature
   has its own topic — storage and realtime (`data`), uploads (`files`),
   `schedules`, `email`, `public` paths, custom `domains`, `webhooks`, and
   reading what an app stored (`inspect`). Read a topic with
   `appato guide <topic>` BEFORE writing code that uses that feature;
   `appato sdk` is the API reference for all of them.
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
     changed this turn, run `appato describe --title "..." --description
     "..."` so the workspace listing stays truthful.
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

   To see what a server route answers — after a push, or while chasing a
   bug — run `appato request <path>` (`--data '<json>'` sends a POST,
   `--method` picks another verb). It calls the deployed app as the
   signed-in user, waits until the deployed version is the one answering,
   and prints the status, the start of the body and an `APPATO_RESPONSE`
   line. Use it instead of fetching the app URL yourself: a bare fetch has
   no sign-in, and for a few seconds after a push the previous version can
   still answer. It is the live app with real data — a POST, PUT, PATCH or
   DELETE changes what the user's coworkers see, so send only what the task
   calls for.
9. **Before ending ANY response where you touched app files, push — and
   state the deploy status explicitly**, using the values from the CLI's
   machine line (`appato guide cli`): e.g. "Deployed to <url> (v12, sha
   3f9a01c2b4d6)."
   or "⚠ NOT deployed — the last push failed: <reason>." Never end a turn
   leaving the user unsure whether the live app matches what you built. If
   you changed files but cannot push (not logged in, CLI missing), say so
   and tell the user what's needed.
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
  library. A static `index.html` should use `#/...` hash paths so deep links
  keep resolving to that asset; use pathname routes only when the fetch
  handler genuinely serves the shell for every view. Prefer human-readable
  slugs over opaque ids: `/polls/lunch-spot`, not `/poll?id=8f3a2c`.

## More topics

Each platform feature has its own page. Read it BEFORE writing code that
uses the feature: `appato guide <topic>` prints it offline, and the same
text is at https://appato.com/docs/<topic>.md.

- `cli` — CLI output contract: the machine-readable APPATO_* line every command ends with
- `public` — Public apps: facing the internet: the appato.json allowlist and its path grammar
- `data` — Shared data & realtime: key/value storage, server-only SQL, and live updates between browsers
- `files` — File uploads: scoped blob storage for images, PDFs and exports
- `schedules` — Scheduled jobs & deferred tasks: cron schedules that travel with the version, and one-shot deferred work
- `domains` — Custom domains: buying a domain and giving the app a real address
- `email` — Email: the app sends and receives its own mail
- `inspect` — Inspecting app data and files: reading and fixing what a deployed app stored
- `webhooks` — Webhooks: public inbound HTTP endpoints for third-party callbacks
- `sdk` — appato platform API reference: the server and browser SDK surface, verb by verb — the output of `appato sdk`
<!-- agent-docs:end -->
