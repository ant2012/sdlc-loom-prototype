---
name: describe
description: Describe existing software in Loom as business scenarios, from its code. Use to fill Loom with a system, a business process, or a part that is not covered yet.
---

# Describe what exists

Goal: scenarios that a product owner can read and approve, each traced to the code. Describe what the software does, not what it should do.

## Order

1. `get_overview`. Continue what is there. Agree with the user on one business process to describe, and on the version of the software.
2. Describe what is missing, in this order: `describe_organization`, `describe_products`, `describe_systems`, `describe_process`. A product is what the company sells, and a domain is a business unit that groups products. A process can serve several products, and is in the domains of all of them. Work inside the company serves an internal product. Do not take either from the structure of the code. Ask the user for them, and for the teams that own and deliver them. A team owns a product or a process, and the product owners in it approve. The lead of a team approves for what it delivers. Never guess real people. If they are invented, mark them as fictional.
3. List the situations of the process before drafting any: who starts something, and what do they want? One situation is one scenario. Show the list to the user.
4. `start_proposal` with kind "existing", and the start of the source links in `source_base`. Use one proposal for each group of scenarios that the same people approve.
5. For each situation, `find_scenarios`, read the code, go through the cases below, then `draft_scenario`.
6. Read the closest scenarios that Loom names for the new draft. If one already describes the behavior, refer to it.
7. Look for faults, as described below.
8. Say with `leads_to` what can come next, as described below.
9. `read_proposal`, sort out what is in the way, then `submit_proposal`.

To correct or add a statement later, use `revise_statements` instead of sending the scenario again.

## A whole system

If the user wants everything, not one process:

1. **Make the map.** Find all processes before describing any. Go through every way in: pages, API, admin, background jobs, scheduled work, emails, and settings. Describe each process at once, so none is forgotten.
2. **Describe one process at a time, each in a fresh context.** Many processes in one conversation crowd each other out, and the later ones are described thinly. Start a subagent for each process, if the user agrees. Otherwise ask the user to start a new session for each. The task is: "Use /loom:describe for BP-…. Read only what this process needs. Report the scenarios, open questions, and what looks wrong." Loom keeps the state, so nothing else has to be handed over.
3. A behavior that several processes share is one scenario with several processes. The process described first owns it, and the others refer to it.
4. **Let a second reader check the serious claims.** /loom:challenge, for each process, in a fresh context too.
5. **Find what is left.** Give `list_sources` the paths of every controller, model, job, mailer, and permission. Each file it names is described by a scenario, or noted with "not covered" and the reason. Do the same for the settings by hand.

## A process that is described thinly

If scenarios are there already, keep them and make them complete. Do not start over.

1. `read_scenario` for all of them. List the situations yourself from the code, and add those that are missing.
2. Go through the kinds of cases for each scenario as if it were new. Add variations, and correct what the code contradicts. Merge or split only if a situation is really described twice, or two are mixed.
3. Look for faults in a pass of its own.
4. Work in the proposal that holds the scenario while it is open. A proposal that was not submitted yet is seen only by the person it was written for.

## Finding the variations

Most mistakes are missing variations. `start_proposal` returns the kinds of cases to look for, and `draft_scenario` takes your findings in `checked`. Work them out from the code before you write the scenario:

- Name the statements that cover the case, or say why it cannot happen. "Not found" is not a reason. Name what prevents it.
- Follow callbacks, events, and background jobs. Tools that map calls miss many of them.
- If a file was cut off while reading, read the rest.

## Looking for faults

Do this as a pass of its own, when all scenarios of the process are drafted. While describing, you look for what the code is meant to do. Now look for what it does not prevent.

1. List the actions of the process that move money or goods, or that cannot be undone.
2. For each, read the code from the entry point again, and follow it with one bad case at a time: the same request twice, a retry after a failure, a failure halfway, only part of the items, a state that changed in between, and a request that a page would never send.
3. Ask each time: what stops this? If nothing does, what is the result for the customer and for the shop?
4. Add what you find as variations with `looks_wrong`. If the code does not settle it, run it with /loom:prove.

## Order

People see a scenario as a line from its situation to the expected outcome, and a process as a map of its scenarios. Loom draws both from what you say about each variation and outcome.

- `position` is the point where a variation leaves the normal way. Take the order from the code: follow the request from its start. Count the points from 1, and give all that leave at the same point the same number. Leave it out for what can happen at any time.
- Place a variation where it first differs, not where people notice it.
- `ends_here` is true if the expected outcome no longer happens. If it still does, only with a difference or something in addition, it is false. Decide it from the code, not from how bad the case is.
- Many variations that can happen at any time are a sign of another situation. Changing or deleting later what a scenario creates is often a scenario of its own.
- Do not write down the steps in between. If it matters who passes what to whom, an outcome says so.
- `leads_to` names what can come next in the process, at the outcome or at the variation that leads there. Set it with `revise_statements` when all scenarios of the process are drafted, because the next one has to exist. What is only needed for understanding belongs in `refers_to`.
- A link has no condition. The situation of the next scenario has to say when it applies. If it does not, make it more exact.

## Rules

- Write plain business language. No class names, screens, or code. This holds for the reason of the proposal too. Links to code are only for `sources`.
- An outcome has one meaning, says one thing, and can be proven: two people read it the same way, it cannot be partly true, and evidence either matches it or does not. If not, split it or make it exact.
- Give every statement its own source: a link to the line, at a fixed version.
- Give every statement a proof too: what has to be seen to show that it really happens, and which report, log, or trace of production shows it. Only if production cannot show it, it comes from a `testing_environment`, and `why_not_production` says why. Nobody can approve without it. The evidence itself can come at any time.
- If something looks wrong, describe it as it is and say why in `looks_wrong`: who is harmed, and how. It does not hold up the approval. Ask a question only if people have to answer before they can approve.
- If the code alone does not settle it, ask a question, or run it with /loom:prove.
- If the process serves several products and only one can get into a case, name it in `only_for_products`: for example, a check that only the API makes. If the whole scenario is about some products, name them with its process, in `processes`.
- Note known parts you leave out with "not covered".
- If a scenario that is already in effect also applies to another process or product, do not write it again: `propose_joining`, with `existing` as its `behavior`.

Finish by telling the user how many scenarios and open questions there are, what looks wrong, which questions matter most, and who has to approve.
