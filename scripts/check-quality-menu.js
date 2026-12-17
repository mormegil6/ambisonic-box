#!/usr/bin/env node
//
// Behavioural check on the player's resolution menu. Loads a /vod/ page for real
// and drives the menu, because the failure this exists to catch is invisible to
// every cheaper check.
//
// WHY. On 2026-08-08 a regex edit applied across the four copies of
// videojs-http-source-selector that patch-package maintains (src/ plus three
// rolled-up dist/ builds) landed in the wrong function in one of them. It threw
// inside createItems() and took the resolution selector off the control bar on
// the live site. Nothing failed loudly: the bundle built, the size was right,
// and the patched identifier was present in the source. Only loading the page
// and looking at the menu finds this.
//
// TWO TRAPS, both of which cost real time and are the reason this file is
// written the way it is:
//
//   1. Find the menu by CONTENT, never by class. `vjs-http-source-selector` is
//      a class video.js puts on the <video-js> ROOT element, not on the menu, so
//      a harness scoped to `.vjs-http-source-selector .vjs-menu-item` silently
//      reports the CAPTIONS menu instead and prints confident nonsense.
//   2. Do not verify a minified bundle by grepping for your own identifiers -
//      terser renames them. Assert on emitted code shape.
//
// WHAT IT EXPECTS. Since hoast360 3c55a5e (2026-08-16) the menu follows the
// plugin's own semantics: exactly one entry is ticked at every moment, and in
// adaptive mode that entry is the rung actually playing, not Auto. So this
// checks that one entry is ticked on load, that a clicked rung is both ticked
// and the picture's real height, and that after Auto exactly one rung is
// ticked and it is the one playing. Until 2026-12-10 this file still expected
// Auto to be ticked and failed against a correct player.
//
// Usage:  node scripts/check-quality-menu.js [url]        default: the local stack
// Exits non-zero on failure, so it drops straight into CI.

const { chromium } = require('playwright-core');

const URL = process.argv[2] || 'http://127.0.0.1:8080/vod/';
const SETTLE_MS = 11000;   // ABR needs to have parsed the manifest and built the list
const SWITCH_MS = 12000; // longest wait for a clicked rung to reach the screen

// Locate the quality menu by what is IN it. Runs in page context.
const findMenu = () => {
    const menus = [...document.querySelectorAll('.vjs-menu')];
    return menus.find(m => [...m.querySelectorAll('.vjs-menu-item')]
        .some(i => /^(Auto|\d+p)\b/.test(i.textContent.trim()))) || null;
};

const readItems = () => {
    const menus = [...document.querySelectorAll('.vjs-menu')];
    const m = menus.find(x => [...x.querySelectorAll('.vjs-menu-item')]
        .some(i => /^(Auto|\d+p)\b/.test(i.textContent.trim())));
    if (!m) return null;
    // Only the quality entries: since v1.7.0 the same cog menu opens with the
    // page's own on/off items (addSettingsToggle, e.g. "Normalise loudness"),
    // which are ticked by their own state and are not part of this check.
    return [...m.querySelectorAll('.vjs-menu-item')]
        .filter(i => /^(Auto|\d+p)\b/.test(i.textContent.trim())).map(i => ({
        label: i.textContent.trim().split(',')[0],
        selected: i.classList.contains('vjs-selected'),
    }));
};

const fmt = items => items.map(i => (i.selected ? `[${i.label}]` : i.label)).join('  ');
const selectedLabels = items => items.filter(i => i.selected).map(i => i.label);

