FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
ENV NODE_ENV=production FT_HOST=0.0.0.0 FT_DATA=/data
WORKDIR /app
RUN mkdir -p /data && chown node:node /data && install -d -m 0700 -o node -g node /run/preview
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY LICENSE ./
USER node
EXPOSE 8787
CMD ["node", "dist/server.js"]
