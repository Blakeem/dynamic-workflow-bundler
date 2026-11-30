# Roadmap

Items are built one at a time, in the order below. An item is done when three things hold:

1. Its tests pass.
2. The reference workflows give the same result as before. The reference workflows are seven production
   workflow scripts of 20 KB to 344 KB.
3. A defect review of the item found nothing left to fix.

Status is one of `planned`, `building` or `done`.

## Version 0.0.1: core

| Item | Command | Scope | Status |
|---|---|---|---|
| Bundle | `dwfb build`, `dwfb locate` | Build one workflow script from an entry, modules, text files and parts. `--check` reports a built script that no longer matches its source. `locate` maps a line of the built script to its source line. | done |
| Contract check | `dwfb validate`, `dwfb build` | Report each rule of the Workflow runtime that a script breaks, before launch. The build checks each script it builds and places a finding at its source line. | done |
| Simulator | `dwfb simulate` | Run a script against a scenario with no model call, under the same limits as the runtime. | done |
| Trace and inspector | `dwfb inspect` | Record every call of a simulation. Show one call's prompt, schema and return, and step through the calls in order. | done |

## Version 0.0.2 to 0.0.4: tools that exist and move here

| Version | Item | Command | Scope | Status |
|---|---|---|---|---|
| 0.0.2 | Flow map | `dwfb map` | Draw a Mermaid graph of every path the scenarios reach, with loops and end states. | done |
| 0.0.3 | Prompt snapshot | `dwfb snapshot` | Keep one copy of each distinct prompt per role, so a diff shows which prompts an edit reached. Hold a prompt budget per role. | done |
| 0.0.4 | Coverage | `dwfb cover` | List each role, throw site, declared end state and phase that no scenario reaches, and each phase that a scenario uses and `meta.phases` does not list. | done |

## Version 0.0.5 to 0.0.11: new tools

| Version | Item | Command | Scope | Status |
|---|---|---|---|---|
| 0.0.5 | Schema-valid returns | `dwfb simulate` | Refuse a call schema that the runtime refuses. Stop at a scripted return that breaks the schema of its call. Stop at an object for a call whose schema the API refuses. Make a return that passes a schema with `createReturn()`. | done |
| 0.0.6 | Dead-agent sweep | `dwfb sweep` | Make one call of each role dead in turn. Report each role whose death the script does not show as its directive says. | done |
| 0.0.7 | Runtime probe | `dwfb probe` | Write a workflow script that returns facts about the installed runtime. Report each fact that differs from what this tool simulates. | done |
| 0.0.8 | Child workflows | `dwfb simulate`, `dwfb inspect`, `dwfb sweep` | Simulate a `workflow()` call with the child outcome that the scenario scripts. Show each child call of a trace and one child call in full. Report a sweep simulation that makes a child call another way than the scenario's own simulation. | done |
| 0.0.9 | Schema rule | `dwfb validate` | Report a schema of an `agent()` call that the script writes as an object literal with `anyOf`, `oneOf` or `allOf` at its root, which the API refuses. | done |
| 0.0.10 | Stack limit findings | `dwfb validate`, `dwfb build`, `dwfb simulate` | Give a `source-too-deep` finding from the parser the same place on every run. Give that finding in place of a crash when the compile of a script runs out of stack. | done |
| 0.0.11 | Unused declarations | `dwfb build` | Leave out of the built script each top-level function and `const` of a module that nothing reads and whose evaluation has no effect. Put the `;` of each removed statement on its last line. | done |

## Version 0.1.0: first release on npm

Every item above is done, and the package is published.

## After version 0.1.0

| Version | Item | Command | Scope | Status |
|---|---|---|---|---|
| 0.1.1 | Schema rule for modules | `dwfb validate`, `dwfb build` | Report a schema that an `agent()` call takes from a module, at the keyword in that module. | done |
| 0.1.2 | One path form under each spelling of the working directory | `dwfb build`, `dwfb locate` | Name a path under the working directory the same way when the working directory is reached through a link or a Windows short name. The package needs Node.js 24 and holds the reference of each command in `docs/`. | done |

## Possible later features

- **Run replay:** load the journal of a real run and repeat it in the simulator.
- **Resume preview:** show which calls would run again after an edit to a script with a paused run.
- **Line coverage:** list the script lines that no scenario executes.
- **Script lints:** report a schema field that nothing reads, or a default that hides a dead agent.
- **TypeScript source.**
- **HTML viewer for a trace.**
- **Build at launch through a hook,** with no built script committed.
