# RR-04: A received item goes back into stock

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Returns, Stock

## Situation

An item has just been received as part of a customer return.

## Expected outcome

One unit is added to stock at the location chosen for the return, and the stock movement refers to the return.

Source: [return_item.rb:190](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L190), [return_item.rb:269](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L269)

## Variations

| When | Then | Source |
| --- | --- | --- |
| The location never held this item before | It is added there with a stock of one. | [stock_location.rb:100](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/stock_location.rb#L100) |
| The item is marked as not resellable | Stock does not change. | [return_item.rb:269](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L269) |
| Stock is not tracked for this item | Stock does not change. | [return_item.rb:269](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L269) |
| The location does not restock returns | Stock does not change. | [return_item.rb:269](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L269) |

## How evidence is obtained

Receive an item in each of the four cases and compare stock movements at the location.
