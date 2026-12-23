# SDLC Loom Prototype

Tries out the SDLC Loom concept on Solidus, an open-source shop. Start with [README.md](README.md) and the [build plan](docs/plan.md).

The concept is in a separate repo, checked out next to this one: `../sdlc-loom/docs/concept.md`. It is frozen at the tag `concept-v1`. Read it, don't edit it.

## Working rules

- Work on `main`. Don't create branches.
- Commit or push only when asked. Each request covers only that commit.
- Follow the plan without stopping to confirm details. Choose, write the choice down, and go on.
- Document what is discussed and decided. Technical topics belong here, not in the concept repo.
- Nothing in Loom may expose production data.
- Link to the Solidus source, don't copy it.
- Solidus and its tests run in Docker, not on the Mac. `probes/README.md` has the versions that work.
