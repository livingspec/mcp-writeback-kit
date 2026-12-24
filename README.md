# Living Spec write-back kit

Tools for working a spec with an AI coding agent over the Living Spec MCP, across
two phases of a spec's life:

- **Authoring** — *writing the spec in the first place*, in the customer's own
  template and voice. See [`authoring/`](./authoring/).
- **Write-back** — *keeping it current* as work happens, so decisions and
  progress don't end up stranded in the chat. Most of this README.

Plus one Claude Code hook that isn't about the spec itself:
[**waiting on you**](#waiting-on-you-sessions-stuck-on-you) shows in Living Spec
when a session is stuck on a permission prompt or your reply.

The two are independent — use either alone. The bulk of this kit is write-back,
because "remember to record what just happened" is the harder problem: a prompt
asking the agent to remember loses every race against the actual task, so it
needs a hook, not just an instruction.

## Authoring: writing the spec

Grounding beats prompting. A clever prompt is the small lever; the thing a raw
LLM can't match is drafting in the customer's *own* house style, learned from
their existing specs.

| File | What it is |
|---|---|
| [`authoring/spec-writer-prompt.md`](./authoring/spec-writer-prompt.md) | A reusable prompt that forces the parts people skip — explicit non-goals, checkable acceptance criteria, surfaced open questions. Paste it, drop it in your rules, or save it as a `/spec-writer` command. |
| [`authoring/domain-model-writer.md`](./authoring/domain-model-writer.md) | Model a domain as linked term pages plus a Mermaid diagram, starting from terms, the model or what happens (event storming); its actors and goals feed the use-case writer. Paste the prompt, or install the [`livingspec-domain-model`](./skill/livingspec-domain-model/) skill and run `/domain-model`. |
| [`authoring/use-case-writer.md`](./authoring/use-case-writer.md) | Specs as use cases (Writing Effective Use Cases), built as a tree of linked Living Spec pages: each step links down to its own goal or to a task. Paste the prompt, or install the [`livingspec-use-case`](./skill/livingspec-use-case/) skill and run `/use-case`. |
| [`authoring/voice-and-template.md`](./authoring/voice-and-template.md) | How to make a draft match the customer's template (structure) and voice (style) by grounding it in their existing Living Spec pages — a cheap prompt-only version that works today, and the better retrieval-based version. |

## Write-back: keeping the spec current

The problem this solves: decisions and progress end up in the chat and never make
it into the spec.

There's no single right form — different users want different amounts of
nudging. So this layer ships several pieces; use any or all.

| Layer | What it is | Reminds you? | Works in |
|---|---|---|---|
| **Skill** | `livingspec-writeback` — the *action*: summarize the session and write it to a Living Spec page, on a branch. | No (you run it) | Claude Code, Cursor, any MCP client |
| **Rules snippet** | A line in your always-on instructions telling the agent to offer a write-back at checkpoints. | Soft (agent-driven) | Claude Code, Cursor, … |
| **Stop hook (Claude Code)** | A conditional Claude Code hook that nudges automatically. Two modes: `reminder` (non-blocking) and `enforce` (blocks until you write back). | Yes (automatic) | Claude Code |
| **Stop hook (Cursor)** | A Cursor hook that nudges automatically by submitting a follow-up (the `enforce` analog — Cursor has no non-blocking mode). | Yes (automatic) | Cursor |

The skill is the *doing*; the rules snippet and hook are the *remembering*. Most
people want the **skill + rules snippet**. Add the **hook** if you want it
automatic; pick `enforce` only if you want it to actually stop you.

All write-backs go to a **branch for human review** — nothing lands on main
automatically.

## Install

Prereq: the `livingspec` MCP connected (see the "Connect Claude Code to Living
Spec" guide). The hook also needs `jq` and `bash`.

Get the kit (the install steps below run from inside it):

```bash
git clone https://github.com/livingspec/mcp-writeback-kit.git
cd mcp-writeback-kit
```

The Node hooks below install with `node install.mjs <hook>`, which copies the hook and every file it imports to `~/.claude/hooks/` (`--codex` for `~/.codex/hooks/`, `--target <dir>` for anywhere else) and names the settings file to merge. After a `git pull`, run `node install.mjs` with no names to refresh the kit hooks you already have, along with any file they newly need.

The waiting hooks (answer, assignment and Codex answer) share [`@dylans/agent-wake-engine`](https://www.npmjs.com/package/@dylans/agent-wake-engine) for their locks, state files and waking. The kit carries a copy of version 0.4.2 in `hooks/livingspec-wake-engine/`, and the installer copies that folder with the hooks, so you need no `npm install`. To move to a newer version:

```bash
npm pack @dylans/agent-wake-engine@<version>
tar xzf dylans-agent-wake-engine-<version>.tgz
cp package/*.mjs package/LICENSE package/package.json hooks/livingspec-wake-engine/
rm -r package dylans-agent-wake-engine-<version>.tgz
npm test
```

When Living Spec refuses a request because of a rate limit or a server error, the answer and assignment hooks wait as long as its `Retry-After` header asks. Without one, the gap starts at 15 seconds and doubles up to 5 minutes. Each session adds a little random time, so several sessions on one machine don't all retry at once.

Those waiting hooks can also report their own errors to GlitchTip or Sentry: a crash, a request to Living Spec that keeps failing three times in a row, or a request Living Spec refuses for a reason other than lost access (401, 403 and 404 are left out, since the hook just stops). Nothing is sent unless you give it a DSN. Set `LIVINGSPEC_HOOKS_SENTRY_DSN` in the environment your agent starts from, or keep it in the macOS Keychain:

```bash
security add-generic-password -s livingspec-hooks-sentry-dsn -a "$USER" -w '<your DSN>'
```

`LIVINGSPEC_HOOKS_SENTRY_ENVIRONMENT` names the environment on each report. Reports carry the hook's name and the request that failed. They leave out your token, email addresses, your home folder and the host name.

### 1. The skill (recommended)

Copy the skill into your skills directory:

```bash
# user scope (all projects)
cp -r skill/livingspec-writeback ~/.claude/skills/
# or project scope
cp -r skill/livingspec-writeback .claude/skills/
```

Then invoke it with `/livingspec-writeback`, or just ask "write this back to
Living Spec." Cursor users: point your skills/rules setup at the same
`SKILL.md`.

### 2. The rules snippet (portable, soft reminder)

Paste the block from [`rules-snippet.md`](./rules-snippet.md) into your
`CLAUDE.md` (Claude Code) or `.cursor/rules` (Cursor). This makes the agent
offer to write back on its own — no hook needed.

### 3. The Stop hook (Claude Code, automatic)

```bash
mkdir -p ~/.claude/hooks
cp hooks/livingspec-writeback-hook.sh ~/.claude/hooks/
chmod +x ~/.claude/hooks/livingspec-writeback-hook.sh
```

Then merge **one** of the `hooks` blocks into your settings:

- [`settings/reminder.settings.json`](./settings/reminder.settings.json) —
  non-blocking nudge (recommended).
- [`settings/enforce.settings.json`](./settings/enforce.settings.json) — blocks
  the stop once per interval until you write back.

into `~/.claude/settings.json` (all projects) or `.claude/settings.json` (one
project). Restart Claude Code, or run `/hooks` to confirm it's registered.

> The `command` uses `"$HOME/.claude/hooks/..."`; if your shell doesn't expand
> `$HOME` there, replace it with the absolute path.

### 4. The Stop hook (Cursor, automatic)

Cursor (v1.7+) has hooks too. The behaviour is the **enforce** analog only —
Cursor's stop hook can submit a follow-up message (which re-engages the agent)
or stay silent; it has no non-blocking "reminder" output. For a soft nudge in
Cursor, use the rules snippet above.

```bash
mkdir -p ~/.cursor/hooks
cp cursor/livingspec-mark-usage.sh cursor/livingspec-writeback-stop.sh ~/.cursor/hooks/
chmod +x ~/.cursor/hooks/livingspec-*.sh
```

Then merge the `hooks` block from [`cursor/hooks.json`](./cursor/hooks.json) into
`~/.cursor/hooks.json` (global) or `<project>/.cursor/hooks.json` (project). It
registers two hooks:

- `afterMCPExecution` → `livingspec-mark-usage.sh` marks a conversation as having
  used the Living Spec MCP. It's observe-only — it never affects the MCP call.
- `stop` → `livingspec-writeback-stop.sh` submits the write-back follow-up, gated
  by the same interval / quiet-after-write-back logic, with `loop_limit: 3` as a
  hard cap on auto follow-ups.

> Same `$HOME` caveat as above. Detection matches `livingspec` in the MCP call
> payload; if you've named the server differently, adjust the match in
> `livingspec-mark-usage.sh`.

## How the hook behaves

It's built to stay out of your way:

- **Only fires in sessions that actually used the Living Spec MCP** — Claude
  Code checks the session transcript; Cursor uses the `afterMCPExecution` marker.
  Unrelated work is never nudged.
- **At most one nudge per interval** (default 20 min), per session — this is
  also the loop guard that keeps `enforce` from blocking repeatedly.
- **Goes quiet after a write-back.** The skill writes a timestamp to
  `~/.claude/livingspec/last-writeback`; the hook respects it for one interval.
- **Fail-open.** Any problem (no `jq`, unreadable state) exits silently — a hook
  issue can never block your session.

Config (set as env in the hook `command`, or your shell):

| Variable | Default | Meaning |
|---|---|---|
| `LIVINGSPEC_WRITEBACK_MODE` | `reminder` | Claude Code only — `reminder` (non-blocking) or `enforce` (blocks). Cursor is always follow-up (enforce-style). |
| `LIVINGSPEC_WRITEBACK_INTERVAL_MIN` | `20` | minutes between nudges, and the quiet window after a write-back (both clients) |

## Uninstall

Remove the `Stop` block from your settings, delete
`~/.claude/hooks/livingspec-writeback-hook.sh`, and (optionally) clear
`~/.claude/livingspec/`.

## Waiting on you: sessions stuck on you

With several Claude Code sessions open, the ones stuck on a permission prompt or
waiting for your reply are easy to miss. This hook tells Living Spec when a
session starts waiting, and again when it's working, so it shows under
**Inbox → Needs you** until then. You can also dismiss it there.

Needs Node 18 or later and the Living Spec MCP server set up with an API token.
The hook sends the token your `livingspec` MCP server already uses, read from
`~/.claude.json` or the project's `.mcp.json`, to the API next to it.

```bash
node install.mjs agent-status
```

Merge the `hooks` block from
[`settings/agent-status.settings.json`](./settings/agent-status.settings.json)
into `~/.claude/settings.json` and restart Claude Code.

What it sends, and when:

- Only when a session starts waiting, and once when it resumes. Other tool calls
  stay on your machine.
- The session id, the folder name, and Claude Code's notification text.
- Nothing at all when it finds no token. Any network problem is ignored, so it
  never blocks a session.

| Variable | Default | Meaning |
|---|---|---|
| `LIVINGSPEC_TOKEN` | the MCP server's token | a different API token to send |
| `LIVINGSPEC_API_URL` | the MCP server's address | a different Living Spec server |

To remove it, delete those four hook entries from your settings and
`~/.claude/hooks/livingspec-agent-status.mjs`. Keep
`livingspec-connection.mjs` while another Living Spec hook still uses it.

## Answers that wake the session

An agent that asks you something with `AskQuestion` and then ends its turn
doesn't hear your answer until someone tells it to look. This hook waits for the
answer in the background. Once you answer in Living Spec, it starts a new turn
in that session with the answer in it. The session has to stay open.

Needs Node 22 or later and Claude Code with `asyncRewake` hooks. It finds the
token the same way as the waiting hook above, from the MCP server that asked the
question.

```bash
node install.mjs answer-waiter
```

Then merge the `hooks` block from
[`settings/answer-waiter.settings.json`](./settings/answer-waiter.settings.json)
into `~/.claude/settings.json` and restart Claude Code. If your Living Spec MCP
server has another name in your config, use it in place of `livingspec` in the
matcher.

How it behaves:

- It runs after each `AskQuestion` call and asks Living Spec about that one
  question, each request held up to 30 seconds.
- An answer wakes the session with the question, the answer and any tasks made
  from it. A canceled question ends the wait without waking anything.
- Claude Code stops a hook at its `timeout`, ten minutes unless set; the
  settings file sets a day, which is also as long as the hook waits on its own.
- Asking the same question again in a session doesn't start a second wait.

To remove it, delete that `PostToolUse` entry from your settings and
`~/.claude/hooks/livingspec-answer-waiter.mjs`.

## A plan that follows the todo list

Claude Code keeps a todo list for each session. This hook copies it into the
session's plan in Living Spec, so the run card and **Needs you** show where the
agent is without it calling `SetPlan`.

```bash
node install.mjs todo-plan
```

Then merge the `hooks` block from
[`settings/todo-plan.settings.json`](./settings/todo-plan.settings.json) into
`~/.claude/settings.json` and restart Claude Code.

How it behaves:

- It remembers which document the session last wrote to through Living Spec,
  and Living Spec finds the session's run from that call, so two sessions on
  one document don't mix.
- It follows `TodoWrite` and the newer `TaskCreate` and `TaskUpdate` tools.
- Only the agent's own steps change. Steps it handed to you stay, and a plan
  waiting for your OK is left alone.
- Nothing is sent until the session has written to a document, since there is
  no run to update before that.

## Tasks that wake the session

When you assign a task to an agent's token in Living Spec, an idle Claude Code
session on that token can pick it up without being told. After each turn this
hook waits in the background for newly assigned tasks. What happens next
depends on where the task is:

- **In a document the session has worked on this session:** it wakes the
  session with the task's title. The session decides whether to take it with
  `TakeAssignment`. A session that hasn't touched any document yet counts every
  document as its own.
- **In any other document:** it doesn't wake the session. The next time you
  write to that session, the task is added to the context once, so the session
  can mention it or take it, or leave it.
- **Nobody took it for 30 minutes:** exactly one waiting session on the
  machine wakes to decide. If it leaves the task, the task shows in Needs you
  for the agent's owner and the document's admins, with an Assign menu for a
  person or another agent.

```bash
node install.mjs assignment-waiter
```

Then merge the `hooks` block from
[`settings/assignment-waiter.settings.json`](./settings/assignment-waiter.settings.json)
into `~/.claude/settings.json` and restart Claude Code. It registers the same
script for `Stop` (the background wait) and `UserPromptSubmit` (the list of
tasks set aside).

- One waiter runs per session, for up to a day.
- It reports tasks assigned after the session started waiting; earlier ones
  show through `ListAssignments`.
- A task someone already took wakes nobody.
- "Worked on" means the session called a Living Spec tool with that document's
  id; the hook reads this from the session's transcript.

## LogRun after shipping

Living Spec records what an agent changes in Living Spec on its own. It can't see a push, a merge or a deploy. This Claude Code hook catches those: when a turn ends after a `git push`, a `gh pr merge` or `glab mr merge`, a package publish or a Kargo promotion, and the session hasn't called `LogRun` since, it stops the turn once and asks the agent to log what shipped and what's next.

```bash
node install.mjs logrun-reminder
```

Merge the `hooks` block from
[`settings/logrun-reminder.settings.json`](./settings/logrun-reminder.settings.json)
into `~/.claude/settings.json`.

Good to know:

- It runs only where a Living Spec MCP server is set up, and asks once per new push or promotion.
- To count other tool calls as shipping, such as a deploy tool, set `LIVINGSPEC_LOGRUN_AFTER` to a regular expression matched against the tool name and its input.
- It reads the last 16 MB of the transcript, so a LogRun older than that doesn't count.

## Asks that reach Needs you

When an agent's last message asks you to do something, that ask belongs in Living Spec's Needs you list, not only in the chat. This Claude Code hook catches a turn that ends with an ask but made no `SetPlan`, `UpdatePlanStep` or `AskQuestion` call, and stops it once so the agent adds the ask as a step you own.

It only knows an ask by a marker line, so it does nothing until you set one that matches how your agent writes asks, for example a `Do:` line from a reply format in your rules:

```bash
node install.mjs needs-you-check
```

Merge the `hooks` block from
[`settings/needs-you-check.settings.json`](./settings/needs-you-check.settings.json)
into `~/.claude/settings.json`, then change `LIVINGSPEC_NEEDS_YOU_MARKER` in it. The first capture group is the ask. Asks matching `LIVINGSPEC_NEEDS_YOU_SKIP` (default `^nothing`) are ignored.

## Decisions and releases that reach Living Spec

When you decide something in the chat, the decision should also be in Living Spec, where your team and your phone can see it. When a release goes out, the changelog should say what changed. This Claude Code hook checks both:

- Right after you answer a question in chat (`AskUserQuestion`), it reminds the agent to record it: `AskQuestion` on the document the work belongs to, then `CancelQuestion` with "Answered in chat: <the decision>".
- At the end of a turn, it blocks while a chat decision has no such record.
- If you set `LIVINGSPEC_CHANGELOG_DOC` to your changelog document's id, it also blocks when a release has no write to that document after it.

```bash
node install.mjs writeback-check
```

Merge the `hooks` block from
[`settings/writeback-check.settings.json`](./settings/writeback-check.settings.json)
into `~/.claude/settings.json`, and put your changelog document id in `LIVINGSPEC_CHANGELOG_DOC` if you want the release check.

Good to know:

- A release is opening a Kargo promote page for a `-prod` stage in a browser tool, or running `kargo promote` to one. Set `LIVINGSPEC_RELEASE_PATTERN` to a regular expression to count something else; it is matched against browser tool calls and shell commands only. Text written into Living Spec, such as a LogRun note that mentions a promotion, never counts.
- Questions about how to hand over detail aren't decisions. `LIVINGSPEC_DECISION_SKIP` names their option labels (default: Inline, Markdown file, PDF file, Skip).
- A cancel reason starting "Withdrawn:" also settles a decision, for a question that no longer applies.
- `LIVINGSPEC_DECISIONS_SINCE` (an ISO time) leaves out decisions from before it. Set it when you add the check to sessions that are already running, so it starts with new decisions instead of a session's whole history.

## Checks that reach sessions already running

Claude Code reads its hook settings when a session starts. A hook you add to `~/.claude/settings.json` later doesn't run in sessions that are already open until you open `/hooks` in each one or restart it. Long sessions miss new checks for days.

The LogRun reminder avoids that for end-of-turn checks: it also runs every check listed in `~/.claude/livingspec/stop-checks.json`, and it reads that list each time a turn ends. Install the LogRun reminder and the checks, then list them instead of adding their `Stop` entries:

```json
{
  "checks": [
    { "module": "livingspec-writeback-check.mjs", "env": { "LIVINGSPEC_CHANGELOG_DOC": "<changelog document id>" } },
    { "module": "livingspec-needs-you-check.mjs", "env": { "LIVINGSPEC_NEEDS_YOU_MARKER": "^\\s*Do:\\s*(.+)$" } }
  ]
}
```

Good to know:

- A listed check's own `Stop` entry does nothing, so a session that has both runs it once.
- `env` holds the settings a check would otherwise get from its `Stop` entry. `LIVINGSPEC_STOP_CHECKS` points at another list file.
- Only files in the hooks folder can be listed.
- The reminder right after a chat answer is a `PostToolUse` hook, so it still needs `/hooks` or a restart. The end-of-turn check catches the same decisions.

## Codex, Gemini CLI and Cursor

`hooks/livingspec-agent-hooks.mjs` brings two Living Spec hooks to these agents:

- **LogRun reminder:** once a session changed Living Spec and hasn't called `LogRun`, its next stop asks for it, once.
- **Waiting status:** the session shows under **Inbox → Needs you** while it waits for you, the same as the Claude Code hook above.

Codex gets a third, `hooks/livingspec-codex-answer-waiter.mjs`:

- **Waiting for your answer:** after `AskQuestion`, the end of the turn waits up to 55 minutes for your answer in Living Spec (`LIVINGSPEC_CODEX_WAIT_SECONDS`, default 3300). When you answer, Codex carries on with it. A canceled question stops the wait; a question is forgotten a day after it was asked.

Needs Node 18 or later. Copy the script and `livingspec-connection.mjs`, then merge the snippet for your agent. Gemini CLI and Cursor reuse the token of the `livingspec` server in `~/.gemini/settings.json` or `~/.cursor/mcp.json`. Codex keeps its config in TOML, so for Codex set `LIVINGSPEC_TOKEN` in the environment it starts from.

| Agent | Copy the script to | Merge | Into |
|---|---|---|---|
| Codex | `~/.codex/hooks/` | [`codex/hooks.json`](./codex/hooks.json) | `~/.codex/hooks.json` |
| Gemini CLI | `~/.gemini/hooks/` | [`gemini/settings.json`](./gemini/settings.json) | `~/.gemini/settings.json` |
| Cursor | `~/.cursor/hooks/` | [`cursor/agent-hooks.json`](./cursor/agent-hooks.json) | `~/.cursor/hooks.json` |

```bash
node install.mjs --codex agent-hooks codex-answer-waiter
```

Good to know:

- Codex asks you to trust new hooks once before they run.
- These agents mark a session waiting as soon as a turn ends, not after a minute of quiet like Claude Code, so a session you're chatting with shows briefly between turns.
- Only Claude Code can wake an idle session when you answer. Codex waits for the answer at the end of its turn instead; Gemini CLI and Cursor don't wait.
- In Cursor, use either this LogRun reminder or the write-back stop hook above, not both, or the agent gets two follow-ups.
- Without a token, only the LogRun reminder works.

## License

MIT. See [LICENSE](./LICENSE).
