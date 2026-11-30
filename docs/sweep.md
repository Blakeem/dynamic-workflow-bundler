# dwfb sweep

`dwfb sweep` runs each scenario of a workflow script with no model call, then runs one scenario again per role with one call of the role dead, and reports each role whose death the script does not show as its directives say. A dead call gets `null` in place of its scripted return, which is what `agent()` returns for an agent that ended with no output. A simulation with a dead call tends to differ from the simulation with no dead call even when the script still ends as a success, so a comparison of the two with no directive cannot tell a death that the script shows from one that it hides.

`.claude/workflows/fix.js`:

```js
export const meta = { name: 'fix', description: 'Fix a bug until its check passes' };

const CHECK_SCHEMA = { type: 'object', properties: { pass: { type: 'boolean' } }, required: ['pass'] };

for (let round = 1; round <= 3; round += 1) {
  // @dead-agent-end The fixer died
  await agent(`Fix this bug.\n${args.bug}`, { label: 'fix' });
  // @dead-agent-end The checker died
  const check = await agent('Run the tests.', { label: 'check', schema: CHECK_SCHEMA });
  if (check === null) throw new Error('The checker died');
  if (check.pass) return { status: 'fixed' };
}
return { status: 'gave up' };
```

`workflows/fix/scenarios.js`:

```js
export default [
  { name: 'fixed', args: { bug: 'The total is off by one' }, respond: { fix: 'done', check: { pass: true } } },
];
```

```
$ dwfb sweep .claude/workflows/fix.js --scenarios workflows/fix/scenarios.js
.claude/workflows/fix.js:7:54 dead-agent-end-missing With call 0 (label "fix") of the scenario "fixed" dead, the simulation returns the status "fixed", which does not hold "The fixer died" of a // @dead-agent-end comment of the role "fix". Make the script end with that text when an agent of the role dies, or change the comment.
.claude/workflows/fix.js: 2 roles
  fix: not shown, call 0 of "fixed"
  check: shown, call 1 of "fixed"
```

The command prints each finding, then the count of roles, then one line per role. A role is `shown` when it has a directive and gets no finding. A role line names the dead call and its scenario, or reads `not tested` for a role with no dead call.

| Directive | When an agent of the role dies |
|---|---|
| `// @dead-agent-end <text>` | the end text of the sweep simulation holds the text. |
| `// @dead-agent-log <text>` | the sweep simulation logs a new line that holds the text. |

A directive stands alone on its line. It marks each `label` property that gives a role and whose key starts on the first line below it that is no line of another `// @dead-agent-end` or `// @dead-agent-log` directive, with no blank line between. The text of a directive is what follows the directive word, with the white space at both ends removed. A role takes the text of each directive that marks one of its `label` properties, in source order, each once.

The dead call of a role is the first call, in the order of the scenarios file and then in call order, whose label gives the role, whose scripted return is no `null`, and whose scenario's own simulation ends with an end text that holds none of the end texts of the role. The scenario's own simulation is the one with no dead call, and the sweep simulation is the one with the dead call.

The end text of a simulation is the `status` of the object it returns when that is a string of 1 or more characters, `''` when it is not, or `<name>: <message>` of the error it throws. A new log line is a log line of the sweep simulation that is left when each log line of the scenario's own simulation removes one equal line. So a line that the own simulation logs once and the sweep simulation logs twice is new once. An end text or a log line holds a text when the text is a substring of it, compared as written.

| Rule | What it reports |
|---|---|
| `dead-agent-misplaced` | A directive that marks no `label` property that gives a role. It marks nothing. |
| `dead-agent-no-text` | A directive with no text. It marks nothing. |
| `dead-agent-unmarked` | A role with no directive. When the sweep simulation of the role makes the calls and the child calls of the own simulation up to the dead call, the message also says how it ends and what it logs. |
| `dead-agent-untested` | A role with no dead call. |
| `dead-agent-diverged` | A role whose sweep simulation does not make each call up to the dead call with the label and the scripted return of the own simulation, or each child call before it with the target and the child outcome of the own simulation, such as when a `respond` or `children` function keeps a count at the top level of the scenarios file. No check of its texts runs. |
| `dead-agent-stopped` | A role whose sweep simulation stops. No check of its texts runs. |
| `dead-agent-end-missing` | An end text of a role that the end text of its sweep simulation does not hold. |
| `dead-agent-log-missing` | A log text of a role that no new log line of its sweep simulation holds. |

The sweep makes only the dead call of each role dead, so a role gets one sweep simulation at most. A sweep simulation may make a call that no own simulation makes, such as a second try after a dead agent. The scenario then holds a scripted return for that call, which its own simulation does not read. A role that a [`// @unreached`](cover.md) comment marks is not swept. A directive that marks a `label` property of such a role gets no finding when it has a text, and `dead-agent-no-text` when it has none.

With a script and no `--scenarios`, the command finds the scenarios file as `dwfb simulate` does. With no script, it sweeps the `out` of each workflow of the config file that has `scenarios`. `--config <path>` names another config file. A scenario is unread as in `dwfb cover`, and a script with an unread scenario gets no sweep simulation or role line. The command exits 0 when no script has a finding or an unread scenario, 1 when one does and 2 for a usage error, such as a scenarios file that does not load. `--json` prints `{ ok, runtime, scripts }`. Each element of `scripts` holds `ok`, `script`, `scenarios`, `scenarioCount`, `roles`, `findings` and `unread`, where `scenarios` is the scenarios file. Each element of `roles` holds `role`, `line`, `column`, `endTexts`, `logTexts`, `scenario`, `call`, `label`, `end`, `newLogs` and `shown`. `end` is `{ kind: 'returned', status }`, `{ kind: 'threw', name, message }` or `{ kind: 'stopped', reason, message }`, where `status` is `null` for none. For a role with no dead call, `scenario`, `call`, `label`, `end` and `newLogs` are `null`. `roles` is `null` for a script with an unread scenario.
