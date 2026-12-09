# syntax=docker/dockerfile:1
# API MD Market (Fastify). Node 24 kouri TypeScript la dirèkteman (type stripping): pa gen etap build.
# Debian slim (glibc) olye Alpine: binè argon2 yo menm jan ak sa ki teste an devlopman.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
# Tout package.json espas travay yo, pou npm ci ka verifye package-lock.json.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/client/package.json apps/client/
RUN npm ci --omit=dev --workspace @mdmarket/api --include-workspace-root=false --no-audit --no-fund

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    TRUST_PROXY=true
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/shared/src packages/shared/src
COPY apps/api/package.json apps/api/
COPY apps/api/drizzle apps/api/drizzle
COPY apps/api/src apps/api/src
USER node
WORKDIR /app/apps/api
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Migrasyon yo aplike otomatikman lè sèvè a demare (src/server.ts).
CMD ["node", "src/server.ts"]
