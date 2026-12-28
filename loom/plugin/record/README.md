# Record what a check saw

Runs a check, and records its result in Loom as evidence. Before, an agent copied results by hand, with links to files that could change later.

```sh
cd loom/plugin/record
LOOM_FOR=PE-4 node main.ts ~/Projects/sdlc-loom-company/openlmis/checks-receiving.ts --version Fulfillment=v9.0.6 --version "Stock management=v5.1.11" --production --dry-run
```

The system has to run already. Say where it ran: `--production`, or `--testing-environment` with the reason why the evidence cannot come from production. People who approve see that reason. `--dry-run` shows what would be recorded. `--help` lists all options.

## What it takes care of

- **The link shows what really ran.** It leads to the file at its exact commit. The program refuses if anything in that repository is not committed, or not pushed.
- **Nothing is retyped.** What was seen comes from the [lines that the check prints](../compare/README.md#add-a-check). Each case has to say in `holds` whether the statement is true.
- **One case that differs is enough** for the statement to differ. All that differ are recorded, with what was seen.
- **Nothing is recorded if the check broke off,** because nobody knows what is missing.

## What it leaves to people and agents

It never guesses. These statements are left out and named, with the reason:

| Left out | Do |
| --- | --- |
| Loom does not say yet what proves it | Propose it with `revise_statements` |
| It has several proofs | Use `record_evidence`, and say which one this is |
| A control came out differently | Look at the check first |
| No version was given for the module that does it, or for several | Give one with `--version`, or use `record_evidence` |

Which module does it is taken from where the statement was read. Whether the check really shows what the statement says is not something the program can know: read the check, and what it saw, before you record.
