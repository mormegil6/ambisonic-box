# earshot's FFmpeg and GPAC from the same pinned sources with the same patches,
# built with AddressSanitizer and UndefinedBehaviorSanitizer and with asserts.
# Debian, because Alpine's gcc has no AddressSanitizer. The build context is
# services/earshot/src; run.sh passes the versions and hashes from its Dockerfile.
FROM debian:trixie-slim AS base
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \
      build-essential ca-certificates curl nasm patch pkg-config python3 xz-utils \
      libopus-dev libvpx-dev libx264-dev libx265-dev zlib1g-dev >/dev/null
ENV SAN="-fsanitize=address,undefined -fno-omit-frame-pointer -g1"

FROM base AS gpac
ARG GPAC_COMMIT
ARG GPAC_SHA256
COPY patches/gpac/ /tmp/patches/
RUN cd /tmp && \
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 15 -o gpac.tar.gz https://github.com/gpac/gpac/archive/${GPAC_COMMIT}.tar.gz && \
    echo "${GPAC_SHA256}  gpac.tar.gz" | sha256sum -c - && \
    mkdir gpac && tar -xzf gpac.tar.gz --strip-components=1 -C gpac && \
    for p in patches/*.patch; do patch -s -d gpac -p1 -F0 < "$p" || exit 1; done && \
    cd gpac && \
    ./configure --prefix=/opt/gpac --use-zlib=system --enable-debug \
      --extra-cflags="$SAN" --extra-ldflags="-fsanitize=address,undefined" \
      --disable-all --disable-dvb4linux \
      --enable-log --enable-threads --enable-doc --enable-crypto --enable-parsers \
      --enable-isoff --enable-isoff-write --enable-isoff-frag \
      --enable-fin --enable-pin --enable-fout \
      --enable-mp4dmx --enable-mp4mx --enable-dasher && \
    make -j"$(nproc)" > make.log 2>&1 || { tail -30 make.log; exit 1; } && \
    install -D bin/gcc/gpac /opt/gpac/gpac && cp -a bin/gcc/libgpac.so* /opt/gpac/

# libx265 is not in earshot's FFmpeg; here it makes the H.265 test stream.
FROM base AS ffmpeg
ARG FFMPEG_VERSION
ARG FFMPEG_SHA256
COPY patches/ffmpeg/ /tmp/patches/
RUN cd /tmp && \
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 15 --connect-timeout 60 -o ffmpeg.tar.xz https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz && \
    echo "${FFMPEG_SHA256}  ffmpeg.tar.xz" | sha256sum -c - && tar -xJf ffmpeg.tar.xz && \
    cd ffmpeg-${FFMPEG_VERSION} && \
    for p in ../patches/*.patch; do patch -s -p1 -F0 < "$p" || exit 1; done && \
    export ASAN_OPTIONS=detect_leaks=0 && \
    ./configure --prefix=/opt/ffmpeg --enable-version3 --enable-gpl --disable-autodetect \
      --enable-zlib --enable-libx264 --enable-libopus --enable-libvpx --enable-libx265 \
      --disable-doc --disable-ffplay --disable-stripping \
      --extra-cflags="$SAN" --extra-ldflags="-fsanitize=address,undefined" && \
    make -j"$(nproc)" > make.log 2>&1 || { tail -30 make.log; exit 1; } && \
    make install > /dev/null

FROM base
COPY --from=gpac /opt/gpac /opt/gpac
COPY --from=ffmpeg /opt/ffmpeg/bin/ /opt/ffmpeg/bin/
COPY nginx-transcoder/dash-package.sh nginx-transcoder/direct-dash-gate.sh /usr/local/bin/
COPY nginx-transcoder/entrypoint.sh /usr/local/share/
ENV PATH=/opt/gpac:/opt/ffmpeg/bin:/usr/bin:/bin LD_LIBRARY_PATH=/opt/gpac
RUN gpac -p=0 -h dasher > /dev/null && ffmpeg -version | head -n 1
