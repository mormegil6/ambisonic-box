# Rotator: pitch and roll in HoastRotator

Does the player turn the sound field the right way when the viewer turns, looks up or down, or tilts their head? `HoastRotator.updateRotationFromCamera` in [HOAST360](https://github.com/thomasdeppisch/hoast360) does the turning. Two checks here compare it with the expected rotation, and a blind listening test in a headset checks it by ear. Turning left and right is right; looking up or down and tilting are backwards. The numbers are in [RESULTS.md](RESULTS.md).

The fix is four minus signs in the matrix that `updateRotationFromCamera` builds, on branch [`fix-rotator-pitch-roll`](https://github.com/mormegil6/hoast360/tree/fix-rotator-pitch-roll) of mormegil6/hoast360 (commit 2fea5dd). This folder holds two checks that run the original `dependencies/HoastRotator.js` (thomasdeppisch/hoast360 master, commit 03b97db) and the fixed one side by side, their results, and the record of a blind listening test in a headset. In the checks and the results, "old" is the original file and "new" is the fixed one.

## What you need

- Node.js 22.15 or later.
- A clone of thomasdeppisch/hoast360 with `npm install` run in it. Both checks take three.js (r125), videojs-xr 0.1.0, spherical-harmonic-transform, numeric and webpack from its `node_modules`, so they use the same versions the player is built from.
- The fixed `HoastRotator.js`. A second clone of the fix branch is the simplest way; it needs no `npm install`.
- For the browser check only: `playwright-core`, which `npm install` in the root of this repository installs (with only this folder copied elsewhere, `npm install --no-save playwright-core` inside it does the same), and Google Chrome. Without Chrome the check uses Playwright's own Chromium, which `npx playwright-core install chromium` downloads.

## Run the checks

From an empty folder:

```sh
git clone https://github.com/thomasdeppisch/hoast360
git clone --branch fix-rotator-pitch-roll https://github.com/mormegil6/hoast360 hoast360-fix
git clone https://github.com/mormegil6/ambisonic-box
(cd hoast360 && npm install)
(cd ambisonic-box && npm install)
cd ambisonic-box/studies/rotator
node maths-check.mjs ../../hoast360 ../../hoast360/dependencies/HoastRotator.js ../../hoast360-fix/dependencies/HoastRotator.js
node browser-check.mjs ../../hoast360 ../../hoast360/dependencies/HoastRotator.js ../../hoast360-fix/dependencies/HoastRotator.js
```

Each script takes the hoast360 clone, the old `HoastRotator.js` and the new one, in that order. Any two `HoastRotator.js` files can be compared this way. Each prints a short table and writes its TSV files into `results/`, replacing the ones there, so `git diff results/` shows whether a run on another machine agrees. A fourth argument writes them to another folder instead. The maths check takes about 2 seconds, the browser check about 5.

The maths check prints one warning from three.js, `THREE.Quaternion: .inverse() has been renamed to invert()`. It comes from the OrbitControls in videojs-xr 0.1.0 and does not affect the results.

## Files

- [RESULTS.md](RESULTS.md): what each check does, its results, and the headset test.
- `maths-check.mjs`: check 1, the rotation worked out independently in Node.
- `browser-check.mjs`: check 2, the rotators in headless Chrome with the real Web Audio graph.
- `lib/sh.mjs`: spherical harmonics (ACN, SN3D) and their rotation, from first principles.
- `lib/scene.mjs`: the camera, the controls and the movie-screen sphere as the player builds them, and where a point of the picture is seen.
- `lib/mock-audio.mjs`: the stand-in `AudioContext` and the evaluation of the rotator's gain graph.
- `lib/node-hooks.mjs`: lets Node load the player's files unmodified, with their dependencies from the hoast360 clone.
- `lib/browser-page.mjs`: the part of check 2 that runs in Chrome.
- `results/`: the TSV files of both checks and the headset record. The TSV files were produced from thomasdeppisch/hoast360 master (03b97db) and the fix branch (2fea5dd), with Node 26.14.0, webpack 5.110.2 and Chrome 157.
