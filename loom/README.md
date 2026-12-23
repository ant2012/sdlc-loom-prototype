# Loom

A working Loom: database, rules, API, and MCP server. The [design](../docs/design.md) explains the model and the tools.

## Running it

Needs Node 24 or later and Docker.

```sh
npm install
npm run db                       # Postgres in Docker, port 5433
npm run setup -- "Your Name"     # tables and the first person, PE-1
npm start                        # API on port 4100, MCP on port 4200
```

`npm test` runs the tests on a database of their own. `npm run check` checks the types.

`docker compose down -v` deletes everything Loom holds.

## Connecting an agent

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
| [db/schema.sql](db/schema.sql) | Tables |
| [src/db.ts](src/db.ts) | Transactions, who acts for whom, and the check for production data |
| [src/graph.ts](src/graph.ts) | Items, links, and who is responsible |
| [src/company.ts](src/company.ts) | Organization, products, systems, processes |
| [src/scenarios.ts](src/scenarios.ts) | Scenarios and evidence |
| [src/proposals.ts](src/proposals.ts) | Proposals, approvals, impact, decisions |
| [src/talk.ts](src/talk.ts) | Messages, user needs, overview, what needs attention |
| [src/mcp.ts](src/mcp.ts), [src/api.ts](src/api.ts) | The two ways in |
