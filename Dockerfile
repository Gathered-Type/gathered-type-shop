# syntax=docker/dockerfile:1.7
# Supply database settings and secrets through the runtime environment.

# Book mockup renderer (Rust; see README.md). Two jobs bound the
# compiler's memory, and the Next.js build waits for this stage (below).
FROM rust:1.99.1-slim-bookworm@sha256:24707e70a4f1e23d9a7b25202ec43126d28a52294b96aad5c670df1fd1f1d400 AS mockups
WORKDIR /src
COPY mockups/renderer/Cargo.toml mockups/renderer/Cargo.lock ./
COPY mockups/renderer/src ./src
RUN --mount=type=cache,id=gathered-type-shop-cargo,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=gathered-type-shop-bookmock,target=/src/target,sharing=locked \
    CARGO_BUILD_JOBS=2 cargo build --release --locked \
    && cp target/release/bookmock /bookmock

FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
# pnpm is installed globally rather than through corepack, which would download
# it lazily into the unprivileged runtime user's home.
RUN npm install -g pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN --mount=type=cache,id=gathered-type-shop-pnpm,target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY . .
# The stock build has no installation pack, but the runtime copy needs a directory.
RUN mkdir -p private
ENV NEXT_TELEMETRY_DISABLED=1
# Waiting for the renderer stage keeps its compiler and the Next.js build from
# running at the same time on the shared build host.
COPY --from=mockups /bookmock /opt/bookmock
# File tracing copies part of public/ into the standalone server; tools/start.mjs
# links the full public/ (and the covers volume inside it) in its place.
RUN --mount=type=cache,id=gathered-type-shop-next,target=/app/.next/cache/turbopack,sharing=locked \
    node tools/prepare-site.mjs \
    && NODE_OPTIONS=--max-old-space-size=2048 pnpm build \
    && rm -rf .next/standalone/public

# The runtime keeps the full dependency tree, source and SQL migrations, so the
# container can apply migrations before it serves and the scheduler
# can run the shop's commands (`pnpm jobs:run`, `pnpm seed`).
FROM node:24.22.3-bookworm-slim AS runtime
# pg_dump has to be the same major version as PostgreSQL, or newer. PGDG
# supplies that client without changing the Node image. Default matches the
# PostgreSQL 17 service in Compose.
ARG PG_CLIENT_VERSION=17
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && install -d /usr/share/postgresql-common/pgdg \
    && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-${PG_CLIENT_VERSION} \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3210 HOSTNAME=0.0.0.0 \
    BOOKMOCK_DIR=/app/mockups
RUN npm install -g pnpm@10.34.9 \
    && groupadd --system --gid 1001 shop \
    && useradd --system --uid 1001 --gid shop --create-home shop
COPY --from=build --chown=shop:shop /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml /app/tsconfig.json /app/next.config.mjs ./
COPY --from=build --chown=shop:shop /app/node_modules ./node_modules
COPY --from=build --chown=shop:shop /app/patches ./patches
COPY --from=build --chown=shop:shop /app/.next/standalone ./.next/standalone
COPY --from=build --chown=shop:shop /app/.next/static ./.next/static
COPY --from=build --chown=shop:shop /app/public ./public
COPY --from=build --chown=shop:shop /app/src ./src
COPY --from=build --chown=shop:shop /app/private ./private
COPY --from=build --chown=shop:shop /app/tools ./tools
COPY --from=build --chown=shop:shop /app/database ./database
# Store photos: the baked template packs and the renderer the server runs per photo.
COPY --from=build --chown=shop:shop /app/mockups/templates ./mockups/templates
COPY --from=mockups /bookmock ./mockups/bin/bookmock
# Mount points for persistent storage: Payload uploads and the imported
# book covers. New volumes take this ownership, so the shop user can write them.
RUN mkdir -p media public/legacy-media && chown shop:shop media public/legacy-media
USER shop
EXPOSE 3210
# Liveness only checks the process, so a brief database interruption does not
# take the shop out of the proxy. /shop-api/health/ready also checks PostgreSQL
# and is for external monitoring.
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3210)+'/shop-api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Apply pending migrations before starting the server.
CMD ["sh", "-c", "pnpm release && exec node tools/start.mjs"]
