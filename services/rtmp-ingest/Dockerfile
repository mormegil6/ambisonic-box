# Edge RTMP ingest: stream-key auth + relay to earshot.
# alpine's nginx package is published for x86_64 and aarch64.

# The RTMP module is built here rather than taken from Alpine's nginx-mod-rtmp,
# from the same pinned v1.2.2 source as earshot's and with the same patch: v1.2.2
# stores the stream's frame rate as an integer, and under the default `meta on`
# this relay hands earshot metadata rebuilt from it, so 29.97 fps arrived as 29
# and the manifest said frameRate="29/1". nginx-rtmp-frame-rate.patch says where
# the change comes from; it must stay identical to earshot's copy
# (services/earshot/src/patches/, checked by tests/config/test_nginx_rtmp_patch.py).
# A second patch, here only, adds reason=stop or reason=disconnect to the done
# callbacks, so telemetry can tell a sender that stopped from one that crashed
# or lost its network (nginx-rtmp-end-reason.patch).
# NGINX_VERSION must be the version of Alpine's nginx package below: a dynamic
# module only loads into the nginx release it was built against, and the
# runtime stage stops the build if the two differ.
FROM alpine:3.25 AS rtmp-module
ARG NGINX_VERSION=1.30.9
ARG NGINX_SHA256=ac9d2bdee6da1f98e12eedf25775048dab2ca2253a4979f54f0402eaaf414039
ARG NGINX_RTMP_VERSION=1.2.2
ARG NGINX_RTMP_SHA256=07f19b7bffec5e357bb8820c63e5281debd45f5a2e6d46b1636d9202c3e09d78
RUN apk add --no-cache build-base curl linux-headers openssl-dev pcre2-dev zlib-dev
COPY nginx-rtmp-frame-rate.patch nginx-rtmp-end-reason.patch /tmp/
RUN cd /tmp && \
  curl -fsSL --retry 5 --retry-all-errors --retry-delay 15 -o nginx.tar.gz https://nginx.org/download/nginx-${NGINX_VERSION}.tar.gz && \
  echo "${NGINX_SHA256}  nginx.tar.gz" | sha256sum -c - && \
  curl -fsSL --retry 5 --retry-all-errors --retry-delay 15 -o rtmp.tar.gz https://github.com/arut/nginx-rtmp-module/archive/v${NGINX_RTMP_VERSION}.tar.gz && \
  echo "${NGINX_RTMP_SHA256}  rtmp.tar.gz" | sha256sum -c - && \
  tar zxf nginx.tar.gz && tar zxf rtmp.tar.gz && \
  patch -d nginx-rtmp-module-${NGINX_RTMP_VERSION} -p1 < nginx-rtmp-frame-rate.patch && \
  patch -d nginx-rtmp-module-${NGINX_RTMP_VERSION} -p1 < nginx-rtmp-end-reason.patch && \
  cd nginx-${NGINX_VERSION} && \
  ./configure --with-compat --with-threads --with-file-aio \
    --add-dynamic-module=/tmp/nginx-rtmp-module-${NGINX_RTMP_VERSION} \
    --with-cc-opt="-Wimplicit-fallthrough=0" && \
  make modules && cp objs/ngx_rtmp_module.so /tmp/

FROM alpine:3.25
ARG NGINX_VERSION=1.30.9

# Patch the base image's OS packages BEFORE installing. `apk add` resolves
# missing dependencies but never upgrades ones the base already carries: nginx
# depends on libssl3/libcrypto3, alpine:3.24.1 ships those at 3.5.7-r0, that
# satisfies the dependency, and apk leaves them. So this image kept scanning as
# 3.5.7-r0 and failing CVE-2026-14456 while Alpine v3.24 had 3.5.8-r0 available,
# and no amount of rebuilding changed it.
RUN apk upgrade --no-cache \
 && apk add --no-cache nginx gettext

COPY --from=rtmp-module /tmp/ngx_rtmp_module.so /usr/lib/nginx/modules/ngx_rtmp_module.so
# Stop here, not at container start, if Alpine's nginx has moved past
# NGINX_VERSION: bump NGINX_VERSION and NGINX_SHA256 above to match it.
RUN v=$(nginx -v 2>&1 | sed -n 's|^nginx version: nginx/||p') \
 && { [ "$v" = "${NGINX_VERSION}" ] || { echo "Alpine's nginx is $v, the RTMP module was built for ${NGINX_VERSION}" >&2; exit 1; }; } \
 && printf 'load_module /usr/lib/nginx/modules/ngx_rtmp_module.so;\nevents {}\nrtmp { server { listen 19350; } }\n' > /tmp/t.conf \
 && nginx -t -c /tmp/t.conf -e /dev/stderr && rm /tmp/t.conf

COPY nginx.conf.template /etc/nginx/nginx.conf.template
# guest endpoint snippets; the entrypoint includes them only when
# GUEST_ENABLED=1 (default: empty includes, no keyless application)
COPY guest-rtmp.conf /etc/nginx/guest-rtmp.conf.in
COPY guest-http.conf /etc/nginx/guest-http.conf.in
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 1935 8080

HEALTHCHECK --interval=10s --timeout=3s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1

ENTRYPOINT ["/entrypoint.sh"]
