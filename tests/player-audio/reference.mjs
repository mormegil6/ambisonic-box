// The sound the player should produce: the fixture's audio decoded in one
// continuous pass, as a decoder fed the whole stream in order produces it.
// ffmpeg drops the Opus pre-skip, so sample q is encoded sample q plus that
// lead (run.mjs measures the lead rather than assuming it); which media time
// each sample belongs at is worked out in run.mjs, from the container's own
// timestamps (containerPlacement) or from the manifest (manifestPlacement).
//
// Decoded by ffmpeg's libopus decoder from the audio init segment and every
// media segment joined into one fragmented MP4, independently of the player's
// own demuxer, so a demuxing fault cannot hide by appearing in the reference
// too. The decoder is not independent: the player's WASM build is libopus as
// well, so a fault in libopus itself would appear on both sides.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function decodeReference(dir, initName, segNames, chs) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'player-audio-ref-'));
    const joined = path.join(tmp, 'audio.mp4');
    try {
        fs.writeFileSync(joined, Buffer.concat([initName, ...segNames].map(f => fs.readFileSync(path.join(dir, f)))));
        const pan = chs.length + 'c|' + chs.map((c, i) => 'c' + i + '=c' + c).join('|');
        const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
            '-c:a', 'libopus', '-i', joined, '-af', 'pan=' + pan,
            '-f', 'f32le', '-acodec', 'pcm_f32le', '-ar', '48000', '-'], { maxBuffer: 1 << 30 });
        const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
        const n = all.length / chs.length;
        const out = chs.map(() => new Float32Array(n));
        for (let i = 0; i < n; i++) for (let c = 0; c < chs.length; c++) out[c][i] = all[i * chs.length + c];
        return out;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}
