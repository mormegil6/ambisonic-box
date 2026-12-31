// Local reverse proxy: serves the production VOD page, with the colortones fixtures (and optionally another player bundle) substituted.
import http from 'http'; import fs from 'fs'; import path from 'path'; import { createRequire } from 'module';
const require = createRequire(import.meta.url); const { INSTRUMENT } = require('./page-probes.cjs');
const here = path.dirname(new URL(import.meta.url).pathname);
// probe: put the frame probe (page-probes.cjs) into the page. It reads every frame back, which on a Zenfone 9 put the 360
// view one refresh (7 ms) later than a viewer has it (measured 2026-12-30), so a rig run leaves it out.
export function startProxy({ port, clip, bundle, base = 'https://stream.bmroz.eu', probe = true }) {
  const fx = path.join(here, 'fx-' + clip);
  const bundleTag = bundle ? fs.statSync(bundle).mtimeMs.toString(36).replace('.', '') : '';
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      // the binaural filters: each request logged when it comes in and when it is answered, so a stalled one shows
      if (u.pathname.startsWith('/irs/')) { const t0 = Date.now(); console.log('irs >', u.pathname); res.on('finish', () => console.log('irs <', u.pathname, res.statusCode, Date.now() - t0, 'ms')); res.on('close', () => { if (!res.writableFinished) console.log('irs X', u.pathname, 'closed unanswered after', Date.now() - t0, 'ms'); }); }
      const iso = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
      if (u.pathname.startsWith('/vod-dash/colortones/') && !u.pathname.endsWith('.vtt')) {
        const name = u.pathname.split('/').pop(); const f = path.join(fx, name === 'colortones.mpd' ? 'vod.mpd' : name);
        if (!fs.existsSync(f)) { res.writeHead(404, iso); return res.end(); }
        const buf = fs.readFileSync(f);
        res.writeHead(200, { ...iso, 'Content-Type': f.endsWith('.mpd') ? 'application/dash+xml' : 'video/mp4', 'Content-Length': buf.length, 'Accept-Ranges': 'none' });
        return res.end(req.method === 'HEAD' ? undefined : buf);
      }
      if (bundle && u.pathname === '/dist/hoast360.bundle.js') {
        const buf = fs.readFileSync(bundle);
        res.writeHead(200, { ...iso, 'Content-Type': 'application/javascript', 'Content-Length': buf.length }); return res.end(buf);
      }
      const headers = {}; for (const h of ['accept', 'accept-language', 'range', 'user-agent']) if (req.headers[h]) headers[h] = req.headers[h];
      const r = await fetch((base || 'https://stream.bmroz.eu') + req.url, { method: req.method, headers, redirect: 'manual' });
      const out = {}; r.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'strict-transport-security', ...(probe ? ['content-security-policy'] : [])].includes(k)) out[k] = v; });
      // the page's policy (since v1.7.1) refuses inline scripts, the probe included, without any error here: dropped with it
      let body = Buffer.from(await r.arrayBuffer());
      if (u.pathname === '/brand.json') {   // keep VOD same-origin (production offloads it to vod.bmroz.eu) and send no analytics beacon
        try { const j = JSON.parse(body.toString('utf8')); delete j.vodBase; delete j.webAnalyticsToken; body = Buffer.from(JSON.stringify(j)); } catch (_) {}
      }
      if ((u.pathname === '/' || u.pathname.startsWith('/vod')) && (r.headers.get('content-type') || '').includes('text/html')) {
        let html = body.toString('utf8');
        if (probe) html = html.replace('<head>', '<head><script>' + INSTRUMENT + '</script>');
        // NO_WEBGL=1: the page gets no WebGL context, as Chrome on the OnePlus 5T sometimes refuses one (measured
        // 2026-12-14, an earlier player tab still holding its own); tests the player's plain-video fallback on demand
        if (process.env.NO_WEBGL === '1') html = html.replace('<head>', '<head><script>(() => { const g = HTMLCanvasElement.prototype.getContext;'
          + " HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/i.test(t) ? null : g.call(this, t, ...a); }; })();</script>");
        // a substituted bundle gets its own URL: the page's /dist/hoast360.bundle.js?v=<hash> is cached by the phone's
        // Chrome from earlier runs through this proxy (production marks it immutable), so the request never came here
        if (bundle) html = html.replace('/dist/hoast360.bundle.js?v=', '/dist/hoast360.bundle.js?alt=' + bundleTag + '&v=');
        body = Buffer.from(html);
      }
      res.writeHead(r.status, { ...out, 'Content-Length': body.length }); res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) { console.error('proxy:', req.url, e); res.writeHead(502); res.end('proxy: the request failed, see the terminal'); }
  });
  return new Promise(ok => server.listen(port, '127.0.0.1', () => ok(server)));
}
