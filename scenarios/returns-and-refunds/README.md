# Returns and refunds

A business process of an online shop: a customer sends something back or an order cannot be fulfilled, and the shop settles it with money, store credit, or a replacement.

These scenarios describe what [Solidus](https://github.com/solidusio/solidus) 3.2.0 (August 2022) does today. An agent drafted them from the code, then corrected them after [comparing them with the tests and documentation](comparison.md). Nobody has approved them.

## Scenarios

| | Scenario | Variations | Open questions |
| --- | --- | --- | --- |
| [RR-01](RR-01-request-return.md) | A return is requested before the item comes back | 7 | 1 |
| [RR-02](RR-02-cancel-request.md) | A return request is cancelled | 3 |  |
| [RR-03](RR-03-record-return.md) | Returned items are recorded | 7 | 1 |
| [RR-04](RR-04-restock.md) | A received item goes back into stock | 4 |  |
| [RR-05](RR-05-decide-acceptance.md) | A returned item is accepted or rejected | 4 | 1 |
| [RR-06](RR-06-refund-amount.md) | The refund amount of an item is calculated | 4 | 2 |
| [RR-07](RR-07-prepare-reimbursement.md) | A reimbursement is prepared | 6 | 1 |
| [RR-08](RR-08-choose-payback.md) | The way of paying back is chosen | 6 | 1 |
| [RR-09](RR-09-original-payment.md) | The customer is paid back to the original payment | 7 | 1 |
| [RR-10](RR-10-store-credit.md) | The customer is paid back with store credit | 3 | 1 |
| [RR-11](RR-11-exchange.md) | An item is exchanged for another one | 5 |  |
| [RR-12](RR-12-complete-reimbursement.md) | A reimbursement is completed or fails | 3 | 2 |
| [RR-13](RR-13-direct-refund.md) | A payment is refunded without a return | 3 | 1 |
| [RR-14](RR-14-cancel-items.md) | Items of a completed order are cancelled | 4 | 1 |
| [RR-15](RR-15-cancel-order.md) | A paid order is cancelled | 3 | 1 |

## Faults found

The scenarios describe the behavior as it is. These points look unintended. All of them were [confirmed by running the software](../../probes/README.md).

1. **Refund that never happened:** after the payment provider refuses a refund that uses up the whole payment, trying again tells the customer they were reimbursed, although no money was sent. If money is left on the payment, a successful second try is shown as failed ([RR-09](RR-09-original-payment.md)).
2. **Paid twice:** trying a failed reimbursement again gives store credit a second time ([RR-12](RR-12-complete-reimbursement.md)).
3. **Guests get nothing:** a guest who is paid back with store credit is shown as reimbursed, but the credit is never created ([RR-10](RR-10-store-credit.md)).
4. **No way to pay back:** an item shipped more than 90 days ago cannot be reimbursed if the customer preferred the original payment, unless staff choose a way themselves ([RR-08](RR-08-choose-payback.md)).
5. **Blocked for good:** an item whose exchange request was cancelled can never be on a return request again ([RR-01](RR-01-request-return.md)).

## Modules

The system does not name its modules by business area, so these names are proposed.

| Module | What it covers |
| --- | --- |
| Returns | Return requests, recorded returns, acceptance |
| Reimbursements | Paying back for returned items, exchanges |
| Payments | Payments, refunds, cancelling payments |
| Store credit | Customers' credit balances |
| Orders | Order state, totals, and balance |
| Shipping | Shipments |
| Stock | Stock levels and movements |
| Tax | Tax on orders and returned items |
| Notifications | Emails to customers |
| Back office | Screens used by staff |
| API | Access for other software |

## Known parts without a scenario

- Setting up the reasons for returns and refunds, and the ways of paying back.
- Permissions of staff.
- Cancelling and reimbursing single items from code. No screen or API uses it.
- Changing or deleting a return request.
- Digital items and anything else that has no shipment.
