# An invented company with several systems

The first system tried with Loom was [Solidus](../README.md), one shop in one program. Here Loom has to describe a company whose work runs across independent systems, mostly in Java.

**The company is invented**, and so are its people, teams, and products. They are marked "(fictional)". The systems are real open-source software, and what Loom says about them is taken from their code.

## The company

It makes medical supplies, and sells them in two ways: to health programs that supply clinics, and to anyone in an online shop.

| Domain | What it sells or does | System | In Loom |
| --- | --- | --- | --- |
| Clinic supply | Clinics request products for each period, a depot delivers | [OpenLMIS](https://github.com/OpenLMIS), release 3.18.0 | One process described |
| Shop software | The online shop | [Solidus](https://github.com/solidusio/solidus) 3.2.0 | Described, [taken over](../docs/ingestion.md) from the first Loom |
| Internal services | Making the products | [Axelor Open Suite](https://github.com/axelor/axelor-open-suite), only production | Not described |

The systems stay unchanged. They will be connected by Kafka, with a small connector of our own beside each system.

```mermaid
flowchart LR
  shop["Solidus<br/>online shop"]
  clinics["OpenLMIS<br/>supply of clinics"]
  making["Axelor<br/>production"]
  shop -- "Order placed or cancelled" --> making
  clinics -- "Clinic's request approved" --> making
  making -- "Goods finished" --> shop
  making -- "Goods finished" --> clinics
```

| Event | From | What the receiver does |
| --- | --- | --- |
| Order placed or cancelled | Solidus | Axelor plans more or less |
| Clinic's request approved | OpenLMIS | Axelor plans more |
| Goods finished | Axelor | Solidus and OpenLMIS raise their stock |

Each event becomes a contract in Loom. The connection does not exist yet, so it is a proposal to agree on, never a description.

## Why these systems

- **OpenLMIS** is made of services that call each other, and is used by real health programs. One process crosses three services, so it shows what Loom does with that.
- **Axelor** has production orders, stock, and an interface that other programs can use. [qcadoo MES](https://github.com/qcadoo/mes) was the first idea. Axelor is worked on more actively. [ERPNext](https://github.com/frappe/erpnext) would replace it if Axelor does not work out, but is not in Java.
- **Kafka** lets the systems stay independent: the sender does not know who listens.

## Order of work

1. Describe how clinics are supplied, from the code of OpenLMIS.
2. Describe how a production order becomes finished goods, from the code of Axelor.
3. Propose the connection in Loom, with its three events, and get it agreed.
4. Build the connectors, and prove the agreed scenarios.

For describing, no system has to run. To check a claim, only the services it touches are started.

## How clinics are supplied

An agent described the process from the code of four OpenLMIS services: requisition 8.3.9, fulfillment 9.0.6, stockmanagement 5.1.11, and referencedata 15.2.7.

| | |
| --- | --- |
| Scenarios | 16 |
| Outcomes and variations | 150 |
| Marked "looks wrong" | 25 |
| Open questions | 0 |
| State | Waiting for approval by four invented people |

**None of the 25 marks was checked by running OpenLMIS.** For Solidus, [22 of 24 such claims](../docs/ingestion.md#checked-by-running) held.

Many of the marks sit where one service hands over to another:

- The clinic is told that its request became an order before the order exists. If making it fails, the message is already out.
- If a depot's answer about stock gets lost, trying again changes the stock a second time.
- For a depot with a warehouse system of its own, everything ordered counts as shipped at once. The file that says what was really shipped is then refused.

These matter for the connection. "Request approved" may be sent only once the approval is final, and "goods finished" has to be safe to receive twice.

## Rules for a fair test

The [rules for Solidus](../README.md#rules-for-a-fair-test) apply. The tests and changelogs of OpenLMIS were removed before reading.

One thing weakens the test: while choosing the system, the agent saw the titles of about 25 later changes to requests. They cannot count as a blind test of what it finds.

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

To start again from a copy of the first Loom, stop both databases and copy the volume. This replaces what the company's Loom holds:

```sh
docker run --rm -v loom_data:/from:ro -v loom-company_data:/to postgres:17 \
  sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'
```
