// Check 2: the rotators in headless Chrome, with the real Web Audio graph and
// the real OrbitControls camera.
//
//   node browser-check.mjs <hoast360 checkout> <old HoastRotator.js> <new HoastRotator.js> [results dir]
//
// Bundles lib/browser-page.mjs with the two rotator files, using the
// checkout's own webpack and node_modules (three.js, videojs-xr, jshlib,
// numeric), opens a blank page with a 1280 x 720 canvas in headless Chrome
// (Playwright), runs the cases in lib/browser-page.mjs, prints a table and
// writes browser-cases.tsv.
//
// Chrome: uses an installed Google Chrome if there is one, otherwise
// Playwright's own Chromium (npx playwright-core install chromium).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [checkoutArg, oldArg, newArg, outArg] = process.argv.slice(2);
if (!checkoutArg || !oldArg || !newArg) {
    console.error('usage: node browser-check.mjs <hoast360 checkout> <old HoastRotator.js> <new HoastRotator.js> [results dir]');
    process.exit(2);
}
const checkout = path.resolve(checkoutArg), oldFile = path.resolve(oldArg), newFile = path.resolve(newArg);
const OUT = path.resolve(outArg || path.join(HERE, 'results'));
for (const f of [path.join(checkout, 'node_modules'), oldFile, newFile])
    if (!fs.existsSync(f)) { console.error('not found: ' + f + (f.endsWith('node_modules') ? " (run 'npm install' in the checkout)" : '')); process.exit(2); }

let chromium;
try {
    ({ chromium } = await import('playwright-core'));
} catch (e) {
    console.error("playwright-core not found: run 'npm install' in the root of the ambisonic-box repository, or 'npm install --no-save playwright-core' in " + HERE);
    process.exit(2);
}

// ------------------------------------------------------------ bundle
async function bundle() {
    const webpack = createRequire(path.join(checkout, 'package.json'))('webpack');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studies/rotator-'));
    try {
        const entry = path.join(dir, 'entry.mjs');
        fs.writeFileSync(entry,
            'import OldRotator from ' + JSON.stringify(oldFile) + ';\n' +
            'import NewRotator from ' + JSON.stringify(newFile) + ';\n' +
            'import { install } from ' + JSON.stringify(path.join(HERE, 'lib', 'browser-page.mjs')) + ';\n' +
            'install(OldRotator, NewRotator);\n');
        const config = {
            mode: 'development',
            devtool: false,
            context: dir,
            entry,
            output: { path: dir, filename: 'bundle.js' },
            resolve: { modules: [path.join(checkout, 'node_modules'), 'node_modules'] },
            performance: { hints: false },
            infrastructureLogging: { level: 'error' },
        };
        const stats = await new Promise((resolve, reject) => webpack(config, (err, s) => (err ? reject(err) : resolve(s))));
        if (stats.hasErrors()) throw new Error(stats.toString({ all: false, errors: true }));
        return { code: fs.readFileSync(path.join(dir, 'bundle.js'), 'utf8'), webpackVersion: webpack.version };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
const { code, webpackVersion } = await bundle();

// ------------------------------------------------------------ run in Chrome
const args = ['--mute-audio'];
let browser;
try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args });
} catch (e) {
    browser = await chromium.launch({ headless: true, args });
}
let results;
try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 760 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent('<!doctype html><meta charset="utf-8"><canvas width="1280" height="720" style="display:block;width:1280px;height:720px"></canvas>');
    await page.addScriptTag({ content: code });
    if (errors.length) throw new Error(errors.join('\n'));
    results = await page.evaluate(() => window.ROTATOR_TEST.run());
    console.log('Chrome ' + browser.version() + ', webpack ' + webpackVersion);
} finally {
    await browser.close();
}

// ------------------------------------------------------------ report
const f = (x, d = 2) => (Math.abs(x) < 0.5 * Math.pow(10, -d) ? 0 : x).toFixed(d);
const ae = (a) => 'az ' + f(a[0]) + ' el ' + f(a[1]);
const rows = [['case', 'path', 'view', 'source_in_picture', 'seen', 'old_heard', 'old_err_deg', 'new_heard', 'new_err_deg'].join('\t')];
for (const r of results) {
    const v = r.path === 'window' ? ae(r.viewDir) : 'yaw ' + f(r.viewDir[0]) + ' pitch ' + f(r.viewDir[1]) + ' roll ' + f(r.viewDir[2]);
    rows.push([r.id, r.path, v, ae(r.source), ae(r.seen), ae(r.old.heard), f(r.old.errDeg), ae(r.new.heard), f(r.new.errDeg)].join('\t'));
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'browser-cases.tsv'), rows.join('\n') + '\n');

console.log('');
console.log('Directions in the head frame: az positive left, el positive up, degrees.');
for (const r of results) {
    console.log('');
    console.log(r.id + ': ' + r.label);
    console.log('  seen at      ' + ae(r.seen));
    console.log('  old rotator  ' + ae(r.old.heard) + '   error ' + f(r.old.errDeg));
    console.log('  new rotator  ' + ae(r.new.heard) + '   error ' + f(r.new.errDeg));
}
const resid = Math.max(...results.flatMap((r) => [r.old.residual, r.new.residual]));
console.log('');
console.log('Every output is a 3rd-order plane wave: largest residual over all 16 channels ' + resid.toExponential(1) + ' (0 = exact).');
console.log('Wrote browser-cases.tsv in ' + OUT);
