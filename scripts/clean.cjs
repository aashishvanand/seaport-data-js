// Removes generated build output so every build starts from a clean slate.
const fs = require('node:fs');
const path = require('node:path');

for (const dir of ['lib', 'esm', 'browser', 'types', '.tsbuild', '.tsbuild-esm']) {
    fs.rmSync(path.join(__dirname, '..', dir), { recursive: true, force: true });
}
