# Domain-model writer

A prompt for modelling a domain in Living Spec before, or alongside, writing
its [use cases](./use-case-writer.md). It gives you three ways in. Pick the one
that fits what you know; you can switch later, and you don't have to finish one
before starting use cases.

| Start from | When it fits | What you get first |
|---|---|---|
| **Terms** (glossary first) | You know the words people use but not every rule | One page per term, and a diagram drawn from them |
| **The model** (entities first) | The data is the hard part: records, fields, rules that must always hold | Entities, their fields, how they relate, and the rules |
| **What happens** (event storming) | The flow is the hard part: steps, hand-offs, things that trigger other things | Events in order, what causes each, who does it |

All three end in the same place: one page per domain term, a diagram, and a
list of actors and their goals that the use-case writer picks up.

## What the model looks like in Living Spec

- **One page per term:** Player, Assessment, Team, Season. Each says what it
  is in one line, the rules that hold for it, and how it relates to other terms
  (as links to their pages).
- **A summary page** with a Mermaid diagram of the terms and how they relate
  (`classDiagram` or `erDiagram`), and, for event storming, a `flowchart` of the
  events in order.
- **Actors and their goals:** the people and systems in the model, each with
  the goals they bring. These become the use cases' primary actors and summary
  goals.
- **Open questions** on the page they're about, not in a separate list.

A use case step that mentions a domain term links to the term's page, so
opening "Assessment" shows every use case that touches it.

## Term page shape

```markdown
**Term:** Assessment
**What it is:** one coach's rating of one player's skills, on one day.

**Rules:**
- A player has at most one assessment per coach per day.
- Scores run from 1 to 5.

**Relates to:**
- [Player](lspec://page/…): the one being assessed
- [Coach](lspec://page/…): the one assessing

**Events:** Assessment recorded, Assessment corrected (event storming only)

**Open questions:**
- Can a parent see the scores?
```

## The prompt

```markdown
Model this domain in Living Spec. Before writing, ask me which way in fits:
terms first (glossary), the model first (entities, fields, rules), or what
happens first (event storming: events, what triggers them, who acts). If I
don't mind, pick the one the source material supports best and say why in one
line.

Whichever way, produce:
- one page per domain term, with what it is in one line, the rules that hold
  for it, and how it relates to other terms (as links to their pages);
- a summary page with a Mermaid diagram of the terms and relations, plus a
  flowchart of events if we used event storming;
- a list of actors and their goals, for the use-case writer.

Rules:
- Use the words the source uses. If two words mean the same thing, pick one and
  note the other on its page.
- Model only what the behavior needs. If a term exists only "for later", leave
  it out or mark it as an open question.
- Put every rule you inferred but couldn't confirm in Open questions on that
  term's page.
- Read the document's existing pages first (ListPages, SearchPages) and reuse
  term pages that already exist instead of making duplicates.

Write it on a branch: EnsureBranch, wait until ListPages shows the document's
pages, then CreatePage for the summary and each term under it, and add the
links once every page exists. Don't merge; tell me the branch to review. When
we write use cases next, link each domain noun in a step to its term page.
```

## Building it with the MCP tools

1. `EnsureBranch` with a stable name, such as `domain-model`. Wait until
   `ListPages` shows the document's pages before writing.
2. `CreatePage` for the summary page, then one page per term under it.
3. `UpdatePage` on each term to add its "Relates to" links, and on the summary
   to add the Mermaid diagram and the actor list, once every id exists.
4. Leave the branch for review and `LogRun` with what you modelled.

The use-case writer then starts from the actor list and links terms in its
steps; a term it needs that isn't modelled yet goes back here as an open
question.
