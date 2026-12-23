/**
 * Packs the package, installs the tarball into a temporary project, and checks that every
 * published entry point works the way a consumer would load it:
 *   - require() of seaport-data-js, /tools and /geojson                  (CommonJS)
 *   - import of seaport-data-js, /tools and /geojson                     (ESM)
 *   - browser/seaport-data.min.js in a browser-like global scope         (UMD, no Node globals)
 * It also checks the tarball contains only the expected top-level paths, and builds the release
 * data bundle and verifies its checksums.
 *
 * Usage: npm run test:package   (runs the build first)
 */
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (args, cwd) => execFileSync(npm, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'seaport-smoke-'));
try {
    // 1. Build (what prepack does on publish), pack, and check the file list.
    //    The build runs separately because its log output would corrupt `npm pack --json`.
    execFileSync(npm, ['run', 'build'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
    const [packInfo] = JSON.parse(run(['pack', '--json', '--ignore-scripts', '--pack-destination', work], root));
    const allowedTop = new Set(['lib', 'esm', 'browser', 'types', 'LICENSE', 'README.md', 'CHANGELOG.md', 'package.json']);
    const unexpected = packInfo.files.map(f => f.path).filter(p => !allowedTop.has(p.split('/')[0]));
    assert.deepEqual(unexpected, [], `Unexpected files in tarball: ${unexpected.join(', ')}`);
    for (const required of ['lib/index.js', 'lib/tools.js', 'lib/geojson.js', 'esm/geojson.js', 'esm/index.js', 'esm/tools.js', 'esm/package.json',
        'browser/seaport-data.min.js', 'types/index.d.ts', 'types/tools.d.ts', 'esm/index.d.ts']) {
        assert.ok(packInfo.files.some(f => f.path === required), `Missing from tarball: ${required}`);
    }
    console.log(`packed ${packInfo.filename}: ${packInfo.files.length} files, ${(packInfo.size / 1024).toFixed(0)} KiB`);

    // 2. Install into a scratch consumer project.
    const consumer = path.join(work, 'consumer');
    fs.mkdirSync(consumer);
    fs.writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
    run(['install', '--no-audit', '--no-fund', '--ignore-scripts', path.join(work, packInfo.filename)], consumer);

    // 3. CommonJS.
    fs.writeFileSync(path.join(consumer, 'cjs.cjs'), `
        const assert = require('node:assert/strict');
        const ports = require('seaport-data-js');
        const { portTools } = require('seaport-data-js/tools');
        const { portsToGeoJSON } = require('seaport-data-js/geojson');
        (async () => {
            const fc = portsToGeoJSON(await ports.getPortByLocode('SGKEP'));
            assert.equal(fc.features[0].geometry.type, 'Point');
            assert.equal((await ports.getPortByLocode('SGKEP'))[0].locode, 'SGKEP');
            assert.equal((await ports.getDataInfo()).library_version, require('seaport-data-js/package.json').version);
            assert.ok(portTools.length > 0);
            console.log('cjs ok');
        })().catch(e => { console.error(e); process.exit(1); });
    `);
    process.stdout.write(execFileSync(process.execPath, ['cjs.cjs'], { cwd: consumer, encoding: 'utf8' }));

    // 4. ESM.
    fs.writeFileSync(path.join(consumer, 'esm.mjs'), `
        import assert from 'node:assert/strict';
        import { getPortByLocode, getPortCount } from 'seaport-data-js';
        import { portTools } from 'seaport-data-js/tools';
        import { portsToGeoJSON } from 'seaport-data-js/geojson';
        assert.equal(portsToGeoJSON(await getPortByLocode('NLRTM')).type, 'FeatureCollection');
        assert.equal((await getPortByLocode('NLRTM'))[0].locode, 'NLRTM');
        assert.ok((await getPortCount()) > 3000);
        assert.ok(portTools.length > 0);
        console.log('esm ok');
    `);
    process.stdout.write(execFileSync(process.execPath, ['esm.mjs'], { cwd: consumer, encoding: 'utf8' }));

    // 5. Release data bundle: unpack it and check every file against SHA256SUMS.
    run(['run', 'build:bundle', '--', work], root);
    const bundleName = `seaport-data-${require('../package.json').version}`;
    const unpacked = path.join(work, 'unpacked');
    fs.mkdirSync(unpacked);
    execFileSync('tar', ['-xzf', path.join(work, `${bundleName}.tar.gz`), '-C', unpacked]);
    const bundleDir = path.join(unpacked, bundleName);
    const sums = fs.readFileSync(path.join(bundleDir, 'SHA256SUMS'), 'utf8').trim().split('\n').map(line => line.split('  '));
    assert.deepEqual(sums.map(([, file]) => file).sort(),
        ['conformance/cases.json', 'metadata.json', 'port.schema.json', 'ports.json', 'tools.json']);
    for (const [expected, file] of sums) {
        const actual = createHash('sha256').update(fs.readFileSync(path.join(bundleDir, file))).digest('hex');
        assert.equal(actual, expected, `Checksum mismatch in data bundle: ${file}`);
    }
    const bundleMeta = JSON.parse(fs.readFileSync(path.join(bundleDir, 'metadata.json'), 'utf8'));
    assert.equal(bundleMeta.data_sha256, sums.find(([, file]) => file === 'ports.json')[0]);
    console.log('data bundle ok');

    // 6. UMD in a browser-like global scope (no require/module/process).
    const umd = fs.readFileSync(path.join(consumer, 'node_modules/seaport-data-js/browser/seaport-data.min.js'), 'utf8');
    const context = { atob, TextDecoder, Uint8Array, DecompressionStream };
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(umd, context);
    context.SeaportData.getPortByLocode('SGKEP').then(results => {
        assert.equal(results[0].locode, 'SGKEP');
        console.log('umd ok');
        fs.rmSync(work, { recursive: true, force: true });
    }).catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
} catch (error) {
    fs.rmSync(work, { recursive: true, force: true });
    throw error;
}
