# dwfb simulate

`dwfb simulate` runs a workflow script against scripted agent returns, with no model call, and prints how each simulation ended. This way a change to a script's control flow is tested before launch.

`.claude/workflows/review.js`:

```js
export const meta = { name: 'review', description: 'Review a change until a review passes' };

const VERDICT_SCHEMA = { type: 'object', properties: { verdict: { type: 'string' } }, required: ['verdict'] };

for (let round = 1; round <= 3; round += 1) {
  const review = await agent(`Review this change.\n${args.change}`, { label: 'review', schema: VERDICT_SCHEMA });
  if (review === null) throw new Error('The reviewer died');
  if (review.verdict === 'pass') return { round };
}
return { round: null };
```

`workflows/review/scenarios.js`:

```js
export default [
  { name: 'passes', args: { change: 'Fix the typo' }, respond: { review: { verdict: 'pass' } } },
  { name: 'passes on round 2', args: { change: 'Fix the typo' }, respond: { review: [{ verdict: 'fail' }, { verdict: 'pass' }] } },
  { name: 'reviewer dies', expect: 'threw', args: { change: 'Fix the typo' }, respond: { review: null } },
];
```

```
$ dwfb simulate .claude/workflows/review.js --scenarios workflows/review/scenarios.js
.claude/workflows/review.js passes: returned, 1 call.
.claude/workflows/review.js passes on round 2: returned, 2 calls.
.claude/workflows/review.js reviewer dies: threw Error: The reviewer died, 1 call.
3 passed, 0 failed.
```

