# RR-14: Items of a completed order are cancelled

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Orders, Payments, Notifications, Back office
- **Refers to:** [RR-13](RR-13-direct-refund.md)

## Situation

The shop cannot deliver some items of an order that was already placed.

## Expected outcome

The chosen items are cancelled, the order total goes down by their value, and the customer gets an email listing them. No money is paid back automatically. If the order was already paid, it shows that the customer is owed money.

Source: [order_cancellations.rb:29](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order_cancellations.rb#L29), [order_cancellations.rb:101](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order_cancellations.rb#L101), [unit_cancel.rb:16](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/unit_cancel.rb#L16), [order.rb:359](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L359)

## Variations

| When | Then | Source |
| --- | --- | --- |
| The shop turned the cancellation email off | No email is sent. | [order_cancellations.rb:29](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order_cancellations.rb#L29) |
| All other items of the shipment are shipped or cancelled | The shipment becomes shipped. | [order_cancellations.rb:114](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order_cancellations.rb#L114) |
| The item was already shipped | It can be cancelled as well. | [inventory_unit.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/inventory_unit.rb#L9), [cancellations_controller.rb:8](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/cancellations_controller.rb#L8) |
| No items are chosen | Nothing changes, and staff see a message. | [cancellations_controller.rb:12](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/cancellations_controller.rb#L12) |

## How evidence is obtained

Cancel some and all items of paid and unpaid orders, and check the total, balance, shipment state, and email.

## Open questions

- Should shipped items be possible to cancel here, instead of going through a return?
