# RR-08: The way of paying back is chosen

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Reimbursements
- **Refers to:** [RR-09](RR-09-original-payment.md), [RR-10](RR-10-store-credit.md), [RR-11](RR-11-exchange.md)

## Situation

An accepted item is about to be reimbursed.

## Expected outcome

The customer is paid back to the original payment.

Source: [reimbursement_type_engine.rb:35](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L35), [reimbursement_type_engine.rb:46](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L46)

## Variations

| When | Then | Source |
| --- | --- | --- |
| A replacement was requested | The item is exchanged, whatever else was chosen. | [reimbursement_type_engine.rb:35](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L35) |
| Staff chose a way | It is used, even when the original payment is too old. | [reimbursement_type_engine.rb:38](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L38) |
| The customer preferred a way, and the item was shipped less than 90 days ago | The preferred way is used. | [reimbursement_type_engine.rb:40](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L40), [reimbursement_type_validator.rb:5](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_validator.rb#L5) |
| The customer preferred store credit, and the item was shipped more than 90 days ago | Store credit is used. | [reimbursement_type_validator.rb:5](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_validator.rb#L5) |
| Nobody chose, and the item was shipped more than 90 days ago | Store credit is used. | [reimbursement_type_engine.rb:44](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L44), [reimbursement_type_engine.rb:8](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L8) |
| The customer preferred the original payment, and the item was shipped more than 90 days ago | No way is chosen, so the item is not paid back and the reimbursement fails. | [reimbursement_type_engine.rb:41](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L41), [reimbursement_type_engine.rb:51](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L51) |

## How evidence is obtained

Calculate the choice for each combination of replacement, staff choice, preference, and shipping date.

## Open questions

- Should an old item with a preference for the original payment fall back to store credit, as it does when nothing was preferred?
