# dwfb cover

`dwfb cover` runs a workflow script against each scenario of a scenarios file, with no model call, and reports each role, throw site, end state and phase of the script that no scenario reaches. A path of the script that no scenario takes is not tested before launch, so the command lists each role, throw site, end state and phase that needs a scenario.

`.claude/workflows/fix.js`:

```js
export const meta = {
  name: 'fix',
  description: 'Fix a bug until its check passes',
  phases: [{ title: 'Fix' }, { title: 'Check' }],
};

// @end-states
const STATUS = Object.freeze({ fixed: 'fixed', gaveUp: 'gave up' });
const CHECK_SCHEMA = { type: 'object', properties: { pass: { type: 'boolean' } }, required: ['pass'] };

if (typeof args?.bug !== 'string') {
  // @unreached the launcher always passes the bug as a string
  throw new TypeError('args.bug is not a string');
}
for (let round = 1; round <= 3; round += 1) {
  await agent(`Fix this bug.\n${args.bug}`, { label: 'fix', phase: 'Fix' });
  const check = await agent('Run the tests.', { label: 'check', phase: 'Check', schema: CHECK_SCHEMA });
  if (check === null) throw new Error('The checker died');
  if (check.pass) return { status: STATUS.fixed };
}
return { status: STATUS.gaveUp };
```

`workflows/fix/scenarios.js`:

```js
export default [
  { name: 'fixed', args: { bug: 'The total is off by one' }, respond: { fix: 'done', check: { pass: true } } },
  { name: 'checker dies', expect: 'threw', args: { bug: 'The total is off by one' }, respond: { fix: 'done', check: null } },
];
```

```
$ dwfb cover .claude/workflows/fix.js --scenarios workflows/fix/scenarios.js
.claude/workflows/fix.js:8:56 end-state-unreached No scenario reaches the end state "gave up". Add a scenario whose simulation ends in it, or remove it from the constant.
.claude/workflows/fix.js: 2 scenarios
  roles: 2 of 2 reached
  throw sites: 1 of 1 reached, 1 marked unreached
  end states: 1 of 2 reached
  phases: 2 of 2 reached
```

The command prints each finding, then the count of scenarios, then one line each for the roles, throw sites, end states and phases with how many of them a scenario reaches. For a script that declares no end state, the end states line reads `end states: none declared with // @end-states`.

| Kind | A scenario reaches it when |
|---|---|
| role | its simulation makes a call of the role. The role of a call is the longest [role](map.md#script-rules) of the script that its label starts with. |
| throw site | its simulation ends with an error that the site's `throw new <Name>(...)` statement created, which is the statement at the newest place on the error's stack. |
| end state | its simulation returns an object whose `status` is the end state. A scenario whose script returns no `status` that is a string of 1 or more characters uses its `endState` in place of the status. Each run of ASCII digits is compared as `N`, so the status `round 12 of 40` reaches the end state `round 3 of 5`. |
| phase | a call of its simulation runs under the phase, which `phase()` or the call's `phase` option sets. The phases are the elements of `meta.phases`. |

An error that the script catches reaches no throw site, since a trace records only the error that ends a simulation. A thrown value whose stack names no place in the script reaches no throw site. The [diagram](map.md#diagram) section of `dwfb map` lists such values. A throw site of such a value takes a `// @unreached <reason>` comment, or it throws an `Error` whose `stack` the script has not read.

`// @end-states` alone on the line above a `const` declaration declares the end states that the declaration lists. The declaration has one name, and its value is an object literal or an array literal, or one of those inside `Object.freeze(...)`. Each property value or element is a string of 1 or more characters, written as a string literal or as a template literal with no `${...}`. The keys are not read. The end states of several such comments are joined, and an end state that two of them hold counts once. A script with no such comment declares no end state, and the command checks none.

`// @unreached <reason>` alone on the line above a throw site or a label marks a throw site or a role that no scenario can reach, such as a check of a state that no input gives. It marks each throw site whose `new` keyword is on the next line. When the next line holds no throw site, it marks each `label` property whose key starts on that line and whose value gives a role. A comment above a throw site marks no role. A `label` property on the line of a throw site needs a line of its own to be marked. A role is marked when one of its `label` properties is marked, and its reason is the reason of the first such comment. A marked throw site gets no `throw-site-unreached` finding, and a marked role gets no `role-unreached` finding. A role read from a `label` property that no call carries is one that no scenario can reach, such as `Security` in `const LENSES = [{ label: 'Security' }]`. The role line and the throw site line count the roles or throw sites with no mark, then give the count of marked ones when there is one.

| Rule | What it reports |
|---|---|
| `end-states-misplaced` | A `// @end-states` comment that is not alone on the line above a `const` declaration that lists end states. |
| `unreached-misplaced` | A `// @unreached` comment that is not alone on the line above a throw site or a `label` property that gives a role. |
| `unreached-no-reason` | A `// @unreached` comment with no reason. It still marks its throw site or role. |
| `role-unreached` | A role with no mark that no scenario reaches. |
| `role-reached` | A marked role that a scenario reaches. |
| `throw-site-unreached` | A throw site with no mark that no scenario reaches. |
| `throw-site-reached` | A marked throw site that a scenario reaches. |
| `end-state-unreached` | A declared end state that no scenario reaches. |
| `phase-unreached` | An element of `meta.phases` that no scenario reaches. |
| `phase-unlisted` | A phase title that a scenario uses and `meta.phases` does not list. A scenario uses a phase when a call of its simulation runs under it or a `phase()` invocation of its simulation gives its title. |

A built script keeps each comment line of its source apart from the comments in and directly above an [unused declaration](build.md#unused-declarations), so the directives are written in the source, such as above a `const` of a module. [`dwfb locate`](locate.md) gives the source line of a finding's line.

A scenario whose simulation stops is unread, and so is each scenario of a script that breaks a rule of [`dwfb validate`](validate.md). For each unread scenario, the command prints `<script> <scenario>: not read, since <reason>.` after the findings of a refused script. A script with an unread scenario gets no count lines, since a count over some of the scenarios would report a gap that is none.

With a script and no `--scenarios`, the command finds the scenarios file as `dwfb simulate` does. With no script, it covers the `out` of each workflow of the config file that has `scenarios`. `--config <path>` names another config file. The command exits 0 when no script has a finding or an unread scenario, 1 when one does and 2 for a usage error, such as a scenarios file that does not load. `--json` prints `{ ok, runtime, scripts }`. Each element of `scripts` holds `ok`, `script`, `scenarios`, `scenarioCount`, `roles`, `throwSites`, `endStates`, `phases`, `findings` and `unread`, where `scenarios` is the scenarios file. `endStates` is `null` for a script that declares no end state, and each of the four lists is `null` for a script with an unread scenario.
