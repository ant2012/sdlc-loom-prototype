# SDLC Loom Prototype

Tries out the SDLC Loom concept on an invented company that runs three open-source systems: OpenLMIS, Axelor, and Solidus. Start with [README.md](README.md), the [company](company/README.md), and the [architecture](docs/architecture.md).

The concept is in a separate repo, checked out next to this one: `../sdlc-loom/docs/concept.md`. Read it, and edit it only when asked.

## Working rules

- `main` changes only through a pull request that passes CI. Work on a branch.
- Commit or push only when asked. Each request covers only that commit.
- Work without stopping to confirm details. Choose, write the choice down, and go on.
- Document what is discussed and decided. Technical topics belong here, not in the concept repo.
- Nothing in Loom may expose production data.
- Link to the source of the systems, don't copy it.
- The systems run in Docker, not on the Mac. [Run the systems](company/README.md#run-the-systems) says how.
