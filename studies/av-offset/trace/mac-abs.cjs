// Light and sound of this Mac, each on the Mac's own clock: mac-abs.html's flashes and beeps, recorded by the Pi with its clock (trec.py),
// Pi and Mac clocks compared before and after (tsync.py). usage: node mac-abs.cjs <tag> <chrome|safari> <gl|dom>   env WIN=x,y  PD= (Pi directory)
const { chromium } = require('playwright-core');
const { execFileSync, execFile, spawn } = require('child_process'), http = require('http'), fs = require('fs'), path = require('path');
const [tag, br, view] = process.argv.slice(2), WIN = process.env.WIN || '80,60', PI = 'pi-hole', R = path.join(__dirname, '../runs', tag), TR = __dirname;
const PD = '/tmp', sleep = ms => new Promise(r => setTimeout(r, ms)), PORT = 8787;
const sync = n => fs.writeFileSync(`${R}.psync${n}.json`, execFileSync('python3', [path.join(TR, 'tsync.py'), 'ssh:' + PI, '200'], { encoding: 'utf8' }));
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }); r.end(fs.readFileSync(path.join(__dirname, 'mac-abs.html'))); }).listen(PORT, '127.0.0.1');
  const url = `http://127.0.0.1:${PORT}/mac-abs.html?view=${view}`; let ev, end;
  sync(0);
  const fd = fs.openSync(path.join(TR, 'trec.py'), 'r'), rec = spawn('ssh', [PI, `PI_CARD=hw:3,0 python3 - ${PD}/${tag} 46 >/dev/null`], { stdio: [fd, 'ignore', 'inherit'] }), done = new Promise(r => rec.on('close', r)); await sleep(1500);
  if (br === 'chrome') {
    const b = await chromium.launch({ channel: 'chrome', headless: false, args: ['--window-position=' + WIN, '--autoplay-policy=no-user-gesture-required'] }), p = await (await b.newContext({ viewport: { width: 1100, height: 700 } })).newPage();
    await p.goto(url); await p.bringToFront(); ev = f => p.evaluate(`(${f})()`); end = () => b.close();
  } else {
    const d = spawn('safaridriver', ['-p', '4452'], { stdio: 'ignore' }), B = 'http://127.0.0.1:4452'; let s;
    const call = async (m, u, b) => { const j = await (await fetch(B + u, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json(); if (j.value && j.value.error) throw new Error(j.value.message); return j.value; };
    for (let i = 0; i < 40; i++) { try { await fetch(B + '/status'); break; } catch { await sleep(250); } }
    s = '/session/' + (await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', 'webkit:alwaysAllowAutoplay': true } } })).sessionId;
    const [x, y] = WIN.split(',').map(Number); await call('POST', s + '/window/rect', { x, y, width: 1100, height: 800 }); await call('POST', s + '/url', { url });
    const el = Object.values(await call('POST', s + '/element', { using: 'css selector', value: '#v' }))[0]; await call('POST', s + `/element/${el}/click`, {});
    ev = f => call('POST', s + '/execute/sync', { script: `return (${f})()`, args: [] }); end = async () => { await call('DELETE', s); d.kill(); };
  }
  await sleep(500); await ev('() => { window.__start(); return 1; }');
  for (let i = 0; i < 90 && !(await ev('() => window.__done')); i++) await sleep(500);
  const o = await ev('() => ({ log: window.__log, w0: window.__w0, w1: window.__w1, rf: window.__rf, ua: navigator.userAgent, coi: crossOriginIsolated })');
  await end(); await done; sync(1); srv.close();
  fs.writeFileSync(R + '.json', JSON.stringify({ tag, exe: br, clip: 'pt-' + view, ...o }));
  for (const e of ['.wav', '.clock.json']) fs.writeFileSync(R + (e === '.wav' ? '.rig.wav' : e), execFileSync('ssh', [PI, `cat ${PD}/${tag}${e}; rm ${PD}/${tag}${e}`], { maxBuffer: 1 << 28 }));
  process.exit(0);
})().catch(e => { console.error('FAILED', e.stack); process.exit(1); });
