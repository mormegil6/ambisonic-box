# Studies

Each folder here is one measurement that answered one question, and each has at least the same two files. README.md gives the question and how to repeat the measurement: what you need, the commands, and what each file is. RESULTS.md gives what was found, how it was measured, and where the finding stops. A study measured over many days keeps RESULTS.md to the current state and its dated record in HISTORY.md (av-offset).

Automated pass-or-fail checks live in [tests/](../tests/).

| Study | Question | Answer | Measured |
|---|---|---|---|
| [segment-duration](segment-duration/) | How long should a live DASH segment be, and does the length change sound against picture? | 2 s. The length makes no difference to sync; 2 s wins on bitrate and on keeping the buffer full. | June 2026 |
| [opus-compression](opus-compression/) | Would lowering libopus `-compression_level` from 10 to 5 save CPU worth having? | No. It saves 0.9 % of one core, and solo piano gets measurably worse. Leave it unset. | August 2026 |
| [aac-bitrate](aac-bitrate/) | Where does 16-channel AAC contribution audio start to lose quality, and where does 96 kbit/s per channel sit on that curve? | Quality keeps rising up to 160 kbit/s per channel with no knee. Above 96, each extra kbit/s reaches the viewer with less benefit than it costs on the uplink. | August 2026 |
| [av-offset](av-offset/) | How far apart are the sound and the picture when they reach the viewer? | On a Zenfone 9 through the headphone jack, within 17 ms on v1.6.3. On the iPhone and the Mac the 360° picture still comes 40 to 50 ms after the sound. The browser's own timing cannot see this, and Chrome reports a display time that leaves out the compositor's wait. | November and December 2026 |
| [rotator](rotator/) | Does the player turn the sound field the right way when the viewer looks up, down or tilts their head? | Turning left and right is right; looking up or down and tilting are backwards. Four minus signs fix it. | December 2026 |
| [normalisation](normalisation/) | Do HOAST360's decoding filters expect the same normalisation as the content? | No. The filters were made for N3D and the content is SN3D, so orders 1 to 4 reached the decoder 4.8 to 9.5 dB too weak. A gain of sqrt(2n + 1) per channel fixes it (v1.7.0). | December 2026 |
| [loudness](loudness/) | How should the loudness of an ambisonic programme be measured, and can the server estimate it from W alone? | On the player's headphone render, with the decoder named; two loudspeaker layouts disagree by 2.7 to 5.7 LU. W plus a fixed offset per order comes within about ±1 LU on recordings. | December 2026 |
| [opus-family-2](opus-family-2/) | Does Opus channel mapping family 2, the ambisonic one, decode in browsers as family 255 does? | Yes, with every channel in place, in Chrome, Edge and Firefox, and in Safari through the player's WASM decoder. An iPhone is not yet checked. | December 2026 |
| [filters-48k](filters-48k/) | Does resampling HOAST360's 44.1 kHz filters to 48 kHz in the browser change them? | Not below 17 kHz (0.2 dB at most). From 18 kHz up each browser rolls the top off in its own way. | December 2026 |
| [av-sync](av-sync/) | How far apart does each stage put the sound and the picture, from the sender to the DASH segments? | The stack moves the sound by 0 to 1.4 ms on every route and with both packagers. OBS sending a file from a Media Source puts it 25 to 47 ms early on its own, from how it times audio after a reset. | December 2026 |
