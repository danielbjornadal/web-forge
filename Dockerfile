# syntax=docker/dockerfile:1
#
# The four images of Web Forge, one target each, built from the repository root:
#
#   docker build --target api        -t web-forge:api-local .
#   docker build --target renderer   -t web-forge:renderer-local .
#   docker build --target sandbox    -t web-forge:sandbox-local .
#   docker build --target screenshot -t web-forge:screenshot-local .
#
# Every image runs as user 10001 with a read-only root filesystem; only /tmp needs to be writable.

ARG SOURCE=https://github.com/danielbjornadal/web-forge
ARG REVISION=unknown
ARG VERSION=dev

# The base images, named once so Dependabot can update their digests.
FROM node:24-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4 AS debian
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:205ca5a5517c7c6177471aa27774daa918e87e291796688877eded3b01e3f8b6 AS distroless

FROM debian AS node
ENV npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
WORKDIR /app

# The lockfile and every workspace manifest: the install layers rebuild only when dependencies change.
FROM node AS manifests
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/renderer/package.json apps/renderer/
COPY apps/sandbox/package.json apps/sandbox/
COPY apps/screenshot/package.json apps/screenshot/
COPY apps/studio/package.json apps/studio/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/kit/package.json packages/kit/
COPY packages/sanitize/package.json packages/sanitize/
COPY packages/schema/package.json packages/schema/
COPY packages/sections/package.json packages/sections/
COPY packages/storage/package.json packages/storage/

# Every dependency of every workspace, development tools included, for the build stages.
FROM manifests AS deps
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci

# Production dependencies of one workspace each. The bundled apps import no workspace package at
# runtime, so their links in node_modules/@forge are removed. npm also installs the root's tsx and
# typescript, which the API does not use, because the sandbox depends on them.
FROM manifests AS prod-api
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --workspace @forge/api \
 && rm -rf node_modules/@forge node_modules/typescript node_modules/tsx node_modules/esbuild \
           node_modules/@esbuild node_modules/get-tsconfig node_modules/resolve-pkg-maps \
 && mkdir -p apps/api/node_modules

FROM manifests AS prod-renderer
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --workspace @forge/renderer \
 && find node_modules/@forge -mindepth 1 -maxdepth 1 ! -name kit ! -name sections -exec rm -rf {} + \
 && mkdir -p apps/renderer/node_modules

# The compiler type-checks sections against React's types, which are development dependencies.
FROM manifests AS prod-sandbox
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --workspace @forge/sandbox \
 && mkdir -p apps/sandbox/node_modules
COPY --from=deps /app/node_modules/@types/react node_modules/@types/react
COPY --from=deps /app/node_modules/csstype node_modules/csstype

FROM manifests AS prod-screenshot
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --workspace @forge/screenshot \
 && rm -rf node_modules/@forge \
 && mkdir -p apps/screenshot/node_modules

# The API bundle (tsup), the migration command and the forge CLI, and the Studio.
FROM deps AS build-api
ARG VITE_SITE_URL_TEMPLATE=
COPY tsconfig.base.json ./
COPY docker/bundle.mjs docker/
COPY packages packages
COPY apps/api apps/api
COPY apps/studio apps/studio
RUN VITE_SITE_URL_TEMPLATE="${VITE_SITE_URL_TEMPLATE}" npm run build --workspace @forge/studio \
 && npm run build --workspace @forge/api \
 && node docker/bundle.mjs packages/db/scripts/migrate.ts apps/api/dist/migrate.js \
 && node docker/bundle.mjs apps/api/src/cli/forge.ts apps/api/dist/forge.js

# assets.ts reads src/render and src/client next to the module that runs, so the bundle is
# written into src/.
FROM deps AS build-renderer
COPY tsconfig.base.json ./
COPY docker/bundle.mjs docker/
COPY packages packages
COPY apps/renderer apps/renderer
RUN node docker/bundle.mjs apps/renderer/src/main.tsx apps/renderer/src/main.js

FROM deps AS build-screenshot
COPY tsconfig.base.json ./
COPY docker/bundle.mjs docker/
COPY packages/config packages/config
COPY apps/screenshot apps/screenshot
RUN node docker/bundle.mjs apps/screenshot/src/main.ts apps/screenshot/dist/main.js

