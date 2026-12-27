# The web app and the history API. `docker compose up --build` runs it with a database (compose.yaml).
FROM node:22-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV STAY_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
RUN npx next build

FROM node:22-trixie-slim AS app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY db ./db
USER node
EXPOSE 3000
# migrations first (a database lock makes that safe with two copies), then the server
CMD ["sh", "-c", "node db/migrate.mjs && exec node server.js"]

# AWS only (`docker build --target aws`): trusts the certificate authority of Amazon RDS, so PGSSLMODE=verify-full can check the server.
FROM app AS aws
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/rds-ca.pem
ENV NODE_EXTRA_CA_CERTS=/app/rds-ca.pem

# a plain `docker build` gives the app image, not the AWS one
FROM app
