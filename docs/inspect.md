# dwfb inspect

`dwfb inspect` runs a workflow script against one scenario, with no model call, and prints each event of the simulation in the order the script made it. An event is an `agent()` call, a child call, a `phase()` invocation or a log line. For the example of [`dwfb simulate`](simulate.md), run this command:

```
$ dwfb inspect .claude/workflows/review.js --scenarios workflows/review/scenarios.js --scenario "passes on round 2"
.claude/workflows/review.js passes on round 2: returned, 2 calls.
call 0 (label "review"): prompt of 32 characters, returned an object.
call 1 (label "review"): prompt of 32 characters, returned an object.
```

The first line gives how the simulation ended and how many calls it made, as a line of `dwfb simulate` does, with no `FAILED` mark. A call's line gives the phase the runtime groups it under, its `parallel()` or `pipeline()` group, the length of its prompt and the type of its return. A call has no return when the simulation stopped at it, or when the script had settled before the call and the call got no usable scripted return or came after the 1000th. A length counts UTF-16 code units, as the `length` of a JavaScript string does. A character that a terminal does not show, such as a tab in a log line, is written as its escape, such as `\u{0009}`, so that each event takes one line.

A child call's line gives its target and its outcome. For the example of [child calls](simulate.md#child-calls), run this command:

```
$ dwfb inspect .claude/workflows/docs.js --scenarios workflows/docs/scenarios.js --scenario found
.claude/workflows/docs.js found: returned, 0 calls.
child call 0 (name "gather-docs"): returned an object.
```

The outcome is the type of the returned value, such as `returned an array` or `returned undefined`, or the error the child threw, such as `threw Error: No docs for parsers`. A child call has `no outcome` when the simulation stopped at it, or when the script had settled before the call and the call got no usable child outcome.

`--call <index>` prints one call in full, and the first call is 0:

```
$ dwfb inspect .claude/workflows/review.js --scenarios workflows/review/scenarios.js --scenario "passes on round 2" --call 1
call 1 (label "review") of .claude/workflows/review.js passes on round 2
phase: none
group: none
options:
{
  "label": "review",
  "schema": {
    "type": "object",
    "properties": {
      "verdict": {
        "type": "string"
      }
    },
    "required": [
      "verdict"
    ]
  }
}
prompt of 32 characters:
Review this change.
Fix the typo
returned:
{
  "verdict": "pass"
}
```

`--child <index>` prints one child call in full, with its args and its outcome, and the first child call is 0. A command takes `--call` or `--child`, not both.

```
$ dwfb inspect .claude/workflows/docs.js --scenarios workflows/docs/scenarios.js --scenario found --child 0
child call 0 (name "gather-docs") of .claude/workflows/docs.js found
args:
{
  "topic": "parsers"
}
returned:
{
  "pages": [
    "intro",
    "api"
  ]
}
```

A scenarios file of one scenario needs no `--scenario`. With no `--scenarios`, the command finds the scenarios file as `dwfb simulate` does. A script that breaks a rule of [`dwfb validate`](validate.md) is refused, and the command prints its findings. The command exits 0 when it prints the simulation, also for a simulation that threw or stopped, 1 for a refused script and 2 for a usage error. `--json` prints the result as one JSON object.

The JSON object holds the list `events`, or `call` with `--call`, or `childCall` with `--child`. For a refused script, it holds `events` with `--call` and `--child` too. The `childCall` value is the child call as the trace lists it under `childCalls`. An event of a child call holds `kind` set to `'child'`, `index`, `name`, `scriptPath` and these keys:

| Key | Meaning |
|---|---|
| `outcomeType` | `'returned'`, `'threw'` or `'none'`. |
| `returnedType` | The type of the returned value: `'string'`, `'object'`, `'array'`, `'number'`, `'boolean'`, `'null'` or `'undefined'`. `null` for any other outcome. |
| `returnedLength` | The length of a returned string, else `null`. |
| `thrown` | `{ name, message }` of the error the child threw, else `null`. |
