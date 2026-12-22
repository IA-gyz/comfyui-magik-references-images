// Runs every frontend test file in its own node process, so module-level
// singletons (the queue hook, the extension registry) start fresh per file.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const files = ['core.test.mjs', 'queue.test.mjs', 'extension.test.mjs', 'viewer.test.mjs'];

let failed = 0;
for (const file of files) {
    console.log(`--- ${file} ---`);
    const result = spawnSync(process.execPath, ['--import', path.join(here, 'stub-import.mjs'), path.join(here, file)],
        { stdio: 'inherit' });
    if (result.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
