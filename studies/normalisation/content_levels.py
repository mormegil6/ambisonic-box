# The normalisation of ambisonic content, from its own statistics. For sound from any mix of directions, the mean
# energy per channel of order n is the same for every order in N3D, and falls as 1/(2n + 1) in SN3D: 0, -4.8, -7.0,
# -8.5, -9.5 dB for orders 0 to 4. Real recordings are not perfectly diffuse, so expect a few tenths of a dB either way.
#
#   python3 content_levels.py <audio or video file> [seconds, default 60]
#
# Needs numpy and ffmpeg on the PATH. Reads the file's first audio stream (any channel count that is a square).
import subprocess, sys
import numpy as np

f = sys.argv[1]
secs = sys.argv[2] if len(sys.argv) > 2 else '60'
ch = int(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels',
                         '-of', 'csv=p=0', f], capture_output=True, text=True).stdout.strip())
order = int(round(np.sqrt(ch))) - 1
assert (order + 1) ** 2 == ch, f'{ch} channels is not an ambisonic channel count'
raw = subprocess.run(['ffmpeg', '-v', 'error', '-t', secs, '-i', f, '-map', '0:a:0', '-f', 'f32le', '-acodec', 'pcm_f32le', '-'],
                     capture_output=True).stdout
x = np.frombuffer(raw, np.float32).reshape(-1, ch).astype(float)
e = (x ** 2).mean(0)
lv = [10 * np.log10(np.mean(e[n * n:(n + 1) ** 2])) for n in range(order + 1)]
print(f'{f.split("/")[-1]}: {len(x) / 48000:.0f} s, {ch} channels, mean energy per channel by order, dB re order 0')
print('  measured  ' + ' '.join(f'{v - lv[0]:6.1f}' for v in lv))
print('  SN3D      ' + ' '.join(f'{-10 * np.log10(2 * n + 1):6.1f}' for n in range(order + 1)))
print('  N3D       ' + ' '.join(f'{0.0:6.1f}' for n in range(order + 1)))
