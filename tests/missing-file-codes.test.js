import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { MISSING_FILE_CODES } from '../src/missing-file-codes.js';

const folder = await mkdtemp(join(tmpdir(), 'dwfb-missing-file-codes-'));
after(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('MISSING_FILE_CODES', () => {
  it('holds the code of a read of a missing file in a folder and of a path inside a file', async () => {
    await writeFile(join(folder, 'notes.txt'), 'notes\n');

    for (const path of [join(folder, 'absent.txt'), join(folder, 'notes.txt', 'absent.txt')]) {
      await assert.rejects(readFile(path), (error) => MISSING_FILE_CODES.has(error.code), path);
    }
  });
});
