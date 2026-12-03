---
name: livingspec-use-case
description: Write a spec as use cases (Writing Effective Use Cases format) in Living Spec, as a tree of linked pages and tasks on a branch for review. Use when the user says "write use cases", "spec this as use cases", "use case format", "/use-case", or asks for a main success scenario and extensions. Requires the livingspec MCP to be connected.
---

# Living Spec use cases

Write the spec as a tree of use cases in Living Spec: one page per goal, steps
that link down to the goals and tasks they depend on. **Writes go to a branch for
a person to review, never straight to main.**

The full guide, with the page shape and an example, is
[`authoring/use-case-writer.md`](https://github.com/livingspec/mcp-writeback-kit/blob/main/authoring/use-case-writer.md).

## Steps

1. **Pick the document and parent page.** Use the one this session works in, or
   `ListDocuments` and ask. Never guess a document id.
2. **Match the house style.** If the document already has use cases (search for
   "Main success scenario"), read one or two with `GetPage` and say in two or
   three lines which parts, wording and level markers you'll follow.
3. **Outline first, in chat.** The 🪁 summary goal, its 🌊 user goals, and for
   each the main success scenario in one line per step. Mark which steps become
   pages, which become tasks, and which stay plain text. Ask about anything the
   source doesn't settle (with `AskQuestion` when the person isn't in the chat).
4. **Write it on a branch.**
   - `EnsureBranch({ documentId, name: "use-cases" })`
   - `CreatePage` from the top down: the summary goal under the parent page,
     each user goal under the summary page. `CreateTask` for work steps.
   - `UpsertSection` each page's `Main success scenario` and `Extensions`, once
     every id exists, linking with `[Title](lspec://page/<id>)` and
     `[Title](lspec://task/<id>)`.
5. **Don't merge.** `LogRun` with what you wrote, and tell the person the branch
   to review.

## Page shape

Level (🪁 summary, 🌊 user goal, 🔩 subfunction) · Primary actor · Scope ·
Stakeholders and interests · Preconditions · Success guarantee · Trigger ·
**Main success scenario** · Extensions · Open questions. Skip parts with nothing
to say, never the main success scenario.

## Rules

- The page title is the goal: an actor and an active verb ("Coach records
  attendance").
- Steps are one sentence: one actor doing one thing. No UI details in steps.
- Extensions are numbered by the step they branch from (2a, 2a1) and end with
  where the use case continues, or that it ends.
- A step that is its own goal links to its own page. Work to build is a task.
  Obvious steps stay plain text.
- Write a shared step once and link to it from every use case that needs it.
- Link each domain noun to its term page when the document has them (see `/domain-model`).
- Ground every step in the source. Where it is silent, add an open question.
