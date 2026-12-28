---
name: prove
description: Prove what software does by running it, or what a change does by running the same check before and after it, and record the result as evidence in Loom. Use to settle doubts, confirm impact, or finish a change.
---

# Prove it by running

Goal: evidence that anyone can repeat. Reading code shows what it says. Only running shows what happens.

## One version

1. `read_scenario`. Choose the statements to prove: doubtful ones first, then those about money or that cannot be undone.
2. Write one small check for each statement. It sets up the situation, does what the person does, and prints what they would get, as one line for each case:
   `CHECK {"statement": "SC-12 V3", "case": "paid order", "saw": {"total": "110.0"}}`. A case that should stay the same also has `"control": true`.
3. Enter the way people do: through the screen's or API's own path, not an inner method. An inner method can skip a check or a rollback, and then gives a wrong answer.
4. Add a control: the same steps without the doubtful part. Only the difference between the two shows what the doubtful part causes.
5. Run it.

## Before and after a change

1. Look for checks from earlier changes: a folder with a `project.json` that lists them. Use those that fit, and add to them.
2. Write the missing checks from the scenarios, not from the change. Include some statements that should stay the same.
3. Then read the change, and add the cases it raises. Checks written without it [miss these most](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/prove-test.md):
   - **Settings** that the change brings or reads: run the case with each value that matters, also if it is off by default.
   - **Rights:** the same steps by someone who may do less.
   - **What happened before:** the same steps after another scenario, such as moving pieces of a shipment that was cancelled.
4. If the company has a program that compares two versions, let it do the running. Ask where it is if you do not find it. Every company [needs its own way](https://github.com/ant2012/sdlc-loom-company/blob/main/compare/README.md#why-every-system-needs-this). The one of the invented company needs Docker, and both versions committed in Git. It builds each version in a container, runs the old one twice to leave out what changes by itself, and compares:

   ```sh
   node <folder of sdlc-loom-company>/compare/src/main.ts <folder with project.json> <commit> --words http://127.0.0.1:4100 --json <file>
   ```

   Its [README](https://github.com/ant2012/sdlc-loom-company/blob/main/compare/README.md) says how to add a project and a check. Without `--old`, it compares with the commit just before. `--words` is the address where people open Loom.
5. Read what the checks saw, not only the answer. For "same", make sure that the check reaches the changed code. If the program says that a check broke off, cases are missing: repair the check or say so.

If there is no such program, or it cannot be used, for example because the system needs other services next to it, do the same by hand: two separate copies of the code, never switching versions in the user's folder, the old one run twice, the new one once.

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
- Run it on the real systems. Something made for the test that answers in place of a system or module of the company is a stand-in, such as a made-up shop or an answer written by hand. It shows what you think that system does, so it does not prove the statement. To see a rare failure, put the error in between two real systems. If only a stand-in is possible, record it as one: Loom lists what still has to be seen.
- A check that prints is a run. It becomes a test once it says what must come out and fails otherwise. Do that for those worth repeating with every version.
- Keep the checks in the repository, so the evidence has something to link to. Ask the user where.

## Record

If running shows that a scenario is wrong or incomplete, correct it first with `revise_statements`: on its open proposal, or on a new one. Then record the evidence for the corrected version, because evidence belongs to one version.

First `record_module_version`, if Loom does not know the version you ran. Then `record_evidence`, with the statement, which of its proofs it is, the reference, the version, what was seen, and in `seen_with` whether it was `real` or a `stand_in`. If the statement does not say yet what proves it, say so in `new_proof`. That needs no proposal. With a stand-in, say in `observed` what stood in for what. If the scenario has several processes, products, or modules, name those you ran it in: the others are still to be proved. Record what differs as well, and say in `observed` what happened instead. If the software does something it probably should not, use `mark_as_wrong`. For a version that is only proposed, name the proposal.

If the software differs because it does what another scenario says, the two cannot both be true. Name the other one in `conflicts_with`.

Use the version name that was given to `record_module_version`. `list_points` shows which evidence has to be renewed.

If running settled a doubt about impact, update it with `assess_impact`.
