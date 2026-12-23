# RR-09: The customer is paid back to the original payment

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Reimbursements, Payments
- **Refers to:** [RR-12](RR-12-complete-reimbursement.md)

## Situation

Original payment was chosen for one or more items of a reimbursement.

## Expected outcome

The amount is refunded through the payment provider to the completed payment of the order.

Source: [original_payment.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/original_payment.rb#L7), [reimbursement_helpers.rb:33](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L33), [refund.rb:50](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/refund.rb#L50)

## Variations

| When | Then | Source |
| --- | --- | --- |
| The order had several payments | They are refunded one after another, oldest first, each up to what is left on it. | [reimbursement_helpers.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L9), [payment.rb:44](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/payment.rb#L44) |
| A payment is already fully refunded | It is skipped. | [reimbursement_helpers.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L9) |
| The payments cannot cover the amount | What can be refunded is refunded, and the reimbursement fails. | [reimbursement_helpers.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L9), [reimbursement.rb:86](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L86) |
| The provider refuses or cannot be reached | Staff see the error, and the reimbursement stays waiting. | [refund.rb:67](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/refund.rb#L67), [reimbursements_controller.rb:68](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/reimbursements_controller.rb#L68) |

## How evidence is obtained

Run refunds against a test payment provider that can succeed, refuse, or be unreachable, and compare them with the provider's own record.

## Open questions

- After the provider refuses, the failed refund stays saved and still counts as paid. A second attempt can then mark the reimbursement as paid although no money was sent. Can this be confirmed by running it?
