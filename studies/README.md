# Studies

Each folder here is one measurement that answered one question, and each has the same two files. README.md gives the question and how to repeat the measurement: what you need, the commands, and what each file is. RESULTS.md gives what was found, how it was measured, and where the finding stops.

Automated pass-or-fail checks live in [tests/](../tests/).

| Study | Question | Answer | Measured |
|---|---|---|---|
| [segment-duration](segment-duration/) | How long should a live DASH segment be, and does the length change sound against picture? | 2 s. The length makes no difference to sync; 2 s wins on bitrate and on keeping the buffer full. | June 2026 |
| [opus-compression](opus-compression/) | Would lowering libopus `-compression_level` from 10 to 5 save CPU worth having? | No. It saves 0.9 % of one core, and solo piano gets measurably worse. Leave it unset. | August 2026 |
| [aac-bitrate](aac-bitrate/) | Where does 16-channel AAC contribution audio start to lose quality, and where does 96 kbit/s per channel sit on that curve? | Quality keeps rising up to 160 kbit/s per channel with no knee. Above 96, each extra kbit/s reaches the viewer with less benefit than it costs on the uplink. | August 2026 |
| [av-offset](av-offset/) | How far apart are the sound and the picture when they reach the viewer? | The sound arrives first, 34 to 78 ms ahead in this player with its 360° picture, depending on the screen and the browser. The browser's own timing cannot see this. | November and December 2026 |
| [rotator](rotator/) | Does the player turn the sound field the right way when the viewer looks up, down or tilts their head? | Turning left and right is right; looking up or down and tilting are backwards. Four minus signs fix it. | December 2026 |
