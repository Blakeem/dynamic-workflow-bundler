# dwfb probe

`dwfb probe` checks that the installed Workflow runtime behaves as this tool simulates it. Each rule of this tool was measured on one Claude Code version, and the runtime changes between releases. The command writes a probe script, and one run of that script returns facts about the runtime that runs it.

1. Write the probe script with `dwfb probe --out .claude/workflows/dwfb-probe.js`.
2. Ask Claude Code to run that workflow script and to write the result of the run to a JSON file.
3. Check that file with `dwfb probe --check <file>`.

```
$ dwfb probe --check probe-report.json
"names: setTimeout id"
  runtime:  "ok: object"
  expected: "ok: number"
probe-report.json: 1 of 122 facts differ from Claude Code 2.1.332.
```

The command prints three lines for each fact that differs: the fact, its text in the report and the text that this tool simulates. A fact that the report lacks has the runtime text `not in the report`, and a fact that only the report holds has the expected text `not known to this version of dwfb`. The fact and every other text are in double quotes, so that a leading or trailing space and an empty text show. The last line counts the facts that this tool expects and that differ, and it counts the facts that only the report holds in a clause of their own. With no difference it reads `<report>: <count> facts, each as on Claude Code <version>.`

A difference means that the installed runtime behaves in another way than the version this tool was measured on. So a simulation may differ from a real run in that fact.

| Facts | What they observe |
|---|---|
| `values:` | The values that `budget`, `console`, `phase()`, `log()`, `parallel()`, `pipeline()`, `workflow()` and `agent()` give, the type of each error they throw, the type of `agent`, the names of the runtime's functions, whether `globalThis` and `agent` are frozen, and the order of a `setTimeout()` of zero against a microtask. |
| `names:` | The message of each error that `parallel()`, `pipeline()`, `agent()`, `eval`, the clock and `Math.random()` throw, whether each error and each value the runtime returns is an instance of the script's own classes, and what `setTimeout()`, `clearTimeout()`, `console.log()`, `log()` and `phase()` do. |
| `boundary:` | What a value keeps when it crosses `parallel()` or `pipeline()`, such as a `Date`, a `Map` or `undefined`, and the order in which their functions and stages run. The arguments that a stage of `pipeline()` receives, whether its later stages run after a stage returns `null`, `undefined` or `false` or throws, and what `log()` of an object and two `phase()` calls with one title give. |
| `schema:` | The error of `agent()` for each call schema that the runtime refuses. |
| `globals:` | The own names of the global object and the names it inherits. The expected text of `globals: own names` is the list this tool holds, since the simulator's global object holds the names of the running Node. |
| `clock:` | What `Date.now()`, `Date()` and `new Date()` with and without an argument do. |
| `random:` | What `Math.random()` does. |

On the Claude Code version that this tool simulates, the run starts no agent and uses no tokens. A runtime that accepts one of the schemas that the probe script tries starts one agent for each such schema, and the fact of that schema differs from its expected text. The Workflow tool still counts one agent for each `agent()` call that the runtime refuses.

The facts leave out four things:

1. A script that the runtime refuses before it runs, since that needs a second script.
2. What an agent returns for a schema, since that needs an agent.
3. A text that belongs to one launch or one session, such as the args, the budget total and the tokens a budget has spent.
4. The Claude Code version, since a script cannot read it.

`--out` replaces an existing file only when it is a probe script that `dwfb probe` wrote, which its first line marks. A hand-written file at that path stays as it is.

The command takes one of `--out <file>` and `--check <report>`. The report holds the value that the probe script returned, or the output of the Workflow tool, which holds that value under `result`. A report of another probe version is refused with a message to write the probe script again and run it again. The command exits 0 for a written script and for a check with no difference, 1 for a check with a difference and 2 for a usage error, such as a report that holds no probe report. `--json` prints `{ ok, runtime, out, factCount }` for `--out` and `{ ok, runtime, report, factCount, differences }` for `--check`, where `runtime` is the Claude Code version this tool simulates and `factCount` is the count of facts it expects. Each element of `differences` holds `fact`, `runtime` and `expected`. `runtime` is `null` for a fact the report lacks, and `expected` is `null` for a fact that only the report holds.
