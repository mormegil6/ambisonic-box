# Rotator test: pitch and roll in HoastRotator

`HoastRotator.updateRotationFromCamera` in [HOAST360](https://github.com/thomasdeppisch/hoast360) turns the sound field to follow the view, and it gets pitch and roll backwards: looking up at a source moves the sound further up, and tilting the head in a headset rolls the sound field the wrong way. Turning left and right is correct.

The fix is four minus signs in the matrix that `updateRotationFromCamera` builds, on branch [`fix-rotator-pitch-roll`](https://github.com/mormegil6/hoast360/tree/fix-rotator-pitch-roll) of mormegil6/hoast360 (commit 2fea5dd). This folder holds two checks that run the original `dependencies/HoastRotator.js` (thomasdeppisch/hoast360 master, commit 03b97db) and the fixed one side by side, their results, and the record of a blind listening test in a headset. In the checks and the results, "old" is the original file and "new" is the fixed one.

## Conventions

Directions are in ambisonic axes: x front, y left, z up. Azimuth is positive to the left, elevation positive up, both in degrees. A head pose is yaw (positive turned left), pitch (positive looking up) and roll (positive tilted toward the left shoulder, so the right ear goes up). A point in the 360 picture is given the same way: azimuth 0 is the centre column, positive left of centre; elevation positive above the middle row.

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
cd ambisonic-box/rotator-test
node maths-check.mjs ../../hoast360 ../../hoast360/dependencies/HoastRotator.js ../../hoast360-fix/dependencies/HoastRotator.js
node browser-check.mjs ../../hoast360 ../../hoast360/dependencies/HoastRotator.js ../../hoast360-fix/dependencies/HoastRotator.js
```

Each script takes the hoast360 clone, the old `HoastRotator.js` and the new one, in that order. Any two `HoastRotator.js` files can be compared this way. Each prints a short table and writes its TSV files into `results/`, replacing the ones there, so `git diff results/` shows whether a run on another machine agrees. A fourth argument writes them to another folder instead. The maths check takes about 2 seconds, the browser check about 5.

The maths check prints one warning from three.js, `THREE.Quaternion: .inverse() has been renamed to invert()`. It comes from the OrbitControls in videojs-xr 0.1.0 and does not affect the results.

## Check 1: maths-check.mjs

An independent spherical-harmonic computation in Node, over sweeps of yaw, pitch and roll.

For each pose it builds the camera the player builds: a three.js `PerspectiveCamera` turned by videojs-xr's `OrbitOrientationControls` through simulated mouse drags (the window view), or a WebXR view matrix of the kind hoast360.js receives in its `xrCameraUpdate` handler. It also builds the movie-screen sphere as videojs-xr builds it. From these it works out where each point of the picture is seen, relative to the head. That gives the rotation the sound field needs.

It then calls `updateRotationFromCamera` on each rotator with the camera matrix (`camera.matrixWorld.elements`, refreshed first, or the WebXR matrix) and reads the 16 x 16 matrix the rotator's gain nodes implement, from the node graph it builds on a stand-in `AudioContext`. The expected matrix is the 3rd-order spherical-harmonic rotation of the needed rotation, computed in `lib/sh.mjs` from first principles (Legendre polynomials and quadrature, no jshlib).

Only the camera's rotation is used to work out where a point is seen, because a rotation is all the rotator receives. The window camera is not at the centre of the sphere: OrbitControls keeps it 1 unit from a target at (0, 1, -1), so it is up to 2.4 units from the centre of a sphere of radius 256. That shifts the picture by up to 0.54 degrees, a parallax that no rotation of the sound field could follow.

It also checks its own pieces and prints the results: the spherical harmonics (orthogonality, normalisation, addition theorem), the sphere formula against all 1089 vertices of the geometry, that the needed rotation is a rotation and holds for 400 points of the picture, and that each rotator's matrix is an exact rotation at every order.

Result (`results/maths-summary.tsv`), worst error in degrees over all source directions:

| sweep | path | poses | old | new |
|---|---|---|---|---|
| yaw, -180 to 175 | window | 72 | 0.000000 | 0.000000 |
| pitch, -89 to 89 | window | 179 | 178.000000 | 0.000000 |
| yaw and pitch grid | window | 132 | 150.000000 | 0.000000 |
| yaw, -180 to 175 | WebXR | 72 | 0.000000 | 0.000000 |
| pitch, -90 to 90 | WebXR | 181 | 180.000000 | 0.000000 |
| roll, -180 to 175 | WebXR | 72 | 180.000000 | 0.000000 |
| yaw, pitch and roll grid | WebXR | 1008 | 180.000000 | 0.000000 |

Yaw is identical before and after. With pitch or roll alone, the old error is twice the angle (folded into 0 to 180) to within 0.000004 degrees at every pose: looking 30 degrees up gives 60 degrees of error, a tilt of 90 degrees gives 180. The new matrix agrees with the expected one to within 1e-13 degrees, and its largest difference in any of the 256 gains is below 1e-7.

How to read the files:

- `results/maths-summary.tsv`: one line per sweep. `old_worst_dir_err_deg` and `new_worst_dir_err_deg` are the largest angle, over all poses of the sweep and all source directions, between where a source is seen and where the rotator puts it. `old_max_coef_err` and `new_max_coef_err` are the largest difference between any gain and the expected matrix, covering orders 1 to 3. `old_err_vs_expected_deg` is, for single-axis sweeps, how far the old error is from 0 (yaw) or from twice the angle (pitch, roll).
- `results/maths-sweeps.tsv`: the same per pose. For the window view, `yaw_deg` and `pitch_deg` are where the camera actually looks after the drags.

## Check 2: browser-check.mjs

The rotators in headless Chrome, with the real Web Audio graph and the real OrbitControls camera.

The script bundles both rotator files with the clone's own webpack and dependencies and loads the bundle into a blank page with a 1280 x 720 canvas. For the window view it turns the camera by dispatching real mouse events on that canvas, through videojs-xr's `OrbitOrientationControls`; for the headset it uses a WebXR view matrix. It then calls `updateRotationFromCamera` with the camera matrix, as hoast360.js does, and renders one sample of a 3rd-order plane wave from a point of the picture through the rotator's own `GainNode` graph in an `OfflineAudioContext`. The direction the 16 output channels point to is where the rotator puts the source. The script also prints how far each output is from an exact plane wave at all orders (4e-8 in the committed run).

The check calls `updateRotationFromCamera` itself after each drag, with `camera.matrixWorld` refreshed as the next rendered frame would refresh it, so that it tests the rotator and not the timing of the controls' events.

Result (`results/browser-cases.tsv`):

| case | seen | old | new |
|---|---|---|---|
| default view, source at the picture centre | az 0, el 0 | az 0, el 0 | az 0, el 0 |
| view turned 40 right onto a source 40 right of the centre | az 0, el 0 | az 0, el 0 | az 0, el 0 |
| view turned 30 up onto a source 30 above the centre | az 0, el 0 | az 0, el 60 | az 0, el 0 |
| view turned 30 up, source at the picture centre | az 0, el -30 | az 0, el 30 | az 0, el -30 |
| view turned 30 down onto a source 30 below the centre | az 0, el 0 | az 0, el -60 | az 0, el 0 |
| headset facing the front, head tilted 60 toward the left shoulder, source 60 above the centre | az -56.31, el 25.66 | az 56.31, el 25.66 | az -56.31, el 25.66 |

A source 30 degrees above the picture centre, with the view turned up onto it, comes out at 60 degrees up with the old rotator and straight ahead with the new one. In the last case the head is tilted toward the left shoulder, so the source above the front should move toward the raised right ear (negative azimuth). The old rotator puts it toward the left ear instead.

How to read the file: one line per case. `view` is where the window camera actually looks after the drags, or the headset pose. `source_in_picture` is the source's point in the picture, `seen` where it is seen relative to the head, `old_heard` and `new_heard` where each rotator puts it, and `old_err_deg` and `new_err_deg` the angle between seen and heard.

## The headset test: results/quest3-tilt-test.txt

A blind listening test on a Meta Quest 3 in the Meta Quest Browser, in WebXR, run by a colleague who did not write the fix. The test clip held a still sound source 60 degrees above the front of the picture. In each trial the listener faced the front, tilted the head toward the left shoulder, which raises the right ear, and answered whether the sound moved toward the raised right ear, toward the lowered left ear, or could not tell. "Variant new" is the fixed rotator and "variant old" the original; with the fix the sound should move toward the raised right ear. Two practice trials came first and said which way the sound would move; the twelve trials after them came in a shuffled order and did not. Each trial line gives the variant, the answer and the largest tilt to each side that the headset reported. In the twelve trials the head was tilted 52 to 65 degrees to the left (in trials 1 and 2 it also went 46 to 49 degrees to the right); the fixed rotator was heard toward the raised ear in 6 of 6 trials and the original toward the lowered ear in 6 of 6. The test page itself is not published.

## Files

- `maths-check.mjs`: check 1.
- `browser-check.mjs`: check 2.
- `lib/sh.mjs`: spherical harmonics (ACN, SN3D) and their rotation, from first principles.
- `lib/scene.mjs`: the camera, the controls and the movie-screen sphere as the player builds them, and where a point of the picture is seen.
- `lib/mock-audio.mjs`: the stand-in `AudioContext` and the evaluation of the rotator's gain graph.
- `lib/node-hooks.mjs`: lets Node load the player's files unmodified, with their dependencies from the hoast360 clone.
- `lib/browser-page.mjs`: the part of check 2 that runs in Chrome.
- `results/`: the TSV files of both checks and the headset record. The TSV files were produced from thomasdeppisch/hoast360 master (03b97db) and the fix branch (2fea5dd), with Node 26.14.0, webpack 5.110.2 and Chrome 157.
