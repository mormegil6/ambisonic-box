// Check 1: an independent spherical-harmonic computation, in Node.
//
//   node maths-check.mjs <hoast360 checkout> <old HoastRotator.js> <new HoastRotator.js> [results dir]
//
// For each camera pose of a sweep it compares two things:
//   SEEN:  the rotation that takes a picture direction to the head-frame
//          direction it is seen in, from the checkout's three.js camera, its
//          videojs-xr OrbitControls (window view, turned by mouse drags) or a
//          WebXR pose matrix, and the movie-screen sphere as videojs-xr builds it.
//   HEARD: the 16 x 16 matrix that a HoastRotator's gain nodes implement after
//          updateRotationFromCamera(matrix), read from the graph it builds on a
//          stand-in AudioContext.
// The expected matrix is the 3rd-order SH rotation of SEEN, computed in
// lib/sh.mjs from first principles (no jshlib). Per pose and rotator it reports
//   worst_dir_err_deg  the largest angle, over all source directions, between
//                      where a source is seen and where the rotator puts it
//                      (the rotation angle between SEEN and the rotator's
//                      first-order block)
//   max_coef_err       the largest difference between any of the 256 gains and
//                      the expected matrix (covers orders 1 to 3)
// and writes maths-sweeps.tsv (every pose) and maths-summary.tsv (one line per sweep).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installHooks } from './lib/node-hooks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [checkoutArg, oldArg, newArg, outArg] = process.argv.slice(2);
if (!checkoutArg || !oldArg || !newArg) {
    console.error('usage: node maths-check.mjs <hoast360 checkout> <old HoastRotator.js> <new HoastRotator.js> [results dir]');
    process.exit(2);
}
const checkout = path.resolve(checkoutArg), oldFile = path.resolve(oldArg), newFile = path.resolve(newArg);
const OUT = path.resolve(outArg || path.join(HERE, 'results'));
for (const f of [path.join(checkout, 'node_modules'), oldFile, newFile])
    if (!fs.existsSync(f)) { console.error('not found: ' + f + (f.endsWith('node_modules') ? " (run 'npm install' in the checkout)" : '')); process.exit(2); }

installHooks(checkout, [oldFile, newFile]);

// OrbitControls registers its mousemove and mouseup handlers on `document`.
const docHandlers = {};
globalThis.document = {
    addEventListener(t, fn) { docHandlers[t] = fn; },
    removeEventListener(t, fn) { if (docHandlers[t] === fn) delete docHandlers[t]; },
};
const canvasHandlers = {};
const canvas = {
    clientWidth: 1280, clientHeight: 720, tabIndex: 0, style: {},
    addEventListener(t, fn) { (canvasHandlers[t] = canvasHandlers[t] || []).push(fn); },
    removeEventListener() {},
    focus() {},
};
// a left-button drag through the controls' own mouse handlers, in 8 steps
function drag(dx, dy) {
    const ev = (x, y) => ({ button: 0, clientX: x, clientY: y, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault() {} });
    const x0 = 640, y0 = 360, steps = 8;
    canvasHandlers.mousedown.forEach((fn) => fn(ev(x0, y0)));
    for (let s = 1; s <= steps; s++) docHandlers.mousemove(ev(x0 + dx * s / steps, y0 + dy * s / steps));
    docHandlers.mouseup(ev(x0 + dx, y0 + dy));
}

const SH = await import('./lib/sh.mjs');
const { MockAudioContext, gainMatrix } = await import('./lib/mock-audio.mjs');
const scene = await import('./lib/scene.mjs');
const OldRotator = (await import(oldFile)).default;
const NewRotator = (await import(newFile)).default;

const ORDER = 3, N = 16;
function makeRotator(Cls) {
    const ctx = new MockAudioContext();
    const rot = new Cls(ctx, ORDER);
    return { rot, G: () => gainMatrix(ctx, rot.in, rot.out, N) };
}
const R = { old: makeRotator(OldRotator), new: makeRotator(NewRotator) };
const mesh = scene.movieScreen();
const view = scene.windowView(canvas);

