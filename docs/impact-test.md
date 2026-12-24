# Impact test

Can an agent tell which scenarios a change affects? Tested on real changes made to Solidus after 3.2.0, up to 22 December 2026. The scenarios were the 15 about returns and refunds that were [drafted first](ingestion.md#three-drafts), RR-01 to RR-15.

## Result

**Mostly yes.** Of 108 changes, 17 affected a scenario. The agent found 14 and missed 3. It also raised 6 false alarms.

Comparing the changed files with the files the scenarios link to works much worse:

| | Flagged | Right | False alarms | Missed |
| --- | --- | --- | --- | --- |
| Agent reads the change | 20 | 14 | 6 | 3 |
| A linked file was changed | 83 | 13 | 70 | 4 |

The agent marked each flagged change as "changed" or "check". Of 16 marked "changed", 14 were right. All 4 marked "check" were false alarms.

## How it was tested

1. **Sample.** 857 changes to product code were made after 3.2.0. The sample was fixed before reading any of them:

   | Group | In the sample | Affected a scenario |
   | --- | --- | --- |
   | Touches a linked file about returns, refunds, or cancelling | all 53 | 13 |
   | Touches only linked files shared by the whole shop, such as the order | 30 of 105 | 0 |
   | Touches nearby files that no scenario links to | 25 of 107 | 4 |

2. **Prediction.** The agent read only the changed code, without the description, the tests, or the changelog, and saved its list of affected scenarios.
3. **Check.** The descriptions and tests were read afterwards. A change counts as affecting a scenario if a statement in it is no longer true, or if a case in its situation gets a new outcome.
4. **Running it.** Where possible, the tests or a [probe](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/probes/README.md) were run on the code just before and just after the change. A different result proves that the behavior changed. This covers 12 of the 17. The other 5 were judged by reading.

## Found

| Change | Scenarios | What changed | Checked by |
| --- | --- | --- | --- |
| [6c76fc5](https://github.com/solidusio/solidus/commit/6c76fc5b7f) | [RR-14](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-14-cancel-items.md) | When the rest of a shipment is shipped or cancelled, it no longer becomes shipped. It stays ready. | running |
| [90ee232](https://github.com/solidusio/solidus/commit/90ee232761) | [RR-14](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-14-cancel-items.md) | The shipping cost is calculated again after items are cancelled. | running |
| [86202cf](https://github.com/solidusio/solidus/commit/86202cf3a2) | [RR-14](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-14-cancel-items.md) | A shipped shipment whose items are all cancelled becomes cancelled. | running |
| [593d11a](https://github.com/solidusio/solidus/commit/593d11a3fa) | [RR-14](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-14-cancel-items.md) | A shipped shipment stays shipped again. | running |
| [c7a6d88](https://github.com/solidusio/solidus/commit/c7a6d88d56) | [RR-13](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-13-direct-refund.md) | Refunds of payments that never took money are refused, if a setting is on. | running |
| [567b66f](https://github.com/solidusio/solidus/commit/567b66f5c6) | [RR-13](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-13-direct-refund.md) | The back office refuses such refunds. | running |
| [6279146](https://github.com/solidusio/solidus/commit/62791463e7) | [RR-13](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-13-direct-refund.md) | A shop can choose which payments can be refunded. | running |
| [f1267d2](https://github.com/solidusio/solidus/commit/f1267d2a31) | [RR-13](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-13-direct-refund.md) | The refund button is hidden for failed and unfinished payments. | reading |
| [a35d77f](https://github.com/solidusio/solidus/commit/a35d77f4fb) | [RR-03](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-03-record-return.md), [RR-05](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-05-decide-acceptance.md) | Items that were never shipped cannot be recorded as returned, so they no longer wait for a decision by staff. | running |
| [64d32cb](https://github.com/solidusio/solidus/commit/64d32cbcc2) | [RR-03](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-03-record-return.md) | A returned item cannot be moved to another order. | running |
| [a24b9cc](https://github.com/solidusio/solidus/commit/a24b9ccf2c) | [RR-03](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-03-record-return.md) | Through the API, returned items must belong to the order. | running |
| [2741034](https://github.com/solidusio/solidus/commit/2741034ae7) | [RR-01](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-01-request-return.md), [RR-03](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-03-record-return.md) | A return request cannot contain items of another order. | running |
| [4ab7c51](https://github.com/solidusio/solidus/commit/4ab7c51aba) | [RR-12](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-12-complete-reimbursement.md) | Staff cannot pay back twice by clicking twice. | reading |
| [a36e681](https://github.com/solidusio/solidus/commit/a36e68177a) | [RR-09](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-09-original-payment.md), [RR-13](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-13-direct-refund.md), [RR-15](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-15-cancel-order.md) | A provider answer that cannot be stored no longer breaks a refund that was already sent. | reading |

## Missed

| Change | Scenarios | What changed | Checked by | Why it was missed |
| --- | --- | --- | --- | --- |
| [1eede6d](https://github.com/solidusio/solidus/commit/1eede6d31b) | [RR-07](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-07-prepare-reimbursement.md) | Staff cannot create a reimbursement twice by clicking twice. | reading | Overlooked, although the same change to RR-12 was noticed. |
| [6e9a0c7](https://github.com/solidusio/solidus/commit/6e9a0c7608) | [RR-01](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-01-request-return.md), [RR-06](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-06-refund-amount.md) | Amounts are shown in the order's currency, not always in the shop's default one. | reading | Read as a technical move. The effect is on screens that call this code. |
| [d9c756d](https://github.com/solidusio/solidus/commit/d9c756d31d) | [RR-13](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-13-direct-refund.md) | After a refund, a payment cannot be lowered or captured below the refunded amount. | running | In the working notes as "cannot tell", but left out of the saved list by mistake. |

## False alarms

| Change | Scenarios | Marked as | Why it does not matter |
| --- | --- | --- | --- |
| [fc8613f](https://github.com/solidusio/solidus/commit/fc8613f505) | [RR-07](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-07-prepare-reimbursement.md), [RR-09](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-09-original-payment.md), [RR-13](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-13-direct-refund.md) | changed | Only concerns refunds stored by versions from before 2014. |
| [57625a5](https://github.com/solidusio/solidus/commit/57625a5f6d) | [RR-15](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-15-cancel-order.md) | changed | More details are sent to the provider. The outcome is the same. |
| [f739843](https://github.com/solidusio/solidus/commit/f7398438a8) | [RR-06](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-06-refund-amount.md) | check | The rule moved to an extension. The amount is the same. |
| [a315770](https://github.com/solidusio/solidus/commit/a3157705ff) | [RR-03](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-03-record-return.md), [RR-05](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-05-decide-acceptance.md) | check | Limits fields on other screens. |
| [ca6bda4](https://github.com/solidusio/solidus/commit/ca6bda431c) | [RR-14](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-14-cancel-items.md) | check | Fixes an order that was out of date in memory. The saved total is the same. |
| [b3b5e56](https://github.com/solidusio/solidus/commit/b3b5e566d9) | [RR-06](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-06-refund-amount.md), [RR-14](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/RR-14-cancel-items.md) | check | An optional setting for prices in the cart. |

## The faults are still there

The [five faults](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/README.md#faults-found) found in 3.2.0 were probed again on the version of 22 December 2026. All five are still there, more than four years later.

## What this means for Loom

- **File links are not enough.** They flag almost everything that touches the order, and miss changes in files nobody linked. The agent has to read the change.
- **Look beyond the linked files.** 4 of the 25 sampled changes outside them affected a scenario, all in shipments, the payment list, and the API.
- **Most changes add a case.** They rarely contradict a statement. The impact check has to ask "is there a new case?" as well as "is this still true?".
- **"Cannot tell" must stay visible.** One miss was a doubt that got lost between the notes and the saved list.
- **A change can be undone.** 593d11a took back an effect of 86202cf. Reviewing each change alone would update the scenario twice.

## Limits

- The same agent drafted the scenarios, predicted, and judged the result. Nobody else has checked it. In the [harder test](hard-impact-test.md), a single judge missed a third of the effects, so some may be missing here too.
- The agent may know some of these changes from its training.
- Two more doubts got lost with the missed one (9dac52d and e3feaea). Both would have been false alarms.
- The groups were sampled at different rates, so the totals do not describe all 857 changes.
- The scenarios still describe 3.2.0. They were not updated with these changes.
