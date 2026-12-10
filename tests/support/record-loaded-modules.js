import { writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// A process preloads this file with `--import`. At exit it writes the URL of each module it loaded after this
// file, one per line, to the file that the environment variable RECORD_LOADED_MODULES_FILE names.
const loadedUrls = [];

registerHooks({
  load(url, context, nextLoad) {
    loadedUrls.push(url);
    return nextLoad(url, context);
  },
});

process.on('exit', () => {
  writeFileSync(process.env.RECORD_LOADED_MODULES_FILE, loadedUrls.map((url) => `${url}\n`).join(''));
});
