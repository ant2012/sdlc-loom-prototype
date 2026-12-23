# RR-05: A returned item is accepted or rejected

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Returns, Back office

## Situation

What happened to a returned item has been recorded, and the shop has to decide whether to pay for it.

## Expected outcome

The item is accepted automatically if the order was completed, fewer than 365 days have passed since then, the item was on a return request, it was shipped, and it has not been paid back before. The number of days is a setting.

Source: [acceptance_status.rb:22](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/acceptance_status.rb#L22), [default.rb:9](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/eligibility_validator/default.rb#L9), [app_configuration.rb:240](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/app_configuration.rb#L240)

## Variations

| When | Then | Source |
| --- | --- | --- |
| The order was not completed, the time has passed, or there was no return request | The item is rejected, and the reason is kept. | [time_since_purchase.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/eligibility_validator/time_since_purchase.rb#L7), [rma_required.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/eligibility_validator/rma_required.rb#L7), [order_completed.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/eligibility_validator/order_completed.rb#L7) |
| The item was never shipped, or was already paid back | The item waits for a decision by staff. | [inventory_shipped.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/eligibility_validator/inventory_shipped.rb#L7), [no_reimbursements.rb:7](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/eligibility_validator/no_reimbursements.rb#L7) |
| Staff decide on a waiting item | It is accepted or rejected as they say. | [acceptance_status.rb:30](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/acceptance_status.rb#L30), [acceptance_status.rb:35](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_item/acceptance_status.rb#L35), [edit.html.erb:12](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/customer_returns/edit.html.erb#L12) |
| Several checks fail | Only the first one, in the order above, decides the result. | [default.rb:16](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item/eligibility_validator/default.rb#L16) |

## How evidence is obtained

Record returns that pass, that fail each check, and that fail two checks at once, and check the decision and the stored reason.

## Open questions

- The days are counted up to when staff record the return, not when the customer asked for it. Is that intended?