A scenarios file is an ES module whose default export is a list of scenarios, and Node loads it as it loads a [config file](build.md#config-file). Each scenario holds these keys:

| Key | Meaning |
|---|---|
| `name` | A name that no other scenario of the file has. Required. |
| `args` | The JSON value the script reads as `args`. |
| `respond` | The scripted returns of the `agent()` calls. |
| `children` | The child outcomes of the child calls. |
| `budget` | `{ total, spent, spentPerCall }`, the numbers the script reads as its budget, each 0 or more. `total` can be `null`, and `spent` and `spentPerCall` must be finite. `spentPerCall` is added to `spent` for each `agent()` call that gets a scripted return, and defaults to 0. |
| `expect` | `'returned'` or `'threw'`, the end that passes the scenario. Defaults to `'returned'`. |

A scripted return is a string for a call with no schema, a plain JSON object for a call with a schema, or `null` for an agent that died. The script gets a copy of it, so a change the script makes to one return reaches no other call.

An object for a call with a schema must pass that schema, as the runtime checks an agent's output against it. An object that breaks the schema stops the simulation, and the line names the place and the rule it breaks. For the example above, the scenario `{ name: 'no verdict', args: { change: 'Fix the typo' }, respond: { review: { pass: true } } }` prints this line:

```
FAILED .claude/workflows/review.js no verdict: stopped at call 0 (label "review"): Key "review" of respond gives call 0 (label "review") an object that breaks the schema of the call at root: must have required property 'verdict'. Give it an object that passes the schema, 1 call.
```

A key that the schema does not list passes, unless a keyword of the schema rules it out, such as `additionalProperties` set to `false` or to a schema that the key's value breaks. A `default` in the schema is not filled in, so the script gets no key that the object lacks.

The check of an object against the schema runs out of stack for a schema whose `$ref` leads back to itself with no key between through an `anyOf`, such as the return `{ a: 1 }` under `{ type: 'object', properties: { a: { anyOf: [{ $ref: '#/properties/a' }] } } }`, and may for a deep object under a chain of `$ref` or `anyOf` schemas that leads back to an outer schema. A longer chain of `anyOf` schemas runs the check out of stack at a smaller depth. The simulator then cannot tell whether the object passes, so the call gets no usable scripted return.

`respond` is an object keyed by label prefix, or a function. For an object, the longest key that the call's label starts with decides. The key `''` matches every call, a call with no label included. A key's value is a scripted return, a list of scripted returns or a function. A list gives its first element to the first call the key decides, its second to the second, and no return past its end. A function is called with the call and the list of earlier calls, and it returns the scripted return. An earlier call that got no return, as the next paragraph says, has no `returned`. A `respond` function is called the same way for every call. Node loads a scenarios file once per command. So a value that the file keeps at its top level, such as a count that a `respond` function raises, carries over to each later scenario that uses the file, a scenario of another workflow that names the same file included.

The simulation stops when a call gets no usable scripted return: no key matches, a list is used up, a function returns `undefined`, a function gets no call since the call and the earlier calls nest deeper than the simulator can copy, or the return has the wrong type, holds a value that JSON cannot carry, nests deeper than the 1000 levels that the simulator can copy, is an object for a call whose schema holds `anyOf`, `oneOf` or `allOf` at its root, breaks the schema of its call or gets a check against that schema that runs out of stack. It also stops at the call after the 1000th, since the runtime caps one workflow at 1000 `agent()` calls. The script runs no further, and a `try` around `agent()` does not catch the stop. A call made after the script settled stops nothing. When such a call gets no usable scripted return or comes after the 1000th, the trace records it with no `returned`. A script that waits on a promise that nothing settles also stops, since a run of it would not end. A script that reads a name the runtime defines and the running Node lacks, such as `Temporal`, stops before it runs. A script that breaks a rule of [`dwfb validate`](validate.md) is refused and does not run, and the command prints its findings.

A `respond` function that throws, such as through a `UsageError` of `createReturn()`, ends the command with exit 2 and a message on stderr that names the script, the scenario, the call and the error, and the command then prints no line or `--json` object for any scenario.

The command prints one line per scenario, then the counts of passed and failed scenarios. A line gives how the simulation ended and how many calls it made, and a failed scenario's line starts with `FAILED`. A scenario passes when its simulation ends as `expect` says. A scenario whose simulation stops or whose script is refused fails. `--scenario <name>` runs one scenario of the file. With no script, the command runs the `out` of each workflow of the config file that has `scenarios` against that file. With a script and no `--scenarios`, the command reads the `scenarios` of the config file's workflow whose `out` is the script. `--config <path>` names another config file. The command exits 0 when every scenario passed, 1 when one failed and 2 for a usage error, such as a scenarios file that does not load or holds an unknown key. `--json` prints the result as one JSON object, with the trace of each simulation.

The simulated `agent()` throws for a schema as the runtime of Claude Code 2.1.332 throws for it, before the call gets a scripted return. It throws the runtime's error for each of these schemas:

- A schema that holds a keyword JSON Schema draft-07 does not define, such as `prefixItems` or `example`. The keywords taken beside the draft-07 keywords include `$defs`, `deprecated` and `nullable`. A `nullable` is taken only in a schema that has a `type`.
- A schema that holds a keyword whose value has the wrong form, such as a `required` that is a string.
- A schema whose `$ref` names no place in the schema.
- A schema whose `$ref` leads back to itself with no key between under `properties` or `definitions`, such as `{ type: 'object', properties: { a: { $ref: '#/properties/a' } } }`.
- A schema whose `$schema` names a draft other than draft-07.
- A schema whose root `type` is not `'object'`.

A `format` is taken and not checked. For a `pattern` that is no regular expression, the text of the error differs from the runtime's text, since the JavaScript engine words it. A schema that is `false`, `0`, `''` or a function gives a call with no schema, as on the runtime. The simulator checks a JSON copy of the schema. So a key whose value is `undefined` is not checked, and a schema that JSON cannot carry, such as one that holds a cycle, gets only the check of its root `type`. The validator's compile runs out of stack for such a `$ref` loop and for a schema nested a few hundred levels deep, and may for a call made from deep recursion. The simulated `agent()` then throws the runtime's error for a schema that runs the compile out of stack, which is measured for a `$ref` loop. It throws the same error for a schema nested so deep that its JSON copy runs out of stack. The depth at which a deeply nested schema or a call made from deep recursion runs out of stack may differ between the simulator and the runtime, and it is not measured. A call whose schema gets only the check of its root `type` checks no scripted return against the schema. A call whose schema sets `$async` to a truthy value, such as `true` or `1`, also checks no scripted return, since the runtime's check of such a schema is not measured.

The simulated `agent()` takes a schema that holds `anyOf`, `oneOf` or `allOf` at its root, as the runtime does. On Claude Code 2.1.332 the API refuses the request of the agent of such a call, so the agent fails and `agent()` returns `null`, as measured. [`dwfb validate`](validate.md) reports such a schema when the script writes it as an object literal, and a script with that finding does not run. For a schema that the rule cannot read, such as one from `args`, the scripted return `null` passes and an object stops the simulation. A schema with `not`, `if`, `enum` or `const` at its root, or with an `anyOf` under a property, gives an agent that returns its object.

The simulator leaves out the check of `agentType` and `model` against the session, the cap of 5 rejected outputs of one agent, after which `agent()` throws on the runtime, and a budget that grows by a different count at each call. The `stack` text of an error may name files and lines of the simulator on this machine, so a script that logs a stack or puts one in a prompt gets output that differs between machines. The simulator runs no child script of a `workflow()` call. So it checks no child script, makes no `agent()` call of a child and counts no tokens of a child. It writes none of the log lines that the runtime writes around a child, since they hold the `meta.name` of the child script. It does not check that a named child exists or that a `scriptPath` names a file. Time is virtual, so each `agent()` call and child call answers before any timer runs and a wait of any length ends at once. Code after a script's first `await` has no time limit. So a loop there with no end keeps the simulation from ending, unless it calls `agent()` and waits for an `agent()` answer or a timer between those calls, since the simulation then stops at the cap on `agent()` calls. A wait for a promise that settles at once, such as `await null`, does not count.

## Returns that pass a schema

`createReturn(schema, values)` makes the minimal return of a schema, which is an object that passes the schema, so that a `respond` function gives only the keys that decide the path of its scenario. The call that a `respond` function gets holds the call's options as `opts`, and `call.opts.schema` is the schema of the call.

This scenarios file gives each `review` call of the example above an object with the verdict `pass`:

```js
import { createReturn } from 'dynamic-workflow-bundler';

export default [
  { name: 'passes', args: { change: 'Fix the typo' }, respond: { review: (call) => createReturn(call.opts.schema, { verdict: 'pass' }) } },
];
```

For a schema that also requires `findings` as a list of strings and `score` as an integer of 1 or more, the call gives `{ verdict: 'pass', findings: [], score: 1 }`.

The object holds each key of `values`. Each key of the schema's `required` that `values` lacks gets the smallest value of its schema, by the first rule that applies:

1. A `const` gives its value, and an `enum` gives its first value.
2. A `$ref` of the form `#` or `#/<path>` gives the smallest value of the schema it names. A `$ref` to a schema whose smallest value is still being made gives `null`. The root schema and the schema of each object that `values` gives count as being made while `createReturn()` fills them, so a `$ref` back to one of them gives `null` too. A caller that needs an object there gives that key in `values`.
3. An `anyOf` or a `oneOf` gives the smallest value of its first schema.
4. The `type`, or the first type of a type list, decides the rest. An object holds each key of `required` with the smallest value of its schema, or `null` for a key that `properties` lacks. An array holds `minItems` copies of the smallest value of `items`, or no element. A string is `minLength` times the letter `x`, or `''`. A number or an integer is `0`, raised to a `minimum` above 0, rounded up for an integer, and to the next integer above an `exclusiveMinimum` of 0 or more. A boolean is `false`, and `null` is `null`.
5. Any other schema gives `null`.

When a key of `values` holds a plain object and rule 4 reads the key's schema as an object, the required keys that object lacks are added too. At each `anyOf` or `oneOf` on the way to that object schema, the first schema of the list that agrees with the given object decides, and the first schema of the list decides when none agrees. A schema of the list, read after its own `$ref` chain, agrees unless a key of the given object has a value that breaks the `const` or the `enum` that the schema's own `properties` give that key. A `const` or an `enum` that the key's schema reaches through a `$ref`, an `allOf` or an `anyOf` does not count. A schema of the list is not picked by its `type` or its `required` list. So a given object under a list whose first schema is `{ type: 'null' }` gets no keys added, and the caller gives each required key in `values`. A given `{ kind: 'b' }` under a `oneOf` of two object schemas whose `kind` is `const` `'a'` and `const` `'b'` gets the required keys of the second schema. A list in `values` is kept as given.

`createReturn()` checks the object against the schema, unless the schema sets `$async` to a truthy value, since the simulator checks no return against such a schema. An object that breaks the schema gives a `UsageError` that names the place and the rule it breaks. The message ends with `Give that value in values` for a value that the rules made, such as for a `pattern`. It ends with `Change that value in values` for a value that `values` gave, and with `Change the keys of values` for a problem at the root. A schema that `agent()` refuses, that holds `anyOf`, `oneOf` or `allOf` at its root or whose root `type` is not `'object'` also gives a `UsageError`, and so do `values` that are no plain object of JSON values and a check of the object that runs out of stack. A `UsageError` of `createReturn()` thrown in a `respond` function ends the command as the [`dwfb simulate`](#dwfb-simulate) section states.

## Child calls

A script runs another workflow, its child, with `workflow('<name>', args)` or `workflow({ scriptPath }, args)`. The scenario key `children` gives each child call its outcome, which is the value the child returned or the error it threw.

`.claude/workflows/docs.js`:

```js
export const meta = { name: 'docs', description: 'Gather the docs of a topic and count their pages' };

let docs = null;
try {
  docs = await workflow('gather-docs', { topic: args.topic });
} catch (error) {
  return { status: 'no docs', reason: error.message };
}
return { status: 'done', pages: docs.pages.length };
```

`workflows/docs/scenarios.js`:

```js
export default [
  { name: 'found', args: { topic: 'parsers' }, children: { 'gather-docs': { returns: { pages: ['intro', 'api'] } } } },
  { name: 'missing', args: { topic: 'parsers' }, children: { 'gather-docs': { throws: { name: 'Error', message: 'No docs for parsers' } } } },
];
```

```
$ dwfb simulate .claude/workflows/docs.js --scenarios workflows/docs/scenarios.js
.claude/workflows/docs.js found: returned, 0 calls.
.claude/workflows/docs.js missing: returned, 0 calls.
2 passed, 0 failed.
```

The target of a child call is the name, or the `scriptPath` as the script gives it. `children` is an object keyed by the end of a target, or a function. For an object, the longest key that the target ends with decides. The key `''` matches every child call. A key's value is a child outcome, a list of child outcomes or a function. A list gives its first element to the first child call the key decides, its second to the second, and no outcome past its end. A function is called with the child call and the list of earlier child calls, and it returns the child outcome.

A child outcome is an object with one key. `{ returns: <value> }` is a child that returned the value, which is a JSON value or `undefined`. `{ throws: { name, message } }` is a child that threw. Its `message` is a string, and its `name` is a string of 1 or more characters or is left out for `Error`. A list in `children` is always a list of child outcomes, so a child that returns a list is `{ returns: [...] }`.

The script gets a copy of the returned value, made of the objects of another realm than the script's, as on the runtime. So an object the child returned is no `instanceof Object` in the script, and `Array.isArray()` still finds its lists. A child that threw rejects the call with an error that holds the name and the message and is no instance of the script's `Error`. Args that hold a cycle reject the call with a `TypeError`, as on the runtime. A child call is no `agent()` call. It counts toward no cap, role or phase and adds nothing to the budget. The trace lists the child calls under `childCalls`. Each holds `index`, `name` and `scriptPath`, and the one of `name` and `scriptPath` that the script did not give is `null`. It holds `args` when the call has args, as a JSON copy or `null` for args that JSON cannot hold. It holds `outcome` when the call got one, as `{ kind: 'returned', value }`, with no `value` for `undefined`, or `{ kind: 'threw', name, message }`.

The simulation stops at a child call that gets no usable child outcome: no key matches, a list is used up, a function returns `undefined`, a function gets no call since the child call and the earlier child calls nest deeper than the simulator can copy, the outcome has another form, or `returns` holds a value that JSON cannot carry or that nests deeper than the 1000 levels that the simulator can copy. A `try` around `workflow()` does not catch the stop. A child call made after the script settled stops nothing. When such a child call gets no usable child outcome, the trace records it with no `outcome`. A `children` function that throws ends the command as a `respond` function that throws does.
