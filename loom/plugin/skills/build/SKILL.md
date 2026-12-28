---
name: build
description: Build a change that was agreed in Loom, from its scenarios. Use when implementing a proposal such as PP-12.
---

# Build an agreed change

Goal: software that does what the agreed scenarios say, and nothing else that people would notice.

1. `read_proposal`. If it is not agreed, stop and tell the user what is in the way. Build a trial only if they ask for it.
2. Read each of its scenarios in full, next to what counts now. Read those they refer to as well.
3. Write a test for every statement that is new or changed. See each one fail before you build. These tests are for you, and are no evidence in Loom. Make sure that production will record what the proofs ask for, or build that too.
4. Build it. The statements that stay the same are the limits.
5. If a scenario turns out to be unclear, wrong, or not possible, do not decide it in the code. What was agreed can no longer be asked about: prepare a new proposal, ask there with `ask_question` what is unclear, and tell the user.
6. When the tests pass, follow /loom:impact with the real code change. It may do more than was agreed.
7. Record the new version as described below. Once people get the change, follow /loom:prove.

Name the proposal and the scenarios in the commit message or pull request.

When it is built, `record_module_version` first: which scenarios it implements. Evidence names this version. Record there when it is released.

Once people really get the change, `record_switch`, for the audience that has it. If the software gets it to some first, say so there each time more people get it. Changes with the same `batch` have to reach people together. If a contract changed, say with `describe_contract` which modules use the new version, and which no longer use the old one. Nobody can enter any of this in the UI: what you do not record, people do not see.
