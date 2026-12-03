# Use-case writer

A prompt for writing specs as use cases, in the style of Alistair Cockburn's
*Writing Effective Use Cases*, adapted to Living Spec.

The book's format is flat: one long document, use cases numbered UC1, UC2, …,
and a step that needs more detail says "see UC7". Living Spec pages link to each
other, so the same spec becomes a tree you can walk:

- each use case is its own page
- a step that is a goal of its own links to the page for that goal, one level down
- a step that is a piece of work is a task, right in the step
- an extension that grows past a few lines becomes its own use case page

A reader starts at the top goal and opens only the branches they care about. A
task in step 3 is the same task the team tracks, so its status shows in the spec.

Use it three ways: paste the prompt below into a chat, drop it into your always-on
instructions, or install the [`livingspec-use-case`](../skill/livingspec-use-case/)
skill and run `/use-case`.

## The page shape

Every use case page has the same parts, in this order. Leave out a part that has
nothing to say, except the main success scenario.

```markdown
**Level:** 🪁 summary | 🌊 user goal | 🔩 subfunction
**Primary actor:** who wants the goal
**Scope:** the system being specified

**Stakeholders and interests:**
- Actor: what they need out of it

**Preconditions:** what is true before it starts
**Success guarantee:** what is true when it works
**Trigger:** what starts it

**Main success scenario:**

1. [User opens the search pane](lspec://task/…)
2. [User types a few words](lspec://task/…)
3. [System finds titles, tags and text that match](lspec://page/…)
4. [System shows the matches](lspec://task/…)

**Extensions:**

- 2a. User wants more control over the search
  - 2a1. [User opens the filters](lspec://task/…)
  - 2a2. [System shows the filter form](lspec://page/…)
- 2b. [User saves the search for later](lspec://page/…)
- At any time, [user clears the search](lspec://task/…)

**Open questions:**
- …
```

- **The page title is the goal**, as an actor and an active verb: "User saves a
  search", "Coach records attendance". Not "Saved searches".
- **Levels:** 🪁 a summary goal spans several sittings and is mostly links to
  user goals. 🌊 a user goal is one sitting, one person, one result they would
  call done. 🔩 a subfunction is a step that is only worth its own page because
  several use cases share it.
- **Steps** are one sentence each: an actor does one thing, or the system does
  one thing. No UI details in the steps; put those under "UI details" at the end
  if they matter.
- **Extensions** are keyed to the step they branch from: 2a, 2b, then 2a1, 2a2
  for their own steps. End an extension with where it goes next ("use case
  continues from 3") or that it ends. "At any time" covers things that can
  happen at any step.

## Turning steps into chips

Each step either stays plain text or becomes a chip:

| The step is… | Make it |
|---|---|
| a goal with its own steps or extensions | a link to a use case page one level down |
| something the system must do that needs detail (rules, limits, data) | a link to a page that holds the detail |
| a piece of work someone will build | a task |
| obvious, or already covered by a parent | plain text |

- **One page per goal.** If two use cases share a step ("User signs in"), write
  it once and link to it from both.
- **Children sit under the use case that first needs them**, so the sidebar shows
  the same tree as the spec.
- **Don't nest deeper than the reader needs.** Three levels (summary, user goal,
  subfunction) covers most products.

## The prompt

```markdown
Write this spec as use cases in the Writing Effective Use Cases format, as a tree
of Living Spec pages.

Before writing, read one or two existing use case pages in this document (use
ListPages, then GetPage) and match their parts, wording and level markers. Tell me
in two or three lines what you took from them. If the document has none, use the
page shape below.

Page shape, in order: Level (🪁 summary, 🌊 user goal, 🔩 subfunction), Primary
actor, Scope, Stakeholders and interests, Preconditions, Success guarantee,
Trigger, Main success scenario, Extensions, Open questions. Skip any part that
has nothing to say, except the main success scenario.

Rules:
- One page per use case. The page title is the goal: an actor and an active
  verb.
- Start with the 🪁 summary goal. Its steps link to 🌊 user goal pages one
  level down.
- Steps are one sentence: one actor doing one thing. No UI details in steps.
- Number extensions by the step they branch from (2a, then 2a1, 2a2). End each
  with where the use case continues, or that it ends.
- A step that is a goal of its own links to its own page. A step that is work
  to build is a task. A step that is obvious stays plain text.
- Write a shared step once and link to it from every use case that needs it.
- If the document has term pages (from the [domain-model writer](./domain-model-writer.md)), link each domain noun in a step to its term page. A term you need that isn't modelled becomes an open question.
- Ground every step in what I gave you or what the document already says. Where
  the source is silent, add an open question instead of guessing.

Write it on a branch: EnsureBranch, then create the pages from the top down
(CreatePage with the parent page as parentId, CreateTask for work steps), so
each link points at a page or task that exists. Link with
[Title](lspec://page/<id>) or [Title](lspec://task/<id>) in the markdown. Don't
merge; tell me the branch to review.
```

## Building the tree with the MCP tools

The order matters, because a link needs the id of the page it points to:

1. `EnsureBranch` with a stable name, such as `use-cases`.
2. `CreatePage` for the 🪁 summary goal, under the page the spec belongs to.
3. `CreatePage` for each 🌊 user goal, with the summary page as `parentId`.
   `CreateTask` for each work step, under the page whose step it is.
4. `UpsertSection` on each page with the heading `Main success scenario` (and
   then `Extensions`), now that every id exists.
5. Leave the branch for a person to review, and `LogRun` with what you wrote.

Writing the scenario last also means a retry updates the section rather than
adding a second copy.
