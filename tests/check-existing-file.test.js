import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkExistingFile } from '../src/check-existing-file.js';
import { READ_BYTE_LIMIT } from '../src/read-byte-limit.js';

const REFUSAL = 'The out file is no file the command wrote';
const isWrittenText = (text) => text.startsWith('written');

const folder = await mkdtemp(join(tmpdir(), 'dwfb-check-existing-file-'));
after(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('checkExistingFile', () => {
  it('accepts a missing file and a file whose text the predicate accepts', async () => {
    await writeFile(join(folder, 'written.js'), 'written text');

    await checkExistingFile(join(folder, 'missing.js'), isWrittenText, REFUSAL);
    await checkExistingFile(join(folder, 'missing', 'deeper.js'), isWrittenText, REFUSAL);
    await checkExistingFile(join(folder, 'written.js'), isWrittenText, REFUSAL);
  });

  it('rejects a file whose text the predicate refuses with the refusal, and keeps its text', async () => {
    await writeFile(join(folder, 'other.js'), 'other text');

    await assert.rejects(checkExistingFile(join(folder, 'other.js'), isWrittenText, REFUSAL), { name: 'UsageError', message: REFUSAL });
    assert.equal(await readFile(join(folder, 'other.js'), 'utf8'), 'other text');
  });

  it('rejects a file larger than READ_BYTE_LIMIT unread, though its text starts as the predicate accepts', async () => {
    const file = join(folder, 'large.js');
    await writeFile(file, `written${' '.repeat(READ_BYTE_LIMIT)}`);

    await assert.rejects(
      checkExistingFile(file, () => assert.fail('the predicate reads a file larger than READ_BYTE_LIMIT'), REFUSAL),
      { name: 'UsageError', message: REFUSAL },
    );
  });

  it('rethrows a stat failure other than a missing file', async () => {
    await assert.rejects(checkExistingFile(join(folder, 'a\0.js'), isWrittenText, REFUSAL), (error) => {
      assert.equal(error.code, 'ERR_INVALID_ARG_VALUE');
      assert.notEqual(error.name, 'UsageError');
      return true;
    });
  });
});
