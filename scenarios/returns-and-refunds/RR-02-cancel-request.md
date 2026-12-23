# RR-02: A return request is cancelled

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Returns, Back office, API

## Situation

Support staff cancel a return request because the customer will not send the items back.

## Expected outcome

The request becomes cancelled, and every item still awaited is cancelled with it.

Source: [return_authorization.rb:23](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/spree/core/state_machines/return_authorization.rb#L23), [return_authorization.rb:77](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L77)

## Variations

| When | Then | Source |
| --- | --- | --- |
| Some items have already come back | The request is cancelled, but only the items still awaited are. The rest go on as before. | [return_authorization.rb:52](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L52), [return_authorization.rb:77](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L77) |
| Every item has already come back | The request cannot be cancelled. | [return_authorization.rb:52](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L52) |
| The request has no items | It can be cancelled. | [return_authorization.rb:52](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/return_authorization.rb#L52) |

## How evidence is obtained

Cancel requests with awaited, received, mixed, and no items, and check the state of the request and of each item.
