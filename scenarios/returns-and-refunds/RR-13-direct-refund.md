# RR-13: A payment is refunded without a return

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Payments, Back office, Orders

## Situation

Staff want to give money back without any item coming back.

## Expected outcome

Staff choose a payment, an amount, and a reason. The amount is refunded through the payment provider. The items, stock, and return history stay as they are.

Source: [refunds_controller.rb:13](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/refunds_controller.rb#L13), [refund.rb:50](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/refund.rb#L50), [refund.rb:12](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/refund.rb#L12)

## Variations

| When | Then | Source |
| --- | --- | --- |
| The amount is more than what is left on the payment | The refund is refused. | [refund.rb:86](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/refund.rb#L86) |
| The provider refuses or cannot be reached | Staff see the error, and nothing is recorded as refunded. | [refunds_controller.rb:54](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/refunds_controller.rb#L54), [refund.rb:67](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/refund.rb#L67) |
| The refund succeeds on an order that was fully paid | The order shows that the customer owes the refunded amount. | [order_updater.rb:143](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order_updater.rb#L143), [order.rb:359](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L359), [order_updater.rb:71](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order_updater.rb#L71) |

## How evidence is obtained

Refund part of a payment, all of it, and too much of it, and check the provider's record and the balance of the order.

## Open questions

- Should an order show a balance due after a goodwill refund?
