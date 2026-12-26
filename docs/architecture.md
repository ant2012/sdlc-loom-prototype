# Architecture

A working Loom that agents fill through MCP and people use through a UI. It follows the [concept](https://github.com/ant2012/sdlc-loom/blob/main/docs/concept.md).

```mermaid
flowchart LR
    A[Agent] --> M[MCP server]
    H[Person] --> U[UI]
    U --> P[API]
    M --> C[Loom rules]
    P --> C
    C --> D[(Database)]
```

- **One place for rules.** The API and the MCP server are thin layers over the same code. Neither goes around it.
- **Agents never approve.** MCP has no tool for it, and the rules refuse it as well.
- **Agents write only through MCP.** They are not given the database or the API.
- **Tools match the work, not the tables.** For example: find scenarios, draft a scenario, propose a change, assess impact, ask a question.
- **History stays.** What was agreed is never overwritten. Every change records who made it and for whom.
- **Stack.** TypeScript, Postgres in Docker, React.

## Choices

| Choice | Reason |
| --- | --- |
| The tables follow the [data model of the concept](https://github.com/ant2012/sdlc-loom/blob/main/docs/model.md) | One table for each kind of thing, and typed links between them, so the database can refuse what makes no sense. What Loom needs in addition is marked "Added" in [schema.sql](../loom/db/schema.sql) |
| Readable IDs such as `SC-12` are the keys | They are in links, tickets, and commit messages, so they must not change |
| Reading goes through views | "What counts now" and "who gets it" are worked out in one place, and stored nowhere twice |
| A draft is edited in place | Only versions that people agreed to are worth comparing. The history of actions keeps what was sent before |
| MCP over HTTP, not started by the agent | The agent gets an address, and never the database password |
| The agent's name and who it acts for are sent with the connection | The agent does not repeat them in every call, and cannot change them halfway |
| API and MCP on separate ports | An agent can be given one without the other. There is no login, so this is not protection |
| Setup creates the first person | An agent has to act for someone, and at the start there is nobody |
| Organization, products, systems, and processes are described without approval | The concept asks for approval only for scenarios and contracts |
| Database diagrams are generated from the tables, and there is no DBML file here | The DBML file of the concept describes the model. The diagrams show what is really built, and GitHub shows Mermaid, but not DBML |
| An agent may record what is switched on or released | These are facts, read from other systems. Agreeing, adopting, confirming, and giving up stay with people |
| Problems after the agreement are worked out when someone looks, not stored | The list is always current, and nothing has to be closed by hand |
| Agents describe steps, and Loom draws them | A drawing made by hand would soon say something else than the text, and nobody could trace or approve it |
| Skills are a Claude Code plugin, apart from the MCP server | The server says what is allowed. The skills say how to work well, and can be changed without touching the rules |

## How it differs from the concept

Every part of the concept is built. These points work in a simpler way, or in addition:

- **No login.** People pick who they are. Loom shows a draft only to its author, but anyone can say that they are the author. The concept allows information to be restricted.
- **Loom does not fetch anything.** Tickets, module versions, and what is switched on are told to Loom by an agent or a script through MCP. It never writes to those systems.
- **Whether a ticket or the code matches is judged by an agent.** Loom keeps the answer and points it out.
- **Some things are in addition.** Each makes something possible that people use here:
  - The order of steps, and which scenario comes next. The diagrams are drawn from it.
  - What the author looked for in each kind of case. Approvers see it, and an agent cannot skip it.
  - Links between needs that ask for the same, or that contradict something.
  - Notes on a source, and sources in a version that the company does not run. Solidus fixed some faults in later versions, and that is worth knowing.
- **A retired scenario ends for everyone at once,** not for one audience after another.

## Moving the data

`npm run setup` moves an older Loom to these tables, in one transaction. It counts what matters before and after, such as versions in effect, statements, sources, evidence, and approvals. If a number differs, nothing is changed. The old tables stay in the schema `before_concept_model`, also with the earlier revisions of drafts, which are not repeated in the new ones.

The old data did not say everything that the new model asks for:

| Asked for | Chosen |
| --- | --- |
| Teams own things, not single people | Everyone who approved in person got a team, named after what it owns and marked as fictional |
| A proof says what is seen and how | The old text was only the first, so it is not kept as a proof. Whoever moves the data writes both again. The old text stays in `before_concept_model` |
| Evidence belongs to a proof | A run of a statement that had none got the proof "It is seen to happen in the running software" |
| Evidence and sources are apart | What was only read became a source, with the version of the module that was read. Versions that the company does not run are kept as text |
| A source shows what the statement says | A reading that could not tell stays a source, and its note says what was unclear. The two in our own data became known gaps of their modules |
| A change says whether the behavior exists or is new | It follows from what was drafted: a description of today, or a change |
| A contract version has a number | The description became version 1 |
| A decision is an agreed proposal | The separate decisions are gone. The proposal has the reason, the alternatives, and the date |

Not kept, because the concept has no place for it: rollout plans, dates to look at a decision again, being excused from approving, and links of a company's own kind. Moving stops if one of them holds data.

## Size

Loom is meant to stay quick for a large company. `npm run test:big` measures it with 5,000 people, 500 teams, 1,500 modules, 5,200 scenarios, and 200 open proposals, 1,000 user needs, and 2,000 tickets. It fails if anything takes longer than 0.6 seconds. Comparing the wording of scenarios would take most of that time, so each pair of versions is compared once, when the later one is drafted, and the result is kept.

| Page or action | Before | Now |
| --- | --- | --- |
| One scenario | 3.4 s | 0.1 s |
| List of scenarios, also by words | 6 s | 0.2 s |
| One proposal | 10 s | 0.1 s |
| My attention | 10 s | 0.5 s |
| List of proposals | no answer within 20 s | 0.2 s |
| Everything Loom points out | not there yet | 0.4 s |
| Numbers for the charts | not there yet | 0.5 s |
| Approve | not measured | 0.3 s |

Measured on 26 December 2026 on a laptop, for one user at a time. "Before" is from a similar company, without open proposals of its own.

- **Open proposals are examined together.** A page can need dozens of them, and each has to be checked against other scenarios. What they need is loaded in one go, and only once for each page. With 64 open proposals that all concern one person, their attention page went from 1.8 s and 2,600 queries to 0.1 s and 64. The company in the speed test had not shown this, because its proposals are spread over many people.
- **Only items and links are read whole,** and once for each page. Scenarios are read when a page needs them.
- **Postgres does not compile queries** (`jit=off`). It took longer than the queries themselves.
- **Lists come in pages,** with the total. This holds for agents as well, so an answer never floods them.
- **Text to search is stored with its index.** Overlaps are found through it, not by comparing every pair. This check is most of the time a list of proposals takes.
- **Scenarios that only share a module are shown apart,** because there can be hundreds.

The UI follows the same idea:

| Need | Answer |
| --- | --- |
| See the whole at a glance | An overview of the company: what is described and how it is known, proposals, decisions, needs, what Loom points out, open questions, and known gaps. Each number opens the list behind it |
| See what exists | The company as a tree. Branches load when they are opened, and every item is in it once, except a process that serves several products: it is in each of them, and says for whom else it is. A scenario that is only about some products names them. A module shows the contracts it offers, then its scenarios. The numbers on the overview lead to a list of each kind |
| Know where something is | Every item shows the way to it, as in the tree: company, domain, product, process, scenario, or company, system, module, contract. If it is in several, the first one counts, and the page lists the others. A small screen shows the start, the step above, and the item. The rest opens from the dots |
| See what is in one thing | A domain, a product, a system, and a process or team with others inside show their content on their page: as a tree, or as a list of all scenarios in it. The search there looks at every depth, for names and for situations. Other pages list their scenarios, and a long list can be searched. A person shows their teams, and an audience what is in effect for it |
| Find something | Search by name or ID from every page. Choosing a process, team, or domain includes what is inside it |
| See who did what | Every page of an item ends with the history of its actions: who, for whom, and when, without repeating what was written. The company page lists the agents, whom each acts for, and what it did most |
| See only what matters | "Concern me" on scenarios, proposals, needs, and what Loom points out, and a page for my teams |
| Decide | Approvals grouped by answer. Who is missing comes first |

What waits for someone, proposals, and search results stay flat lists: there, urgency or fit decides the order, not the place in the company.

How it is made:

- **React with [shadcn/ui](https://ui.shadcn.com) on Tailwind.** Its components are copied into [ui/components/ui](../loom/ui/components/ui) and belong to us: menus, dialogs, search, and charts come ready for keyboards and screen readers. [parts.tsx](../loom/ui/parts.tsx) builds what every page shares from them, and [ui/pages](../loom/ui/pages) has the pages. `shadcn.css` is a copy too, so the tool that adds components is not a dependency. To add one, run `npx shadcn@4 add <name>` in `loom`.
- **Nothing is made by hand that shadcn/ui has.** Chats are its messages and bubbles, notices are alerts, bars are progress bars or charts, and what opens is an accordion or a trace. The variants that Loom adds, such as the colors of a state, are in the copied components and marked as Loom's own. Made here are only the layout of a page, the text of statements, the steps of a scenario, and the Mermaid diagrams.
- **A choice between a few looks like tabs, but is a toggle group.** It filters or switches what is shown and has no panels, so tabs would tell screen readers something wrong.
- **One icon stands for one thing.** [icons.tsx](../loom/ui/icons.tsx) is the only place that says which icon a kind of item, a state, or something that Loom points out has. They are from [Lucide](https://lucide.dev/icons), which shadcn/ui uses too. An icon stands next to its word and never replaces it, so nobody has to learn them, and screen readers skip them. Kinds of items are gray, and the icon of a state has the color of the state. Names in a sentence have none.
- **The theme is [Darkmatter](https://tweakcn.com/editor/theme?theme=darkmatter)** with the fonts Geist and Geist Mono, light or dark. All colors are at the top of [style.css](../loom/ui/style.css). Links on white are darker than in the theme, because its orange is hard to read there. Text to read is in Geist, not in the monospaced font of the theme. Charts use its two colors: orange is what looks wrong, teal is what was seen running or approved, and gray is the rest.
- **A scenario can be read as it is or as proposed.** Its page switches between the version that counts now and the one each open proposal would make of it. A scenario opened from a proposal shows the proposed one. The address names the proposal, as in `#/scenarios/SC-142/PP-248`, so either version can be sent to someone. A proposed version says that it does not count yet, and can be discussed on its own. In the list of scenarios, the state "proposed" shows every version in an open proposal, so a scenario with two of them is there twice.
- **Questions and opinions look like a chat.** Each question is a conversation with its answers, and an answer is written right below it. What the reader wrote stands on the right. A conversation is about something that is not decided yet: a proposal, or its version of a scenario. An open question holds up only that proposal. When it is agreed or withdrawn, its conversations end. They can still be read with the proposal and with the version that came from it, because they explain why something was decided.
- **Nothing else has conversations.** What is in effect is decided, and domains, processes, systems, modules, teams, and people change rarely. If something in effect looks like a mistake, the statement is marked. If someone needs it to be different, that is a need. To change it takes a proposal, and there the conversation starts.
- **Every level counts the conversations inside it.** A scenario counts those about open proposals that change it. A module, system, process, product, and domain count those of everything in them, also of contracts, so an open question can be followed down to its scenario. Each conversation counts once, so a domain can show less than its processes together. Closed proposals, teams, and people do not count.
- **Charts stand beside the lists.** Each page shows the numbers that help on that page, such as whom the proposals wait for, or which of a team's processes look most wrong. They count what is described. No chart shows a share of everything, because nobody knows how much is missing.
- **Diagrams are drawn from the steps.** [flow.tsx](../loom/ui/flow.tsx) has four. They add to the text and never replace it, because people approve the text.
  - A process shows which scenario leads to which. A way back to an earlier one is a small box, so the normal way always runs down.
  - A process with processes inside shows which of them leads to which. This is worked out from their scenarios, so nobody has to describe it a second time. If no scenario leads from one to another, the page says so and only lists them.
  - A scenario shows its steps, with the other cases beside the step where they begin to differ. With many cases, they open on a click. This one is not made with Mermaid: 13 cases next to each other would be too wide to read, also on a phone.
  - With three or more parties, a scenario also shows what passes between them.
  - Where products differ, a filter shows the way for one of them. It stays when a box is opened, and says how much it leaves out.
  - A dashed frame means only read from the source, a solid one seen running.
- **[Mermaid](https://mermaid.js.org) draws all but the steps of a scenario,** in the colors of the theme. It is large, so it is loaded only on pages that show such a diagram.
- **The page may add styles of its own, but no scripts.** Some components insert small `<style>` elements, so the content security policy allows inline styles. Scripts, fonts, and requests stay limited to Loom.
- **A copy without a server.** `npm run site` writes what the API answers into JSON files and builds the UI to read them, so a snapshot can be on GitHub Pages. [copy.ts](../loom/ui/lib/copy.ts) filters and searches in the browser, and a test compares its answers with the API. Its buttons and forms open, but say that nothing is saved. Its search knows the start of words, not all their forms.
- **Approving asks first.** An approval stays in the history for good, so one click is not enough.
- **Charts never say how complete the description is.** Nobody can know that, so they count only what is there.
