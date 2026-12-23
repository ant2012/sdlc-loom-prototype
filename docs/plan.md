# Build plan

Builds a working Loom that agents fill through MCP and people use through a UI. It follows the [concept](https://github.com/ant2012/sdlc-loom/blob/concept-v1/docs/concept.md).

## Shape

```mermaid
flowchart LR
    A[Agent] --> M[MCP server]
    U[UI] --> P[API]
    M --> C[Loom rules]
    P --> C
    C --> D[(Database)]
```

- **One place for rules.** The API and the MCP server are thin layers over the same code. Neither goes around it.
- **Agents never approve.** MCP has no tool for it, and the rules refuse it as well.
- **Agents write only through MCP.** They have no access to the database or the API.
- **Tools match the work, not the tables.** For example: find scenarios, draft a scenario, propose a change, show impact, ask a question.
- **History stays.** Scenario versions and decisions are never overwritten. Every change records who made it and for whom.
- **Stack.** TypeScript, Postgres in Docker, React.

## Steps

1. **Design.** Write down the data model, based on the core objects of the concept, and the list of MCP tools.
2. **Build.** Database, rules, API, and MCP server, with tests.
3. **Ingest.** In this order: organization and people, products and systems, business processes, scenarios, evidence.
4. **Replay.** Enter a few changes from the [impact test](../scenarios/returns-and-refunds/impact-test.md) as proposals and check the impact Loom shows.
5. **UI.** A scenario with its evidence, a proposal with its impact and approvals, and "what needs my attention" for a product owner or a team lead.

## Ingestion

- A fresh agent does it, with only the Solidus 3.2.0 code and Loom's MCP server. It must not see this repo, because the existing scenarios are what its result is compared with.
- Solidus has no company behind it to model. Teams and people are invented and marked as fictional.

## Not part of the prototype

- Real login. The user picks which person they are.
- Connections to work trackers, chat, or code hosting.