(async () => {
    // Muted, and allowed to start without a gesture, since the picture has to
    // play for its height to say which rung is on screen.
    const browser = await chromium.launch({
        args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
    });
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));

    // Cache-bust: a stale bundle passing this check is the worst possible outcome.
    await page.goto(`${URL}?cb=${Date.now()}`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForTimeout(SETTLE_MS);

    const failures = [];
    const note = m => { failures.push(m); console.log(`  FAIL  ${m}`); };

    const present = await page.evaluate(findMenu);
    if (!present) {
        note('no quality menu on the page at all (this is the createItems() throw)');
        if (pageErrors.length) console.log(`  page errors: ${pageErrors.join(' | ').slice(0, 300)}`);
        await browser.close();
        process.exit(1);
    }

    let items = await page.evaluate(readItems);
    console.log(`  on load      : ${fmt(items)}`);

    if (items.length < 2) note(`only ${items.length} entry in the menu, expected several rungs plus Auto`);
    if (!items.some(i => i.label === 'Auto')) note('no Auto entry');

    // The 2026-08-08 ask was that the menu never opens with nothing ticked.
    const onLoad = selectedLabels(items);
    if (onLoad.length !== 1) {
        note(`on load expected exactly one entry ticked, got [${onLoad.join(', ')}]`);
    }

    await page.evaluate(() => {
        const big = document.querySelector('.vjs-big-play-button');
        if (big) big.click(); else document.querySelector('video').play();
    });
    const playingHeight = () => page.evaluate(() => {
        const v = document.querySelector('video');
        return v && !v.paused ? v.videoHeight : 0;
    });

    // Pick two real rungs off the page rather than hardcoding a ladder that changes.
    const rungs = items.filter(i => /^\d+p$/.test(i.label)).map(i => i.label);
    const probes = [rungs[Math.floor(rungs.length / 3)], rungs[Math.floor((2 * rungs.length) / 3)], 'Auto']
        .filter(Boolean);

    for (const label of probes) {
        const clicked = await page.evaluate((l) => {
            const menus = [...document.querySelectorAll('.vjs-menu')];
            const m = menus.find(x => [...x.querySelectorAll('.vjs-menu-item')]
                .some(i => /^(Auto|\d+p)\b/.test(i.textContent.trim())));
            const it = [...m.querySelectorAll('.vjs-menu-item')]
                .find(i => i.textContent.trim().startsWith(l));
            if (!it) return false;
            it.click();
            return true;
        }, label);
        if (!clicked) { note(`could not click ${label}`); continue; }

        // A switch takes a moment to reach the screen, and after Auto the menu
        // ticks dash.js's choice a little before that choice is on screen, so
        // wait until the tick and the picture agree, up to SWITCH_MS.
        let sel = [], height = 0;
        for (let waited = 0; waited <= SWITCH_MS; waited += 500) {
            await page.waitForTimeout(500);
            items = await page.evaluate(readItems);
            sel = selectedLabels(items);
            height = await playingHeight();
            if (sel.length === 1 && `${height}p` === sel[0] && (label === 'Auto' || sel[0] === label)) break;
        }
        console.log(`  after ${label.padEnd(8)}: ${fmt(items)}  (picture ${height} high)`);

        // The original bug: every rung ever clicked stayed ticked.
        if (sel.length !== 1) note(`after clicking ${label}, ${sel.length} items are selected (expected 1): [${sel.join(', ')}]`);
        else if (label !== 'Auto' && sel[0] !== label) note(`after clicking ${label}, [${sel[0]}] is selected instead`);
        else if (label === 'Auto' && sel[0] === 'Auto') note('after clicking Auto, Auto is ticked instead of the rung playing');
        else if (!height) note(`after clicking ${label}, the picture is not playing`);
        else if (`${height}p` !== sel[0]) note(`after clicking ${label}, [${sel[0]}] is ticked but the picture is ${height} high`);
    }

    if (pageErrors.length) console.log(`  page errors: ${pageErrors.join(' | ').slice(0, 300)}`);
    await browser.close();

    console.log(failures.length ? `\n  ${failures.length} failure(s)` : '\n  PASS');
    process.exit(failures.length ? 1 : 0);
})().catch(e => { console.log(`  ERROR ${e.message}`); process.exit(1); });
