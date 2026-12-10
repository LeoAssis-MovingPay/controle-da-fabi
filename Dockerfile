# Controle de Bolacha — uma imagem só (Node 24 roda o TypeScript direto, sem build).
#   docker compose up -d --build

FROM node:24-alpine AS base
WORKDIR /app
ENV TZ=America/Sao_Paulo NODE_OPTIONS=--disable-warning=ExperimentalWarning
RUN apk add --no-cache tzdata

# ---------- verificação (tipos + testes) ----------
# O servidor roda "docker build --target verifica ." antes de cada atualização: se falhar, não sobe.
FROM base AS verifica
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run typecheck && npm test

# ---------- app ----------
FROM base AS app
ENV NODE_ENV=production PORTA=8090 BANCO=/dados/bolacha.db
COPY package.json ./
COPY src ./src
COPY public ./public
RUN mkdir -p /dados /backups && chown -R node:node /dados /backups
USER node
EXPOSE 8090
VOLUME ["/dados"]
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8090/api/status >/dev/null || exit 1
CMD ["node", "src/main.ts"]
