// The player's view, built from the hoast360 checkout's own three.js and
// videojs-xr, the way videojs-xr 0.1.0 (src/plugin.js, init) and hoast360.js
// (_setupVideo) build it. Used by both checks: in Node with a stand-in canvas,
// and in Chrome with a real one.
//
// Directions in the head frame and in the picture use the ambisonic axes:
// x front, y left, z up; azimuth positive to the left, elevation positive up.
import * as THREE from 'three';
import OrbitOrientationControls from 'videojs-xr/src/orbit-orientation-controls.js';
import * as SH from './sh.mjs';

export { THREE };
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const RADIUS = 256;

// ------------------------------------------------------------- the picture
// videojs-xr plugin.js init(): SphereBufferGeometry(256, 32, 32), seen from
// inside (BackSide), mirrored (scale.x = -1) and turned -90 degrees about +Y.
export function movieScreen() {
    const geometry = new THREE.SphereBufferGeometry(RADIUS, 32, 32);
    const material = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(0, 0, 0);
    mesh.scale.x = -1;
    mesh.quaternion.setFromAxisAngle({ x: 0, y: 1, z: 0 }, -Math.PI / 2);
    mesh.updateMatrixWorld(true);
    return mesh;
}

// three.js SphereGeometry puts the vertex for parameters (u, v) at
//   (-r cos(2 pi u) sin(pi v), r cos(pi v), r sin(2 pi u) sin(pi v))
// with texture coordinate (u, 1 - v). checkScreenFormula() compares this with
// every vertex the geometry actually holds.
function sphereVertex(u, v) {
    return [-RADIUS * Math.cos(2 * Math.PI * u) * Math.sin(Math.PI * v), RADIUS * Math.cos(Math.PI * v),
        RADIUS * Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * v)];
}
export function checkScreenFormula(mesh) {
    const pos = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv');
    let worst = 0;
    for (let i = 0; i < pos.count; i++) {
        const u = uv.getX(i), v = 1 - uv.getY(i);
        const f = sphereVertex(u, v);
        worst = Math.max(worst, Math.abs(pos.getX(i) - f[0]), Math.abs(pos.getY(i) - f[1]), Math.abs(pos.getZ(i) - f[2]));
    }
    return { vertices: pos.count, maxAbsDiff: worst };
}

// A point of an equirectangular picture, given as picture azimuth and
// elevation in degrees (azimuth 0 = the centre column, positive = left of
// centre, elevation positive = above the middle row), to the world point the
// movie screen draws it at. The texture's u runs from the picture's left edge
// and, since three.js uploads textures with flipY, its v is 1 at the top row.
export function pictureToWorld(mesh, azDeg, elDeg) {
    let U = 0.5 - azDeg / 360;
    U -= Math.floor(U);
    const V = 0.5 + elDeg / 180;
    const p = new THREE.Vector3(...sphereVertex(U, 1 - V)).applyMatrix4(mesh.matrixWorld);
    return [p.x, p.y, p.z];
}

// The head-frame direction in which a camera with the column-major
// camera-to-world matrix m sees world point P. Only the camera's rotation is
// used: the player hands the rotator nothing else, and the camera's offset
// from the centre (up to 2.4 units for the window view, whose OrbitControls
// keep it 1 unit from a target at (0, 1, -1), against a radius of 256) is
// parallax that no rotation of the sound field could follow.
export function seen(m, P) {
    const xr = P[0] * m[0] + P[1] * m[1] + P[2] * m[2];    // camera +X (right)
    const yu = P[0] * m[4] + P[1] * m[5] + P[2] * m[6];    // camera +Y (up)
    const zb = P[0] * m[8] + P[1] * m[9] + P[2] * m[10];   // camera +Z (back)
    const h = [-zb, -xr, yu];
    const n = Math.hypot(h[0], h[1], h[2]);
    return h.map((c) => c / n);
}

// The rotation the sound field needs for camera m: picture direction a
// (x front, y left, z up in the picture) to the head-frame direction it is
// seen in. Its columns are where the picture's front, left and up are seen.
export function seenRotation(mesh, m) {
    const cols = [[0, 0], [90, 0], [0, 90]].map(([az, el]) => seen(m, pictureToWorld(mesh, az, el)));
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => cols[j][i]));
}

