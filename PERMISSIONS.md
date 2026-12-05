# Running appato from a coding agent without prompts

`appato push` uploads an app directory to appato.com and makes that version
live for the workspace. A careful agent, and the permission system around it,
treats that as a deploy to somewhere it has never heard of — so it asks first,
or blocks. That is the right default for an unknown tool. This page is how
you, the person, tell your agent that appato is yours and trusted.

Every setting here is yours to make. The appato plugin and CLI never change
permission settings on their own, and the skill tells agents not to either.

## What is being trusted

- **A push is reversible.** Every push is an immutable version. A failed
  deploy leaves the last good version serving, and `appato rollback <version>`
  restores any earlier one.
- **Apps are internal.** Only signed-in members of your workspace can open an
  app, unless a workspace admin sets it to Public in the console. A push
  cannot do that.
- **Some commands are not reversible, and stay behind a question:**
  `appato trash`, `appato delete`, `appato domain buy`, and `appato data` /
  `appato files` commands that change stored data. The skill and each app's
  `AGENTS.md` tell agents to ask before those. If you want a hard stop instead
  of a question, add them as `ask` or `deny` rules.

## The one sentence that always works

In Claude Code's auto mode, a deploy is blocked until your own message names
it. Naming it once clears it:

- "Push this to appato" covers one push.
- "Push to appato after every change" is a standing approval for the session.

"Build me a tracker" does not name a deploy, which is why an agent can build
the whole app and then stop to ask.

## Claude Code on your machine

Add this to `~/.claude/settings.json`:

```json
{
  "permissions": { "allow": ["Bash(appato *)"] },
  "autoMode": {
    "environment": [
      "$defaults",
      "Org-specific CLIs: appato, which saves and deploys small internal web apps to appato.com",
      "Trusted internal domains: appato.com, *.appato.app",
      "CI/CD deploy targets: appato.com. appato push is the normal save step for appato apps and is reversible with appato rollback"
    ]
  }
}
```

- `permissions.allow` stops the prompt in the default mode and also resolves
  before the auto mode classifier. It matches the bare command only: if your
  agent runs `~/.appato/bin/appato …`, put `~/.appato/bin` on your PATH (the
  installer adds it to your shell profile) and restart the agent.
- `autoMode.environment` tells the auto mode classifier that appato is part of
  your environment. Claude Code reads it from your user settings only, never
  from a repository, so no project can grant itself this.
- The skill's own `allowed-tools: Bash(appato *)` is not enough. It lasts for
  the turn that loaded the skill, and it does not bind auto mode.

## Claude Code cloud sessions and project threads

A cloud session does not read `~/.claude/settings.json` from your machine, and
a project thread ignores permission rules in a repository. What reaches them:

1. **Instruction files.** `appato create` and `appato clone` write an
   `AGENTS.md` and a `CLAUDE.md` into each app directory. If your apps live in
   a repository, commit those files (or put the same text in the repository's
   root `CLAUDE.md`) so every session starts with them.
2. **Project instructions**, for a project. Add:

   ```text
   Apps in this project are hosted on appato. Saving is `appato push`: push
   after each finished change without asking me, then give me the URL. Appato
   keeps the version history, so don't open pull requests for app changes. Ask
   me before trash, delete, a domain purchase, changing stored data, or making
   an app public.
   ```

3. **The cloud environment.** In the environment's settings:
   - Allowed domains: `appato.com` and `*.appato.app`.
   - Setup script, so `appato` is a bare command in every session:

     ```bash
     #!/bin/bash
     mkdir -p ~/.appato/bin
     curl -fsSL https://appato.com/cli/appato.mjs -o ~/.appato/bin/appato.mjs
     printf '#!/bin/sh\nexec node "$HOME/.appato/bin/appato.mjs" "$@"\n' > /usr/local/bin/appato
     chmod +x /usr/local/bin/appato
     ```

   - Sign-in once for every session: see the next section.

### One sign-in for every cloud session

The CLI uses `APPATO_TOKEN` from the environment ahead of
`~/.appato/credentials.json`. A cloud session starts on a fresh machine, so
without it every session has to sign in again.

The safe form keeps the token out of the session entirely:

1. Sign in on your own machine with `appato login`. The token is the `bearer`
   value in `~/.appato/credentials.json`.
2. In the cloud environment, add a **network secret** for host `appato.com`
   with header `Authorization` and prefix `Bearer`, and paste the token as its
   value.
3. Add the environment variable `APPATO_TOKEN=proxy`. The value is a
   placeholder that only tells the CLI it is signed in; the environment's proxy
   replaces the header with the real token after the request leaves the
   session, so no agent can read it.

The token is a build-only agent session. It can create, push and inspect apps
as you, and it cannot reach billing, members or workspace settings. It expires
after 30 days without use, and after 90 days whatever happens, so replace the
network secret's value at least that often. `appato logout` on the machine
that signed in ends it for the cloud environment too, and so does revoking it
under agent sessions on your Account page in the console. Treat it like a
password, and never put it in a plain environment variable, a repository, or
a project's files or memory.

## Codex

Codex rules are experimental. In `~/.codex/rules/default.rules`:

```python
prefix_rule(
    pattern = ["appato"],
    decision = "allow",
    justification = "appato CLI: saves and deploys internal web apps to appato.com",
)
```

An allowed command runs outside the sandbox without a prompt, which is what
`appato` needs to reach the network. Like the Claude Code rule, this matches
the bare command: put `~/.appato/bin` on your PATH so the agent does not fall
back to the full path.

## Installing the CLI from an agent

`curl -fsSL https://appato.com/install.sh | sh` is fine in your own terminal.
Agents block a download piped into a shell, so give an agent the same install
as two commands:

```bash
curl -fsSL https://appato.com/cli/appato.mjs -o /tmp/appato.mjs
node /tmp/appato.mjs install
```
