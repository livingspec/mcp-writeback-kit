---
name: livingspec-domain-model
description: Model a domain in Living Spec as linked term pages plus a diagram, starting from terms (glossary), the model (entities and rules) or what happens (event storming), on a branch for review. Use when the user says "domain model", "model the domain", "glossary", "event storming", "/domain-model", or wants the terms settled before writing use cases. Requires the livingspec MCP to be connected.
---

# Living Spec domain model

Model the domain as linked pages: one page per term, a summary with a Mermaid
diagram, and the actors and goals that use cases start from. **Writes go to a
branch for a person to review, never straight to main.**

The full guide is
[`authoring/domain-model-writer.md`](https://github.com/livingspec/mcp-writeback-kit/blob/main/authoring/domain-model-writer.md).

## Steps

1. **Pick the document.** Use the one this session works in, or
   `ListDocuments` and ask. Never guess a document id.
2. **Pick the way in, with the person.** Offer three, briefly:
   - **Terms first:** the words are known, the rules aren't.
   - **Model first:** the data and its rules are the hard part.
   - **What happens first (event storming):** the flow is the hard part.
   If they don't mind, pick the one the source supports best and say why.
3. **Reuse what's there.** `ListPages` and `SearchPages` for existing term
   pages before creating new ones.
4. **Outline in chat.** Terms with a one-line meaning each, their relations,
   the actors and their goals, and the open questions. Ask about anything the
   source doesn't settle (with `AskQuestion` when the person isn't in the
   chat).
5. **Write it on a branch.**
   - `EnsureBranch({ documentId, name: "domain-model" })`, then wait until
     `ListPages` shows the document's pages before writing.
   - `CreatePage` for the summary, then one page per term under it.
   - `UpdatePage` to add "Relates to" links and the Mermaid diagram once every
     id exists.
6. **Don't merge.** `LogRun`, and tell the person the branch to review.
   Suggest `/use-case` next, starting from the actor list.

## Term page

**Term** · **What it is** (one line) · **Rules** · **Relates to** (links to
other term pages) · **Events** (event storming only) · **Open questions**

## Rules

- Use the source's words; one word per concept, synonyms noted on the page.
- Model only what the behavior needs.
- Inferred but unconfirmed rules go under Open questions on that term's page.
