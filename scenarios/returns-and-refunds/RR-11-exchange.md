# RR-11: An item is exchanged for another one

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Reimbursements, Shipping, Stock, Back office
- **Refers to:** [RR-04](RR-04-restock.md), [RR-12](RR-12-complete-reimbursement.md)

## Situation

The customer wants a replacement instead of money.

## Expected outcome

When the reimbursement is carried out, a new shipment with the replacement is added to the order. No money is paid back or charged for it.

Source: [exchange.rb:23](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/exchange.rb#L23), [return_item.rb:139](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L139), [return_item.rb:245](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L245)

## Variations

| When | Then | Source |
| --- | --- | --- |
| Choosing the replacement | Only variants of the same product can be chosen, if they are in stock or their stock is not tracked. | [same_product.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/exchange_variant_eligibility/same_product.rb#L7), [return_item.rb:228](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L228) |
| The shop limits exchanges to certain options, such as the same color | Only variants that share those options can be chosen. | [same_option_value.rb:25](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/exchange_variant_eligibility/same_option_value.rb#L25) |
| The replacement costs more or less than the original | The difference is neither charged nor refunded. | [return_item.rb:245](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L245), [return_item.rb:139](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L139) |
| The replacement is out of stock by then | No shipment is created, and the reimbursement stops with an error. | [exchange.rb:23](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/exchange.rb#L23) |
| The replacement was sent before the original came back, and the customer returns the replacement instead | The original is marked as not exchanged, and nothing is refunded, because the customer still has the item they paid for. This needs an extension, because the shop itself never sends a replacement first. | [return_item.rb:205](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L205), [return_item.rb:139](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L139) |

## How evidence is obtained

Exchange an item for a variant with a different price, for one that sells out in between, and return a replacement. Check the shipment, stock, and order balance.
