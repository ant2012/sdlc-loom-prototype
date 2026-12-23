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
| The shop limits which kinds of payment can be refunded, or in which order | Only those are refunded, in that order. | [reimbursement_helpers.rb:70](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L70) |
| A payment is already fully refunded | It is skipped. | [reimbursement_helpers.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L9) |
| The payments cannot cover the amount | What can be refunded is refunded, and the reimbursement fails. | [reimbursement_helpers.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L9), [reimbursement.rb:86](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L86) |
| The provider refuses or cannot be reached | Staff see the error, and the reimbursement stays waiting. The refused refund is kept and counts as paid from then on. | [refund.rb:67](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/refund.rb#L67), [reimbursements_controller.rb:68](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/reimbursements_controller.rb#L68), [reimbursement_helpers.rb:43](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L43) |
| Staff try again after a refusal, and the refused refund had used up the whole payment | The provider is not asked again. The reimbursement is marked as reimbursed, and the customer gets the email, although no money was sent. | [reimbursement_helpers.rb:43](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L43), [reimbursement_helpers.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L9), [reimbursement.rb:76](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L76) |
| Staff try again after a refusal, and there is money left on the payment | The provider is asked again. Even if it accepts, the reimbursement is marked as failed, and the order shows a balance due. | [reimbursement_helpers.rb:43](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_type/reimbursement_helpers.rb#L43), [reimbursement.rb:76](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L76), [reimbursement.rb:97](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L97) |

## How evidence is obtained

Run refunds against a test payment provider that can succeed, refuse, or be unreachable, and compare them with the provider's own record.

## Open questions

- Should a refund that the provider refused count as paid? For direct refunds this was fixed in 2020, but not here.
