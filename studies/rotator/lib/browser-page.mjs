// Runs inside headless Chrome, bundled by browser-check.mjs together with the
// two HoastRotator.js files and the checkout's three.js and videojs-xr.
//
// For each case it sets the camera (the window view by real mouse events
// through videojs-xr's OrbitControls, or a WebXR pose matrix), hands the
// camera matrix to each rotator's updateRotationFromCamera, and renders one
// sample of a 3rd-order plane wave from a picture direction through the
// rotator's own GainNode graph in an OfflineAudioContext. The direction the
// 16 output channels point to is where the rotator puts the source; it is
// compared with where the source is seen.
import * as SH from './sh.mjs';
import { movieScreen, pictureToWorld, seen, windowView, viewAngles, turnWindowView, xrViewMatrix } from './scene.mjs';

const ORDER = 3, N = 16, SR = 48000;

const CASES = [
    { id: 'front', label: 'default view, source at the picture centre', path: 'window', view: [0, 0], source: [0, 0] },
    { id: 'yaw', label: 'view turned 40 right onto a source 40 right of the picture centre', path: 'window', view: [-40, 0], source: [-40, 0] },
    { id: 'pitch-up', label: 'view turned 30 up onto a source 30 above the picture centre', path: 'window', view: [0, 30], source: [0, 30] },
    { id: 'pitch-up-centre', label: 'view turned 30 up, source at the picture centre', path: 'window', view: [0, 30], source: [0, 0] },
    { id: 'pitch-down', label: 'view turned 30 down onto a source 30 below the picture centre', path: 'window', view: [0, -30], source: [0, -30] },
    { id: 'tilt', label: 'headset, facing the front, head tilted 60 toward the left shoulder, source 60 above the picture centre', path: 'webxr', pose: [0, 0, 60], source: [0, 60] },
];

// a left-button drag with real mouse events, as a user would make it: press
// on the canvas, move and release on the document, whole pixels
function makeDrag(canvas) {
    return (dx, dy) => {
        const x0 = 640, y0 = 360, steps = 8;
        const fx = Math.round(dx), fy = Math.round(dy);
        const ev = (type, x, y) => new MouseEvent(type, { button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true });
        canvas.dispatchEvent(ev('mousedown', x0, y0));
        for (let s = 1; s <= steps; s++) document.dispatchEvent(ev('mousemove', x0 + Math.round(fx * s / steps), y0 + Math.round(fy * s / steps)));
        document.dispatchEvent(ev('mouseup', x0 + fx, y0 + fy));
    };
}

async function render(Rotator, m, azDeg, elDeg) {
    const ctx = new OfflineAudioContext(N, 128, SR);
    const rotator = new Rotator(ctx, ORDER);
    rotator.updateRotationFromCamera(m);
    const buf = ctx.createBuffer(N, 128, SR);
    const y = SH.shAt(ORDER, azDeg * Math.PI / 180, elDeg * Math.PI / 180);
    for (let c = 0; c < N; c++) buf.getChannelData(c)[0] = y[c];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(rotator.in);
    rotator.out.connect(ctx.destination);
    src.start(0);
    const out = await ctx.startRendering();
    const c = [];
    for (let ch = 0; ch < N; ch++) c.push(out.getChannelData(ch)[0]);
    return SH.planeWave(c);
}

export function install(OldRotator, NewRotator) {
    window.ROTATOR_TEST = {
        async run() {
            const canvas = document.querySelector('canvas');
            const mesh = movieScreen();
            const view = windowView(canvas);
            const drag = makeDrag(canvas);
            const results = [];
            for (const c of CASES) {
                let m, viewDir;
                if (c.path === 'window') {
                    m = turnWindowView(view, c.view[0], c.view[1], drag);
                    viewDir = viewAngles(view);
                } else {
                    m = xrViewMatrix(...c.pose);
                    viewDir = c.pose;
                }
                const s = seen(m, pictureToWorld(mesh, c.source[0], c.source[1]));
                const row = { ...c, viewDir, seen: SH.azelDeg(s) };
                for (const [name, Cls] of [['old', OldRotator], ['new', NewRotator]]) {
                    const pw = await render(Cls, m, c.source[0], c.source[1]);
                    row[name] = { heard: SH.azelDeg(pw.dir), errDeg: SH.angleDeg(pw.dir, s), residual: pw.residual };
                }
                results.push(row);
            }
            return results;
        },
    };
}
