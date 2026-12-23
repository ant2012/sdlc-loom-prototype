# Replay: real changes as proposals

Three changes made to Solidus after 3.2.0 were entered as proposals through MCP, against the 24 scenarios of the [first run](ingestion.md#three-drafts). The IDs below belong to that run.

Before that, the 58 open questions were closed and the five proposals approved in the names of the invented people. The user allowed this for the test. Every closing and approval says so in its note.

## Result

| Proposal | Solidus change | Scenarios Loom listed | Must be cleared | Assessment |
| --- | --- | --- | --- | --- |
| PP-81: a shipment whose items are all cancelled counts as cancelled | `86202cf` | 12 of 23 | 2 | none affected, 1 cannot tell |
| PP-82: a return request takes only items of its own order | `2741034` | 15 of 23 | 1 | none affected |
| PP-83: a refund is kept even if the provider's answer cannot be stored | `a36e681` | 5 of 23 | 1 | 2 affected |

- **Nothing affected was left out of the list.** Both affected scenarios of PP-83 were on it, though only because of a shared module.
- **References are precise, shared modules are not.** One or two scenarios have to be cleared for each proposal. Shared modules add up to 14 more.
- **Loom held up what it should.** PP-83 cannot be agreed until the two affected scenarios join it. PP-81 and PP-82 wait for people to confirm "not affected".
- **The doubt stays visible.** In PP-81 it is not clear whether an order can be cancelled once all items of a sent shipment were cancelled. This does not hold up the proposal, but everyone sees it.
- **A small change is not small to enter.** Existing scenarios do not say how they are proven, and a change must. So changing one variation meant adding a proof to all of them.

## Limits

- The agent that entered and assessed the changes knew the [impact test](impact-test.md).
- Three changes show how Loom behaves. They do not measure how good the assessments are.