// Is seenRotation() really a rotation, and does it hold for every picture
// point, not only the three it was built from? 400 points spread over the
// sphere; returns the worst angle between where a point is seen and Q a.
const SPREAD = [];
for (let i = 0; i < 400; i++) {
    const z = 1 - 2 * (i + 0.5) / 400, r = Math.sqrt(1 - z * z), ph = i * Math.PI * (3 - Math.sqrt(5));
    SPREAD.push(SH.azelDeg([r * Math.cos(ph), r * Math.sin(ph), z]));
}
export function checkSeenRotation(mesh, m, Q) {
    let worst = 0;
    for (const [az, el] of SPREAD)
        worst = Math.max(worst, SH.angleDeg(seen(m, pictureToWorld(mesh, az, el)), SH.matVec(Q, SH.vecDeg(az, el))));
    let orth = 0;
    const QtQ = SH.matMul(SH.transpose(Q), Q);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) orth = Math.max(orth, Math.abs(QtQ[i][j] - (i === j ? 1 : 0)));
    return { worstDeg: worst, orthonormality: orth, det: SH.det3(Q) };
}

// ------------------------------------------------------ the window (orbit) view
// videojs-xr plugin.js init(): PerspectiveCamera(75, w/h, 1, 1000), layer 1,
// position (0,0,0), OrbitOrientationControls without device orientation.
// hoast360.js _setupVideo(): rotation order 'YZX', minDistance -700,
// maxDistance 200. The first animation frame calls controls3d.update().
export function windowView(canvas) {
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 1, 1000);
    camera.layers.enable(1);
    camera.position.set(0, 0, 0);
    const controls3d = new OrbitOrientationControls({ camera, canvas, halfView: false, orientation: false });
    camera.rotation.order = 'YZX';
    controls3d.orbit.minDistance = -700;
    controls3d.orbit.maxDistance = 200;
    controls3d.update();
    camera.updateMatrixWorld();
    return { camera, controls3d, canvas };
}

// Where the window view looks: azimuth (positive left) and elevation of the
// camera's forward direction, in degrees.
export function viewAngles(view) {
    const d = new THREE.Vector3();
    view.camera.getWorldDirection(d);
    return [Math.atan2(-d.x, -d.z) * R2D, Math.asin(Math.max(-1, Math.min(1, d.y))) * R2D];
}

// Turn the window view to azimuth azDeg and elevation elDeg by dragging the
// mouse through the controls' own handlers; drag(dx, dy) performs the drag in
// the environment at hand. In OrbitControls (rotateSpeed -0.5 here) a drag of
// dx pixels changes the azimuth by 180 * dx / clientHeight degrees (to the
// left for a drag to the right) and a drag of dy pixels down raises the view
// by 180 * dy / clientHeight degrees. Returns the camera matrix the player
// passes to the rotator, camera.matrixWorld.elements, refreshed as the next
// rendered frame would refresh it.
export function turnWindowView(view, azDeg, elDeg, drag) {
    const o = view.controls3d.orbit;
    const H = view.canvas.clientHeight;
    let dTheta = azDeg * D2R - o.getAzimuthalAngle();
    dTheta -= 2 * Math.PI * Math.round(dTheta / (2 * Math.PI));
    const dPhi = (Math.PI / 2 + elDeg * D2R) - o.getPolarAngle();
    drag(dTheta * H / Math.PI, dPhi * H / Math.PI);
    view.camera.updateMatrixWorld();
    return Array.from(view.camera.matrixWorld.elements);
}

// ------------------------------------------------------------- the WebXR pose
// What hoast360.js passes on 'xrCameraUpdate': xrPose.views[0].transform.matrix,
// a column-major Float32Array. Orientation: yaw about +Y (positive = turned
// left), then pitch about the head's X (positive = looking up), then roll
// about the head's Z (positive = head tilted toward the LEFT shoulder).
export function xrViewMatrix(yawDeg, pitchDeg, rollDeg) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitchDeg * D2R, yawDeg * D2R, rollDeg * D2R, 'YXZ'));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(0, 0, 0), q, new THREE.Vector3(1, 1, 1));
    return Float32Array.from(m.elements);
}
