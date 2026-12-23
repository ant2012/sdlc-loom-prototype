# RR-12: A reimbursement is completed or fails

- **Kind:** existing behavior
- **Status:** proposed, not approved
- **Process:** [Returns and refunds](README.md)
- **Modules:** Reimbursements, Notifications, Orders
- **Refers to:** [RR-08](RR-08-choose-payback.md)

## Situation

Staff carry out a prepared reimbursement.

## Expected outcome

Once everything has been paid back, the reimbursement is marked as reimbursed, the order is balanced again, and the customer gets an email with the total and any replacements.

Source: [reimbursement.rb:86](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L86), [reimbursement.rb:94](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L94), [order_mailer_subscriber.rb:30](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/subscribers/spree/order_mailer_subscriber.rb#L30), [order.rb:359](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/order.rb#L359)

## Variations

| When | Then | Source |
| --- | --- | --- |
| Several ways of paying back were used, and rounding leaves a difference of up to one cent for each additional way | It still counts as completed. | [reimbursement.rb:170](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L170) |
| Less or more was paid than expected | The reimbursement is marked as failed, and the customer gets no email. | [reimbursement.rb:97](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L97), [reimbursement.rb:101](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L101) |
| It failed before, and staff try again | It is carried out again for all of its items, including those already paid back. Store credit is given a second time, and the reimbursement stays failed. | [reimbursement.rb:86](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement.rb#L86), [reimbursement_type_engine.rb:24](https://github.com/solidusio/solidus/blob/v3.2.0/core/app/models/spree/reimbursement/reimbursement_type_engine.rb#L24) |

## How evidence is obtained

Complete, fail, and retry reimbursements, and check their state, the order balance, everything paid out, and the emails sent.

## Open questions

- Should trying again pay only what is missing?
- A failure is not handled on the reimbursement page, so staff probably get a general error page. What should they see?
