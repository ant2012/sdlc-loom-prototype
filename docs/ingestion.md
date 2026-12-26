# Ingestion: describing Solidus from its code

An agent described all of Solidus 3.2.0 in Loom, from the code alone and only through MCP. It started with an empty Loom and did not see earlier results. Its proposals were later [brought into effect](#in-effect-with-changes-on-the-way) for the prototype, without anybody checking them.

## Three drafts

Returns and refunds were later [described again](#returns-described-again-one-process-at-a-time), to test the improvements. Then the [whole shop](#the-whole-shop-described-again-area-by-area) was.

| | By hand, in files | First run in Loom | Second run in Loom |
| --- | --- | --- | --- |
| What it covers | Returns and refunds | Returns and refunds | The whole shop |
| Business processes | 1 | 1 | 28 |
| Scenarios | 15 | 24 | 101 |
| Outcomes and variations | 84 | 170 | 457 |
| Open questions | 14 | 58 | 5 |
| Marked "looks wrong" | not marked | 9 | 74 |

The first draft and all probes are in the [last commit that has them](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/README.md). They were removed because Loom now holds the scenarios.

## One domain, and products that are a stand-in

Whoever makes Solidus offers one thing: the whole shop software. That makes it a poor example for [products and domains](model.md#domains-products-and-processes).

- **There is one domain for what is offered, "Shop software".** Support, consulting, or a mobile app could stand beside its products or in domains of their own. The agent had first described eight domains, such as "Payments" and "Returns". Those were areas of the software, and six had no product. They were replaced directly in the database, so the history does not show them.
- **"Online shop", "Shop administration", and "Commerce API" are ways to use Solidus, not things that are sold.** They stay as products, because 149 scenarios and variations are only about one of them.
- **20 of the 28 processes serve more than one of them.** The tree shows them in each. Only installing and maintaining the software served none, so it got an invented product, "Running the shop software", in an invented domain, "Internal services".

## What the results show

- **An agent can describe a whole shop.** 28 processes with links to the code, in one run.
- **Width costs depth.** For returns and refunds, the second run has 11 scenarios where the first has 24. Of the nine faults that the first run had marked, it found two, saw one in part, and missed six.
- **It also finds what a narrow look cannot.** The most serious faults are in checkout, promotions, and taxes.
- **Most claims about faults hold.** See below. Reading code is weakest where an error is swallowed somewhere on the way.

So: describe everything once to get the map, then go through the important processes one by one.

## Checked by running

The most serious of the 74 marks were [run on Solidus 3.2.0](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/probes/second_run_probe_spec.rb): 24 claims, chosen by the harm they describe. 22 hold, one is partly wrong, and one is confirmed only in part.

| Scenario | What happens |
| --- | --- |
| SC-94 | The provider cannot be reached, and the shopper confirms again. The order is placed, although nothing was paid. |
| SC-93 | An order of 110 is placed with a payment of 1. |
| SC-170 | The only product in the condition of a promotion is deleted. The promotion then applies to every order. |
| SC-121 | A discount of 1000 yen takes the full 50 dollars off an order in dollars. |
| SC-119 | Discounts on items and on the order together bring a total of 10 down to -7. |
| SC-120 | One excluded product takes the promotion away from all others. |
| SC-111, SC-113, SC-114 | The tax of a placed order follows later changes of the rate. It disappears when the zone or the tax category is deleted. |
| SC-102 | A refused collection is recorded as collected. After a lost connection, staff are not offered to collect again. |
| SC-107 | After a goodwill refund, the order shows a debt, and its shipment waits. |
| SC-82, SC-133 | Emptying a placed order or deleting an item does not put the goods back into stock. |
| SC-136, SC-137, SC-147, SC-118 | A resumed order cannot be cancelled again or become returned, and new promotions apply to it. Resuming takes goods that are not there, or breaks off half done. |
| SC-169 | A copied product loses the prices of its variants. A second copy fails. |
| SC-143 | **Partly wrong, corrected.** Stock does go up for cancelled pieces, but only when staff lower the quantity. Deleting the whole item ends with an error. |
| SC-178 | **Confirmed in part.** A location with orders can be deleted, and their shipments lose it. The pages of these orders were not opened. |

Comparing with the earlier probes showed one more error, in a statement without a mark. SC-149 said that store credit for a guest fails. In fact, the reimbursement counts as finished, and the guest gets nothing.

## Added from the earlier drafts

The faults that the second run missed are now in its proposals, with the run that showed them:

| Scenario | Fault |
| --- | --- |
| SC-106 | An order paid back with new store credit still shows a debt to the customer. |
| SC-136 | Cancelling is offered with one shipment sent and another waiting for stock, but always fails. |
| SC-144 | A return accepts a piece of another order. |
| SC-144 | An agreed return can be deleted after its pieces came back, with their record. |
| SC-144 | A piece can never be returned after an exchange for it was cancelled. |
| SC-150 | Paying a finished reimbursement again refunds the customer twice. |
| SC-150 | After a failed reimbursement, a second, empty one can be paid. |
| SC-150 | Switching to store credit after a partial refund pays the full amount on top. |
| SC-150 | A refused refund counts as paid when staff try again. |

With these and the corrected SC-149, Loom has 466 outcomes and variations, 84 of them marked.

Solidus itself later fixed some of the faults: an item of another order (`2741034`), paying twice by clicking twice (`4ab7c51`), and shipments whose items were all cancelled (`86202cf`).

## How the second run went

From the transcripts of both runs:

| | First run | Second run |
| --- | --- | --- |
| Time | 13 minutes for 1 process | 28 minutes for 28 processes |
| Variations per scenario | 6.0 | 3.5 |
| Conversation summarized because it was full | once | twice |

- **The checklist got lost.** The skill lists the cases where variations hide. The agent read it once, at the start, and neither summary kept it. Returns were described right after the first summary.
- **The code was open, but not questioned.** The agent read the files with the missed faults, in about a minute.
- **Steps were skipped.** It searched for existing scenarios once, not before each draft.
- **Some reading was cut off.** 17 of 101 outputs reached the size limit.
- **More calls at once would not have helped.** It already sent up to 11 drafts together. Links to the source made up 18% of what it wrote for drafts.
- **Only the MCP tools were tried.** The plugin was not installed: the agent read a copy of one skill as a file. It did not use sem.

What changed because of this:

| Change | Against |
| --- | --- |
| `start_proposal` returns the kinds of cases, and an existing scenario cannot be submitted without a finding for each | A lost checklist |
| The skill describes each process in a fresh context | Later processes described thinly |
| The skill looks for faults in a pass of its own | Code that is read but not questioned |
| `list_sources` names files that no scenario cites | The agent read its own transcript to find them |
| A proposal can hold the start of all source links | Writing the same address 800 times |

## Returns described again, one process at a time

To test these changes, two agents described only "Returns and refunds" again, each in an empty Loom, with the plugin installed. They worked from the code without tests, documentation, or results of earlier runs. One of them could also use sem. The list for scoring was fixed before anyone read the results.

| | Second run | Without sem | With sem |
| --- | --- | --- | --- |
| Nine faults marked by the first run | 2 found, 1 in part | 7 found, 1 in part | 8 found, 1 in part |
| Five faults of the first draft | not scored | 4 found, 1 in part | 5 found |
| Scenarios for returns and refunds | 11 | 19 | 17 |
| Variations per scenario | 3.5 for the whole shop | 8.2 | 8.5 |
| Marked "looks wrong" | 74 for the whole shop | 41 | 43 |
| Time | 28 minutes for 28 processes | 14.1 minutes | 13.6 minutes |
| Cost | not recorded | 6.25 USD | 6.97 USD |
| Calls of tools | not counted | 218 | 143 |
| Text that the tools returned | not counted | 607,000 characters | 907,000 characters |

- **One process per agent works.** Most of what the whole-shop run missed is found. The new checklist and the narrow task changed together, so their shares are unknown.
- **sem made no clear difference.** The agent used it 7 times and then read the code, because sem does not see callbacks and changes of state. One fault more in one run can be chance. sem stays optional for describing.
- **Two readings can disagree.** One agent wrote that store credit for a guest fails with a message. The other asked. Running it showed that the reimbursement counts as paid, the email is sent, and the guest gets nothing.

Both agents could not reach Loom for some minutes, and both were interrupted once. The interruption is not in the times, the minutes without Loom are.

## Proving eight claims with the plugin

Another agent got the `prove` skill, a container with Solidus, and eight doubtful claims of the run with sem. It wrote 28 cases that go through the pages of the back office and the API. It took 7 minutes and 2.49 USD. The cases were run again and read by the agent that wrote this page, with the same results.

Six of the eight hold, two are partly right. It corrected these two, and made two that hold more exact.

| Claim | Result |
| --- | --- |
| A guest who is due store credit gets nothing | Holds. The reimbursement still counts as paid, and the email names the amount. |
| A refused refund counts as paid on the second try | Holds. The provider is not asked again. |
| Cancelling fails at the second payment | Holds. The first payment is given back without a record, and the next try asks for it again. |
| Cancelling an order paid by check | Holds. Nothing shows that the shop owes the money. |
| Renaming one refund reason stops all refunds for returns | Holds. Store credit still works. |
| One of two pieces is cancelled, the other returned | Holds. 5 instead of 10 is paid back. |
| An amount for a free item breaks the reimbursement | Partly. The page for editing and the payout fail, but the amount can be set back with a request. The error comes from SQLite, so another database may behave differently. |
| A customer can take over a piece of another customer's order | Partly. It works until the piece is received. |

The cases only print what happens, so they count as runs, not tests. They are not kept in this repository.

| The agent reported | What was done |
| --- | --- |
| It is not clear whether to correct a scenario before or after recording evidence | The skill says: before |
| Control cases are not mentioned, but were needed | They are a step in the skill |
| It is not clear when a check becomes a test, or that the database can matter | The skill says both |
| Nothing shows which statements have been run | `record_evidence` names those not seen yet, and says what "full" needs |
| A small change needs the whole scenario | Kept, as [below](#looms-tools) |

## The whole shop described again, area by area

Eight agents completed the scenarios that were already in Loom, one agent for each area of the shop, with the plugin and without sem. Again they had only the code. Nothing was run.

| | Before | After |
| --- | --- | --- |
| Scenarios | 101 | 114 |
| Outcomes and variations | 466 | 1,207 |
| Marked "looks wrong" | 84 | 374 |

It took 4 to 7 USD and 8 to 13 minutes for each area, 46 USD in all.

- **Depth came from the narrow task.** There are only 13 new scenarios, but more than twice as many variations in the ones that were there.
- **It also corrected what was there.** Most areas had statements that were wrong, such as a default store that cannot be deleted. In fact it can.
- **This is no fair test of finding faults.** The nine faults of the first run had been added to Loom before.

## Challenged by a second reader

Eight more agents then checked the claims that would do most harm if they were wrong, with the `challenge` skill. They chose the claims themselves, with some that had no mark. It cost 20 USD and took 18 minutes, two agents at a time.

| | Checked | Wrong or too broad |
| --- | --- | --- |
| Marked "looks wrong" | 69 | 19 |
| Without a mark | 54 | 21 |
| Together | 123 | 40 |

- **The faults are mostly real.** None of the marked statements turned out to be right behavior. The corrections are about when it happens and how far it goes.
- **Statements without a mark need a second reader more.** "It is refused" was often true for the page, but not for a program, or only in the default settings.
- **It finds what is missing.** 18 variations were added, 16 of them marked.
- **It depends on the area.** 9 of 16 claims changed for the running of the shop, 1 of 15 for returns, which had been described most often.
- **It was not blind.** Loom showed the claim together with its reasons, so every agent saw the first answer before giving its own.

Loom now has 1,225 outcomes and variations, 393 of them marked. About nine of ten have had no second reader, and the 8 questions that the challenge raised can only be settled by running the software.

Statements that may be security holes are not listed here, and are left out of the [published copy](https://ant2012.github.io/sdlc-loom-prototype/). They are unproven.

## The order in the whole shop

At first, an agent described the steps of every scenario: 552 in 114 scenarios, each with a source. They were read from the code, because the statements say what happens, but rarely what happens first. The steps are gone now, and what they said about the order is kept: at which [point](rules.md#order) each variation leaves the normal way.

| | Number |
|---|--:|
| Variations | 1,111 |
| Of these, at a point of the normal way | 1,073 |
| Of these, possible at any time | 38 |
| Variations where the scenario ends early | 437 |
| Variations after which it goes on | 674 |
| Links from one scenario to the next | 123 |
| Scenarios only about one product | 31 |
| Variations only about one product | 118 |

- **The steps repeated the outcome.** They were invented to have something to draw. Drawing the variations themselves shows more, and there is no second text to keep the same.
- **56 variations had to be read again.** The steps did not say whether the scenario ends there: 40 do, 16 do not. This counts the versions in open proposals too. An agent decided this from the words, and nobody has challenged it.
- **83 links had a condition.** For 19 of them, an agent found the variations that lead there. The others start from the expected outcome. The situation of six next scenarios did not cover the condition, so six proposals correct it.
- **A map shows what nobody linked.** With taxes and promotions as boxes in the map of the checkout, it was plain that no scenario of the checkout led to them. The code works them out between delivery and payment, so a proposal adds five links.
- **What can happen at any time is mostly another action,** such as changing or deleting later what the scenario creates.
- **Most of what looks wrong does not stop anything.** About two of three marked variations go on as if all were well.
- **Products differ mostly between the API and the administration.** 73 marks are for the API, 68 for the administration, and 8 for the online shop. The storefront is separate software and was not read, so little can be said about it.
- **Some processes are not a chain.** 17 scenarios lead nowhere and follow nothing. They can happen at any time, and three processes consist only of these, so they have no map.

## In effect, with changes on the way

To show Loom as a company would see it after a while, all 114 scenarios were brought into effect, and 64 real changes that Solidus made after 3.2.0 were added as open proposals, PP-222 to PP-285.

**The approvals mean nothing.** They come from invented people, at the request of the person who runs the prototype. Each one says that nobody has checked the content. The 13 questions that were open were closed without an answer, with a note that the doubt remains.

| The proposed changes | Number |
|---|--:|
| Proposals | 64 |
| For each business process | 2 to 5 |
| Scenarios they change | 55 |
| Statements with new words | 44 |
| Of these, marked "looks wrong" before | 26 |
| New variations | 36 |
| Open questions | 8 |
| Other scenarios assessed as not affected | 55 |
| Other scenarios where it cannot be told | 3 |

- **How they were chosen.** From the changelog and the merged pull requests up to 23 December 2026: changes that someone in the business would notice, two or three for each process. Some processes have more, because a scenario can belong to two. Nine of the changes are in no released version yet.
- **Changes that fix security problems are left out**, because Loom's [published copy](https://ant2012.github.io/sdlc-loom-prototype/) can be read by anyone.
- **Each proposal links to the change and to its lines**, and says how to see that it is true. The changes were read, not run. The reasons and the rejected alternatives were written for the prototype, and are not those of the Solidus team.
- **Some changes belong to a new part.** Discounts in groups, shown prices, and rules for coupon codes come with the new promotions. Several pages exist only in the new administration. The statements say so where the old pages still behave differently.
- **26 of the 44 changed statements had been marked "looks wrong".** The agent had marked them from the code of 3.2.0, before it read the changelog. The changes were chosen by the same agent, so this shows that such marks can be right, not how often they are.
- **One question can hold up strangers.** A question that is asked while drafting belongs to the scenario, so it stops every open proposal for it. The 8 questions about a single change were therefore asked about the proposal. Since then, a question can be about one proposed version, and one asked while drafting is.
- **A link shows more than a name.** Dropping the setting "one condition is enough" also changes what happens when a product is deleted (SC-170). It was found because that scenario refers to the changed one.

## Needs and tickets

User needs and tickets come from the [public issues of Solidus](https://github.com/solidusio/solidus/issues), as of 24 December 2026.

| What was read in | Number |
|---|--:|
| User needs | 34 |
| Of these, answered by an open proposal | 18 |
| Without an answer | 16 |
| Needs that contradict a scenario | 4 |
| Tickets | 17 |
| Of these, without a scenario | 10 |

- **What a user would notice is a need, and work on the software is a ticket.** Every need quotes its issue word for word and links to it. The title and the reason are partly the agent's words.
- **The teams are invented.** Each need is recorded by the fictional team that would hear of it, because no person who wrote to Solidus should be named.
- **The 18 answered needs are the issues that the proposed changes closed** in Solidus. They were recorded after the proposals, so `relate_need` can now link a need to a proposal that is not agreed yet.
- **Nothing was written into "Pointed out".** Loom worked out its 31 points itself: needs without an answer or against a scenario, a ticket that wants something else than its scenario, and tickets without one. Whether such a ticket changes what is expected is left to a team lead.
- **Some needs are about later versions.** They were not tried on 3.2.0.
- **Left out:** one issue marked as a security problem, and faults in the new administration, which 3.2.0 does not have.

## Conversations

What the Solidus team discussed about these changes and issues was read in as conversations: 36 questions with 73 answers, and 5 opinions, about 29 proposals and 7 scenarios.

- **The words are not quotes.** Each message says in business words what one comment on GitHub says, and links to that comment. Talk about code, tests, and style was left out.
- **The people are invented**, so nobody from the Solidus team is named. Who says what was chosen to fit the role. One invented person may speak for several real ones.
- **A question was closed where the discussion came to a result.** The note with the result is the agent's summary. Four questions about proposals stay open, because the comments show no clear end. They hold up these proposals, as they would in a company.
- **Questions about scenarios are closed as "moved"**, and name the user need that keeps them alive. An open one would hold up every proposal for the scenario.
- **The dates are those of the reading**, not of the discussion.

## First run compared with the first draft

Of the 84 outcomes and variations drafted by hand, the first run found 80, missed 2, and left 1 as a question. It contradicted 1, and was right.

The first draft had been [compared with the tests and guides of Solidus](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/scenarios/returns-and-refunds/comparison.md). They contradicted no outcome, but showed ten missed variations, mostly settings that are off by default. The tests do not reach the faults.

## Not covered

- Shop pages and sign-in, which are separate packages
- Real payment providers
- Options that are switched off, and API addresses that are going away
- Database migrations and sample data
- Some small linking models, and most of the JavaScript of the back office

## Loom's tools

| The agent reported | What was done |
| --- | --- |
| Every edit repeated all open questions | They are only counted |
| A whole proposal is too long to read at once | `read_proposal` lists the scenarios, and shows one in full when asked |
| Gaps noted on a module did not count for its system | They count for the system and its products |
| It was not clear that new "not covered" notes are added to the old ones | The tools say so |
| The closest scenarios named for a new draft are mostly about something else | Kept. Reading three titles is cheap, and an overlap found late is not |
| A small change needs the whole scenario | Kept. People approve whole scenarios, and Loom shows them next to the earlier version |
| Searches and scenarios are long, and repeat the same names | Agents get [short answers](mcp-tools.md). A search is 11 times shorter on average |
| `describe_process` does not say if a "not covered" note was saved | It does, and says how many there are |
| A reworded statement was reported as having no source | It had kept them. Loom looked too early, and now looks again |
| A corrected reason for a mark was added next to the old one | It replaces the old one, until people have agreed to the statement |
| The note of a second reader was lost if the link was known already | It is kept |
| A second reader sees the first answer | `read_scenario` can show only the situations, and the skill says to start with them |
| After a correction, nobody sees that a second reader disagreed | Kept. The correction replaces a text that nobody had approved |
| One "cannot tell" takes the evidence of the whole scenario away | Kept. A doubt should be seen |
| Every source counts as "matches" | Kept. The scenario was written from it, so only running shows more |

## Running Solidus

Solidus 3.2.0 and its tests run in Docker with the image `ruby:3.1` and the packages `libsqlite3-dev` and `imagemagick`. Use this [Gemfile](https://github.com/ant2012/sdlc-loom-prototype/blob/79854239aa5a7213a2a54258189fec100a788b55/probes/Gemfile). It holds the state machine library at its 2022 version: with newer ones, creating a paid order never ends. Then, in `core`:

```sh
bundle install
DB=sqlite bundle exec rake test_app
DB=sqlite bundle exec rspec spec/second_run_probe_spec.rb
```

Later versions run with Ruby 3.3 and Rails 7.2. Those from before autumn 2026 also need `json` below version 3.

## Limits

- The agent may know Solidus from its training.
- The agents of the two runs got different tasks and instructions, so the drafts are not a strict comparison.
- Describing returns again and proving claims are single runs with the same model. The kinds of cases in the checklist were written by someone who knew the faults, but no fault is named in it.
- The agents that described and challenged are the same model, so they can share a mistake.
- One agent compared the drafts, chose the claims to run, and judged the results.
- The claims that were not run are read from code only.
- No real owner has read the scenarios. People and teams in Loom are invented, and so are their approvals.
