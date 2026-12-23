# RR-01: A return is requested before the item comes back

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Returns, Back office, API
- **Refers to:** [RR-06](RR-06-refund-amount.md), [RR-11](RR-11-exchange.md)

## Situation

A customer wants to send back something that was already shipped. Support staff enter a return request for the order, or a signed-in customer sends one for their own order through the API.

## Expected outcome

The request lists the items, the stock location they should go to, and for each item an optional reason, an optional replacement, and an optional preferred way to be paid back. Each item gets a default refund amount. The request is authorized as soon as it is saved.

Source: [return_authorization.rb:20](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L20), [return_item.rb:76](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L76), [return_authorization.rb:21](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_authorization.rb#L21), [default_customer.rb:24](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/permission_sets/default_customer.rb#L24)

## Variations

| When | Then | Source |
| --- | --- | --- |
| Nothing on the order has been shipped | The request is refused. | [return_authorization.rb:58](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L58) |
| No stock location is chosen | The request is refused. | [return_authorization.rb:21](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L21) |
| An item already has an open request without a replacement | The new request takes over, and the item is cancelled on the earlier one. | [return_item.rb:262](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L262) |
| An item was already received, lost, or otherwise recorded as a completed return | The request is refused. | [return_item.rb:249](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L249) |
| An item was ever requested for exchange, even on a request that was cancelled | The request is refused. | [return_authorization.rb:71](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L71), [inventory_unit.rb:92](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/inventory_unit.rb#L92) |
| The customer wants to see, change, or cancel their request later | They cannot. Only staff can. | [default_customer.rb:24](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/permission_sets/default_customer.rb#L24) |
| Staff enter a different refund amount | That amount is kept instead of the default one. | [return_item.rb:76](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_item.rb#L76), [_form.html.erb:44](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/return_authorizations/_form.html.erb#L44) |

## How evidence is obtained

Create requests in a test shop for the outcome and each variation, and check the saved request and its items.

## Open questions

- Should an item stay blocked for good after its exchange request is cancelled?
