# RR-15: A paid order is cancelled

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Orders, Payments, Shipping, Notifications

## Situation

An order is cancelled before anything has been shipped.

## Expected outcome

Its shipments are cancelled, and each payment is voided, so that the customer is not charged. The customer gets an email.

Source: [order.rb:842](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L842), [order.rb:857](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L857), [cancellation.rb:28](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/payment/cancellation.rb#L28)

## Variations

| When | Then | Source |
| --- | --- | --- |
| A payment can no longer be voided | What is left on it is refunded in full. | [cancellation.rb:28](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/payment/cancellation.rb#L28) |
| A payment is already fully refunded | It is left as it is. | [order.rb:857](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L857) |
| Something was already shipped | The order cannot be cancelled. | [order.rb:274](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L274) |

## How evidence is obtained

Cancel orders with authorized, captured, partly refunded, and fully refunded payments, and compare with the provider's record.

## Open questions

- If one of several payments fails to void or refund, what should happen to the ones already handled?
