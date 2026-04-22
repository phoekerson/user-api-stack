# syntax=docker/dockerfile:1.6

# ============================================================
# Stage 1 : dépendances - installation des node_modules prod
# ============================================================
FROM node:18-alpine AS deps

WORKDIR /app

COPY package*.json ./

RUN npm ci --only=production && npm cache clean --force

# ============================================================
# Stage 2 : runtime - image finale minimale
# ============================================================
FROM node:18-alpine AS runtime

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

# tini gère correctement les signaux (SIGTERM, SIGINT) dans un conteneur
RUN apk add --no-cache tini

# Utilisateur non-root pour la sécurité
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Copie des node_modules depuis le stage deps
COPY --from=deps --chown=appuser:appgroup /app/node_modules ./node_modules

# Copie du code applicatif
COPY --chown=appuser:appgroup package*.json ./
COPY --chown=appuser:appgroup server.js ./
COPY --chown=appuser:appgroup src ./src

USER appuser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
