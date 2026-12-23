# Comparison with the tests and documentation

The [scenarios](README.md) were first drafted from the code of Solidus 3.2.0 alone. They were then compared with its tests, its changelog, and its developer guides. The guides were last included in version 3.1.0. The first draft is commit `56a40d8`.

## Result

- **Wrong outcomes:** the tests contradicted none of the expected outcomes. Three details were imprecise and are corrected below.
- **Missed:** ten variations, now added.
- **Faults:** all five suspected faults are real. One works differently than first described.
- **Open questions:** three of 15 were answered, one by the changelog and two by running the software. Two of those led to a new question. Most of the others ask what the shop wants, which neither the code nor the tests can answer.

## Corrected

| Scenario | First draft | Now |
| --- | --- | --- |
| [RR-09](RR-09-original-payment.md) | Trying again after a refusal can mark the reimbursement as paid | True only if the refused refund used up the whole payment. Otherwise a successful second try is marked as failed. |
| [RR-06](RR-06-refund-amount.md) | An amount set for a free item divides by zero | The reimbursement stops with a technical error, but for a different reason. |
| [RR-11](RR-11-exchange.md) | A replacement must be in stock | It can also be an item whose stock is not tracked. |

## Missed in the first draft

| Scenario | Variation |
| --- | --- |
| [RR-01](RR-01-request-return.md) | Customers cannot see or change their request later |
| [RR-03](RR-03-record-return.md) | An item cannot be recorded twice |
| [RR-04](RR-04-restock.md) | The location never held the item before |
| [RR-07](RR-07-prepare-reimbursement.md) | All items were rejected |
| [RR-09](RR-09-original-payment.md) | The shop limits or orders the kinds of payment to refund |
| [RR-09](RR-09-original-payment.md) | Two variations for trying again after a refusal |
| [RR-10](RR-10-store-credit.md) | The customer is a guest |
| [RR-11](RR-11-exchange.md) | The shop limits exchanges to certain options |
| [RR-14](RR-14-cancel-items.md) | The cancellation email is turned off |

Most of these were visible in the code. The draft left them out, or had them only as open questions. Settings that are off by default were the easiest to miss.

## Where the sources disagree

| Topic | Guides | Code and tests |
| --- | --- | --- |
| Paying back an item that was not received | Not possible | Possible for items that are lost, in transit, and similar |
| Who can request a return | Only staff | Also the customer, through the API |
| Several ways of paying back in one return | One reimbursement for each | One reimbursement for all |

The first one is a real question for a product owner. In the other two, the guides look wrong or out of date.

## What the tests do not cover

The faults are in places the tests do not reach. No test tries a refused or failed reimbursement again, or pays a guest back with store credit. The maintainers fixed the same fault for direct refunds [in 2020](https://github.com/solidusio/solidus/pull/3831), but not for reimbursements.

## Limits

- The agent that wrote the scenarios also made this comparison.
- Only the tests of the core part were run. Those of the back office and the API were read.
- Order cancellation ([RR-15](RR-15-cancel-order.md)) was compared only with the tests for cancelling payments.
