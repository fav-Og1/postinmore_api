# syntax=docker/dockerfile:1.7
FROM node:24-bookworm AS node-base

FROM node-base AS build
WORKDIR /app
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY
ENV FFMPEG_BIN=/bin/true \
    DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build?schema=public

COPY package.json package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --include=dev --fetch-retries=5 --fetch-timeout=300000

COPY prisma ./prisma
COPY prisma7.config.ts tsconfig.json ./
COPY src ./src
RUN npm run db:generate && npm run build

FROM ghcr.io/binmgr/ffmpeg:9.1 AS ffmpeg

FROM build AS development
COPY --from=ffmpeg --chmod=755 /usr/local/bin/ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg --chmod=755 /usr/local/bin/ffprobe /usr/local/bin/ffprobe

FROM build AS runtime-deps
RUN npm prune --omit=dev \
    && mkdir -p /tmp/postinmore-media

FROM node-base AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    MEDIA_TEMP_DIR=/tmp/postinmore-media
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/src/generated ./dist/src/generated
COPY --from=runtime-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=ffmpeg --chmod=755 /usr/local/bin/ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg --chmod=755 /usr/local/bin/ffprobe /usr/local/bin/ffprobe
RUN rm -rf /app/node_modules/ffmpeg-static /app/node_modules/ffprobe-static \
    && mkdir -p /tmp/postinmore-media \
    && chown -R node:node /app /tmp/postinmore-media

USER node
EXPOSE 4000
CMD ["node", "dist/src/server.js"]
