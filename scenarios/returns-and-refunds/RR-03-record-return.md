# RR-03: Returned items are recorded

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Returns, Back office, API, Orders
- **Refers to:** [RR-04](RR-04-restock.md), [RR-05](RR-05-decide-acceptance.md)

## Situation

Staff record what happened to the items a customer was sending back.

## Expected outcome

A customer return is saved with the chosen items, the stock location, and what happened to each item. An item recorded as received is marked as returned on the order. Every recorded item is then checked for acceptance.

Source: [customer_return.rb:14](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/customer_return.rb#L14), [reception_status.rb:22](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/reception_status.rb#L22), [reception_status.rb:24](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/reception_status.rb#L24), [return_item.rb:190](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L190)

## Variations

| When | Then | Source |
| --- | --- | --- |
| Every item on the order has now been returned | The order becomes returned. | [customer_return.rb:55](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/customer_return.rb#L55), [order.rb:279](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L279) |
| The item was lost in transit, still in transit, short shipped, the wrong item, or given to the customer | It counts as recorded and is checked for acceptance, but it is not marked as returned and stock does not change. | [reception_status.rb:22](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/reception_status.rb#L22), [reception_status.rb:30](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/reception_status.rb#L30) |
| Such an item turns up later | Staff can mark it as received. | [reception_status.rb:28](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/reception_status.rb#L28) |
| The item was never on a return request | It can still be recorded. The acceptance check then rejects it. | [customer_returns_controller.rb:54](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/customer_returns_controller.rb#L54) |
| The item was already recorded as returned, lost, or similar | It cannot be recorded a second time. | [return_item.rb:249](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L249) |
| Items come from different orders | The return is refused. | [customer_return.rb:68](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/customer_return.rb#L68) |
| Staff do not say what happened to a chosen item | The return is not saved, and staff are asked to choose. | [customer_returns_controller.rb:68](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/customer_returns_controller.rb#L68) |

## How evidence is obtained

Record a return for each kind of result and check the item, order, and stock states.

## Open questions

- Items that are lost, still in transit, or otherwise not received can be accepted and paid back. The old developer guide says an item must be received first. Which one is right?
