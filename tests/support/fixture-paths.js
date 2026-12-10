import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
export const MODULES_ENTRY = join(FIXTURES, 'modules', 'entry.js');
export const CONFIG_FIXTURES = join(FIXTURES, 'config');
