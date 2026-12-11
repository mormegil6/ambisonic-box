#!/usr/bin/env bash
# Builds a DASH clip the player-audio tests play: 16-channel Opus (mapping
# family 255, 96 kb/s per channel, 20 ms frames, 2 s segments, fMP4), the shape
# earshot sends, beside a tiny H.264 video set, because the player reads the
# audio and video sets as a pair from the manifest.
#
# Two signals:
#
# tones: channel c carries a sine at 200 + 100*c Hz, gated on for 0.45 s of
# every 0.75 s. With 2 s segments that puts some segment boundaries in the
# middle of a tone and some in silence just before an onset. Measured on
# channel 0: decoded cold, a segment that starts inside a tone dips (0.11
# against 0.30 in its first 20 ms), one that starts at a tone's end peaks 1.3
# times the warm decode, and one that starts in silence 50 ms before an onset
# matches the warm decode from the onset on. None of that is loud enough for
# the judge to call it a thud, which is why the bursts signal exists.
#
# bursts: every channel carries its own pink noise (anoisesrc, seed c + 1),
# in 165 ms bursts twice a second, the envelope of scripts/make-projection-clips.py
# (27.5 ms raised-cosine rise, 110 ms hold, 27.5 ms fall) at its level (RMS
# 0.0413 at full level). Every burst starts on a multiple of 0.5 s, so every
# 2 s segment starts on an onset after 335 ms of digital silence. A decoder
# started cold there thuds: it has not seen the silence, so it decodes the
# onset far too loud, and its output stays further than the listening test's
# tolerance (2e-3) from the warm decode for the first 150 to 160 ms (segments
# 3 to 7, compared channels and all 16 alike). Measured on this
# clip, segments 2 to 4: the loudest channel peaks at 1.03 to 1.33 in the
# first 40 ms decoded cold, against 0.13 to 0.15 decoded after the segment
# before it. The shipped projection-360-2d VOD clip does the same (W 0.77 to
# 1.52 cold against 0.03 to 0.16 warm, segments 2 to 6), and so does this clip
# with its onsets moved 0.25 s off the segment starts not at all (0.006
# against 0.004). run.mjs checks the property every time it builds this clip.
#
# Usage: tests/player-audio/make-fixture.sh <out-dir> [timeline|duration] [seconds] [tones|bursts] [offset]
#   timeline  SegmentTimeline addressing (what earshot and the VOD clips use)
#   duration  @duration addressing (the other path the player supports)
#   offset    seconds of the signal to skip, so a second encoder run (a live
#             restart) carries different sound at the same media times
set -euo pipefail
out="${1:?usage: make-fixture.sh <out-dir> [timeline|duration] [seconds] [tones|bursts] [offset]}"
mode="${2:-timeline}"
secs="${3:-30}"
signal="${4:-tones}"
offset="${5:-0}"
case "$mode" in
    timeline) tl=1 ;;
    duration) tl=0 ;;
    *) echo "mode must be timeline or duration" >&2; exit 2 ;;
esac
rm -rf "$out"; mkdir -p "$out"
case "$signal" in
    tones)
        exprs=""
        for c in $(seq 0 15); do
            f=$((200 + 100 * c))
            e="0.3*sin(2*PI*${f}*(t+${offset}))*gt(mod(t+${offset}+0.01*${c},0.75),0.3)"
            exprs="${exprs:+${exprs}|}${e}"
        done
        audio=(-f lavfi -i "aevalsrc=exprs='${exprs}':s=48000:d=${secs}")
        amap=(-map 1:a)
        ;;
    bursts)
        # tau: time into the current 0.5 s period
        tau="mod(t+${offset},0.5)"
        env="if(lt(${tau},0.0275),0.5-0.5*cos(PI*${tau}/0.0275),if(lt(${tau},0.1375),1,if(lt(${tau},0.165),0.5+0.5*cos(PI*(${tau}-0.1375)/0.0275),0)))"
        graph="" ins="" ex=""
        for c in $(seq 0 15); do
            # amplitude 0.21 gives an RMS of 0.0413 (-27.7 dBFS) at full level
            graph="${graph}anoisesrc=color=pink:amplitude=0.21:seed=$((c + 1)):r=48000:d=$(awk "BEGIN { print ${secs} + ${offset} }")[n${c}];"
            ins="${ins}[n${c}]"
            ex="${ex:+${ex}|}val(${c})*${env}"
        done
        graph="${graph}${ins}amerge=inputs=16,atrim=start=${offset},asetpts=PTS-STARTPTS,aeval=exprs='${ex}'[a]"
        audio=(-filter_complex "$graph")
        amap=(-map '[a]')
        ;;
    *) echo "signal must be tones or bursts" >&2; exit 2 ;;
esac
ffmpeg -hide_banner -loglevel error -nostdin \
    -f lavfi -i "color=c=gray:s=64x32:r=25:d=${secs}" \
    "${audio[@]}" \
    -map 0:v "${amap[@]}" -t "$secs" \
    -c:v libx264 -preset ultrafast -g 50 -keyint_min 50 -sc_threshold 0 -pix_fmt yuv420p \
    -c:a libopus -b:a 1536k -mapping_family 255 -frame_duration 20 \
    -f dash -seg_duration 2 -use_timeline "$tl" -use_template 1 -dash_segment_type mp4 \
    -init_seg_name 'init-stream$RepresentationID$.m4s' \
    -media_seg_name 'chunk-stream$RepresentationID$-$Number%05d$.m4s' \
    "$out/manifest.mpd"
