// Module hooks so that the player's own files load unmodified in Node, with
// their dependencies taken from a hoast360 checkout's node_modules (after
// `npm install` there), wherever the two HoastRotator.js files live.
//
// - 'three' resolves to the ES module build named in three's package.json
//   ("module" field), the file webpack bundles into the player.
// - 'numeric' and 'spherical-harmonic-transform' are CommonJS. The player's
//   `import * as x from '...'` relies on webpack exposing every property as a
//   named export, and Node's CommonJS export detection misses most of
//   numeric's. A small ES module wrapper re-exports every property of the
//   real module.
// - 'videojs-xr/...' resolves inside the checkout, and the files it reaches
//   (videojs-xr/src/*.js) and the two HoastRotator.js files are loaded as ES
//   modules, since they use import/export without "type": "module".
//
// Needs module.registerHooks: Node 22.15 or later.
import { registerHooks, createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const RESERVED = new Set(('break case catch class const continue debugger default delete do else enum export extends false ' +
    'finally for function if import in instanceof new null return super switch this throw true try typeof var void ' +
    'while with yield let static implements interface package private protected public await arguments eval').split(' '));
const CJS = ['numeric', 'spherical-harmonic-transform'];

export function installHooks(checkout, esmFiles) {
    const pkgJson = path.join(checkout, 'package.json');
    const req = createRequire(pkgJson);
    const threeDir = path.dirname(req.resolve('three/package.json'));
    const threeModule = JSON.parse(fs.readFileSync(path.join(threeDir, 'package.json'), 'utf8')).module;
    const threeUrl = pathToFileURL(path.join(threeDir, threeModule)).href;
    // resolved before the hooks exist, since require() passes through them too
    const cjsPath = new Map(CJS.map((n) => [n, req.resolve(n)]));
    const xrSrc = pathToFileURL(path.join(path.dirname(req.resolve('videojs-xr/package.json')), 'src') + path.sep).href;
    const esm = new Set(esmFiles.map((f) => pathToFileURL(path.resolve(f)).href));

    registerHooks({
        resolve(specifier, context, nextResolve) {
            if (!(context.conditions || []).includes('import')) return nextResolve(specifier, context);
            if (specifier === 'three') return { url: threeUrl, format: 'module', shortCircuit: true };
            if (cjsPath.has(specifier))
                return { url: pathToFileURL(cjsPath.get(specifier)).href + '?esm-wrapper=' + specifier, format: 'module', shortCircuit: true };
            if (specifier.startsWith('videojs-xr/'))
                return { url: pathToFileURL(req.resolve(specifier)).href, format: 'module', shortCircuit: true };
            return nextResolve(specifier, context);
        },
        load(url, context, nextLoad) {
            const i = url.indexOf('?esm-wrapper=');
            if (i >= 0) {
                const name = url.slice(i + '?esm-wrapper='.length);
                if (!cjsPath.has(name)) throw new Error('no wrapper for ' + name);
                const keys = Object.keys(req(name)).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && !RESERVED.has(k));
                const source = "import { createRequire } from 'node:module';\n" +
                    'const m = createRequire(' + JSON.stringify(pkgJson) + ')(' + JSON.stringify(name) + ');\n' +
                    'export default m;\n' +
                    keys.map((k) => 'export const ' + k + ' = m.' + k + ';').join('\n') + '\n';
                return { format: 'module', source, shortCircuit: true };
            }
            if (esm.has(url) || url.startsWith(xrSrc)) {
                const r = nextLoad(url, { ...context, format: 'module' });
                return { ...r, format: 'module' };
            }
            return nextLoad(url, context);
        },
    });
}
