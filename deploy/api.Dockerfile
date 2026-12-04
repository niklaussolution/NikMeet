# Niklaus Meet API (NestJS + Prisma). Build from the repo root:
#   docker build -f deploy/api.Dockerfile -t nikmeet-api .

# ---- build: all deps, Prisma client, compiled JS ----
FROM node:22-bookworm AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root
COPY apps/api apps/api
RUN cd apps/api && npx prisma generate && npx nest build
# This stage is also used for one-off jobs: `prisma migrate deploy` and the seed.
WORKDIR /app/apps/api

# ---- runtime: production deps + build output only ----
FROM node:22-bookworm AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root --omit=dev && npm cache clean --force
COPY --from=builder /app/node_modules/.prisma node_modules/.prisma
COPY --from=builder /app/apps/api/dist apps/api/dist
COPY --from=builder /app/apps/api/prisma apps/api/prisma
WORKDIR /app/apps/api
USER node
CMD ["node", "dist/main.js"]
