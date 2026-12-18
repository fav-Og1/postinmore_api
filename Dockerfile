FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV FFMPEG_BIN=/bin/true \
    DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build?schema=public

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY prisma ./prisma
COPY prisma7.config.ts tsconfig.json ./
COPY src ./src
RUN npm run db:generate && npm run build

FROM node:24-bookworm-slim AS runtime-deps
WORKDIR /app
ENV FFMPEG_BIN=/bin/true
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/src/generated ./dist/src/generated
COPY --from=runtime-deps --chown=node:node /app/node_modules ./node_modules
RUN chown -R node:node /app

USER node
EXPOSE 4000
CMD ["node", "dist/src/server.js"]
