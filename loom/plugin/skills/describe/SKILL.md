---
name: describe
description: Describe existing software in Loom as business scenarios, from its code. Use to fill Loom with a system, a business process, or a part that is not covered yet.
---

# Describe what exists

Goal: scenarios that a product owner can read and approve, each traced to the code. Describe what the software does, not what it should do.

## Order

1. `get_overview`. Continue what is there. Agree with the user on one business process to describe, and on the version of the software.
2. Describe what is missing, in this order: `describe_organization`, `describe_products`, `describe_systems`, `describe_process`. Ask the user for teams and owners. Never guess real people. If they are invented, mark them as fictional.
3. List the situations of the process before drafting any: who starts something, and what do they want? One situation is one scenario. Show the list to the user.
4. `start_proposal` with kind "existing". Use one proposal for each group of scenarios that the same people approve.
5. For each situation, `find_scenarios`, read the code, then `draft_scenario`.
6. Read the closest scenarios that Loom names for the new draft. If one already describes the behavior, refer to it.
7. `read_proposal`, sort out what is in the way, then `submit_proposal`.

## A whole system

If the user wants everything, not one process:

1. Find all processes before describing any. Go through every way in: pages, API, admin, background jobs, scheduled work, emails, and settings. Describe each process at once, so none is forgotten.
2. Work through the processes one after another. Submit each before you start the next. Loom keeps the state, so after a break `get_overview` shows where to go on.
3. A behavior that several processes share is one scenario with several processes.
4. At the end, go through every controller, model, setting, job, mailer, and permission. Each is covered by a scenario, or noted with "not covered" and the reason.

## Finding the variations

Most mistakes are missing variations. Go through this list for every scenario:

- **Refused:** every check, permission, and state that stops it.
- **Failed:** another system does not answer, or says no halfway. What is already saved then?
- **Repeated:** the same action twice, or again after a failure.
- **Late or out of order:** something was already sent, paid, cancelled, or deleted.
- **Partly:** some items but not all. Zero, one, and many.
- **Who:** guest, customer, staff, another program. The API often allows what the screen does not.
- **Settings:** every setting read on the way, and its default.
- **Afterwards:** totals, stock, emails, and states elsewhere that follow.

Follow callbacks, events, and background jobs. Tools that map calls miss many of them.

## Rules

- Write plain business language. No class names, screens, or code.
- Give every statement its own source: a link to the line, at a fixed version.
- If something looks wrong, describe it as it is and say why in `looks_wrong`: who is harmed, and how. It does not hold up the approval. Ask a question only if people have to answer before they can approve.
- If the code alone does not settle it, ask a question, or run it with /loom:prove.
- Note known parts you leave out with "not covered".

Finish by telling the user how many scenarios and open questions there are, what looks wrong, which questions matter most, and who has to approve.
