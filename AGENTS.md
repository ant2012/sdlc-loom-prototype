# SDLC Loom Prototype

Tries out the SDLC Loom concept on an invented company that runs three open-source systems: OpenLMIS, Axelor, and Solidus. Start with [README.md](README.md), the [results](docs/results.md), and the [architecture](docs/architecture.md).

Two separate repos are checked out next to this one:

- The concept: `../sdlc-loom/docs/concept.md`. Read it, and edit it only when asked.
- The [company](https://github.com/ant2012/sdlc-loom-company): `../sdlc-loom-company`. Its connectors, how its systems are started, and the checks of what Loom says about them. Everything that the company runs or builds goes there. Only Loom is here.

## Working rules

- `main` changes only through a pull request that passes CI. Work on a branch.
- Commit or push only when asked. Each request covers only that commit.
- Work without stopping to confirm details. Choose, write the choice down, and go on.
- Document what is discussed and decided. Technical topics belong here, not in the concept repo.
- Nothing in Loom may expose production data.
- Link to the source of the systems, don't copy it.
- The systems run in Docker, not on the Mac. [Run the systems](https://github.com/ant2012/sdlc-loom-company/blob/main/README.md#run-the-systems) says how.
