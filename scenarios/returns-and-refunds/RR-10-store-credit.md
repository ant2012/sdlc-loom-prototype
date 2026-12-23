# RR-10: The customer is paid back with store credit

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Reimbursements, Store credit, Payments
- **Refers to:** [RR-12](RR-12-complete-reimbursement.md)

## Situation

Store credit was chosen for one or more items of a reimbursement.

## Expected outcome

The customer gets new store credit for the amount, in the currency of the order.

Source: [store_credit.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/store_credit.rb#L7), [reimbursement_helpers.rb:59](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L59)

## Variations

| When | Then | Source |
| --- | --- | --- |
| The order was partly paid with store credit | That credit is given back first, and new credit covers the rest. | [store_credit.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/store_credit.rb#L7), [store_credit.rb:37](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/store_credit.rb#L37) |
| The credit used on the order covers the whole amount | No new credit is created. | [store_credit.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/store_credit.rb#L7) |

## How evidence is obtained

Reimburse orders paid by card, by store credit, and by both, and check the customer's credit balance and history.

## Open questions

- Store credit must belong to a registered customer. What happens to a guest? The code does not handle this case, and may record the credit without creating it.
