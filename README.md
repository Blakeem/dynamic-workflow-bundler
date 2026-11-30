# dynamic-workflow-bundler

[![npm version](https://img.shields.io/npm/v/dynamic-workflow-bundler)](https://www.npmjs.com/package/dynamic-workflow-bundler)

dynamic-workflow-bundler is a command line tool and library that builds one Claude Code dynamic workflow script from several source files. It also checks, simulates and maps a workflow script with no model call.

[npm package](https://www.npmjs.com/package/dynamic-workflow-bundler) · [Docs](docs/) · [Roadmap](docs/roadmap.md)

This project is independent and is not affiliated with, sponsored by or endorsed by Anthropic.

## Contents

- [Features](#features)
- [Install](#install)
- [Quick start](#quick-start)
- [AI assistants](#ai-assistants)
- [Commands](#commands)
- [Library](#library)
- [License](#license)

## Features

A Claude Code dynamic workflow is one JavaScript file, and the Workflow runtime loads no second file. So a large workflow is one long script, and two workflows cannot share code. Without a check, a mistake in the script shows only in a run, and the agents of a run cost model calls.

- **Source in several files.** Write a workflow as modules, [parts](docs/build.md#parts) and prompts in text files, and let two workflows import one module. [`dwfb build`](docs/build.md) writes the one script that the runtime runs, without the [unused declarations](docs/build.md#unused-declarations) of each module.
- **A built script that matches its source.** `dwfb build --check` reports a built script that no longer matches its source, so that a commit hook or a CI job can stop it.
- **Errors before launch.** Some code throws in the runtime, such as a call of `Date.now()`, and the API that receives the request of each agent refuses some schemas. [`dwfb validate`](docs/validate.md) reports both before a run, and a build names the source line of each finding.
- **Tests with no model call.** A scenario scripts what each agent returns, so a test of a script starts no agent. [`dwfb simulate`](docs/simulate.md) runs the scenarios, and [`dwfb inspect`](docs/inspect.md) prints one simulation event by event.
- **A diagram of the flow.** A reviewer reads the flow of a workflow in one Mermaid diagram, with each loop and [end state](docs/map.md#diagram). [`dwfb map`](docs/map.md) draws it from the scenarios, and `--check` reports a diagram that an edit made stale.
- **Prompt review as a diff.** One edit of prompt code can change the prompts of several roles. A role is the fixed start of the label of an `agent()` call, such as `review` in `review:u1`. [`dwfb snapshot`](docs/snapshot.md) keeps one copy of each distinct prompt in a file, so that a diff shows each prompt the edit reached. A prompt budget limits the largest prompt of a role.
- **Paths that no scenario tests.** A path that no scenario takes is not tested before launch. [`dwfb cover`](docs/cover.md) lists each role, throw site, end state and phase that no scenario reaches.
- **Dead agents that the script hides.** A dead agent ends with no output, and `agent()` returns `null` for it. [`dwfb sweep`](docs/sweep.md) finds each role where the script gives no sign of that death.
- **A check of the installed runtime.** Each rule of this tool was measured on one Claude Code version, and the runtime changes between releases. [`dwfb probe`](docs/probe.md) compares the installed runtime with the measured one.
- **Source lines for the built script.** An error message or a stack trace names a line of the built script. [`dwfb locate`](docs/locate.md) prints the source file and line.
- **No change to the runtime.** The built script is a plain workflow script. The package has two dependencies, `acorn` and `ajv`.

## Install

```
npm install --save-dev dynamic-workflow-bundler
```

The package needs Node.js 24 or later. It installs the command `dwfb`. `npx dwfb <command>` runs a command in the project.

## Quick start

This example writes a review workflow as four files. The entry holds `meta` and the top-level body, and it imports a module. The module imports the prompt as a text file. The scenarios file gives the `review` call one scripted return per scenario. `null` stands for an agent that died.

`workflows/review/entry.js`:

```js
export const meta = { name: 'review', description: 'Review a change' };

import { VERDICT_SCHEMA, reviewPrompt } from './review.js';

const review = await agent(reviewPrompt(args.change), { label: 'review', schema: VERDICT_SCHEMA });
if (review === null) throw new Error('The reviewer died');
return { status: review.verdict };
```

`workflows/review/review.js`:

```js
import instructions from './review-prompt.md';

export const VERDICT_SCHEMA = { type: 'object', properties: { verdict: { type: 'string' } }, required: ['verdict'] };

export function reviewPrompt(change) {
  return `${instructions}\n${change}`;
}
```

`workflows/review/review-prompt.md`:

```text
Review this change. Answer with the verdict pass or fail.
```

`workflows/review/scenarios.mjs`:

```js
export default [
  { name: 'passes', args: { change: 'Fix the typo' }, respond: { review: { verdict: 'pass' } } },
  { name: 'reviewer dies', expect: 'threw', args: { change: 'Fix the typo' }, respond: { review: null } },
];
```

The scenarios file ends in `.mjs`, so that Node loads it as an ES module in any package.

Build the workflow script:

```
$ npx dwfb build workflows/review/entry.js --out .claude/workflows/review.js
Built .claude/workflows/review.js from 3 source files, 1012 bytes.
```

Check it against the rules of the runtime and the API, which the tool calls the contract:

```
$ npx dwfb validate .claude/workflows/review.js
.claude/workflows/review.js breaks no rule of the contract measured on Claude Code 2.1.332.
```

Run it against the scenarios, with no model call:

```
$ npx dwfb simulate .claude/workflows/review.js --scenarios workflows/review/scenarios.mjs
.claude/workflows/review.js passes: returned, 1 call.
.claude/workflows/review.js reviewer dies: threw Error: The reviewer died, 1 call.
2 passed, 0 failed.
```

Ask Claude Code to run the workflow script `.claude/workflows/review.js` with the args `{ "change": "Fix the typo" }`. After each edit of a source file, run the build command above again, since the built script holds the source of the last build.

A project with several workflows lists them in a [config file](docs/build.md#config-file). Each workflow there names its entry and its built script under `out`. A workflow may also name its scenarios file under `scenarios`. Then `npx dwfb build` with no argument builds each workflow, and `npx dwfb simulate` with no argument runs the scenarios of each workflow that names a scenarios file.

## AI assistants

The docs hold the reference of each command, written so that an AI assistant can build and test a workflow from them. An install puts the docs in `node_modules/dynamic-workflow-bundler/docs/`. An assistant reads them there with no network. This request gets an assistant started on an existing workflow script:

```text
Read the files in node_modules/dynamic-workflow-bundler/docs/. Then split the workflow script
.claude/workflows/review.js into an entry, modules and prompt text files under workflows/review/,
and write a scenarios file that reaches each path of the script. Run npx dwfb build, validate,
simulate and cover until each one passes.
```

A project whose agents write workflow scripts can point its agent instructions at the [script rules](docs/map.md#script-rules) of `dwfb map`.

## Commands

| Command | Purpose |
|---|---|
| [`dwfb build`](docs/build.md) | Build a workflow script from an entry, its parts, and the modules, text files and JSON files it imports, or every workflow of a config file. |
| [`dwfb locate`](docs/locate.md) | Find the source file and line that a line of a built script comes from. |
| [`dwfb validate`](docs/validate.md) | Report each rule of the Workflow runtime and the API that a script breaks, before launch. |
| [`dwfb simulate`](docs/simulate.md) | Run a script against scripted agent returns, with no model call. |
| [`dwfb inspect`](docs/inspect.md) | Show what each agent of a simulation received and returned. |
| [`dwfb map`](docs/map.md) | Draw a Mermaid graph of every path that the scenarios of a script reach, with its loops and end states. |
| [`dwfb snapshot`](docs/snapshot.md) | Write one copy of each distinct prompt that a script sends per role, so a diff shows which prompts an edit reached, and hold the largest prompt of each role to a prompt budget. |
| [`dwfb cover`](docs/cover.md) | Report each role, throw site, end state and phase of a script that no scenario reaches. |
| [`dwfb sweep`](docs/sweep.md) | Make one call of each role dead in turn, and report each role whose death the script does not show. |
| [`dwfb probe`](docs/probe.md) | Check that the installed Workflow runtime behaves as this tool simulates it, with one run of a probe script in Claude Code. |

Every command prints its result for a person, and `--json` prints it as one JSON object for a program.

## Library

The package exports the twelve functions `build()`, `cover()`, `createReturn()`, `inspect()`, `loadConfig()`, `locate()`, `map()`, `probe()`, `simulate()`, `snapshot()`, `sweep()` and `validate()`. A scenarios file can use [`createReturn()`](docs/simulate.md#returns-that-pass-a-schema) to make a scripted return that passes the schema of its call.

## License

MIT. See [LICENSE](LICENSE).
