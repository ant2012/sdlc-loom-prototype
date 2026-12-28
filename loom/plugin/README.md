# Loom plugin for Claude Code

Connects Claude Code to Loom and adds a skill for each kind of work.

| Skill | Use it to |
| --- | --- |
| [/loom:describe](skills/describe/SKILL.md) | Describe software that exists as scenarios |
| [/loom:propose](skills/propose/SKILL.md) | Turn a wish or an idea into a proposal |
| [/loom:impact](skills/impact/SKILL.md) | Find the scenarios that a code change or a proposal affects, with a second reader if the change matters |
| [/loom:build](skills/build/SKILL.md) | Build an agreed change |
| [/loom:challenge](skills/challenge/SKILL.md) | Let a second reader check serious claims, without the first one's reasons |
| [/loom:prove](skills/prove/SKILL.md) | Look at what the software really does, compare it before and after a change, and record evidence |
| [/loom:review](skills/review/SKILL.md) | See what waits for you, and prepare a decision |

Approving, objecting, and confirming are done by people in the UI. No skill does it.

## Using it

Loom has to be [running](../README.md). In the folder of the software you work on:

```sh
LOOM_FOR=PE-4 claude --plugin-dir ~/Projects/sdlc-loom-prototype/loom/plugin
```

`/loom:prove` compares two versions of a system with [a program that comes with the plugin](compare/README.md). The company says once for each system how to start it, and keeps that with the checks. It needs Docker. [Another one](record/README.md) runs a check and records what it saw, with a link to the exact commit.

`LOOM_FOR` is the ID of the person or team the agent acts for. `LOOM_URL` is only needed if Loom runs elsewhere.

`/loom:impact` can use [sem](https://github.com/Ataraxy-Labs/sem) (`brew install sem-cli`) to list the changed methods. It is optional: in [our test](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/hard-impact-test.md), agents found about as much without it.
