# dwfb build

The entry is the file that holds `meta` and the top-level body of the workflow. It imports source files by relative paths.

`workflows/review/entry.js`:

```js
export const meta = { name: 'review', description: 'Review a change' };

import { reviewPrompt } from './prompts.js';

return await agent(reviewPrompt(args.change));
```

`workflows/review/prompts.js`:

```js
export function reviewPrompt(change) {
  return `Review this change.
${change}`;
}
```

This command writes the workflow script:

```
dwfb build workflows/review/entry.js --out .claude/workflows/review.js
```

The built script holds the `meta` statement, a banner line, the text files and JSON files, one scope per module and the rest of the entry. Each source line keeps its order. A JavaScript line keeps its text when it is outside an import statement, an export statement and an [unused declaration](#unused-declarations) with the comments directly above it. `--no-banner` leaves out the banner line. `--json` prints the result as one JSON object. When a write fails, the command prints no JSON object, and its message names each script that it wrote before the failure.

The command replaces an existing file at `out` only when the file is a built script. A built script holds a banner line. For a build with no banner, a file whose first statement is the `meta` statement also counts as a built script. Any other existing file at the `out` of a workflow that builds with no finding stops the command before it writes anything. `--check` writes nothing and reports such a file as a file that differs. The `dwfb build` command that this report names stops at such a file until the file is removed. Since a script built with no banner holds no mark, a build with no banner can replace a hand-written workflow script at `out`.

A specifier starts with `./` or `../`. A specifier that ends in `.js` or `.mjs` names a module. Each module is evaluated once, before the files that import it, as in an ES module.

These import forms work:

- `import { a, b as c } from './a.js'`
- `import a from './a.js'`
- `import * as a from './a.js'`
- `import './a.js'`

These export forms work in a module:

- `export const`
- `export function`, `export async function` and `export function*`
- `export class`
- `export { a, b as c }`
- `export default`

A source that uses another form, such as `export let`, `export * from` or `import()`, stops the build with a finding. An import cycle also stops the build. So does a specifier that names a folder, such as `./` or `./lib/`. So does a direct `eval` call in a module, since in the built script the call can read the entry's names. So does a source that is not valid UTF-8. So does a source larger than 2,097,152 bytes, with the finding `source-too-large`. So does an entry larger than 2,097,152 bytes with its parts, and so do sources whose built script is larger than 2,097,152 bytes, each with the finding `script-too-large` on the entry. A variable name that starts with `__wRg$` stops the build with the finding `runtime-reserved-name`, since the runtime refuses it.

The build then runs the contract check, which checks the built script against the rules that [`dwfb validate`](validate.md) lists. Each finding of the contract check names the source file, line and column that the code comes from. A built script larger than 524,288 bytes gets the finding `script-too-large` on the entry. `--no-validate` skips the contract check, and the build still stops with the finding `runtime-reserved-name` or `source-too-deep`. Use `--no-validate` when a runtime newer than Claude Code 2.1.332 allows what a rule reports.

A finding prints as `<file>:<line>:<column> <rule id> <what is wrong>. <how to fix it>.`, and the build writes nothing.

A namespace import, such as `import * as a from './a.js'`, gives a frozen object, so the descriptor of each of its members reports `writable: false`. An ES module namespace reports `writable: true`. A write to a member throws in both.

## Unused declarations

The build leaves out each unused declaration of a module, which other bundlers call tree shaking. An unused declaration is a top-level function or `const` of a module that neither an import names nor a kept statement of the module reads, and whose evaluation has no effect. A function declaration, plain, `async` or a generator, has no effect. A `const` statement has no effect when each of its declarators has a plain name and an effect-free initializer. The default export of an expression counts as a `const` with the expression as its initializer.

An initializer is effect-free when it is one of these:

- a string, number, bigint, boolean, `null` or regular expression literal
- a function or an arrow function
- an object literal with no spread or computed key whose values are effect-free
- an array literal with no spread whose elements are effect-free
- a unary `!` on a literal, or a unary `-` or `+` on a literal other than a regular expression, apart from `+` on a bigint
- the name of a `const` above it, of a function declaration or of an import of the module
- a text expression, which is a string or number literal, a template literal with no tag whose expressions are text expressions, a `+` of two text expressions, or the name of a `const` above it whose initializer is a text expression

A text expression counts only while its length is at most 16,777,216 characters, with 25 characters counted for each number.

A call, `new`, a member read, a class and a name that the module does not declare, such as `args`, are not effect-free. So a statement whose evaluation logs, starts an agent, sets a phase or may throw stays in the built script. A class, a `let`, a `var` and a `const` with a pattern also stay.

An import names an export whether or not the importer reads it, and the imports of every source of the build count. A namespace import, such as `import * as a from './a.js'`, keeps every export of its module. A function or `const` that only an unused declaration reads is unused too. A `const` statement with several declarators stays or leaves as one unit. The entry and its parts keep every statement.

The lines of an unused declaration stay in place, blank apart from one `;`, so each line of the built script keeps its line number. The comments inside it leave with it. So does each comment on a line of its own directly above it, with no blank line between, so a directive above an unused declaration gives no finding. Its name leaves the object of its module's scope. The build has no option that keeps unused declarations. A script built by an earlier version that holds one shows as stale under `--check` until it is rebuilt.

## Text files and JSON files

A specifier that ends in `.json` names a JSON file, and any other ending names a text file. An ending that an ES runtime reads as code or JSON, such as `.cjs`, `.ts` or `.JSON`, stops the build with a finding. So does a specifier with no ending, such as `./prompt`, since an ES runtime reads that file as code. A `type` attribute of `text` or `json` decides in place of the ending. A text file and a JSON file take a default import only.

```js
import reviewPrompt from './review-prompt.md';
import limits from './limits.json';
import example from './example.js' with { type: 'text' };
```

A text file is imported as a string of its content, with a byte order mark dropped and CRLF read as LF. Each of its lines is a line of the built script, with a backtick, `${` and a backslash escaped, so a diff of the built script shows a prompt edit line by line. A JSON file is imported as the value `JSON.parse` gives for its content, and every importer gets the same object. The built script holds each file once.

## Parts

A long entry can be cut into parts. A `// @include <path>` line in the entry names a part by its path relative to the entry's folder, and the build puts the part's text in place of that line. The path uses forward slashes and the letter case of the names on disk.

`workflows/review/entry.js`:

```js
export const meta = { name: 'review', description: 'Review a change' };

// @include ./steps/collect.js
// @include ./steps/review.js
```

A part is a list of complete statements with no `import` or `export`. One `// @include` line names it, and no import reads it as a module. A `// @include` line sits alone on its line at the top level of the entry, below `meta`. A part or a `// @include` line that breaks these rules stops the build with a finding. A `// @include` line inside a template literal is text.

## Config file

A project with several workflows lists them in `dwfb.config.js` or `dwfb.config.mjs` in the folder the command runs in. The file is an ES module whose default export names the entry and the built script of each workflow. Node loads a `.js` file as CommonJS when the nearest `package.json` sets `"type": "commonjs"`, and before Node 22.7 when it sets no type. So a project whose package is not an ES module package names its config file `dwfb.config.mjs`. When both files exist, a command that needs the config file stops until one is removed or `--config <path>` names one. Each path is relative to the config file's folder.

```js
export default {
  workflows: [
    { entry: 'workflows/review/entry.js', out: '.claude/workflows/review.js' },
    { entry: 'workflows/summary/entry.js', out: '.claude/workflows/summary.js', banner: false },
  ],
};
```

`dwfb build` with no entry builds every workflow in order, and `dwfb build <entry>` builds each workflow whose entry is that file. A workflow with a finding does not stop the workflows after it. `banner: false` leaves out the banner line of one workflow, and `--no-banner` leaves it out of every workflow. `validate: false` skips the contract check in the build of one workflow, and `--no-validate` skips it for every workflow. `--config <path>` names another config file. `dwfb build <entry> --out <file>` reads no config file. A config file that does not load, has an unknown key, lists no workflow, gives a field of the wrong type or gives two workflows one `out` stops the command before it writes anything. Two `out` paths that differ only in letter case count as one `out`. Two `out` paths that name one file through a link count as one `out` among the workflows the command builds. Two `out` paths of these workflows of which one is inside the other, such as `dist/a` and `dist/a/b.js`, stop the command before it writes anything. A missing entry, or an `out` that the build refuses, such as a folder or a source file of a workflow the command builds, stops the command before it writes anything too.

`scenarios` names the scenarios file that [`dwfb simulate`](simulate.md), [`dwfb inspect`](inspect.md), [`dwfb map`](map.md), [`dwfb snapshot`](snapshot.md), [`dwfb cover`](cover.md) and [`dwfb sweep`](sweep.md) run the workflow's `out` against, as in `{ entry: 'workflows/review/entry.js', out: '.claude/workflows/review.js', scenarios: 'workflows/review/scenarios.js' }`. An `out` that names the scenarios file of any workflow, in any letter case, or the scenarios file of a workflow the command builds through a link, stops the command before it writes anything.

`map` names the flow map file that [`dwfb map`](map.md) writes for the workflow's `out`, as in `map: 'docs/review.flow-map.md'`. A workflow with `map` needs `scenarios`.

`snapshot` names the prompt snapshot file that [`dwfb snapshot`](snapshot.md) writes for the workflow's `out`, as in `snapshot: 'docs/review.prompts.md'`. A workflow with `snapshot` needs `scenarios`. `promptBudgets` gives each role a [prompt budget](snapshot.md#prompt-budgets) of 1 or more characters, as in `promptBudgets: { review: 4000, verify: 2000 }`. A workflow with `promptBudgets` needs `snapshot`.

A `map` or a `snapshot` that names an entry, an `out`, a scenarios file, another `map` or another `snapshot` of any workflow, its own workflow included, in any letter case, stops every command that reads the config file.

An `out`, a `map` or a `snapshot` that names the config file, in any letter case, stops every command that reads the config file. One that names it through a link stops `dwfb build`, `dwfb map` and `dwfb snapshot` before they write anything. So does a `--out` of `dwfb map` or `dwfb snapshot` that names the config file the command read. With `--scenarios` the command reads no config file. A `--out` that names a config file then stops the command with no `--check`, since the config file is no document of the command, as the [output](snapshot.md#output) section of `dwfb snapshot` states.

## Check

`dwfb build --check` builds each workflow in memory and compares the result with the file at `out`, and it writes nothing. The command exits 0 when every file matches. It exits 1 when a file differs or is missing, or a workflow has a finding. A finding of the contract check counts too, and the command compares no file for that workflow. With `--no-validate`, the command compares the file. For a file that differs, it prints the file's first differing line and the source file and line that this line comes from. This way a commit hook or a CI job can stop a built script that no longer matches its source.

The build reads each source through its real path, as Node does. So a path in the built script, such as the banner path or a module's path comment, follows a symbolic link or a junction to where its target sits. Two machines build the same bytes when each link's target sits at the same place relative to the entry. A link that git stores with a relative target gives that.
