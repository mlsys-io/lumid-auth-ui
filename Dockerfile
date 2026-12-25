# Previous release image, whose hashed assets we keep serving (see the `keep` stage). CD passes the last
# tag; the default is a tiny image with no assets, so a local `docker build .` still works.
ARG PREV_IMAGE=alpine:3.20
FROM --platform=linux/amd64 ${PREV_IMAGE} AS prev

FROM --platform=linux/amd64 alpine:3.20 AS keep
# Hashed chunks of the previous build(s), minus anything older than 14 days. A tab opened on the previous release
# lazy-loads chunks by hash; without them every navigation after a rollout 404s into a white screen until the user
# reloads (round-2 tester). Each image carries the previous image's kept set, so the chain is self-limiting.
RUN --mount=from=prev,source=/,target=/prev \
    mkdir -p /keep && \
    (cp -a /prev/usr/share/nginx/html/assets/. /keep/ 2>/dev/null || true) && \
    find /keep -type f -mtime +14 -delete

FROM --platform=linux/amd64 node:22-alpine AS builder
WORKDIR /app
# Build args control where the SPA serves from. Defaults match the
# lum.id deploy (assets under /auth/, no router basename). The xp.io/go
# deploy overrides both to /go via lumid_ui_go/docker-compose.yml.
ARG BASE_PATH=/auth/
ARG VITE_ROUTER_BASE_PATH=
ENV BASE_PATH=$BASE_PATH
ENV VITE_ROUTER_BASE_PATH=$VITE_ROUTER_BASE_PATH
# Build provenance baked into the bundle (vite `define` reads these).
ARG GIT_SHA
ARG BUILD_TIME
ENV GIT_SHA=$GIT_SHA
ENV BUILD_TIME=$BUILD_TIME
# Origin the bundle points its API clients at. Default https://lum.id — matches
# the prod deploy AND the deliberate design where the SAME bundle also serves
# xp.io/go cross-origin (covered by lumid-identity's CORS allowlist). The NIGHTLY
# lane overrides this to https://nightly.lum.id so nightly.lum.id calls its OWN
# origin (same-origin, no CORS) — the nightly ingress proxies /api,/oauth,
# /.well-known,/inbox-api to the landing routing hub. Written to
# .env.production.local, which Vite loads at HIGHER precedence than
# .env.production; with the default value the two are identical (prod unchanged).
ARG VITE_API_ORIGIN=https://lum.id
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --legacy-peer-deps; else npm install --legacy-peer-deps; fi
COPY . .
RUN printf 'VITE_API_BASE_URL=%s\nVITE_ME_API_BASE=%s\n' "$VITE_API_ORIGIN" "$VITE_API_ORIGIN" > .env.production.local
# Without the args (our own builder passes none) the commit comes from .git/HEAD, a bare sha in a build from git.
RUN export GIT_SHA="${GIT_SHA:-$(grep -xE '[0-9a-f]{40}' .git/HEAD 2>/dev/null || true)}" \
           BUILD_TIME="${BUILD_TIME:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}" && \
    npm run build
# Precompress every static asset at MAX brotli (q11) + max gzip (-9), so nginx
# serves the precompressed file with zero per-request CPU. Brotli is ~20%
# smaller than gzip — the main lever for the cold first-load over the FRP tunnel.
RUN apk add --no-cache brotli && \
    find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.json' \) \
      -exec sh -c 'gzip -9 -c "$1" > "$1.gz"; brotli -q 11 -c "$1" > "$1.br"' _ {} \;

# Brotli-enabled nginx (ngx_brotli built in) so brotli_static can serve the .br
# files; falls back to gzip_static, then on-the-fly. Same /usr/share/nginx/html
# + conf.d layout as the stock image.
FROM --platform=linux/amd64 fholzer/nginx-brotli:v1.28.3
ARG BASE_PATH=/auth/
ENV BASE_PATH=$BASE_PATH
# Old hashed chunks first, then the new build on top (names are content hashes, so nothing legitimate is shadowed;
# index.html is never in assets/, so it always points at the new build).
COPY --from=keep /keep /usr/share/nginx/html/assets
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
