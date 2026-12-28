# shellcheck shell=sh
# No shebang on purpose: this is a fragment, never executed on its own. The
# directive above tells shellcheck which dialect to check it as, since it
# cannot infer one without a shebang.
#
# Shared ffmpeg graph for the synthesised spherical demo loop. Sourced by the
# loop-source entrypoint (in-container synthesis) and scripts/make-demo-loop.sh
# (host utility), so both produce the identical file.
#
# Video: the testsrc2 pattern as a genuinely FLAT screen inside the sphere.
# v360 treats the pattern as a rectilinear (gnomonic, input=flat) image with a
# 75x37.5 degree field of view and maps it into the equirectangular frame; after
# the player textures the sphere, straight edges render straight, like a
# planar screen floating at the front direction, black everywhere else.
# (Pasting the rectangle into the equirect canvas directly gives a
# constant-angular-size patch instead, which the viewport shows as a bowed,
# theatre-curved band.) No text labels: the PCE ffmpeg build has no freetype;
# the proper orientation card remains scripts/make-360-testcard.py.
#
# Audio: ONE mono 440 Hz source encoded to 3rd-order Ambisonics (SN3D/ACN,
# AmbiX) with time-varying gains via aeval: it orbits the listener once every
# 15 s with a +/-30 degree elevation wobble every 10 s seconds,
# so turning your head (or dragging the view) audibly moves the tone. The
# encoding coefficients are the closed-form SN3D spherical harmonics,
# evaluated in double precision and rounded to the 7-decimal literals baked
# in below.
#
# Loop seam: with DEMO_DUR a multiple of 30 s, the orbit (15 s), the wobble
# (10 s) and the 440 Hz carrier all complete integer cycles, so -stream_loop
# repeats with no click and no spatial jump. (testsrc2's timestamp overlay
# still visibly resets; it is a test pattern, that is fine.)
#
# Provides: DEMO_GRAPH (filter_complex string) and DEMO_ENC (codec args) for:
#   ffmpeg -filter_complex "$DEMO_GRAPH" -map '[out0]' -map '[out1]' $DEMO_ENC out.mp4

DEMO_DUR="${DEMO_DUR:-60}"

# angle expressions (ffmpeg expression syntax; PI is predefined)
_TH="(2*PI*t/15)"                      # azimuth: one orbit / 15 s, CCW from front
_PH="(PI/6*sin(2*PI*t/10))"            # elevation: +/-30 deg, 10 s period
_G="0.5"                               # master gain

# SN3D/ACN (AmbiX) gains, constants precomputed so no sqrt() in the exprs:
# 0.8660254=sqrt(3)/2  0.6123724=sqrt(3/8)  0.7905694=sqrt(5/8)  1.9364917=sqrt(15)/2
_A="val(0)*${_G}"
_E0="${_A}"
_E1="${_A}*sin(${_TH})*cos(${_PH})"
_E2="${_A}*sin(${_PH})"
_E3="${_A}*cos(${_TH})*cos(${_PH})"
_E4="${_A}*0.8660254*sin(2*${_TH})*cos(${_PH})*cos(${_PH})"
_E5="${_A}*0.8660254*sin(${_TH})*sin(2*${_PH})"
_E6="${_A}*(3*sin(${_PH})*sin(${_PH})-1)/2"
_E7="${_A}*0.8660254*cos(${_TH})*sin(2*${_PH})"
_E8="${_A}*0.8660254*cos(2*${_TH})*cos(${_PH})*cos(${_PH})"
_E9="${_A}*0.7905694*sin(3*${_TH})*cos(${_PH})*cos(${_PH})*cos(${_PH})"
_E10="${_A}*1.9364917*sin(2*${_TH})*sin(${_PH})*cos(${_PH})*cos(${_PH})"
_E11="${_A}*0.6123724*sin(${_TH})*cos(${_PH})*(5*sin(${_PH})*sin(${_PH})-1)"
_E12="${_A}*sin(${_PH})*(5*sin(${_PH})*sin(${_PH})-3)/2"
_E13="${_A}*0.6123724*cos(${_TH})*cos(${_PH})*(5*sin(${_PH})*sin(${_PH})-1)"
_E14="${_A}*1.9364917*cos(2*${_TH})*sin(${_PH})*cos(${_PH})*cos(${_PH})"
_E15="${_A}*0.7905694*cos(3*${_TH})*cos(${_PH})*cos(${_PH})*cos(${_PH})"

# The scripts that source this file use it.
# shellcheck disable=SC2034
DEMO_GRAPH="color=c=black:size=2048x1024:rate=30:duration=${DEMO_DUR}[bg];\
testsrc2=size=512x256:rate=30:duration=${DEMO_DUR},format=rgba,\
v360=input=flat:ih_fov=75:iv_fov=37.5:output=equirect:w=2048:h=1024:alpha_mask=1[scr];\
[bg][scr]overlay=shortest=1[out0];\
sine=frequency=440:sample_rate=48000:duration=${DEMO_DUR}[a0];\
[a0]aeval=exprs='${_E0}|${_E1}|${_E2}|${_E3}|${_E4}|${_E5}|${_E6}|${_E7}|${_E8}|${_E9}|${_E10}|${_E11}|${_E12}|${_E13}|${_E14}|${_E15}':channel_layout=hexadecagonal,\
channelmap=map=0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15:channel_layout=ambisonic 3[out1]"

# H.264 + 16-ch AAC (PCE): the contribution format the RTMP leg requires.
# The channelmap above retags the 16 channels "ambisonic 3", channel for
# channel, which is what they are and the only 16-channel layout FFmpeg 9.1's
# AAC encoder takes (it writes the ambisonic PCE added by FFmpeg#24218 and
# refuses hexadecagonal). aeval itself cannot take that layout: given
# channel_layout=ambisonic 3 it outputs an unnamed "16 channels", which the
# encoder refuses (measured on 9.1, 2026-12-12). No -ac 16:
# on 9.1 that means the 9.1.6 layout, so ffmpeg would remix the sound field
# into it. (On FFmpeg 7.1 the opposite held for this aeval graph: -ac 16 was
# needed, or the PCE came out malformed.)
# NB: word-splitting of this string is intentional at the call site.
# The scripts that source this file use it.
# shellcheck disable=SC2034
DEMO_ENC="-c:v libx264 -preset veryfast -pix_fmt yuv420p -b:v 1M -g 60 -keyint_min 60 -c:a aac -strict -2 -b:a 512k -movflags +faststart"