// ------------------------------------------------------------ self checks
const checks = { sh: SH.selfTest(ORDER), screen: scene.checkScreenFormula(mesh), seenRotation: { worstDeg: 0, orthonormality: 0, detMinus1: 0 }, pureRotation: 0 };
const identity = SH.shRotByProjection(ORDER, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
checks.initialGainsAreIdentity = Math.max(SH.maxAbsDiff(R.old.G(), identity), SH.maxAbsDiff(R.new.G(), identity));

// ------------------------------------------------------------ one pose
function evaluate(m) {
    const Q = scene.seenRotation(mesh, m);
    const sc = scene.checkSeenRotation(mesh, m, Q);
    const c = checks.seenRotation;
    c.worstDeg = Math.max(c.worstDeg, sc.worstDeg);
    c.orthonormality = Math.max(c.orthonormality, sc.orthonormality);
    c.detMinus1 = Math.max(c.detMinus1, Math.abs(sc.det - 1));
    const expected = SH.shRotByProjection(ORDER, Q);
    const out = {};
    for (const name of ['old', 'new']) {
        R[name].rot.updateRotationFromCamera(m);
        const G = R[name].G();
        const Qh = SH.firstOrderBlock(G);
        // the rotator's matrix is an exact SH rotation of its own first-order block
        checks.pureRotation = Math.max(checks.pureRotation, SH.maxAbsDiff(G, SH.shRotByProjection(ORDER, Qh)));
        out[name] = { dirErr: SH.rotAngleDeg(SH.matMul(SH.transpose(Q), Qh)), coefErr: SH.maxAbsDiff(G, expected) };
    }
    return out;
}

// ------------------------------------------------------------ sweeps
const range = (a, b, step) => { const r = []; for (let x = a; x <= b + 1e-9; x += step) r.push(x); return r; };
const SWEEPS = [];
function windowSweep(name, angle, poses) {
    SWEEPS.push({ name, path: 'window', angle,
        poses: poses.map(([az, el]) => () => {
            const m = scene.turnWindowView(view, az, el, drag);
            const [vaz, vel] = scene.viewAngles(view);
            return { m, yaw: vaz, pitch: vel, roll: 0 };
        }) });
}
function xrSweep(name, angle, poses) {
    SWEEPS.push({ name, path: 'webxr', angle,
        poses: poses.map(([y, p, r]) => () => ({ m: scene.xrViewMatrix(y, p, r), yaw: y, pitch: p, roll: r })) });
}
windowSweep('yaw', 'yaw', range(-180, 175, 5).map((a) => [a, 0]));
windowSweep('pitch', 'pitch', range(-89, 89, 1).map((e) => [0, e]));
windowSweep('yaw+pitch', null, range(-180, 150, 30).flatMap((a) => range(-75, 75, 15).map((e) => [a, e])));
xrSweep('yaw', 'yaw', range(-180, 175, 5).map((a) => [a, 0, 0]));
xrSweep('pitch', 'pitch', range(-90, 90, 1).map((e) => [0, e, 0]));
xrSweep('roll', 'roll', range(-180, 175, 5).map((r) => [0, 0, r]));
xrSweep('yaw+pitch+roll', null, range(-180, 150, 30).flatMap((y) => range(-75, 75, 25).flatMap((p) => range(-150, 180, 30).map((r) => [y, p, r]))));

// twice the angle, folded into 0..180: the rotation error a reversed axis gives
const twice = (a) => { let x = Math.abs(2 * a) % 360; return x > 180 ? 360 - x : x; };
const f = (x, d) => (Math.abs(x) < 0.5 * Math.pow(10, -d) ? 0 : x).toFixed(d);

const rows = [['sweep', 'path', 'yaw_deg', 'pitch_deg', 'roll_deg', 'old_worst_dir_err_deg', 'old_max_coef_err', 'new_worst_dir_err_deg', 'new_max_coef_err'].join('\t')];
const summary = [];
for (const sw of SWEEPS) {
    const s = { sweep: sw.name, path: sw.path, poses: 0, oldDir: 0, newDir: 0, oldCoef: 0, newCoef: 0, oldVsTwice: sw.angle ? 0 : null, min: Infinity, max: -Infinity };
    for (const pose of sw.poses) {
        const p = pose();
        const e = evaluate(p.m);
        s.poses++;
        s.oldDir = Math.max(s.oldDir, e.old.dirErr); s.newDir = Math.max(s.newDir, e.new.dirErr);
        s.oldCoef = Math.max(s.oldCoef, e.old.coefErr); s.newCoef = Math.max(s.newCoef, e.new.coefErr);
        if (sw.angle) {
            const a = p[sw.angle];
            s.min = Math.min(s.min, a); s.max = Math.max(s.max, a);
            // yaw: the old matrix gets it right, so its error should be 0, not twice the angle
            s.oldVsTwice = Math.max(s.oldVsTwice, Math.abs(e.old.dirErr - (sw.angle === 'yaw' ? 0 : twice(a))));
        }
        rows.push([sw.name, sw.path, f(p.yaw, 2), f(p.pitch, 2), f(p.roll, 2), f(e.old.dirErr, 6), f(e.old.coefErr, 6), f(e.new.dirErr, 6), f(e.new.coefErr, 6)].join('\t'));
    }
    summary.push(s);
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'maths-sweeps.tsv'), rows.join('\n') + '\n');
const sumRows = [['sweep', 'path', 'poses', 'old_worst_dir_err_deg', 'new_worst_dir_err_deg', 'old_max_coef_err', 'new_max_coef_err', 'old_err_vs_expected_deg'].join('\t')];
for (const s of summary)
    sumRows.push([s.sweep, s.path, s.poses, f(s.oldDir, 6), f(s.newDir, 6), f(s.oldCoef, 6), f(s.newCoef, 6), s.oldVsTwice === null ? '' : f(s.oldVsTwice, 6)].join('\t'));
