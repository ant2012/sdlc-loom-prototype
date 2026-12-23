# Architecture

A working Loom that agents fill through MCP and people use through a UI. It follows the [concept](https://github.com/ant2012/sdlc-loom/blob/concept-v1/docs/concept.md).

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
- **History stays.** Scenario versions and decisions are never overwritten. Every change records who made it and for whom.
- **Stack.** TypeScript, Postgres in Docker, React.

## Choices

| Choice | Reason |
| --- | --- |
| One table for all items | Messages and links can point to anything, as the concept asks |
| MCP over HTTP, not started by the agent | The agent gets an address, and never the database password |
| The agent's name and who it acts for are sent with the connection | The agent does not repeat them in every call, and cannot change them halfway |
| API and MCP on separate ports | An agent can be given one without the other. There is no login, so this is not protection |
| Setup creates the first person | An agent has to act for someone, and at the start there is nobody |
| Organization, products, systems, and processes are described without approval | The concept asks for approval only for scenarios and contracts |
| Database diagrams are generated from the tables, and there is no DBML file | GitHub shows Mermaid, but not DBML. A second description of the tables would have to be kept in step by hand |
| An agent may record what is switched on or released | These are facts, read from other systems. Agreeing, adopting, confirming, and giving up stay with people |
| Problems after the agreement are worked out when someone looks, not stored | The list is always current, and nothing has to be closed by hand |
| Skills are a Claude Code plugin, apart from the MCP server | The server says what is allowed. The skills say how to work well, and can be changed without touching the rules |

## How it differs from the concept

Every part of the concept is built. These points work in a simpler way:

- **No login.** People pick who they are, so nothing can be hidden from anyone. The concept allows information to be restricted.
- **Loom does not fetch anything.** Tickets, module versions, and what is switched on are told to Loom by an agent or a script through MCP. It never writes to those systems.
- **Whether a ticket or the code matches is judged by an agent.** Loom keeps the answer and points it out.
- **A decision comes up again on a date.** If it names a condition, people have to notice it.
- **A process that joins a scenario gets a new version of it.** It asks only its own owners, and needs its own evidence, but it is not an audience of its own.
- **A retired scenario ends for everyone at once,** not for one audience after another.

## Size

Loom is meant to stay quick for a large company. `npm run test:big` measures it with 5,000 people, 500 teams, 1,500 modules, 5,200 scenarios, and 200 open proposals, 1,000 user needs, and 2,000 tickets. It fails if anything takes longer than 0.6 seconds. Comparing the wording of scenarios would take most of that time, so each pair of versions is compared once, when the later one is drafted, and the result is kept.

| Page or action | Before | Now |
| --- | --- | --- |
| One scenario | 3.4 s | 0.1 s |
| List of scenarios, also by words | 6 s | 0.1 s |
| One proposal | 10 s | 0.1 s |
| My attention | 10 s | 0.4 s |
| List of proposals | no answer within 20 s | 0.9 s |
| Everything Loom points out | not there yet | 0.3 s |
| Approve | not measured | 0.1 s |

Measured on 23 December 2026 on a laptop, for one user at a time. "Before" is from a similar company, without open proposals of its own.

- **Only items and links are read whole.** Scenarios are read when a page needs them.
- **Lists come in pages,** with the total. This holds for agents as well, so an answer never floods them.
- **Text to search is stored with its index.** Overlaps are found through it, not by comparing every pair. This check is most of the time a list of proposals takes.
- **Scenarios that only share a module are shown apart,** because there can be hundreds.

The UI follows the same idea:

| Need | Answer |
| --- | --- |
| See what exists | The company as a tree. Branches load when they are opened, and every item is in it once |
| Find something | Search by name or ID from every page |
| See only what matters | "Concern me" on scenarios, proposals, needs, and what Loom points out, and a page for my teams |
| Decide | Approvals grouped by answer. Who is missing comes first |

What waits for someone, proposals, and search results stay flat lists: there, urgency or fit decides the order, not the place in the company.
