# Ingestion: comparison with the first scenarios

A second agent described returns and refunds of Solidus 3.2.0 in Loom, from the code alone and only through MCP. It had not seen the [15 scenarios](../scenarios/returns-and-refunds/README.md) drafted before. This compares the two.

## Result

| | First scenarios | In Loom |
| --- | --- | --- |
| Scenarios | 15 | 24 |
| Outcomes and variations | 84 | 170 |
| Open questions | 14 | 58 |

Of the 84 outcomes and variations in the first set, the second agent:

- **found 80;**
- **missed 2:** an item that the stock location never held before (RR-04), and a shop that limits which payments can be refunded (RR-09);
- **left 1 as a question:** what a guest gets when store credit is chosen (RR-10);
- **contradicted 1, and was right** (RR-11, see below).

The first draft had itself missed [ten variations](../scenarios/returns-and-refunds/comparison.md#missed-in-the-first-draft), found later in the tests. The second agent found seven of them without the tests. The other three are the two it missed and the one it asked about.

## Corrected in the first set

A customer gets a replacement first, keeps the original, and sends the replacement back. RR-11 said that the replacement is refunded. The software refunds nothing, because the customer still has the item they paid for. RR-11 is corrected.

## Checked by running

The claims that were new, contradicted the first set, or that the agent was unsure about were [run on Solidus 3.2.0](../probes/ingestion_probe_spec.rb). All 14 probes support the scenarios in Loom.

| Probe | Scenario | What happens |
| --- | --- | --- |
| I1 | SC-67 | Nothing is refunded for a replacement if the customer keeps the original. If the original came back too, the price of the original is suggested. |
| I2 | SC-59 | Two items at 10 are ordered and one is cancelled. For the other, 5 is suggested instead of 10. |
| I3 | SC-62 | A paid reimbursement can be paid again, and the customer is refunded twice. |
| I4 | SC-66 | The shipping cost of a replacement reaches the order only when it is next recalculated. The customer then owes it. |
| I5 | SC-68 | With one shipment sent and another on backorder, cancelling is offered but fails. |
| I6 | SC-56 | An order with a cancelled item never becomes returned. |
| I7 | SC-53 | A return request accepts an item of another order. |
| I8 | SC-70 | A shipment whose items were all cancelled counts as shipped. Cancelling an item sent long ago sets the shipping date to today. Cancelled items do not go back into stock, and the shipping cost stays. |
| I9 | SC-54 | A return request can be deleted after its items came back. The record of the returned items is deleted too. |
| I10 | SC-73 | After paying back with new store credit, the order still shows money owed to the customer. |
| I11 | SC-60 | After a failed reimbursement, a second, empty one can be paid. The customer gets an email about zero. |
| I12 | SC-56 | A returned item goes to an order that waits for it. |
| I13 | SC-65 | If part was refunded and staff switch to store credit, the customer gets the full value on top. |
| I14 | SC-58 | A return whose items were all rejected is shown as reimbursed. |

Earlier [probes](../probes/README.md) answer more of its questions: 28 (P4: a guest is shown as reimbursed and gets nothing), 23 (P9), and 31 (P1).

Solidus itself later changed three of these points: an item of another order (`2741034`), paying twice by clicking twice (`4ab7c51`), and shipments whose items were all cancelled (`86202cf`). The agent had marked all three as questions.

## Loom's tools

No call failed. The agent reported:

| Problem | What was done |
| --- | --- |
| Every edit repeated all open questions | They are only counted now |
| A whole proposal is too long to read at once | `read_proposal` lists the scenarios, and shows one in full when asked |
| A possible overlap looked as if the agent could set it aside | The text says that a person does it |
| It was not clear what happens to questions on a revision | The tool says that they stay |
| A small change needs the whole scenario | Kept. People approve whole scenarios, and Loom shows them next to the earlier version |
| Evidence can only name a module the scenario has | Kept. If the source is elsewhere, the scenario lacks a module |

The overlap check raised one alarm, for the two ways of paying back (SC-62 and SC-63). They are separate scenarios, so it is false.

## Limits

- The second agent had help the first did not have. Its task and Loom's instructions told it to look for refusals, repeated attempts, and settings, which the first test had shown to be easy to miss.
- Both agents may know Solidus from their training.
- The agent of the first set matched the two sets and judged the result.
- The probes cover the new and doubtful claims, not all 170 statements.
- The people who approved the scenarios are invented. No real owner has read them.
