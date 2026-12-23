# RR-06: The refund amount of an item is calculated

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Returns, Reimbursements, Tax
- **Refers to:** [RR-11](RR-11-exchange.md)

## Situation

The shop needs to know how much an item is worth when it comes back.

## Expected outcome

The amount is the item's share of its order line after discounts, plus its share of discounts and charges on the whole order. When the reimbursement is calculated, the matching share of tax is added. The total is rounded down to whole cents.

Source: [default_refund_amount.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/calculator/returns/default_refund_amount.rb#L9), [default_refund_amount.rb:16](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/calculator/returns/default_refund_amount.rb#L16), [default_refund_amount.rb:20](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/calculator/returns/default_refund_amount.rb#L20), [reimbursement_tax_calculator.rb:22](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_tax_calculator.rb#L22), [reimbursement.rb:70](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L70)

## Variations

| When | Then | Source |
| --- | --- | --- |
| The item is being exchanged | The amount is zero. | [default_refund_amount.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/calculator/returns/default_refund_amount.rb#L9), [return_item.rb:245](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L245) |
| Staff change the amount | Tax is reduced or increased in the same proportion. | [reimbursement_tax_calculator.rb:22](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_tax_calculator.rb#L22) |
| Shipping was charged | It is not part of the amount. | [default_refund_amount.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/calculator/returns/default_refund_amount.rb#L9) |
| Tax was included in the price | It is already in the amount and is not added again. | [return_item.rb:119](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L119), [reimbursement_tax_calculator.rb:22](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement_tax_calculator.rb#L22) |

## How evidence is obtained

Compare calculated amounts with hand-worked ones for orders with line discounts, order discounts, both kinds of tax, and shipping.

## Open questions

- Nothing limits how high staff can set the amount. Is that intended?
- What should happen when staff set an amount for an item whose calculated amount is zero? The reimbursement then stops with a technical error.
