# Loom

A working Loom: database, rules, API, MCP server, and UI. The [architecture](../docs/architecture.md) explains how it fits together.

## Running it

Needs Node 24 or later and Docker.

```sh
npm install
npm run db                       # Postgres in Docker, port 5433
npm run setup -- "Your Name"     # tables and the first person, PE-1. Run it again after an update
npm start                        # UI and API on port 4100, MCP on port 4200
```

Then open http://127.0.0.1:4100. There is no login: choose at the bottom left who you are.

`npm run site` writes a read-only copy of the running Loom to `dist/site`, which any web server can show. `LOOM_HOLD_BACK=<file>` leaves out what the file lists, one per line: a statement (`SC-12 V3`), what the author of a scenario looked for (`SC-12`), an open question (`question 7`), or a note at a source or a known gap (`note` and its exact words). Use it for possible security holes, and keep the file out of the repository.

`npm run ui:dev` serves the UI on port 4300 and reloads it on every change.

After changing the tables, `npm run db:diagram` draws the [diagrams](../docs/database.md) again.

`npm test` runs the tests on a database of their own. `npm run check` checks the types. `npm run test:big` fills a database with an invented large company and measures every page. With `LOOM_KEEP=1` it stays, to look at in the UI:

```sh
LOOM_DATABASE_URL=postgres://loom:loom@127.0.0.1:5433/loom_big npm start
```

`docker compose down -v` deletes everything Loom holds.

## Connecting an agent

For Claude Code, use the [plugin](plugin/README.md). It connects to Loom and brings skills for describing, proposing, building, proving, and reviewing.

For other agents:

```json
{
  "mcpServers": {
    "loom": {
      "type": "http",
      "url": "http://127.0.0.1:4200/mcp",
      "headers": { "X-Loom-Agent": "Claude", "X-Loom-For": "PE-1" }
    }
  }
}
```

`X-Loom-For` is the ID of the person or team the agent acts for.

There is no login. An agent that can run commands on this computer could also reach the API or the database. Give it only the MCP server and what it has to read.

## Code

| File | Holds |
| --- | --- |
| [db](db) | [schema.sql](db/schema.sql) has the tables, [indexes.sql](db/indexes.sql) what makes the history quick to find, [rules.sql](db/rules.sql) the views and checks. The last two can be run again on an existing database |
| [src/setup.ts](src/setup.ts), [src/migrate.ts](src/migrate.ts) | Creates the tables, and [moves the data](../docs/architecture.md#moving-the-data) of an older Loom |
| [src/db.ts](src/db.ts) | Transactions, who acts for whom, and the check for production data |
| [src/graph.ts](src/graph.ts) | Items, links, and who is responsible |
| [src/company.ts](src/company.ts) | Organization, products, systems, processes |
| [src/tree.ts](src/tree.ts) | The company as trees |
| [src/scenarios.ts](src/scenarios.ts) | Scenarios and evidence |
| [src/flow.ts](src/flow.ts) | The order of variations, and which scenario leads to which, for the maps |
| [src/proposals.ts](src/proposals.ts) | Proposals, approvals, impact |
| [src/findings.ts](src/findings.ts) | What has to be sorted out before a proposal is agreed |
| [src/contracts.ts](src/contracts.ts) | Versions of contracts, and changes to them |
| [src/people.ts](src/people.ts) | Delegating, asking, leaving, notifications |
| [src/needs.ts](src/needs.ts) | User needs |
| [src/delivery.ts](src/delivery.ts) | Module versions, who gets what, switching on and off, giving up |
| [src/work.ts](src/work.ts) | Tickets |
| [src/watch.ts](src/watch.ts) | Everything Loom points out |
| [src/sources.ts](src/sources.ts) | Files that scenarios cite, and those that none does |
| [src/summary.ts](src/summary.ts) | Numbers for the charts |
| [src/export.ts](src/export.ts) | Writes everything the UI reads into files, for a copy without a server |
| [src/talk.ts](src/talk.ts) | Messages, overview, what needs attention |
| [src/mcp.ts](src/mcp.ts), [src/api.ts](src/api.ts) | The two ways in |
| [plugin](plugin) | Skills and connection for Claude Code |
| [ui](ui) | The UI, which uses only the API: [pages](ui/pages), [charts](ui/charts.tsx), [lines and maps](ui/flow.tsx), shared [parts](ui/parts.tsx), and copied [shadcn/ui components](ui/components/ui) |
