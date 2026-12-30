# dwfb validate

`dwfb validate` checks a workflow script against the rules that the Workflow runtime and the API enforce. This way a script that the runtime refuses, that throws or whose agent the API refuses is found before launch.

```
$ dwfb validate .claude/workflows/review.js
.claude/workflows/review.js:4:17 clock-unavailable The script uses Date.now, which throws in the runtime when called. Pass the time through args, or stamp the result after the workflow returns.
```

The command takes several scripts. With no script, it checks the `out` of each workflow of the config file, and `--config <path>` names another config file. It skips each workflow with `validate: false` and prints one line for each skipped workflow after the results. A script that the command names gets checked whatever the config file says. A script that breaks no rule gets one line that says so. The command exits 0 when no script breaks a rule and 1 when one does. `--json` prints the result as one JSON object, whose `skipped` lists the `out` of each skipped workflow.

The command reads a script as the runtime does. A byte sequence that is not valid UTF-8 is read as U+FFFD, and the size limit counts the bytes of the file. A script larger than 2,097,152 bytes gets the `script-too-large` finding alone, since a check of its other rules may run out of memory.

| Rule | What the runtime does |
|---|---|
| `script-too-large` | Refuses a script file larger than 524,288 bytes. |
| `syntax-error` | Refuses a script that does not parse. |
| `source-too-deep` | No runtime rule. The code is nested deeper than dwfb can read, so dwfb cannot check it. When the parser cannot read the code, the finding is placed at line 1, column 1 of the file that holds the code. When `dwfb build` cannot compile the nested code of the built script, the finding is placed at line 1, column 1 of the entry. When a simulation cannot compile the nested code of the script, it refuses the script with this finding at line 1, column 1 of the script, which `dwfb validate` does not give. `dwfb simulate` and `dwfb inspect` print the finding, and `dwfb map`, `dwfb snapshot`, `dwfb cover` and `dwfb sweep` name the scenario as refused with no finding. |
| `meta-not-first` | Refuses a script whose first statement is not `export const meta = { ... }`. |
| `meta-not-literal` | Refuses a meta object that holds a value other than a literal, or a key named `__proto__`, `constructor` or `prototype`. |
| `meta-name-invalid` | Refuses a meta object whose `name` is not a string of 1 or more characters. |
| `meta-description-invalid` | Refuses a meta object whose `description` is not a string of 1 or more characters. |
| `script-export` | Refuses a script with an export other than `meta`. |
| `script-import` | Refuses a script with a static `import`. |
| `import-dynamic` | Refuses a script that holds `import()`. |
| `import-meta` | Refuses a script that holds `import.meta`. |
| `await-using` | Refuses a script with an `await using` declaration. |
| `runtime-reserved-name` | Refuses a script with a variable whose name starts with `__wRg$`. |
| `clock-unavailable` | Throws when the script calls `Date.now()`, `new Date()` with no argument or `Date()`. |
| `random-unavailable` | Throws when the script calls `Math.random()`. |
| `eval-unavailable` | Throws when the script calls `eval` or `Function`. |
| `global-undefined` | Throws a `ReferenceError` when the script reads or assigns a name that it does not declare and the runtime does not define, such as `require` or `process`. |
| `schema-api-refused` | Takes an `agent()` schema that holds `anyOf`, `oneOf` or `allOf` at its root, and the API refuses the request of the agent of the call, so `agent()` returns `null`. |

The rules were measured on Claude Code 2.1.332, and a rule may differ on another version.

The command reads one argument, the schema of an `agent()` call, for `schema-api-refused`. It does not check the other arguments of `agent`, the arguments of `parallel`, `pipeline`, `phase`, `log` and `workflow`, the script's return value, or the 30 second limit on code that does not yield. Each depends on values that exist only when the script runs. A rule reads the direct form of the code only. So `Date.now()` gets a finding, and `const { now } = Date; now()` or `(0, eval)('1')` gets none, although each throws. The clock and random rules report each place that names `Date.now` or `Math.random`, called there or not, since the function throws wherever it is called.

`global-undefined` takes a name that the script writes as a property of `globalThis` as defined where the write may have run first. A name that a function declaration writes this way counts as defined everywhere in the script, since the script can call the function above its text and the rule does not find the first call. This holds also for code outside the block or the module that declares the function. So a read that runs before the first call of the function gets no finding, although it throws. The read also throws in a simulation that reaches it. A write inside a function expression, an arrow function or a class method does not count this way unless a function declaration holds it, since none of the three is hoisted.

`schema-api-refused` reads source text and runs no code. It reads a call of `agent` when the script does not declare `agent`, the first argument is no spread and the second argument is an object literal. The last `schema` key of that object gives the schema. The rule reads a schema that the script writes in one of three forms:

- An object literal at the `schema` key, such as `agent(prompt, { schema: { type: 'object', anyOf: [...] } })`.
- A name at the `schema` key that resolves to a `const` of the script's own code that gives that one name an object literal with no destructuring. The value may also be `{ default: <object literal> }.default`, the form that `dwfb build` writes for a default export.
- A name or a member at the `schema` key that a built script takes from the scope of a module. The built script declares each imported name with a `const` whose value is the scope, and the rule reads a `const` with destructuring only when its value is a scope. The rule follows these source forms:
  - A named import, such as `import { A }`, and a renamed import, such as `import { A as B }`.
  - A renamed export, such as `export { A as B }`.
  - A default import, such as `import a from`.
  - A member of a namespace import with a plain name, such as `all.A` after `import * as all`.
  - A name that a second module imports and exports, such as `import { A } from './b.js'; export { A };`.
  - A call of `agent` inside a module that names a schema the module imports.

  The export is a `const` with an object literal, such as `export const A = { ... }`, or a default export of an object literal, such as `export default { ... }`. The rule reads a scope only in the form that `dwfb build` writes.

A schema literal gets a finding when a key `anyOf`, `oneOf` or `allOf` at its root has an array literal with 1 or more items that are no spread as its value. The rule reads the last key of each name. The finding sits at the first key it reads, and a literal that several calls pass gets one finding. For a schema from a module, that key sits in the scope of the module, and `dwfb build` names the module's file, line and column.

The rule gives no finding where the source does not show that the keyword reaches the API:

- A schema that a function call, a member such as `args.schema`, a `let` or a parameter gives.
- An export with a value other than an object literal, such as `export const B = A` or `export const A = Object.freeze({ ... })`.
- A member of a namespace written with brackets or `?.`, such as `all['A']` or `all?.A`.
- A default import of a text file or a JSON file.
- A schema that reaches `agent` through another function, such as `callAgent(prompt, { schema: A })`.
- A `schema` key or a keyword that a later spread or computed key may replace.
- A keyword whose value is no array literal, since the value may be `undefined` or break the runtime's own check.
- A literal whose root `type` the source shows is not `'object'`, since `agent()` throws for such a schema before any agent starts. That is a literal with no `type` key, spread or computed key. It is also a literal whose last `type` key has no spread or computed key after it and one of these values: a literal other than the string `'object'`, a template with no placeholder and a text other than `object`, an array, an object, a function or a class.
- A keyword under a property, which the API takes.

The rule reads the literal as the script writes it. So a key that the script deletes or changes before the call does not change the finding. The rule checks no other rule of the schema, which `agent()` checks when the call runs. So a schema that also breaks one of those rules gets the finding, although `agent()` throws for it and starts no agent. [`dwfb simulate`](simulate.md) stops at a call whose schema the rule cannot read when a scenario gives the call an object.
