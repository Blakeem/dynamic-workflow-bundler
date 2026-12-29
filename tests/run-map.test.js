import assert from 'node:assert/strict';
import { chmod, mkdir, readdir, readFile, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { CONTRACT_RUNTIME_VERSION } from '../src/contract.js';
import { formatFlowMap } from '../src/format-flow-map.js';
import { map as mapLibrary } from '../src/map.js';
import { READ_BYTE_LIMIT } from '../src/read-byte-limit.js';
import { DOC_FILE_PATTERN, SIMULATE_DOC, SIMULATE_DOC_FILES } from './support/doc-example-files.js';
import { OLD_FLOW_MAP, OLD_PROMPT_SNAPSHOT, QUOTING_NOTES } from './support/existing-file-texts.js';
import { formatSavingScenarios } from './support/format-saving-scenarios.js';
import { runCommand, runCommandWithClosedPipe } from './support/run-command.js';
import { makeTemporaryFolder, removeTemporaryFolders } from './support/temporary-folders.js';
import { BREAKS_STOP, writeBreaksFiles } from './support/write-breaks-files.js';
import { writeSizedFile } from './support/write-sized-file.js';

after(removeTemporaryFolders);

describe('dwfb map', () => {
  const FLOW_SCRIPT = [
    "export const meta = { name: 'flow', description: 'd' };\n",
    "await agent('Work.', { label: 'work' });\n",
    "if (args?.fail) throw new Error('The work failed');\n",
    "return { status: 'done' };\n",
  ].join('');
  const FLOW_SCENARIOS = "export default [{ name: 'works', respond: { work: 'ok' } }, { name: 'fails', expect: 'threw', args: { fail: true }, respond: { work: 'ok' } }];\n";
  const GAP_SCRIPT = "export const meta = { name: 'gap', description: 'd' };\nawait agent('Work.', { label: 'work' });\nreturn {};\n";
  const GAP_SCENARIOS = "export default [{ name: 'no\\tstatus', respond: { work: 'ok' } }];\n";
  const GAP_LINE = 'gap.js no\\u{0009}status: not mapped, since the script returned no status that is a non-empty string, and the scenario names no endState.\n';
  const CONFIG = [
    'export default { workflows: [\n',
    "  { entry: 'gap.entry.js', out: 'gap.js', scenarios: 'gap.scenarios.js', map: 'maps/gap.flow-map.md' },\n",
    "  { entry: 'plain.entry.js', out: 'plain.js', scenarios: 'flow.scenarios.js' },\n",
    "  { entry: 'flow.entry.js', out: 'flow.js', scenarios: 'flow.scenarios.js', map: 'maps/flow.flow-map.md' },\n",
    '] };\n',
  ].join('');
  const MAP_DOC = new URL('../docs/map.md', import.meta.url);
  const DOC_RUN_PATTERN = /^\$ dwfb (?<args>map [^\n]*)\n(?<output>[^]*?)```$/m;
  const DOC_MAP_FILE_PATTERN = /^`(?<path>[^`\n]+)`:\n\n````markdown\n(?<text>[^]*?)````$/m;
  const FLOW_SCENARIOS_ARGS = ['--scenarios', 'flow.scenarios.js'];
  const CLOCK_SCRIPT = "export const meta = { name: 'clock', description: 'd' };\nreturn Date.now();\n";

  /**
   * @returns {Promise<string>} A new folder of an ES module package that holds the scripts, the scenarios files
   *   and the config file of these tests.
   */
  async function writeMapFolder() {
    const folder = await makeTemporaryFolder();
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'dwfb.config.js'), CONFIG);
    await writeFile(join(folder, 'flow.js'), FLOW_SCRIPT);
    await writeFile(join(folder, 'plain.js'), FLOW_SCRIPT);
    await writeFile(join(folder, 'flow.scenarios.js'), FLOW_SCENARIOS);
    await writeFile(join(folder, 'gap.js'), GAP_SCRIPT);
    await writeFile(join(folder, 'gap.scenarios.js'), GAP_SCENARIOS);
    return folder;
  }

  /**
   * @param {string} folder
   * @returns {Promise<string>} The flow map that the library gives for flow.js and its scenarios file.
   */
  async function formatExpectedFlowMap(folder) {
    const { graph } = await mapLibrary({ script: join(folder, 'flow.js'), scenarios: join(folder, 'flow.scenarios.js') });
    return formatFlowMap('flow', /** @type {import('../src/build-flow-graph.js').FlowGraph} */ (graph));
  }

  it('prints the flow map of a script and the scenarios file --scenarios names, and writes no file', async () => {
    const folder = await writeMapFolder();

    assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS], folder), { status: 0, stdout: await formatExpectedFlowMap(folder), stderr: '' });
    assert.equal((await readdir(folder)).includes('maps'), false);
  });

  it('prints the flow map of a script whose config workflow has no map, from the scenarios of that workflow', async () => {
    const folder = await writeMapFolder();

    assert.deepEqual(runCommand(['map', 'plain.js'], folder), { status: 0, stdout: await formatExpectedFlowMap(folder), stderr: '' });
  });

  it('writes the file --out names, creating its folder, and then leaves the file unchanged when its bytes would not change', async () => {
    const folder = await writeMapFolder();
    const file = join(folder, 'docs', 'deep', 'flow.md');
    const oldTime = new Date('2001-01-01T00:00:00Z');

    assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'docs/deep/flow.md'], folder), { status: 0, stdout: 'Wrote docs/deep/flow.md.\n', stderr: '' });
    assert.equal(await readFile(file, 'utf8'), await formatExpectedFlowMap(folder));
    await utimes(file, oldTime, oldTime);
    assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'docs/deep/flow.md'], folder), { status: 0, stdout: 'Unchanged docs/deep/flow.md.\n', stderr: '' });
    assert.equal((await stat(file)).mtimeMs, oldTime.getTime());
    await writeFile(file, OLD_FLOW_MAP);
    assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'docs/deep/flow.md'], folder), { status: 0, stdout: 'Wrote docs/deep/flow.md.\n', stderr: '' });
    assert.equal(await readFile(file, 'utf8'), await formatExpectedFlowMap(folder));
  });

  it('refuses an existing file that dwfb map did not write, keeps its bytes, and still reports it as stale with --check', async () => {
    const folder = await writeMapFolder();
    const cases = [['hand.md', 'Hand-written notes.\n'], ['quoting.md', QUOTING_NOTES], ['snapshot.md', OLD_PROMPT_SNAPSHOT], ['empty.md', '']];

    for (const [name, text] of cases) {
      await writeFile(join(folder, name), text);
      const stderr = `dwfb map: The flow map file ${name} exists and is no flow map that dwfb map wrote, so remove the file or name another one.\n`;
      assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', name], folder), { status: 2, stdout: '', stderr }, name);
      assert.equal(await readFile(join(folder, name), 'utf8'), text, name);
    }
    assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'hand.md', '--check'], folder), { status: 1, stdout: 'Stale hand.md: the file differs from the flow map of flow.js.\n', stderr: '' });
    assert.equal(await readFile(join(folder, 'hand.md'), 'utf8'), 'Hand-written notes.\n');
  });

  it('writes no flow map of the config file when the map file of a later workflow is a file that dwfb map did not write', async () => {
    const folder = await writeMapFolder();
    await writeFile(join(folder, 'gap.scenarios.js'), FLOW_SCENARIOS);
    await writeFile(join(folder, 'gap.js'), FLOW_SCRIPT);
    await mkdir(join(folder, 'maps'));
    await writeFile(join(folder, 'maps', 'flow.flow-map.md'), 'keep\n');

    assert.deepEqual(runCommand(['map'], folder), { status: 2, stdout: '', stderr: 'dwfb map: The flow map file maps/flow.flow-map.md exists and is no flow map that dwfb map wrote, so remove the file or name another one.\n' });
    assert.deepEqual(await readdir(join(folder, 'maps')), ['flow.flow-map.md']);
    assert.equal(await readFile(join(folder, 'maps', 'flow.flow-map.md'), 'utf8'), 'keep\n');
  });

  it('writes a lone surrogate and a U+0000 of the title and an end state as escapes, so the file holds no NUL byte and no replacement character, and is fresh', async () => {
    const folder = await writeMapFolder();
    const args = ['map', 'lone.js', '--scenarios', 'lone.scenarios.js', '--out', 'lone.md'];
    await writeFile(join(folder, 'lone.js'), "export const meta = { name: 'fl\\uD83Dow', description: 'd' };\nawait agent('Work.', { label: 'work' });\nreturn { status: 'done \\u0000 y' };\n");
    await writeFile(join(folder, 'lone.scenarios.js'), "export default [{ name: 'works', respond: { work: 'ok' } }];\n");

    assert.deepEqual(runCommand(args, folder), { status: 0, stdout: 'Wrote lone.md.\n', stderr: '' });
    const bytes = await readFile(join(folder, 'lone.md'));
    assert.equal(bytes.includes(0x00), false);
    assert.equal(bytes.includes(Buffer.from([0xef, 0xbf, 0xbd])), false);
    assert.match(bytes.toString('utf8'), /^# fl\\\\u\{D83D\}ow flow map\n[^]*\(\["done \\u\{0000\} y"\]\)\n[^]*\n\| done \\\\u\{0000\} y \| works \| returned \|\n/);
    assert.deepEqual(runCommand([...args, '--check'], folder), { status: 0, stdout: 'Fresh lone.md.\n', stderr: '' });
  });

  it('writes the map of the config workflow whose out is the script, and with no script the map of each workflow that has one', async () => {
    const folder = await writeMapFolder();
    const flowMap = await formatExpectedFlowMap(folder);

    assert.deepEqual(runCommand(['map', 'flow.js'], folder), { status: 0, stdout: 'Wrote maps/flow.flow-map.md.\n', stderr: '' });
    assert.equal(await readFile(join(folder, 'maps', 'flow.flow-map.md'), 'utf8'), flowMap);
    await writeFile(join(folder, 'gap.scenarios.js'), FLOW_SCENARIOS);
    await writeFile(join(folder, 'gap.js'), FLOW_SCRIPT);
    assert.deepEqual(runCommand(['map'], folder), { status: 0, stdout: 'Wrote maps/gap.flow-map.md.\nUnchanged maps/flow.flow-map.md.\n', stderr: '' });
    assert.equal(await readFile(join(folder, 'maps', 'gap.flow-map.md'), 'utf8'), flowMap);
  });

  it('prints one line per unmapped scenario, writes no file for its script, still maps the other workflows and exits 1', async () => {
    const folder = await writeMapFolder();

    assert.deepEqual(runCommand(['map'], folder), { status: 1, stdout: `${GAP_LINE}Wrote maps/flow.flow-map.md.\n`, stderr: '' });
    assert.deepEqual(await readdir(join(folder, 'maps')), ['flow.flow-map.md']);
    assert.deepEqual(runCommand(['map', 'gap.js', '--scenarios', 'gap.scenarios.js'], folder), { status: 1, stdout: GAP_LINE, stderr: '' });
  });

  it('reports a scenario whose scripted return breaks the schema of its call as unmapped, with the stop', async () => {
    const folder = await writeMapFolder();
    await writeBreaksFiles(folder);

    assert.deepEqual(runCommand(['map', 'check.js', '--scenarios', 'check.scenarios.js'], folder), { status: 1, stdout: `check.js no pass: not mapped, since ${BREAKS_STOP}.\n`, stderr: '' });
  });

  it('prints the findings of a refused script before its unmapped scenarios', async () => {
    const folder = await writeMapFolder();
    await writeFile(join(folder, 'clock.js'), CLOCK_SCRIPT);

    assert.deepEqual(runCommand(['map', 'clock.js', ...FLOW_SCENARIOS_ARGS], folder), {
      status: 1,
      stdout: [
        'clock.js:2:8 clock-unavailable The script uses Date.now, which throws in the runtime when called. Pass the time through args, or stamp the result after the workflow returns.\n',
        'clock.js works: not mapped, since refused.\n',
        'clock.js fails: not mapped, since refused.\n',
      ].join(''),
      stderr: '',
    });
  });

  it('reports each file as fresh or stale with --check, writes nothing, and exits 1 for a stale file', async () => {
    const folder = await writeMapFolder();
    const file = join(folder, 'maps', 'flow.flow-map.md');

    assert.deepEqual(runCommand(['map', 'flow.js', '--check'], folder), { status: 1, stdout: 'Stale maps/flow.flow-map.md: the file is missing.\n', stderr: '' });
    assert.equal((await readdir(folder)).includes('maps'), false);
    await mkdir(join(folder, 'maps'));
    await writeFile(file, 'old');
    assert.deepEqual(runCommand(['map', 'flow.js', '--check'], folder), { status: 1, stdout: 'Stale maps/flow.flow-map.md: the file differs from the flow map of flow.js.\n', stderr: '' });
    assert.equal(await readFile(file, 'utf8'), 'old');
    await writeFile(file, await formatExpectedFlowMap(folder));
    assert.deepEqual(runCommand(['map', 'flow.js', '--check'], folder), { status: 0, stdout: 'Fresh maps/flow.flow-map.md.\n', stderr: '' });
    assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'maps/flow.flow-map.md', '--check'], folder), { status: 0, stdout: 'Fresh maps/flow.flow-map.md.\n', stderr: '' });
    assert.deepEqual(runCommand(['map', '--check'], folder), { status: 1, stdout: `${GAP_LINE}Fresh maps/flow.flow-map.md.\n`, stderr: '' });
  });

  it('prints one JSON object with the result of map() for each script, writes no file, and exits 1 for an unmapped scenario', async () => {
    const folder = await writeMapFolder();
    const flowResult = await mapLibrary({ script: join(folder, 'flow.js'), scenarios: join(folder, 'flow.scenarios.js') });
    const configRun = runCommand(['map', '--json'], folder);
    const scriptRun = runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--json'], folder);

    assert.equal(configRun.status, 1);
    assert.deepEqual(JSON.parse(configRun.stdout), {
      ok: false,
      runtime: CONTRACT_RUNTIME_VERSION,
      maps: [
        { script: 'gap.js', file: 'maps/gap.flow-map.md', check: null, ok: false, runtime: CONTRACT_RUNTIME_VERSION, graph: null, unmapped: [{ scenario: 'no\tstatus', reason: 'the script returned no status that is a non-empty string, and the scenario names no endState' }], findings: [] },
        { script: 'flow.js', file: 'maps/flow.flow-map.md', check: null, ok: true, runtime: CONTRACT_RUNTIME_VERSION, graph: flowResult.graph, unmapped: [], findings: [] },
      ],
    });
    assert.deepEqual({ status: scriptRun.status, stderr: scriptRun.stderr }, { status: 0, stderr: '' });
    assert.deepEqual(JSON.parse(scriptRun.stdout).maps.map(({ script, file, ok }) => ({ script, file, ok })), [{ script: 'flow.js', file: null, ok: true }]);
    await writeFile(join(folder, 'clock.js'), CLOCK_SCRIPT);
    const refusedRun = runCommand(['map', 'clock.js', ...FLOW_SCENARIOS_ARGS, '--json'], folder);
    assert.equal(refusedRun.status, 1);
    assert.deepEqual(JSON.parse(refusedRun.stdout).maps[0].findings.map(({ rule, line, column }) => ({ rule, line, column })), [{ rule: 'clock-unavailable', line: 2, column: 8 }]);
    assert.equal((await readdir(folder)).includes('maps'), false);
  });

  it('gives each map of the JSON object the check of its file with --check, writes nothing, and exits 1 for a stale or missing file', async () => {
    const folder = await writeMapFolder();
    const file = join(folder, 'maps', 'flow.flow-map.md');
    const flowResult = await mapLibrary({ script: join(folder, 'flow.js'), scenarios: join(folder, 'flow.scenarios.js') });
    /** @param {string[]} args */
    const runCheck = (args) => {
      const { status, stdout, stderr } = runCommand(args, folder);
      const { ok, maps } = JSON.parse(stdout);
      return { status, stderr, ok, checks: maps.map(({ script, file: mapFile, check }) => ({ script, file: mapFile, check })) };
    };
    const missingRun = runCheck(['map', 'flow.js', '--check', '--json']);

    assert.deepEqual(missingRun, { status: 1, stderr: '', ok: false, checks: [{ script: 'flow.js', file: 'maps/flow.flow-map.md', check: 'missing' }] });
    assert.equal((await readdir(folder)).includes('maps'), false);
    await mkdir(join(folder, 'maps'));
    await writeFile(file, 'old');
    assert.deepEqual(runCheck(['map', 'flow.js', '--check', '--json']), { status: 1, stderr: '', ok: false, checks: [{ script: 'flow.js', file: 'maps/flow.flow-map.md', check: 'stale' }] });
    assert.equal(await readFile(file, 'utf8'), 'old');
    await writeFile(file, await formatExpectedFlowMap(folder));
    assert.deepEqual(runCheck(['map', 'flow.js', '--check', '--json']), { status: 0, stderr: '', ok: true, checks: [{ script: 'flow.js', file: 'maps/flow.flow-map.md', check: 'fresh' }] });
    assert.deepEqual(JSON.parse(runCommand(['map', 'flow.js', '--check', '--json'], folder).stdout).maps[0].graph, flowResult.graph);
    assert.deepEqual(runCheck(['map', '--check', '--json']), {
      status: 1,
      stderr: '',
      ok: false,
      checks: [
        { script: 'gap.js', file: 'maps/gap.flow-map.md', check: null },
        { script: 'flow.js', file: 'maps/flow.flow-map.md', check: 'fresh' },
      ],
    });
    assert.deepEqual(await readdir(join(folder, 'maps')), ['flow.flow-map.md']);
  });

  it('refuses a flow map file that names the config file the command read, by any spelling, and keeps its bytes', async () => {
    const folder = await writeMapFolder();
    const configText = CONFIG.replace('maps/flow.flow-map.md', 'dwfb.config.js');
    const linkConfigText = "export default { workflows: [{ entry: '../flow.entry.js', out: '../flow.js', scenarios: '../flow.scenarios.js', map: '../linked/dwfb.config.js' }] };\n";
    await mkdir(join(folder, 'conf'));
    await symlink(join(folder, 'conf'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'conf', 'dwfb.config.js'), linkConfigText);
    const cases = [
      [['map', 'flow.js', '--out', 'dwfb.config.js'], 'dwfb map: The flow map file dwfb.config.js names the config file dwfb.config.js, which the write would replace.\n'],
      [['map', 'flow.js', '--out', 'dwfb.config.js', '--check', '--json'], 'dwfb map: The flow map file dwfb.config.js names the config file dwfb.config.js, which the write would replace.\n'],
      [['map', '--config', 'conf/dwfb.config.js'], 'dwfb map: The flow map file linked/dwfb.config.js names the config file conf/dwfb.config.js, which the write would replace.\n'],
      [['map', 'flow.js', '--config', 'conf/dwfb.config.js', '--out', 'linked/dwfb.config.js'], 'dwfb map: The flow map file linked/dwfb.config.js names the config file conf/dwfb.config.js, which the write would replace.\n'],
    ];

    for (const [args, stderr] of cases) assert.deepEqual(runCommand(args, folder), { status: 2, stdout: '', stderr }, args.join(' '));
    // A named scenarios file reads no config file, so the command refuses the config file as a file it did not write.
    assert.deepEqual(runCommand(['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'conf/dwfb.config.js'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb map: The flow map file conf/dwfb.config.js exists and is no flow map that dwfb map wrote, so remove the file or name another one.\n',
    });
    await writeFile(join(folder, 'dwfb.config.js'), configText);
    assert.deepEqual(runCommand(['map'], folder), { status: 2, stdout: '', stderr: 'dwfb map: Workflow 3 of the config file dwfb.config.js writes the map dwfb.config.js, which names the config file.\n' });
    assert.equal(await readFile(join(folder, 'dwfb.config.js'), 'utf8'), configText);
    assert.equal(await readFile(join(folder, 'conf', 'dwfb.config.js'), 'utf8'), linkConfigText);
    assert.equal((await readdir(folder)).includes('maps'), false);
  });

  it('prints each usage error to stderr and exits 2', async () => {
    const folder = await writeMapFolder();
    const emptyFolder = await makeTemporaryFolder();
    await writeFile(join(emptyFolder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(emptyFolder, 'dwfb.config.js'), "export default { workflows: [{ entry: 'a.js', out: 'a.out.js' }] };\n");
    const cases = [
      [folder, ['map', 'flow.js', 'gap.js'], /^dwfb map: Name one workflow script\.\n\nUsage: dwfb map /],
      [folder, ['map', ''], /^dwfb map: Name one workflow script\.\n/],
      [folder, ['map', 'flow.js', '--scenarios', ''], /^dwfb map: Name the scenarios file with --scenarios <file>\.\n/],
      [folder, ['map', 'flow.js', '--out', ''], /^dwfb map: Name the flow map file with --out <file>\.\n/],
      [folder, ['map', 'flow.js', '--config', ''], /^dwfb map: Name the config file with --config <path>\.\n/],
      [folder, ['map', 'flow.js', '--out', 'maps/'], /^dwfb map: The out path maps\/ names a folder, so name a file with --out <file>\.\n/],
      [folder, ['map', 'flow.js', '--out', 'maps/', '--json'], /^dwfb map: The out path maps\/ names a folder, so name a file with --out <file>\.\n/],
      [folder, ['map', ...FLOW_SCENARIOS_ARGS], /^dwfb map: Name the script that --scenarios maps\.\n/],
      [folder, ['map', '--out', 'x.md'], /^dwfb map: Name the script whose flow map --out writes\.\n/],
      [folder, ['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--config', 'dwfb.config.js'], /^dwfb map: Name --scenarios or --config, not both, since a named scenarios file needs no config file\.\n/],
      [folder, ['map', 'flow.js', '--verbose'], /^dwfb map: Unknown option '--verbose'/],
      [folder, ['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--check'], /^dwfb map: Name the flow map file that --check compares with --out <file>, since a named scenarios file reads no config file\.\n$/],
      [folder, ['map', 'plain.js', '--check'], /^dwfb map: Name the flow map file that --check compares with --out <file>, since no map of the config file names one\.\n$/],
      [folder, ['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', './flow.js'], /^dwfb map: The flow map file \.\/flow\.js names the script flow\.js, which the flow map would replace\.\n$/],
      // The real path of FLOW.js keeps that spelling where file names keep letter case, and is flow.js on Windows.
      [folder, ['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'FLOW.js'], /^dwfb map: The flow map file FLOW\.js names the script flow\.js( where file names ignore letter case)?, which the flow map would replace\.\n$/],
      [folder, ['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'flow.scenarios.js'], /^dwfb map: The flow map file flow\.scenarios\.js names the scenarios file flow\.scenarios\.js, which the flow map would replace\.\n$/],
      [folder, ['map', 'flow.js', '--out', 'flow.entry.js'], /^dwfb map: The flow map file flow\.entry\.js names the entry flow\.entry\.js, which the flow map would replace\.\n$/],
      [folder, ['map', 'flow.js', '--scenarios', 'missing.js'], /^dwfb map: The scenarios file missing\.js does not exist/],
      [emptyFolder, ['map'], /^dwfb map: The config file dwfb\.config\.js has no workflow with map, so give a workflow map, or name a script\.\n$/],
      [await makeTemporaryFolder(), ['map'], /^dwfb map: No config file dwfb\.config\.js or dwfb\.config\.mjs exists here, so name a script, or name a config file with --config <path>\.\n$/],
    ];

    for (const [cwd, args, message] of cases) {
      const { status, stdout, stderr } = runCommand(args, cwd);
      assert.deepEqual({ status, stdout }, { status: 2, stdout: '' }, args.join(' '));
      assert.match(stderr, message, args.join(' '));
    }
    assert.equal((await readdir(folder)).includes('maps'), false);
  });

  it('refuses a flow map file that names a source the entry reaches, of the config workflow or of the banner, and writes nothing', async () => {
    const folder = await writeMapFolder();
    const banner = `// Built by dynamic-workflow-bundler from flow.entry.js. Edit the source, not this file.\n`;
    await writeFile(join(folder, 'flow.entry.js'), "export const meta = { name: 'flow', description: 'd' };\nimport { prompt } from './prompt.js';\nawait agent(prompt, { label: 'work' });\n");
    await writeFile(join(folder, 'prompt.js'), "export const prompt = 'Work.';\n");
    await writeFile(join(folder, 'banner.js'), FLOW_SCRIPT.replace('\n', `\n${banner}`));
    const message = 'dwfb map: The flow map file prompt.js names the source prompt.js of the entry flow.entry.js, which the flow map would replace.\n';

    assert.deepEqual(runCommand(['map', 'flow.js', '--out', 'prompt.js'], folder), { status: 2, stdout: '', stderr: message });
    assert.deepEqual(runCommand(['map', 'banner.js', ...FLOW_SCENARIOS_ARGS, '--out', 'prompt.js'], folder), { status: 2, stdout: '', stderr: message });
    assert.deepEqual(runCommand(['map', 'banner.js', ...FLOW_SCENARIOS_ARGS, '--out', 'flow.entry.js'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb map: The flow map file flow.entry.js names the entry flow.entry.js, which the flow map would replace.\n',
    });
    assert.equal(await readFile(join(folder, 'prompt.js'), 'utf8'), "export const prompt = 'Work.';\n");
  });

  it('refuses a config map that names a source the entry of a workflow with no map reaches, and writes nothing', async () => {
    const folder = await writeMapFolder();
    await writeFile(join(folder, 'dwfb.config.js'), CONFIG.replace('maps/flow.flow-map.md', 'prompt.js'));
    await writeFile(join(folder, 'plain.entry.js'), "export const meta = { name: 'plain', description: 'd' };\nimport { prompt } from './prompt.js';\nawait agent(prompt, { label: 'work' });\n");
    await writeFile(join(folder, 'prompt.js'), "export const prompt = 'Work.';\n");
    const stderr = 'dwfb map: The flow map file prompt.js names the source prompt.js of the entry plain.entry.js, which the flow map would replace.\n';

    for (const args of [['map'], ['map', 'flow.js'], ['map', 'flow.js', '--check']]) assert.deepEqual(runCommand(args, folder), { status: 2, stdout: '', stderr }, args.join(' '));
    assert.equal(await readFile(join(folder, 'prompt.js'), 'utf8'), "export const prompt = 'Work.';\n");
    assert.equal((await readdir(folder)).includes('maps'), false);
  });

  it('maps a script whose banner names an entry that is a folder, refuses a flow map file at that folder, and names a script it cannot read', async () => {
    const folder = await writeMapFolder();
    const banner = `// Built by dynamic-workflow-bundler from entries. Edit the source, not this file.\n`;
    await mkdir(join(folder, 'entries'));
    await writeFile(join(folder, 'banner.js'), FLOW_SCRIPT.replace('\n', `\n${banner}`));
    await writeSizedFile(join(folder, 'large.js'), READ_BYTE_LIMIT + 1);
    const largeRun = runCommand(['map', 'large.js', ...FLOW_SCENARIOS_ARGS, '--out', 'large.md'], folder);

    assert.deepEqual(runCommand(['map', 'banner.js', ...FLOW_SCENARIOS_ARGS, '--out', 'banner.md'], folder), { status: 0, stdout: 'Wrote banner.md.\n', stderr: '' });
    assert.deepEqual(runCommand(['map', 'banner.js', ...FLOW_SCENARIOS_ARGS, '--out', 'entries'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb map: The flow map file entries names the entry entries, which the flow map would replace.\n',
    });
    assert.deepEqual(runCommand(['map', 'missing.js', ...FLOW_SCENARIOS_ARGS, '--out', 'missing.md'], folder), { status: 2, stdout: '', stderr: 'dwfb map: The script file missing.js does not exist.\n' });
    assert.deepEqual({ status: largeRun.status, stderr: largeRun.stderr }, { status: 1, stderr: '' });
    assert.match(largeRun.stdout, /^large\.js:1:1 script-too-large /);
    assert.deepEqual((await readdir(folder)).filter((name) => name.endsWith('.md')), ['banner.md']);
  });

  it('names two flow map files of the config file that name one file through a link, and writes nothing', async () => {
    const folder = await writeMapFolder();
    await mkdir(join(folder, 'maps'));
    await symlink(join(folder, 'maps'), join(folder, 'linked'), 'junction');
    await writeFile(join(folder, 'dwfb.config.js'), CONFIG.replace('maps/flow.flow-map.md', 'linked/gap.flow-map.md'));
    const { status, stdout, stderr } = runCommand(['map'], folder);

    assert.deepEqual({ status, stdout }, { status: 2, stdout: '' });
    assert.equal(stderr, 'dwfb map: The flow map file linked/gap.flow-map.md names the flow map file maps/gap.flow-map.md of the script gap.js, which the flow map would replace.\n');
    assert.deepEqual(await readdir(join(folder, 'maps')), []);
  });

  it('refuses an out that names the map of another config workflow, and writes the map of its own workflow', async () => {
    const folder = await writeMapFolder();
    await mkdir(join(folder, 'maps'));
    await writeFile(join(folder, 'maps', 'gap.flow-map.md'), 'keep\n');

    assert.deepEqual(runCommand(['map', 'flow.js', '--out', 'maps/gap.flow-map.md'], folder), {
      status: 2,
      stdout: '',
      stderr: 'dwfb map: The flow map file maps/gap.flow-map.md names the flow map file maps/gap.flow-map.md of the script gap.js, which the flow map would replace.\n',
    });
    assert.equal(await readFile(join(folder, 'maps', 'gap.flow-map.md'), 'utf8'), 'keep\n');
    assert.deepEqual(runCommand(['map', 'flow.js', '--out', 'maps/flow.flow-map.md'], folder), { status: 0, stdout: 'Wrote maps/flow.flow-map.md.\n', stderr: '' });
  });

  it('refuses a flow map path that names a folder or is inside a file before it writes any flow map', async () => {
    const folder = await writeMapFolder();
    await writeFile(join(folder, 'gap.scenarios.js'), FLOW_SCENARIOS);
    await writeFile(join(folder, 'gap.js'), FLOW_SCRIPT);
    await mkdir(join(folder, 'maps', 'flow.flow-map.md'), { recursive: true });
    const cases = [
      [['map'], 'dwfb map: The flow map path maps/flow.flow-map.md is not a file.\n'],
      [['map', '--check'], 'dwfb map: The flow map path maps/flow.flow-map.md is not a file.\n'],
      [['map', '--check', '--json'], 'dwfb map: The flow map path maps/flow.flow-map.md is not a file.\n'],
      [['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'maps'], 'dwfb map: The flow map path maps is not a file.\n'],
      [['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'flow.scenarios.js/deeper/flow.md'], 'dwfb map: The flow map path flow.scenarios.js/deeper/flow.md is inside a file.\n'],
    ];

    for (const [args, stderr] of cases) assert.deepEqual(runCommand(args, folder), { status: 2, stdout: '', stderr }, args.join(' '));
    // --json with no --check reads and writes no flow map file, so it skips the checks of the flow map files on disk.
    for (const args of [['map', '--json'], ['map', 'flow.js', ...FLOW_SCENARIOS_ARGS, '--out', 'maps', '--json']]) {
      const { status, stdout, stderr } = runCommand(args, folder);
      assert.deepEqual({ status, stderr, files: JSON.parse(stdout).maps.map(({ file }) => file) }, { status: 0, stderr: '', files: args.length === 2 ? ['maps/gap.flow-map.md', 'maps/flow.flow-map.md'] : ['maps'] }, args.join(' '));
    }
    assert.deepEqual(await readdir(join(folder, 'maps')), ['flow.flow-map.md']);
  });

  it('refuses two flow map files of which one is inside the other, also through a link, and writes neither', async () => {
    const folder = await writeMapFolder();
    await mkdir(join(folder, 'maps'));
    await symlink(join(folder, 'maps'), join(folder, 'linked'), 'junction');
    const cases = [
      ['maps/review', 'maps/review/b.md', ''],
      ['maps/review/b.md', 'maps/review', ''],
      ['maps/review', 'linked/Review/b.md', ' where file names ignore letter case'],
    ];

    for (const [gapMap, flowMap, caseNote] of cases) {
      await writeFile(join(folder, 'dwfb.config.js'), CONFIG.replace('maps/gap.flow-map.md', gapMap).replace('maps/flow.flow-map.md', flowMap));
      assert.deepEqual(
        runCommand(['map'], folder),
        {
          status: 2,
          stdout: '',
          stderr: `dwfb map: The flow map file ${flowMap} and the flow map file ${gapMap} of the script gap.js cannot both exist, since the path of one is inside the other${caseNote}.\n`,
        },
        flowMap,
      );
    }
    assert.deepEqual(await readdir(join(folder, 'maps')), []);
  });

  it('gives the title and the graph of the text it read first when the script is saved during a simulation', async () => {
    const folder = await writeMapFolder();
    await writeFile(join(folder, 'saving.scenarios.js'), formatSavingScenarios('flow'));

    const { status, stdout, stderr } = runCommand(['map', 'flow.js', '--scenarios', 'saving.scenarios.js'], folder);

    assert.match(await readFile(join(folder, 'flow.js'), 'utf8'), /name: 'later'/);
    assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
    assert.match(stdout, /^# flow flow map\n[^]*\["work"\]/);
    assert.doesNotMatch(stdout, /audit/);
  });

  it('writes every flow map and exits 0 when the reader of stdout closes the pipe', async () => {
    const folder = await makeTemporaryFolder();
    const names = ['a', 'b', 'c'];
    const workflows = names.map((name) => ({ entry: `${name}.entry.js`, out: `${name}.js`, scenarios: 'flow.scenarios.js', map: `maps/${name}.md` }));
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    await writeFile(join(folder, 'dwfb.config.js'), `export default ${JSON.stringify({ workflows })};\n`);
    await writeFile(join(folder, 'flow.scenarios.js'), FLOW_SCENARIOS);
    for (const name of names) await writeFile(join(folder, `${name}.js`), FLOW_SCRIPT);

    assert.deepEqual(await runCommandWithClosedPipe(['map'], folder, 'stdout'), { status: 0, openText: '' });
    assert.deepEqual((await readdir(join(folder, 'maps'))).sort(), ['a.md', 'b.md', 'c.md']);
  });

  it('exits 2 for a usage error when the reader of stderr closes the pipe', async () => {
    assert.deepEqual(await runCommandWithClosedPipe(['map', '--unknown'], await makeTemporaryFolder(), 'stderr'), { status: 2, openText: '' });
  });

  it('names each flow map written before a failed write, and exits 2', async (context) => {
    if (process.getuid?.() === 0) return context.skip('root writes every folder');
    const folder = await writeMapFolder();
    await writeFile(join(folder, 'gap.scenarios.js'), FLOW_SCENARIOS);
    await writeFile(join(folder, 'gap.js'), FLOW_SCRIPT);
    await writeFile(join(folder, 'dwfb.config.js'), CONFIG.replace('maps/flow.flow-map.md', 'locked/flow.flow-map.md'));
    await mkdir(join(folder, 'locked'));
    await writeFile(join(folder, 'locked', 'flow.flow-map.md'), OLD_FLOW_MAP);
    // Windows refuses a rename over a read-only file, and POSIX refuses to create a file in a folder with no write permission.
    const lockedPath = process.platform === 'win32' ? join(folder, 'locked', 'flow.flow-map.md') : join(folder, 'locked');
    const cause = process.platform === 'win32' ? '(rename EPERM)' : '(open EACCES)';
    await chmod(lockedPath, process.platform === 'win32' ? 0o444 : 0o555);

    try {
      assert.deepEqual(runCommand(['map'], folder), {
        status: 2,
        stdout: 'Wrote maps/gap.flow-map.md.\n',
        stderr: `dwfb map: Could not read or write locked/flow.flow-map.md ${cause}. Wrote maps/gap.flow-map.md before the failure.\n`,
      });
      assert.equal(await readFile(join(folder, 'maps', 'gap.flow-map.md'), 'utf8'), await formatExpectedFlowMap(folder));
      assert.equal(await readFile(join(folder, 'locked', 'flow.flow-map.md'), 'utf8'), OLD_FLOW_MAP);
    } finally {
      await chmod(lockedPath, process.platform === 'win32' ? 0o644 : 0o755);
    }
  });

  it('names the workflow of a scenarios file that does not load, and maps nothing before a later workflow fails', async () => {
    const folder = await writeMapFolder();
    await writeFile(join(folder, 'flow.scenarios.js'), 'export default [{ name: 1 }];\n');
    await writeFile(join(folder, 'gap.scenarios.js'), FLOW_SCENARIOS);
    await writeFile(join(folder, 'gap.js'), FLOW_SCRIPT);
    const { status, stdout, stderr } = runCommand(['map'], folder);

    assert.deepEqual({ status, stdout }, { status: 2, stdout: '' });
    assert.match(stderr, /^dwfb map: The scenarios of the workflow whose entry is flow\.entry\.js cannot load\. /);
    assert.equal((await readdir(folder)).includes('maps'), false);
  });

  it('writes the flow map that docs/map.md shows, for the example script of docs/simulate.md', async () => {
    const doc = await readFile(MAP_DOC, 'utf8');
    const exampleFiles = [...(await readFile(SIMULATE_DOC, 'utf8')).matchAll(DOC_FILE_PATTERN), ...doc.matchAll(DOC_FILE_PATTERN)].map((match) => match.groups);
    const run = DOC_RUN_PATTERN.exec(doc)?.groups;
    const mapFile = DOC_MAP_FILE_PATTERN.exec(doc)?.groups;
    const folder = await makeTemporaryFolder();

    assert.deepEqual(exampleFiles.map(({ path }) => path), [...SIMULATE_DOC_FILES, 'workflows/review/scenarios.js']);
    assert.ok(run !== undefined, 'docs/map.md shows no $ dwfb map command');
    assert.ok(mapFile !== undefined, 'docs/map.md shows no flow map file');
    await writeFile(join(folder, 'package.json'), '{ "type": "module" }\n');
    for (const { path, code } of exampleFiles) {
      await mkdir(join(folder, dirname(path)), { recursive: true });
      await writeFile(join(folder, path), code);
    }
    assert.deepEqual(runCommand(run.args.split(' '), folder), { status: 0, stdout: run.output, stderr: '' });
    assert.equal(await readFile(join(folder, mapFile.path), 'utf8'), mapFile.text);
  });

  it('prints its usage for map --help, and the main usage lists it', () => {
    const { status, stdout } = runCommand(['map', '--help']);

    assert.equal(status, 0);
    assert.match(stdout, /^Usage: dwfb map \[<script>\] \[--scenarios <file>\] \[--out <file>\] \[options\]\n[^]*\n {2}--out <file> {9}Write the flow map to this file\.\n {23}An existing file must be a flow map that dwfb map wrote\.\n/);
    assert.match(stdout, /\n\nA scenario is mapped only when its script follows these rules\. Each agent\(\) call has a label\.[^]*the first \$\{\.\.\.\} of a label string[^]*one item of a pipeline\(\)\.\n\nOptions:\n/);
    assert.match(runCommand(['--help']).stdout, /\n {2}map \[<script>\] \[--scenarios <file>\] \[--out <file>\]\n {35}Run a workflow script against each scenario/);
  });
});
