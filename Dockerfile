# Avemel intranet — production image.
#
# Debian rather than Alpine on purpose: better-sqlite3 ships prebuilt binaries
# for glibc, so this needs no compiler at build time and no surprises at run
# time. The final image carries only the standalone server bundle.

# --- dependencies ----------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# --- build -----------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# --- runtime ---------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/app/data/avemel.db \
    UPLOAD_DIR=/app/data/uploads

# The backup script uses Node and better-sqlite3, both already in the image,
# so no sqlite3 package is needed.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# The standalone bundle: server, traced node_modules and the static assets.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public

# The schema is read at startup. Next's file tracing normally carries it into
# the bundle, but it is copied to the second place db.ts looks as well, so a
# change in tracing behaviour can never leave the container unable to start.
COPY --from=build /app/src/lib/schema.sql ./schema.sql

# Scripts for seeding, importing staff and running the monthly accrual, plus
# the toolchain to run them inside the container.
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/src ./src
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/node_modules/tsx ./node_modules/tsx
COPY --from=build /app/node_modules/esbuild ./node_modules/esbuild
COPY --from=build /app/node_modules/get-tsconfig ./node_modules/get-tsconfig
COPY --from=build /app/node_modules/resolve-pkg-maps ./node_modules/resolve-pkg-maps

# Run as the unprivileged user the base image already provides. The data
# directory is created here so the volume inherits the right ownership.
RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
USER node

VOLUME ["/app/data"]
EXPOSE 3000

# Reports unhealthy if the server is up but cannot reach its own database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(j=>process.exit(j.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
