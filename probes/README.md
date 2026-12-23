# Probes

Small tests that run Solidus 3.2.0 to check what the scenarios claim. They confirm what the software does, not what it should do.

| Probe | Checks | Result |
| --- | --- | --- |
| P1, P1b, P1c | Trying again after the provider refused a refund | The refused refund counts as paid. If it used up the whole payment, the reimbursement is marked as reimbursed and the customer gets the email without any money being sent. Otherwise, a successful second try is marked as failed. |
| P2 | Trying a failed reimbursement again | Store credit is given a second time. |
| P3 | An old item with a preference for the original payment | The reimbursement fails. |
| P4 | A guest paid back with store credit | Marked as reimbursed, no store credit created. |
| P5 | A new request after a cancelled exchange request | Refused. |
| P6 | A direct refund on a paid order | The order shows a balance due. |
| P7 | An item still in transit | Accepted and paid back. |
| P8 | An item that fails two checks | Only the first check decides. |
| P9 | A refund amount set for a free item | Stops with a technical error. |

All of them gave the same results on the version of 22 December 2026 (`5d55753`).

`cancel_shipment_probe_spec.rb` was used for the [impact test](../scenarios/returns-and-refunds/impact-test.md). It shows the state of a shipment after its items are cancelled:

| Version | Rest already shipped | All cancelled before shipping | All cancelled after shipping |
| --- | --- | --- | --- |
| Before 6c76fc5 | shipped | shipped | shipped |
| After 6c76fc5 | ready | ready | shipped |
| After 86202cf | ready | cancelled | cancelled |
| After 593d11a | ready | cancelled | shipped |

`ingestion_probe_spec.rb` checks claims of the scenarios a second agent drafted. The results are in the [comparison](../docs/ingestion.md).

## Running them

Use Ruby 3.1 and a copy of Solidus 3.2.0. Replace its `Gemfile` with the one here, and put the probes in `core/spec`. Then, in `core`:

```sh
bundle install
bundle exec rake test_app
bundle exec rspec spec/loom_probe_spec.rb
```

The `Gemfile` holds the state machine library at its 2022 version. With newer ones, creating a paid order never ends.

With this setup, 346 of Solidus's own tests for returns, reimbursements, refunds, and cancelled items pass.

The later versions in the impact test ran with Ruby 3.3 and Rails 7.2. Those from before autumn 2026 also need `json` below version 3.
