# The connection between the systems

What customers order in the [online shop](../README.md), or clinics request, is planned in production. What production finishes appears in the stock of the shop or the depot. The systems do not know of each other.

Two small programs send emails: to the warehouse when [cool bags are running low](#cool-bags-are-running-low), and to a clinic that [gets less than it asked for](#a-clinic-gets-less-than-it-asked-for).

It does what was agreed in Loom, in proposals PP-423, PP-432, PP-480, PP-497, and PP-490.

```mermaid
flowchart LR
  subgraph Systems
    shop[Solidus]
    clinics[OpenLMIS]
    making[Axelor]
  end
  subgraph Connectors
    s[Shop connector]
    c[Clinic connector]
    p[Production connector]
  end
  subgraph Kafka
    orders[(online-orders)]
    requests[(clinic-requests)]
    goods[(finished-goods)]
  end
  shop <--> s
  clinics <--> c
  making <--> p
  s --> orders --> p
  c --> requests --> p
  p --> goods
  goods --> s
  goods --> c
```

## Run it

Start the [systems](../README.md#run-the-systems) and Kafka, then each connector in a terminal of its own, in the folder `company`:

```sh
npm ci
export CONNECT_SINCE=2026-12-01        # What was ordered before this day stays as it is
npm run connect -- production
npm run connect -- shop
npm run connect -- clinics
```

Before the clinic connector can book goods, an administrator of OpenLMIS adds two reasons for a change of stock: "Finished goods" and "Finished goods taken back". [checks-clinics.ts](checks-clinics.ts) does it by itself.

Batch numbers need three steps, in this order:

1. Update the clinic connector and the production connector. A connector from before ignores the numbers, and books goods without them.
2. In OpenLMIS, an administrator gives the account of the clinic connector the right "LOTS_MANAGE". A role with only this right is enough.
3. In Axelor, the factory switches on numbers for each product. The setting that counts is the one for the company, inside the product. The setting of the product itself is ignored.

[checks-batches.ts](checks-batches.ts) does the last two by itself.

[products.json](products.json) says which product of one system is which in the others. A product that is not in it is ignored. The products of the demo data stand in for medical supplies: a "safety box" is made in Axelor with the recipe of a server.

Urgent requests of clinics need a period in OpenLMIS with today in it. Those of the demo data end in 2025, and the same check adds one.

When a system refuses a message, it is set aside with the reason, and the others go on:

```sh
npm run connect -- production aside             # What was set aside, and why
npm run connect -- production retry             # Try all of it again
npm run connect -- production retry R123456789  # Only this one
```

Addresses and accounts are set by variables, and fit the demo data if left out. They are at the start of [main.ts](src/main.ts).

## Cool bags are running low

The company buys them, so production does not help. The program `stock` stands beside the shop and sends the warehouse an email, as agreed in PP-483 and PP-499. It only reads the shop, and needs no Kafka:

```sh
docker compose -f mail/docker-compose.yml up -d --wait
npm run connect -- stock
```

Read the messages on http://127.0.0.1:8025. For another mail server, set `MAIL_URL`, `MAIL_FROM`, and `MAIL_TO`. [bought.json](bought.json) names what is watched, and how many days the supplier needs.

PP-483 left open how some things are known. PP-499 settled it:

| Question | Answer |
| --- | --- |
| How many are usually sold in ten days? | A third of what was sold in the last 30 days, rounded up. Cancelled orders do not count |
| How many to order? | Enough until they arrive, and for a month after that |
| How is it known that bags were ordered? | The message was sent. Then no other one follows |
| How is it known that they arrived? | One entry in the stock adds at least half the number to order. A smaller one can be a cancelled order. If a delivery comes in small parts, enter it as one, or no further message comes |

After bags were sold out for long, the last 30 days show few sales, and the number to order is too low.

## A clinic gets less than it asked for

The program `less` stands beside OpenLMIS and tells the clinic by email, as agreed in PP-501. It only reads OpenLMIS, and needs no Kafka:

```sh
docker compose -f mail/docker-compose.yml up -d --wait
npm run connect -- less
```

| When | The email says |
| --- | --- |
| The last approval gives less than the clinic asked for | How many were asked for and approved, and the remark of the approver |
| The depot ships less than was approved, or nothing of a product | How many were approved and are on their way, and that the rest does not follow |

- **Only our own products count**, those with a code for clinics in [products.json](products.json). OpenLMIS itself says which brands belong to a product.
- **[addresses.json](addresses.json) has an address for each clinic.** Clinic Support keeps it. For a clinic that is not on it, `MAIL_SUPPORT` gets the email. A program can read the addresses in OpenLMIS only with the rights of an administrator, so it does not.
- **A depot with a warehouse system of its own is not covered.** OpenLMIS records everything as shipped there, so nobody can know.
- **Approved quantities are in single pieces, shipped ones in packs**, as in OpenLMIS. For our products, a pack is one piece.

Both email programs look once a minute. `CONNECT_EVERY_MS` changes that.

## How it is built

| Choice | Why |
| --- | --- |
| **A message says what counts now**, never a difference. "Order R1 needs 7 boxes", not "2 more" | It does no harm when it arrives twice, or when a newer one overtakes it. Kafka may deliver twice |
| **The key is the order, the request, or the booking of goods**, and Kafka keeps only the newest message of each | Messages about one thing stay in order. A new listener can learn everything from the start |
| **The receiver looks before it acts.** It compares the message with what its system already has, and does only what is missing | An answer can get lost after the system did the work. Trying again blindly would do it twice |
| **Connectors ask the systems every few seconds** for what changed | None of the three can be made to send its news without changing it |
| **Silence and refusal are different.** If a system does not answer, the connector waits. If it refuses, the message is set aside at once. If it fails at the same message eight times, too | A system that is down for an hour should lose nothing. One bad message should not stop all others |
| **An urgent request says so in its message**, and a message that says nothing is not urgent | Messages from before this change stay valid, so nothing has to stop for the update. The production connector goes first: an older one would plan an urgent request like any other |
| **A batch number is left out if there is none**, and a listener that does not know it can ignore it | The shop has no place for it. Goods from before this change, and products without batches, go on as they were |
| **Each connector remembers what it told** in a small SQLite file in `.data` | It tells only news, and knows after a restart where it was |

How each receiver knows what is done already:

| System | Mark | Example |
| --- | --- | --- |
| Axelor | The import number of a production order, which can exist only once | `shop/R123456789/EQPT-0004/1` |
| OpenLMIS | The document number in the stock record of the depot | `MO0136/2882` |
| Solidus | None, its stock entries take no reference | Before booking, the connector notes how many entries of this quantity there are. If no answer comes, it counts again |

Axelor also keeps why a production order was cancelled. The connection writes its own text, so it can tell its cancellations from those of a planner, which it never undoes.

## What to know

- **Keep the file of the shop connector.** Without `.data/shop.sqlite` it cannot know which goods it has booked in Solidus, and books them again.
- **Goods can be missed in the shop.** This needs three things at once: an answer that got lost, a booking that did not happen, and someone who booked the same quantity by hand in that moment.
- **The shop does not learn of batches.** Its stock entries have only a quantity. If a batch is faulty, nobody can tell which online customers got it.
- **A batch is taken back only from itself.** If the depot has too few left of it, the message is set aside, even if other batches have enough.
- **Made again, goods get a new number.** Axelor gives one each time a production order is planned.
- **Merged production orders are not followed.** If a planner puts several together, the goods have to be added to the shop or the depot by hand.
- **An urgent production order is marked, not moved.** It gets the highest priority, and the planner's list in Axelor shows it in red. The list is still sorted by number.
- **Only new production orders become urgent.** Those planned before this change keep their priority.
- **An online order is followed for 30 days** after it was placed. Later changes do not reach production.
- **Messages are not signed, and Kafka has no login.** This is for trying it out on one computer.
