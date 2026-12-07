// Real spherical harmonics, ACN order, SN3D, ambiX sign convention, built from
// first principles. Nothing here comes from jshlib or any other SH library, so
// the checks can compare the player's rotation matrices against it.
//
//   Legendre polynomial (Rodrigues):  P_n(x) = 1/(2^n n!) d^n/dx^n (x^2-1)^n
//   associated function, no Condon-Shortley phase:
//                                     P_n^m(x) = (1-x^2)^(m/2) d^m/dx^m P_n(x)
//   real SH with x = sin(elevation):  m > 0: N P_n^m(x) cos(m az)
//                                     m = 0: N P_n(x)
//                                     m < 0: N P_n^|m|(x) sin(|m| az)
//   SN3D: N is chosen so that (1/4pi) * integral of Y^2 over the sphere is
//         1/(2n+1). N is computed by exact quadrature below, and selfTest()
//         compares it with the textbook sqrt((2-d_m0)(n-m)!/(n+m)!).
//   ACN = n^2 + n + m. Azimuth counter-clockwise from the front (positive to
//   the left), elevation positive up. Direction vectors are (x front, y left,
//   z up).

// ---- polynomial helpers (coefficient arrays, index = power) ----
function polyMul(a, b) {
    const r = new Array(a.length + b.length - 1).fill(0);
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) r[i + j] += a[i] * b[j];
    return r;
}
function polyDer(a) {
    if (a.length <= 1) return [0];
    const r = new Array(a.length - 1);
    for (let i = 1; i < a.length; i++) r[i - 1] = i * a[i];
    return r;
}
function polyEval(a, x) {
    let s = 0;
    for (let i = a.length - 1; i >= 0; i--) s = s * x + a[i];
    return s;
}
function factorial(n) { let f = 1; for (let i = 2; i <= n; i++) f *= i; return f; }

export function legendrePoly(n) {
    let p = [1];
    for (let i = 0; i < n; i++) p = polyMul(p, [-1, 0, 1]);   // (x^2 - 1)^n
    for (let i = 0; i < n; i++) p = polyDer(p);
    const s = 1 / (Math.pow(2, n) * factorial(n));
    return p.map((c) => c * s);
}

const MAXN = 4;
const PN = [];      // PN[n] = coefficients of P_n
const DPNM = [];    // DPNM[n][m] = coefficients of d^m/dx^m P_n
for (let n = 0; n <= MAXN; n++) {
    PN[n] = legendrePoly(n);
    DPNM[n] = [PN[n]];
    for (let m = 1; m <= n; m++) DPNM[n][m] = polyDer(DPNM[n][m - 1]);
}

function assocLegendre(n, m, x) {
    return Math.pow(Math.max(0, 1 - x * x), m / 2) * polyEval(DPNM[n][m], x);
}

// unnormalised real SH (the normalisation is applied separately)
function rawSH(n, m, az, el) {
    const x = Math.sin(el);
    const am = Math.abs(m);
    const p = assocLegendre(n, am, x);
    if (m > 0) return p * Math.cos(am * az);
    if (m < 0) return p * Math.sin(am * az);
    return p;
}

// Gauss-Legendre nodes from P_K (Newton on its roots)
function gaussLegendre(K) {
    const P = legendrePoly(K), dP = polyDer(P);
    const xs = [], ws = [];
    for (let i = 1; i <= K; i++) {
        let x = Math.cos(Math.PI * (i - 0.25) / (K + 0.5));
        for (let it = 0; it < 100; it++) {
            const dx = polyEval(P, x) / polyEval(dP, x);
            x -= dx;
            if (Math.abs(dx) < 1e-16) break;
        }
        const d = polyEval(dP, x);
        xs.push(x);
        ws.push(2 / ((1 - x * x) * d * d));
    }
    return { xs, ws };
}

// Product quadrature on the sphere, exact for polynomials of degree up to
// min(2K-1, L-1). The weights sum to 4 pi.
export function sphereQuadrature(K, L) {
    const { xs, ws } = gaussLegendre(K);
    const pts = [];
    for (let i = 0; i < K; i++) {
        const el = Math.asin(xs[i]);
        for (let j = 0; j < L; j++) pts.push({ az: 2 * Math.PI * j / L, el, w: ws[i] * 2 * Math.PI / L });
    }
    return pts;
}

// SN3D normalisation, by quadrature
const NORM = [];
{
    const quad = sphereQuadrature(16, 33);
    for (let n = 0; n <= MAXN; n++) {
        NORM[n] = {};
        for (let m = -n; m <= n; m++) {
            let s = 0;
            for (const q of quad) { const r = rawSH(n, m, q.az, q.el); s += q.w * r * r; }
            NORM[n][m] = Math.sqrt(4 * Math.PI / ((2 * n + 1) * s));
        }
    }
}

export function nSH(order) { return (order + 1) * (order + 1); }

