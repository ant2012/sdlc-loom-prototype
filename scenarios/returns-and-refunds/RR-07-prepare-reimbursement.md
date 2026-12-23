# RR-07: A reimbursement is prepared

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Reimbursements, Back office, Orders
- **Refers to:** [RR-05](RR-05-decide-acceptance.md), [RR-06](RR-06-refund-amount.md), [RR-08](RR-08-choose-payback.md)

## Situation

All items of a customer return have been decided, and staff start paying the customer back.

## Expected outcome

A reimbursement is created with the accepted items that have not been paid back yet. Staff see what the customer would get before anything is paid.

Source: [reimbursement.rb:57](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L57), [edit.html.erb:39](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/customer_returns/edit.html.erb#L39), [reimbursements_controller.rb:64](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/reimbursements_controller.rb#L64)

## Variations

| When | Then | Source |
| --- | --- | --- |
| Some items are still undecided | Staff cannot create the reimbursement on the return's page. | [edit.html.erb:39](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/customer_returns/edit.html.erb#L39) |
| All items were rejected | There is nothing to pay back, and staff cannot create a reimbursement. | [customer_return.rb:47](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/customer_return.rb#L47), [edit.html.erb:37](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/customer_returns/edit.html.erb#L37) |
| A reimbursement for this return is already waiting | Staff cannot create another one on the page. | [edit.html.erb:37](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/customer_returns/edit.html.erb#L37) |
| Staff change the amount, the way of paying back, or the replacement | The preview is calculated again. | [edit.html.erb:39](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/reimbursements/edit.html.erb#L39), [reimbursements_controller.rb:64](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/reimbursements_controller.rb#L64) |
| The order already had a refund outside a return | Staff see a warning. | [edit.html.erb:93](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/views/spree/admin/reimbursements/edit.html.erb#L93), [order.rb:573](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L573) |
| The reimbursement is created but not paid yet | The order already shows that the customer is owed money. | [reimbursements_controller.rb:23](https://github.com/solidusio/solidus/blob/v3.2.0/backend/app/controllers/spree/admin/reimbursements_controller.rb#L23), [order.rb:359](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L359) |

## How evidence is obtained

Prepare a reimbursement from returns with accepted, rejected, and undecided items, and compare the preview with what is then paid.

## Open questions

- The rule that every item must be decided exists only on the page. Should it hold everywhere?