# API on port 3100, with the Studio at STUDIO_DIST_DIR.
#   migrations: args ["dist/migrate.js"]
#   forge CLI:  /nodejs/bin/node dist/forge.js <command>
FROM distroless AS api
ENV NODE_ENV=production STUDIO_DIST_DIR=/app/studio
WORKDIR /app/apps/api
COPY --from=prod-api /app/node_modules /app/node_modules
COPY --from=prod-api /app/apps/api/node_modules ./node_modules
COPY --from=build-api /app/apps/api/package.json ./
COPY --from=build-api /app/apps/api/dist ./dist
COPY --from=build-api /app/packages/db/drizzle ./drizzle
COPY --from=build-api /app/apps/studio/dist /app/studio
USER 10001:10001
EXPOSE 3100
ENTRYPOINT ["/nodejs/bin/node", "--enable-source-maps"]
CMD ["dist/main.js"]
ARG SOURCE REVISION VERSION
LABEL org.opencontainers.image.title="web-forge api" \
      org.opencontainers.image.source="${SOURCE}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${VERSION}"

# Renderer on port 3200. It compiles the stylesheet from the sources of the kit, the sections and
# src/render, and bundles src/client, at start.
FROM distroless AS renderer
ENV NODE_ENV=production
WORKDIR /app/apps/renderer
COPY --from=prod-renderer /app/node_modules /app/node_modules
COPY --from=prod-renderer /app/apps/renderer/node_modules ./node_modules
COPY packages/kit /app/packages/kit
COPY packages/sections /app/packages/sections
COPY apps/renderer/package.json ./
COPY apps/renderer/src/render ./src/render
COPY apps/renderer/src/client ./src/client
COPY --from=build-renderer /app/apps/renderer/src/main.js /app/apps/renderer/src/main.js.map ./src/
USER 10001:10001
EXPOSE 3200
ENTRYPOINT ["/nodejs/bin/node", "--enable-source-maps"]
CMD ["src/main.js"]
ARG SOURCE REVISION VERSION
LABEL org.opencontainers.image.title="web-forge renderer" \
      org.opencontainers.image.source="${SOURCE}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${VERSION}"

# Custom-section sandbox on port 3300, run from source with the tsx loader.
FROM distroless AS sandbox
ENV NODE_ENV=production TSX_DISABLE_CACHE=1
WORKDIR /app/apps/sandbox
COPY --from=prod-sandbox /app/node_modules /app/node_modules
COPY --from=prod-sandbox /app/apps/sandbox/node_modules ./node_modules
COPY tsconfig.base.json /app/
COPY packages/config /app/packages/config
COPY packages/kit /app/packages/kit
COPY packages/sanitize /app/packages/sanitize
COPY packages/schema /app/packages/schema
COPY apps/sandbox/package.json apps/sandbox/tsconfig.json ./
COPY apps/sandbox/src ./src
USER 10001:10001
EXPOSE 3300
ENTRYPOINT ["/nodejs/bin/node"]
CMD ["--import", "tsx", "src/main.ts"]
ARG SOURCE REVISION VERSION
LABEL org.opencontainers.image.title="web-forge sandbox" \
      org.opencontainers.image.source="${SOURCE}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${VERSION}"

# Screenshot service on port 3400, with Playwright's Chromium headless shell and its libraries.
# Of the fonts Playwright installs it keeps Liberation and FreeFont (Latin, Norwegian included) and
# Noto Color Emoji; the CJK, Thai and Unifont fallbacks are removed. tini reaps the browser
# processes that Chromium leaves behind.
FROM debian AS screenshot
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app/apps/screenshot
COPY --from=prod-screenshot /app/node_modules /app/node_modules
RUN apt-get update \
 && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends tini \
 && node /app/node_modules/playwright-core/cli.js install --with-deps chromium-headless-shell \
 && apt-get purge -y fonts-ipafont-gothic fonts-tlwg-loma-otf fonts-unifont fonts-wqy-zenhei \
 && rm -rf /ms-playwright/ffmpeg-* /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && groupadd --gid 10001 forge \
 && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin forge
COPY --from=prod-screenshot /app/apps/screenshot/node_modules ./node_modules
COPY --from=build-screenshot /app/apps/screenshot/package.json ./
COPY --from=build-screenshot /app/apps/screenshot/dist ./dist
USER 10001:10001
EXPOSE 3400
ENTRYPOINT ["/usr/bin/tini", "--", "node", "--enable-source-maps"]
CMD ["dist/main.js"]
ARG SOURCE REVISION VERSION
LABEL org.opencontainers.image.title="web-forge screenshot" \
      org.opencontainers.image.source="${SOURCE}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${VERSION}"
