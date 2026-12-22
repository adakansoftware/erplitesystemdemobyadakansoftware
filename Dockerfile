FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN npm run build:api

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/next.config.mjs ./
COPY --from=builder /app/public ./public
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/package*.json ./
# Operators run npm run db:migrate separately before starting the new API.
COPY --from=builder /app/drizzle.config.ts ./
COPY --from=builder /app/server/db/schema.ts ./server/db/schema.ts
COPY --from=builder /app/server/db/migrations ./server/db/migrations
EXPOSE 3000 3001
CMD ["node", "server/dist/server/index.js"]
