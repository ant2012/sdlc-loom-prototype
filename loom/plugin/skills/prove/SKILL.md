---
name: prove
description: Prove what software does by running it, or what a change does by running the same check before and after it, and record the result as evidence in Loom. Use to settle doubts, confirm impact, or finish a change.
---

# Prove it by running

Goal: evidence that anyone can repeat. Reading code shows what it says. Only running shows what happens.

## One version

1. `read_scenario`. Choose the statements to prove: doubtful ones first, then those about money or that cannot be undone.
2. Write one small check for each statement. It sets up the situation, does what the person does, and prints what they would get.
3. Enter the way people do: through the screen's or API's own path, not an inner method. An inner method can skip a check or a rollback, and then gives a wrong answer.
4. Add a control: the same steps without the doubtful part. Only the difference between the two shows what the doubtful part causes.
5. Run it.

## Before and after a change

1. Make two separate copies of the code: just before the change, and with it. Never switch versions in the user's folder.
2. Write the checks from the scenarios, not from the change. Include the new case, and some statements that should stay the same.
3. Run the same checks on the old version twice. What differs between these two runs is noise: dates, order, random numbers. Leave it out.
4. Run them on the new version and compare.

| Old and new | Means |
| --- | --- |
| Different | The change affects this statement |
| The same | No effect in this case. It does not prove that there is none anywhere |
| A check does not run | Cannot tell. Never count it as the same |

## Rules

- Use a test environment with invented data. Never production, never real customers.
- Use containers if the project has them. Ask before installing anything.
- If a check disagrees with the scenario, look for a mistake in the check first. Then record what was seen. Do not bend the check until it agrees.
- What the test environment decides, such as another database or a fake payment provider, may differ in production. Do not record that part as seen: say in `observed` what the test environment decided, or ask a question.
- A check that prints is a run. It becomes a test once it says what must come out and fails otherwise. Do that for those worth repeating with every version.
- Keep the checks in the repository, so the evidence has something to link to. Ask the user where.

## Record

If running shows that a scenario is wrong or incomplete, correct it first with `revise_statements`: on its open proposal, or on a new one. Then record the evidence for the corrected version, because evidence belongs to one version.

First `record_module_version`, if Loom does not know the version you ran. Then `record_evidence`, with the statement, which of its proofs it is, the reference, the version, and what was seen. If the scenario has several processes, products, or modules, name those you ran it in: the others are still to be proved. Record what differs as well, and say in `observed` what happened instead. If the software does something it probably should not, use `mark_as_wrong`. For a version that is only proposed, name the proposal.

If the software differs because it does what another scenario says, the two cannot both be true. Name the other one in `conflicts_with`.

Use the version name that was given to `record_module_version`. `list_points` shows which evidence has to be renewed.

If running settled a doubt about impact, update it with `assess_impact`.
