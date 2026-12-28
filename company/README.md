# The company

Loom describes a company whose work runs across three independent systems, two of them in Java. Then it is used to agree on something new: a connection between them.

**The company is invented**, and so are its people, teams, and products. They are marked "(fictional)". So are all approvals. The systems are real open-source software, and what Loom says about them is taken from their code.

## What it sells

| Domain | Product | Where it comes from | Sold to |
| --- | --- | --- | --- |
| Injection supplies | Safety box, for used syringes and needles | Own factory | Clinics and online |
| Injection supplies | Syringe 5 ml | Own factory | Clinics and online |
| Cold chain | Cool bag, for vaccines | Bought from a supplier | Online |

## How it works

| Process | Parts | System | Scenarios |
| --- | --- | --- | --- |
| Supply clinics | | [OpenLMIS](https://github.com/OpenLMIS), release 3.18.0 | 16 |
| Sell online | Shop with a cart, check out, take payments | [Solidus](https://github.com/solidusio/solidus) 3.2.0 | 14 |
| Deliver online orders | Pack, ship, keep the stock of the shop | Solidus | 7 |
| Look after online orders | Refund payments | Solidus | 8 |
| Make products | | [Axelor Open Suite](https://github.com/axelor/axelor-open-suite) 9.0.27, only production | 8 |
| Make what customers ordered | | [Our connectors](connect/README.md), with Kafka between them | 8 |

A few scenarios of the shop belong to two processes, so the numbers add up to more than the 57 in Loom.

**The online shop is kept simple**, and Loom describes only what the company uses of it:

- One shop, one warehouse, one currency. Three products need no categories, and their pages are not described.
- No discounts, coupons, or store credit.
- **No returns.** Nobody else may use supplies that were sent back. For faulty goods, staff refund the money.
- Customers pay by card or check.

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

## Results

| Question | Result |
| --- | --- |
| Can an agent describe a process that crosses several services? | Yes. The supply of clinics runs through four services of OpenLMIS, and became 16 scenarios. |
| Are the faults it claims real? | All that were tried: 18 of 25 in OpenLMIS, and 6 of 6 in Axelor. Two of them had to be worded more exactly. Seven were not tried. |
| Can several departments agree on a connection in Loom? | It was proposed as eight scenarios and three contracts. Loom named the six people from three departments who have to approve, and the eight existing scenarios to look at again. The people are invented, so this shows that the rules work, not that real people would agree. |
| Does what was built do what was agreed? | Yes. Every statement was seen on the running systems or in an automatic test. One had to be corrected first, see below. |

What the connection showed about Loom:

- **Questions come up before anything is built.** Loom asks about every case that leaves the normal way. So it was settled in the proposal what happens when an order is resumed, when the planner cancelled the production order before, or when a system refuses.
- **Building still finds cases that nobody thought of.** There were two: a planner who puts several production orders together, and a system that fails again and again at one message. They became a second proposal.
- **Building also shows what was agreed wrongly.** "Make urgent requests of clinics first" (PP-480) says that urgent production orders get the highest priority, and that the planner sees them at the top of the list. Everyone approved it, and nobody had looked at the list. The priority works, but Axelor sorts by number and only shows these orders in red. This was not settled in the code: a second proposal, PP-497, asked whether red is enough. It is, so the words were corrected.
- **Agreed words can leave too much open.** "Order cool bags before they run out" (PP-483) was approved without saying how many to order, or how anyone knows that bags have arrived. The shop knows nothing of orders to a supplier. The program was built with one answer to each, and a second proposal, PP-499, got them agreed.
- **Looking first helps.** After these two, the skill that writes proposals was changed: it looks at what the software really does before it promises anything. The next one, "Tell a clinic when it gets less than it asked for" (PP-501), was written that way. Running OpenLMIS showed that nobody is told when a depot sends less, and that a program needs the rights of an administrator to look up an email address. It was built as agreed, without a second proposal. One case is a good sign, and no proof.
- **Looking before the approval finds more.** "Book finished goods for clinics by batch" (PP-490) was tried on the real systems while it was still open. It promised that the shop would keep the number, and the shop has no place for it. It was corrected before anyone approved it, and what was built then worked as agreed.
- **A test with stand-ins proves less than it seems.** SC-431 says that a message is set aside when a system fails at it eight times. That was tested with a made-up system, and counted as seen for all connectors. Tried with the real Axelor and an error put in between, the production connector waited forever, and held up all other orders. It is corrected, and the checks now try this with each system. Loom now [keeps the two apart](../docs/model.md#evidence): a scenario is fully proven only when every statement was seen on the real systems. Another one was the other way round: SC-429 said that OpenLMIS refuses goods that the program does not supply to the depot. It takes them, so PP-505 corrected the words. Six statements about emails to clinics also rested on stand-ins. Tried on the real OpenLMIS, all six were right.
- **Reading the code is not enough for figures.** How a clinic starts a request, and how the depot ships, was only read in the code. All of it was then tried on the real OpenLMIS. Shipping is as described. In a new request, two figures are not what Loom said: the lost quantity includes what was received and used, and boxes and syringes that arrived are missing, because the clinic asks for a kind and the depot sends a brand. One new case turned up as well: a report cannot be approved while the depot ships inside OpenLMIS. PP-508 proposes to correct the words, and `checks-starting.ts` checks what it says.
- **One fault in Loom was found.** After an agent cleared the last problem of a proposal that everyone had approved, nobody could finish it. The page now offers to [approve once more](../docs/rules.md).

## Why these systems

- **OpenLMIS** is made of services that call each other, and is used by real health programs. One process crosses several services, so it shows what Loom does with that.
- **Axelor** has production orders, stock, and an interface that other programs can use. [qcadoo MES](https://github.com/qcadoo/mes) was the first idea, but Axelor is worked on more actively. [ERPNext](https://github.com/frappe/erpnext) is not in Java.
- **Kafka** lets the systems stay independent: the sender does not know who listens, and a system that is down stops nobody else.

## What is described

| | Supply of clinics | Making products | Connection | Online shop |
| --- | --- | --- | --- | --- |
| Source | Code of requisition 8.3.9, fulfillment 9.0.6, stockmanagement 5.1.11, and referencedata 15.2.7 | Code of Axelor 9.0.27 | Two proposals | Code of Solidus 3.2.0 |
| Scenarios | 16 | 8 | 8 | 25 |
| Outcomes and variations | 150 | 48 | 45 | 190 |
| Marked "looks wrong" | 25 | 6 | 0 | 44 |
| Tried on the running system | 18 marks, and what they are compared with | All 6 marks, and what they are compared with | Everything | Some, before this company was invented |

Many of the marks sit where one service hands over to another:

- The clinic is told that its request became an order before the order exists. If making it fails, the message is already out.
- If a depot's answer about stock gets lost, trying again changes the stock a second time.
- For a depot with a warehouse system of its own, everything ordered counts as shipped at once. The file that says what was really shipped is then refused.

This shaped the connection. "Request approved" is sent only once the approval is final, and every message is safe to receive twice.

## Rules for a fair test

The [rules for Solidus](../README.md#rules-for-a-fair-test) apply. The tests and changelogs of OpenLMIS were removed before reading.

One thing weakens the test: while choosing the system, the agent saw the titles of about 25 later changes to requests. They cannot count as a blind test of what it finds.

## Run the systems

All of them run in Docker, with their demo data or a few invented products, and answer only on this computer. Start only what you need. All of them together take about 7 GB, so give Docker 11 GB: they need more while they start.

| System | Start, in this folder | Address | Remove, with its data |
| --- | --- | --- | --- |
| OpenLMIS | `openlmis/start.sh` | http://127.0.0.1:8088 | `openlmis/start.sh stop` |
| Axelor | `docker compose -f axelor/docker-compose.yml up -d --build` | http://127.0.0.1:8089 | `docker compose -f axelor/docker-compose.yml down -v` |
| Solidus | `docker compose -f solidus/docker-compose.yml up -d --build --wait` | http://127.0.0.1:8090 | `docker compose -f solidus/docker-compose.yml down -v` |
| Mail server, keeps every message | `docker compose -f mail/docker-compose.yml up -d --wait` | http://127.0.0.1:8025 | `docker compose -f mail/docker-compose.yml down -v` |
| Kafka | `docker compose -f connect/docker-compose.yml up -d --wait` | 127.0.0.1:9092 | `docker compose -f connect/docker-compose.yml down -v` |

- Axelor takes 3 GB for itself. If Docker has less than 11 GB, start it next to OpenLMIS with `AXELOR_MEMORY=1400m`. The first start needs the most, because it adds the demo data. If Axelor stops afterwards, start it again: the data is there already.
- OpenLMIS and Axelor are published for Intel processors only. So the first start builds images from their files for the processor of this computer. On an Apple computer, OpenLMIS then starts in about a minute and a half, and Axelor with its demo data in two minutes. Before, that took three and almost seven. The database, the gateway and other small parts of OpenLMIS still run as Intel programs.

## Check what Loom says

The programs need Node 24.6 or later. Run `npm ci` first.

| Command | Checks | Needs |
| --- | --- | --- |
| `node openlmis/checks.ts` | Marks in the supply of clinics | OpenLMIS, freshly started |
| `node openlmis/checks-requests.ts` | Approving requests, and making orders of them | OpenLMIS |
| `node openlmis/checks-starting.ts` | Starting a request, and what its form takes from the request and the deliveries before | OpenLMIS |
| `node openlmis/checks-shipping.ts` | Shipping an order from the depot | OpenLMIS |
| `node openlmis/checks-receiving.ts` | A clinic confirms what arrived | OpenLMIS |
| `node openlmis/checks-empty.ts` | Email when the depot has none left | OpenLMIS |
| `node axelor/checks.ts` | Making products | Axelor, mail server |
| `node solidus/checks.ts` | Placing an online order | Solidus |
| `node connect/checks-shop.ts` | Connection of the online shop | Solidus, Axelor, Kafka |
| `node connect/checks-clinics.ts` | Connection of the clinics | OpenLMIS, Axelor, Kafka |
| `node connect/checks-cases.ts` | Rare cases of the connection, for safety boxes and syringes | Solidus, OpenLMIS, Axelor, Kafka |
| `node connect/checks-back.ts` | Goods that are taken back, for safety boxes and syringes | Solidus, OpenLMIS, Axelor, Kafka |
| `node connect/checks-batches.ts` | Goods with batch numbers, for safety boxes and syringes | Solidus, OpenLMIS, Axelor, Kafka |
| `node connect/checks-stock.ts` | Message that cool bags are running low | Solidus, mail server |
| `node connect/checks-less.ts` | Messages to clinics that get less than they asked for | OpenLMIS, freshly started, and mail server |
| `node connect/checks-beside.ts making` | Making products is the same beside the connection | Axelor, Solidus, Kafka, mail server |
| `node connect/checks-beside.ts shopping` | Placing an order is the same beside the connection | Solidus, Axelor, Kafka |
| `node connect/checks-beside.ts supplying` | Requests and orders are the same beside the connection | OpenLMIS, Kafka |
| `npm test` | The connectors alone | Nothing |

Each prints what it saw, and fails if a case is not as described. `checks-beside.ts` runs the other checks twice, with the connectors stopped and running, and compares what they saw. For syringes, set `CHECK_PRODUCT=EQPT-0002` for the checks of Axelor, `checks-shop.ts` and `checks-clinics.ts`. Run checks that use Axelor one after the other: together they change the same parts, and Axelor refuses one of them. Only `npm test` runs in CI, because the systems are too large for it.

## What was seen, and with what

The systems do not sell these products. Something from their demo data stands in for them, such as a server from Axelor for the safety box. So in Loom, what was tried with such a stand-in counts as seen for safety boxes. It counts for syringes and cool bags only where the check ran for them too. The rest is still open.

The online shop was first described in full, for a prototype without this company. What the company does not use was taken out of the scenarios. The [reports](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/ingestion.md) are in the history.

What Loom holds is only in its database, not in this repository.

## Examples

So that every page of Loom has something to show, some of what it holds is made up, like the company. **Of this, only PP-480, PP-483, PP-490, and PP-501 were built and tried**, with the corrections PP-497 and PP-499:

| To see | Look at |
| --- | --- |
| User needs: open, answered, declined, alike, and contradicting | Needs. "Keep the shelf full" contradicts "Do not make what is lying on the shelf" |
| A proposal with an objection, questions, answers, and opinions | PP-486 "Use up the stock before making more" |
| A proposal that forgot what it affects | PP-494 "A cancelled order stays cancelled" |
| A contract that changes | PP-490 "Book finished goods for clinics by batch" |
| Scenarios that another product joins | PP-493 "Supply clinics with cool bags too" |
| An agreed change that only some people have | PP-480 "Make urgent requests of clinics first", for the pilot clinics. The change is real, but nobody runs it: that the pilot clinics have it is made up |
| A proposal that corrects an agreed one | PP-497 "Show urgent requests in red instead of at the top" |
| An agreed change that was built and left too much open | PP-483 "Order cool bags before they run out". PP-499 says what was missing |
| A draft and a withdrawn proposal | PP-496 and PP-495 |
| Tickets that fit, that say something else, and that have no scenario | Pointed out |
| Someone who approves for someone else | Ines Okoye let Nora Feld and Lena Vogt do so |

To see what waits for someone, choose who you are at the bottom left. Nora Feld has the most to do.

The numbers above are from before these examples.
