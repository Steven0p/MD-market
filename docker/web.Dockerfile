# syntax=docker/dockerfile:1
# Kliyan React la (kès + jesyon) bati ak Vite, epi sèvi pa Nginx ki pase /api bay API a.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/client/package.json apps/client/
RUN npm ci --workspace @mdmarket/client --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/client apps/client
RUN npm run build -w @mdmarket/client

FROM nginx:1.28-alpine
# Modèl yo pase nan envsubst lè kontenè a demare (SERVER_NAME, SSL_CERT, SSL_KEY).
# Railway: NGINX_TEMPLATE=railway.conf.template (HTTP sou $PORT, HTTPS la fèt pa Railway).
ARG NGINX_TEMPLATE=default.conf.template
COPY docker/nginx/${NGINX_TEMPLATE} /etc/nginx/templates/default.conf.template
COPY docker/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/apps/client/dist /usr/share/nginx/html
ENV SERVER_NAME=_ \
    SSL_CERT=/etc/nginx/certs/fullchain.pem \
    SSL_KEY=/etc/nginx/certs/privkey.pem
EXPOSE 80 443
