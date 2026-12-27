# An invented company with several systems

The first system tried with Loom was [Solidus](../README.md), one shop in one program. Here Loom describes a company whose work runs across three independent systems, two of them in Java. Then it is used to agree on something new: a connection between them.

**The company is invented**, and so are its people, teams, and products. They are marked "(fictional)". So are all approvals. The systems are real open-source software, and what Loom says about them is taken from their code.

## Results

| Question | Result |
| --- | --- |
| Can an agent describe a process that crosses several services? | Yes. The supply of clinics runs through four services of OpenLMIS, and became 16 scenarios. |
| Are the faults it claims real? | All that were tried: 18 of 25 in OpenLMIS, and 6 of 6 in Axelor. Two of them had to be worded more exactly. Seven were not tried. |
| Can several departments agree on a connection in Loom? | It was proposed as eight scenarios and three contracts. Loom named the six people from three departments who have to approve, and the eight existing scenarios to look at again. The people are invented, so this shows that the rules work, not that real people would agree. |
| Does what was built do what was agreed? | Yes. Every statement was seen on the running systems or in an automatic test. |

What the connection showed about Loom:

- **Questions come up before anything is built.** Loom asks about every case that leaves the normal way. So it was settled in the proposal what happens when an order is resumed, when the planner cancelled the production order before, or when a system refuses.
- **Building still finds cases that nobody thought of.** There were two: a planner who puts several production orders together, and a system that fails again and again at one message. They became a second proposal.
- **One fault in Loom was found.** After an agent cleared the last problem of a proposal that everyone had approved, nobody could finish it. The page now offers to [approve once more](../docs/rules.md).

## The company

It makes medical supplies, and sells them in two ways: to health programs that supply clinics, and to anyone in an online shop.

| Domain | What it sells or does | System | In Loom |
| --- | --- | --- | --- |
| Clinic supply | Clinics request products for each period, a depot delivers | [OpenLMIS](https://github.com/OpenLMIS), release 3.18.0 | One process, described from the code |
| Shop software | The online shop | [Solidus](https://github.com/solidusio/solidus) 3.2.0 | [Taken over](../docs/ingestion.md) from the first Loom |
| Internal services | Making the products | [Axelor Open Suite](https://github.com/axelor/axelor-open-suite) 9.0.27, only production | One process, described from the code |
| Internal services | Making what customers ordered | [Our connectors](connect/README.md), with Kafka between them | One process, agreed first and then built |

The systems stay unchanged. A small connector of our own stands beside each of them.

```mermaid
flowchart LR
  shop["Solidus<br/>online shop"]
  clinics["OpenLMIS<br/>supply of clinics"]
  making["Axelor<br/>production"]
  shop -- "Order placed, changed, or cancelled" --> making
  clinics -- "Request approved or closed" --> making
  making -- "Goods finished or taken back" --> shop
  making -- "Goods finished or taken back" --> clinics
```

## Why these systems

- **OpenLMIS** is made of services that call each other, and is used by real health programs. One process crosses several services, so it shows what Loom does with that.
- **Axelor** has production orders, stock, and an interface that other programs can use. [qcadoo MES](https://github.com/qcadoo/mes) was the first idea, but Axelor is worked on more actively. [ERPNext](https://github.com/frappe/erpnext) is not in Java.
- **Kafka** lets the systems stay independent: the sender does not know who listens, and a system that is down stops nobody else.

## What is described

| | Supply of clinics | Making products | Connection |
| --- | --- | --- | --- |
| Source | Code of requisition 8.3.9, fulfillment 9.0.6, stockmanagement 5.1.11, and referencedata 15.2.7 | Code of Axelor 9.0.27 | Two proposals |
| Scenarios | 16 | 8 | 8 |
| Outcomes and variations | 150 | 48 | 42 |
| Marked "looks wrong" | 25 | 6 | 0 |
| Tried on the running system | 18 marks, and what they are compared with | All 6 marks, and what they are compared with | Everything |

Many of the marks sit where one service hands over to another:

- The clinic is told that its request became an order before the order exists. If making it fails, the message is already out.
- If a depot's answer about stock gets lost, trying again changes the stock a second time.
- For a depot with a warehouse system of its own, everything ordered counts as shipped at once. The file that says what was really shipped is then refused.

This shaped the connection. "Request approved" is sent only once the approval is final, and every message is safe to receive twice.

## Rules for a fair test

The [rules for Solidus](../README.md#rules-for-a-fair-test) apply. The tests and changelogs of OpenLMIS were removed before reading.

One thing weakens the test: while choosing the system, the agent saw the titles of about 25 later changes to requests. They cannot count as a blind test of what it finds.

## Run the systems

All of them run in Docker, with their demo data or a few invented products, and answer only on this computer. Start only what you need. Docker needs about 8 GB of memory for all of them together.

| System | Start, in this folder | Address | Remove, with its data |
| --- | --- | --- | --- |
| OpenLMIS | `openlmis/start.sh` | http://127.0.0.1:8088 | `openlmis/start.sh stop` |
| Axelor | `docker compose -f axelor/docker-compose.yml up -d` | http://127.0.0.1:8089 | `docker compose -f axelor/docker-compose.yml down -v` |
| Solidus | `docker compose -f solidus/docker-compose.yml up -d --build --wait` | http://127.0.0.1:8090 | `docker compose -f solidus/docker-compose.yml down -v` |
| Kafka | `docker compose -f connect/docker-compose.yml up -d --wait` | 127.0.0.1:9092 | `docker compose -f connect/docker-compose.yml down -v` |

- Axelor takes 3 GB for itself. Next to OpenLMIS, start it with `AXELOR_MEMORY=1400m`.
- OpenLMIS and Axelor exist only for Intel processors. On an Apple computer they run too, but start slowly.

## Check what Loom says

The programs need Node 24.6 or later. Run `npm ci` first.

| Command | Checks | Needs |
| --- | --- | --- |
| `node openlmis/checks.ts` | Marks in the supply of clinics | OpenLMIS, freshly started |
| `node axelor/checks.ts` | Marks in making products | Axelor |
| `node connect/checks-shop.ts` | Connection of the online shop | Solidus, Axelor, Kafka |
| `node connect/checks-clinics.ts` | Connection of the clinics | OpenLMIS, Axelor, Kafka |
| `npm test` | The connectors alone | Nothing |

Each prints what it saw, and fails if a case is not as described. Only `npm test` runs in CI, because the systems are too large for it.

## Its own Loom

The company has a second Loom, so the first stays as it is. It started as a copy.

```sh
docker compose -f company/docker-compose.yml up -d --wait     # Postgres, port 5434
cd loom
export LOOM_DATABASE_URL=postgres://loom:loom@127.0.0.1:5434/loom
export LOOM_API_PORT=4110 LOOM_MCP_PORT=4210
npm run setup
npm start                                                     # UI on port 4110, MCP on port 4210
```

What the company's Loom holds is only in its database, not in this repository. To start again from a copy of the first Loom, stop both databases and copy the volume. **This replaces what the company's Loom holds:**

```sh
docker run --rm -v loom_data:/from:ro -v loom-company_data:/to postgres:17 \
  sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'
```
