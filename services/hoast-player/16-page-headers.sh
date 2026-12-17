#!/bin/sh
# Writes /etc/nginx/page-headers.conf, the headers that only the pages carry
# (the player at / and /vod/, the check pages at /check/): the Content
# Security Policy, the Permissions-Policy and X-Frame-Options.
#
# The policy names every place the page may load from, and two of them come
# from the deployment's brand.json: vodBase, where the on-demand clips are
# fetched from, and webAnalyticsToken, which loads Cloudflare's analytics
# script on the VOD page. brand.json is read here, once, so a changed vodBase
# or token reaches the policy at the next restart of this container, not
# before (until then the clips or the analytics are refused, and the browser
# console names the directive).
#
# What the policy allows and why:
#   script-src 'self'         the page's own files only: no inline script, no
#                             event-handler attribute, no eval
#   'wasm-unsafe-eval'        compiling the WebAssembly Opus decoder
#   style-src 'unsafe-inline' video.js and the bundle's own CSS insert <style>
#                             elements and style attributes at run time
#   font-src data:            video.js carries its icon font as a data: URL
#   media-src / worker-src blob:  MediaSource playback and the decoder's worker
#   frame-ancestors 'self'    no other site can frame the page
set -eu

# (both overridable for tests/player-page/test_security_headers.py)
BRAND=${BRAND_JSON:-/usr/share/nginx/html/brand.json}
OUT=${PAGE_HEADERS_OUT:-/etc/nginx/page-headers.conf}

# scheme://host[:port] of an http(s) URL; empty for anything else, so a value
# cannot carry a quote, a space, a line break or a semicolon into the header
origin_of() {
    [ "$(printf '%s' "$1" | tr -d '[:space:][:cntrl:]')" = "$1" ] || return 0
    printf '%s' "$1" | sed -n -E 's#^(https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?)(/.*)?$#\1#p'
}

vod='' cf='' favicon=''
if [ -f "$BRAND" ]; then
    if ! jq -e 'type == "object"' "$BRAND" >/dev/null 2>&1; then
        echo "[hoast-player] brand.json is not a JSON object; the page policy names no extra sources" >&2
    else
        v=$(jq -r 'if (.vodBase | type) == "string" then .vodBase else "" end' "$BRAND")
        if [ -n "$v" ]; then
            vod=$(origin_of "$v")
            [ -n "$vod" ] || echo "[hoast-player] brand.json vodBase '$v' is not an http(s) URL; on-demand clips from it will be refused" >&2
        fi
        t=$(jq -r 'if (.webAnalyticsToken | type) == "string" then .webAnalyticsToken else "" end' "$BRAND")
        [ -n "$t" ] && cf=1
        f=$(jq -r 'if (.favicon | type) == "string" then .favicon else "" end' "$BRAND")
        favicon=$(origin_of "$f")
    fi
fi

script="'self' 'wasm-unsafe-eval'"
connect="'self'"
media="'self' blob:"
img="'self' data: blob:"
if [ -n "$vod" ]; then
    connect="$connect $vod"; media="$media $vod"; img="$img $vod"
fi
if [ -n "$cf" ]; then
    script="$script https://static.cloudflareinsights.com"
    connect="$connect https://cloudflareinsights.com"
fi
[ -n "$favicon" ] && [ "$favicon" != "$vod" ] && img="$img $favicon"

csp="default-src 'self'; script-src $script; style-src 'self' 'unsafe-inline'; img-src $img; font-src 'self' data:; media-src $media; connect-src $connect; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"

cat > "$OUT" <<EOF
# Written by /docker-entrypoint.d/16-page-headers.sh at container start.
add_header Content-Security-Policy "$csp" always;
add_header Permissions-Policy "accelerometer=(self), gyroscope=(self), magnetometer=(self), xr-spatial-tracking=(self), fullscreen=(self), autoplay=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=()" always;
add_header X-Frame-Options SAMEORIGIN always;
EOF
echo "[hoast-player] page policy: $csp"