fs.writeFileSync(path.join(OUT, 'maths-summary.tsv'), sumRows.join('\n') + '\n');

// ------------------------------------------------------------ report
const e = (x) => x.toExponential(1);
console.log('Self checks (all should be close to 0):');
console.log('  spherical harmonics: Gram ' + e(checks.sh.gram) + ', SN3D vs textbook ' + e(checks.sh.normalisation) + ', first order vs xyz ' + e(checks.sh.firstOrder) + ', addition theorem ' + e(checks.sh.additionTheorem));
console.log('  movie screen: vertex formula vs ' + checks.screen.vertices + ' geometry vertices ' + e(checks.screen.maxAbsDiff));
console.log('  SEEN is a rotation: worst point ' + e(checks.seenRotation.worstDeg) + ' deg, orthonormality ' + e(checks.seenRotation.orthonormality) + ', |det - 1| ' + e(checks.seenRotation.detMinus1));
console.log('  both rotators start at the identity: ' + e(checks.initialGainsAreIdentity));
console.log('  each rotator matrix is a pure SH rotation of its own first-order block: ' + e(checks.pureRotation));
console.log('');
console.log('Worst error over all source directions, degrees (yaw positive left, pitch positive up,');
console.log('roll positive toward the left shoulder). "Old vs expected" is how far the old error is');
console.log('from 0 for yaw and from twice the angle for pitch and roll.');
console.log('');
const pad = (x, n) => String(x).padEnd(n);
console.log(pad('sweep', 16) + pad('path', 8) + pad('poses', 7) + pad('angles', 16) + pad('old', 11) + pad('new', 11) + 'old vs expected');
for (const s of summary) {
    const ang = s.min === Infinity ? 'grid' : f(s.min, 1) + ' to ' + f(s.max, 1);
    console.log(pad(s.sweep, 16) + pad(s.path, 8) + pad(s.poses, 7) + pad(ang, 16) + pad(f(s.oldDir, 4), 11) + pad(e(s.newDir), 11) + (s.oldVsTwice === null ? '' : f(s.oldVsTwice, 4)));
}
console.log('');
console.log('Largest gain error, any of the 256 gains: old ' + f(Math.max(...summary.map((s) => s.oldCoef)), 4) + ', new ' + e(Math.max(...summary.map((s) => s.newCoef))));
console.log('Wrote maths-sweeps.tsv and maths-summary.tsv in ' + OUT);