export function shAt(order, az, el) {
    const y = new Array(nSH(order));
    for (let n = 0; n <= order; n++)
        for (let m = -n; m <= n; m++) y[n * n + n + m] = NORM[n][m] * rawSH(n, m, az, el);
    return y;
}
export function vec2azel(v) {
    const r = Math.hypot(v[0], v[1], v[2]);
    return { az: Math.atan2(v[1], v[0]), el: Math.asin(Math.max(-1, Math.min(1, v[2] / r))) };
}
export function azel2vec(az, el) {
    return [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
}
export function shVec(order, v) { const { az, el } = vec2azel(v); return shAt(order, az, el); }
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export function vecDeg(azDeg, elDeg) { return azel2vec(azDeg * D2R, elDeg * D2R); }
export function azelDeg(v) { const { az, el } = vec2azel(v); return [az * R2D, el * R2D]; }

// Where a set of ACN/SN3D coefficients comes from, if it is a plane wave: the
// first-order channels of a plane wave from unit direction u are (Y, Z, X) =
// (u_y, u_z, u_x), so the direction is read from ACN 3, 1 and 2. The residual
// says how far all the channels are from a plane wave from that direction
// (0 = an exact plane wave, at every order).
export function planeWave(c) {
    const order = Math.round(Math.sqrt(c.length)) - 1;
    const dir = [c[3], c[1], c[2]];
    const n = norm(dir);
    const u = dir.map((x) => x / n);
    const y = shVec(order, u);
    return { dir: u, residual: norm(sub(c, y)) / norm(y) };
}

// SH rotation matrix by projection: M[i][j] = (2n_i+1)/(4pi) * integral of
// Y_i(Q u) Y_j(u) du, so that M Y(a) = Y(Q a) for every direction a.
export function shRotByProjection(order, Q) {
    const N = nSH(order);
    const M = Array.from({ length: N }, () => new Array(N).fill(0));
    const quad = sphereQuadrature(order + 2, 2 * order + 3);   // exact to degree 2*order+1
    for (const q of quad) {
        const u = azel2vec(q.az, q.el);
        const yq = shVec(order, matVec(Q, u)), yu = shAt(order, q.az, q.el);
        for (let i = 0; i < N; i++) {
            const n = Math.floor(Math.sqrt(i));
            const f = q.w * (2 * n + 1) / (4 * Math.PI) * yq[i];
            for (let j = 0; j < N; j++) M[i][j] += f * yu[j];
        }
    }
    return M;
}

// first-order block of an SH matrix (ACN 1, 2, 3 = y, z, x) as a 3x3 in (x, y, z)
export function firstOrderBlock(G) {
    const idx = [3, 1, 2];
    return idx.map((i) => idx.map((j) => G[i][j]));
}

// ---- self-test ----
export function selfTest(order = 3) {
    const out = {};
    // 1. Gram matrix by exact quadrature should be diag(1/(2n+1))
    const N = nSH(order);
    const G = Array.from({ length: N }, () => new Array(N).fill(0));
    for (const q of sphereQuadrature(12, 25)) {
        const y = shAt(order, q.az, q.el);
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) G[i][j] += q.w * y[i] * y[j] / (4 * Math.PI);
    }
    let gram = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const n = Math.floor(Math.sqrt(i));
        gram = Math.max(gram, Math.abs(G[i][j] - (i === j ? 1 / (2 * n + 1) : 0)));
    }
    out.gram = gram;
    // 2. normalisation against the textbook SN3D factor
    let normErr = 0;
    for (let n = 0; n <= order; n++) for (let m = -n; m <= n; m++) {
        const am = Math.abs(m);
        const tb = Math.sqrt((am === 0 ? 1 : 2) * factorial(n - am) / factorial(n + am));
        normErr = Math.max(normErr, Math.abs(NORM[n][m] / tb - 1));
    }
    out.normalisation = normErr;
    // 3. first order equals the direction vector, and 4. the addition theorem
    //    per band: sum_m Y_nm(a) Y_nm(b) = P_n(a.b) for SN3D
    let foa = 0, add = 0, seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let k = 0; k < 2000; k++) {
        const az = (rnd() * 2 - 1) * Math.PI, el = Math.asin(rnd() * 2 - 1);
        const v = azel2vec(az, el), y = shAt(order, az, el);
        foa = Math.max(foa, Math.abs(y[0] - 1), Math.abs(y[1] - v[1]), Math.abs(y[2] - v[2]), Math.abs(y[3] - v[0]));
        const az2 = (rnd() * 2 - 1) * Math.PI, el2 = Math.asin(rnd() * 2 - 1);
        const v2 = azel2vec(az2, el2), y2 = shAt(order, az2, el2);
        const c = v[0] * v2[0] + v[1] * v2[1] + v[2] * v2[2];
        for (let n = 0; n <= order; n++) {
            let s = 0;
            for (let m = -n; m <= n; m++) s += y[n * n + n + m] * y2[n * n + n + m];
            add = Math.max(add, Math.abs(s - polyEval(PN[n], c)));
        }
    }
    out.firstOrder = foa;
    out.additionTheorem = add;
    return out;
}

// ---- small linear algebra ----
export function matVec(M, v) { return M.map((row) => row.reduce((s, x, j) => s + x * v[j], 0)); }
export function matMul(A, B) { return A.map((row) => B[0].map((_, j) => row.reduce((s, x, k) => s + x * B[k][j], 0))); }
export function transpose(A) { return A[0].map((_, j) => A.map((row) => row[j])); }
export function norm(v) { return Math.sqrt(v.reduce((s, x) => s + x * x, 0)); }
export function sub(a, b) { return a.map((x, i) => x - b[i]); }
export function maxAbsDiff(A, B) {
    let m = 0;
    for (let i = 0; i < A.length; i++) for (let j = 0; j < A[0].length; j++) m = Math.max(m, Math.abs(A[i][j] - B[i][j]));
    return m;
}
export function angleDeg(a, b) {
    const cr = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    return Math.atan2(norm(cr), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * R2D;
}
// Angle of a 3x3 rotation, from atan2(sin, cos): acos of the trace alone is
// ill-conditioned near 0 and turns the 1e-8 non-orthonormality of a Float32
// WebXR matrix into about 0.01 degrees.
export function rotAngleDeg(R) {
    const c = (R[0][0] + R[1][1] + R[2][2] - 1) / 2;
    const s = 0.5 * Math.hypot(R[2][1] - R[1][2], R[0][2] - R[2][0], R[1][0] - R[0][1]);
    return Math.atan2(s, c) * R2D;
}
export function det3(M) {
    return M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
}
