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
